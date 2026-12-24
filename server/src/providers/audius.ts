import type { UnifiedTrack } from '@afterhours/shared';
import type { ResolvedStream, StreamProvider } from './types.js';

const AUDIUS_API = 'https://api.audius.co/v1';
const APP_NAME = 'Afterhours';
const STREAM_CACHE_MS = 10 * 60_000;

interface AudiusTrackDto {
  id?: string;
  title?: string;
  genre?: string;
  duration?: number;
  is_streamable?: boolean;
  artwork?: {
    '150x150'?: string;
    '480x480'?: string;
    '1000x1000'?: string;
  };
  user?: {
    name?: string;
  };
}

interface CachedStream {
  stream: ResolvedStream;
  expiresAtMs: number;
}

/**
 * Official Audius Public Discovery API provider.
 * Full-length MP3 streams with HTTP Range support and zero API key or cloud-IP bot blocks.
 */
export class AudiusProvider implements StreamProvider {
  readonly id = 'audius' as const;
  private readonly streamCache = new Map<string, CachedStream>();

  invalidateCache(trackId: string): void {
    this.streamCache.delete(trackId);
  }

  private mapTrack(t: AudiusTrackDto): UnifiedTrack | null {
    if (!t.id || !t.title || t.is_streamable === false) return null;
    const art = t.artwork?.['480x480'] || t.artwork?.['150x150'] || t.artwork?.['1000x1000'] || null;
    return {
      id: `audius:${t.id}`,
      source: 'audius',
      sourceTrackId: t.id,
      title: t.title.trim(),
      artist: t.user?.name?.trim() || 'Independent Artist',
      album: t.genre?.trim() || null,
      durationSec: typeof t.duration === 'number' && Number.isFinite(t.duration) && t.duration > 0 ? Math.round(t.duration) : null,
      artworkUrl: art && art.startsWith('https://') ? art : null,
      formatLabel: 'MP3 · Open Catalog',
    };
  }

  async search(query: string, signal?: AbortSignal): Promise<UnifiedTrack[]> {
    const q = query.trim();
    if (!q) return [];
    try {
      const url = new URL(`${AUDIUS_API}/tracks/search`);
      url.searchParams.set('query', q);
      url.searchParams.set('limit', '10');
      url.searchParams.set('app_name', APP_NAME);
      const res = await fetch(url, { signal: signal ?? AbortSignal.timeout(8000) });
      if (!res.ok) return [];
      const payload = (await res.json()) as { data?: AudiusTrackDto[] };
      return (payload.data ?? [])
        .map((t) => this.mapTrack(t))
        .filter((t): t is UnifiedTrack => t !== null);
    } catch {
      return [];
    }
  }

  async resolveStream(trackId: string, signal?: AbortSignal): Promise<ResolvedStream> {
    const cached = this.streamCache.get(trackId);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.stream;
    }

    const endpoint = `${AUDIUS_API}/tracks/${encodeURIComponent(trackId)}/stream?app_name=${APP_NAME}`;
    const res = await fetch(endpoint, {
      method: 'GET',
      redirect: 'manual',
      signal: signal ?? AbortSignal.timeout(8000),
    });
    if (res.body) {
      await res.body.cancel().catch(() => {});
    }

    let finalUrl = endpoint;
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (loc && loc.startsWith('https://')) {
        finalUrl = loc;
      }
    } else if (!res.ok) {
      throw new Error(`Audius returned HTTP ${res.status}`);
    }

    const resolved: ResolvedStream = {
      url: finalUrl,
      mimeType: 'audio/mpeg',
      formatLabel: 'MP3 · Open Catalog',
      durationSec: null,
    };
    if (this.streamCache.size > 128) this.streamCache.clear();
    this.streamCache.set(trackId, { stream: resolved, expiresAtMs: Date.now() + STREAM_CACHE_MS });
    return resolved;
  }

  async getRelated(trackId: string): Promise<UnifiedTrack[]> {
    try {
      const metaRes = await fetch(`${AUDIUS_API}/tracks/${encodeURIComponent(trackId)}?app_name=${APP_NAME}`, {
        signal: AbortSignal.timeout(6000),
      });
      if (!metaRes.ok) return [];
      const meta = (await metaRes.json()) as { data?: AudiusTrackDto };
      const genre = meta.data?.genre?.trim();
      const artist = meta.data?.user?.name?.trim();

      const relUrl = new URL(genre ? `${AUDIUS_API}/tracks/trending` : `${AUDIUS_API}/tracks/search`);
      if (genre) relUrl.searchParams.set('genre', genre);
      else relUrl.searchParams.set('query', artist || 'chill');
      relUrl.searchParams.set('limit', '12');
      relUrl.searchParams.set('app_name', APP_NAME);

      const relRes = await fetch(relUrl, { signal: AbortSignal.timeout(7000) });
      if (!relRes.ok) return [];
      const payload = (await relRes.json()) as { data?: AudiusTrackDto[] };
      return (payload.data ?? [])
        .filter((t) => t.id && t.id !== trackId)
        .map((t) => this.mapTrack(t))
        .filter((t): t is UnifiedTrack => t !== null)
        .slice(0, 10);
    } catch {
      return [];
    }
  }
}
