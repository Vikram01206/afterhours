import type { UnifiedTrack } from '@afterhours/shared';
import { AddonProvider, loadAddonsFromEnv } from './addon.js';
import { InnerTubeProvider } from './innertube.js';
import type { ResolvedStream, StreamProvider } from './types.js';

export class ProviderRegistry {
  readonly youtube = new InnerTubeProvider();
  readonly addon = new AddonProvider(loadAddonsFromEnv());

  private listSearchProviders(): StreamProvider[] {
    const list: StreamProvider[] = [];
    if (this.addon.enabled) list.push(this.addon);
    list.push(this.youtube);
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

  async resolveStream(source: 'youtube' | 'addon', sourceTrackId: string, signal?: AbortSignal): Promise<ResolvedStream> {
    if (source === 'addon') return this.addon.resolveStream(sourceTrackId, signal);
    return this.youtube.resolveStream(sourceTrackId, signal);
  }

  invalidateStream(source: 'youtube' | 'addon', sourceTrackId: string): void {
    if (source === 'youtube') this.youtube.invalidateCache(sourceTrackId);
  }

  async getRelated(source: 'youtube' | 'addon', sourceTrackId: string): Promise<UnifiedTrack[]> {
    if (source === 'youtube') return this.youtube.getRelated(sourceTrackId);
    return [];
  }
}
