import type { TrackSource, UnifiedTrack } from '@afterhours/shared';
import { AddonProvider, loadAddonsFromEnv } from './addon.js';
import { AudiusProvider } from './audius.js';
import { InnerTubeProvider } from './innertube.js';
import { ItunesProvider } from './itunes.js';
import type { ResolvedStream, StreamProvider } from './types.js';

export type StreamableSource = Exclude<TrackSource, 'upload'>;

const INCLUDE_YOUTUBE_SEARCH =
  process.env.ENABLE_YOUTUBE_SEARCH === 'true' ||
  (!process.env.RAILWAY_ENVIRONMENT && !process.env.RAILWAY_PUBLIC_DOMAIN && process.env.ENABLE_YOUTUBE_SEARCH !== 'false');

export class ProviderRegistry {
  readonly audius = new AudiusProvider();
  readonly itunes = new ItunesProvider();
  readonly youtube = new InnerTubeProvider();
  readonly addon = new AddonProvider(loadAddonsFromEnv());

  private listSearchProviders(): StreamProvider[] {
    const list: StreamProvider[] = [];
    if (this.addon.enabled) list.push(this.addon);
    // Prioritize official bot-free open music APIs on Railway (iTunes commercial + Audius full tracks)
    list.push(this.itunes, this.audius);
    if (INCLUDE_YOUTUBE_SEARCH) list.push(this.youtube);
    return list;
  }

  async search(query: string, signal?: AbortSignal): Promise<UnifiedTrack[]> {
    const providers = this.listSearchProviders();
    const settled = await Promise.allSettled(providers.map((p) => p.search(query, signal)));
    const tracks: UnifiedTrack[] = [];
    for (const item of settled) {
      if (item.status === 'fulfilled') tracks.push(...item.value);
    }
    return tracks;
  }

  async resolveStream(source: StreamableSource, sourceTrackId: string, signal?: AbortSignal): Promise<ResolvedStream> {
    switch (source) {
      case 'audius':
        return this.audius.resolveStream(sourceTrackId, signal);
      case 'itunes':
        return this.itunes.resolveStream(sourceTrackId, signal);
      case 'addon':
        return this.addon.resolveStream(sourceTrackId, signal);
      case 'youtube':
        return this.youtube.resolveStream(sourceTrackId, signal);
    }
  }

  invalidateStream(source: StreamableSource, sourceTrackId: string): void {
    if (source === 'audius') this.audius.invalidateCache(sourceTrackId);
    else if (source === 'itunes') this.itunes.invalidateCache(sourceTrackId);
    else if (source === 'youtube') this.youtube.invalidateCache(sourceTrackId);
  }

  async getRelated(source: StreamableSource, sourceTrackId: string): Promise<UnifiedTrack[]> {
    if (source === 'audius') return this.audius.getRelated(sourceTrackId);
    if (source === 'itunes') return this.itunes.getRelated(sourceTrackId);
    if (source === 'youtube') return this.youtube.getRelated(sourceTrackId);
    return [];
  }
}
