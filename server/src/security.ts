import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { z } from 'zod';

/** Checks whether an IPv4/IPv6 literal points to a private, loopback, link-local, or reserved address. */
export function isPrivateOrReservedIp(raw: string): boolean {
  const ip = raw.toLowerCase().replace(/^\[|\]$/g, '');

  // Handle IPv4-mapped IPv6 (::ffff:127.0.0.1 or hex form ::ffff:7f00:0001)
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice(7);
    if (tail.includes('.')) return isPrivateOrReservedIp(tail);
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (hexMatch) {
      const a = parseInt(hexMatch[1]!, 16);
      const b = parseInt(hexMatch[2]!, 16);
      return isPrivateOrReservedIp(`${(a >> 8) & 0xff}.${a & 0xff}.${(b >> 8) & 0xff}.${b & 0xff}`);
    }
  }

  const version = isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === undefined || b === undefined) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 192 && b === 0) return true; // Protocol assignments and documentation
    if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA fc00::/7
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return true; // fe80::/10
    if (ip.startsWith('ff')) return true; // Multicast
    if (ip.startsWith('64:ff9b') || ip.startsWith('2002:')) return true; // An IPv4 address in disguise
    return false;
  }

  // Reject unrecognized / ambiguous encodings
  return true;
}

/** Validates an external HTTP(S) URL against SSRF, resolving DNS and checking every returned IP. */
export async function validatePublicHttpUrl(rawUrl: string): Promise<URL | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    return null;
  }

  // IP literal check (also blocks decimal/octal/hex tricks when Node normalizes them)
  if (isIP(hostname) !== 0) {
    return isPrivateOrReservedIp(hostname) ? null : parsed;
  }

  try {
    const records = await lookup(hostname, { all: true });
    if (!records.length) return null;
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Fetch something from the internet, checking every address it is passed on to. A public
 * site could otherwise answer "go and look at 169.254.169.254" and be obeyed.
 */
export async function fetchPublic(url: URL, init: RequestInit, hops = 5): Promise<Response> {
  const res = await fetch(url, { ...init, redirect: 'manual' });
  const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
  if (!next) return res;
  await res.body?.cancel();
  const safe = hops > 0 ? await validatePublicHttpUrl(new URL(next, url).toString()) : null;
  if (!safe) throw new Error('The source sent us somewhere we do not go.');
  return fetchPublic(safe, init, hops - 1);
}

/** Strictly sniffs audio container magic bytes — rejects non-audio files even with audio extensions. */
export function sniffAudioMagic(buf: Buffer): { mimeType: string; formatLabel: string; ext: string } | null {
  if (buf.length < 12) return null;
  const ascii4 = buf.subarray(0, 4).toString('ascii');
  const ascii8 = buf.subarray(4, 8).toString('ascii');

  if (ascii4 === 'fLaC') return { mimeType: 'audio/flac', formatLabel: 'FLAC · Upload', ext: '.flac' };
  if (ascii4 === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WAVE') {
    return { mimeType: 'audio/wav', formatLabel: 'WAV · Upload', ext: '.wav' };
  }
  if (ascii4 === 'OggS') return { mimeType: 'audio/ogg', formatLabel: 'OGG · Upload', ext: '.ogg' };
  if (ascii8 === 'ftyp') return { mimeType: 'audio/mp4', formatLabel: 'M4A · Upload', ext: '.m4a' };
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { mimeType: 'audio/webm', formatLabel: 'WebM · Upload', ext: '.webm' };
  }
  // ID3v2 header for MP3
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33 && buf[3]! < 0xff) {
    return { mimeType: 'audio/mpeg', formatLabel: 'MP3 · Upload', ext: '.mp3' };
  }
  // Raw MPEG frame sync: 11 set bits + valid version (!=01) + valid layer (!=00) + valid bitrate (!=1111)
  if (buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0) {
    const version = (buf[1]! >> 3) & 0x03;
    const layer = (buf[1]! >> 1) & 0x03;
    const bitrateIdx = (buf[2]! >> 4) & 0x0f;
    const sampleRateIdx = (buf[2]! >> 2) & 0x03;
    if (version !== 1 && layer !== 0 && bitrateIdx !== 0x0f && sampleRateIdx !== 3) {
      return { mimeType: 'audio/mpeg', formatLabel: 'MP3 · Upload', ext: '.mp3' };
    }
  }
  return null;
}

