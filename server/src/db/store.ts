import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AuthUser,
  ChatMessage,
  DoodleStroke,
  LyricAnchor,
  LyricPin,
  LyricsPayload,
  RoomHistoryEntry,
  RoomPlayback,
  RoomQueue,
  UnifiedTrack,
} from '@afterhours/shared';
import type { RoomSignal, SignalKind } from '../reco/engine.js';

export interface StoredRoom {
  code: string;
  name: string;
  description: string;
  isPublic: boolean;
  passwordHash: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  hostMemberId: string | null;
  hostOnlyControl: boolean;
  doodleLocked: boolean;
  autoplayEnabled: boolean;
  crossfadeSec: number;
  maxMembers: number;
  playback: RoomPlayback;
  queue: RoomQueue;
  createdAtMs: number;
  lastActiveAtMs: number;
}

export interface StoredUpload {
  id: string;
  roomCode: string;
  title: string;
  artist: string;
  album: string | null;
  durationSec: number | null;
  mimeType: string;
  formatLabel: string;
  sizeBytes: number;
  storageKey: string;
  artworkKey: string | null;
  uploadedBy: string;
  createdAtMs: number;
}

/** Someone's place in a room, kept so a restart does not throw everybody out. */
export interface StoredSession {
  roomCode: string;
  tokenHash: string;
  memberId: string;
  displayName: string;
  isHost: boolean;
  joinedAtMs: number;
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface RoomStore {
  upsertRoom(room: StoredRoom): void;
  getRoom(code: string): StoredRoom | null;
  listRooms(): StoredRoom[];
  deleteRoom(code: string): void;
  saveUpload(upload: StoredUpload): void;
  getUpload(id: string): StoredUpload | null;
  listUploads(roomCode: string): StoredUpload[];
  deleteUpload(roomCode: string, id: string): StoredUpload | null;
  saveMessage(roomCode: string, message: ChatMessage, maxKeep: number): void;
  listMessages(roomCode: string, limit: number): ChatMessage[];
  clearMessages(roomCode: string): void;
  saveDoodle(roomCode: string, stroke: DoodleStroke, maxKeep: number): void;
  deleteDoodle(roomCode: string, strokeId: string): void;
  clearDoodles(roomCode: string): void;
  listDoodles(roomCode: string): DoodleStroke[];
  saveLyricPin(roomCode: string, pin: LyricPin): void;
  listLyricPins(roomCode: string, trackId?: string): LyricPin[];
  getCachedLyrics(cacheKey: string, maxAgeMs: number): LyricsPayload | null;
  setCachedLyrics(cacheKey: string, payload: LyricsPayload): void;
  /** How people lined the words from one source up with one recording. */
  getLyricAnchors(trackId: string, sourceId: string): LyricAnchor[];
  saveLyricAnchors(trackId: string, sourceId: string, anchors: readonly LyricAnchor[]): void;
  getArtistFacts(key: string, maxAgeMs: number): string | null;
  saveArtistFacts(key: string, json: string): void;
  /** Rooms nobody has been in since then. Ones that were never used go sooner. */
  listExpiredRooms(cutoffMs: number, unusedCutoffMs?: number): string[];
  /** How much space uploads take, in one room or altogether. */
  uploadedBytes(roomCode?: string): number;
  /** Rooms started by whoever holds one of these tokens. */
  roomsStartedBy(tokenHashes: readonly string[]): string[];
  createUser(user: AuthUser, passwordHash: string): void;
  getUserByEmail(email: string): { user: AuthUser; passwordHash: string } | null;
  getUserById(id: string): AuthUser | null;
  createUserSession(tokenHash: string, userId: string, ttlMs: number): void;
  getUserBySessionTokenHash(tokenHash: string): AuthUser | null;
  deleteUserSessionByHash(tokenHash: string): void;
  pruneExpiredSessions(nowMs: number): void;
  addHistoryEntry(entry: RoomHistoryEntry, maxKeep?: number): void;
  listHistory(roomCode: string, limit?: number): RoomHistoryEntry[];
  clearHistory(roomCode: string): void;
  saveSession(session: StoredSession): void;
  getSession(roomCode: string, tokenHash: string): StoredSession | null;
  deleteSession(roomCode: string, tokenHash: string): void;
  /** Everybody's place except the host's and these. */
  deleteGuestSessions(roomCode: string, keepHashes: readonly string[]): void;
  addSignal(roomCode: string, signal: RoomSignal, maxKeep?: number): void;
  listSignals(roomCode: string, limit?: number): RoomSignal[];
}

export function uploadToUnifiedTrack(upload: StoredUpload): UnifiedTrack {
  return {
    id: `up:${upload.id}`,
    source: 'upload',
    sourceTrackId: upload.id,
    title: upload.title,
    artist: upload.artist,
    album: upload.album,
    durationSec: upload.durationSec,
    artworkUrl: upload.artworkKey ? `/api/uploads/${upload.id}/artwork` : null,
    formatLabel: upload.formatLabel,
    uploadedBy: upload.uploadedBy,
    losslessLabel: /^(?:FLAC|WAV|ALAC)/.test(upload.formatLabel) ? upload.formatLabel.replace(/ · Upload$/, '') : null,
  };
}

export class SqliteRoomStore implements RoomStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.init();
  }

  private init(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        host_member_id TEXT,
        host_only_control INTEGER NOT NULL DEFAULT 0,
        autoplay_enabled INTEGER NOT NULL DEFAULT 1,
        crossfade_sec INTEGER NOT NULL DEFAULT 6,
        max_members INTEGER NOT NULL DEFAULT 12,
        playback_json TEXT NOT NULL,
        queue_json TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        last_active_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS room_uploads (
        id TEXT PRIMARY KEY,
        room_code TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album TEXT,
        duration_sec REAL,
        mime_type TEXT NOT NULL,
        format_label TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        storage_key TEXT NOT NULL,
        artwork_key TEXT,
        uploaded_by TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS room_messages (
        id TEXT PRIMARY KEY,
        room_code TEXT NOT NULL,
        member_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        avatar_color TEXT NOT NULL,
        text TEXT NOT NULL,
        reply_to_id TEXT,
        created_at_ms INTEGER NOT NULL,
        FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS room_doodles (
        id TEXT PRIMARY KEY,
        room_code TEXT NOT NULL,
        member_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        color TEXT NOT NULL,
        width REAL NOT NULL,
        points_json TEXT NOT NULL,
        floating INTEGER NOT NULL DEFAULT 0,
        created_at_ms INTEGER NOT NULL,
        FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS room_lyric_pins (
        id TEXT PRIMARY KEY,
        room_code TEXT NOT NULL,
        track_id TEXT NOT NULL,
        line_time_ms INTEGER NOT NULL,
        member_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        avatar_color TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS lyric_lines (
        song_key TEXT PRIMARY KEY,
        anchors_json TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS artist_facts (
        artist_key TEXT PRIMARY KEY,
        facts_json TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS lyrics_cache (
        cache_key TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        fetched_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        avatar_color TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS room_history (
        id TEXT PRIMARY KEY,
        room_code TEXT NOT NULL,
        track_json TEXT NOT NULL,
        played_by TEXT NOT NULL,
        played_at_ms INTEGER NOT NULL,
        FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS room_signals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_code TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        person TEXT,
        at_ms INTEGER NOT NULL,
        FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS room_sessions (
        token_hash TEXT PRIMARY KEY,
        room_code TEXT NOT NULL,
        member_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        is_host INTEGER NOT NULL DEFAULT 0,
        joined_at_ms INTEGER NOT NULL,
        FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_room_sessions_room ON room_sessions(room_code, joined_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_signals_room ON room_signals(room_code, at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_uploads_room ON room_uploads(room_code, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_messages_room ON room_messages(room_code, created_at_ms ASC);
      CREATE INDEX IF NOT EXISTS idx_doodles_room ON room_doodles(room_code, created_at_ms ASC);
      CREATE INDEX IF NOT EXISTS idx_pins_room_track ON room_lyric_pins(room_code, track_id, line_time_ms ASC);
      CREATE INDEX IF NOT EXISTS idx_history_room ON room_history(room_code, played_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON user_sessions(expires_at_ms);
    `);

    // Safe additive migrations for existing SQLite databases
    const cols = this.db.prepare('PRAGMA table_info(rooms)').all() as { name: string }[];
    const existingCols = new Set(cols.map((c) => String(c.name)));
    const migrations: [string, string][] = [
      ['description', "ALTER TABLE rooms ADD COLUMN description TEXT NOT NULL DEFAULT ''"],
      ['is_public', 'ALTER TABLE rooms ADD COLUMN is_public INTEGER NOT NULL DEFAULT 1'],
      ['owner_user_id', 'ALTER TABLE rooms ADD COLUMN owner_user_id TEXT'],
      ['owner_name', 'ALTER TABLE rooms ADD COLUMN owner_name TEXT'],
      ['doodle_locked', 'ALTER TABLE rooms ADD COLUMN doodle_locked INTEGER NOT NULL DEFAULT 0'],
      ['password_hash', 'ALTER TABLE rooms ADD COLUMN password_hash TEXT'],
    ];
    for (const [col, ddl] of migrations) {
      if (!existingCols.has(col)) this.db.exec(ddl);
    }
  }

  upsertRoom(room: StoredRoom): void {
    this.db
      .prepare(
        `INSERT INTO rooms (
          code, name, description, is_public, password_hash, owner_user_id, owner_name,
          host_member_id, host_only_control, doodle_locked, autoplay_enabled, crossfade_sec,
          max_members, playback_json, queue_json, created_at_ms, last_active_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(code) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          is_public = excluded.is_public,
          password_hash = excluded.password_hash,
          owner_user_id = excluded.owner_user_id,
          owner_name = excluded.owner_name,
          host_member_id = excluded.host_member_id,
          host_only_control = excluded.host_only_control,
          doodle_locked = excluded.doodle_locked,
          autoplay_enabled = excluded.autoplay_enabled,
          crossfade_sec = excluded.crossfade_sec,
          max_members = excluded.max_members,
          playback_json = excluded.playback_json,
          queue_json = excluded.queue_json,
          last_active_at_ms = excluded.last_active_at_ms`,
      )
      .run(
        room.code,
        room.name,
        room.description,
        room.isPublic ? 1 : 0,
        room.passwordHash,
        room.ownerUserId,
        room.ownerName,
        room.hostMemberId,
        room.hostOnlyControl ? 1 : 0,
        room.doodleLocked ? 1 : 0,
        room.autoplayEnabled ? 1 : 0,
        room.crossfadeSec,
        room.maxMembers,
        JSON.stringify(room.playback),
        JSON.stringify(room.queue),
        room.createdAtMs,
        room.lastActiveAtMs,
      );
  }

  private mapRoomRow(row: Record<string, unknown>): StoredRoom {
    return {
      code: String(row.code),
      name: String(row.name),
      description: String(row.description ?? ''),
      isPublic: row.is_public === undefined || row.is_public === null ? true : Number(row.is_public) === 1,
      passwordHash: row.password_hash ? String(row.password_hash) : null,
      ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null,
      ownerName: row.owner_name ? String(row.owner_name) : null,
      hostMemberId: row.host_member_id ? String(row.host_member_id) : null,
      hostOnlyControl: Number(row.host_only_control) === 1,
      doodleLocked: Number(row.doodle_locked ?? 0) === 1,
      autoplayEnabled: Number(row.autoplay_enabled) === 1,
      crossfadeSec: Number(row.crossfade_sec),
      maxMembers: Number(row.max_members),
      playback: safeJsonParse<RoomPlayback>(String(row.playback_json), {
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
      }),
      queue: safeJsonParse<RoomQueue>(String(row.queue_json), { seq: 0, index: -1, items: [] }),
      createdAtMs: Number(row.created_at_ms),
      lastActiveAtMs: Number(row.last_active_at_ms),
    };
  }

  getRoom(code: string): StoredRoom | null {
    const row = this.db.prepare('SELECT * FROM rooms WHERE code = ?').get(code) as Record<string, unknown> | undefined;
    return row ? this.mapRoomRow(row) : null;
  }

  listRooms(): StoredRoom[] {
    const rows = this.db.prepare('SELECT * FROM rooms ORDER BY last_active_at_ms DESC').all() as Record<string, unknown>[];
    return rows.map((r) => this.mapRoomRow(r));
  }

  deleteRoom(code: string): void {
    this.db.prepare('DELETE FROM rooms WHERE code = ?').run(code);
  }

  saveUpload(upload: StoredUpload): void {
    this.db
      .prepare(
        `INSERT INTO room_uploads (
          id, room_code, title, artist, album, duration_sec, mime_type, format_label,
          size_bytes, storage_key, artwork_key, uploaded_by, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        upload.id,
        upload.roomCode,
        upload.title,
        upload.artist,
        upload.album,
        upload.durationSec,
        upload.mimeType,
        upload.formatLabel,
        upload.sizeBytes,
        upload.storageKey,
        upload.artworkKey,
        upload.uploadedBy,
        upload.createdAtMs,
      );
  }

  private mapUploadRow(row: Record<string, unknown>): StoredUpload {
    return {
      id: String(row.id),
      roomCode: String(row.room_code),
      title: String(row.title),
      artist: String(row.artist),
      album: row.album ? String(row.album) : null,
      durationSec: row.duration_sec === null || row.duration_sec === undefined ? null : Number(row.duration_sec),
      mimeType: String(row.mime_type),
      formatLabel: String(row.format_label),
      sizeBytes: Number(row.size_bytes),
      storageKey: String(row.storage_key),
      artworkKey: row.artwork_key ? String(row.artwork_key) : null,
      uploadedBy: String(row.uploaded_by),
      createdAtMs: Number(row.created_at_ms),
    };
  }

  getUpload(id: string): StoredUpload | null {
    const row = this.db.prepare('SELECT * FROM room_uploads WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapUploadRow(row) : null;
  }

  listUploads(roomCode: string): StoredUpload[] {
    const rows = this.db
      .prepare('SELECT * FROM room_uploads WHERE room_code = ? ORDER BY created_at_ms DESC')
      .all(roomCode) as Record<string, unknown>[];
    return rows.map((r) => this.mapUploadRow(r));
  }

  deleteUpload(roomCode: string, id: string): StoredUpload | null {
    const existing = this.getUpload(id);
    if (!existing || existing.roomCode !== roomCode) return null;
    this.db.prepare('DELETE FROM room_uploads WHERE id = ? AND room_code = ?').run(id, roomCode);
    return existing;
  }

  saveMessage(roomCode: string, message: ChatMessage, maxKeep: number): void {
    this.db
      .prepare(
        `INSERT INTO room_messages (id, room_code, member_id, display_name, avatar_color, text, reply_to_id, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        message.id,
        roomCode,
        message.memberId,
        message.displayName,
        message.avatarColor,
        message.text,
        message.replyToId,
        message.createdAtMs,
      );
    this.db
      .prepare(
        `DELETE FROM room_messages WHERE room_code = ? AND id NOT IN (
          SELECT id FROM room_messages WHERE room_code = ? ORDER BY created_at_ms DESC, rowid DESC LIMIT ?
        )`,
      )
      .run(roomCode, roomCode, maxKeep);
  }

  listMessages(roomCode: string, limit: number): ChatMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM (
          SELECT * FROM room_messages WHERE room_code = ? ORDER BY created_at_ms DESC LIMIT ?
        ) ORDER BY created_at_ms ASC`,
      )
      .all(roomCode, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      memberId: String(r.member_id),
      displayName: String(r.display_name),
      avatarColor: String(r.avatar_color),
      text: String(r.text),
      replyToId: r.reply_to_id ? String(r.reply_to_id) : null,
      createdAtMs: Number(r.created_at_ms),
    }));
  }

  clearMessages(roomCode: string): void {
    this.db.prepare('DELETE FROM room_messages WHERE room_code = ?').run(roomCode);
  }

  saveDoodle(roomCode: string, stroke: DoodleStroke, maxKeep: number): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO room_doodles (id, room_code, member_id, display_name, color, width, points_json, floating, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        stroke.id,
        roomCode,
        stroke.memberId,
        stroke.displayName,
        stroke.color,
        stroke.width,
        JSON.stringify(stroke.points),
        stroke.floating ? 1 : 0,
        stroke.createdAtMs,
      );
    this.db
      .prepare(
        `DELETE FROM room_doodles WHERE room_code = ? AND id NOT IN (
          SELECT id FROM room_doodles WHERE room_code = ? ORDER BY created_at_ms DESC, rowid DESC LIMIT ?
        )`,
      )
      .run(roomCode, roomCode, maxKeep);
  }

  deleteDoodle(roomCode: string, strokeId: string): void {
    this.db.prepare('DELETE FROM room_doodles WHERE room_code = ? AND id = ?').run(roomCode, strokeId);
  }

  clearDoodles(roomCode: string): void {
    this.db.prepare('DELETE FROM room_doodles WHERE room_code = ?').run(roomCode);
  }

  listDoodles(roomCode: string): DoodleStroke[] {
    const rows = this.db
      .prepare('SELECT * FROM room_doodles WHERE room_code = ? ORDER BY created_at_ms ASC')
      .all(roomCode) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      memberId: String(r.member_id),
      displayName: String(r.display_name),
      color: String(r.color),
      width: Number(r.width),
      points: safeJsonParse<DoodleStroke['points']>(String(r.points_json), []),
      floating: Number(r.floating) === 1,
      createdAtMs: Number(r.created_at_ms),
    }));
  }

  saveLyricPin(roomCode: string, pin: LyricPin): void {
    this.db
      .prepare(
        `INSERT INTO room_lyric_pins (id, room_code, track_id, line_time_ms, member_id, display_name, avatar_color, text, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        pin.id,
        roomCode,
        pin.trackId,
        pin.lineTimeMs,
        pin.memberId,
        pin.displayName,
        pin.avatarColor,
        pin.text,
        pin.createdAtMs,
      );
    this.db
      .prepare(
        `DELETE FROM room_lyric_pins WHERE room_code = ? AND track_id = ? AND id NOT IN (
          SELECT id FROM room_lyric_pins WHERE room_code = ? AND track_id = ? ORDER BY created_at_ms DESC, rowid DESC LIMIT 200
        )`,
      )
      .run(roomCode, pin.trackId, roomCode, pin.trackId);
  }

  listLyricPins(roomCode: string, trackId?: string): LyricPin[] {
    const rows = (trackId
      ? this.db
          .prepare('SELECT * FROM room_lyric_pins WHERE room_code = ? AND track_id = ? ORDER BY line_time_ms ASC, created_at_ms ASC')
          .all(roomCode, trackId)
      : this.db
          .prepare('SELECT * FROM room_lyric_pins WHERE room_code = ? ORDER BY created_at_ms ASC')
          .all(roomCode)) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      trackId: String(r.track_id),
      lineTimeMs: Number(r.line_time_ms),
      memberId: String(r.member_id),
      displayName: String(r.display_name),
      avatarColor: String(r.avatar_color),
      text: String(r.text),
      createdAtMs: Number(r.created_at_ms),
    }));
  }

  getCachedLyrics(cacheKey: string, maxAgeMs: number): LyricsPayload | null {
    const row = this.db
      .prepare('SELECT payload_json, fetched_at_ms FROM lyrics_cache WHERE cache_key = ?')
      .get(cacheKey) as { payload_json: string; fetched_at_ms: number } | undefined;
    if (!row) return null;
    if (Date.now() - Number(row.fetched_at_ms) > maxAgeMs) return null;
    return JSON.parse(row.payload_json) as LyricsPayload;
  }

  setCachedLyrics(cacheKey: string, payload: LyricsPayload): void {
    this.db
      .prepare(
        `INSERT INTO lyrics_cache (cache_key, payload_json, fetched_at_ms) VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, fetched_at_ms = excluded.fetched_at_ms`,
      )
      .run(cacheKey, JSON.stringify(payload), Date.now());
  }

  getLyricAnchors(trackId: string, sourceId: string): LyricAnchor[] {
    const row = this.db.prepare('SELECT anchors_json FROM lyric_lines WHERE song_key = ?').get(`${trackId}|${sourceId}`) as
      | { anchors_json: string }
      | undefined;
    return row ? (JSON.parse(row.anchors_json) as LyricAnchor[]) : [];
  }

  saveLyricAnchors(trackId: string, sourceId: string, anchors: readonly LyricAnchor[]): void {
    const key = `${trackId}|${sourceId}`;
    if (anchors.length === 0) {
      this.db.prepare('DELETE FROM lyric_lines WHERE song_key = ?').run(key);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO lyric_lines (song_key, anchors_json, updated_at_ms) VALUES (?, ?, ?)
         ON CONFLICT(song_key) DO UPDATE SET anchors_json = excluded.anchors_json, updated_at_ms = excluded.updated_at_ms`,
      )
      .run(key, JSON.stringify(anchors), Date.now());
  }

  getArtistFacts(key: string, maxAgeMs: number): string | null {
    const row = this.db.prepare('SELECT facts_json, updated_at_ms FROM artist_facts WHERE artist_key = ?').get(key) as
      | { facts_json: string; updated_at_ms: number }
      | undefined;
    return row && Date.now() - Number(row.updated_at_ms) <= maxAgeMs ? row.facts_json : null;
  }

  saveArtistFacts(key: string, json: string): void {
    this.db
      .prepare(
        `INSERT INTO artist_facts (artist_key, facts_json, updated_at_ms) VALUES (?, ?, ?)
         ON CONFLICT(artist_key) DO UPDATE SET facts_json = excluded.facts_json, updated_at_ms = excluded.updated_at_ms`,
      )
      .run(key, json, Date.now());
  }

  uploadedBytes(roomCode?: string): number {
    const row = roomCode
      ? this.db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS n FROM room_uploads WHERE room_code = ?').get(roomCode)
      : this.db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS n FROM room_uploads').get();
    return Number((row as { n: number }).n);
  }

  roomsStartedBy(tokenHashes: readonly string[]): string[] {
    if (tokenHashes.length === 0) return [];
    const rows = this.db
      .prepare(`SELECT DISTINCT room_code FROM room_sessions WHERE is_host = 1 AND token_hash IN (${tokenHashes.map(() => '?').join(', ')})`)
      .all(...tokenHashes) as { room_code: string }[];
    return rows.map((r) => String(r.room_code));
  }

  listExpiredRooms(cutoffMs: number, unusedCutoffMs = cutoffMs): string[] {
    // Only auto-expire unowned ephemeral rooms; saved account rooms persist until deleted
    const rows = this.db
      .prepare(
        `SELECT code FROM rooms WHERE owner_user_id IS NULL AND (last_active_at_ms < ? OR (
           last_active_at_ms < ?
           AND NOT EXISTS (SELECT 1 FROM room_history h WHERE h.room_code = rooms.code)
           AND NOT EXISTS (SELECT 1 FROM room_uploads u WHERE u.room_code = rooms.code)))`,
      )
      .all(cutoffMs, unusedCutoffMs) as { code: string }[];
    return rows.map((r) => String(r.code));
  }

  createUser(user: AuthUser, passwordHash: string): void {
    this.db
      .prepare(
        `INSERT INTO users (id, email, display_name, avatar_color, password_hash, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(user.id, user.email.toLowerCase(), user.displayName, user.avatarColor, passwordHash, user.createdAtMs);
  }

  private mapUserRow(row: Record<string, unknown>): AuthUser {
    return {
      id: String(row.id),
      email: String(row.email),
      displayName: String(row.display_name),
      avatarColor: String(row.avatar_color),
      createdAtMs: Number(row.created_at_ms),
    };
  }

  getUserByEmail(email: string): { user: AuthUser; passwordHash: string } | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(email.trim().toLowerCase()) as Record<string, unknown> | undefined;
    if (!row) return null;
    return { user: this.mapUserRow(row), passwordHash: String(row.password_hash) };
  }

  getUserById(id: string): AuthUser | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapUserRow(row) : null;
  }

  createUserSession(tokenHash: string, userId: string, ttlMs: number): void {
    const now = Date.now();
    this.db
      .prepare('INSERT INTO user_sessions (token, user_id, created_at_ms, expires_at_ms) VALUES (?, ?, ?, ?)')
      .run(tokenHash, userId, now, now + ttlMs);
  }

  getUserBySessionTokenHash(tokenHash: string): AuthUser | null {
    const row = this.db
      .prepare(
        `SELECT u.*, s.expires_at_ms FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`,
      )
      .get(tokenHash) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (Number(row.expires_at_ms) < Date.now()) {
      this.deleteUserSessionByHash(tokenHash);
      return null;
    }
    return this.mapUserRow(row);
  }

  deleteUserSessionByHash(tokenHash: string): void {
    this.db.prepare('DELETE FROM user_sessions WHERE token = ?').run(tokenHash);
  }

  pruneExpiredSessions(nowMs: number): void {
    this.db.prepare('DELETE FROM user_sessions WHERE expires_at_ms < ?').run(nowMs);
  }

  addHistoryEntry(entry: RoomHistoryEntry, maxKeep = 150): void {
    this.db
      .prepare(
        `INSERT INTO room_history (id, room_code, track_json, played_by, played_at_ms)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(entry.id, entry.roomCode, JSON.stringify(entry.track), entry.playedBy, entry.playedAtMs);
    this.db
      .prepare(
        `DELETE FROM room_history WHERE room_code = ? AND id NOT IN (
          SELECT id FROM room_history WHERE room_code = ? ORDER BY played_at_ms DESC, rowid DESC LIMIT ?
        )`,
      )
      .run(entry.roomCode, entry.roomCode, maxKeep);
  }

  listHistory(roomCode: string, limit = 100): RoomHistoryEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM room_history WHERE room_code = ? ORDER BY played_at_ms DESC, rowid DESC LIMIT ?')
      .all(roomCode, limit) as Record<string, unknown>[];
    return rows
      .map((r) => {
        const track = safeJsonParse<UnifiedTrack | null>(String(r.track_json), null);
        if (!track) return null;
        return {
          id: String(r.id),
          roomCode: String(r.room_code),
          track,
          playedBy: String(r.played_by),
          playedAtMs: Number(r.played_at_ms),
        };
      })
      .filter((x): x is RoomHistoryEntry => x !== null);
  }

  clearHistory(roomCode: string): void {
    this.db.prepare('DELETE FROM room_history WHERE room_code = ?').run(roomCode);
  }

  saveSession(s: StoredSession): void {
    this.db
      .prepare(
        `INSERT INTO room_sessions (token_hash, room_code, member_id, display_name, is_host, joined_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(token_hash) DO UPDATE SET is_host = excluded.is_host, display_name = excluded.display_name`,
      )
      .run(s.tokenHash, s.roomCode, s.memberId, s.displayName, s.isHost ? 1 : 0, s.joinedAtMs);
    // Hosts keep their key for as long as the room exists. Guests only need a recent one.
    this.db
      .prepare(
        `DELETE FROM room_sessions WHERE room_code = ? AND is_host = 0 AND token_hash NOT IN (
          SELECT token_hash FROM room_sessions WHERE room_code = ? ORDER BY joined_at_ms DESC LIMIT 200
        )`,
      )
      .run(s.roomCode, s.roomCode);
  }

  getSession(roomCode: string, tokenHash: string): StoredSession | null {
    const r = this.db
      .prepare('SELECT * FROM room_sessions WHERE room_code = ? AND token_hash = ?')
      .get(roomCode, tokenHash) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      roomCode,
      tokenHash,
      memberId: String(r.member_id),
      displayName: String(r.display_name),
      isHost: Number(r.is_host) === 1,
      joinedAtMs: Number(r.joined_at_ms),
    };
  }

  deleteSession(roomCode: string, tokenHash: string): void {
    this.db.prepare('DELETE FROM room_sessions WHERE room_code = ? AND token_hash = ?').run(roomCode, tokenHash);
  }

  deleteGuestSessions(roomCode: string, keepHashes: readonly string[]): void {
    const marks = keepHashes.map(() => '?').join(', ');
    this.db
      .prepare(`DELETE FROM room_sessions WHERE room_code = ? AND is_host = 0${marks ? ` AND token_hash NOT IN (${marks})` : ''}`)
      .run(roomCode, ...keepHashes);
  }

  addSignal(roomCode: string, signal: RoomSignal, maxKeep = 600): void {
    this.db
      .prepare('INSERT INTO room_signals (room_code, kind, title, artist, person, at_ms) VALUES (?, ?, ?, ?, ?, ?)')
      .run(roomCode, signal.kind, signal.title, signal.artist, signal.person, signal.atMs);
    this.db
      .prepare(
        `DELETE FROM room_signals WHERE room_code = ? AND id NOT IN (
          SELECT id FROM room_signals WHERE room_code = ? ORDER BY id DESC LIMIT ?
        )`,
      )
      .run(roomCode, roomCode, maxKeep);
  }

  listSignals(roomCode: string, limit = 600): RoomSignal[] {
    const rows = this.db
      .prepare('SELECT kind, title, artist, person, at_ms FROM room_signals WHERE room_code = ? ORDER BY id DESC LIMIT ?')
      .all(roomCode, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      kind: String(r.kind) as SignalKind,
      title: String(r.title),
      artist: String(r.artist),
      person: r.person === null ? null : String(r.person),
      atMs: Number(r.at_ms),
    }));
  }
}
