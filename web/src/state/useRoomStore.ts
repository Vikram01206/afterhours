import { create } from 'zustand';
import {
  EMPTY_BALLOT,
  EMPTY_PLAYBACK,
  EMPTY_QUEUE,
  SYNC_CONSTANTS,
  ServerClock,
  effectivePositionAt,
  msUntilAnchor,
  type AuthResponse,
  type AuthUser,
  type BallotState,
  type ChatMessage,
  type ControlAction,
  type DoodleStroke,
  type JoinRoomResponse,
  addAnchor,
  copiesOf,
  type ChatSeen,
  type LyricAnchor,
  type LyricPin,
  type LyricsPayload,
  type RoomActivity,
  type RoomHistoryEntry,
  type RoomMember,
  type RoomPlayback,
  type RoomQueue,
  type RoomSummary,
  type UnifiedTrack,
  type WsClientFrame,
  type WsServerFrame,
} from '@afterhours/shared';
import { audioEngine, type SyncTelemetry } from '../audio/engine';
import { youtubeEmbed, type SwitchPlan } from '../audio/youtubeEmbed';
import { ambientBed, type AmbientMode } from '../audio/ambient';
import { apiUrl, wsUrl } from '../config';
import { keepLine, keptLine } from '../lib/lyricLines';
import { usePrefs } from '../lib/prefs';
import { giveUpSeat, keepSeat, seatIn, type Seat } from '../lib/seats';

function isEmbedTrack(track: UnifiedTrack | null | undefined, youtubeMode: 'stream' | 'embed'): boolean {
  return Boolean(track && track.source === 'youtube' && youtubeMode === 'embed');
}

/** Until the server says. Any real address plays YouTube through its own player; only a home setup streams it. */
const DEFAULT_YOUTUBE_MODE: 'stream' | 'embed' =
  typeof window !== 'undefined' && !/^(localhost|127\.|\[::1\])/.test(window.location.hostname) ? 'embed' : 'stream';

const PROFILE_KEY = 'afterhours:displayName';
const SESSION_KEY = 'afterhours:session';
const HOST_TOKENS_KEY = 'afterhours:hostTokens';
const AUTH_TOKEN_KEY = 'afterhours:authToken';

interface SavedSession {
  code: string;
  token: string;
  displayName: string;
}

export interface LiveReaction {
  id: string;
  symbol: string;
  by: string;
  memberId: string;
  /** Sideways drift in pixels, so a burst fans out. */
  drift: number;
}

export interface LiveToast {
  id: string;
  title: string;
  subtitle?: string;
  tone?: 'brass' | 'neutral' | 'error';
}

export interface RoomStoreState {
  // Local zero-login profile
  displayName: string;
  setDisplayName: (name: string) => void;
  toasts: LiveToast[];
  pushToast: (toast: Omit<LiveToast, 'id'>) => void;
  dismissToast: (id: string) => void;

  // Account (optional — guest-first!)
  authUser: AuthUser | null;
  authToken: string | null;
  initAuth: () => Promise<void>;
  logout: () => Promise<void>;

  // Lobby
  rooms: RoomSummary[];
  myRooms: RoomSummary[];
  lobbyLoading: boolean;
  lobbyError: string | null;
  fetchRooms: () => Promise<void>;

  // Active room
  code: string | null;
  roomName: string;
  roomDescription: string;
  isPublic: boolean;
  ownerUserId: string | null;
  ownerName: string | null;
  hasPassword: boolean;
  token: string | null;
  you: RoomMember | null;
  members: RoomMember[];
  maxMembers: number;
  hostOnlyControl: boolean;
  doodleLocked: boolean;
  autoplayEnabled: boolean;
  crossfadeSec: number;
  playback: RoomPlayback;
  queue: RoomQueue;
  ballot: BallotState;
  messages: ChatMessage[];
  typingNames: Record<string, string>;
  unreadChatCount: number;
  chatVisible: boolean;
  doodles: DoodleStroke[];
  doodleDrawingNames: Record<string, string>;
  floatingDoodles: DoodleStroke[];
  lyricPins: LyricPin[];
  /** Who has read up to where, by member. Null when the server does not know about it. */
  seen: Record<string, ChatSeen> | null;
  uploads: UnifiedTrack[];
  history: RoomHistoryEntry[];
  activity: RoomActivity[];
  reactions: LiveReaction[];

  // Sync & connection
  connection: 'offline' | 'connecting' | 'live';
  clockSynced: boolean;
  roundTripMs: number;
  telemetry: SyncTelemetry;
  error: string | null;

  // Local audio player state
  youtubeMode: 'stream' | 'embed';
  audioStatus: 'idle' | 'loading' | 'playing' | 'paused' | 'error';
  audioError: string | null;
  playheadSec: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  locallyPaused: boolean;
  autoplayBlocked: boolean;
  ambientMode: AmbientMode;
  ambientVolume: number;

  // Lyrics
  lyrics: LyricsPayload | null;
  /** The song those words belong to. They stay a moment longer than it does, so the page does not jump. */
  lyricsFor: string | null;
  lyricsLoading: boolean;
  lyricOffsetSec: number;
  /** How these words were lined up with this recording. Null while there are no words. */
  lyricAnchors: LyricAnchor[] | null;
  /** Whether lining them up does it for the whole room. An older server cannot, so then it is only for you. */
  lyricsShared: boolean;
  /** Say that this line is being sung at this moment of the song. It moves the words for everyone. */
  lineUpLyrics: (songMs: number, lyricMs: number) => void;
  clearLyricLine: () => void;
  setLyricOffsetSec: (sec: number) => void;

  // Songs the server thinks fit next, shared by the whole room
  picks: UnifiedTrack[];
  picksLoading: boolean;

  // Actions
  createRoom: (opts: { name?: string; description?: string; isPublic?: boolean; openAccess?: boolean; password?: string; displayName: string; hostOnlyControl?: boolean; maxMembers?: number }) => Promise<string>;
  updateRoom: (code: string, patch: { name?: string; description?: string; isPublic?: boolean; password?: string; clearPassword?: boolean; hostOnlyControl?: boolean; doodleLocked?: boolean; autoplayEnabled?: boolean; crossfadeSec?: number; maxMembers?: number }) => Promise<void>;
  deleteRoom: (code: string) => Promise<void>;
  clearHistory: (code: string) => Promise<void>;
  joinRoom: (code: string, displayName: string, password?: string) => Promise<string>;
  tryResumeSession: (code: string) => boolean;
  leaveRoom: () => void;
  sendControl: (action: ControlAction) => void;
  togglePlayLocalOrRoom: () => void;
  /** Pause and carry on for this listener only, from a lock screen or headphones. */
  pauseHere: () => void;
  resumeHere: () => void;
  unlockAudio: () => void;
  setVolume: (vol: number, muted?: boolean) => void;
  setAmbient: (mode: AmbientMode, vol?: number) => void;

