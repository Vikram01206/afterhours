import { Innertube, Platform, UniversalCache, Utils, YT } from 'youtubei.js';
import type { UnifiedTrack } from '@afterhours/shared';
import type { ResolvedStream, StreamProvider } from './types.js';

/**
 * youtubei.js v18 requires Platform.shim.eval to execute YouTube's decipher
 * player expressions (`n` and `sig` parameters).
 */
Platform.shim.eval = async (data, env) => {
  const props: string[] = [];
  if (env.n) props.push(`n: exportedVars.nFunction(${JSON.stringify(env.n)})`);
  if (env.sig) props.push(`sig: exportedVars.sigFunction(${JSON.stringify(env.sig)})`);
  const code = `${data.output}\nreturn { ${props.join(', ')} };`;
  return new Function(code)() as Record<string, unknown>;
};

/**
 * Server-side YouTube Music InnerTube proxy modeled on BitChord's resolver.ts,
 * hardened for HTMLAudioElement compatibility:
 * - Client walk: VISIONOS -> MWEB -> YTMUSIC -> IOS -> ANDROID_VR -> WEB
 * - NEVER send `adPlaybackContext: { pyv: true }`
 * - Strictly probes BOTH open `Range: bytes=0-` AND 65% midpoint before accepting
 *   a URL (so Chrome never gets a 403 on its first audio GET or cuts off mid-track).
 */
const CLIENT_ORDER = ['VISIONOS', 'MWEB', 'YTMUSIC', 'IOS', 'ANDROID_VR', 'WEB'] as const;
type PlayerClientName = (typeof CLIENT_ORDER)[number];

const EXCLUDE_MS = 10 * 60_000;
const VERDICT_TTL_MS = 10 * 60_000;
const STREAM_CACHE_MS = 12 * 60_000;
const RADIO_CACHE_MS = 12 * 60 * 60_000;
const RADIO_CACHE_MAX = 400;
/** Whose charts and listening habits the suggestions come from, wherever the server itself is. */
const MUSIC_REGION = process.env.MUSIC_REGION || 'IN';

/** Songs that go with one song, from two lists that are made in different ways. */
export interface SongNeighbours {
  /** What its radio station plays. */
  radio: UnifiedTrack[];
  /** "You might also like". */
  alike: UnifiedTrack[];
}

/** "Composer: Ilaiyaraaja, Lyricist: Vaali" is how some labels file their songs. */
function tidyCredits(names: string | undefined): string {
  return (names ?? '').replace(/\b(?:composer|lyricist|singer|music)\s*:\s*/gi, '').trim();
}

interface CachedStream {
  stream: ResolvedStream;
  expiresAtMs: number;
}

export class InnerTubeProvider implements StreamProvider {
  readonly id = 'youtube' as const;
  private ytPromise: Promise<Innertube> | null = null;
  private readonly excluded = new Map<string, Map<PlayerClientName, number>>();
  private readonly verdicts = new Map<string, { reason: string; expiresAtMs: number }>();
  private readonly streamCache = new Map<string, CachedStream>();
  private musicPromise: Promise<Innertube> | null = null;
  private readonly neighbours = new Map<string, { value: Promise<SongNeighbours>; untilMs: number }>();

  invalidateCache(videoId: string): void {
    this.streamCache.delete(videoId);
  }

  private async getClient(): Promise<Innertube> {
    if (!this.ytPromise) {
      this.ytPromise = Innertube.create({
        cache: new UniversalCache(false),
        generate_session_locally: true,
        retrieve_player: true,
      }).catch((err) => {
        this.ytPromise = null;
        throw err;
      });
    }
    return this.ytPromise;
  }

  /** A second client just for suggestions, so its region never touches playback. */
  private getMusicClient(): Promise<Innertube> {
    this.musicPromise ??= Innertube.create({
      cache: new UniversalCache(false),
      generate_session_locally: true,
      retrieve_player: false,
      location: MUSIC_REGION,
    }).catch((err) => {
      this.musicPromise = null;
      throw err;
    });
    return this.musicPromise;
  }

