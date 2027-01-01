import type { RoomHistoryEntry, UnifiedTrack } from '@afterhours/shared';
import type { SimilarMusic } from './similar.js';
import { artistKey, baseTitle, isNotASong, primaryArtist, similarity, songKey, titleArtist, variantsOf } from './text.js';

export type SignalKind =
  | 'queued'
  | 'finished'
  | 'skipped'
  | 'vote_skipped'
  | 'nominated'
  | 'voted'
  | 'reacted'
  | 'pinned'
  | 'dismissed';

/** One thing somebody did that says how they feel about a song. */
export interface RoomSignal {
  kind: SignalKind;
  title: string;
  artist: string;
  /** Who did it, or null when it was the room as a whole. */
  person: string | null;
  atMs: number;
}

const WEIGHT: Record<SignalKind, number> = {
  queued: 0.6,
  finished: 0.5,
  nominated: 0.5,
  voted: 0.6,
  reacted: 0.8,
  pinned: 1,
  skipped: -1.1,
  vote_skipped: -2,
  dismissed: -2.5,
};

const HALF_LIFE_MS = 14 * 24 * 60 * 60_000;
const REPLAY_BLOCK_MS = 8 * 60 * 60_000;
const REPLAY_BLOCK_COUNT = 40;

export interface ArtistTaste {
  name: string;
  score: number;
  /** People who did something positive with this artist. */
  fans: Set<string>;
  lastAtMs: number;
}

/** What this room likes, per artist, with old signals fading over two weeks. */
export function buildTaste(signals: readonly RoomSignal[], nowMs: number): Map<string, ArtistTaste> {
  const taste = new Map<string, ArtistTaste>();
  for (const s of signals) {
    const key = artistKey(s.artist);
    if (!key) continue;
    const decay = Math.pow(0.5, Math.max(0, nowMs - s.atMs) / HALF_LIFE_MS);
    const entry = taste.get(key) ?? { name: primaryArtist(s.artist), score: 0, fans: new Set<string>(), lastAtMs: 0 };
    entry.score += WEIGHT[s.kind] * decay;
    entry.lastAtMs = Math.max(entry.lastAtMs, s.atMs);
    if (WEIGHT[s.kind] > 0 && s.person) entry.fans.add(s.person);
    taste.set(key, entry);
  }
  return taste;
}

export interface Seed {
  artist: string;
  weight: number;
  /** Set when this seed is here to give one person their turn. */
  person: string | null;
}

/**
 * Starting points for a batch: the song that is on now, then one artist for
 * each person in the room, so whoever queues the most does not own the night.
 */
export function pickSeeds(
  current: UnifiedTrack | null,
  signals: readonly RoomSignal[],
  taste: Map<string, ArtistTaste>,
  present: readonly string[],
  max = 4,
): Seed[] {
  const seeds: Seed[] = [];
  const used = new Set<string>();
  const add = (artist: string, weight: number, person: string | null) => {
    const key = artistKey(artist);
    if (!key || used.has(key) || seeds.length >= max) return;
    if ((taste.get(key)?.score ?? 0) < -0.5) return;
    used.add(key);
    seeds.push({ artist: primaryArtist(artist), weight, person });
  };

  if (current) {
    add(current.artist, 1, null);
    const original = variantsOf(current.title).has('remix') ? titleArtist(current.title) : null;
    if (original) add(original, 0.95, null);
  }

  const newestFirst = [...signals].sort((a, b) => b.atMs - a.atMs);
  for (const person of present) {
    const liked = newestFirst.find((s) => s.person === person && WEIGHT[s.kind] > 0 && !used.has(artistKey(s.artist)));
    if (liked) add(liked.artist, 0.75, person);
  }

  for (const entry of [...taste.values()].filter((t) => t.score > 0).sort((a, b) => b.score - a.score)) {
    add(entry.name, 0.6, null);
  }
  return seeds;
}

export interface Candidate {
  title: string;
  artist: string;
  durationSec: number | null;
  /** How close this is to its seed, 0 to 1. */
  relevance: number;
  popularity: number;
  reason: string;
  /** Present when a source already gave us something playable. */
  playable: UnifiedTrack | null;
}

export interface RankContext {
  taste: Map<string, ArtistTaste>;
  /** Songs that must not come back: on now, queued, recent, skipped or dismissed. */
  blocked: Set<string>;
  presentCount: number;
  current: UnifiedTrack | null;
}

