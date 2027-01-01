import { baseTitle, credits, norm, sameTitle } from './text.js';

/** What we can find out about a song without hearing it. */
export interface SongFacts {
  /** "tamil", "hindi", "western"... or null when nobody says. */
  language: string | null;
  year: number | null;
}

export interface SongFactSource {
  lookup(title: string, artist: string): Promise<SongFacts>;
}

/** Somewhere to keep answers between restarts. */
export interface FactStore {
  getArtistFacts(key: string, maxAgeMs: number): string | null;
  saveArtistFacts(key: string, json: string): void;
}

const LANGUAGE_BY_GENRE: [RegExp, string][] = [
  [/^tamil/i, 'tamil'],
  [/^telugu/i, 'telugu'],
  [/^malayalam/i, 'malayalam'],
  [/^kannada/i, 'kannada'],
  [/^(bollywood|hindi|ghazals?)/i, 'hindi'],
  [/^punjabi/i, 'punjabi'],
  [/^bengali/i, 'bengali'],
  [/^marathi/i, 'marathi'],
  [/^(k-pop|korean)/i, 'korean'],
  [/^(j-pop|anime|japanese|kayokyoku|enka)/i, 'japanese'],
  [/^(latin|pop latino|urbano latino|reggaeton|m[uú]sica)/i, 'spanish'],
  [/^(pop|rock|r&b|soul|hip-hop|rap|dance|electronic|alternative|country|singer|house|techno|metal|hard rock|indie|funk|disco|blues|folk|reggae|punk)/i, 'western'],
];

export function languageOfGenre(genre: string | undefined): string | null {
  return (genre && LANGUAGE_BY_GENRE.find(([re]) => re.test(genre))?.[1]) || null;
}

