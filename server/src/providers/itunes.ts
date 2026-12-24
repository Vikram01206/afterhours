import type { UnifiedTrack } from '@afterhours/shared';
import type { ResolvedStream, StreamProvider } from './types.js';

const ITUNES_API = 'https://itunes.apple.com';
const STREAM_CACHE_MS = 15 * 60_000;
const COUNTRIES = ['IN', 'US'] as const;

interface ItunesResultDto {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  primaryGenreName?: string;
  previewUrl?: string;
  artworkUrl100?: string;
  isStreamable?: boolean;
}

interface CachedStream {
  stream: ResolvedStream;
  expiresAtMs: number;
}

function parseItunesId(sourceTrackId: string): { country: string; trackId: string } {
  const sep = sourceTrackId.indexOf('::');
  if (sep > 0) {
    return { country: sourceTrackId.slice(0, sep), trackId: sourceTrackId.slice(sep + 2) };
  }
  return { country: 'US', trackId: sourceTrackId };
}

/**
 * Official Apple iTunes Search API provider.
 * Serves official 30-second AAC previews across global and regional catalogs with zero bot blocks.
 */
export class ItunesProvider implements StreamProvider {
  readonly id = 'itunes' as const;
  private readonly streamCache = new Map<string, CachedStream>();

  invalidateCache(sourceTrackId: string): void {
    this.streamCache.delete(sourceTrackId);
  }

  private mapTrack(r: ItunesResultDto, country: string): UnifiedTrack | null {
    if (!r.trackId || !r.trackName || !r.previewUrl || !r.previewUrl.startsWith('https://')) return null;
    const sourceTrackId = `${country}::${r.trackId}`;
    const art = r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb', '600x600bb') : null;
    return {
      id: `itunes:${sourceTrackId}`,
      source: 'itunes',
      sourceTrackId,
      title: r.trackName.trim(),
      artist: r.artistName?.trim() || 'Unknown Artist',
      album: r.collectionName?.trim() || null,
      // Official iTunes preview streams are 30s AAC clips; keep duration exact for room timer & scrubber
      durationSec: 30,
      artworkUrl: art && art.startsWith('https://') ? art : null,
      formatLabel: 'AAC · 30s Preview',
    };
  }

  private async searchStore(term: string, country: string, limit: number, signal?: AbortSignal): Promise<UnifiedTrack[]> {
    try {
      const url = new URL(`${ITUNES_API}/search`);
      url.searchParams.set('term', term);
      url.searchParams.set('country', country);
      url.searchParams.set('media', 'music');
      url.searchParams.set('entity', 'song');
      url.searchParams.set('limit', String(limit));
      const res = await fetch(url, { signal: signal ?? AbortSignal.timeout(7000) });
      if (!res.ok) return [];
      const data = (await res.json()) as { results?: ItunesResultDto[] };
      return (data.results ?? [])
        .map((r) => this.mapTrack(r, country))
        .filter((t): t is UnifiedTrack => t !== null);
    } catch {
      return [];
    }
  }

  async search(query: string, signal?: AbortSignal): Promise<UnifiedTrack[]> {
    const q = query.trim();
    if (!q) return [];
    const settled = await Promise.all(COUNTRIES.map((c) => this.searchStore(q, c, 6, signal)));
    const seenIds = new Set<string>();
    const out: UnifiedTrack[] = [];
    for (const list of settled) {
      for (const t of list) {
        const rawNumericId = parseItunesId(t.sourceTrackId).trackId;
        if (seenIds.has(rawNumericId)) continue;
        seenIds.add(rawNumericId);
        out.push(t);
      }
    }
    return out.slice(0, 10);
  }

  async resolveStream(sourceTrackId: string, signal?: AbortSignal): Promise<ResolvedStream> {
    const cached = this.streamCache.get(sourceTrackId);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.stream;
    }

    const { country, trackId } = parseItunesId(sourceTrackId);
    const url = new URL(`${ITUNES_API}/lookup`);
    url.searchParams.set('id', trackId);
    url.searchParams.set('country', country);
    const res = await fetch(url, { signal: signal ?? AbortSignal.timeout(7000) });
    if (!res.ok) throw new Error(`iTunes lookup returned HTTP ${res.status}`);
    const data = (await res.json()) as { results?: ItunesResultDto[] };
    const hit = data.results?.find((r) => r.previewUrl?.startsWith('https://'));
    if (!hit?.previewUrl) {
      throw new Error('Official preview unavailable for this track');
    }

    const resolved: ResolvedStream = {
      url: hit.previewUrl,
      mimeType: 'audio/mp4',
      formatLabel: 'AAC · 30s Preview',
      durationSec: 30,
    };
    if (this.streamCache.size > 128) this.streamCache.clear();
    this.streamCache.set(sourceTrackId, { stream: resolved, expiresAtMs: Date.now() + STREAM_CACHE_MS });
    return resolved;
  }

  async getRelated(sourceTrackId: string): Promise<UnifiedTrack[]> {
    try {
      const { country, trackId } = parseItunesId(sourceTrackId);
      const url = new URL(`${ITUNES_API}/lookup`);
      url.searchParams.set('id', trackId);
      url.searchParams.set('country', country);
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return [];
      const data = (await res.json()) as { results?: ItunesResultDto[] };
      const seed = data.results?.[0];
      const term = seed?.artistName || seed?.primaryGenreName;
      if (!term) return [];

      const related = await this.searchStore(term, country, 12);
      return related.filter((t) => parseItunesId(t.sourceTrackId).trackId !== trackId).slice(0, 10);
    } catch {
      return [];
    }
  }
}