  // Social actions
  nominateTrack: (track: UnifiedTrack) => void;
  toggleVote: (candidateId: string) => void;
  removeCandidate: (candidateId: string) => void;
  lockBallotNow: () => void;
  voteSkip: () => void;
  sendChat: (text: string, replyToId?: string | null) => void;
  sendTyping: (isTyping: boolean) => void;
  clearChat: () => void;
  setChatVisible: (visible: boolean) => void;
  /** Everything up to this message has been on screen. */
  markSeen: (messageId: string) => void;
  clearUnreadChat: () => void;
  sendReaction: (symbol: string) => void;
  sendDoodleStroke: (stroke: Omit<DoodleStroke, 'memberId' | 'displayName' | 'createdAtMs'>) => void;
  sendDoodleDrawing: (isDrawing: boolean) => void;
  undoDoodle: () => void;
  clearDoodle: () => void;
  pinLyric: (lineTimeMs: number, text: string) => void;
  uploadAudio: (file: File) => Promise<UnifiedTrack>;
  deleteUpload: (uploadId: string) => Promise<void>;
  searchTracks: (query: string) => Promise<UnifiedTrack[]>;
  refreshPicks: () => void;
  dismissPick: (trackId: string) => void;
  fetchLyricsFor: (track: UnifiedTrack, pick?: number) => Promise<void>;
  clearError: () => void;
}

/** Turned down while someone is walking in, then brought up as the needle lands. */
let arrivalGain = 1;

export function setArrivalGain(gain: number): void {
  arrivalGain = gain;
  const { volume, muted } = useRoomStore.getState();
  audioEngine.setVolume(volume * gain, muted);
  youtubeEmbed.setVolume(volume * gain, muted);
}

const clock = new ServerClock();
let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pingInterval: ReturnType<typeof setInterval> | null = null;
let syncInterval: ReturnType<typeof setInterval> | null = null;
let anchorTimer: ReturnType<typeof setTimeout> | null = null;
let wsLoopId = 0;
/** Called once the room has let us in. */
let onWelcome: (() => void) | null = null;
let lastFetchedLyricsTrackId: string | null = null;
/** The next song we last told the server is loaded here. */
let toldPrepared: string | null = null;
let pendingAnchorKey: string | null = null;
const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const drawingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const transientTimers = new Set<ReturnType<typeof setTimeout>>();

function scheduleTransient(fn: () => void, ms: number): void {
  const t = setTimeout(() => {
    transientTimers.delete(t);
    fn();
  }, ms);
  transientTimers.add(t);
}

function clearTransientTimers(): void {
  for (const t of typingTimers.values()) clearTimeout(t);
  typingTimers.clear();
  for (const t of drawingTimers.values()) clearTimeout(t);
  drawingTimers.clear();
  for (const t of transientTimers) clearTimeout(t);
  transientTimers.clear();
}

function readInitialAuthToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

function readInitialName(): string {
  try {
    return localStorage.getItem(PROFILE_KEY) ?? '';
  } catch {
    return '';
  }
}

