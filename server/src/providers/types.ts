import type { TrackSource, UnifiedTrack } from '@afterhours/shared';

export interface ResolvedStream {
  url: string;
  mimeType: string;
  formatLabel: string;
  durationSec: number | null;
  headers?: Record<string, string>;
}

export interface StreamProvider {
  readonly id: TrackSource;
  search(query: string, signal?: AbortSignal): Promise<UnifiedTrack[]>;
  resolveStream(sourceTrackId: string, signal?: AbortSignal): Promise<ResolvedStream>;
  getRelated?(sourceTrackId: string): Promise<UnifiedTrack[]>;
}
