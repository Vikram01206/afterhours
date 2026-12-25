import type { UnifiedTrack } from '@afterhours/shared';
import type { ResolvedStream, StreamProvider } from './types.js';

const YT_DATA_API = 'https://www.googleapis.com/youtube/v3';
const SEARCH_CACHE_TTL_MS = 6 * 60 * 60_000;
const MAX_CACHE_ENTRIES = 300;

interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
}

export function parseIsoDurationSec(iso: string | undefined): number | null {
  if (!iso) return null;
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(iso.trim());
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const mins = Number(match[2] ?? 0);
  const secs = Number(match[3] ?? 0);
  const total = hours * 3600 + mins * 60 + secs;
  return Number.isFinite(total) && total > 0 ? total : null;
}

/**
 * Official Google YouTube Data API v3 search & related provider.
 * Uses aggressive in-memory TTL caching to conserve the free 10,000 units/day quota,
 * and returns `source: 'youtube'` tracks for synchronized playback in the official YouTube IFrame Player.
 */
export class YoutubeDataProvider implements StreamProvider {
  readonly id = 'youtube' as const;
  private readonly searchCache = new Map<string, CacheEntry<UnifiedTrack[]>>();

  private get apiKey(): string {
    return (process.env.YOUTUBE_API_KEY ?? '').trim();
  }

  get enabled(): boolean {
    return Boolean(this.apiKey);
  }

  private getCached(key: string): UnifiedTrack[] | null {
    const entry = this.searchCache.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs <= Date.now()) {
      this.searchCache.delete(key);
      return null;
    }
    return entry.value;
  }

  private setCached(key: string, value: UnifiedTrack[]): void {
    if (this.searchCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.searchCache.keys().next().value;
      if (oldestKey) this.searchCache.delete(oldestKey);
    }
    this.searchCache.set(key, { value, expiresAtMs: Date.now() + SEARCH_CACHE_TTL_MS });
  }

  async search(query: string, signal?: AbortSignal): Promise<UnifiedTrack[]> {
    const apiKey = this.apiKey;
    const cleanQuery = query.trim();
    if (!apiKey || !cleanQuery) return [];

    const cacheKey = `q:${cleanQuery.toLowerCase()}`;
    const hit = this.getCached(cacheKey);
    if (hit) return hit;

    const searchUrl = new URL(`${YT_DATA_API}/search`);
    searchUrl.searchParams.set('part', 'snippet');
    searchUrl.searchParams.set('type', 'video');
    searchUrl.searchParams.set('videoEmbeddable', 'true');
    searchUrl.searchParams.set('videoCategoryId', '10');
    searchUrl.searchParams.set('maxResults', '12');
    searchUrl.searchParams.set('q', cleanQuery);
    searchUrl.searchParams.set('key', apiKey);

    const searchRes = await fetch(searchUrl, { signal: signal ?? AbortSignal.timeout(7000) });
    if (!searchRes.ok) {
      return [];
    }
    const searchData = (await searchRes.json()) as {
      items?: {
        id?: { videoId?: string };
        snippet?: {
          title?: string;
          channelTitle?: string;
          thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
        };
      }[];
    };

    const rawItems = (searchData.items ?? []).filter((item) => item.id?.videoId);
    if (rawItems.length === 0) return [];

    const ids = rawItems.map((i) => i.id!.videoId!).join(',');
    const durationMap = new Map<string, number>();
    try {
      const videosUrl = new URL(`${YT_DATA_API}/videos`);
      videosUrl.searchParams.set('part', 'contentDetails');
      videosUrl.searchParams.set('id', ids);
      videosUrl.searchParams.set('key', apiKey);
      const vidRes = await fetch(videosUrl, { signal: signal ?? AbortSignal.timeout(5000) });
      if (vidRes.ok) {
        const vidData = (await vidRes.json()) as {
          items?: { id?: string; contentDetails?: { duration?: string } }[];
        };
        for (const v of vidData.items ?? []) {
          const sec = parseIsoDurationSec(v.contentDetails?.duration);
          if (v.id && sec) durationMap.set(v.id, sec);
        }
      }
    } catch {
      // Duration remains null if secondary lookup fails
    }

    const tracks: UnifiedTrack[] = rawItems.map((item) => {
      const vid = item.id!.videoId!;
      const s = item.snippet;
      const thumb = s?.thumbnails?.high?.url || s?.thumbnails?.medium?.url || s?.thumbnails?.default?.url || null;
      return {
        id: `yt:${vid}`,
        source: 'youtube',
        sourceTrackId: vid,
        title: (s?.title ?? 'Untitled').trim(),
        artist: (s?.channelTitle ?? 'YouTube').replace(/ - Topic$/i, '').trim(),
        album: null,
        durationSec: durationMap.get(vid) ?? null,
        artworkUrl: thumb,
        formatLabel: 'YouTube · Synced',
      };
    });

    this.setCached(cacheKey, tracks);
    return tracks;
  }

  async resolveStream(_sourceTrackId: string): Promise<ResolvedStream> {
    throw new Error('Playback uses the official synced YouTube player in browser.');
  }

  async getRelated(videoId: string, hint?: { title?: string; artist?: string }): Promise<UnifiedTrack[]> {
    const q = [hint?.artist, hint?.title].filter(Boolean).join(' ').trim();
    if (!q) return [];
    const results = await this.search(q);
    return results.filter((t) => t.sourceTrackId !== videoId).slice(0, 10);
  }
}