async function fetchWithTimeout(input: string, init: RequestInit = {}, timeoutMs = 12_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Server took too long to respond. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function removeHostToken(code: string): void {
  const upper = code.toUpperCase();
  try {
    const map = readHostTokenMap();
    if (upper in map) {
      delete map[upper];
      localStorage.setItem(HOST_TOKENS_KEY, JSON.stringify(map));
    }
    const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null') as SavedSession | null;
    if (saved?.code.toUpperCase() === upper) {
      sessionStorage.removeItem(SESSION_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function readHostTokenMap(): Record<string, string> {
  try {
    const localRaw = localStorage.getItem(HOST_TOKENS_KEY);
    if (localRaw) return JSON.parse(localRaw) as Record<string, string>;
    const legacyRaw = sessionStorage.getItem(HOST_TOKENS_KEY);
    if (legacyRaw) {
      localStorage.setItem(HOST_TOKENS_KEY, legacyRaw);
      return JSON.parse(legacyRaw) as Record<string, string>;
    }
  } catch {
    // Ignore storage read errors
  }
  return {};
}

function resolveRoomToken(code: string, activeToken: string | null): string | null {
  if (activeToken) return activeToken;
  const upper = code.toUpperCase();
  try {
    const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null') as SavedSession | null;
    if (saved?.code.toUpperCase() === upper) return saved.token;
    const hostMap = readHostTokenMap();
    if (hostMap[upper]) return hostMap[upper]!;
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function sendFrame(frame: WsClientFrame): void {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(frame));
  }
}

function clearTimers(): void {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (pingInterval) clearInterval(pingInterval);
  if (syncInterval) clearInterval(syncInterval);
  if (anchorTimer) clearTimeout(anchorTimer);
  reconnectTimer = null;
  pingInterval = null;
  syncInterval = null;
  anchorTimer = null;
  pendingAnchorKey = null;
}

function disconnectSocket(): void {
  wsLoopId++;
  clearTimers();
  const s = socket;
  socket = null;
  if (s && s.readyState <= WebSocket.OPEN) s.close(1000, 'leave');
}

export const useRoomStore = create<RoomStoreState>()((set, get) => {
  const refreshBackendCapabilities = () => {
    void fetch(apiUrl('/api/health'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { youtubeMode?: string } | null) => {
        if (data?.youtubeMode === 'embed' || data?.youtubeMode === 'stream') {
          set({ youtubeMode: data.youtubeMode });
        }
      })
      .catch(() => {
        // Keep current capability mode if offline
      });
  };

  // Bind audio engine callbacks and dynamic live target clock provider once
  audioEngine.setTargetPositionProvider(() => {
    const s = get();
    if (!s.code || !s.playback.track || isEmbedTrack(s.playback.track, s.youtubeMode)) return null;
    const now = clock.serverNowMs();
    if (now === null) return null;
    return effectivePositionAt(s.playback, now) / 1000;
  });
  audioEngine.onTimeUpdate = (sec, dur) => {
    const s = get();
    if (isEmbedTrack(s.playback.track, s.youtubeMode)) return;
    set((cur) => ({
      playheadSec: sec,
      durationSec: dur > 0 ? dur : cur.playback.track?.durationSec ?? cur.durationSec,
    }));
  };
  audioEngine.onStatusChange = (status, error) => {
    const s = get();
    if (isEmbedTrack(s.playback.track, s.youtubeMode)) return;
    if (status === 'error' && s.playback.track?.source === 'youtube' && error && /not a bot/i.test(error)) {
      // Auto-recover into sanctioned browser YouTube IFrame playback when server stream is bot-gated
      set({ youtubeMode: 'embed', audioError: null });
      alignAudioWithRoom();
      return;
    }
    set({ audioStatus: status, audioError: error ?? null });
  };

  youtubeEmbed.setTargetPositionProvider(() => {
    const s = get();
    const now = clock.serverNowMs();
    return s.playback.track && now !== null ? effectivePositionAt(s.playback, now) / 1000 : null;
  });
  youtubeEmbed.onTimeUpdate = (sec, dur) => {
    const s = get();
    if (!isEmbedTrack(s.playback.track, s.youtubeMode)) return;
    set((cur) => ({
      playheadSec: sec,
      // An advert before the song makes the player count itself longer, so trust the song's own length.
      durationSec: cur.playback.track?.durationSec ?? (dur > 0 ? dur : cur.durationSec),
    }));
  };
  youtubeEmbed.onStatusChange = (status, error) => {
    const s = get();
    if (!isEmbedTrack(s.playback.track, s.youtubeMode)) return;
    // A slow start can look like the browser blocking sound. Once it plays, it was not blocked,
    // and leaving the flag up would switch off staying in sync. The same goes for a song that
    // cannot play at all: that is the song's fault, not the browser's.
    set({ audioStatus: status, audioError: error ?? null, ...(status === 'playing' || status === 'error' ? { autoplayBlocked: false } : {}) });
  };
  // The owner only allows this one on YouTube itself. The server puts another copy on for everyone.
  youtubeEmbed.onRefused = (trackId) => {
    const s = get();
    const isOn = s.playback.track?.id === trackId;
    if (isOn && (s.seen || s.you?.isHost)) set({ audioError: 'Finding a copy of this one that plays here.' });
    if (s.seen) sendFrame({ type: 'track.broken', trackId });
    else if (isOn) void replaceRefused(s.playback.track!);
  };

  /** Songs already dealt with, so one that fails twice does not go round in circles. */
  const refused = new Set<string>();

  /**
   * The same for a server too old to do it: the host's browser looks for another copy and puts
   * it on for everyone, or moves on. Only the host, so that ten people do not all do it at once.
   */
  async function replaceRefused(track: UnifiedTrack): Promise<void> {
    if (!get().you?.isHost || refused.has(track.id)) return;
    refused.add(track.id);
    const found = await get()
      .searchTracks(`${track.title} ${track.artist.split(',')[0]}`)
      .catch(() => []);
    const copy = copiesOf(track, found).find((t) => !refused.has(t.id) && t.durationSec);
    const s = get();
    if (s.playback.track?.id !== track.id) return;
    if (copy) {
      sendFrame({ type: 'control', action: 'setTrack', track: copy, isPlaying: true });
      return;
    }
    if (s.queue.index + 1 < s.queue.items.length) {
      s.pushToast({ title: `Skipped ${track.title}`, subtitle: 'It only plays on YouTube itself' });
      sendFrame({ type: 'control', action: 'next', trackId: track.id });
    } else set({ audioError: 'This one only plays on YouTube itself. Pick another song.' });
  }

  youtubeEmbed.onAutoplayBlocked = () => {
    const s = get();
    if (isEmbedTrack(s.playback.track, s.youtubeMode) && s.playback.isPlaying && !s.locallyPaused) {
      set({ autoplayBlocked: true });
    }
  };

  // Tell the server when the next song is loaded here. Once everybody's is, songs change at once.
  const tellPrepared = (trackId: string | null) => {
    if (trackId === toldPrepared) return;
    toldPrepared = trackId;
    const { playback, playheadSec } = get();
    sendFrame({ type: 'report', positionMs: Math.max(0, Math.round(playheadSec * 1000)), isPlaying: playback.isPlaying, preparedTrackId: trackId });
  };
  youtubeEmbed.onPrepared = tellPrepared;
  audioEngine.onPrepared = tellPrepared;

  /** What will play after this, as far as anyone can tell. */
  function upNext(state: RoomStoreState): UnifiedTrack | null {
    const queued = state.queue.items[state.queue.index + 1];
    if (queued || !state.autoplayEnabled) return queued ?? null;
    return state.picks.find((p) => !state.queue.items.some((t) => t.id === p.id)) ?? null;
  }

  function setLine(anchors: LyricAnchor[]): void {
    const { lyrics, lyricsShared, playback } = get();
    if (!lyrics || !playback.track) return;
    set({ lyricAnchors: anchors, lyricOffsetSec: 0 });
    if (lyricsShared) sendFrame({ type: 'lyric.line', trackId: playback.track.id, sourceId: lyrics.sourceId, anchors });
    else keepLine(playback.track.id, lyrics.sourceId, anchors);
  }

  function alignAudioWithRoom(): void {
    const state = get();
    const track = state.playback.track;
    if (!state.code) {
      audioEngine.reset();
      youtubeEmbed.reset();
      return;
    }
    if (!track) {
      audioEngine.standDown();
      youtubeEmbed.standDown();
      // An empty room is a good time to get a player ready for the first song.
      if (state.youtubeMode === 'embed') youtubeEmbed.prepare(null);
      return;
    }

    const useEmbed = isEmbedTrack(track, state.youtubeMode);
    const clockNow = clock.serverNowMs();
    const startPosMs = clockNow !== null ? effectivePositionAt(state.playback, clockNow) : state.playback.positionMs;
    const startsInMs = clockNow !== null && state.playback.isPlaying ? Math.max(0, msUntilAnchor(state.playback, clockNow)) : 0;
    // Somebody pressed a button: the old song starts going quiet at once. At a song's own end
    // its last notes are left alone, and that is also where the room's crossfade belongs.
    const byItself = state.playback.updatedBy === 'System' || state.playback.updatedBy === 'Autoplay';
    const plan: SwitchPlan = {
      waitMs: startsInMs,
      fadeMs: byItself ? 300 : Math.max(300, startsInMs),
      crossfadeMs: byItself && state.playback.isPlaying ? state.crossfadeSec * 1000 : 0,
    };
    const changed = useEmbed ? youtubeEmbed.currentTrackId !== track.id : audioEngine.currentTrackId !== track.id;
    if (useEmbed) {
      audioEngine.standDown(plan);
      if (changed) youtubeEmbed.loadTrack(track, startPosMs / 1000, plan);
    } else {
      youtubeEmbed.standDown(plan);
      if (changed) audioEngine.loadTrack(track, plan);
    }
    if (changed) {
      toldPrepared = null;
      set({ playheadSec: startPosMs / 1000, durationSec: track.durationSec ?? 0 });
    }

    // Have the next song loaded and waiting before anyone needs it.
    const next = upNext(state);
    const nextIsEmbed = isEmbedTrack(next, state.youtubeMode);
    if (useEmbed || nextIsEmbed) youtubeEmbed.prepare(nextIsEmbed ? next : null);
    if (!useEmbed) audioEngine.preloadNext(next && !nextIsEmbed ? next : null);

    // Fetch lyrics when the track changes
    if (lastFetchedLyricsTrackId !== track.id) {
      lastFetchedLyricsTrackId = track.id;
      void state.fetchLyricsFor(track);
    }

    if (state.locallyPaused) {
      if (useEmbed) youtubeEmbed.pause();
      else audioEngine.pause();
      return;
    }

    const syncedNow = clock.serverNowMs();
    if (state.playback.isPlaying && (!clock.hasCalibrated || syncedNow === null)) {
      // Wait for initial NTP lock before starting live playback on join
      return;
    }
    const serverNow = syncedNow ?? Date.now();
    const targetMs = effectivePositionAt(state.playback, serverNow);

    if (!state.playback.isPlaying) {
      if (anchorTimer) {
        clearTimeout(anchorTimer);
        anchorTimer = null;
        pendingAnchorKey = null;
      }
      if (useEmbed) {
        youtubeEmbed.pause();
        youtubeEmbed.applyHybridSync(targetMs, false);
      } else {
        audioEngine.pause();
        audioEngine.applyHybridSync(targetMs, false);
      }
      set({ playheadSec: targetMs / 1000 });
      return;
    }

    if (state.autoplayBlocked) return;

    const waitMs = msUntilAnchor(state.playback, serverNow);
    // Players take a moment from being told to start until they do, so tell them that much sooner.
    const headStartMs = useEmbed ? youtubeEmbed.startLagMs : 0;
    if (waitMs - headStartMs > 20) {
      const key = `${state.playback.seq}:${state.playback.anchorMs}`;
      if (pendingAnchorKey === key && anchorTimer) return;
      pendingAnchorKey = key;
      if (useEmbed) youtubeEmbed.seekToSec(targetMs / 1000);
      else audioEngine.seekToSec(targetMs / 1000);
      if (state.telemetry.mode !== 'waiting') {
        set({ telemetry: { driftMs: 0, rate: 1, mode: 'waiting' } });
      }
      if (anchorTimer) clearTimeout(anchorTimer);
      anchorTimer = setTimeout(() => {
        anchorTimer = null;
        pendingAnchorKey = null;
        const latest = get();
        if (latest.playback.isPlaying && !latest.locallyPaused) {
          if (isEmbedTrack(latest.playback.track, latest.youtubeMode)) {
            youtubeEmbed.play();
          } else {
            void audioEngine.play().then((res) => {
              if (res === 'blocked') set({ autoplayBlocked: true });
            });
          }
        }
      }, waitMs - headStartMs);
      return;
    }

    if (useEmbed) {
      if (youtubeEmbed.isPaused && !youtubeEmbed.isStarting) {
        if (Math.abs(youtubeEmbed.currentTimeSec * 1000 - targetMs) > 750) {
          youtubeEmbed.seekToSec(targetMs / 1000);
        }
        youtubeEmbed.play();
      }
      const telemetry = youtubeEmbed.applyHybridSync(targetMs, true);
      const prev = state.telemetry;
      if (prev.driftMs !== telemetry.driftMs || prev.rate !== telemetry.rate || prev.mode !== telemetry.mode) {
        set({ telemetry });
      }
      return;
    }

    if (audioEngine.isPaused) {
      // Only seek before play if local position drifted meaningfully from target (prevents resetting resume to 0)
      if (Math.abs(audioEngine.currentTimeSec * 1000 - targetMs) > 350) {
        audioEngine.seekToSec(targetMs / 1000);
      }
      void audioEngine.play().then((res) => {
        if (res === 'blocked') set({ autoplayBlocked: true });
        else if (res === 'ok') set({ autoplayBlocked: false });
      });
    }

    const telemetry = audioEngine.applyHybridSync(targetMs, true);
    const prev = state.telemetry;
    if (prev.driftMs !== telemetry.driftMs || prev.rate !== telemetry.rate || prev.mode !== telemetry.mode) {
      set({ telemetry });
    }
  }

  function handleServerFrame(frame: WsServerFrame): void {
    const receivedAt = clock.nowMs();
    switch (frame.type) {
      case 'welcome': {
        const r = frame.room;
        set({
          code: r.code,
          roomName: r.name,
          roomDescription: r.description,
          isPublic: r.isPublic,
          ownerUserId: r.ownerUserId,
          ownerName: r.ownerName,
          hasPassword: r.hasPassword,
          you: frame.you,
          members: r.members,
          maxMembers: r.maxMembers,
          hostOnlyControl: r.hostOnlyControl,
          doodleLocked: r.doodleLocked,
          autoplayEnabled: r.autoplayEnabled,
          crossfadeSec: r.crossfadeSec,
          playback: r.playback,
          queue: r.queue,
          ballot: r.ballot,
          messages: r.messages,
          doodles: r.doodles,
          lyricPins: r.lyricPins,
          seen: r.seen ? Object.fromEntries(r.seen.map((x) => [x.memberId, x])) : null,
          uploads: r.uploads,
          history: r.history,
          activity: r.activity,
          picks: r.picks ?? [],
          connection: 'live',
          error: null,
        });
        onWelcome?.();
        alignAudioWithRoom();
        return;
      }
      case 'pong': {
        const wasCalibrated = clock.hasCalibrated;
        clock.record(frame.clientMs, frame.serverMs, receivedAt);
        set({ clockSynced: clock.hasCalibrated, roundTripMs: clock.roundTripMs });
        if (!wasCalibrated && clock.hasCalibrated) {
          alignAudioWithRoom();
        }
        return;
      }
      case 'state': {
        const cur = get().playback;
        if (frame.playback.seq < cur.seq) return;
        set({ playback: frame.playback });
        if (frame.playback.queueSeq !== get().queue.seq) {
          sendFrame({ type: 'syncQueue' });
        }
        alignAudioWithRoom();
        return;
      }
      case 'queue': {
        if (frame.queue.seq < get().queue.seq) return;
        set({ queue: frame.queue });
        return;
      }
      case 'members': {
        const myId = get().you?.memberId;
        const me = myId ? frame.members.find((m) => m.memberId === myId) ?? get().you : get().you;
        set({
          members: frame.members,
          you: me,
          hostOnlyControl: frame.hostOnlyControl,
          doodleLocked: frame.doodleLocked,
          autoplayEnabled: frame.autoplayEnabled,
          crossfadeSec: frame.crossfadeSec,
          maxMembers: frame.maxMembers,
        });
        return;
      }
      case 'room.updated': {
        set({
          roomName: frame.name,
          roomDescription: frame.description,
          isPublic: frame.isPublic,
          hostOnlyControl: frame.hostOnlyControl,
          doodleLocked: frame.doodleLocked,
          autoplayEnabled: frame.autoplayEnabled,
          crossfadeSec: frame.crossfadeSec,
          maxMembers: frame.maxMembers,
        });
        return;
      }
      case 'history.added': {
        set((s) => ({ history: [frame.entry, ...s.history.filter((h) => h.id !== frame.entry.id)].slice(0, 150) }));
        return;
      }
      case 'history.cleared': {
        set({ history: [] });
        return;
      }
      case 'ballot': {
        set({ ballot: frame.ballot });
        return;
      }
      case 'uploads': {
        set({ uploads: frame.uploads });
        return;
      }
      case 'chat.message': {
        set((s) => {
          const nextTyping = { ...s.typingNames };
          delete nextTyping[frame.message.memberId];
          const fromOther = frame.message.memberId !== s.you?.memberId;
          const nextUnread = fromOther && !s.chatVisible ? s.unreadChatCount + 1 : 0;
          return {
            messages: [...s.messages, frame.message].slice(-SYNC_CONSTANTS.MAX_CHAT_HISTORY),
            typingNames: nextTyping,
            unreadChatCount: s.chatVisible ? 0 : nextUnread,
          };
        });
        return;
      }
      case 'chat.cleared': {
        set((s) => ({ messages: [], unreadChatCount: 0, typingNames: {}, seen: s.seen && {} }));
        return;
      }
      case 'chat.seen': {
        const { memberId, displayName, messageId } = frame;
        set((s) => ({ seen: { ...s.seen, [memberId]: { memberId, displayName, messageId } } }));
        return;
      }
      case 'lyric.line': {
        const s = get();
        if (s.playback.track?.id !== frame.trackId || s.lyrics?.sourceId !== frame.sourceId) return;
        set({ lyricAnchors: frame.anchors });
        if (frame.by !== s.you?.displayName) {
          s.pushToast({ title: frame.anchors.length ? `${frame.by} lined the words up` : `${frame.by} put the words back`, tone: 'neutral' });
        }
        return;
      }
      case 'chat.typing': {
        const existing = typingTimers.get(frame.memberId);
        if (existing) clearTimeout(existing);
        if (frame.isTyping) {
          set((s) => ({ typingNames: { ...s.typingNames, [frame.memberId]: frame.displayName } }));
          typingTimers.set(
            frame.memberId,
            setTimeout(() => {
              set((s) => {
                const next = { ...s.typingNames };
                delete next[frame.memberId];
                return { typingNames: next };
              });
            }, 3500),
          );
        } else {
          set((s) => {
            const next = { ...s.typingNames };
            delete next[frame.memberId];
            return { typingNames: next };
          });
        }
        return;
      }
      case 'reaction': {
        const r: LiveReaction = {
          id: frame.id,
          symbol: frame.symbol,
          by: frame.by,
          memberId: frame.memberId,
          drift: Math.round((Math.random() - 0.5) * 120),
        };
        set((s) => ({ reactions: [...s.reactions.slice(-12), r] }));
        scheduleTransient(() => {
          set((s) => ({ reactions: s.reactions.filter((item) => item.id !== r.id) }));
        }, 2500);
        return;
      }
      case 'doodle.drawing': {
        const existing = drawingTimers.get(frame.memberId);
        if (existing) clearTimeout(existing);
        if (frame.isDrawing) {
          set((s) => ({ doodleDrawingNames: { ...s.doodleDrawingNames, [frame.memberId]: frame.displayName } }));
          drawingTimers.set(
            frame.memberId,
            setTimeout(() => {
              set((s) => {
                const next = { ...s.doodleDrawingNames };
                delete next[frame.memberId];
                return { doodleDrawingNames: next };
              });
            }, 3500),
          );
        } else {
          set((s) => {
            const next = { ...s.doodleDrawingNames };
            delete next[frame.memberId];
            return { doodleDrawingNames: next };
          });
        }
        return;
      }
      case 'doodle.patch': {
        if (frame.op === 'stroke') {
          if (frame.stroke.floating) {
            set((s) => ({ floatingDoodles: [...s.floatingDoodles, frame.stroke].slice(-40) }));
            scheduleTransient(() => {
              set((s) => ({ floatingDoodles: s.floatingDoodles.filter((d) => d.id !== frame.stroke.id) }));
            }, 7000);
          } else {
            set((s) => {
              if (s.doodles.some((d) => d.id === frame.stroke.id)) return s;
              return { doodles: [...s.doodles, frame.stroke].slice(-SYNC_CONSTANTS.MAX_DOODLE_STROKES) };
            });
          }
        } else if (frame.op === 'undo') {
          set((s) => ({ doodles: s.doodles.filter((d) => d.id !== frame.strokeId) }));
        } else if (frame.op === 'clear') {
          set({ doodles: [], floatingDoodles: [] });
        }
        return;
      }
      case 'lyric.pins': {
        if (get().playback.track?.id === frame.trackId) {
          set({ lyricPins: frame.pins });
        }
        return;
      }
      case 'activity': {
        set((s) => ({ activity: [frame.entry, ...s.activity].slice(0, 60) }));
        return;
      }
      case 'picks': {
        set({ picks: frame.picks, picksLoading: frame.loading });
        return;
      }
      case 'error': {
        set({ error: frame.message });
        return;
      }
      case 'bye': {
        giveUpSeat(get().code ?? '');
        get().leaveRoom();
        set({ error: frame.reason === 'kicked' ? 'The host removed you from the room.' : 'This room was closed.' });
        return;
      }
    }
  }

  function connectSocket(code: string, token: string): void {
    disconnectSocket();
    const id = ++wsLoopId;
    let backoff = 800;

    const open = () => {
      if (id !== wsLoopId) return;
      set({ connection: 'connecting' });
      let opened = false;
      const ws = new WebSocket(wsUrl(`/ws/rooms/${encodeURIComponent(code)}?token=${encodeURIComponent(token)}`));
      socket = ws;

      ws.onopen = () => {
        if (id !== wsLoopId) return;
        opened = true;
        backoff = 800;
        set({ connection: 'live', error: null });
        // Fast staggered 6-sample NTP burst calibrates initial clock offset within <500ms
        const pingOffsets = [0, 50, 120, 210, 320, 460];
        for (const delay of pingOffsets) {
          setTimeout(() => sendFrame({ type: 'ping', clientMs: clock.nowMs() }), delay);
        }
        pingInterval = setInterval(() => sendFrame({ type: 'ping', clientMs: clock.nowMs() }), 10_000);
        syncInterval = setInterval(() => alignAudioWithRoom(), SYNC_CONSTANTS.SYNC_TICK_MS);
      };

      ws.onmessage = (event) => {
        if (id !== wsLoopId) return;
        try {
          handleServerFrame(JSON.parse(String(event.data)) as WsServerFrame);
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = (event) => {
        if (id !== wsLoopId || socket !== ws) return;
        // The same seat was taken from another tab. Fighting over it would throw both out in turns.
        if (event.reason === 'replaced') {
          get().leaveRoom();
          set({ error: 'You opened this room in another tab, so this one has left.' });
          return;
        }
        clearTimers();
        socket = null;
        clock.reset();
        set({ connection: 'connecting', clockSynced: false });
        if (!opened) {
          // Turned away rather than cut off? Then trying again forever will not help.
          void fetch(apiUrl(`/api/rooms/${encodeURIComponent(code)}/session`), { headers: { Authorization: `Bearer ${token}` } })
            .then((res) => {
              if (id !== wsLoopId || (res.status !== 401 && res.status !== 404)) return;
              giveUpSeat(code);
              get().leaveRoom();
              set({ error: 'Your place in this room has run out. Go in again to carry on.' });
            })
            .catch(() => {
              // The server is still away, so keep trying
            });
        }
        reconnectTimer = setTimeout(open, backoff);
        backoff = Math.min(backoff * 1.8, 12_000);
      };
    };

    open();
  }

  /** Take the seat we had before, if the room still has it. False when it does not. */
  async function takeSeatAgain(code: string, seat: Seat): Promise<boolean> {
    try {
      const res = await fetchWithTimeout(
        apiUrl(`/api/rooms/${encodeURIComponent(code)}/session`),
        { headers: { Authorization: `Bearer ${seat.token}` } },
        5000,
      );
      if (!res.ok) {
        giveUpSeat(code);
        return false;
      }
    } catch {
      return false;
    }
    clock.reset();
    lastFetchedLyricsTrackId = null;
    const letIn = new Promise<boolean>((resolve) => {
      const late = setTimeout(() => resolve(false), 5000);
      onWelcome = () => {
        clearTimeout(late);
        resolve(true);
      };
    });
    set({ token: seat.token, displayName: seat.name, lyrics: null, locallyPaused: false, unreadChatCount: 0, chatVisible: false });
    connectSocket(code, seat.token);
    const ok = await letIn;
    onWelcome = null;
    if (!ok) {
      get().leaveRoom();
      return false;
    }
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code, token: seat.token, displayName: seat.name } satisfies SavedSession));
    } catch {
      // Private mode
    }
    keepSeat(code, seat);
    return true;
  }

  function adoptJoin(data: JoinRoomResponse, displayName: string): string {
    const saved: SavedSession = { code: data.code, token: data.token, displayName };
    keepSeat(data.code, { token: data.token, name: displayName });
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(saved));
      if (data.you.isHost) {
        const hostMap = readHostTokenMap();
        hostMap[data.code.toUpperCase()] = data.token;
        localStorage.setItem(HOST_TOKENS_KEY, JSON.stringify(hostMap));
      }
      localStorage.setItem(PROFILE_KEY, displayName);
    } catch {
      // Ignore storage errors
    }
    clock.reset();
    lastFetchedLyricsTrackId = null;
    set({
      displayName,
      code: data.code,
      roomName: data.room.name,
      roomDescription: data.room.description,
      isPublic: data.room.isPublic,
      ownerUserId: data.room.ownerUserId,
      ownerName: data.room.ownerName,
      hasPassword: data.room.hasPassword,
      token: data.token,
      you: data.you,
      members: data.room.members,
      maxMembers: data.room.maxMembers,
      hostOnlyControl: data.room.hostOnlyControl,
      doodleLocked: data.room.doodleLocked,
      autoplayEnabled: data.room.autoplayEnabled,
      crossfadeSec: data.room.crossfadeSec,
      playback: data.room.playback,
      queue: data.room.queue,
      ballot: data.room.ballot,
      messages: data.room.messages,
      unreadChatCount: 0,
      chatVisible: false,
      doodles: data.room.doodles,
      lyricPins: data.room.lyricPins,
      seen: data.room.seen ? Object.fromEntries(data.room.seen.map((x) => [x.memberId, x])) : null,
      uploads: data.room.uploads,
      history: data.room.history,
      activity: data.room.activity,
      picks: data.room.picks ?? [],
      picksLoading: false,
      error: null,
      locallyPaused: false,
      lyrics: null,
    });
    connectSocket(data.code, data.token);
    return data.code;
  }

  return {
    displayName: readInitialName(),
    setDisplayName: (name) => {
      try {
        localStorage.setItem(PROFILE_KEY, name);
      } catch {
        // Ignore
      }
      set({ displayName: name });
    },
    toasts: [],
    pushToast: (toast) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
      scheduleTransient(() => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
      }, 2800);
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    authUser: null,
    authToken: readInitialAuthToken(),
    initAuth: async () => {
      const token = get().authToken;
      if (!token) return;
      try {
        const res = await fetchWithTimeout(apiUrl('/api/auth/me'), { headers: { Authorization: `Bearer ${token}` } });
        if (res.status === 401 || res.status === 403) {
          try {
            localStorage.removeItem(AUTH_TOKEN_KEY);
          } catch {
            // Ignore
          }
          set({ authUser: null, authToken: null });
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as { user: AuthUser };
        set({ authUser: data.user, displayName: get().displayName || data.user.displayName });
        void get().fetchRooms();
      } catch {
        // Keep token for retry when server returns
      }
    },
    logout: async () => {
      const token = get().authToken;
      if (token) {
        void fetch(apiUrl('/api/auth/logout'), { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
      }
      try {
        localStorage.removeItem(AUTH_TOKEN_KEY);
      } catch {
        // Ignore
      }
      set({ authUser: null, authToken: null, myRooms: [] });
      void get().fetchRooms();
    },

    rooms: [],
    myRooms: [],
    lobbyLoading: false,
    lobbyError: null,
    fetchRooms: async () => {
      refreshBackendCapabilities();
      set({ lobbyLoading: true, lobbyError: null });
      try {
        const token = get().authToken;
        const hostTokens = Object.values(readHostTokenMap()).filter(Boolean);
        const res = await fetchWithTimeout(apiUrl('/api/rooms'), {
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(hostTokens.length > 0 ? { 'X-Room-Tokens': hostTokens.join(',') } : {}),
          },
        });
        if (!res.ok) throw new Error('Unable to load listening rooms');
        const data = (await res.json()) as { rooms: RoomSummary[]; myRooms?: RoomSummary[] };
        set({ rooms: data.rooms, myRooms: data.myRooms ?? [], lobbyLoading: false });
      } catch (err) {
        set({ lobbyLoading: false, lobbyError: err instanceof Error ? err.message : 'Unable to reach server' });
      }
    },

    code: null,
    roomName: '',
    roomDescription: '',
    isPublic: true,
    ownerUserId: null,
    ownerName: null,
    hasPassword: false,
    token: null,
    you: null,
    members: [],
    maxMembers: 12,
    hostOnlyControl: false,
    doodleLocked: false,
    autoplayEnabled: false,
    crossfadeSec: 6,
    playback: EMPTY_PLAYBACK,
    queue: EMPTY_QUEUE,
    ballot: EMPTY_BALLOT,
    messages: [],
    typingNames: {},
    unreadChatCount: 0,
    chatVisible: false,
    doodles: [],
    doodleDrawingNames: {},
    floatingDoodles: [],
    lyricPins: [],
    seen: null,
    uploads: [],
    history: [],
    activity: [],
    reactions: [],

    connection: 'offline',
    clockSynced: false,
    roundTripMs: 0,
    telemetry: { driftMs: 0, rate: 1, mode: 'waiting' },
    error: null,

    youtubeMode: DEFAULT_YOUTUBE_MODE,
    audioStatus: 'idle',
    audioError: null,
    playheadSec: 0,
    durationSec: 0,
    volume: 0.85,
    muted: false,
    locallyPaused: false,
    autoplayBlocked: false,
    ambientMode: 'off',
    ambientVolume: 0.28,

    lyrics: null,
    lyricsFor: null,
    lyricsLoading: false,
    lyricOffsetSec: 0,
    setLyricOffsetSec: (sec) => set({ lyricOffsetSec: sec }),
    lyricAnchors: null,
    lyricsShared: false,
    lineUpLyrics: (songMs, lyricMs) => {
      const { lyrics, lyricAnchors } = get();
      if (!lyrics || !lyricAnchors) return;
      const at = { songMs: Math.max(0, Math.round(songMs)), lyricMs: Math.max(0, Math.round(lyricMs)) };
      setLine(addAnchor(lyricAnchors, at, Boolean(lyrics.guessed)));
    },
    clearLyricLine: () => setLine([]),

    picks: [],
    picksLoading: false,

    createRoom: async (opts) => {
      const token = get().authToken;
      const res = await fetchWithTimeout(apiUrl('/api/rooms'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(opts),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? `Could not create room (HTTP ${res.status})`);
      }
      const data = (await res.json()) as JoinRoomResponse;
      return adoptJoin(data, opts.displayName);
    },

    updateRoom: async (code, patch) => {
      const { authToken, token } = get();
      const roomToken = resolveRoomToken(code, token);
      const res = await fetchWithTimeout(apiUrl(`/api/rooms/${encodeURIComponent(code.toUpperCase())}`), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          ...(roomToken ? { 'X-Room-Token': roomToken } : {}),
        },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? `Could not update room (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { room: RoomSummary };
      const upper = code.toUpperCase();
      if (data?.room) {
        set((s) => ({
          rooms: data.room.isPublic
            ? [data.room, ...s.rooms.filter((r) => r.code !== upper)]
            : s.rooms.filter((r) => r.code !== upper),
          myRooms: s.myRooms.map((r) => (r.code === upper ? data.room : r)),
        }));
      }
      if (get().code?.toUpperCase() === upper && data?.room) {
        set({
          roomName: data.room.name,
          roomDescription: data.room.description,
          isPublic: data.room.isPublic,
          hasPassword: data.room.hasPassword,
          hostOnlyControl: data.room.hostOnlyControl,
          doodleLocked: data.room.doodleLocked,
          autoplayEnabled: data.room.autoplayEnabled,
          crossfadeSec: data.room.crossfadeSec,
          maxMembers: data.room.maxMembers,
        });
      }
      get().pushToast({ title: 'Room updated', subtitle: data?.room?.name ?? patch.name, tone: 'brass' });
      void get().fetchRooms();
    },

    deleteRoom: async (code) => {
      const { authToken, token } = get();
      const upper = code.toUpperCase();
      const roomToken = resolveRoomToken(code, token);
      const res = await fetchWithTimeout(apiUrl(`/api/rooms/${encodeURIComponent(upper)}`), {
        method: 'DELETE',
        headers: {
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          ...(roomToken ? { 'X-Room-Token': roomToken } : {}),
        },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? `Could not delete room (HTTP ${res.status})`);
      }
      removeHostToken(upper);
      set((s) => ({
        rooms: s.rooms.filter((r) => r.code.toUpperCase() !== upper),
        myRooms: s.myRooms.filter((r) => r.code.toUpperCase() !== upper),
      }));
      if (get().code?.toUpperCase() === upper) {
        get().leaveRoom();
      }
      get().pushToast({ title: 'Room deleted', subtitle: upper, tone: 'neutral' });
      void get().fetchRooms();
    },

    clearHistory: async (code) => {
      const { authToken, token } = get();
      const roomToken = resolveRoomToken(code, token);
      const res = await fetchWithTimeout(apiUrl(`/api/rooms/${encodeURIComponent(code.toUpperCase())}/history`), {
        method: 'DELETE',
        headers: {
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          ...(roomToken ? { 'X-Room-Token': roomToken } : {}),
        },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? `Could not clear history (HTTP ${res.status})`);
      }
      set({ history: [] });
      get().pushToast({ title: 'History cleared', tone: 'neutral' });
    },

    joinRoom: async (code, displayName, password) => {
      refreshBackendCapabilities();
      const clean = code.trim().toUpperCase();
      const seat = seatIn(clean);
      if (seat?.name === displayName && (await takeSeatAgain(clean, seat))) return get().code ?? clean;
      const reqStartMs = clock.nowMs();
      const res = await fetchWithTimeout(apiUrl(`/api/rooms/${encodeURIComponent(code.trim().toUpperCase())}/join`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The old seat, when it is only the name that changed.
        body: JSON.stringify({ displayName, ...(password ? { password } : {}), ...(seat ? { seat: seat.token } : {}) }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
        throw Object.assign(new Error(body?.message ?? `Could not join room (HTTP ${res.status})`), {
          code: body?.error,
        });
      }
      const data = (await res.json()) as JoinRoomResponse;
      const roomCode = adoptJoin(data, displayName);
      if (Number.isFinite(data.serverMs)) {
        clock.record(reqStartMs, data.serverMs, clock.nowMs());
        set({ clockSynced: clock.hasCalibrated, roundTripMs: clock.roundTripMs });
      }
      return roomCode;
    },

    tryResumeSession: (code) => {
      try {
        const raw = sessionStorage.getItem(SESSION_KEY);
        if (!raw) return false;
        const saved = JSON.parse(raw) as SavedSession;
        if (saved.code.toUpperCase() !== code.toUpperCase() || !saved.token) return false;
        // A refresh lands here without visiting the home page, so ask how this server plays YouTube.
        refreshBackendCapabilities();
        // Verify session token is still valid server-side before opening WS reconnect loop
        void fetch(apiUrl(`/api/rooms/${encodeURIComponent(saved.code)}/session`), {
          headers: { Authorization: `Bearer ${saved.token}` },
        })
          .then((res) => {
            if (!res.ok) {
              try {
                sessionStorage.removeItem(SESSION_KEY);
              } catch {
                // Ignore
              }
              return;
            }
            set({ code: saved.code, token: saved.token, displayName: saved.displayName, connection: 'connecting' });
            connectSocket(saved.code, saved.token);
          })
          .catch(() => {
            // Leave on join prompt if unreachable
          });
        return true;
      } catch {
        return false;
      }
    },

    leaveRoom: () => {
      disconnectSocket();
      clearTransientTimers();
      audioEngine.reset();
      youtubeEmbed.reset();
      ambientBed.setMode('off');
      try {
        sessionStorage.removeItem(SESSION_KEY);
      } catch {
        // Ignore
      }
      lastFetchedLyricsTrackId = null;
      set({
        code: null,
        roomName: '',
        roomDescription: '',
        isPublic: true,
        ownerUserId: null,
        ownerName: null,
        hasPassword: false,
        maxMembers: 12,
        doodleLocked: false,
        autoplayEnabled: false,
        picks: [],
        picksLoading: false,
        token: null,
        you: null,
        members: [],
        playback: EMPTY_PLAYBACK,
        queue: EMPTY_QUEUE,
        ballot: EMPTY_BALLOT,
        messages: [],
        typingNames: {},
        unreadChatCount: 0,
        chatVisible: false,
        doodles: [],
        doodleDrawingNames: {},
        floatingDoodles: [],
        lyricPins: [],
        seen: null,
        uploads: [],
        history: [],
        activity: [],
        reactions: [],
        connection: 'offline',
        clockSynced: false,
        lyrics: null,
        locallyPaused: false,
        autoplayBlocked: false,
        ambientMode: 'off',
      });
    },

    sendControl: (action) => {
      const current = get().playback.track;
      if (action.action === 'next' && current) sendFrame({ type: 'control', ...action, trackId: current.id });
      else sendFrame({ type: 'control', ...action });
    },

    togglePlayLocalOrRoom: () => {
      const s = get();
      if (!s.playback.track) return;
      const useEmbed = isEmbedTrack(s.playback.track, s.youtubeMode);
      const locked = s.hostOnlyControl && !s.you?.isHost;
      // Paused only here, while the room plays on: join back in rather than stop everyone.
      if (s.locallyPaused) {
        get().resumeHere();
        return;
      }
      if (locked) {
        get().pauseHere();
        return;
      }
      set({ autoplayBlocked: false, locallyPaused: false });
      if (s.playback.isPlaying) {
        // Use live active player currentTime (never stale React playheadSec); fall back to server position
        const activeCurSec = useEmbed ? youtubeEmbed.currentTimeSec : audioEngine.currentTimeSec;
        const liveMs = activeCurSec > 0.05
          ? Math.round(activeCurSec * 1000)
          : Math.round(effectivePositionAt(s.playback, clock.serverNowMs() ?? Date.now()));
        // Optimistic instant local pause (0ms perceived lag)
        if (useEmbed) youtubeEmbed.pause();
        else audioEngine.pause();
        set({ playheadSec: liveMs / 1000, playback: { ...s.playback, isPlaying: false, positionMs: liveMs } });
        sendFrame({ type: 'control', action: 'pause', positionMs: liveMs });
      } else {
        // Resume strictly from authoritative saved room positionMs (never reset to 0)
        const activeCurSec = useEmbed ? youtubeEmbed.currentTimeSec : audioEngine.currentTimeSec;
        const resumeMs = Math.max(
          Math.round(s.playback.positionMs),
          activeCurSec > 0.25 ? Math.round(activeCurSec * 1000) : 0,
        );
        if (useEmbed) {
          if (Math.abs(youtubeEmbed.currentTimeSec * 1000 - resumeMs) > 500) {
            youtubeEmbed.seekToSec(resumeMs / 1000);
          }
          youtubeEmbed.play();
        } else {
          if (Math.abs(audioEngine.currentTimeSec * 1000 - resumeMs) > 250) {
            audioEngine.seekToSec(resumeMs / 1000);
          }
          // Prime audio playback synchronously inside user click gesture (prevents autoplay block!)
          void audioEngine.play().then((res) => {
            if (res === 'blocked') set({ autoplayBlocked: true });
          });
        }
        sendFrame({ type: 'control', action: 'play', positionMs: resumeMs });
      }
    },

    pauseHere: () => {
      set({ locallyPaused: true });
      if (isEmbedTrack(get().playback.track, get().youtubeMode)) youtubeEmbed.pause();
      else audioEngine.pause();
    },

    resumeHere: () => {
      set({ locallyPaused: false, autoplayBlocked: false });
      if (get().playback.isPlaying) alignAudioWithRoom();
      else get().togglePlayLocalOrRoom();
    },

    unlockAudio: () => {
      set({ autoplayBlocked: false });
      const s = get();
      if (isEmbedTrack(s.playback.track, s.youtubeMode)) {
        youtubeEmbed.play();
      }
      alignAudioWithRoom();
    },

    setVolume: (vol, muted) => {
      const nextMuted = muted ?? get().muted;
      audioEngine.setVolume(vol * arrivalGain, nextMuted);
      youtubeEmbed.setVolume(vol * arrivalGain, nextMuted);
      set({ volume: vol, muted: nextMuted });
    },

    setAmbient: (mode, vol) => {
      const nextVol = vol ?? get().ambientVolume;
      ambientBed.setMode(mode, nextVol);
      set({ ambientMode: mode, ambientVolume: nextVol });
    },

    nominateTrack: (track) => {
      sendFrame({ type: 'vote.nominate', track });
      get().pushToast({ title: 'Put to a vote', subtitle: track.title, tone: 'brass' });
    },
    toggleVote: (candidateId) => sendFrame({ type: 'vote.toggle', candidateId }),
    removeCandidate: (candidateId) => sendFrame({ type: 'vote.remove', candidateId }),
    lockBallotNow: () => sendFrame({ type: 'vote.lockNow' }),
    voteSkip: () => sendFrame({ type: 'vote.skip' }),
    sendChat: (text, replyToId) => sendFrame({ type: 'chat.send', text, replyToId }),
    sendTyping: (isTyping) => sendFrame({ type: 'chat.typing', isTyping }),
    clearChat: () => sendFrame({ type: 'chat.clear' }),
    setChatVisible: (visible) => set((s) => ({ chatVisible: visible, unreadChatCount: visible ? 0 : s.unreadChatCount })),
    clearUnreadChat: () => set({ unreadChatCount: 0 }),
    markSeen: (messageId) => {
      const { seen, you } = get();
      if (!seen || !you || seen[you.memberId]?.messageId === messageId) return;
      set({ seen: { ...seen, [you.memberId]: { memberId: you.memberId, displayName: you.displayName, messageId } } });
      sendFrame({ type: 'chat.seen', messageId });
    },
    sendReaction: (symbol) => sendFrame({ type: 'reaction', symbol }),
    sendDoodleStroke: (stroke) => sendFrame({ type: 'doodle.stroke', stroke }),
    sendDoodleDrawing: (isDrawing) => sendFrame({ type: 'doodle.drawing', isDrawing }),
    undoDoodle: () => sendFrame({ type: 'doodle.undo' }),
    clearDoodle: () => sendFrame({ type: 'doodle.clear' }),
    pinLyric: (lineTimeMs, text) => {
      const track = get().playback.track;
      if (!track) return;
      sendFrame({ type: 'lyric.pin', trackId: track.id, lineTimeMs, text });
    },

    uploadAudio: async (file) => {
      const { code, token } = get();
      if (!code || !token) throw new Error('Join a room before uploading.');
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(apiUrl(`/api/rooms/${encodeURIComponent(code)}/uploads`), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? 'Upload failed');
      }
      const data = (await res.json()) as { track: UnifiedTrack };
      return data.track;
    },

    deleteUpload: async (uploadId) => {
      const { code, token, authToken } = get();
      if (!code) throw new Error('Join a room first.');
      const roomToken = resolveRoomToken(code, token);
      const res = await fetchWithTimeout(
        apiUrl(`/api/rooms/${encodeURIComponent(code)}/uploads/${encodeURIComponent(uploadId)}`),
        {
          method: 'DELETE',
          headers: {
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : roomToken ? { Authorization: `Bearer ${roomToken}` } : {}),
            ...(roomToken ? { 'X-Room-Token': roomToken } : {}),
          },
        },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? 'Could not delete uploaded track');
      }
      set((s) => ({ uploads: s.uploads.filter((u) => u.sourceTrackId !== uploadId && u.id !== uploadId) }));
      get().pushToast({ title: 'Uploaded song deleted', subtitle: 'Freed storage on room disk', tone: 'neutral' });
    },

    searchTracks: async (query) => {
      if (!query.trim()) return [];
      const prefs = usePrefs.getState();
      const sources = prefs.sources.filter((s) => s.on).map((s) => s.id);
      // Add-ons are set up on the server, so they are always included.
      const params = new URLSearchParams({ q: query.trim(), sources: ['addon', ...sources].join(',') });
      if (prefs.quality === 'best') params.set('quality', 'lossless');
      const res = await fetch(apiUrl(`/api/search?${params.toString()}`));
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? 'Search failed');
      }
      const data = (await res.json()) as { tracks: UnifiedTrack[] };
      return data.tracks;
    },

    refreshPicks: () => sendFrame({ type: 'picks.refresh' }),
    dismissPick: (trackId) => sendFrame({ type: 'picks.dismiss', trackId }),

    fetchLyricsFor: async (track, pick = 0) => {
      set({ lyricsLoading: true, lyricOffsetSec: 0 });
      try {
        const q = new URLSearchParams({
          title: track.title,
          artist: track.artist,
          ...(track.durationSec ? { durationSec: String(Math.round(track.durationSec)) } : {}),
          ...(pick > 0 ? { pick: String(pick) } : {}),
          trackId: track.id,
          ...(usePrefs.getState().lyricScript === 'latin' ? { script: 'latin' } : {}),
        });
        const res = await fetch(apiUrl(`/api/lyrics?${q.toString()}`));
        if (!res.ok) throw new Error('Lyrics unavailable');
        const payload = (await res.json()) as LyricsPayload;
        if (get().playback.track?.id === track.id) {
          set({
            lyrics: payload,
            lyricsFor: track.id,
            lyricAnchors: payload.ttml ? (payload.anchors ?? keptLine(track.id, payload.sourceId)) : null,
            lyricsShared: payload.anchors !== undefined,
            lyricsLoading: false,
          });
        }
      } catch {
        if (get().playback.track?.id === track.id) {
          set({ lyrics: null, lyricsFor: track.id, lyricAnchors: null, lyricsLoading: false });
        }
      }
    },

    clearError: () => set({ error: null }),
  };
});
