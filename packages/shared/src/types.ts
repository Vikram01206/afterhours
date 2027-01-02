import type { LyricAnchor } from './lyricLine.js';

export type TrackSource = 'youtube' | 'addon' | 'upload' | 'audius' | 'itunes' | 'archive';

export function isStreamableTrackSource(source: TrackSource): source is Exclude<TrackSource, 'upload'> {
  return source !== 'upload';
}

export interface UnifiedTrack {
  id: string;
  source: TrackSource;
  sourceTrackId: string;
  title: string;
  artist: string;
  album?: string | null;
  durationSec: number | null;
  artworkUrl: string | null;
  formatLabel: string;
  uploadedBy?: string | null;
  fromAutoplay?: boolean;
  /** Set when a real lossless file exists for this track, e.g. "FLAC" or "FLAC 24/96". */
  losslessLabel?: string | null;
  /** Why the room was offered this track, e.g. "Goes with ODESZA". */
  reason?: string | null;
}

export interface RoomMember {
  memberId: string;
  displayName: string;
  avatarColor: string;
  isHost: boolean;
  /** Started this room, so may also delete it and change who gets in. Missing on older servers. */
  startedRoom?: boolean;
  connected: boolean;
  joinedAtMs: number;
  lastSeenMs: number;
}

export interface RoomPlayback {
  seq: number;
  track: UnifiedTrack | null;
  queueSeq: number;
  queueIndex: number;
  isPlaying: boolean;
  positionMs: number;
  anchorMs: number;
  effectivePositionMs: number;
  updatedBy: string | null;
  updatedAtMs: number;
}

export interface RoomQueue {
  seq: number;
  index: number;
  items: UnifiedTrack[];
}

export interface BallotCandidate {
  id: string;
  track: UnifiedTrack;
  nominatedById: string;
  nominatedByName: string;
  voterIds: string[];
  createdAtMs: number;
}

export interface BallotState {
  roundId: number;
  candidates: BallotCandidate[];
  lockedWinnerId: string | null;
  skipVoteIds: string[];
  skipNeeded: number;
}

export interface ChatMessage {
  id: string;
  memberId: string;
  displayName: string;
  avatarColor: string;
  text: string;
  replyToId: string | null;
  createdAtMs: number;
}

export interface DoodlePoint {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

export interface DoodleStroke {
  id: string;
  memberId: string;
  displayName: string;
  color: string;
  width: number; // normalized 0.001..0.04
  points: DoodlePoint[];
  floating: boolean;
  createdAtMs: number;
}

export interface LyricPin {
  id: string;
  trackId: string;
  lineTimeMs: number;
  memberId: string;
  displayName: string;
  avatarColor: string;
  text: string;
  createdAtMs: number;
}

export interface RoomActivity {
  id: string;
  action: string;
  by: string;
  detail: string;
  atMs: number;
}

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatarColor: string;
  createdAtMs: number;
}

export interface AuthResponse {
  user: AuthUser;
  token: string;
}

export interface RoomHistoryEntry {
  id: string;
  roomCode: string;
  track: UnifiedTrack;
  playedBy: string;
  playedAtMs: number;
}

export interface RoomSummary {
  code: string;
  name: string;
  description: string;
  isPublic: boolean;
  hasPassword: boolean;
  ownerUserId: string | null;
  ownerName: string | null;
  hostName: string;
  memberCount: number;
  maxMembers: number;
  hostOnlyControl: boolean;
  doodleLocked: boolean;
  autoplayEnabled: boolean;
  crossfadeSec: number;
  currentTrack: UnifiedTrack | null;
  isPlaying: boolean;
  members: Pick<RoomMember, 'displayName' | 'avatarColor' | 'isHost'>[];
  createdAtMs: number;
  lastActiveAtMs: number;
}

export interface RoomSnapshot {
  code: string;
  name: string;
  description: string;
  isPublic: boolean;
  hasPassword: boolean;
  ownerUserId: string | null;
  ownerName: string | null;
  createdAtMs: number;
  maxMembers: number;
  hostOnlyControl: boolean;
  doodleLocked: boolean;
  autoplayEnabled: boolean;
  crossfadeSec: number;
  members: RoomMember[];
  playback: RoomPlayback;
  queue: RoomQueue;
  ballot: BallotState;
  messages: ChatMessage[];
  doodles: DoodleStroke[];
  lyricPins: LyricPin[];
  uploads: UnifiedTrack[];
  history: RoomHistoryEntry[];
  activity: RoomActivity[];
  picks: UnifiedTrack[];
  /** Who has read up to where. Missing on servers that do not know about it. */
  seen?: ChatSeen[];
  serverMs: number;
}

export interface JoinRoomResponse {
  code: string;
  token: string;
  you: RoomMember;
  room: RoomSnapshot;
  serverMs: number;
}

export interface LyricsPayload {
  sourceId: string;
  sourceLabel: string;
  wordSynced: boolean;
  synced: boolean;
  ttml: string | null;
  plainText: string | null;
  /** Language of the words when it is an Indian one, e.g. "ta". */
  language?: string | null;
  /** True when word timing was worked out from line timing rather than supplied. */
  estimated?: boolean;
  /** True when nobody knows when the lines are sung, and they were only spread over the song. */
  guessed?: boolean;
  /** True when the words are from another cut of this song, so they may start early or late. */
  otherCut?: boolean;
  /** How people lined these words up with this recording. Missing on servers that cannot keep it. */
  anchors?: LyricAnchor[];
  error?: string;
}

