import type { UnifiedTrack } from './types.js';

const clean = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

/** The name of the song itself: no brackets, and nothing after a bar. */
const coreTitle = (title: string) => {
  const core = title.replace(/[([][^)\]]*[)\]]/g, ' ').replace(/\s*\|.*$/, ' ').trim();
  return clean(core || title);
};

/** Versions that are a different recording, whatever the title says. */
const VERSIONS = /\b(?:live|karaoke|instrumental|cover|slowed|reverb|sped|nightcore|8d|remix|reprise|acoustic)\b/gi;
const versions = (title: string) => new Set((title.match(VERSIONS) ?? []).map((v) => v.toLowerCase()));

const MAX_GAP_SEC = 15;

type Named = Pick<UnifiedTrack, 'id' | 'title' | 'artist' | 'album' | 'durationSec'>;

/**
 * How sure we are that one track is another copy of the same recording, or 0 when it is not.
 * Ordinary uploads put everything in the title ("Soda Pop | Funny Indian Remix | Vindaloo Singh"),
 * so the song's own name has to be in there, along with the artist or the exact length.
 */
export function copyScore(wanted: Named, other: Named): number {
  if (wanted.id === other.id) return 0;
  // A film dubbed into another language has the same songs at the same length, on another album.
  const [from, on] = [coreTitle(wanted.album ?? ''), coreTitle(other.album ?? '')];
  if (from.length > 0 && on.length > 0 && !from.some((w) => on.includes(w))) return 0;
  const name = coreTitle(wanted.title);
  const there = new Set([...clean(other.title)]);
  if (name.length === 0 || !name.every((w) => there.has(w))) return 0;

  const gap = wanted.durationSec && other.durationSec ? Math.abs(wanted.durationSec - other.durationSec) : null;
  if (gap !== null && gap > MAX_GAP_SEC) return 0;

  const artist = clean(wanted.artist.split(/,|&/)[0] ?? '');
  const credits = new Set([...clean(other.artist), ...there]);
  const byThem = artist.length > 0 && artist.every((w) => credits.has(w));
  // Without the artist, only a name of some length at exactly the same length will do.
  if (!byThem && !(name.length >= 2 && gap !== null && gap <= 2)) return 0;

  const mine = versions(wanted.title);
  const theirs = versions(other.title);
  const odd = [...mine].filter((v) => !theirs.has(v)).length + [...theirs].filter((v) => !mine.has(v)).length;
  const all = clean(wanted.title);
  const shared = all.filter((w) => there.has(w)).length / all.length;
  return Math.max(0.01, 1 + (byThem ? 1 : 0) + shared + (gap === null ? 0 : 1 - gap / MAX_GAP_SEC) - odd * 0.9);
}

/** Every likely copy, best first. */
export function copiesOf<T extends UnifiedTrack>(wanted: UnifiedTrack, found: readonly T[]): T[] {
  return found
    .map((t) => ({ t, score: copyScore(wanted, t) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.t);
}
