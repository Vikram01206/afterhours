import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  ALLOWED_REACTION_SYMBOLS,
  EMPTY_BALLOT,
  EMPTY_PLAYBACK,
  EMPTY_QUEUE,
  ROOM_CODE_LENGTH,
  SYNC_CONSTANTS,
  avatarColorFor,
  cleanRoomCode,
  effectivePositionAt,
  isStreamableTrackSource,
  moveArrayItem,
  type BallotCandidate,
  type BallotState,
  type ChatMessage,
  type DoodleStroke,
  type JoinRoomResponse,
  type LyricPin,
  type RoomActivity,
  type RoomHistoryEntry,
  type RoomMember,
  type RoomPlayback,
  type RoomQueue,
  type RoomSnapshot,
  type RoomSummary,
  type UnifiedTrack,
  type WsClientFrame,
  type WsServerFrame,
} from '@afterhours/shared';
import { uploadToUnifiedTrack, type RoomStore } from '../db/store.js';
import type { StorageAdapter } from '../storage/adapter.js';
import type { ProviderRegistry } from '../providers/registry.js';
import { RateLimiter, wsClientFrameSchema } from '../security.js';
import { hashPassword, hashSessionToken, verifyPassword } from '../auth.js';
import type { RecoEngine, SignalKind } from '../reco/engine.js';
import { songKey } from '../reco/text.js';

/** Let a burst of quick track changes settle before looking for similar songs. */
const PICKS_DELAY_MS = 900;
/** After a restart shorter than this, the music carries on where it was. */
const RESUME_WITHIN_MS = 5 * 60_000;
/** Leaving before this share of the song counts as not liking it. */
const SKIP_BEFORE = 0.5;

/** How long a host who drops out keeps the role. */
const HOST_BACK_MS = 20_000;

/** A room nobody visits is cleared after this. There are no accounts, so the code is all people have to come back with. */
const KEEP_EMPTY_ROOMS_MS = 30 * 24 * 60 * 60_000;

interface MemberSession {
  member: RoomMember;
  token: string;
  socket: WebSocket | null;
  lastDoodleAtMs: number;
  lastChatAtMs: number;
  lastReactionAtMs: number;
  /** The next song, once this person's browser has it loaded. */
  preparedTrackId: string | null;
  /** The last chat message this person has seen. */
  seenMessageId: string | null;
  /** Started this room, so is its host whenever they are in it. */
  starter: boolean;
}

interface LiveRoom {
  code: string;
  name: string;
  description: string;
  isPublic: boolean;
  passwordHash: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  createdAtMs: number;
  lastActiveAtMs: number;
  maxMembers: number;
  hostOnlyControl: boolean;
  doodleLocked: boolean;
  autoplayEnabled: boolean;
  crossfadeSec: number;
  playback: RoomPlayback;
  queue: RoomQueue;
  ballot: BallotState;
  members: Map<string, MemberSession>;
  tokens: Map<string, string>; // token -> memberId
  activity: RoomActivity[];
  ballotLockTimer: ReturnType<typeof setTimeout> | null;
  trackEndTimer: ReturnType<typeof setTimeout> | null;
  advancing: boolean;
  picks: UnifiedTrack[];
  picksLoading: boolean;
  picksForTrackId: string | null;
  picksShown: Set<string>;
  picksRun: number;
  picksTimer: ReturnType<typeof setTimeout> | null;
  /** Songs that turned out not to play outside YouTube. */
  brokenIds: Set<string>;
  /** The server went down mid-song. Start again as soon as someone is back. */
  resumeOnReturn: boolean;
  /** One signal per person, kind and song, so holding down a reaction counts once. */
  signalsSeen: Set<string>;
}

function freshPicks(): Pick<
  LiveRoom,
  'picks' | 'picksLoading' | 'picksForTrackId' | 'picksShown' | 'picksRun' | 'picksTimer' | 'brokenIds' | 'resumeOnReturn' | 'signalsSeen'
> {
  return {
    picks: [],
    picksLoading: false,
    picksForTrackId: null,
    picksShown: new Set(),
    picksRun: 0,
    picksTimer: null,
    brokenIds: new Set(),
    resumeOnReturn: false,
    signalsSeen: new Set(),
  };
}

export class RoomManager {
  private readonly rooms = new Map<string, LiveRoom>();
  private readonly frameLimiter = new RateLimiter();
  private readonly heartbeatTimer: ReturnType<typeof setInterval> | null;
  private readonly sweepTimer: ReturnType<typeof setInterval> | null;

  constructor(
    private readonly store: RoomStore,
    private readonly storage: StorageAdapter,
    private readonly providers: ProviderRegistry,
    private readonly reco: RecoEngine,
  ) {
    // Rehydrate persisted rooms from SQLite (all members start disconnected)
    for (const stored of this.store.listRooms()) {
      this.rooms.set(stored.code, {
        code: stored.code,
        name: stored.name,
        description: stored.description,
        isPublic: stored.isPublic,
        passwordHash: stored.passwordHash,
        ownerUserId: stored.ownerUserId,
        ownerName: stored.ownerName,
        createdAtMs: stored.createdAtMs,
        lastActiveAtMs: stored.lastActiveAtMs,
        maxMembers: stored.maxMembers,
        hostOnlyControl: stored.hostOnlyControl,
        doodleLocked: stored.doodleLocked,
        autoplayEnabled: stored.autoplayEnabled,
        crossfadeSec: stored.crossfadeSec,
        // Rooms save themselves every few seconds while playing, so the last save says how far the song got.
        playback: {
          ...EMPTY_PLAYBACK,
          ...stored.playback,
          isPlaying: false,
          positionMs: effectivePositionAt({ ...EMPTY_PLAYBACK, ...stored.playback }, stored.lastActiveAtMs),
        },
        queue: { ...EMPTY_QUEUE, ...stored.queue },
        ballot: { ...EMPTY_BALLOT },
        members: new Map(),
        tokens: new Map(),
        activity: [],
        ballotLockTimer: null,
        trackEndTimer: null,
        advancing: false,
        ...freshPicks(),
        resumeOnReturn: Boolean(stored.playback?.isPlaying) && Date.now() - stored.lastActiveAtMs < RESUME_WITHIN_MS,
      });
    }

    // Periodic timers only run on persistent servers (never pin serverless event loop)
    if (!process.env.VERCEL) {
      this.heartbeatTimer = setInterval(() => {
        const now = Date.now();
        for (const room of this.rooms.values()) {
          if (this.connectedCount(room) === 0) continue;
          if (room.playback.isPlaying) {
            this.sendState(room, now);
            room.lastActiveAtMs = now;
            this.persistRoom(room);
          }
        }
      }, 5000);
      this.heartbeatTimer.unref?.();

      this.sweepTimer = setInterval(() => {
        void this.sweepExpiredRooms();
      }, 15 * 60_000);
      this.sweepTimer.unref?.();
    } else {
      this.heartbeatTimer = null;
      this.sweepTimer = null;
    }
  }