  private pickArtwork(thumbnails: { url?: string; width?: number }[] | undefined): string | null {
    if (!thumbnails?.length) return null;
    const sorted = [...thumbnails].filter((t) => t.url).sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
    const best = sorted[0]?.url ?? null;
    if (!best) return null;
    return best.startsWith('//') ? `https:${best}` : best;
  }

  async search(query: string, signal?: AbortSignal): Promise<UnifiedTrack[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const yt = await this.getClient();
    if (signal?.aborted) return [];

    try {
      const musicSearch = await yt.music.search(trimmed, { type: 'song' });
      const items: UnifiedTrack[] = [];
      for (const shelf of musicSearch.contents ?? []) {
        const rows = (shelf as { contents?: unknown[] }).contents ?? [];
        for (const row of rows) {
          const item = row as {
            id?: string;
            title?: string | { text?: string };
            artists?: { name?: string }[];
            album?: { name?: string };
            duration?: { seconds?: number; text?: string };
            thumbnail?: { contents?: { url?: string; width?: number }[] };
            thumbnails?: { url?: string; width?: number }[];
          };
          const videoId = item.id;
          if (!videoId) continue;
          const title = typeof item.title === 'string' ? item.title : item.title?.text ?? 'Untitled';
          const artist = tidyCredits(item.artists?.map((a) => a.name).filter(Boolean).join(', ')) || 'Unknown Artist';
          const thumbs = item.thumbnail?.contents ?? item.thumbnails;
          items.push({
            id: `yt:${videoId}`,
            source: 'youtube',
            sourceTrackId: videoId,
            title,
            artist,
            album: item.album?.name ?? null,
            durationSec: item.duration?.seconds ?? null,
            artworkUrl: this.pickArtwork(thumbs),
            formatLabel: 'Audio · Stream',
          });
          if (items.length >= 16) return items;
        }
      }
      if (items.length > 0) return items;
    } catch {
      // Fallback below
    }

    return this.searchVideos(trimmed);
  }

  /** Ordinary uploads rather than songs from the music catalogue. */
  async searchVideos(query: string): Promise<UnifiedTrack[]> {
    const yt = await this.getClient();
    const general = await yt.search(query, { type: 'video' });
    return (general.videos ?? [])
      .slice(0, 14)
      .map((v): UnifiedTrack | null => {
        const vid = (v as { id?: string; video_id?: string }).id ?? (v as { video_id?: string }).video_id;
        if (!vid) return null;
        const title = String((v as { title?: { toString(): string } }).title ?? 'Untitled');
        const author = String((v as { author?: { name?: string } }).author?.name ?? 'Unknown Artist');
        const dur = (v as { duration?: { seconds?: number } }).duration?.seconds ?? null;
        const thumbs = (v as { thumbnails?: { url?: string; width?: number }[] }).thumbnails;
        return {
          id: `yt:${vid}`,
          source: 'youtube',
          sourceTrackId: vid,
          title,
          artist: author.replace(/ - Topic$/, ''),
          album: null,
          durationSec: dur,
          artworkUrl: this.pickArtwork(thumbs),
          formatLabel: 'Audio · Stream',
        };
      })
      .filter((t): t is UnifiedTrack => t !== null);
  }

  private excludedClients(videoId: string): Set<PlayerClientName> {
    const map = this.excluded.get(videoId);
    if (!map) return new Set();
    const now = Date.now();
    const out = new Set<PlayerClientName>();
    for (const [client, until] of map) {
      if (until > now) out.add(client);
      else map.delete(client);
    }
    return out;
  }

  private excludeClient(videoId: string, client: PlayerClientName): void {
    let map = this.excluded.get(videoId);
    if (!map) {
      if (this.excluded.size > 128) this.excluded.clear();
      map = new Map();
      this.excluded.set(videoId, map);
    }
    map.set(client, Date.now() + EXCLUDE_MS);
  }

