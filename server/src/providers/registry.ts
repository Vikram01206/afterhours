import { copiesOf, type TrackSource, type UnifiedTrack } from '@afterhours/shared';
import { AddonProvider, loadAddonsFromEnv } from './addon.js';
import { ArchiveProvider } from './archive.js';
import { AudiusProvider } from './audius.js';
import { InnerTubeProvider, type SongNeighbours } from './innertube.js';
import { ItunesProvider } from './itunes.js';
import { YoutubeDataProvider } from './youtubeData.js';
import type { ResolvedStream, StreamOptions, StreamProvider } from './types.js';
import { baseTitle, isNotASong, norm, primaryArtist, songKey, variantsOf } from '../reco/text.js';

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

export interface SearchOptions {
  signal?: AbortSignal;
  /** Sources to use, favourite first. Everything that is enabled when left out. */
  sources?: readonly string[];
  /** When two sources have the same recording, show the one with a lossless file. */
  preferLossless?: boolean;
}

function sameLength(a: UnifiedTrack, b: UnifiedTrack): boolean {
  return a.durationSec === null || b.durationSec === null || Math.abs(a.durationSec - b.durationSec) <= 6;
}

/** Best answers first, and one row per recording even when several sources have it. */
export function rankSearch(query: string, lists: readonly UnifiedTrack[][], preferLossless = false): UnifiedTrack[] {
  const words = norm(query).split(' ').filter(Boolean);
  const scored = lists.flatMap((tracks, sourceIdx) =>
    tracks.map((track, idx) => {
      const title = norm(track.title);
      const haystack = new Set(`${title} ${norm(track.artist)}`.split(' '));
      const covered = words.filter((w) => haystack.has(w)).length / Math.max(1, words.length);
      let score = covered - idx * 0.03 - sourceIdx * 0.08;
      if (title === norm(query)) score += 0.3;
      // "Munbe Vaa A.R. Rahman" names the song, so it goes ahead of everything else by him.
      const own = norm(baseTitle(track.title)).split(' ');
      const named = own.every((w) => words.includes(w));
      if (own.length > 1 && named) score += 0.35;
      // Song and singer both asked for by name. Covers like to put the real singer in their title.
      const by = norm(primaryArtist(track.artist)).split(' ').filter(Boolean);
      if (named && by.length > 0 && by.every((w) => words.includes(w) && !own.includes(w))) score += 0.5;
      if (isNotASong(track.title, track.durationSec)) score -= 0.5;
      return { track, score };
    }),
  );
  const best = new Map<string, UnifiedTrack>();
  for (const { track } of scored.sort((a, b) => b.score - a.score)) {
    const key = `${songKey(track.title, track.artist)}|${[...variantsOf(track.title)].sort().join()}`;
    const kept = best.get(key);
    // Setting an existing key keeps its place in the list, so only the copy changes.
    if (!kept || (preferLossless && !kept.losslessLabel && track.losslessLabel && sameLength(kept, track))) {
      best.set(key, track);
    }
  }
  return [...best.values()];
}

/** The website people listen on. */
const SITE = (process.env.ALLOWED_ORIGINS?.split(',')[0] || process.env.PUBLIC_ORIGIN || 'http://localhost:5173').trim().replace(/\/$/, '');

/** Whether YouTube's embed page says this video may not be played on other sites. */
export function refusedInEmbed(html: string): boolean {
  const at = html.indexOf('previewPlayabilityStatus');
  if (at < 0) return false;
  const said = html.slice(at, at + 900).replace(/\\/g, '');
  return /"status":"(?:UNPLAYABLE|ERROR)"/.test(said) && !/country|region/i.test(said);
}

export class ProviderRegistry {
  readonly audius = new AudiusProvider();
  readonly archive = new ArchiveProvider();
  readonly itunes = new ItunesProvider();
  readonly youtubeData = new YoutubeDataProvider();
  readonly youtube = new InnerTubeProvider();
  readonly addon = new AddonProvider(loadAddonsFromEnv());
  /** Copies that stood in for a blocked song, so next time it is swapped before anyone hears a gap. */
  private readonly copies = new Map<string, UnifiedTrack>();
  private readonly embeddable = new Map<string, { ok: boolean; untilMs: number }>();
  private readonly youtubeFallbackCache = new Map<string, { target: StreamableSource; id: string; expiresAtMs: number }>();

