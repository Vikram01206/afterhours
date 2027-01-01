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
    id?: string;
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

  private async fetchTracks(path: string, params: Record<string, string>): Promise<AudiusTrackDto[]> {
    const url = new URL(`${AUDIUS_API}${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set('app_name', APP_NAME);
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!res.ok) return [];
    return ((await res.json()) as { data?: AudiusTrackDto[] }).data ?? [];
  }

  /** More by the same artist, then one song each from artists their listeners also follow. */
  async getRelated(trackId: string): Promise<UnifiedTrack[]> {
    try {
      const metaRes = await fetch(`${AUDIUS_API}/tracks/${encodeURIComponent(trackId)}?app_name=${APP_NAME}`, {
        signal: AbortSignal.timeout(6000),
      });
      if (!metaRes.ok) return [];
      const userId = ((await metaRes.json()) as { data?: AudiusTrackDto }).data?.user?.id;
      if (!userId) return [];

      const relRes = await fetch(
        `${AUDIUS_API}/users/${encodeURIComponent(userId)}/related?limit=6&app_name=${APP_NAME}`,
        { signal: AbortSignal.timeout(6000) },
      );
      const neighbours = relRes.ok ? (((await relRes.json()) as { data?: { id?: string }[] }).data ?? []) : [];
      const lists = await Promise.all([
        this.fetchTracks(`/users/${encodeURIComponent(userId)}/tracks`, { sort: 'plays', limit: '6' }),
        ...neighbours
          .filter((u) => u.id)
          .map((u) => this.fetchTracks(`/users/${encodeURIComponent(u.id!)}/tracks`, { sort: 'plays', limit: '1' })),
      ]);
      return lists
        .flat()
        .filter((t) => t.id && t.id !== trackId)
        .map((t) => this.mapTrack(t))
        .filter((t): t is UnifiedTrack => t !== null)
        .slice(0, 12);
    } catch {
      return [];
    }
  }
}
