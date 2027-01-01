/** Text helpers for comparing song titles and artists across catalogs. */

/** Lowercase, strip accents and punctuation, keep letters and digits of every script. */
export function norm(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Title without bracketed credits ("feat. X", "From ...", "Official Video") or trailing tags. */
export function baseTitle(title: string): string {
  const stripped = title
    .replace(/\s*[([][^)\]]*\b(?:feat|ft|featuring|with|from|official|lyrics?|lyrical|audio|video|visuali[sz]er|remaster(?:ed)?|explicit|clean|hd|hq|4k)\b[^)\]]*[)\]]/gi, ' ')
    .replace(/\s+(?:feat|ft|featuring)\.?\s+.*$/i, ' ')
    .replace(/\s*\|.*$/, ' ')
    .replace(/\s+-\s+(?:topic|single|remaster(?:ed)?.*)$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped || title.trim();
}

/** First credited artist: "ODESZA, Zyra" -> "ODESZA". Keeps "&" because bands use it. */
export function primaryArtist(artist: string): string {
  return credits(artist)[0] ?? artist.trim();
}

/** Everyone credited, first name first: "A.R. Rahman, Sid Sriram" -> both. Keeps "&" because bands use it. */
export function credits(artist: string): string[] {
  return artist
    .split(/,|;|\s+(?:feat|ft|featuring)\.?\s+/i)
    .map((a) => a.replace(/\s+-\s+Topic$/i, '').replace(/^\s*(?:composer|lyricist)\s*:\s*/i, '').trim())
    .filter(Boolean);
}

/** True when the two have anyone in common. */
export function sharesArtist(a: string, b: string): boolean {
  const key = (x: string) => norm(x).replace(/ /g, '');
  const others = new Set(credits(b).map(key));
  return credits(a).some((x) => others.has(key(x)));
}

export function artistKey(artist: string): string {
  return norm(primaryArtist(artist));
}

/** Uploads often put the real artist in the title: "ODESZA - Say My Name (X Remix)" -> "ODESZA". */
export function titleArtist(title: string): string | null {
  const m = /^(.{2,60}?)\s+[-–—]\s+\S/.exec(title);
  const name = m?.[1]?.trim();
  return name && !/[([]/.test(name) ? primaryArtist(name) : null;
}

/** Same song on two catalogs gets the same key. */
export function songKey(title: string, artist: string): string {
  return `${norm(baseTitle(title))}::${artistKey(artist)}`;
}

/** Letters that differ between two words, giving up past the limit. */
function differsBy(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length]!;
}

/**
 * Same song under another spelling or version: "Rasathi Unna" and "Rasathi Unnai".
 * Indian titles are spelled by ear, so one letter off is normal.
 */
export function sameTitle(a: string, b: string): boolean {
  const x = norm(baseTitle(a)).replace(/ /g, '');
  const y = norm(baseTitle(b)).replace(/ /g, '');
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length >= 10 && long.startsWith(short)) return true;
  return short.length >= 9 && differsBy(x, y, 1) <= 1;
}

/** Word overlap between two strings, 0 to 1. */
export function similarity(a: string, b: string): number {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const wa = new Set(x.split(' '));
  const wb = new Set(y.split(' '));
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return (2 * shared) / (wa.size + wb.size);
}

const VARIANTS: [string, RegExp][] = [
  ['remix', /\b(?:remix|rmx|bootleg|mashup|flip|vip|rework)\b/i],
  ['live', /\b(?:live|concert|unplugged)\b/i],
  ['karaoke', /\b(?:karaoke|instrumental|backing track)\b/i],
  ['cover', /\b(?:cover|tribute|in the style of|reprise|recreated)\b/i],
  ['theme', /\b(?:theme|bgm|background score|original score|interlude)\b/i],
  ['altered', /\b(?:slowed|reverb|sped up|nightcore|8d|bass boosted|lo-?fi version)\b/i],
  ['mix', /\b(?:dj set|dj mix|mixtape|full album|jukebox|non-?stop|podcast|episode|showcase|megamix|compilation|mix\s*(?:vol|#|\d)|vol\.?\s*\d+|hours?\b.*\bmix)\b/i],
];

/** Names that only ever put out other people's songs. */
export function isCoverAct(artist: string): boolean {
  return /\b(?:karaoke|tribute|covers?|lullab(?:y|ies)|string quartet|geek music|piano (?:guys|dreamers|covers?)|8d)\b/i.test(artist);
}

/** Labels such as "remix" or "live" that make a track a different recording. */
export function variantsOf(title: string): Set<string> {
  const out = new Set<string>();
  for (const [name, re] of VARIANTS) if (re.test(title)) out.add(name);
  return out;
}

const MIN_SONG_SEC = 60;
const MAX_SONG_SEC = 12 * 60;

/** True for hour-long mixes, podcasts, jingles and titles that are only a number. */
export function isNotASong(title: string, durationSec: number | null): boolean {
  if (durationSec !== null && (durationSec < MIN_SONG_SEC || durationSec > MAX_SONG_SEC)) return true;
  if (!/\p{L}/u.test(title)) return true;
  return variantsOf(title).has('mix');
}
