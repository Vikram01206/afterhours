import { norm } from './text.js';

const API = 'https://api.deezer.com';
const TTL_MS = 24 * 60 * 60_000;
const MISS_TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 1500;

export interface SimilarArtist {
  id: number;
  name: string;
}

export interface CatalogSong {
  title: string;
  artist: string;
  durationSec: number | null;
  /** 0 to 1, from the catalog's own popularity rank. */
  popularity: number;
  artworkUrl: string | null;
}

export interface SimilarMusic {
  findArtist(name: string): Promise<SimilarArtist | null>;
  relatedArtists(artistId: number): Promise<SimilarArtist[]>;
  topSongs(artistId: number): Promise<CatalogSong[]>;
}

interface DeezerArtist {
  id: number;
  name: string;
  nb_fan?: number;
}

interface DeezerTrack {
  title?: string;
  duration?: number;
  rank?: number;
  artist?: { name?: string };
  album?: { cover_big?: string };
}

/**
 * Who sounds like whom, from Deezer's public metadata API. Only names and
 * titles are used; no audio comes from here.
 */
export class DeezerSimilarMusic implements SimilarMusic {
  private readonly cache = new Map<string, { value: unknown; expiresAtMs: number }>();
  private readonly inflight = new Map<string, Promise<unknown>>();

  private async get<T>(path: string): Promise<T | null> {
    const hit = this.cache.get(path);
    if (hit && hit.expiresAtMs > Date.now()) return hit.value as T | null;
    const pending = this.inflight.get(path);
    if (pending) return pending as Promise<T | null>;

    const run = (async () => {
      let value: T | null = null;
      try {
        const res = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(6000) });
        if (res.ok) {
          const body = (await res.json()) as T & { error?: unknown };
          // Deezer reports rate limits as HTTP 200 with an error object
          if (!body.error) value = body;
        }
      } catch {
        value = null;
      }
      if (this.cache.size >= MAX_ENTRIES) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
      this.cache.set(path, { value, expiresAtMs: Date.now() + (value ? TTL_MS : MISS_TTL_MS) });
      return value;
    })();
    this.inflight.set(path, run);
    try {
      return await run;
    } finally {
      this.inflight.delete(path);
    }
  }

  async findArtist(name: string): Promise<SimilarArtist | null> {
    const wanted = norm(name);
    if (!wanted) return null;
    const res = await this.get<{ data?: DeezerArtist[] }>(`/search/artist?limit=10&q=${encodeURIComponent(name)}`);
    // Duplicate profiles are common, so take the exact name with the most fans.
    const exact = (res?.data ?? [])
      .filter((a) => norm(a.name) === wanted || norm(a.name).replace(/ /g, '') === wanted.replace(/ /g, ''))
      .sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0))[0];
    return exact ? { id: exact.id, name: exact.name } : null;
  }

  async relatedArtists(artistId: number): Promise<SimilarArtist[]> {
    const res = await this.get<{ data?: DeezerArtist[] }>(`/artist/${artistId}/related?limit=15`);
    return (res?.data ?? []).map((a) => ({ id: a.id, name: a.name.trim() }));
  }

  async topSongs(artistId: number): Promise<CatalogSong[]> {
    const res = await this.get<{ data?: DeezerTrack[] }>(`/artist/${artistId}/top?limit=12`);
    return (res?.data ?? [])
      .filter((t) => t.title && t.artist?.name)
      .map((t) => ({
        title: t.title!,
        artist: t.artist!.name!,
        durationSec: t.duration ?? null,
        popularity: Math.min(1, Math.max(0, (t.rank ?? 0) / 1_000_000)),
        artworkUrl: t.album?.cover_big ?? null,
      }));
  }
}