  /**
   * Probes whether a URL actually allows HTMLAudioElement open streaming (`bytes=0-`)
   * AND seeking past the ~1.3 MB PO-token wall.
   */
  private async probePlayable(url: string, contentLength?: number): Promise<boolean> {
    try {
      const openRes = await fetch(url, {
        headers: { Range: 'bytes=0-' },
        signal: AbortSignal.timeout(4000),
      });
      if (openRes.body) await openRes.body.cancel();
      if (openRes.status !== 200 && openRes.status !== 206) return false;

      const cr = openRes.headers.get('content-range');
      const crTotal = cr ? Number(cr.split('/')[1]) : 0;
      const totalLen = contentLength || crTotal || Number(openRes.headers.get('content-length') ?? 0);
      if (totalLen > 1_400_000) {
        const mid = Math.floor(totalLen * 0.65);
        const midRes = await fetch(url, {
          headers: { Range: `bytes=${mid}-${Math.min(totalLen - 1, mid + 511)}` },
          signal: AbortSignal.timeout(4000),
        });
        if (midRes.body) await midRes.body.cancel();
        if (midRes.status !== 200 && midRes.status !== 206) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  async resolveStream(videoId: string, signal?: AbortSignal): Promise<ResolvedStream> {
    const verdict = this.verdicts.get(videoId);
    if (verdict && verdict.expiresAtMs > Date.now()) {
      throw new Error(verdict.reason);
    }

    const cached = this.streamCache.get(videoId);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.stream;
    }

    const yt = await this.getClient();
    const skipped = this.excludedClients(videoId);
    const candidates = CLIENT_ORDER.filter((c) => !skipped.has(c));
    const list = candidates.length ? candidates : CLIENT_ORDER;
    let lastError = 'No InnerTube client returned a playable audio stream';
    let permanentReason: string | null = null;

    for (const client of list) {
      if (signal?.aborted) throw new Error('Aborted');
      try {
        // NOTE: Intentionally omit `adPlaybackContext` (BitChord pyv cutoff fix).
        const response = await yt.actions.execute('/player', {
          videoId,
          contentCheckOk: true,
          racyCheckOk: true,
          client,
          playbackContext: {
            contentPlaybackContext: {
              signatureTimestamp: yt.session.player?.signature_timestamp,
            },
          },
        });
        const info = new YT.VideoInfo([response], yt.actions, Utils.generateRandomString(16));
        const status = info.playability_status?.status;
        if (status !== 'OK') {
          const reason = info.playability_status?.reason ?? status ?? 'Unplayable response';
          lastError = reason;
          if (/private|removed|no longer available|does not exist|region|country|age-restricted|confirm your age/i.test(reason)) {
            permanentReason = reason;
          }
          this.excludeClient(videoId, client);
          continue;
        }

        // Collect adaptive audio-only formats first, then progressive formats (e.g. itag 18 MP4/AAC)
        const adaptiveAudio = (info.streaming_data?.adaptive_formats ?? [])
          .filter((f) => f.has_audio && !f.has_video)
          .sort((a, b) => {
            if (a.itag === 251) return -1;
            if (b.itag === 251) return 1;
            if (a.itag === 140) return -1;
            if (b.itag === 140) return 1;
            return (b.bitrate ?? 0) - (a.bitrate ?? 0);
          });

        const progressiveFormats = (info.streaming_data?.formats ?? []).filter((f) => f.has_audio);
        const allCandidates = [...adaptiveAudio, ...progressiveFormats];

        for (const fmt of allCandidates) {
          let url = '';
          try {
            url = await fmt.decipher(yt.session.player);
          } catch {
            continue;
          }
          if (!url || !url.startsWith('http')) continue;

          const playable = await this.probePlayable(url, fmt.content_length);
          if (!playable) continue;

          const rawMime = (fmt.mime_type ?? 'audio/mp4').split(';')[0]?.trim() || 'audio/mp4';
          // HTMLAudioElement plays MP4 containers seamlessly as audio/mp4 even when stream is progressive itag 18
          const mimeType = rawMime === 'video/mp4' ? 'audio/mp4' : rawMime;
          const isOpus = (fmt.mime_type ?? '').toLowerCase().includes('opus');
          const kbps = fmt.bitrate ? Math.round(fmt.bitrate / 1000) : null;
          const formatLabel = isOpus
            ? `Opus ${kbps ?? 160}k · Stream`
            : rawMime === 'video/mp4'
              ? 'AAC · Stream'
              : `AAC ${kbps ?? 128}k · Stream`;

          const resolved: ResolvedStream = {
            url,
            mimeType,
            formatLabel,
            durationSec: info.basic_info.duration ?? null,
          };
          if (this.streamCache.size > 128) this.streamCache.clear();
          this.streamCache.set(videoId, { stream: resolved, expiresAtMs: Date.now() + STREAM_CACHE_MS });
          return resolved;
        }
        this.excludeClient(videoId, client);
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        this.excludeClient(videoId, client);
      }
    }

    if (permanentReason) {
      if (this.verdicts.size > 128) this.verdicts.clear();
      this.verdicts.set(videoId, { reason: permanentReason, expiresAtMs: Date.now() + VERDICT_TTL_MS });
    }
    throw new Error(lastError);
  }

  /** Kept for half a day: a room asks again every time a song comes back round. */
  songNeighbours(videoId: string): Promise<SongNeighbours> {
    const kept = this.neighbours.get(videoId);
    if (kept && kept.untilMs > Date.now()) return kept.value;
    if (this.neighbours.size >= RADIO_CACHE_MAX) {
      const oldest = this.neighbours.keys().next().value;
      if (oldest !== undefined) this.neighbours.delete(oldest);
    }
    const value = Promise.all([this.getRelated(videoId, 40), this.getAlike(videoId)]).then(([radio, alike]) => {
      if (radio.length + alike.length === 0) this.neighbours.delete(videoId);
      return { radio, alike };
    });
    this.neighbours.set(videoId, { value, untilMs: Date.now() + RADIO_CACHE_MS });
    return value;
  }

  private async getAlike(videoId: string): Promise<UnifiedTrack[]> {
    try {
      const yt = await this.getMusicClient();
      const page = (await yt.music.getRelated(videoId)) as unknown as { contents?: { contents?: unknown[] }[] };
      // The first shelf with songs is "You might also like". Later ones are playlists and albums.
      for (const shelf of (page.contents ?? []).slice(0, 2)) {
        const songs = (shelf.contents ?? []) as {
          id?: string;
          item_type?: string;
          title?: string | { toString(): string };
          artists?: { name?: string }[];
          duration?: { seconds?: number };
          thumbnail?: { contents?: { url?: string; width?: number }[] };
        }[];
        const out = songs
          .filter((s) => s.id && s.id !== videoId && s.artists?.length)
          .map((s) => ({
            id: `yt:${s.id}`,
            source: 'youtube' as const,
            sourceTrackId: s.id!,
            title: s.title?.toString() ?? 'Untitled',
            artist: tidyCredits(s.artists!.map((a) => a.name).filter(Boolean).join(', ')) || 'Unknown Artist',
            durationSec: s.duration?.seconds ?? null,
            artworkUrl: this.pickArtwork(s.thumbnail?.contents),
            formatLabel: 'Audio · Stream',
            fromAutoplay: true,
          }));
        if (out.length > 0) return out;
      }
      return [];
    } catch {
      return [];
    }
  }

  async getRelated(videoId: string, limit = 10): Promise<UnifiedTrack[]> {
    try {
      const yt = await this.getMusicClient();
      const upNext = await yt.music.getUpNext(videoId, true);
      const items = (upNext.contents ?? []) as unknown as {
        video_id?: string;
        title?: { toString(): string };
        artists?: { name?: string }[];
        duration?: { seconds?: number };
        thumbnail?: { url?: string; width?: number }[];
      }[];
      return items
        .filter((it) => it.video_id && it.video_id !== videoId)
        .slice(0, limit)
        .map((it) => ({
          id: `yt:${it.video_id}`,
          source: 'youtube' as const,
          sourceTrackId: it.video_id!,
          title: it.title?.toString() ?? 'Untitled',
          artist: tidyCredits(it.artists?.map((a) => a.name).filter(Boolean).join(', ')) || 'Unknown Artist',
          durationSec: it.duration?.seconds ?? null,
          artworkUrl: this.pickArtwork(it.thumbnail),
          formatLabel: 'Audio · Stream',
          fromAutoplay: true,
        }));
    } catch {
      return [];
    }
  }
}
