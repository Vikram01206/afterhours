import type { UnifiedTrack } from '@afterhours/shared';
import type { ResolvedStream, StreamProvider } from './types.js';

export interface AddonEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
}

/**
 * BitChord-compatible HTTP Addon adapter (/manifest, /search, /stream).
 * Configure via AFTERHOURS_ADDONS='[{"id":"lossless","name":"My Addon","baseUrl":"https://..."}]'.
 */
export class AddonProvider implements StreamProvider {
  readonly id = 'addon' as const;

  constructor(private readonly addons: AddonEndpoint[]) {}

  get enabled(): boolean {
    return this.addons.length > 0;
  }

  private headers(addon: AddonEndpoint): Record<string, string> {
    return addon.apiKey ? { Authorization: `Bearer ${addon.apiKey}` } : {};
  }

  private safeUrl(raw: string | undefined): string | null {
    if (!raw) return null;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      // Reject doubled-origin URLs (BitChord resolve.ts guard)
      if (raw.indexOf(parsed.origin, parsed.origin.length) >= 0) return null;
      return raw;
    } catch {
      return null;
    }
  }

  async search(query: string, signal?: AbortSignal): Promise<UnifiedTrack[]> {
    if (!this.addons.length || !query.trim()) return [];
    const results = await Promise.all(
      this.addons.map(async (addon) => {
        try {
          const url = new URL('/search', addon.baseUrl);
          url.searchParams.set('q', query.trim());
          const res = await fetch(url, {
            headers: this.headers(addon),
            signal: signal ?? AbortSignal.timeout(10_000),
          });
          if (!res.ok) return [];
          const data = (await res.json()) as {
            tracks?: {
              id?: string;
              title?: string;
              artist?: string;
              album?: string;
              duration?: number;
              durationSec?: number;
              cover?: string;
              artworkUrl?: string;
              format?: string;
              audioQuality?: string;
            }[];
          };
          return (data.tracks ?? [])
            .filter((t) => t.id && t.title)
            .slice(0, 10)
            .map((t): UnifiedTrack => {
              const sourceTrackId = `${addon.id}::${t.id}`;
              return {
                id: `addon:${sourceTrackId}`,
                source: 'addon',
                sourceTrackId,
                title: String(t.title),
                artist: String(t.artist ?? 'Unknown Artist'),
                album: t.album ?? null,
                durationSec: t.durationSec ?? t.duration ?? null,
                artworkUrl: this.safeUrl(t.artworkUrl ?? t.cover),
                formatLabel: t.audioQuality || t.format || `${addon.name} · Addon`,
              };
            });
        } catch {
          return [];
        }
      }),
    );
    return results.flat();
  }

  async resolveStream(sourceTrackId: string, signal?: AbortSignal): Promise<ResolvedStream> {
    const sep = sourceTrackId.indexOf('::');
    if (sep < 0) throw new Error('Invalid addon track id');
    const addonId = sourceTrackId.slice(0, sep);
    const trackId = sourceTrackId.slice(sep + 2);
    const addon = this.addons.find((a) => a.id === addonId);
    if (!addon) throw new Error(`Addon "${addonId}" is not configured`);

    // Prefer BitChord's /stream/{id} route, fall back to /stream?id=
    const pathUrl = new URL(`/stream/${encodeURIComponent(trackId)}`, addon.baseUrl);
    let res = await fetch(pathUrl, {
      headers: this.headers(addon),
      signal: signal ?? AbortSignal.timeout(10_000),
    });
    if (res.status === 404) {
      const qUrl = new URL('/stream', addon.baseUrl);
      qUrl.searchParams.set('id', trackId);
      res = await fetch(qUrl, {
        headers: this.headers(addon),
        signal: signal ?? AbortSignal.timeout(10_000),
      });
    }
    if (!res.ok) throw new Error(`Addon stream lookup failed (${res.status})`);
    const data = (await res.json()) as {
      url?: string;
      mimeType?: string;
      format?: string;
      qualityText?: string;
      isEncrypted?: boolean;
    };
    if (data.isEncrypted) throw new Error('Encrypted addon streams are not supported');
    const streamUrl = this.safeUrl(data.url);
    if (!streamUrl) throw new Error('Addon returned an invalid stream URL');

    return {
      url: streamUrl,
      mimeType: data.mimeType || 'audio/flac',
      formatLabel: data.qualityText || data.format || `${addon.name} · Lossless`,
      durationSec: null,
    };
  }
}

export function loadAddonsFromEnv(): AddonEndpoint[] {
  const raw = process.env.AFTERHOURS_ADDONS?.trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AddonEndpoint =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as AddonEndpoint).id === 'string' &&
        typeof (item as AddonEndpoint).name === 'string' &&
        typeof (item as AddonEndpoint).baseUrl === 'string',
    );
  } catch {
    return [];
  }
}
