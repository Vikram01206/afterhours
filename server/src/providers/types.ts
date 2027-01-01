import type { TrackSource, UnifiedTrack } from '@afterhours/shared';

export interface ResolvedStream {
  url: string;
  mimeType: string;
  formatLabel: string;
  durationSec: number | null;
  headers?: Record<string, string>;
}

export interface StreamOptions {
  /** Serve the lossless file when the source has one. */
  lossless?: boolean;
}

export interface StreamProvider {
  readonly id: TrackSource;
  search(query: string, signal?: AbortSignal): Promise<UnifiedTrack[]>;
  resolveStream(sourceTrackId: string, signal?: AbortSignal, opts?: StreamOptions): Promise<ResolvedStream>;
  getRelated?(sourceTrackId: string): Promise<UnifiedTrack[]>;
}