  dispose(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const room of this.rooms.values()) {
      if (room.ballotLockTimer) clearTimeout(room.ballotLockTimer);
      if (room.trackEndTimer) clearTimeout(room.trackEndTimer);
      if (room.picksTimer) clearTimeout(room.picksTimer);
    }
  }

  /** Six random digits that no current room is using. */
  private generateCode(): string {
    for (let attempt = 0; attempt < 200; attempt++) {
      const code = String(randomInt(0, 10 ** ROOM_CODE_LENGTH)).padStart(ROOM_CODE_LENGTH, '0');
      if (!this.rooms.has(code)) return code;
    }
    throw Object.assign(new Error('No free room codes right now. Try again in a moment.'), { statusCode: 503 });
  }

  private connectedCount(room: LiveRoom): number {
    let count = 0;
    for (const s of room.members.values()) if (s.member.connected) count++;
    return count;
  }

  private hostMemberId(room: LiveRoom): string | null {
    const now = Date.now();
    for (const s of room.members.values()) {
      if (s.member.isHost && (s.member.connected || now - s.member.joinedAtMs < 30_000 || now - s.member.lastSeenMs < HOST_BACK_MS)) {
        return s.member.memberId;
      }
    }
    return null;
  }

  private persistRoom(room: LiveRoom): void {
    this.store.upsertRoom({
      code: room.code,
      name: room.name,
      description: room.description,
      isPublic: room.isPublic,
      passwordHash: room.passwordHash,
      ownerUserId: room.ownerUserId,
      ownerName: room.ownerName,
      hostMemberId: this.hostMemberId(room),
      hostOnlyControl: room.hostOnlyControl,
      doodleLocked: room.doodleLocked,
      autoplayEnabled: room.autoplayEnabled,
      crossfadeSec: room.crossfadeSec,
      maxMembers: room.maxMembers,
      playback: room.playback,
      queue: room.queue,
      createdAtMs: room.createdAtMs,
      lastActiveAtMs: room.lastActiveAtMs,
    });
  }

  private broadcast(room: LiveRoom, frame: WsServerFrame, excludeMemberId?: string): void {
    const raw = JSON.stringify(frame);
    for (const session of room.members.values()) {
      if (excludeMemberId && session.member.memberId === excludeMemberId) continue;
      if (session.socket && session.socket.readyState === 1) {
        session.socket.send(raw);
      }
    }
  }

  private send(socket: WebSocket | null, frame: WsServerFrame): void {
    if (socket && socket.readyState === 1) {
      socket.send(JSON.stringify(frame));
    }
  }

  private recordActivity(room: LiveRoom, action: string, by: string, detail: string): void {
    const entry: RoomActivity = {
      id: randomUUID(),
      action,
      by,
      detail,
      atMs: Date.now(),
    };
    room.activity = [entry, ...room.activity].slice(0, 60);
    this.broadcast(room, { type: 'activity', entry });
  }

  private snapshotOf(room: LiveRoom, serverMs = Date.now()): RoomSnapshot {
    const playback: RoomPlayback = {
      ...room.playback,
      effectivePositionMs: effectivePositionAt(room.playback, serverMs),
    };
    const uploads = this.store.listUploads(room.code).map(uploadToUnifiedTrack);
    const messages = this.store.listMessages(room.code, SYNC_CONSTANTS.MAX_CHAT_HISTORY);
    const doodles = this.store.listDoodles(room.code);
    const lyricPins = room.playback.track ? this.store.listLyricPins(room.code, room.playback.track.id) : [];
    const history = this.store.listHistory(room.code, 100);

    return {
      code: room.code,
      name: room.name,
      description: room.description,
      isPublic: room.isPublic,
      hasPassword: Boolean(room.passwordHash),
      ownerUserId: room.ownerUserId,
      ownerName: room.ownerName,
      createdAtMs: room.createdAtMs,
      maxMembers: room.maxMembers,
      hostOnlyControl: room.hostOnlyControl,
      doodleLocked: room.doodleLocked,
      autoplayEnabled: room.autoplayEnabled,
      crossfadeSec: room.crossfadeSec,
      members: [...room.members.values()].map((s) => s.member),
      playback,
      queue: room.queue,
      ballot: { ...room.ballot, skipNeeded: this.skipNeeded(room) },
      messages,
      doodles,
      lyricPins,
      uploads,
      history,
      activity: room.activity,
      picks: room.picks,
      seen: [...room.members.values()].flatMap((s) =>
        s.seenMessageId ? [{ memberId: s.member.memberId, displayName: s.member.displayName, messageId: s.seenMessageId }] : [],
      ),
      serverMs,
    };
  }

  private toSummary(room: LiveRoom, now = Date.now()): RoomSummary {
    const host = [...room.members.values()].find((s) => s.member.isHost);
    // Only who is there now, not everyone who has looked in lately.
    const members = [...room.members.values()].filter((s) => s.member.connected).map((s) => ({
      displayName: s.member.displayName,
      avatarColor: s.member.avatarColor,
      isHost: s.member.isHost,
    }));
    return {
      code: room.code,
      name: room.name,
      description: room.description,
      isPublic: room.isPublic,
      hasPassword: Boolean(room.passwordHash),
      ownerUserId: room.ownerUserId,
      ownerName: room.ownerName,
      hostName: host?.member.displayName ?? room.ownerName ?? 'Open Room',
      memberCount: this.connectedCount(room),
      maxMembers: room.maxMembers,
      hostOnlyControl: room.hostOnlyControl,
      doodleLocked: room.doodleLocked,
      autoplayEnabled: room.autoplayEnabled,
      crossfadeSec: room.crossfadeSec,
      currentTrack: room.playback.track,
      isPlaying: room.playback.isPlaying && Boolean(room.playback.track),
      members,
      createdAtMs: room.createdAtMs,
      lastActiveAtMs: room.lastActiveAtMs || now,
    };
  }

  listRoomSummaries(ownerUserId?: string | null, hostTokens: string[] = []): { rooms: RoomSummary[]; myRooms: RoomSummary[] } {
    const now = Date.now();
    const sorted = [...this.rooms.values()].sort((a, b) => {
      const ac = this.connectedCount(a);
      const bc = this.connectedCount(b);
      if (ac !== bc) return bc - ac;
      return b.lastActiveAtMs - a.lastActiveAtMs;
    });
    const publicRooms = sorted.filter((r) => r.isPublic).slice(0, 24).map((r) => this.toSummary(r, now));
    // Asked once for all of them: a lookup per room and token would let one visitor keep the server busy.
    const started = new Set(this.store.roomsStartedBy([...new Set(hostTokens)].map(hashSessionToken)));
    const myRooms = sorted
      .filter((r) => started.has(r.code) || (ownerUserId && r.ownerUserId === ownerUserId))
      .map((r) => this.toSummary(r, now));
    return { rooms: publicRooms, myRooms };
  }

  getRoom(rawCode: string): LiveRoom | null {
    return this.rooms.get(cleanRoomCode(rawCode)) ?? null;
  }

  getRoomSummary(rawCode: string): RoomSummary | null {
    const room = this.getRoom(rawCode);
    if (!room) return null;
    return this.toSummary(room);
  }

  private recordHistory(room: LiveRoom, track: UnifiedTrack, playedBy: string): void {
    const entry: RoomHistoryEntry = {
      id: randomUUID(),
      roomCode: room.code,
      track,
      playedBy,
      playedAtMs: Date.now(),
    };
    this.store.addHistoryEntry(entry, 150);
    this.broadcast(room, { type: 'history.added', entry });
  }

  canViewRoom(room: LiveRoom, actor: { userId?: string | null; roomToken?: string | null }): boolean {
    if (room.isPublic) return true;
    if (actor.userId && room.ownerUserId && actor.userId === room.ownerUserId) return true;
    if (actor.roomToken && this.sessionFor(room, actor.roomToken)) return true;
    return false;
  }

  listHistory(rawCode: string, actor: { userId?: string | null; roomToken?: string | null }): RoomHistoryEntry[] {
    const room = this.getRoom(rawCode);
    if (!room) throw Object.assign(new Error('Room not found'), { statusCode: 404 });
    if (!this.canViewRoom(room, actor)) {
      throw Object.assign(new Error('This room is private.'), { statusCode: 403 });
    }
    return this.store.listHistory(room.code, 100);
  }

  clearHistory(rawCode: string, actor: { userId?: string | null; userName?: string | null; roomToken?: string | null }): void {
    const room = this.getRoom(rawCode);
    if (!room) throw Object.assign(new Error('Room not found'), { statusCode: 404 });
    if (!this.canManageRoom(room, actor)) {
      throw Object.assign(new Error('Only the room owner or host can clear history.'), { statusCode: 403 });
    }
    const actorName = actor.userName
      ?? (actor.roomToken ? (this.sessionFor(room, actor.roomToken) ?? undefined)?.member.displayName : null)
      ?? 'Host';
    this.store.clearHistory(room.code);
    this.broadcast(room, { type: 'history.cleared' });
    this.recordActivity(room, 'history_clear', actorName, 'cleared song history');
  }

  /** Whoever started the room, and nobody standing in for them. */
  private startedRoom(room: LiveRoom, actor: { userId?: string | null; roomToken?: string | null }): boolean {
    if (actor.userId && room.ownerUserId && actor.userId === room.ownerUserId) return true;
    return Boolean(actor.roomToken && this.store.getSession(room.code, hashSessionToken(actor.roomToken))?.isHost);
  }

  private canManageRoom(room: LiveRoom, actor: { userId?: string | null; roomToken?: string | null }): boolean {
    if (this.startedRoom(room, actor)) return true;
    return Boolean(actor.roomToken && this.sessionFor(room, actor.roomToken)?.member.isHost);
  }

  async updateRoom(
    rawCode: string,
    patch: {
      name?: string;
      description?: string;
      isPublic?: boolean;
      password?: string;
      clearPassword?: boolean;
      hostOnlyControl?: boolean;
      doodleLocked?: boolean;
      autoplayEnabled?: boolean;
      crossfadeSec?: number;
      maxMembers?: number;
    },
    actor: { userId?: string | null; roomToken?: string | null },
  ): Promise<RoomSummary> {
    const room = this.getRoom(rawCode);
    if (!room) throw Object.assign(new Error('Room not found'), { statusCode: 404 });
    if (!this.canManageRoom(room, actor)) {
      throw Object.assign(new Error('Only the room owner or host can edit this room.'), { statusCode: 403 });
    }
    const keys = patch.password !== undefined || patch.clearPassword !== undefined || patch.isPublic !== undefined || patch.maxMembers !== undefined;
    if (keys && !this.startedRoom(room, actor)) {
      throw Object.assign(new Error('Only whoever started the room can change who gets in.'), { statusCode: 403 });
    }
    if (typeof patch.name === 'string' && patch.name.trim()) room.name = patch.name.trim().slice(0, 60);
    if (typeof patch.description === 'string') room.description = patch.description.trim().slice(0, 160);
    if (typeof patch.isPublic === 'boolean') room.isPublic = patch.isPublic;
    if (patch.clearPassword) {
      room.passwordHash = null;
    } else if (typeof patch.password === 'string' && patch.password.trim().length >= 4) {
      room.passwordHash = await hashPassword(patch.password.trim());
      this.forgetAbsent(room);
    }
    if (typeof patch.hostOnlyControl === 'boolean') room.hostOnlyControl = patch.hostOnlyControl;
    if (typeof patch.doodleLocked === 'boolean') room.doodleLocked = patch.doodleLocked;
    if (typeof patch.autoplayEnabled === 'boolean') room.autoplayEnabled = patch.autoplayEnabled;
    if (typeof patch.crossfadeSec === 'number' && [0, 3, 6, 9, 12].includes(patch.crossfadeSec)) {
      room.crossfadeSec = patch.crossfadeSec;
      this.schedulePlaybackTimers(room);
    }
    if (typeof patch.maxMembers === 'number') {
      room.maxMembers = Math.min(50, Math.max(2, Math.round(patch.maxMembers)));
    }
    room.lastActiveAtMs = Date.now();
    this.persistRoom(room);
    this.broadcast(room, {
      type: 'room.updated',
      name: room.name,
      description: room.description,
      isPublic: room.isPublic,
      hostOnlyControl: room.hostOnlyControl,
      doodleLocked: room.doodleLocked,
      autoplayEnabled: room.autoplayEnabled,
      crossfadeSec: room.crossfadeSec,
      maxMembers: room.maxMembers,
    });
    this.broadcastMembers(room);
    return this.toSummary(room);
  }

  async deleteRoom(rawCode: string, actor: { userId?: string | null; roomToken?: string | null }): Promise<void> {
    const room = this.getRoom(rawCode);
    if (!room) throw Object.assign(new Error('Room not found'), { statusCode: 404 });
    if (!this.startedRoom(room, actor)) {
      throw Object.assign(new Error('Only whoever started the room can delete it.'), { statusCode: 403 });
    }
    if (room.ballotLockTimer) clearTimeout(room.ballotLockTimer);
    if (room.trackEndTimer) clearTimeout(room.trackEndTimer);
    this.broadcast(room, { type: 'bye', reason: 'closed' });
    for (const session of room.members.values()) {
      session.socket?.close(1000, 'deleted');
    }
    this.rooms.delete(room.code);
    this.store.deleteRoom(room.code);
    await this.storage.deletePrefix(`uploads/${room.code}`);
  }

  async createRoom(params: {
    name?: string;
    description?: string;
    isPublic?: boolean;
    openAccess?: boolean;
    password?: string;
    ownerUserId?: string | null;
    ownerName?: string | null;
    displayName: string;
    hostOnlyControl?: boolean;
    maxMembers?: number;
  }): Promise<JoinRoomResponse> {
    const now = Date.now();
    const code = this.generateCode();
    const roomName = (params.name?.trim() || 'Late Checkout').slice(0, 60);
    const cleanPw = params.openAccess ? '' : (params.password?.trim() ?? '');
    const passwordHash = cleanPw.length >= 4 ? await hashPassword(cleanPw) : null;
    const room: LiveRoom = {
      code,
      name: roomName,
      description: (params.description?.trim() || '').slice(0, 160),
      isPublic: params.isPublic ?? false,
      passwordHash,
      ownerUserId: params.ownerUserId ?? null,
      ownerName: params.ownerName ?? null,
      createdAtMs: now,
      lastActiveAtMs: now,
      maxMembers: Math.min(50, Math.max(2, params.maxMembers ?? 12)),
      hostOnlyControl: Boolean(params.hostOnlyControl),
      doodleLocked: false,
      autoplayEnabled: false,
      crossfadeSec: 6,
      playback: { ...EMPTY_PLAYBACK },
      queue: { ...EMPTY_QUEUE },
      ballot: { ...EMPTY_BALLOT },
      members: new Map(),
      tokens: new Map(),
      activity: [],
      ballotLockTimer: null,
      trackEndTimer: null,
      advancing: false,
      ...freshPicks(),
    };
    this.rooms.set(code, room);
    this.persistRoom(room);
    return this.joinRoom(code, params.displayName, { forceHost: true });
  }

  async joinRoom(
    rawCode: string,
    rawDisplayName: string,
    opts: { forceHost?: boolean; password?: string; seat?: string } = {},
  ): Promise<JoinRoomResponse> {
    const code = cleanRoomCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) throw Object.assign(new Error('Room not found'), { statusCode: 404, code: 'not_found' });

    // Back again, under another name perhaps: the same place, not a second one. They were let in
    // before, so they do not need the password again.
    const before = opts.forceHost ? null : this.sessionFor(room, opts.seat);
    if (before) {
      const name = rawDisplayName.trim().slice(0, 32) || 'Listener';
      before.member.displayName = name;
      before.member.avatarColor = avatarColorFor(name);
      this.store.saveSession({
        roomCode: room.code,
        tokenHash: hashSessionToken(before.token),
        memberId: before.member.memberId,
        displayName: name,
        isHost: before.starter,
        joinedAtMs: before.member.joinedAtMs,
      });
      const at = Date.now();
      return { code: room.code, token: before.token, you: before.member, room: this.snapshotOf(room, at), serverMs: at };
    }

    if (!opts.forceHost && room.passwordHash) {
      const candidate = opts.password ?? '';
      if (!candidate.trim()) {
        throw Object.assign(new Error('This room requires a password.'), {
          statusCode: 401,
          code: 'password_required',
        });
      }
      const ok = await verifyPassword(candidate, room.passwordHash);
      if (!ok) {
        throw Object.assign(new Error('Incorrect room password.'), {
          statusCode: 401,
          code: 'invalid_password',
        });
      }
    }

    const active = this.connectedCount(room);
    if (active >= room.maxMembers) throw Object.assign(new Error('This room is full'), { statusCode: 409 });

    const now = Date.now();
    const displayName = rawDisplayName.trim().slice(0, 32) || 'Listener';
    const memberId = randomUUID();
    const token = randomBytes(24).toString('base64url');
    const hasHost = this.hostMemberId(room) !== null;
    const member: RoomMember = {
      memberId,
      displayName,
      avatarColor: avatarColorFor(displayName),
      isHost: Boolean(opts.forceHost) || !hasHost,
      startedRoom: Boolean(opts.forceHost),
      connected: false,
      joinedAtMs: now,
      lastSeenMs: now,
    };

    room.members.set(memberId, {
      member,
      starter: Boolean(opts.forceHost),
      token,
      socket: null,
      lastDoodleAtMs: 0,
      lastChatAtMs: 0,
      lastReactionAtMs: 0,
      preparedTrackId: null,
      seenMessageId: null,
    });
    room.tokens.set(token, memberId);
    room.lastActiveAtMs = now;
    this.persistRoom(room);
    this.store.saveSession({
      roomCode: room.code,
      tokenHash: hashSessionToken(token),
      memberId,
      displayName,
      // Only whoever started the room keeps it. Standing in as host while they are out does not.
      isHost: Boolean(opts.forceHost),
      joinedAtMs: now,
    });

    return {
      code: room.code,
      token,
      you: member,
      room: this.snapshotOf(room, now),
      serverMs: now,
    };
  }

  authenticateToken(rawCode: string, token: string): { room: LiveRoom; session: MemberSession } | null {
    const room = this.getRoom(rawCode);
    const session = room ? this.sessionFor(room, token) : null;
    return room && session ? { room, session } : null;
  }

  /** Find someone by their token, bringing them back from disk if the server has restarted since. */
  private sessionFor(room: LiveRoom, token: string | null | undefined): MemberSession | null {
    if (!token) return null;
    const live = room.members.get(room.tokens.get(token) ?? '');
    if (live) return live;
    const saved = this.store.getSession(room.code, hashSessionToken(token));
    if (!saved) return null;
    const session: MemberSession = {
      member: {
        memberId: saved.memberId,
        displayName: saved.displayName,
        avatarColor: avatarColorFor(saved.displayName),
        isHost: saved.isHost && !this.hostMemberId(room),
        startedRoom: saved.isHost,
        connected: false,
        joinedAtMs: saved.joinedAtMs,
        lastSeenMs: Date.now(),
      },
      starter: saved.isHost,
      token,
      socket: null,
      lastDoodleAtMs: 0,
      lastChatAtMs: 0,
      lastReactionAtMs: 0,
      preparedTrackId: null,
      seenMessageId: null,
    };
    room.members.set(saved.memberId, session);
    room.tokens.set(token, saved.memberId);
    return session;
  }

  attachSocket(room: LiveRoom, session: MemberSession, socket: WebSocket): void {
    const now = Date.now();
    if (session.socket && session.socket !== socket && session.socket.readyState <= 1) {
      session.socket.close(1000, 'replaced');
    }
    session.socket = socket;
    session.preparedTrackId = null;
    session.member.connected = true;
    session.member.lastSeenMs = now;
    // Somebody may have stood in while whoever started the room was away.
    if (session.starter || !this.hostMemberId(room)) {
      for (const s of room.members.values()) s.member.isHost = false;
      session.member.isHost = true;
    }
    room.lastActiveAtMs = now;
    if (room.resumeOnReturn) {
      room.resumeOnReturn = false;
      if (room.playback.track && !room.playback.isPlaying) {
        room.playback = {
          ...room.playback,
          seq: room.playback.seq + 1,
          isPlaying: true,
          anchorMs: now + SYNC_CONSTANTS.PLAY_LEAD_MS,
          updatedAtMs: now,
        };
        this.schedulePlaybackTimers(room);
      }
    }

    this.send(socket, {
      type: 'welcome',
      you: session.member,
      room: this.snapshotOf(room, now),
      serverMs: now,
    });
    this.broadcastMembers(room);
    this.recordActivity(room, 'joined', session.member.displayName, 'entered the room');
    if (room.picks.length === 0 && !room.picksLoading) this.schedulePicks(room);

    socket.on('message', (raw) => {
      try {
        const parsedJson = JSON.parse(String(raw)) as unknown;
        const checked = wsClientFrameSchema.safeParse(parsedJson);
        if (!checked.success) {
          this.send(socket, { type: 'error', error: 'bad_frame', message: 'Invalid frame payload' });
          return;
        }
        this.handleFrame(room, session, checked.data as WsClientFrame);
      } catch {
        this.send(socket, { type: 'error', error: 'bad_frame', message: 'Invalid frame JSON' });
      }
    });

    socket.on('close', (_code, reason) => {
      if (session.socket !== socket) return;
      const saidGoodbye = String(reason ?? '') === 'leave';
      session.socket = null;
      session.member.connected = false;
      session.member.lastSeenMs = Date.now();
      room.lastActiveAtMs = Date.now();
      // Remove disconnected member's skip vote
      room.ballot.skipVoteIds = room.ballot.skipVoteIds.filter((id) => id !== session.member.memberId);
      // A host who only refreshed, or went through a tunnel, is back in a moment.
      if (session.member.isHost && !saidGoodbye) setTimeout(() => this.handOverHost(room, session), HOST_BACK_MS + 200).unref?.();
      if (saidGoodbye) {
        this.handOverHost(room, session);
        // Their place is kept on disk, so they get the same one when they come back.
        room.members.delete(session.member.memberId);
        room.tokens.delete(session.token);
      }
      this.broadcastMembers(room);
      this.broadcast(
        room,
        {
          type: 'doodle.drawing',
          memberId: session.member.memberId,
          displayName: session.member.displayName,
          isDrawing: false,
        },
        session.member.memberId,
      );
      this.broadcastBallot(room);
      this.persistRoom(room);
    });
  }

  broadcastUploads(rawCode: string): void {
    const room = this.getRoom(rawCode);
    if (!room) return;
    const uploads = this.store.listUploads(room.code).map(uploadToUnifiedTrack);
    this.broadcast(room, { type: 'uploads', uploads });
  }

  async deleteUpload(
    rawCode: string,
    uploadId: string,
    actor: { userId?: string | null; roomToken?: string | null },
  ): Promise<void> {
    const room = this.getRoom(rawCode);
    if (!room) throw Object.assign(new Error('Room not found'), { statusCode: 404 });

    const isOwnerOrHost = this.canManageRoom(room, actor);
    const session = actor.roomToken ? (this.sessionFor(room, actor.roomToken) ?? undefined) : undefined;
    if (!isOwnerOrHost && !session) {
      throw Object.assign(new Error('Valid room session required.'), { statusCode: 401 });
    }
    if (room.hostOnlyControl && !isOwnerOrHost) {
      throw Object.assign(new Error('Only the host can delete uploaded tracks in Host Mode.'), { statusCode: 403 });
    }

    const removed = this.store.deleteUpload(room.code, uploadId);
    if (!removed) throw Object.assign(new Error('Uploaded track not found'), { statusCode: 404 });

    await this.storage.delete(removed.storageKey);
    if (removed.artworkKey) {
      await this.storage.delete(removed.artworkKey);
    }

    const targetTrackId = `up:${uploadId}`;
    const by = session?.member.displayName ?? room.ownerName ?? 'Host';

    // Scrub deleted upload from ballot nominations if present
    const nextCandidates = room.ballot.candidates.filter((c) => c.track.id !== targetTrackId);
    if (nextCandidates.length !== room.ballot.candidates.length) {
      room.ballot = {
        ...room.ballot,
        candidates: nextCandidates,
        lockedWinnerId: nextCandidates.some((c) => c.id === room.ballot.lockedWinnerId) ? room.ballot.lockedWinnerId : null,
      };
      this.broadcastBallot(room);
    }

    // Scrub deleted upload from queue and update current playback if needed
    const oldIndex = room.queue.index;
    const oldItems = room.queue.items;
    const wasPlayingDeleted = room.playback.track?.id === targetTrackId;
    let nextIndex = oldIndex;
    const nextItems: UnifiedTrack[] = [];
    for (let i = 0; i < oldItems.length; i++) {
      const item = oldItems[i]!;
      if (item.id === targetTrackId) {
        if (i < oldIndex) nextIndex = Math.max(-1, nextIndex - 1);
      } else {
        nextItems.push(item);
      }
    }

    if (nextItems.length !== oldItems.length || wasPlayingDeleted) {
      if (wasPlayingDeleted) {
        // After removing the playing index, nextIndex points at the subsequent track (if one exists)
        const replacement = nextIndex >= 0 && nextIndex < nextItems.length ? nextItems[nextIndex]! : null;
        if (!replacement) nextIndex = nextItems.length > 0 ? nextItems.length - 1 : -1;
        room.queue = { seq: room.queue.seq + 1, index: replacement ? nextIndex : -1, items: nextItems };
        const now = Date.now();
        room.playback = {
          seq: room.playback.seq + 1,
          track: replacement,
          queueSeq: room.queue.seq,
          queueIndex: room.queue.index,
          isPlaying: Boolean(replacement && room.playback.isPlaying),
          positionMs: 0,
          anchorMs: replacement && room.playback.isPlaying ? now + this.switchLeadMs(room, replacement) : 0,
          effectivePositionMs: 0,
          updatedBy: by,
          updatedAtMs: now,
        };
        this.broadcast(room, { type: 'queue', queue: room.queue });
        this.sendState(room, now);
        this.schedulePlaybackTimers(room);
      } else {
        room.queue = { seq: room.queue.seq + 1, index: nextIndex, items: nextItems };
        room.playback = { ...room.playback, queueSeq: room.queue.seq, queueIndex: nextIndex };
        this.broadcast(room, { type: 'queue', queue: room.queue });
      }
    }

    this.broadcastUploads(room.code);
    this.recordActivity(room, 'upload_delete', by, `deleted uploaded track "${removed.title}"`);
    this.persistRoom(room);
  }

  private skipNeeded(room: LiveRoom): number {
    const active = Math.max(1, this.connectedCount(room));
    return Math.max(1, Math.ceil(active / 2));
  }

  private broadcastMembers(room: LiveRoom): void {
    this.broadcast(room, {
      type: 'members',
      members: [...room.members.values()].map((s) => s.member),
      hostOnlyControl: room.hostOnlyControl,
      doodleLocked: room.doodleLocked,
      autoplayEnabled: room.autoplayEnabled,
      crossfadeSec: room.crossfadeSec,
      maxMembers: room.maxMembers,
    });
  }

  private broadcastBallot(room: LiveRoom): void {
    room.ballot.skipNeeded = this.skipNeeded(room);
    this.broadcast(room, { type: 'ballot', ballot: room.ballot });
  }

  private sendState(room: LiveRoom, serverMs = Date.now()): void {
    const playback: RoomPlayback = {
      ...room.playback,
      effectivePositionMs: effectivePositionAt(room.playback, serverMs),
    };
    this.broadcast(room, { type: 'state', playback, serverMs });
  }

  private schedulePlaybackTimers(room: LiveRoom): void {
    if (room.ballotLockTimer) {
      clearTimeout(room.ballotLockTimer);
      room.ballotLockTimer = null;
    }
    if (room.trackEndTimer) {
      clearTimeout(room.trackEndTimer);
      room.trackEndTimer = null;
    }
    const track = room.playback.track;
    if (track && room.picksForTrackId !== track.id) {
      room.picksShown.clear();
      room.signalsSeen.clear();
      this.schedulePicks(room);
    }
    if (!room.playback.isPlaying || !track?.durationSec) return;

    const now = Date.now();
    const posMs = effectivePositionAt(room.playback, now);
    const totalMs = track.durationSec * 1000;
    // A song that is about to start still has all of itself to play after that wait.
    const remainingMs = Math.max(0, totalMs - posMs) + Math.max(0, room.playback.anchorMs - now);

    // Lock Up Next Ballot winner 20s before current track ends
    const lockDelayMs = Math.max(0, remainingMs - SYNC_CONSTANTS.BALLOT_LOCK_LEAD_MS);
    if (remainingMs > 1000 && !room.ballot.lockedWinnerId) {
      room.ballotLockTimer = setTimeout(() => {
        if (room.playback.track?.id !== track.id) return;
        this.lockBallotWinner(room, 'auto');
      }, lockDelayMs);
    }

    // The next song is announced a little before this one ends, so every player can load it and
    // start it right after the last note, or over it when the room has crossfade on.
    const overlapMs = Math.min(room.crossfadeSec * 1000, totalMs / 4);
    const nextAtMs = now + remainingMs + (overlapMs > 0 ? -overlapMs : SYNC_CONSTANTS.SONG_GAP_MS);
    const finish = () => {
      if (room.playback.track?.id !== track.id || !room.playback.isPlaying) return;
      const more = room.queue.index + 1 < room.queue.items.length || room.ballot.candidates.length > 0 || room.autoplayEnabled;
      const endMs = now + remainingMs + 600 - Date.now();
      // Nothing comes next, so let it play to the very end.
      if (!more && endMs > 20) {
        room.trackEndTimer = setTimeout(finish, endMs);
        return;
      }
      this.signal(room, 'finished', track, null);
      void this.advanceTrack(room, 'System', nextAtMs);
    };
    room.trackEndTimer = setTimeout(finish, Math.max(0, nextAtMs - now - SYNC_CONSTANTS.SWITCH_LEAD_MS));
  }

  private lockBallotWinner(room: LiveRoom, by: string, silent = false): BallotCandidate | null {
    if (!room.ballot.candidates.length) return null;
    const sorted = [...room.ballot.candidates].sort((a, b) => {
      if (b.voterIds.length !== a.voterIds.length) return b.voterIds.length - a.voterIds.length;
      return a.createdAtMs - b.createdAtMs;
    });
    const winner = sorted[0]!;
    room.ballot.lockedWinnerId = winner.id;

    // Insert winner immediately after the currently playing track
    const insertAt = room.queue.index >= 0 ? room.queue.index + 1 : 0;
    const nextItems = [...room.queue.items];
    nextItems.splice(insertAt, 0, winner.track);
    room.queue = { ...room.queue, seq: room.queue.seq + 1, items: nextItems };
    room.playback = { ...room.playback, seq: room.playback.seq + 1, queueSeq: room.queue.seq };

    // Start fresh ballot round for the following slot
    room.ballot = {
      roundId: room.ballot.roundId + 1,
      candidates: [],
      lockedWinnerId: null,
      skipVoteIds: room.ballot.skipVoteIds,
      skipNeeded: this.skipNeeded(room),
    };

    if (!silent) {
      this.broadcast(room, { type: 'queue', queue: room.queue });
      this.broadcastBallot(room);
      this.sendState(room);
      this.persistRoom(room);
    }
    this.recordActivity(room, 'ballot_locked', by, `locked "${winner.track.title}" next`);
    return winner;
  }

  /** A new password is for new visitors and old ones alike. Only who is in the room now may stay. */
  private forgetAbsent(room: LiveRoom): void {
    for (const [id, s] of room.members) {
      if (s.member.connected || s.starter) continue;
      room.members.delete(id);
      room.tokens.delete(s.token);
    }
    this.store.deleteGuestSessions(
      room.code,
      [...room.members.values()].map((s) => hashSessionToken(s.token)),
    );
  }

  /** The host has really gone, so somebody who is still here takes over. */
  private handOverHost(room: LiveRoom, left: MemberSession): void {
    if (left.member.connected || !left.member.isHost || this.rooms.get(room.code) !== room) return;
    const next = [...room.members.values()].find((s) => s.member.connected && s !== left);
    if (!next) return;
    left.member.isHost = false;
    next.member.isHost = true;
    this.recordActivity(room, 'host', next.member.displayName, 'is now hosting');
    this.broadcastMembers(room);
    this.persistRoom(room);
  }

  /**
   * A song whose owner only allows it on YouTube itself: put another copy in its place, for
   * everyone. Without one it is skipped, and the room is told why.
   */
  private async replaceIfBroken(room: LiveRoom, track: UnifiedTrack, certain = false): Promise<void> {
    if (track.source !== 'youtube' || (!certain && !room.brokenIds.has(track.id) && (await this.providers.canPlayHere(track)))) return;
    room.brokenIds.add(track.id);
    const copy = await this.providers.anotherCopy(track, room.brokenIds).catch(() => null);
    // Only a listener's own player can say for sure. Without a copy, let it try.
    if (!copy && !certain) {
      room.brokenIds.delete(track.id);
      return;
    }
    const isOn = () => room.playback.track?.id === track.id;
    const inQueue = room.queue.items.some((t) => t.id === track.id);
    if (!inQueue && !isOn()) return;

    if (copy) {
      const swap: UnifiedTrack = { ...copy, fromAutoplay: track.fromAutoplay, reason: track.reason };
      room.queue = { ...room.queue, seq: room.queue.seq + 1, items: room.queue.items.map((t) => (t.id === track.id ? swap : t)) };
      if (isOn()) {
        const now = Date.now();
        room.playback = {
          ...room.playback,
          seq: room.playback.seq + 1,
          track: swap,
          queueSeq: room.queue.seq,
          positionMs: 0,
          anchorMs: room.playback.isPlaying ? now + this.switchLeadMs(room, swap) : now,
          effectivePositionMs: 0,
          updatedAtMs: now,
        };
        this.broadcast(room, { type: 'queue', queue: room.queue });
        this.sendState(room, now);
        this.broadcastLyricPins(room, swap.id);
        this.schedulePlaybackTimers(room);
      } else {
        room.playback = { ...room.playback, queueSeq: room.queue.seq };
        this.broadcast(room, { type: 'queue', queue: room.queue });
      }
      this.persistRoom(room);
      return;
    }

    const message = `"${track.title.slice(0, 60)}" only plays on YouTube itself, so it was skipped.`;
    this.broadcast(room, { type: 'error', error: 'only_on_youtube', message });
    if (isOn()) {
      await this.advanceTrack(room, 'Skipped');
      return;
    }
    const at = room.queue.items.findIndex((t) => t.id === track.id);
    const items = room.queue.items.filter((_, i) => i !== at);
    room.queue = { seq: room.queue.seq + 1, index: at < room.queue.index ? room.queue.index - 1 : room.queue.index, items };
    room.playback = { ...room.playback, queueSeq: room.queue.seq, queueIndex: room.queue.index };
    this.broadcast(room, { type: 'queue', queue: room.queue });
    this.persistRoom(room);
  }

  /**
   * How long to wait before a new song starts, so that everybody hears its first beat
   * together. Short when all of them have it loaded already.
   */
  private switchLeadMs(room: LiveRoom, track: UnifiedTrack): number {
    for (const s of room.members.values()) {
      if (s.member.connected && s.preparedTrackId !== track.id) return SYNC_CONSTANTS.SWITCH_LEAD_MS;
    }
    return SYNC_CONSTANTS.SWITCH_READY_LEAD_MS;
  }

  /** startAtMs: when the song before it ends, if that is what this is waiting for. */
  private async advanceTrack(room: LiveRoom, by: string, startAtMs = 0): Promise<void> {
    if (room.advancing) return;
    room.advancing = true;
    room.ballot.skipVoteIds = [];
    try {
      if (room.ballot.candidates.length > 0 && !room.ballot.lockedWinnerId) {
        this.lockBallotWinner(room, by, true);
      }

      const nextIdx = room.queue.index + 1;
      const now = Date.now();
      if (nextIdx < room.queue.items.length) {
        const nextTrack = room.queue.items[nextIdx]!;
        room.queue = { ...room.queue, seq: room.queue.seq + 1, index: nextIdx };
        room.playback = {
          seq: room.playback.seq + 1,
          track: nextTrack,
          queueSeq: room.queue.seq,
          queueIndex: nextIdx,
          isPlaying: true,
          positionMs: 0,
          anchorMs: Math.max(startAtMs, now + this.switchLeadMs(room, nextTrack)),
          effectivePositionMs: 0,
          updatedBy: by,
          updatedAtMs: now,
        };
        this.broadcast(room, { type: 'queue', queue: room.queue });
        this.broadcastBallot(room);
        this.sendState(room, now);
        this.broadcastLyricPins(room, nextTrack.id);
        this.schedulePlaybackTimers(room);
        void this.replaceIfBroken(room, nextTrack);
        this.recordHistory(room, nextTrack, by);
        this.recordActivity(room, 'track', by, `started "${nextTrack.title}"`);
        this.persistRoom(room);
        return;
      }

      // Queue is empty. Rooms that turned autoplay on carry on with the best pick.
      if (room.autoplayEnabled && this.connectedCount(room) > 0) {
        const seqBefore = room.playback.seq;
        let next = this.usablePicks(room)[0];
        if (!next) {
          await this.refreshPicks(room);
          next = this.usablePicks(room)[0];
        }
        // Somebody may have put a song on while we were looking.
        if (room.playback.seq !== seqBefore) return;
        if (next) {
          const at = Date.now();
          const track: UnifiedTrack = { ...next, fromAutoplay: true };
          const items = [...room.queue.items, track].slice(-80);
          room.queue = { seq: room.queue.seq + 1, index: items.length - 1, items };
          room.playback = {
            seq: room.playback.seq + 1,
            track,
            queueSeq: room.queue.seq,
            queueIndex: room.queue.index,
            isPlaying: true,
            positionMs: 0,
            anchorMs: Math.max(startAtMs, at + this.switchLeadMs(room, track)),
            effectivePositionMs: 0,
            updatedBy: 'Autoplay',
            updatedAtMs: at,
          };
          this.broadcast(room, { type: 'queue', queue: room.queue });
          this.broadcastBallot(room);
          this.sendState(room, at);
          this.broadcastLyricPins(room, track.id);
          this.schedulePlaybackTimers(room);
          this.recordHistory(room, track, 'Autoplay');
          this.persistRoom(room);
          return;
        }
      }

      // Queue exhausted
      room.playback = {
        ...room.playback,
        seq: room.playback.seq + 1,
        isPlaying: false,
        positionMs: 0,
        anchorMs: now,
        effectivePositionMs: 0,
        updatedBy: by,
        updatedAtMs: now,
      };
      this.broadcastBallot(room);
      this.sendState(room, now);
      this.schedulePlaybackTimers(room);
      this.persistRoom(room);
    } finally {
      room.advancing = false;
    }
  }

  private signal(room: LiveRoom, kind: SignalKind, track: UnifiedTrack, person: string | null): void {
    const key = `${kind}|${person ?? ''}|${songKey(track.title, track.artist)}`;
    if (room.signalsSeen.has(key)) return;
    room.signalsSeen.add(key);
    this.store.addSignal(room.code, { kind, title: track.title, artist: track.artist, person, atMs: Date.now() });
  }

  /** Picks that are still worth offering: not queued, not just played. */
  private usablePicks(room: LiveRoom): UnifiedTrack[] {
    const taken = new Set(room.queue.items.slice(-40).map((t) => songKey(t.title, t.artist)));
    return room.picks.filter((t) => !taken.has(songKey(t.title, t.artist)));
  }

  private schedulePicks(room: LiveRoom): void {
    if (room.picksTimer) clearTimeout(room.picksTimer);
    room.picksTimer = setTimeout(() => {
      room.picksTimer = null;
      void this.refreshPicks(room);
    }, PICKS_DELAY_MS);
    room.picksTimer.unref?.();
  }

  private async refreshPicks(room: LiveRoom): Promise<void> {
    if (this.connectedCount(room) === 0) return;
    const history = this.store.listHistory(room.code, 60);
    const current = room.playback.track ?? history[0]?.track ?? null;
    if (!current) return;
    const run = ++room.picksRun;
    room.picksForTrackId = room.playback.track?.id ?? null;
    room.picksLoading = true;
    this.broadcast(room, { type: 'picks', picks: room.picks, loading: true });

    let picks: UnifiedTrack[] = [];
    try {
      picks = await this.reco.pick({
        current,
        queue: room.queue.items,
        history,
        signals: this.store.listSignals(room.code),
        present: [...room.members.values()].filter((s) => s.member.connected).map((s) => s.member.displayName),
        alreadyShown: room.picksShown,
      });
    } catch (err) {
      console.warn('[picks]', err instanceof Error ? err.message : err);
    }
    if (run !== room.picksRun) return;
    // Running out of new songs: let the earlier ones come round again next time.
    if (picks.length < 4) room.picksShown.clear();
    for (const t of picks) room.picksShown.add(songKey(t.title, t.artist));
    room.picks = picks;
    room.picksLoading = false;
    this.broadcast(room, { type: 'picks', picks, loading: false });
  }

  private broadcastLyricPins(room: LiveRoom, trackId: string): void {
    const pins = this.store.listLyricPins(room.code, trackId);
    this.broadcast(room, { type: 'lyric.pins', trackId, pins });
  }

  private sanitizeTrack(track: UnifiedTrack): UnifiedTrack | null {
    if (!track || typeof track.id !== 'string' || typeof track.title !== 'string') return null;
    if (track.source !== 'upload' && !isStreamableTrackSource(track.source)) return null;
    return {
      id: track.id.slice(0, 200),
      source: track.source,
      sourceTrackId: String(track.sourceTrackId || '').slice(0, 200),
      title: track.title.trim().slice(0, 180) || 'Untitled',
      artist: String(track.artist || 'Unknown Artist').trim().slice(0, 160),
      album: track.album ? String(track.album).slice(0, 160) : null,
      durationSec: typeof track.durationSec === 'number' && Number.isFinite(track.durationSec) && track.durationSec >= 0 ? track.durationSec : null,
      artworkUrl: typeof track.artworkUrl === 'string' && (track.artworkUrl.startsWith('http://') || track.artworkUrl.startsWith('https://') || track.artworkUrl.startsWith('/api/')) ? track.artworkUrl : null,
      formatLabel: String(track.formatLabel || 'Stream').slice(0, 60),
      uploadedBy: track.uploadedBy ? String(track.uploadedBy).slice(0, 40) : null,
      fromAutoplay: Boolean(track.fromAutoplay),
      losslessLabel: track.losslessLabel ? String(track.losslessLabel).slice(0, 40) : null,
      reason: track.reason ? String(track.reason).slice(0, 140) : null,
    };
  }

  private handleFrame(room: LiveRoom, session: MemberSession, frame: WsClientFrame): void {
    const now = Date.now();
    if (frame.type !== 'ping' && !this.frameLimiter.allow(`ws:${session.member.memberId}`, 45, 5000)) {
      return;
    }
    session.member.lastSeenMs = now;
    room.lastActiveAtMs = now;
    const lockedForUser = room.hostOnlyControl && !session.member.isHost;

    switch (frame.type) {
      case 'ping': {
        this.send(session.socket, { type: 'pong', clientMs: Number(frame.clientMs) || now, serverMs: now });
        return;
      }
      case 'syncQueue': {
        this.send(session.socket, { type: 'queue', queue: room.queue });
        return;
      }
      case 'report':
        session.preparedTrackId = frame.preparedTrackId ?? null;
        return;
      case 'control': {
        if (
          frame.action === 'setHostOnlyControl' ||
          frame.action === 'setDoodleLock' ||
          frame.action === 'setCrossfade' ||
          frame.action === 'setAutoplay' ||
          frame.action === 'kick'
        ) {
          if (!session.member.isHost) {
            this.send(session.socket, { type: 'error', error: 'host_only', message: 'Only the host can change host controls.' });
            return;
          }
        } else if (lockedForUser && frame.action !== 'queueAdd') {
          this.send(session.socket, { type: 'error', error: 'locked', message: 'Host Mode is active. Use Vote-to-Skip or nominate a track.' });
          return;
        }
        this.handleControl(room, session, frame, now);
        return;
      }
      case 'vote.nominate': {
        const clean = this.sanitizeTrack(frame.track);
        if (!clean) return;
        const exists = room.ballot.candidates.some((c) => c.track.id === clean.id);
        if (exists) return;
        if (room.ballot.candidates.length >= 12) {
          this.send(session.socket, { type: 'error', error: 'ballot_full', message: 'Ballot has reached 12 nominees.' });
          return;
        }
        room.ballot.candidates.push({
          id: randomUUID(),
          track: clean,
          nominatedById: session.member.memberId,
          nominatedByName: session.member.displayName,
          voterIds: [session.member.memberId],
          createdAtMs: now,
        });
        this.broadcastBallot(room);
        this.signal(room, 'nominated', clean, session.member.displayName);
        this.recordActivity(room, 'nominate', session.member.displayName, `nominated "${clean.title}"`);
        return;
      }
      case 'vote.toggle': {
        const cand = room.ballot.candidates.find((c) => c.id === frame.candidateId);
        if (!cand) return;
        const idx = cand.voterIds.indexOf(session.member.memberId);
        if (idx >= 0) cand.voterIds.splice(idx, 1);
        else {
          cand.voterIds.push(session.member.memberId);
          this.signal(room, 'voted', cand.track, session.member.displayName);
        }
        this.broadcastBallot(room);
        return;
      }
      case 'vote.remove': {
        const cand = room.ballot.candidates.find((c) => c.id === frame.candidateId);
        if (!cand) return;
        if (cand.nominatedById !== session.member.memberId && !session.member.isHost) return;
        room.ballot.candidates = room.ballot.candidates.filter((c) => c.id !== frame.candidateId);
        this.broadcastBallot(room);
        return;
      }
      case 'vote.lockNow': {
        if (lockedForUser) {
          this.send(session.socket, { type: 'error', error: 'locked', message: 'Only the host can lock the ballot early.' });
          return;
        }
        this.lockBallotWinner(room, session.member.displayName);
        return;
      }
      case 'vote.skip': {
        if (!room.playback.track) return;
        const id = session.member.memberId;
        if (room.ballot.skipVoteIds.includes(id)) {
          room.ballot.skipVoteIds = room.ballot.skipVoteIds.filter((v) => v !== id);
        } else {
          room.ballot.skipVoteIds.push(id);
        }
        const needed = this.skipNeeded(room);
        room.ballot.skipNeeded = needed;
        this.broadcastBallot(room);
        if (room.ballot.skipVoteIds.length >= needed) {
          this.recordActivity(room, 'vote_skip', 'Room', 'voted to skip');
          this.signal(room, 'vote_skipped', room.playback.track, null);
          void this.advanceTrack(room, 'Vote');
        }
        return;
      }
      case 'chat.send': {
        if (now - session.lastChatAtMs < 250) return;
        session.lastChatAtMs = now;
        const text = String(frame.text ?? '').trim().slice(0, SYNC_CONSTANTS.MAX_CHAT_LEN);
        if (!text) return;
        const message: ChatMessage = {
          id: randomUUID(),
          memberId: session.member.memberId,
          displayName: session.member.displayName,
          avatarColor: session.member.avatarColor,
          text,
          replyToId: frame.replyToId ? String(frame.replyToId).slice(0, 80) : null,
          createdAtMs: now,
        };
        this.store.saveMessage(room.code, message, SYNC_CONSTANTS.MAX_CHAT_HISTORY);
        this.broadcast(room, { type: 'chat.message', message });
        return;
      }
      case 'chat.typing': {
        this.broadcast(
          room,
          {
            type: 'chat.typing',
            memberId: session.member.memberId,
            displayName: session.member.displayName,
            isTyping: Boolean(frame.isTyping),
          },
          session.member.memberId,
        );
        return;
      }
      case 'chat.seen': {
        if (session.seenMessageId === frame.messageId) return;
        session.seenMessageId = frame.messageId;
        this.broadcast(room, {
          type: 'chat.seen',
          memberId: session.member.memberId,
          displayName: session.member.displayName,
          messageId: frame.messageId,
        });
        return;
      }
      case 'track.broken': {
        const track = [room.playback.track, ...room.queue.items].find((t) => t?.id === frame.trackId);
        // Only YouTube songs can be refused like this, and once is enough however many people say so.
        if (track?.source !== 'youtube' || room.brokenIds.has(track.id)) return;
        void this.replaceIfBroken(room, track, true);
        return;
      }
      case 'lyric.line': {
        if (lockedForUser) return;
        // Every room gets these timings, so only for the song this room is hearing.
        if (room.playback.track?.id !== frame.trackId) return;
        const anchors = frame.anchors.map((a) => ({ songMs: Math.round(a.songMs), lyricMs: Math.round(a.lyricMs) }));
        this.store.saveLyricAnchors(frame.trackId, frame.sourceId, anchors);
        this.broadcast(room, { type: 'lyric.line', trackId: frame.trackId, sourceId: frame.sourceId, anchors, by: session.member.displayName });
        return;
      }
      case 'chat.clear': {
        if (!session.member.isHost && room.hostOnlyControl) {
          this.send(session.socket, { type: 'error', error: 'host_only', message: 'Only the host can clear chat in Host Mode.' });
          return;
        }
        this.store.clearMessages(room.code);
        for (const s of room.members.values()) s.seenMessageId = null;
        this.broadcast(room, { type: 'chat.cleared' });
        this.recordActivity(room, 'chat_clear', session.member.displayName, 'cleared the chat');
        return;
      }
      case 'reaction': {
        if (now - session.lastReactionAtMs < 180) return;
        session.lastReactionAtMs = now;
        const allowed = ALLOWED_REACTION_SYMBOLS as readonly string[];
        if (!allowed.includes(frame.symbol)) return;
        if (room.playback.track) this.signal(room, 'reacted', room.playback.track, session.member.displayName);
        this.broadcast(room, {
          type: 'reaction',
          id: randomUUID(),
          symbol: frame.symbol,
          by: session.member.displayName,
          memberId: session.member.memberId,
          atMs: now,
        });
        return;
      }
      case 'doodle.stroke': {
        if (room.doodleLocked) {
          this.send(session.socket, {
            type: 'error',
            error: 'doodle_locked',
            message: 'Doodle canvas is locked — host must unlock to draw or erase.',
          });
          return;
        }
        if (now - session.lastDoodleAtMs < 40) return;
        session.lastDoodleAtMs = now;
        const s = frame.stroke;
        if (!s || !Array.isArray(s.points) || s.points.length < 1) return;
        const points = s.points
          .slice(0, SYNC_CONSTANTS.MAX_DOODLE_POINTS)
          .filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
          .map((p) => ({
            x: Math.min(1, Math.max(0, Number(p.x))),
            y: Math.min(1, Math.max(0, Number(p.y))),
          }));
        if (!points.length) return;
        const color = /^#[0-9a-fA-F]{6}$/.test(String(s.color)) ? String(s.color) : '#efe7e2';
        const width = Math.min(0.04, Math.max(0.0015, Number(s.width) || 0.004));
        const stroke: DoodleStroke = {
          id: randomUUID(),
          memberId: session.member.memberId,
          displayName: session.member.displayName,
          color,
          width,
          points,
          floating: Boolean(s.floating),
          createdAtMs: now,
        };
        if (!stroke.floating) {
          this.store.saveDoodle(room.code, stroke, SYNC_CONSTANTS.MAX_DOODLE_STROKES);
        }
        this.broadcast(room, { type: 'doodle.patch', op: 'stroke', stroke });
        return;
      }
      case 'doodle.drawing': {
        if (room.doodleLocked) return;
        this.broadcast(
          room,
          {
            type: 'doodle.drawing',
            memberId: session.member.memberId,
            displayName: session.member.displayName,
            isDrawing: Boolean(frame.isDrawing),
          },
          session.member.memberId,
        );
        return;
      }
      case 'doodle.undo': {
        if (room.doodleLocked) {
          this.send(session.socket, {
            type: 'error',
            error: 'doodle_locked',
            message: 'Doodle canvas is locked — host must unlock before erasing.',
          });
          return;
        }
        const list = this.store.listDoodles(room.code);
        const target = frame.strokeId
          ? list.find((d) => d.id === frame.strokeId && (d.memberId === session.member.memberId || session.member.isHost))
          : [...list].reverse().find((d) => d.memberId === session.member.memberId);
        if (!target) return;
        this.store.deleteDoodle(room.code, target.id);
        this.broadcast(room, { type: 'doodle.patch', op: 'undo', strokeId: target.id });
        return;
      }
      case 'doodle.clear': {
        if (room.doodleLocked) {
          this.send(session.socket, {
            type: 'error',
            error: 'doodle_locked',
            message: 'Doodle canvas is locked — host must unlock before clearing.',
          });
          return;
        }
        if (!session.member.isHost && room.hostOnlyControl) {
          this.send(session.socket, { type: 'error', error: 'host_only', message: 'Only the host can clear the canvas.' });
          return;
        }
        this.store.clearDoodles(room.code);
        this.broadcast(room, { type: 'doodle.patch', op: 'clear' });
        this.recordActivity(room, 'doodle_clear', session.member.displayName, 'cleared the doodle canvas');
        return;
      }
      case 'lyric.pin': {
        const trackId = String(frame.trackId || '').slice(0, 200);
        const text = String(frame.text || '').trim().slice(0, SYNC_CONSTANTS.MAX_PIN_LEN);
        const lineTimeMs = Math.max(0, Math.round(Number(frame.lineTimeMs) || 0));
        if (!trackId || !text) return;
        const pin: LyricPin = {
          id: randomUUID(),
          trackId,
          lineTimeMs,
          memberId: session.member.memberId,
          displayName: session.member.displayName,
          avatarColor: session.member.avatarColor,
          text,
          createdAtMs: now,
        };
        this.store.saveLyricPin(room.code, pin);
        if (room.playback.track?.id === trackId) this.signal(room, 'pinned', room.playback.track, session.member.displayName);
        this.broadcastLyricPins(room, trackId);
        this.recordActivity(room, 'lyric_pin', session.member.displayName, 'pinned a lyric note');
        return;
      }
      case 'picks.refresh': {
        if (!room.picksLoading) void this.refreshPicks(room);
        return;
      }
      case 'picks.dismiss': {
        const pick = room.picks.find((t) => t.id === frame.trackId);
        if (!pick) return;
        this.signal(room, 'dismissed', pick, session.member.displayName);
        room.picks = room.picks.filter((t) => t.id !== pick.id);
        this.broadcast(room, { type: 'picks', picks: room.picks, loading: room.picksLoading });
        if (room.picks.length < 3 && !room.picksLoading) void this.refreshPicks(room);
        return;
      }
    }
  }

  private handleControl(room: LiveRoom, session: MemberSession, frame: Extract<WsClientFrame, { type: 'control' }>, now: number): void {
    const by = session.member.displayName;
    switch (frame.action) {
      case 'play': {
        if (!room.playback.track) return;
        const pos = frame.positionMs !== undefined ? Math.max(0, Math.round(frame.positionMs)) : effectivePositionAt(room.playback, now);
        room.playback = {
          ...room.playback,
          seq: room.playback.seq + 1,
          isPlaying: true,
          positionMs: pos,
          anchorMs: now + SYNC_CONSTANTS.PLAY_LEAD_MS,
          effectivePositionMs: pos,
          updatedBy: by,
          updatedAtMs: now,
        };
        this.sendState(room, now);
        this.schedulePlaybackTimers(room);
        this.persistRoom(room);
        return;
      }
      case 'pause': {
        if (!room.playback.track) return;
        const pos = frame.positionMs !== undefined ? Math.max(0, Math.round(frame.positionMs)) : effectivePositionAt(room.playback, now);
        room.playback = {
          ...room.playback,
          seq: room.playback.seq + 1,
          isPlaying: false,
          positionMs: pos,
          anchorMs: now,
          effectivePositionMs: pos,
          updatedBy: by,
          updatedAtMs: now,
        };
        this.sendState(room, now);
        this.schedulePlaybackTimers(room);
        this.persistRoom(room);
        return;
      }
      case 'seek': {
        if (!room.playback.track) return;
        const maxMs = room.playback.track.durationSec ? room.playback.track.durationSec * 1000 : Number.MAX_SAFE_INTEGER;
        const pos = Math.min(maxMs, Math.max(0, Math.round(frame.positionMs)));
        room.playback = {
          ...room.playback,
          seq: room.playback.seq + 1,
          positionMs: pos,
          anchorMs: room.playback.isPlaying ? now + SYNC_CONSTANTS.PLAY_LEAD_MS : now,
          effectivePositionMs: pos,
          updatedBy: by,
          updatedAtMs: now,
        };
        this.sendState(room, now);
        this.schedulePlaybackTimers(room);
        this.persistRoom(room);
        return;
      }
      case 'next': {
        const leaving = room.playback.track;
        // Several people pressing Next together should skip one song, not several.
        if (frame.trackId && frame.trackId !== leaving?.id) return;
        if (leaving?.durationSec && effectivePositionAt(room.playback, now) < leaving.durationSec * 1000 * SKIP_BEFORE) {
          this.signal(room, 'skipped', leaving, by);
        }
        void this.advanceTrack(room, by);
        return;
      }
      case 'previous': {
        const pos = effectivePositionAt(room.playback, now);
        if (pos > SYNC_CONSTANTS.BACK_RESTARTS_AFTER_SEC * 1000 || room.queue.index <= 0) {
          room.playback = {
            ...room.playback,
            seq: room.playback.seq + 1,
            positionMs: 0,
            anchorMs: room.playback.isPlaying ? now + SYNC_CONSTANTS.PLAY_LEAD_MS : now,
            effectivePositionMs: 0,
            updatedBy: by,
            updatedAtMs: now,
          };
          this.sendState(room, now);
          this.schedulePlaybackTimers(room);
          this.persistRoom(room);
          return;
        }
        const prevIdx = room.queue.index - 1;
        const prevTrack = room.queue.items[prevIdx]!;
        room.queue = { ...room.queue, seq: room.queue.seq + 1, index: prevIdx };
        room.playback = {
          seq: room.playback.seq + 1,
          track: prevTrack,
          queueSeq: room.queue.seq,
          queueIndex: prevIdx,
          isPlaying: true,
          positionMs: 0,
          anchorMs: now + this.switchLeadMs(room, prevTrack),
          effectivePositionMs: 0,
          updatedBy: by,
          updatedAtMs: now,
        };
        room.ballot.skipVoteIds = [];
        this.broadcast(room, { type: 'queue', queue: room.queue });
        this.broadcastBallot(room);
        this.sendState(room, now);
        this.broadcastLyricPins(room, prevTrack.id);
        this.schedulePlaybackTimers(room);
        this.persistRoom(room);
        return;
      }
      case 'setTrack': {
        const clean = this.sanitizeTrack(frame.track);
        if (!clean) return;
        const existingIdx = room.queue.items.findIndex((t) => t.id === clean.id);
        let qIdx = existingIdx;
        if (qIdx < 0) {
          const insertAt = room.queue.index >= 0 ? room.queue.index + 1 : 0;
          const nextItems = [...room.queue.items];
          nextItems.splice(insertAt, 0, clean);
          room.queue = { seq: room.queue.seq + 1, index: insertAt, items: nextItems };
          qIdx = insertAt;
        } else {
          room.queue = { ...room.queue, seq: room.queue.seq + 1, index: qIdx };
        }
        const pos = Math.max(0, Math.round(frame.positionMs ?? 0));
        const playing = frame.isPlaying ?? true;
        const leadMs = room.playback.track?.id === clean.id ? SYNC_CONSTANTS.PLAY_LEAD_MS : this.switchLeadMs(room, clean);
        room.playback = {
          seq: room.playback.seq + 1,
          track: clean,
          queueSeq: room.queue.seq,
          queueIndex: qIdx,
          isPlaying: playing,
          positionMs: pos,
          anchorMs: playing ? now + leadMs : now,
          effectivePositionMs: pos,
          updatedBy: by,
          updatedAtMs: now,
        };
        room.ballot.skipVoteIds = [];
        this.broadcast(room, { type: 'queue', queue: room.queue });
        this.broadcastBallot(room);
        this.sendState(room, now);
        this.broadcastLyricPins(room, clean.id);
        this.schedulePlaybackTimers(room);
        void this.replaceIfBroken(room, clean);
        this.signal(room, 'queued', clean, by);
        this.recordHistory(room, clean, by);
        this.recordActivity(room, 'track', by, `put on "${clean.title}"`);
        this.persistRoom(room);
        return;
      }
      case 'setQueue': {
        const cleanItems = (frame.items ?? []).map((t) => this.sanitizeTrack(t)).filter((t): t is UnifiedTrack => t !== null).slice(0, 60);
        const idx = Math.min(cleanItems.length - 1, Math.max(-1, frame.queueIndex));
        room.queue = { seq: room.queue.seq + 1, index: idx, items: cleanItems };
        room.playback = { ...room.playback, queueSeq: room.queue.seq, queueIndex: idx };
        this.broadcast(room, { type: 'queue', queue: room.queue });
        this.persistRoom(room);
        return;
      }
      case 'queueAdd': {
        const lockedForUser = room.hostOnlyControl && !session.member.isHost;
        const additions = (frame.tracks ?? []).map((t) => this.sanitizeTrack(t)).filter((t): t is UnifiedTrack => t !== null).slice(0, 20);
        if (!additions.length) return;
        const nextItems = [...room.queue.items];
        if (frame.playNext && !lockedForUser && room.queue.index >= 0) {
          nextItems.splice(room.queue.index + 1, 0, ...additions);
        } else {
          nextItems.push(...additions);
        }
        const wasEmpty = !room.playback.track;
        room.queue = {
          seq: room.queue.seq + 1,
          index: wasEmpty && !lockedForUser ? 0 : room.queue.index,
          items: nextItems.slice(0, 80),
        };
        this.broadcast(room, { type: 'queue', queue: room.queue });
        if (wasEmpty && !lockedForUser) {
          const first = room.queue.items[0]!;
          room.playback = {
            seq: room.playback.seq + 1,
            track: first,
            queueSeq: room.queue.seq,
            queueIndex: 0,
            isPlaying: true,
            positionMs: 0,
            anchorMs: now + this.switchLeadMs(room, first),
            effectivePositionMs: 0,
            updatedBy: by,
            updatedAtMs: now,
          };
          this.sendState(room, now);
          this.broadcastLyricPins(room, first.id);
          this.schedulePlaybackTimers(room);
          this.recordHistory(room, first, by);
        }
        for (const t of additions) void this.replaceIfBroken(room, t);
        for (const t of additions.slice(0, 8)) this.signal(room, 'queued', t, by);
        this.recordActivity(room, 'queue_add', by, `added "${additions[0]!.title}"`);
        this.persistRoom(room);
        return;
      }
      case 'queueMove': {
        const currentTrackId = room.playback.track?.id;
        const nextItems = moveArrayItem(room.queue.items, frame.fromIndex, frame.toIndex);
        const nextIndex = currentTrackId ? nextItems.findIndex((t) => t.id === currentTrackId) : room.queue.index;
        room.queue = { seq: room.queue.seq + 1, index: nextIndex, items: nextItems };
        room.playback = { ...room.playback, queueSeq: room.queue.seq, queueIndex: nextIndex };
        this.broadcast(room, { type: 'queue', queue: room.queue });
        this.persistRoom(room);
        return;
      }
      case 'queueRemove': {
        if (frame.index < 0 || frame.index >= room.queue.items.length) return;
        const nextItems = [...room.queue.items];
        nextItems.splice(frame.index, 1);
        let nextIndex = room.queue.index;
        if (frame.index <= nextIndex) nextIndex = Math.max(-1, nextIndex - 1);
        room.queue = { seq: room.queue.seq + 1, index: nextIndex, items: nextItems };
        room.playback = { ...room.playback, queueSeq: room.queue.seq, queueIndex: nextIndex };
        this.broadcast(room, { type: 'queue', queue: room.queue });
        this.persistRoom(room);
        return;
      }
      case 'queueClear': {
        const keep = room.queue.index >= 0 ? room.queue.items.slice(0, room.queue.index + 1) : [];
        room.queue = { seq: room.queue.seq + 1, index: keep.length ? keep.length - 1 : -1, items: keep };
        room.playback = { ...room.playback, queueSeq: room.queue.seq, queueIndex: room.queue.index };
        this.broadcast(room, { type: 'queue', queue: room.queue });
        this.persistRoom(room);
        return;
      }
      case 'setHostOnlyControl': {
        room.hostOnlyControl = Boolean(frame.enabled);
        this.broadcastMembers(room);
        this.recordActivity(room, 'mode', by, room.hostOnlyControl ? 'enabled Host Mode' : 'enabled Shared Mode');
        this.persistRoom(room);
        return;
      }
      case 'setDoodleLock': {
        room.doodleLocked = Boolean(frame.enabled);
        this.broadcastMembers(room);
        this.recordActivity(
          room,
          'doodle_lock',
          by,
          room.doodleLocked ? 'locked the doodle canvas' : 'unlocked the doodle canvas',
        );
        this.persistRoom(room);
        return;
      }
      case 'setAutoplay': {
        room.autoplayEnabled = Boolean(frame.enabled);
        this.broadcastMembers(room);
        this.persistRoom(room);
        return;
      }
      case 'setCrossfade': {
        const allowed = [0, 3, 6, 9, 12];
        room.crossfadeSec = allowed.includes(frame.seconds) ? frame.seconds : 6;
        // The next song starts earlier or later now.
        this.schedulePlaybackTimers(room);
        this.broadcastMembers(room);
        this.persistRoom(room);
        return;
      }
      case 'kick': {
        const target = room.members.get(frame.memberId);
        if (!target || target.member.memberId === session.member.memberId) return;
        this.send(target.socket, { type: 'bye', reason: 'kicked' });
        target.socket?.close(1000, 'kicked');
        room.tokens.delete(target.token);
        room.members.delete(target.member.memberId);
        this.store.deleteSession(room.code, hashSessionToken(target.token));
        this.broadcastMembers(room);
        this.recordActivity(room, 'kick', by, `removed ${target.member.displayName}`);
        return;
      }
    }
  }

  private async sweepExpiredRooms(): Promise<void> {
    const now = Date.now();
    this.store.pruneExpiredSessions(now);
    const staleSessionCutoff = now - 30 * 60_000;
    for (const room of this.rooms.values()) {
      for (const [id, session] of room.members) {
        if (!session.member.connected && session.member.lastSeenMs < staleSessionCutoff) {
          room.tokens.delete(session.token);
          room.members.delete(id);
        }
      }
    }
    const cutoff = now - KEEP_EMPTY_ROOMS_MS;
    // A room where nothing was ever played was most likely a try, or somebody filling the disk.
    const expired = this.store.listExpiredRooms(cutoff, now - 24 * 60 * 60_000);
    for (const code of expired) {
      const live = this.rooms.get(code);
      if (live && this.connectedCount(live) > 0) continue;
      if (live?.ballotLockTimer) clearTimeout(live.ballotLockTimer);
      if (live?.trackEndTimer) clearTimeout(live.trackEndTimer);
      this.rooms.delete(code);
      this.store.deleteRoom(code);
      await this.storage.deletePrefix(`uploads/${code}`);
    }
  }
}