export interface Scored extends Candidate {
  score: number;
}

export function scoreCandidates(candidates: readonly Candidate[], ctx: RankContext): Scored[] {
  const currentVariants = variantsOf(ctx.current?.title ?? '');
  const best = new Map<string, Scored>();

  for (const c of candidates) {
    const key = songKey(c.title, c.artist);
    if (ctx.blocked.has(key) || isNotASong(c.title, c.durationSec)) continue;

    const taste = ctx.taste.get(artistKey(c.artist));
    const liking = taste ? Math.tanh(taste.score / 2) : 0;
    if (liking < -0.6) continue;
    const agreement = taste ? Math.min(1, taste.fans.size / Math.max(1, ctx.presentCount)) : 0;
    const freshness = taste ? 0 : 1;

    let score = 0.5 * c.relevance + 0.22 * liking + 0.12 * agreement + 0.1 * c.popularity + 0.06 * freshness;
    // A remix, live take or karaoke cut only belongs next to another one like it.
    for (const v of variantsOf(c.title)) if (!currentVariants.has(v)) score -= v === 'remix' ? 0.12 : 0.25;

    const previous = best.get(key);
    if (!previous || score > previous.score) {
      best.set(key, { ...c, score, playable: c.playable ?? previous?.playable ?? null });
    } else if (!previous.playable && c.playable) {
      previous.playable = c.playable;
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

/** Order the best songs so the same artist never lands twice close together. */
export function diversify(scored: readonly Scored[], count: number, currentArtist: string | null): Scored[] {
  const pool = [...scored];
  const out: Scored[] = [];
  const perArtist = new Map<string, number>();
  let last = currentArtist ? artistKey(currentArtist) : '';

  while (out.length < count && pool.length > 0) {
    let bestIdx = -1;
    let bestValue = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const key = artistKey(pool[i]!.artist);
      const seen = perArtist.get(key) ?? 0;
      if (seen >= 2) continue;
      const value = pool[i]!.score - seen * 0.22 - (key === last ? 0.3 : 0);
      if (value > bestValue) {
        bestValue = value;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const [chosen] = pool.splice(bestIdx, 1);
    last = artistKey(chosen!.artist);
    perArtist.set(last, (perArtist.get(last) ?? 0) + 1);
    out.push(chosen!);
  }
  return out;
}

/** Best playable copy of a song, or null if nothing is clearly the same recording. */
export function bestMatch(
  wanted: { title: string; artist: string; durationSec: number | null },
  found: readonly UnifiedTrack[],
): UnifiedTrack | null {
  const wantedVariants = variantsOf(wanted.title);
  let best: UnifiedTrack | null = null;
  let bestScore = 0;
  for (const t of found) {
    if (isNotASong(t.title, t.durationSec)) continue;
    const title = similarity(baseTitle(wanted.title), baseTitle(t.title));
    const artist = Math.max(
      similarity(primaryArtist(wanted.artist), primaryArtist(t.artist)),
      ...t.artist.split(/,|&/).map((a) => similarity(primaryArtist(wanted.artist), a)),
    );
    if (title < 0.7 || artist < 0.5) continue;
    let score = title + artist;
    for (const v of variantsOf(t.title)) if (!wantedVariants.has(v)) score -= 0.6;
    if (wanted.durationSec && t.durationSec) {
      const off = Math.abs(wanted.durationSec - t.durationSec);
      if (off > 45) continue;
      score -= Math.min(0.4, off / 60);
    }
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return bestScore >= 1.1 ? best : null;
}

export interface RecoSources {
  /** Songs the current track's own source says go with it. */
  related(track: UnifiedTrack): Promise<UnifiedTrack[]>;
  /** Free-text search across the playable sources. */
  search(query: string): Promise<UnifiedTrack[]>;
}

export interface PickRequest {
  current: UnifiedTrack | null;
  queue: readonly UnifiedTrack[];
  history: readonly RoomHistoryEntry[];
  signals: readonly RoomSignal[];
  /** Display names of people connected right now. */
  present: readonly string[];
  /** Song keys already offered, so "Show others" moves on. */
  alreadyShown?: ReadonlySet<string>;
  count?: number;
  nowMs?: number;
}

const MATCH_TTL_MS = 12 * 60 * 60_000;

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

export class RecoEngine {
  private readonly matches = new Map<string, { track: UnifiedTrack | null; expiresAtMs: number }>();

  constructor(
    private readonly similar: SimilarMusic,
    private readonly sources: RecoSources,
  ) {}

  async pick(req: PickRequest): Promise<UnifiedTrack[]> {
    const now = req.nowMs ?? Date.now();
    const count = req.count ?? 8;
    const taste = buildTaste(req.signals, now);
    const seeds = pickSeeds(req.current, req.signals, taste, req.present);
    if (seeds.length === 0) return [];

    const gathered = await Promise.all([
      ...seeds.map((seed, i) => this.fromArtist(seed, i === 0 ? 7 : 4)),
      req.current ? this.fromSource(req.current) : Promise.resolve([]),
    ]);

    const scored = scoreCandidates(gathered.flat(), {
      taste,
      blocked: this.blockedSongs(req, now),
      presentCount: req.present.length,
      current: req.current,
    });
    // Ask for spares, because some songs will have no playable copy.
    const shortlist = diversify(scored, count * 2, req.current?.artist ?? null);

    const out: UnifiedTrack[] = [];
    for (let i = 0; i < shortlist.length && out.length < count; i += 4) {
      const resolved = await mapLimit(shortlist.slice(i, i + 4), 4, (c) => this.makePlayable(c));
      for (const track of resolved) {
        if (track && out.length < count && !out.some((t) => t.id === track.id)) out.push(track);
      }
    }
    return out;
  }

  private blockedSongs(req: PickRequest, now: number): Set<string> {
    const blocked = new Set<string>(req.alreadyShown ?? []);
    if (req.current) blocked.add(songKey(req.current.title, req.current.artist));
    for (const t of req.queue) blocked.add(songKey(t.title, t.artist));
    req.history.forEach((h, i) => {
      if (i < REPLAY_BLOCK_COUNT || now - h.playedAtMs < REPLAY_BLOCK_MS) {
        blocked.add(songKey(h.track.title, h.track.artist));
      }
    });
    for (const s of req.signals) {
      if (WEIGHT[s.kind] < 0) blocked.add(songKey(s.title, s.artist));
    }
    return blocked;
  }

  private async fromArtist(seed: Seed, relatedCount: number): Promise<Candidate[]> {
    const artist = await this.similar.findArtist(seed.artist);
    if (!artist) return [];
    const related = (await this.similar.relatedArtists(artist.id)).slice(0, relatedCount);
    const lists = await Promise.all([
      this.similar.topSongs(artist.id),
      ...related.map((r) => this.similar.topSongs(r.id)),
    ]);

    const out: Candidate[] = [];
    lists.forEach((songs, listIdx) => {
      const isSame = listIdx === 0;
      const closeness = isSame ? 0.72 : 1 - (listIdx - 1) * 0.07;
      const reason = isSame
        ? `More ${artist.name}`
        : seed.person
          ? `${seed.person} plays ${artist.name}`
          : `Goes with ${artist.name}`;
      songs.forEach((song, songIdx) => {
        out.push({
          title: song.title,
          artist: song.artist,
          durationSec: song.durationSec,
          relevance: Math.max(0, seed.weight * closeness - songIdx * 0.02),
          popularity: song.popularity,
          reason,
          playable: null,
        });
      });
    });
    return out;
  }

  private async fromSource(current: UnifiedTrack): Promise<Candidate[]> {
    const tracks = await this.sources.related(current).catch(() => []);
    return tracks.map((t, i) => ({
      title: t.title,
      artist: t.artist,
      durationSec: t.durationSec,
      relevance: Math.max(0.3, 0.9 - i * 0.05),
      popularity: 0.3,
      reason: `Goes with ${primaryArtist(current.artist)}`,
      playable: t,
    }));
  }

  private async makePlayable(c: Candidate): Promise<UnifiedTrack | null> {
    if (c.playable) return { ...c.playable, fromAutoplay: false, reason: c.reason };
    const key = songKey(c.title, c.artist);
    const cached = this.matches.get(key);
    let track = cached && cached.expiresAtMs > Date.now() ? cached.track : undefined;
    if (track === undefined) {
      const found = await this.sources.search(`${baseTitle(c.title)} ${primaryArtist(c.artist)}`).catch(() => []);
      track = bestMatch(c, found);
      if (this.matches.size > 2000) this.matches.clear();
      this.matches.set(key, { track, expiresAtMs: Date.now() + MATCH_TTL_MS });
    }
    return track ? { ...track, reason: c.reason } : null;
  }
}