/** How far somebody has read. */
export interface ChatSeen {
  memberId: string;
  displayName: string;
  messageId: string;
}

export type ControlAction =
  | { action: 'play'; positionMs?: number }
  | { action: 'pause'; positionMs?: number }
  | { action: 'seek'; positionMs: number }
  | { action: 'next'; trackId?: string }
  | { action: 'previous' }
  | { action: 'setTrack'; track: UnifiedTrack; positionMs?: number; isPlaying?: boolean }
  | { action: 'setQueue'; items: UnifiedTrack[]; queueIndex: number }
  | { action: 'queueAdd'; tracks: UnifiedTrack[]; playNext?: boolean }
  | { action: 'queueMove'; fromIndex: number; toIndex: number }
  | { action: 'queueRemove'; index: number }
  | { action: 'queueClear' }
  | { action: 'setHostOnlyControl'; enabled: boolean }
  | { action: 'setDoodleLock'; enabled: boolean }
  | { action: 'setAutoplay'; enabled: boolean }
  | { action: 'setCrossfade'; seconds: number }
  | { action: 'kick'; memberId: string };

export type WsClientFrame =
  | { type: 'ping'; clientMs: number }
  | { type: 'syncQueue' }
  /** preparedTrackId: the next song, once it is loaded here and can start at once. */
  | { type: 'report'; positionMs: number; isPlaying: boolean; preparedTrackId?: string | null }
  | ({ type: 'control' } & ControlAction)
  | { type: 'vote.nominate'; track: UnifiedTrack }
  | { type: 'vote.toggle'; candidateId: string }
  | { type: 'vote.remove'; candidateId: string }
  | { type: 'vote.lockNow' }
  | { type: 'vote.skip' }
  | { type: 'chat.send'; text: string; replyToId?: string | null }
  | { type: 'chat.typing'; isTyping: boolean }
  | { type: 'chat.clear' }
  | { type: 'chat.seen'; messageId: string }
  /** This song cannot be played here, e.g. YouTube does not allow it outside its own site. */
  | { type: 'track.broken'; trackId: string }
  | { type: 'lyric.line'; trackId: string; sourceId: string; anchors: LyricAnchor[] }
  | { type: 'reaction'; symbol: string }
  | { type: 'doodle.stroke'; stroke: Omit<DoodleStroke, 'memberId' | 'displayName' | 'createdAtMs'> }
  | { type: 'doodle.drawing'; isDrawing: boolean }
  | { type: 'doodle.undo'; strokeId?: string }
  | { type: 'doodle.clear' }
  | { type: 'lyric.pin'; trackId: string; lineTimeMs: number; text: string }
  | { type: 'picks.refresh' }
  | { type: 'picks.dismiss'; trackId: string };

export type WsServerFrame =
  | { type: 'welcome'; you: RoomMember; room: RoomSnapshot; serverMs: number }
  | { type: 'pong'; clientMs: number; serverMs: number }
  | { type: 'state'; playback: RoomPlayback; serverMs: number }
  | { type: 'queue'; queue: RoomQueue }
  | { type: 'members'; members: RoomMember[]; hostOnlyControl: boolean; doodleLocked: boolean; autoplayEnabled: boolean; crossfadeSec: number; maxMembers: number }
  | { type: 'room.updated'; name: string; description: string; isPublic: boolean; hostOnlyControl: boolean; doodleLocked: boolean; autoplayEnabled: boolean; crossfadeSec: number; maxMembers: number }
  | { type: 'history.added'; entry: RoomHistoryEntry }
  | { type: 'history.cleared' }
  | { type: 'ballot'; ballot: BallotState }
  | { type: 'uploads'; uploads: UnifiedTrack[] }
  | { type: 'chat.message'; message: ChatMessage }
  | { type: 'chat.typing'; memberId: string; displayName: string; isTyping: boolean }
  | { type: 'chat.cleared' }
  | ({ type: 'chat.seen' } & ChatSeen)
  | { type: 'lyric.line'; trackId: string; sourceId: string; anchors: LyricAnchor[]; by: string }
  | { type: 'reaction'; id: string; symbol: string; by: string; memberId: string; atMs: number }
  | { type: 'doodle.patch'; op: 'stroke'; stroke: DoodleStroke }
  | { type: 'doodle.patch'; op: 'undo'; strokeId: string }
  | { type: 'doodle.patch'; op: 'clear' }
  | { type: 'doodle.drawing'; memberId: string; displayName: string; isDrawing: boolean }
  | { type: 'lyric.pins'; trackId: string; pins: LyricPin[] }
  | { type: 'activity'; entry: RoomActivity }
  | { type: 'picks'; picks: UnifiedTrack[]; loading: boolean }
  | { type: 'error'; error: string; message: string }
  | { type: 'bye'; reason: 'kicked' | 'closed' };

export const EMPTY_PLAYBACK: RoomPlayback = {
  seq: 0,
  track: null,
  queueSeq: 0,
  queueIndex: -1,
  isPlaying: false,
  positionMs: 0,
  anchorMs: 0,
  effectivePositionMs: 0,
  updatedBy: null,
  updatedAtMs: 0,
};

export const EMPTY_QUEUE: RoomQueue = {
  seq: 0,
  index: -1,
  items: [],
};

export const EMPTY_BALLOT: BallotState = {
  roundId: 1,
  candidates: [],
  lockedWinnerId: null,
  skipVoteIds: [],
  skipNeeded: 1,
};
