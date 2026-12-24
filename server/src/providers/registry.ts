import type { TrackSource, UnifiedTrack } from '@afterhours/shared';
import { AddonProvider, loadAddonsFromEnv } from './addon.js';
import { ArchiveProvider } from './archive.js';
import { AudiusProvider } from './audius.js';
import { InnerTubeProvider } from './innertube.js';
import { ItunesProvider } from './itunes.js';
import type { ResolvedStream, StreamProvider } from './types.js';

export type StreamableSource = Exclude<TrackSource, 'upload'>;

export interface TrackHint {
  title?: string;
  artist?: string;
}

const INCLUDE_YOUTUBE_SEARCH =
  process.env.ENABLE_YOUTUBE_SEARCH === 'true' ||
  (!process.env.RAILWAY_ENVIRONMENT && !process.env.RAILWAY_PUBLIC_DOMAIN && process.env.ENABLE_YOUTUBE_SEARCH !== 'false');

function stripNoise(value: string): string {
  return value
    .replace(/\s*[\(\[](?:official|lyric|lyrics|audio|video|4k|hd|hq|music video|mv|visualizer|full song|full video)[^\)\]]*[\)\]]/gi, ' ')
    .replace(/\s*\|\s*[^|]+$/g, ' ')
    .replace(/\s+-\s+Topic$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeMatchText(value: string): string {
  return stripNoise(value)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export class ProviderRegistry {
  readonly audius = new AudiusProvider();
  readonly archive = new ArchiveProvider();
  readonly itunes = new ItunesProvider();
  readonly youtube = new InnerTubeProvider();
  readonly addon = new AddonProvider(loadAddonsFromEnv());
  private readonly youtubeFallbackCache = new Map<string, { target: StreamableSource; id: string; expiresAtMs: number }>();

  private listSearchProviders(): StreamProvider[] {
    const list: StreamProvider[] = [];
    if (this.addon.enabled) list.push(this.addon);
    // On local/residential hosts, prioritize YouTube Music (BitChord resolver) for full commercial tracks first;
    // on Railway cloud, lead with bot-free full-length open catalogs (Audius + Internet Archive) ahead of 30s iTunes previews.
    if (INCLUDE_YOUTUBE_SEARCH) list.push(this.youtube);
    list.push(this.audius, this.archive, this.itunes);
    return list;
  }

  private async resolveYoutubeMetadata(
    sourceTrackId: string,
    hint?: TrackHint,
    signal?: AbortSignal,
  ): Promise<{ title: string; artist: string } | null> {
    const hintedTitle = stripNoise(hint?.title ?? '');
    const hintedArtist = stripNoise((hint?.artist ?? '').split(/[,&]/)[0] ?? '');
    if (hintedTitle) {
      return { title: hintedTitle, artist: hintedArtist };
    }
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${sourceTrackId}`)}&format=json`;
      const res = await fetch(oembedUrl, { signal: signal ?? AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      const data = (await res.json()) as { title?: string; author_name?: string };
      const title = stripNoise(data.title ?? '');
      if (!title) return null;
      return { title, artist: stripNoise(data.author_name ?? '') };
    } catch {
      return null;
    }
  }

  private async searchOpenApis(query: string, signal?: AbortSignal): Promise<UnifiedTrack[]> {
    const settled = await Promise.allSettled([
      this.audius.search(query, signal),
      this.archive.search(query, signal),
      this.itunes.search(query, signal),
    ]);
    const audiusTracks = settled[0].status === 'fulfilled' ? settled[0].value : [];
    const archiveTracks = settled[1].status === 'fulfilled' ? settled[1].value : [];
    const itunesTracks = settled[2].status === 'fulfilled' ? settled[2].value : [];
    return [...audiusTracks, ...archiveTracks, ...itunesTracks];
  }

  private async resolveYoutubeFallback(
    sourceTrackId: string,
    hint?: TrackHint,
    signal?: AbortSignal,
  ): Promise<ResolvedStream> {
    const cached = this.youtubeFallbackCache.get(sourceTrackId);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.target === 'audius'
        ? this.audius.resolveStream(cached.id, signal)
        : cached.target === 'archive'
          ? this.archive.resolveStream(cached.id, signal)
          : this.itunes.resolveStream(cached.id, signal);
    }

    const meta = await this.resolveYoutubeMetadata(sourceTrackId, hint, signal);
    if (!meta) {
      throw new Error('Legacy track is unavailable on cloud radio — search a song or upload an MP3/M4A file.');
    }

    const query = [meta.title, meta.artist].filter(Boolean).join(' ').slice(0, 100);
    let candidates = await this.searchOpenApis(query, signal);
    if (candidates.length === 0 && meta.artist) {
      candidates = await this.searchOpenApis(meta.title, signal);
    }

    const targetNorm = normalizeMatchText(meta.title);
    const ordered = [...candidates].sort((a, b) => {
      const aExact = normalizeMatchText(a.title) === targetNorm ? 1 : 0;
      const bExact = normalizeMatchText(b.title) === targetNorm ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      // Prefer full-length streams (audius / archive) before 30s previews when matched
      const aFull = a.source !== 'itunes' ? 1 : 0;
      const bFull = b.source !== 'itunes' ? 1 : 0;
      if (aFull !== bFull) return bFull - aFull;
      return 0;
    });

    for (const candidate of ordered.slice(0, 3)) {
      try {
        const resolved =
          candidate.source === 'audius'
            ? await this.audius.resolveStream(candidate.sourceTrackId, signal)
            : candidate.source === 'archive'
              ? await this.archive.resolveStream(candidate.sourceTrackId, signal)
              : candidate.source === 'itunes'
                ? await this.itunes.resolveStream(candidate.sourceTrackId, signal)
                : null;
        if (resolved && (candidate.source === 'audius' || candidate.source === 'archive' || candidate.source === 'itunes')) {
          this.youtubeFallbackCache.set(sourceTrackId, {
            target: candidate.source,
            id: candidate.sourceTrackId,
            expiresAtMs: Date.now() + 10 * 60_000,
          });
          return resolved;
        }
      } catch {
        // Try next candidate
      }
    }

    throw new Error('No open stream match found for this track — search a song or upload an MP3/M4A file.');
  }

  async search(query: string, signal?: AbortSignal): Promise<UnifiedTrack[]> {
    const providers = this.listSearchProviders();
    const settled = await Promise.allSettled(providers.map((p) => p.search(query, signal)));
    const fullLength: UnifiedTrack[] = [];
    const previews: UnifiedTrack[] = [];
    for (const item of settled) {
      if (item.status !== 'fulfilled') continue;
      for (const track of item.value) {
        if (track.source === 'itunes') previews.push(track);
        else fullLength.push(track);
      }
    }
    // Always surface full-length tracks before 30s iTunes previews
    return [...fullLength, ...previews];
  }

  async resolveStream(
    source: StreamableSource,
    sourceTrackId: string,
    signal?: AbortSignal,
    hint?: TrackHint,
  ): Promise<ResolvedStream> {
    switch (source) {
      case 'audius':
        return this.audius.resolveStream(sourceTrackId, signal);
      case 'archive':
        return this.archive.resolveStream(sourceTrackId, signal);
      case 'itunes':
        return this.itunes.resolveStream(sourceTrackId, signal);
      case 'addon':
        return this.addon.resolveStream(sourceTrackId, signal);
      case 'youtube':
        if (INCLUDE_YOUTUBE_SEARCH) {
          try {
            return await this.youtube.resolveStream(sourceTrackId, signal);
          } catch {
            // Fall through to open-API fallback if YouTube refuses
          }
        }
        return this.resolveYoutubeFallback(sourceTrackId, hint, signal);
    }
  }

  invalidateStream(source: StreamableSource, sourceTrackId: string): void {
    if (source === 'audius') this.audius.invalidateCache(sourceTrackId);
    else if (source === 'archive') this.archive.invalidateCache(sourceTrackId);
    else if (source === 'itunes') this.itunes.invalidateCache(sourceTrackId);
    else if (source === 'youtube') {
      this.youtube.invalidateCache(sourceTrackId);
      this.youtubeFallbackCache.delete(sourceTrackId);
    }
  }

  async getRelated(source: StreamableSource, sourceTrackId: string, hint?: TrackHint): Promise<UnifiedTrack[]> {
    if (source === 'audius') return this.audius.getRelated(sourceTrackId);
    if (source === 'archive') return this.archive.getRelated(sourceTrackId);
    if (source === 'itunes') return this.itunes.getRelated(sourceTrackId);
    if (source === 'youtube') {
      if (INCLUDE_YOUTUBE_SEARCH) {
        const yt = await this.youtube.getRelated(sourceTrackId);
        if (yt.length > 0) return yt;
      }
      const meta = await this.resolveYoutubeMetadata(sourceTrackId, hint);
      if (!meta) return [];
      const primaryQuery = meta.artist || meta.title;
      const results = await this.searchOpenApis(primaryQuery);
      const currentNorm = normalizeMatchText(meta.title);
      const seen = new Set<string>();
      const out: UnifiedTrack[] = [];
      for (const track of results) {
        if (seen.has(track.id)) continue;
        seen.add(track.id);
        if (normalizeMatchText(track.title) === currentNorm) continue;
        out.push(track);
      }
      return out.slice(0, 12);
    }
    return [];
  }
}