  private listSearchProviders(): StreamProvider[] {
    const list: StreamProvider[] = [];
    if (this.addon.enabled) list.push(this.addon);
    // Locally use InnerTube audio + open catalogs; on Railway cloud use Official YouTube Data API (or InnerTube metadata for synced embed) + Audius + Archive
    if (INCLUDE_YOUTUBE_SEARCH) {
      list.push(this.youtube);
    } else if (this.youtubeData.enabled) {
      list.push(this.youtubeData);
    } else {
      list.push(this.youtube);
    }
    list.push(this.audius, this.archive);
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
    ]);
    const audiusTracks = settled[0].status === 'fulfilled' ? settled[0].value : [];
    const archiveTracks = settled[1].status === 'fulfilled' ? settled[1].value : [];
    return [...audiusTracks, ...archiveTracks];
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
        : this.archive.resolveStream(cached.id, signal);
    }

    const meta = await this.resolveYoutubeMetadata(sourceTrackId, hint, signal);
    if (!meta) {
      throw new Error('Legacy track is unavailable on cloud radio — search a full-length track or upload an MP3/M4A file.');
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
      return bExact - aExact;
    });

    for (const candidate of ordered.slice(0, 3)) {
      try {
        const resolved =
          candidate.source === 'audius'
            ? await this.audius.resolveStream(candidate.sourceTrackId, signal)
            : candidate.source === 'archive'
              ? await this.archive.resolveStream(candidate.sourceTrackId, signal)
              : null;
        if (resolved && (candidate.source === 'audius' || candidate.source === 'archive')) {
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

    throw new Error('No full-length open stream found for this track — upload an MP3/M4A file or search Audius/Archive.');
  }

  async search(query: string, opts: SearchOptions = {}): Promise<UnifiedTrack[]> {
    let providers = this.listSearchProviders();
    if (opts.sources) {
      const order = opts.sources;
      providers = providers
        .filter((p) => order.includes(p.id))
        .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    }
    const settled = await Promise.allSettled(providers.map((p) => p.search(query, opts.signal)));
    const lists = settled.map((item) =>
      item.status !== 'fulfilled'
        ? []
        : item.value.map((track) =>
            !INCLUDE_YOUTUBE_SEARCH && track.source === 'youtube' && track.formatLabel === 'Audio · Stream'
              ? { ...track, formatLabel: 'YouTube · Synced' }
              : track,
          ),
    );
    return rankSearch(query, lists, opts.preferLossless);
  }

  async resolveStream(
    source: StreamableSource,
    sourceTrackId: string,
    signal?: AbortSignal,
    hint?: TrackHint,
    opts?: StreamOptions,
  ): Promise<ResolvedStream> {
    switch (source) {
      case 'audius':
        return this.audius.resolveStream(sourceTrackId, signal);
      case 'archive':
        return this.archive.resolveStream(sourceTrackId, signal, opts);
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

  /**
   * Some owners only let a video play on YouTube itself, and YouTube's embed page says so
   * before anyone presses play. Any other trouble counts as fine, because the player finds out
   * anyway: not being allowed here in the server's own country says nothing about the listeners'.
   */
  async canPlayHere(track: UnifiedTrack): Promise<boolean> {
    if (track.source !== 'youtube' || INCLUDE_YOUTUBE_SEARCH) return true;
    const id = track.sourceTrackId;
    if (this.copies.has(track.id)) return false;
    const known = this.embeddable.get(id);
    if (known && known.untilMs > Date.now()) return known.ok;
    let ok = true;
    try {
      const res = await fetch(`https://www.youtube.com/embed/${encodeURIComponent(id)}`, {
        // The page answers for the site that would show it, so say which one that is.
        headers: { Referer: `${SITE}/`, 'Accept-Language': 'en' },
        signal: AbortSignal.timeout(3000),
      });
      ok = !refusedInEmbed(await res.text());
      if (this.embeddable.size > 1000) this.embeddable.clear();
      this.embeddable.set(id, { ok, untilMs: Date.now() + 6 * 60 * 60_000 });
    } catch {
      // Not knowing is not a no
    }
    return ok;
  }

  /**
   * The same recording from somewhere it is allowed to play, or null. When a label blocks the
   * catalogue version, the artist's own ordinary upload usually still plays.
   */
  async anotherCopy(track: UnifiedTrack, not: ReadonlySet<string>): Promise<UnifiedTrack | null> {
    const before = this.copies.get(track.id);
    if (before && !not.has(before.id)) return before;
    const query = `${baseTitle(track.title)} ${primaryArtist(track.artist)}`;
    const [songs, videos] = await Promise.all([
      this.search(query, { sources: ['youtube', 'audius'] }).catch(() => []),
      this.youtube.searchVideos(query).catch(() => []),
    ]);
    const label = (t: UnifiedTrack) => (INCLUDE_YOUTUBE_SEARCH ? t : { ...t, formatLabel: 'YouTube · Synced' });
    const tries = copiesOf(track, [...songs, ...videos.map(label)])
      .filter((t) => !not.has(t.id) && t.durationSec)
      .slice(0, 4);
    const playable = await Promise.all(tries.map((t) => this.canPlayHere(t)));
    const copy = tries.find((_, n) => playable[n]);
    // Ordinary uploads have messy titles and wide pictures. It is the same song, so it keeps its own.
    if (!copy) return null;
    const swap = { ...copy, title: track.title, artist: track.artist, album: track.album, artworkUrl: track.artworkUrl ?? copy.artworkUrl };
    if (this.copies.size > 500) this.copies.clear();
    this.copies.set(track.id, swap);
    return swap;
  }

  /** Songs that go with a YouTube song, labelled the way this server plays them. */
  async songNeighbours(videoId: string): Promise<SongNeighbours> {
    const found = await this.youtube.songNeighbours(videoId);
    if (INCLUDE_YOUTUBE_SEARCH) return found;
    const label = (t: UnifiedTrack) => ({ ...t, formatLabel: 'YouTube · Synced' });
    return { radio: found.radio.map(label), alike: found.alike.map(label) };
  }

  async getRelated(source: StreamableSource, sourceTrackId: string, hint?: TrackHint): Promise<UnifiedTrack[]> {
    if (source === 'audius') return this.audius.getRelated(sourceTrackId);
    if (source === 'archive') return this.archive.getRelated(sourceTrackId);
    if (source === 'itunes') {
      const q = (hint?.artist || hint?.title || '').trim();
      return q ? this.searchOpenApis(q) : [];
    }
    if (source === 'youtube') {
      if (this.youtubeData.enabled && !INCLUDE_YOUTUBE_SEARCH) {
        const officialRelated = await this.youtubeData.getRelated(sourceTrackId, hint);
        if (officialRelated.length > 0) return officialRelated;
      }
      const yt = await this.youtube.getRelated(sourceTrackId).catch(() => []);
      if (yt.length > 0) {
        return INCLUDE_YOUTUBE_SEARCH
          ? yt
          : yt.map((t) => ({ ...t, formatLabel: 'YouTube · Synced' }));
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