const SCRIPTS: [RegExp, string][] = [
  [/\p{Script=Tamil}/u, 'tamil'],
  [/\p{Script=Telugu}/u, 'telugu'],
  [/\p{Script=Malayalam}/u, 'malayalam'],
  [/\p{Script=Kannada}/u, 'kannada'],
  [/\p{Script=Devanagari}/u, 'hindi'],
  [/\p{Script=Gurmukhi}/u, 'punjabi'],
  [/\p{Script=Bengali}/u, 'bengali'],
  [/\p{Script=Hangul}/u, 'korean'],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, 'japanese'],
];
const TAG = /[([\-–]\s*(?:from\s+[^()]*\()?\s*(tamil|telugu|malayalam|kannada|hindi|punjabi|bengali|marathi)\b/i;

/** The language a title gives away, by its letters or a "(Tamil)" tag. */
export function languageOfTitle(title: string): string | null {
  return TAG.exec(title)?.[1]?.toLowerCase() ?? SCRIPTS.find(([re]) => re.test(title))?.[1] ?? null;
}

interface ArtistFacts {
  /** Title, language and first year of each song found. */
  songs: [string, string | null, number | null][];
}

interface ItunesSong {
  trackName?: string;
  artistName?: string;
  primaryGenreName?: string;
  releaseDate?: string;
}

const KEEP_MS = 60 * 24 * 60 * 60_000;
const MISS_MS = 30 * 60_000;
/** Apple allows about 20 a minute, so stay under it. */
const MAX_PER_MINUTE = 16;
const MAX_IN_MEMORY = 600;
const MAX_WAITING = 60;

/**
 * Language and year from Apple's public search. It is asked once per artist rather than
 * once per song: one answer covers up to 200 songs, and tells us what they mostly sing in.
 */
export class ItunesSongFacts implements SongFactSource {
  private readonly artists = new Map<string, { facts: ArtistFacts | null; untilMs: number }>();
  private readonly inflight = new Map<string, Promise<ArtistFacts | null>>();
  private asked: number[] = [];
  private restUntilMs = 0;
  /** Artists there was no room to ask about. They are looked up later, ready for next time. */
  private readonly waiting = new Map<string, string>();
  private catchUp: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly store: FactStore | null = null,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async lookup(title: string, artist: string): Promise<SongFacts> {
    const told = languageOfTitle(title);
    const names = credits(artist).slice(0, 3);
    let usual: string | null = null;
    for (const [i, name] of names.entries()) {
      // A third name rarely knows more, so only ask when nothing has been found yet.
      if (i === 2 && usual) break;
      const facts = await this.artist(name);
      if (!facts) continue;
      const hits = facts.songs.filter(([t]) => sameTitle(t, title));
      const exact = hits.find(([t]) => norm(baseTitle(t)) === norm(baseTitle(title)));
      if (hits.length > 0) {
        const years = hits.map(([, , y]) => y).filter((y): y is number => y !== null);
        return {
          language: told ?? exact?.[1] ?? hits.find(([, l]) => l)?.[1] ?? mostly(facts),
          year: years.length > 0 ? Math.min(...years) : null,
        };
      }
      usual ??= mostly(facts);
    }
    return { language: told ?? usual, year: null };
  }

  private async artist(name: string): Promise<ArtistFacts | null> {
    const key = norm(name).replace(/ /g, '');
    if (!key) return null;
    const kept = this.artists.get(key);
    if (kept && kept.untilMs > Date.now()) return kept.facts;
    const saved = this.store?.getArtistFacts(key, KEEP_MS);
    if (saved) {
      const facts = JSON.parse(saved) as ArtistFacts;
      this.keep(key, facts, KEEP_MS);
      return facts;
    }
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const run = this.ask(name, key).finally(() => this.inflight.delete(key));
    this.inflight.set(key, run);
    return run;
  }

  private keep(key: string, facts: ArtistFacts | null, ms: number): void {
    if (this.artists.size >= MAX_IN_MEMORY) {
      const oldest = this.artists.keys().next().value;
      if (oldest !== undefined) this.artists.delete(oldest);
    }
    this.artists.set(key, { facts, untilMs: Date.now() + ms });
  }

  private scheduleCatchUp(): void {
    if (this.catchUp || this.waiting.size === 0) return;
    this.catchUp = setTimeout(() => {
      this.catchUp = null;
      const now = Date.now();
      // Leave most of the minute for rooms that are waiting right now.
      const free = now >= this.restUntilMs && this.asked.filter((t) => now - t < 60_000).length < MAX_PER_MINUTE / 2;
      const next = free ? this.waiting.entries().next().value : undefined;
      if (next) {
        this.waiting.delete(next[0]);
        void this.artist(next[1]).finally(() => this.scheduleCatchUp());
      } else this.scheduleCatchUp();
    }, 5000);
    this.catchUp.unref?.();
  }

  private async ask(name: string, key: string): Promise<ArtistFacts | null> {
    const now = Date.now();
    this.asked = this.asked.filter((t) => now - t < 60_000);
    // Over the limit we simply do not know, and the song is judged without it.
    if (now < this.restUntilMs || this.asked.length >= MAX_PER_MINUTE) {
      if (this.waiting.size < MAX_WAITING) this.waiting.set(key, name);
      this.scheduleCatchUp();
      return null;
    }
    this.waiting.delete(key);
    this.asked.push(now);
    try {
      const url = new URL('https://itunes.apple.com/search');
      for (const [k, v] of Object.entries({ term: name, country: 'IN', media: 'music', entity: 'song', attribute: 'artistTerm', limit: '200' })) {
        url.searchParams.set(k, v);
      }
      const res = await this.fetcher(url, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) {
        this.restUntilMs = now + 60_000;
        return null;
      }
      const body = (await res.json()) as { results?: ItunesSong[] };
      const songs = (body.results ?? [])
        .filter((r) => r.trackName && credits(r.artistName ?? '').concat((r.artistName ?? '').split(/&|,/)).some((a) => norm(a).replace(/ /g, '') === key))
        .map((r): ArtistFacts['songs'][number] => {
          const year = Number(r.releaseDate?.slice(0, 4));
          return [baseTitle(r.trackName!).slice(0, 80), languageOfTitle(r.trackName!) ?? languageOfGenre(r.primaryGenreName), year > 1900 ? year : null];
        });
      const facts = songs.length > 0 ? { songs } : null;
      this.keep(key, facts, facts ? KEEP_MS : MISS_MS);
      if (facts) this.store?.saveArtistFacts(key, JSON.stringify(facts));
      return facts;
    } catch {
      this.keep(key, null, 60_000);
      return null;
    }
  }
}

/** The language nearly all of someone's songs are in, or null when they sing in several. */
function mostly(facts: ArtistFacts): string | null {
  const counts = new Map<string, number>();
  let known = 0;
  for (const [, language] of facts.songs) {
    if (!language) continue;
    known++;
    counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  return top && known >= 4 && top[1] / known >= 0.8 ? top[0] : null;
}