/** Validates embedded cover art magic bytes (JPEG/PNG/WebP). */
export function sniffImageMagic(buf: Buffer): { mimeType: string; ext: string } | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mimeType: 'image/jpeg', ext: '.jpg' };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { mimeType: 'image/png', ext: '.png' };
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mimeType: 'image/webp', ext: '.webp' };
  }
  return null;
}

/** Simple in-memory fixed-window per-key rate limiter. */
const PRIVATE_PEER = /^(?:::1|::ffff:)?(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)|^::1$|^f[cd]/i;

/**
 * Who is really calling. Proxies add the address they saw to the end of
 * X-Forwarded-For, and anything before that came from the caller and can be made up.
 */
export function visitorAddress(
  peer: string | undefined,
  headers: Record<string, string | string[] | undefined>,
  onRailway = Boolean(process.env.RAILWAY_ENVIRONMENT),
): string {
  const one = (name: string) => {
    const v = headers[name];
    return (Array.isArray(v) ? v[v.length - 1] : v)?.trim() || null;
  };
  const direct = peer ?? 'unknown';
  // Connected straight to us: there is no proxy, so its headers mean nothing.
  if (!PRIVATE_PEER.test(direct)) return direct;
  if (onRailway) return one('x-real-ip') ?? direct;
  return one('cf-connecting-ip') ?? one('x-forwarded-for')?.split(',').pop()?.trim() ?? direct;
}

export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAtMs: number }>();

  allow(key: string, maxRequests: number, windowMs: number): boolean {
    const now = Date.now();
    if (this.hits.size > 4096) {
      for (const [k, v] of this.hits) {
        if (v.resetAtMs <= now) this.hits.delete(k);
      }
    }
    const existing = this.hits.get(key);
    if (!existing || existing.resetAtMs <= now) {
      this.hits.set(key, { count: 1, resetAtMs: now + windowMs });
      return true;
    }
    if (existing.count >= maxRequests) return false;
    existing.count++;
    return true;
  }
}

const finiteNonNeg = z.number().finite().min(0).max(86_400_000);

const trackSchema = z.object({
  id: z.string().min(1).max(200),
  source: z.enum(['youtube', 'addon', 'upload', 'audius', 'itunes', 'archive']),
  sourceTrackId: z.string().max(200),
  title: z.string().min(1).max(200),
  artist: z.string().max(180).default('Unknown Artist'),
  album: z.string().max(180).nullable().optional(),
  durationSec: z.number().finite().min(0).max(86_400).nullable().default(null),
  artworkUrl: z.string().max(1000).nullable().default(null),
  formatLabel: z.string().max(60).default('Stream'),
  uploadedBy: z.string().max(60).nullable().optional(),
  fromAutoplay: z.boolean().optional(),
  losslessLabel: z.string().max(40).nullable().optional(),
  reason: z.string().max(140).nullable().optional(),
});

