export const SYNC_CONSTANTS = {
  /** Low-latency scheduled play lead so all clients align start beats cleanly. */
  PLAY_LEAD_MS: 180,
  /** Lead for a new song nobody has loaded yet: long enough for players to fetch it, so it starts at its first beat. */
  SWITCH_LEAD_MS: 1300,
  /** Lead for a new song everybody already has loaded. */
  SWITCH_READY_LEAD_MS: 380,
  /** Breath between one song ending by itself and the next. */
  SONG_GAP_MS: 250,
  /** Above this drift, perform a hard seek instead of rate nudging. */
  SOFT_SYNC_MAX_MS: 350,
  /** Minimum interval between hard seeks. */
  HARD_SYNC_COOLDOWN_MS: 1200,
  /** High-precision sync check cadence in the browser audio controller. */
  SYNC_TICK_MS: 120,
  /** Auto-lock Up Next Ballot winner when remaining track time hits this threshold. */
  BALLOT_LOCK_LEAD_MS: 20_000,
  /** Back restarts track if elapsed > 10s (matching BitChord). */
  BACK_RESTARTS_AFTER_SEC: 10,
  /** Maximum uploaded file size (100 MB). */
  MAX_UPLOAD_BYTES: 100 * 1024 * 1024,
  /** Max chat messages retained per room. */
  MAX_CHAT_HISTORY: 200,
  /** Max doodle strokes retained per room. */
  MAX_DOODLE_STROKES: 400,
  /** Max points in a single doodle stroke payload. */
  MAX_DOODLE_POINTS: 400,
  /** Max length of a chat message. */
  MAX_CHAT_LEN: 600,
  /** Max length of a lyric whisper note. */
  MAX_PIN_LEN: 140,
} as const;

export const ALLOWED_REACTION_SYMBOLS = ['heart', 'vinyl', 'spark', 'toast', 'note', 'moon'] as const;
export type ReactionSymbol = (typeof ALLOWED_REACTION_SYMBOLS)[number];

export const DOODLE_PALETTE = [
  '#efe7e2', // Warm Ivory
  '#d4b475', // Aged Brass
  '#a65d57', // Muted Burgundy
  '#6c8c74', // Dusty Forest Sage
  '#7c8fa6', // Midnight Slate
  '#a89d95', // Warm Pewter
] as const;

export const AVATAR_PALETTE = [
  '#8c5a3c',
  '#5d6e5e',
  '#7d4a50',
  '#536073',
  '#8f774d',
  '#6b5a73',
  '#4e6b6b',
  '#7a6252',
] as const;

export const ROOM_CODE_LENGTH = 6;

/** Accepts "482913", "482 913" and "482-913", plus the older "AFT-88F2C1" codes. */
export function cleanRoomCode(raw: string): string {
  const code = raw.toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const digits = code.replace(/-/g, '');
  return /^\d+$/.test(digits) ? digits : code;
}

/** Six digits read best in two threes: "482 913". Older codes are shown as they are. */
export function formatRoomCode(code: string): string {
  return /^\d{6}$/.test(code) ? `${code.slice(0, 3)} ${code.slice(3)}` : code.toUpperCase();
}

export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function avatarColorFor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length]!;
}
