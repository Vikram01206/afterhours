import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createWriteStream, existsSync, rmSync, statSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import Fastify, { type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { WebSocketServer, type WebSocket } from 'ws';
import { parseFile } from 'music-metadata';
import { z } from 'zod';
import { SYNC_CONSTANTS, isStreamableTrackSource, type TrackSource } from '@afterhours/shared';
import { SqliteRoomStore, uploadToUnifiedTrack } from './db/store.js';
import { createStorageFromEnv, parseHttpRange } from './storage/adapter.js';
import { ProviderRegistry } from './providers/registry.js';
import { LyricsService } from './lyrics/service.js';
import { RoomManager } from './rooms/manager.js';
import { RecoEngine } from './reco/engine.js';
import { ItunesSongFacts } from './reco/facts.js';
import { DeezerSimilarMusic } from './reco/similar.js';
import { audioLabel } from './audioLabel.js';
import { hashSessionToken } from './auth.js';
import {
  RateLimiter,
  fetchPublic,
  sniffAudioMagic,
  sniffImageMagic,
  validatePublicHttpUrl,
  visitorAddress,
} from './security.js';

const PORT = Number(process.env.PORT || 4000);
const DATA_DIR = resolve(
  process.env.AFTERHOURS_DATA_DIR || (process.env.VERCEL ? '/tmp/afterhours-data' : './data'),
);
const DB_PATH = resolve(DATA_DIR, 'afterhours.sqlite');
const UPLOAD_ROOT = resolve(DATA_DIR, 'storage');
const MAX_UPLOADS_PER_ROOM = 40;
const ROLL_CALL_MS = 15_000;
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const MAX_ARTWORK_PROXY_BYTES = 5 * 1024 * 1024;
const MB = 1024 * 1024;
/** Uploads share the disk with the rooms. A full disk would stop everything, so they only get part of it. */
const MAX_STORED_MB = Number(process.env.MAX_STORAGE_MB) || 300;
const MAX_ROOM_MB = Number(process.env.MAX_ROOM_STORAGE_MB) || 150;
const MAX_UPLOADS_AT_ONCE = 3;

/** For when this server also serves the website itself. On Vercel the same rules are in vercel.json. */
const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.youtube.com https://s.ytimg.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' https: data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self' ws: wss:",
  'frame-src https://www.youtube.com https://www.youtube-nocookie.com',
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const PLATFORM_ORIGINS = [
  process.env.PUBLIC_ORIGIN ? process.env.PUBLIC_ORIGIN.trim() : null,
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null,
  process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null,
  process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : null,
].filter((v): v is string => Boolean(v));

const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
  ? [...new Set([...process.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean), ...PLATFORM_ORIGINS])]
  : ['http://localhost:5173', 'http://127.0.0.1:5173', `http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`, ...PLATFORM_ORIGINS];

/** The main site, and Vercel's one-off addresses for it. Anyone can name a project of their own "afterhours-something". */
const OUR_VERCEL_RE = /^https:\/\/afterhours-(?:zeta-rosy|[a-z0-9-]+-vikram01206s-projects)\.vercel\.app$/i;
/** For playing host from a computer at home (HOST_AFTERHOURS.bat). Never on the real server. */
const TUNNEL_ORIGIN_RE = /^https:\/\/[a-z0-9-]+\.(?:trycloudflare\.com|ts\.net)$/i;

function isOriginAllowed(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  if (host && (origin === `https://${host}` || origin === `http://${host}`)) return true;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (OUR_VERCEL_RE.test(origin)) return true;
  if (!process.env.RAILWAY_ENVIRONMENT && TUNNEL_ORIGIN_RE.test(origin)) return true;
  return false;
}

const createRoomSchema = z.object({
  name: z.string().trim().max(60).optional(),
  description: z.string().trim().max(160).optional(),
  isPublic: z.boolean().optional(),
  openAccess: z.boolean().optional(),
  password: z.string().trim().min(4).max(64).optional(),
  displayName: z.string().trim().min(1).max(32),
  hostOnlyControl: z.boolean().optional(),
  maxMembers: z.number().int().min(2).max(50).optional(),
});

const updateRoomSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  description: z.string().trim().max(160).optional(),
  isPublic: z.boolean().optional(),
  password: z.string().trim().min(4).max(64).optional(),
  clearPassword: z.boolean().optional(),
  hostOnlyControl: z.boolean().optional(),
  doodleLocked: z.boolean().optional(),
  autoplayEnabled: z.boolean().optional(),
  crossfadeSec: z.union([z.literal(0), z.literal(3), z.literal(6), z.literal(9), z.literal(12)]).optional(),
  maxMembers: z.number().int().min(2).max(50).optional(),
});