const controlActionSchema = z.discriminatedUnion('action', [
  z.object({ type: z.literal('control'), action: z.literal('play'), positionMs: finiteNonNeg.optional() }),
  z.object({ type: z.literal('control'), action: z.literal('pause'), positionMs: finiteNonNeg.optional() }),
  z.object({ type: z.literal('control'), action: z.literal('seek'), positionMs: finiteNonNeg }),
  z.object({ type: z.literal('control'), action: z.literal('next'), trackId: z.string().max(200).optional() }),
  z.object({ type: z.literal('control'), action: z.literal('previous') }),
  z.object({
    type: z.literal('control'),
    action: z.literal('setTrack'),
    track: trackSchema,
    positionMs: finiteNonNeg.optional(),
    isPlaying: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('control'),
    action: z.literal('setQueue'),
    items: z.array(trackSchema).max(60),
    queueIndex: z.number().int().min(-1).max(60),
  }),
  z.object({
    type: z.literal('control'),
    action: z.literal('queueAdd'),
    tracks: z.array(trackSchema).min(1).max(20),
    playNext: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('control'),
    action: z.literal('queueMove'),
    fromIndex: z.number().int().min(0).max(80),
    toIndex: z.number().int().min(0).max(80),
  }),
  z.object({ type: z.literal('control'), action: z.literal('queueRemove'), index: z.number().int().min(0).max(80) }),
  z.object({ type: z.literal('control'), action: z.literal('queueClear') }),
  z.object({ type: z.literal('control'), action: z.literal('setHostOnlyControl'), enabled: z.boolean() }),
  z.object({ type: z.literal('control'), action: z.literal('setDoodleLock'), enabled: z.boolean() }),
  z.object({ type: z.literal('control'), action: z.literal('setAutoplay'), enabled: z.boolean() }),
  z.object({ type: z.literal('control'), action: z.literal('setCrossfade'), seconds: z.number().int().min(0).max(12) }),
  z.object({ type: z.literal('control'), action: z.literal('kick'), memberId: z.string().min(1).max(80) }),
]);

export const wsClientFrameSchema = z.union([
  z.object({ type: z.literal('ping'), clientMs: z.number().finite().min(0) }),
  z.object({ type: z.literal('syncQueue') }),
  z.object({ type: z.literal('report'), positionMs: finiteNonNeg, isPlaying: z.boolean(), preparedTrackId: z.string().min(1).max(200).nullish() }),
  controlActionSchema,
  z.object({ type: z.literal('vote.nominate'), track: trackSchema }),
  z.object({ type: z.literal('vote.toggle'), candidateId: z.string().min(1).max(80) }),
  z.object({ type: z.literal('vote.remove'), candidateId: z.string().min(1).max(80) }),
  z.object({ type: z.literal('vote.lockNow') }),
  z.object({ type: z.literal('vote.skip') }),
  z.object({ type: z.literal('chat.send'), text: z.string().min(1).max(600), replyToId: z.string().max(80).nullable().optional() }),
  z.object({ type: z.literal('chat.typing'), isTyping: z.boolean() }),
  z.object({ type: z.literal('chat.seen'), messageId: z.string().min(1).max(80) }),
  z.object({ type: z.literal('track.broken'), trackId: z.string().min(1).max(200) }),
  z.object({
    type: z.literal('lyric.line'),
    trackId: z.string().min(1).max(200),
    sourceId: z.string().min(1).max(40),
    anchors: z.array(z.object({ songMs: finiteNonNeg, lyricMs: finiteNonNeg })).max(60),
  }),
  z.object({ type: z.literal('chat.clear') }),
  z.object({ type: z.literal('reaction'), symbol: z.string().min(1).max(20) }),
  z.object({
    type: z.literal('doodle.stroke'),
    stroke: z.object({
      id: z.string().max(64).optional(),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      width: z.number().finite().min(0.0015).max(0.04),
      points: z.array(z.object({ x: z.number().finite(), y: z.number().finite() })).min(1).max(400),
      floating: z.boolean().optional(),
    }),
  }),
  z.object({ type: z.literal('doodle.drawing'), isDrawing: z.boolean() }),
  z.object({ type: z.literal('doodle.undo'), strokeId: z.string().max(80).optional() }),
  z.object({ type: z.literal('doodle.clear') }),
  z.object({
    type: z.literal('lyric.pin'),
    trackId: z.string().min(1).max(200),
    lineTimeMs: finiteNonNeg,
    text: z.string().min(1).max(140),
  }),
  z.object({ type: z.literal('picks.refresh') }),
  z.object({ type: z.literal('picks.dismiss'), trackId: z.string().min(1).max(200) }),
]);