const joinRoomSchema = z.object({
  displayName: z.string().trim().min(1).max(32),
  password: z.string().max(64).optional(),
  /** The token from an earlier visit, to take the same place again. */
  seat: z.string().max(64).optional(),
});

const app = Fastify({
  logger: false,
  bodyLimit: 1024 * 1024,
  routerOptions: { maxParamLength: 500 },
});
let initPromise: Promise<void> | null = null;

function initApp(): Promise<void> {
  if (!initPromise) {
    initPromise = bootApp().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

async function bootApp(): Promise<void> {

  const store = new SqliteRoomStore(DB_PATH);
  const { storage, kind: storageMode } = createStorageFromEnv(UPLOAD_ROOT);
  const providers = new ProviderRegistry();
  const lyrics = new LyricsService(store);
  const reco = new RecoEngine(new DeezerSimilarMusic(), {
    neighbours: (videoId) => providers.songNeighbours(videoId),
    related: async (track) =>
      isStreamableTrackSource(track.source)
        ? providers.getRelated(track.source, track.sourceTrackId, { title: track.title, artist: track.artist })
        : [],
    // Archive.org search is slow and rarely has the named song, so matching skips it.
    search: (query) => providers.search(query, { sources: ['addon', 'youtube', 'audius'] }),
  }, new ItunesSongFacts(store));
  const rooms = new RoomManager(store, storage, providers, reco);
  const limiter = new RateLimiter();
  // Never req.ip: that believes whatever address the caller writes in a header.
  const visitor = (req: FastifyRequest) => visitorAddress(req.raw.socket.remoteAddress, req.headers);

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || isOriginAllowed(origin, undefined)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Room-Token', 'X-Room-Tokens', 'Range'],
  });
  await app.register(multipart, {
    limits: { fileSize: SYNC_CONSTANTS.MAX_UPLOAD_BYTES, files: 1 },
  });

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('X-Frame-Options', 'DENY');
    const page = String(reply.getHeader('content-type') ?? '').startsWith('text/html');
    reply.header('Content-Security-Policy', page ? PAGE_CSP : "default-src 'none'; frame-ancestors 'none'; sandbox");
    return payload;
  });
  app.setErrorHandler((err: { statusCode?: number; message?: string; code?: string }, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) console.error('[error]', req.method, req.url.split('?')[0], err.message);
    // What went wrong inside is for the log, not for whoever asked.
    return reply.code(status).send({ error: status === 500 ? 'server_error' : 'bad_request', message: status === 500 ? 'Something went wrong. Try again.' : 'That request was not understood.' });
  });

  app.get('/api/health', async () => ({
    ok: true,
    service: 'afterhours',
    storage: storageMode,
    youtubeMode:
      process.env.ENABLE_YOUTUBE_SEARCH === 'true' ||
      (!process.env.RAILWAY_ENVIRONMENT && !process.env.RAILWAY_PUBLIC_DOMAIN && process.env.ENABLE_YOUTUBE_SEARCH !== 'false')
        ? 'stream'
        : 'embed',
    youtubeApi: providers.youtubeData.enabled ? 'official' : 'metadata',
    addonCount: providers.addon.enabled ? 'enabled' : 'none',
    serverMs: Date.now(),
  }));

  const getAuthUser = (authorization: unknown) => {
    const raw = String(authorization ?? '');
    const token = raw.startsWith('Bearer ') ? raw.slice(7).trim() : '';
    if (!token) return null;
    const tokenHash = hashSessionToken(token);
    return { tokenHash, user: store.getUserBySessionTokenHash(tokenHash) };
  };

  // ── Accounts are gone. Anyone still signed in from before keeps their rooms until that runs out. ──
  app.get('/api/auth/me', async (req, reply) => {
    const auth = getAuthUser(req.headers.authorization);
    if (!auth?.user) return reply.code(401).send({ error: 'unauthorized' });
    return { user: auth.user };
  });

  app.post('/api/auth/logout', async (req) => {
    const auth = getAuthUser(req.headers.authorization);
    if (auth?.tokenHash) store.deleteUserSessionByHash(auth.tokenHash);
    return { ok: true };
  });

  // Six digits are easy to say and also easy to guess, so wrong codes run out quickly.
  // Right codes never count, and one person's misses never lock out anybody else.
  const MISS_LIMIT = 12;
  const MISS_WINDOW_MS = 10 * 60_000;
  const misses = new Map<string, number[]>();
  const recentMisses = (ip: string) => (misses.get(ip) ?? []).filter((t) => Date.now() - t < MISS_WINDOW_MS);
  const tooManyMisses = (ip: string) => recentMisses(ip).length >= MISS_LIMIT;
  const noteMiss = (ip: string) => {
    if (misses.size > 5000) for (const key of misses.keys()) if (recentMisses(key).length === 0) misses.delete(key);
    misses.set(ip, [...recentMisses(ip), Date.now()]);
  };
  const LOCKED_OUT = { error: 'too_many_tries', message: 'Too many wrong codes. Wait ten minutes, or ask for the link.' };

  // ── Rooms CRUD & History ───────────────────────────────────────────────
  app.get('/api/rooms', async (req, reply) => {
    if (!limiter.allow(`rooms:${visitor(req)}`, 90, 60_000)) return reply.code(429).send({ error: 'rate_limited' });
    const auth = getAuthUser(req.headers.authorization);
    const rawHostTokens = String(req.headers['x-room-tokens'] ?? '');
    const hostTokens = rawHostTokens
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 40);
    const { rooms: publicRooms, myRooms } = rooms.listRoomSummaries(auth?.user?.id ?? null, hostTokens);
    return { rooms: publicRooms, myRooms, serverMs: Date.now() };
  });

  app.post('/api/rooms', async (req, reply) => {
    if (!limiter.allow(`create:${visitor(req)}`, 15, 10 * 60_000)) {
      return reply.code(429).send({ error: 'rate_limited', message: 'Too many rooms created recently.' });
    }
    const parsed = createRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'invalid_input',
        message: 'Enter a display name and valid room details (password min 4 chars if enabled).',
      });
    }
    if (!parsed.data.openAccess && !parsed.data.password) {
      return reply.code(400).send({
        error: 'invalid_input',
        message: 'Enter a room password (4+ chars) or select Open Room.',
      });
    }
    const auth = getAuthUser(req.headers.authorization);
    return reply.code(201).send(
      await rooms.createRoom({
        ...parsed.data,
        ownerUserId: auth?.user?.id ?? null,
        ownerName: auth?.user?.displayName ?? null,
      }),
    );
  });

  app.get<{ Params: { code: string } }>('/api/rooms/:code', async (req, reply) => {
    if (!limiter.allow(`getroom:${visitor(req)}`, 60, 60_000)) {
      return reply.code(429).send({ error: 'rate_limited' });
    }
    if (tooManyMisses(visitor(req))) return reply.code(429).send(LOCKED_OUT);
    const room = rooms.getRoom(req.params.code);
    if (!room) {
      noteMiss(visitor(req));
      return reply.code(404).send({ error: 'not_found', message: 'Room not found.' });
    }
    const auth = getAuthUser(req.headers.authorization);
    const roomToken = String(req.headers['x-room-token'] ?? '').trim() || null;
    if (!rooms.canViewRoom(room, { userId: auth?.user?.id ?? null, roomToken })) {
      return { code: room.code, isPublic: false, hasPassword: Boolean(room.passwordHash) };
    }
    return rooms.getRoomSummary(req.params.code);
  });

  app.patch<{ Params: { code: string } }>('/api/rooms/:code', async (req, reply) => {
    if (!limiter.allow(`patchroom:${visitor(req)}`, 30, 60_000)) {
      return reply.code(429).send({ error: 'rate_limited' });
    }
    if (tooManyMisses(visitor(req))) return reply.code(429).send(LOCKED_OUT);
    const parsed = updateRoomSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', message: 'Invalid room update payload.' });
    const auth = getAuthUser(req.headers.authorization);
    const roomToken = String(req.headers['x-room-token'] ?? '').trim() || null;
    try {
      const updated = await rooms.updateRoom(req.params.code, parsed.data, { userId: auth?.user?.id ?? null, roomToken });
      return { room: updated };
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode ?? 400;
      if (code === 404) noteMiss(visitor(req));
      return reply.code(code).send({ error: 'update_failed', message: err instanceof Error ? err.message : 'Unable to update room.' });
    }
  });

  app.delete<{ Params: { code: string } }>('/api/rooms/:code', async (req, reply) => {
    if (!limiter.allow(`delroom:${visitor(req)}`, 20, 60_000)) {
      return reply.code(429).send({ error: 'rate_limited' });
    }
    if (tooManyMisses(visitor(req))) return reply.code(429).send(LOCKED_OUT);
    const auth = getAuthUser(req.headers.authorization);
    const roomToken = String(req.headers['x-room-token'] ?? '').trim() || null;
    try {
      await rooms.deleteRoom(req.params.code, { userId: auth?.user?.id ?? null, roomToken });
      return { ok: true };
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode ?? 400;
      if (code === 404) noteMiss(visitor(req));
      return reply.code(code).send({ error: 'delete_failed', message: err instanceof Error ? err.message : 'Unable to delete room.' });
    }
  });

  app.get<{ Params: { code: string } }>('/api/rooms/:code/history', async (req, reply) => {
    if (!limiter.allow(`hist:${visitor(req)}`, 40, 60_000)) {
      return reply.code(429).send({ error: 'rate_limited' });
    }
    if (tooManyMisses(visitor(req))) return reply.code(429).send(LOCKED_OUT);
    const auth = getAuthUser(req.headers.authorization);
    const roomToken = String(req.headers['x-room-token'] ?? '').trim() || null;
    try {
      return { history: rooms.listHistory(req.params.code, { userId: auth?.user?.id ?? null, roomToken }) };
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode ?? 400;
      if (code === 404) noteMiss(visitor(req));
      return reply.code(code).send({ error: 'history_failed', message: err instanceof Error ? err.message : 'Unable to load history.' });
    }
  });

  app.delete<{ Params: { code: string } }>('/api/rooms/:code/history', async (req, reply) => {
    if (!limiter.allow(`clearhist:${visitor(req)}`, 20, 60_000)) {
      return reply.code(429).send({ error: 'rate_limited' });
    }
    if (tooManyMisses(visitor(req))) return reply.code(429).send(LOCKED_OUT);
    const auth = getAuthUser(req.headers.authorization);
    const roomToken = String(req.headers['x-room-token'] ?? '').trim() || null;
    try {
      rooms.clearHistory(req.params.code, {
        userId: auth?.user?.id ?? null,
        userName: auth?.user?.displayName ?? null,
        roomToken,
      });
      return { ok: true };
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode ?? 400;
      if (code === 404) noteMiss(visitor(req));
      return reply.code(code).send({ error: 'clear_failed', message: err instanceof Error ? err.message : 'Unable to clear history.' });
    }
  });

  app.get<{ Params: { code: string } }>('/api/rooms/:code/session', async (req, reply) => {
    if (!limiter.allow(`session:${visitor(req)}`, 60, 60_000)) return reply.code(429).send({ ok: false });
    const authHeader = String(req.headers.authorization ?? '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const auth = rooms.authenticateToken(req.params.code, token);
    if (!auth) return reply.code(401).send({ ok: false });
    return { ok: true, you: auth.session.member };
  });

  app.post<{ Params: { code: string } }>('/api/rooms/:code/join', async (req, reply) => {
    if (!limiter.allow(`join:${visitor(req)}`, 40, 60_000)) {
      return reply.code(429).send({ error: 'rate_limited', message: 'Too many join attempts.' });
    }
    if (tooManyMisses(visitor(req))) return reply.code(429).send(LOCKED_OUT);
    const parsed = joinRoomSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', message: 'Please enter a valid display name.' });
    try {
      return await rooms.joinRoom(req.params.code, parsed.data.displayName, { password: parsed.data.password, seat: parsed.data.seat });
    } catch (err) {
      const typed = err as { statusCode?: number; code?: string };
      if (typed.code === 'not_found' || typed.code === 'invalid_password') noteMiss(visitor(req));
      const code = typed.statusCode ?? 400;
      return reply.code(code).send({
        error: typed.code ?? 'join_failed',
        message: err instanceof Error ? err.message : 'Unable to join room.',
      });
    }
  });

  // ── Search & Related ────────────────────────────────────────────────────
  app.get<{ Querystring: { q?: string; sources?: string; quality?: string } }>('/api/search', async (req, reply) => {
    if (!limiter.allow(`search:${visitor(req)}`, 30, 60_000)) {
      return reply.code(429).send({ error: 'rate_limited', message: 'Slow down searches slightly.' });
    }
    const q = (req.query.q ?? '').trim().slice(0, 140);
    if (!q) return { tracks: [] };
    try {
      const sources = req.query.sources?.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8);
      const tracks = await providers.search(q, {
        sources: sources?.length ? sources : undefined,
        preferLossless: req.query.quality === 'lossless',
      });
      return { tracks };
    } catch (err) {
      return reply.code(502).send({ error: 'search_failed', message: err instanceof Error ? err.message : 'Search failed' });
    }
  });

  const asStreamableSource = (s: string): Exclude<TrackSource, 'upload'> | null =>
    s === 'youtube' || s === 'addon' || s === 'audius' || s === 'itunes' || s === 'archive' ? s : null;

  app.get<{ Params: { source: string; id: string }; Querystring: { title?: string; artist?: string } }>('/api/related/:source/:id', async (req, reply) => {
    if (!limiter.allow(`related:${visitor(req)}`, 30, 60_000)) {
      return reply.code(429).send({ error: 'rate_limited' });
    }
    const source = asStreamableSource(req.params.source);
    if (!source || !isStreamableTrackSource(source)) return { tracks: [] };
    const hint = { title: req.query.title?.slice(0, 120), artist: req.query.artist?.slice(0, 120) };
    const tracks = await providers.getRelated(source, req.params.id, hint);
    return { tracks };
  });

  // ── Proxied Streaming (zero CORS, HTTP Range pass-through, 403 retry) ───
  app.get<{ Params: { source: string; id: string }; Querystring: { title?: string; artist?: string; quality?: string } }>('/api/stream/:source/:id', async (req, reply) => {
    const source = asStreamableSource(req.params.source);
    const { id } = req.params;
    if (!source) {
      return reply.code(400).send({ error: 'invalid_source', message: 'Unsupported stream source.' });
    }
    if (!limiter.allow(`stream:${visitor(req)}`, 90, 60_000)) {
      return reply.code(429).send({ error: 'rate_limited' });
    }

    const hint = { title: req.query.title?.slice(0, 120), artist: req.query.artist?.slice(0, 120) };
    // Stop pulling a song from its source once the listener has gone.
    const upstreamAbort = new AbortController();
    reply.raw.once('close', () => upstreamAbort.abort());
    try {
      const attempt = async () => {
        const resolved = await providers.resolveStream(source, id, undefined, hint, {
          lossless: req.query.quality === 'lossless',
        });
        const safeTarget = await validatePublicHttpUrl(resolved.url);
        if (!safeTarget) {
          throw new Error('Upstream stream target rejected by security policy');
        }
        const upstreamHeaders: Record<string, string> = {
          ...(resolved.headers ?? {}),
        };
        if (req.headers.range) upstreamHeaders.Range = String(req.headers.range);
        // The time limit covers connecting only. A browser stops reading once its buffer is
        // full, so a limit on the whole response would cut songs off part way.
        const connectTimer = setTimeout(() => upstreamAbort.abort(new Error('Stream source took too long to answer')), 15_000);
        try {
          const upstream = await fetchPublic(safeTarget, { headers: upstreamHeaders, signal: upstreamAbort.signal });
          return { resolved, upstream };
        } finally {
          clearTimeout(connectTimer);
        }
      };

      let { resolved, upstream } = await attempt();
      if (upstream.status === 403 || upstream.status === 410) {
        providers.invalidateStream(source, id);
        ({ resolved, upstream } = await attempt());
      }
      if (!upstream.ok && upstream.status !== 206) {
        return reply.code(upstream.status).send({ error: 'upstream_refused', message: `Stream source returned ${upstream.status}` });
      }

      reply.code(upstream.status);
      const rawCt = (upstream.headers.get('content-type') ?? resolved.mimeType).split(';')[0]?.trim().toLowerCase() ?? resolved.mimeType;
      const normalizedCt =
        rawCt === 'video/mp4' || rawCt === 'audio/x-m4p' || rawCt === 'audio/m4a' || rawCt === 'audio/x-m4a'
          ? 'audio/mp4'
          : rawCt;
      reply.header('Content-Type', normalizedCt);
      reply.header('Accept-Ranges', upstream.headers.get('accept-ranges') ?? 'bytes');
      reply.header('X-Content-Type-Options', 'nosniff');
      const len = upstream.headers.get('content-length');
      if (len) reply.header('Content-Length', len);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) reply.header('Content-Range', contentRange);
      reply.header('Cache-Control', 'no-store');

      if (!upstream.body) return reply.send();
      const body = Readable.fromWeb(upstream.body as never);
      // Aborting above ends this stream with an error that nobody needs to hear about.
      body.on('error', () => reply.raw.destroy());
      return reply.send(body);
    } catch (err) {
      return reply.code(502).send({ error: 'stream_failed', message: err instanceof Error ? err.message : 'Unable to resolve stream' });
    }
  });

  // ── SSRF-Hardened CORS-Safe Artwork Proxy ───────────────────────────────
  app.get<{ Querystring: { url?: string } }>('/api/artwork', async (req, reply) => {
    if (!limiter.allow(`art:${visitor(req)}`, 120, 60_000)) {
      return reply.code(429).send({ error: 'rate_limited' });
    }
    const safeUrl = await validatePublicHttpUrl(req.query.url ?? '');
    if (!safeUrl) return reply.code(403).send({ error: 'forbidden_host' });

    try {
      const res = await fetch(safeUrl.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      if (res.status >= 300 && res.status < 400) {
        return reply.code(403).send({ error: 'redirect_blocked' });
      }
      if (!res.ok || !res.body) return reply.code(res.status || 502).send();
      const ct = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      // Not SVG: that is a document, and opened by itself it can run scripts as if it were ours.
      if (!/^image\/(?:jpeg|png|webp|gif|avif|bmp|x-icon|vnd\.microsoft\.icon)$/.test(ct)) return reply.code(415).send();
      const declaredLen = Number(res.headers.get('content-length') ?? 0);
      if (declaredLen > MAX_ARTWORK_PROXY_BYTES) return reply.code(413).send();

      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of Readable.fromWeb(res.body as never)) {
        const b = Buffer.from(chunk as Uint8Array);
        total += b.length;
        if (total > MAX_ARTWORK_PROXY_BYTES) return reply.code(413).send();
        chunks.push(b);
      }
      reply.header('Content-Type', ct);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Cache-Control', 'public, max-age=86400');
      return reply.send(Buffer.concat(chunks));
    } catch {
      return reply.code(502).send();
    }
  });

  // ── Lyrics Proxy (server-side race, 12h SQLite cache) ───────────────────
  app.get<{ Querystring: { title?: string; artist?: string; durationSec?: string; source?: string; script?: string; pick?: string; trackId?: string } }>(
    '/api/lyrics',
    async (req, reply) => {
      if (!limiter.allow(`lyrics:${visitor(req)}`, 40, 60_000)) {
        return reply.code(429).send({ error: 'rate_limited' });
      }
      const title = (req.query.title ?? '').trim().slice(0, 180);
      if (!title) return reply.code(400).send({ error: 'missing_title' });
      const payload = await lyrics.lookup({
        title,
        artist: (req.query.artist ?? '').trim().slice(0, 160),
        durationSec: req.query.durationSec ? Number(req.query.durationSec) : null,
        preferredSource: req.query.source ?? null,
        script: req.query.script ?? null,
        pick: Math.min(5, Math.max(0, Math.trunc(Number(req.query.pick) || 0))),
      });
      const trackId = (req.query.trackId ?? '').slice(0, 200);
      return { ...payload, anchors: trackId ? store.getLyricAnchors(trackId, payload.sourceId) : [] };
    },
  );

  // ── Local Audio Uploads (streamed to disk, strict magic-byte check) ─────
  let uploading = 0;
  const readStart = async (path: string, bytes: number): Promise<Buffer> => {
    const f = await open(path, 'r');
    try {
      const { buffer, bytesRead } = await f.read(Buffer.alloc(bytes), 0, bytes, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await f.close();
    }
  };
  app.post<{ Params: { code: string } }>('/api/rooms/:code/uploads', async (req, reply) => {
    const authHeader = String(req.headers.authorization ?? '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const auth = rooms.authenticateToken(req.params.code, token);
    if (!auth) return reply.code(401).send({ error: 'unauthorized', message: 'Valid room session token required.' });

    if (!limiter.allow(`upload:${visitor(req)}`, 30, 10 * 60_000)) {
      return reply.code(429).send({ error: 'rate_limited', message: 'That is a lot of files at once. Try again in a few minutes.' });
    }
    if (store.listUploads(auth.room.code).length >= MAX_UPLOADS_PER_ROOM) {
      return reply.code(429).send({ error: 'room_quota', message: `Room upload limit (${MAX_UPLOADS_PER_ROOM}) reached.` });
    }

    const roomFor = (bytes: number): string | null => {
      if (store.uploadedBytes(auth.room.code) + bytes > MAX_ROOM_MB * MB) return `This room has used its ${MAX_ROOM_MB} MB for files. Delete one to make space.`;
      if (store.uploadedBytes() + bytes > MAX_STORED_MB * MB) return 'There is no space for more files right now.';
      return null;
    };
    // The browser says how big it is before sending it, so most refusals cost nothing.
    const noRoom = roomFor(Number(req.headers['content-length']) || 0);
    if (noRoom) return reply.code(413).send({ error: 'no_space', message: noRoom });
    if (uploading >= MAX_UPLOADS_AT_ONCE) {
      return reply.code(503).send({ error: 'busy', message: 'Other files are going up right now. Try again in a moment.' });
    }
    uploading++;
    reply.raw.once('close', () => void uploading--);

    const file = await req.file();
    if (!file) return reply.code(400).send({ error: 'no_file', message: 'Attach an audio file to upload.' });

    const tmpDir = join(tmpdir(), 'afterhours-uploads');
    await mkdir(tmpDir, { recursive: true });
    const tempPath = join(tmpDir, `${randomUUID()}.tmp`);

    try {
      await pipeline(file.file, createWriteStream(tempPath));
      if (file.file.truncated) {
        return reply.code(413).send({ error: 'file_too_large', message: 'Max file size is 100 MB.' });
      }
      const sizeBytes = statSync(tempPath).size;
      if (sizeBytes === 0) return reply.code(400).send({ error: 'empty_file', message: 'File is empty.' });

      const full = roomFor(sizeBytes);
      if (full) return reply.code(413).send({ error: 'no_space', message: full });

      const detected = sniffAudioMagic(await readStart(tempPath, 64));
      if (!detected) {
        return reply.code(415).send({ error: 'unsupported_type', message: 'Only valid MP3, WAV, FLAC, M4A, OGG, or WebM audio files are accepted.' });
      }

      let title = file.filename.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Untitled Upload';
      let artist = auth.session.member.displayName;
      let album: string | null = null;
      let durationSec: number | null = null;
      let artworkKey: string | null = null;
      let formatLabel = detected.formatLabel;

      const uploadId = randomUUID();
      const storageKey = `uploads/${auth.room.code}/${uploadId}${detected.ext}`;

      try {
        const meta = await parseFile(tempPath);
        if (meta.common.title?.trim()) title = meta.common.title.trim();
        if (meta.common.artist?.trim()) artist = meta.common.artist.trim();
        if (meta.common.album?.trim()) album = meta.common.album.trim();
        if (meta.format.duration && Number.isFinite(meta.format.duration)) {
          durationSec = Math.round(meta.format.duration * 10) / 10;
        }
        formatLabel = audioLabel(meta.format, detected.formatLabel);
        const pic = meta.common.picture?.[0];
        if (pic?.data?.length && pic.data.length <= MAX_COVER_BYTES) {
          const picBuf = Buffer.from(pic.data);
          const imgMagic = sniffImageMagic(picBuf);
          if (imgMagic) {
            artworkKey = `uploads/${auth.room.code}/${uploadId}-cover${imgMagic.ext}`;
            await storage.putBuffer(artworkKey, picBuf, imgMagic.mimeType);
          }
        }
      } catch {
        // Keep filename fallback if metadata parsing fails
      }

      await storage.putFile(storageKey, tempPath, detected.mimeType);

      const stored = {
        id: uploadId,
        roomCode: auth.room.code,
        title: title.slice(0, 180),
        artist: artist.slice(0, 160),
        album: album ? album.slice(0, 160) : null,
        durationSec,
        mimeType: detected.mimeType,
        formatLabel,
        sizeBytes,
        storageKey,
        artworkKey,
        uploadedBy: auth.session.member.displayName,
        createdAtMs: Date.now(),
      };
      store.saveUpload(stored);
      rooms.broadcastUploads(auth.room.code);
      return reply.code(201).send({ track: uploadToUnifiedTrack(stored) });
    } finally {
      try {
        rmSync(tempPath, { force: true });
      } catch {
        // Ignore cleanup failure
      }
    }
  });

  app.delete<{ Params: { code: string; id: string } }>('/api/rooms/:code/uploads/:id', async (req, reply) => {
    const authHeader = String(req.headers.authorization ?? '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const xRoomToken = String(req.headers['x-room-token'] ?? '').trim();
    const userAuth = getAuthUser(req.headers.authorization);
    const roomToken = xRoomToken || (!userAuth?.user ? bearer : '') || null;

    try {
      await rooms.deleteUpload(req.params.code, req.params.id, {
        userId: userAuth?.user?.id ?? null,
        roomToken,
      });
      return { ok: true };
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode ?? 400;
      return reply.code(code).send({
        error: 'delete_upload_failed',
        message: err instanceof Error ? err.message : 'Could not delete uploaded song.',
      });
    }
  });

  app.get<{ Params: { id: string } }>('/api/uploads/:id/stream', async (req, reply) => {
    const upload = store.getUpload(req.params.id);
    if (!upload) return reply.code(404).send({ error: 'not_found' });
    const stat = await storage.stat(upload.storageKey);
    if (!stat) return reply.code(404).send({ error: 'file_missing' });

    const range = parseHttpRange(req.headers.range, stat.size);
    if (range === 'invalid') {
      return reply.code(416).header('Content-Range', `bytes */${stat.size}`).send();
    }

    reply.header('Accept-Ranges', 'bytes');
    reply.header('Content-Type', upload.mimeType);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'private, max-age=3600');

    if (range) {
      const len = range.end - range.start + 1;
      reply.code(206);
      reply.header('Content-Range', `bytes ${range.start}-${range.end}/${stat.size}`);
      reply.header('Content-Length', String(len));
      return reply.send(await storage.createReadStream(upload.storageKey, range));
    }

    reply.code(200);
    reply.header('Content-Length', String(stat.size));
    return reply.send(await storage.createReadStream(upload.storageKey));
  });

  app.get<{ Params: { id: string } }>('/api/uploads/:id/artwork', async (req, reply) => {
    const upload = store.getUpload(req.params.id);
    if (!upload?.artworkKey) return reply.code(404).send();
    const stat = await storage.stat(upload.artworkKey);
    if (!stat) return reply.code(404).send();
    const mime = upload.artworkKey.endsWith('.png')
      ? 'image/png'
      : upload.artworkKey.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
    reply.header('Content-Type', mime);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'private, max-age=86400');
    return reply.send(await storage.createReadStream(upload.artworkKey));
  });

  // ── Serve built frontend if present ─────────────────────────────────────
  const webDist = [resolve(process.cwd(), 'web/dist'), resolve(process.cwd(), '../web/dist')].find((p) =>
    existsSync(p),
  );
  if (webDist) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/' });
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/ws/')) {
        return reply.code(404).send({ error: 'not_found' });
      }
      return reply.sendFile('index.html');
    });
  }

  // ── Multiplexed WebSocket Server (64 KB maxPayload guard) ───────────────
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  // A phone that loses its signal never says goodbye. Ask now and then, and let go of the ones
  // that do not answer, or they would sit in the room for ever.
  const answered = new WeakSet<WebSocket>();
  const roll = setInterval(() => {
    for (const ws of wss.clients) {
      if (!answered.has(ws)) {
        ws.terminate();
        continue;
      }
      answered.delete(ws);
      ws.ping();
    }
  }, ROLL_CALL_MS);
  roll.unref();

  app.server.on('upgrade', (request, socket, head) => {
    const origin = request.headers.origin;
    if (!isOriginAllowed(origin, request.headers.host)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    const match = /^\/ws\/rooms\/([^/]+)$/.exec(url.pathname);
    if (!match) {
      socket.destroy();
      return;
    }
    let code = '';
    try {
      code = decodeURIComponent(match[1]!);
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!limiter.allow(`ws:${visitorAddress(request.socket.remoteAddress, request.headers)}`, 90, 60_000)) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }
    const token = url.searchParams.get('token') ?? '';
    const auth = rooms.authenticateToken(code, token);
    if (!auth) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      answered.add(ws);
      ws.on('pong', () => answered.add(ws));
      rooms.attachSocket(auth.room, auth.session, ws);
    });
  });

  const close = async () => {
    rooms.dispose();
    clearInterval(roll);
    wss.close();
    await app.close();
  };

  if (!process.env.VERCEL) {
    process.on('SIGINT', () => void close().then(() => process.exit(0)));
    process.on('SIGTERM', () => void close().then(() => process.exit(0)));
    await app.listen({ port: PORT, host: '0.0.0.0' });
    console.log(`Afterhours server listening on http://localhost:${PORT}`);
  } else {
    await app.ready();
  }
}

if (!process.env.VERCEL) {
  initApp().catch((err) => {
    console.error('Failed to start Afterhours server:', err);
    process.exit(1);
  });
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    await initApp();
    app.server.emit('request', req, res);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error: 'server_init_failed',
        message: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}
