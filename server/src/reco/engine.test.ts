import { describe, expect, it } from 'vitest';
import type { UnifiedTrack } from '@afterhours/shared';
import { RecoEngine, bestMatch, buildTaste, diversify, fit, pickSeeds, scoreCandidates, type Candidate, type RoomSignal } from './engine.js';
import { ItunesSongFacts, languageOfTitle } from './facts.js';
import type { SimilarMusic } from './similar.js';
import { baseTitle, credits, isNotASong, sameTitle, sharesArtist, songKey } from './text.js';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60_000;

function track(title: string, artist: string, durationSec: number | null = 210): UnifiedTrack {
  return {
    id: `audius:${title}-${artist}`,
    source: 'audius',
    sourceTrackId: `${title}-${artist}`,
    title,
    artist,
    durationSec,
    artworkUrl: null,
    formatLabel: 'MP3',
  };
}

function signal(kind: RoomSignal['kind'], artist: string, person: string | null, ageMs = 0, title = 'Song'): RoomSignal {
  return { kind, artist, person, title, atMs: NOW - ageMs };
}

function candidate(title: string, artist: string, relevance: number): Candidate {
  return { title, artist, durationSec: 200, relevance, popularity: 0.5, reason: 'Goes with X', playable: null };
}

describe('text matching', () => {
  it('treats film credits and features as the same song', () => {
    expect(baseTitle('Magale (From "Baththa")')).toBe('Magale');
    expect(songKey('Say My Name (feat. Zyra)', 'ODESZA')).toBe(songKey('Say My Name', 'ODESZA, Zyra'));
  });

  it('keeps titles written in Tamil', () => {
    expect(songKey('கண்ணே கலைமானே', 'Ilaiyaraaja')).toContain('கண்ணே');
  });

  it('rejects mixes, hour-long uploads and number titles', () => {
    expect(isNotASong('Club Sounds Vol.17 (by Fer Bronckers)', 3529)).toBe(true);
    expect(isNotASong('Toxic Wraith ID Showcase 2025', 200)).toBe(true);
    expect(isNotASong('170629084', 307)).toBe(true);
    expect(isNotASong('A Moment Apart', 235)).toBe(false);
  });
});

describe('same song, other spelling', () => {
  it('joins spellings and versions of one song', () => {
    expect(sameTitle('Rasathi Unna', 'Rasathi Unnai')).toBe(true);
    expect(sameTitle('En Iniya Pon Nilave', 'En Iniya Pon Nilave Pon')).toBe(true);
    expect(sameTitle('Stay', 'Stan')).toBe(false);
    expect(sameTitle('Vaathi Coming', 'Vaathi Raid')).toBe(false);
  });

  it('reads everybody in the credits', () => {
    expect(credits('Composer: Ilaiyaraaja, Lyricist: Vaali')).toEqual(['Ilaiyaraaja', 'Vaali']);
    expect(sharesArtist('A.R. Rahman, Sid Sriram', 'Leon James, Sid Sriram')).toBe(true);
    expect(sharesArtist('A.R. Rahman', 'Leon James')).toBe(false);
  });
});

describe('language and era', () => {
  const apple = (songs: { trackName: string; primaryGenreName: string; releaseDate: string }[], artistName = 'Maestro') => {
    let asked = 0;
    const fetcher = (async () => {
      asked++;
      return new Response(JSON.stringify({ results: songs.map((s) => ({ ...s, artistName })) }));
    }) as unknown as typeof fetch;
    return { fetcher, count: () => asked };
  };
  const old = { trackName: 'Kanne Kalaimaane', primaryGenreName: 'Tamil', releaseDate: '1982-01-01' };

  it('takes the first year a song came out, and asks once per artist', async () => {
    const api = apple([{ ...old, releaseDate: '2015-01-01' }, old, { ...old, trackName: 'Nilaave Vaa', releaseDate: '1986-01-01' }]);
    const facts = new ItunesSongFacts(null, api.fetcher);
    expect(await facts.lookup('Kanne Kalaimaane', 'Maestro')).toEqual({ language: 'tamil', year: 1982 });
    // Spelled by ear, still the same song
    expect(await facts.lookup('Nilave Vaa', 'Maestro')).toEqual({ language: 'tamil', year: 1986 });
    expect(api.count()).toBe(1);
  });

  it('does not guess for someone who sings in many languages', async () => {
    const songs = ['Tamil', 'Telugu', 'Bollywood', 'Malayalam', 'Tamil'].map((primaryGenreName, i) => ({ trackName: `Song number ${'abcde'[i]}`, primaryGenreName, releaseDate: '2001-01-01' }));
    expect(await new ItunesSongFacts(null, apple(songs).fetcher).lookup('Something Else', 'Maestro')).toEqual({ language: null, year: null });
  });

  it('carries on without answers when Apple says no', async () => {
    const facts = new ItunesSongFacts(null, (async () => new Response('', { status: 403 })) as unknown as typeof fetch);
    expect(await facts.lookup('Anything', 'Maestro')).toEqual({ language: null, year: null });
  });

  it('reads the language from the title', () => {
    expect(languageOfTitle('Powerhouse (From "Coolie") (Tamil)')).toBe('tamil');
    expect(languageOfTitle('Hukum - Thalaivar Alappara - Telugu')).toBe('telugu');
    expect(languageOfTitle('கண்ணே கலைமானே')).toBe('tamil');
    expect(languageOfTitle('Blinding Lights')).toBeNull();
  });

  it('puts the wrong language well behind, and the same years ahead', () => {
    const now = { language: 'tamil', year: 1982 };
    expect(fit(now, { language: 'hindi', year: 1983 })).toBeLessThan(-0.4);
    expect(fit(now, { language: 'tamil', year: 1984 })).toBeGreaterThan(fit(now, { language: 'tamil', year: 2019 }));
    expect(fit(now, { language: null, year: null })).toBe(0);
  });
});

describe('taste and seeds', () => {
  it('fades old signals', () => {
    const taste = buildTaste([signal('queued', 'New', 'V'), signal('queued', 'Old', 'V', 28 * DAY)], NOW);
    expect(taste.get('new')!.score).toBeCloseTo(0.6, 2);
    expect(taste.get('old')!.score).toBeCloseTo(0.15, 2);
  });

  it('gives a quiet listener a turn even when someone else queues everything', () => {
    const signals = [
      ...['A', 'B', 'C', 'D', 'E'].map((a, i) => signal('queued', a, 'V', i * 1000)),
      signal('reacted', 'Quiet Pick', 'Meera', 60_000),
    ];
    const seeds = pickSeeds(track('Now', 'Current'), signals, buildTaste(signals, NOW), ['V', 'Meera'], 4);
    expect(seeds[0]!.artist).toBe('Current');
    expect(seeds.some((s) => s.artist === 'Quiet Pick' && s.person === 'Meera')).toBe(true);
  });

  it('follows the original artist of a remix', () => {
    const seeds = pickSeeds(track('Odesza - Say My Name (SENZA Remix)', 'SENZA'), [], new Map(), []);
    expect(seeds.map((s) => s.artist)).toEqual(['SENZA', 'Odesza']);
  });

  it('does not seed from an artist the room keeps skipping', () => {
    const signals = [signal('vote_skipped', 'Nope', null), signal('skipped', 'Nope', 'V')];
    expect(pickSeeds(track('x', 'Nope'), signals, buildTaste(signals, NOW), ['V'])).toHaveLength(0);
  });
});

describe('ranking', () => {
  const ctx = { taste: new Map(), blocked: new Set<string>(), presentCount: 2, current: track('Now', 'Current') };

  it('never repeats blocked songs', () => {
    const blocked = new Set([songKey('Heard It', 'X')]);
    expect(scoreCandidates([candidate('Heard It', 'X', 1)], { ...ctx, blocked })).toHaveLength(0);
  });

  it('puts originals ahead of karaoke and live cuts', () => {
    const out = scoreCandidates([candidate('Song (Karaoke)', 'X', 0.9), candidate('Other', 'Y', 0.8)], ctx);
    expect(out[0]!.title).toBe('Other');
  });

  it('spreads artists out', () => {
    const scored = scoreCandidates(
      [
        candidate('1', 'Same', 1), candidate('a', 'Same', 1), candidate('b', 'Same', 0.99), candidate('c', 'Same', 0.98),
        candidate('d', 'Else', 0.7), candidate('e', 'Third', 0.6),
      ],
      ctx,
    );
    const order = diversify(scored, 5, null).map((s) => s.artist);
    expect(order.filter((a) => a === 'Same')).toHaveLength(2);
    expect(order[0]).not.toBe(order[1]);
  });
});

describe('bestMatch', () => {
  const wanted = { title: 'Say My Name (feat. Zyra)', artist: 'ODESZA', durationSec: 263 };

  it('takes the original over a remix', () => {
    const got = bestMatch(wanted, [track('Say My Name (Remix)', 'ODESZA', 260), track('Say My Name', 'ODESZA', 263)]);
    expect(got?.title).toBe('Say My Name');
  });

  it('returns nothing rather than the wrong song', () => {
    expect(bestMatch(wanted, [track('Say My Name', "Destiny's Child", 271)])).toBeNull();
    expect(bestMatch(wanted, [track('Say My Name', 'ODESZA', 600)])).toBeNull();
  });
});

describe('RecoEngine', () => {
  const similar: SimilarMusic = {
    findArtist: async (name) => ({ id: name === 'Current' ? 1 : 2, name }),
    relatedArtists: async (id) => (id === 1 ? [{ id: 10, name: 'Neighbour' }, { id: 11, name: 'Cousin' }] : []),
    topSongs: async (id) =>
      [1, 2, 3].map((n) => ({
        title: `Hit ${'abc'[n - 1]} of ${id}`,
        artist: id === 1 ? 'Current' : id === 10 ? 'Neighbour' : id === 11 ? 'Cousin' : 'Someone',
        durationSec: 200,
        popularity: 0.6,
        artworkUrl: null,
      })),
  };
  const engine = new RecoEngine(similar, {
    related: async () => [track('Club Sounds Vol.17', 'DJ', 3529)],
    search: async (q) => {
      const m = /^(Hit \w of \d+) (.+)$/.exec(q);
      return m && m[2] !== 'Cousin' ? [track(m[1]!, m[2]!, 201)] : [];
    },
  });
  const base = { current: track('Now', 'Current'), queue: [], history: [], signals: [], present: ['V'] };

  it('returns only playable songs, each with a reason', async () => {
    const picks = await engine.pick(base);
    expect(picks.length).toBeGreaterThan(1);
    expect(picks.every((p) => p.reason)).toBe(true);
    expect(picks.some((p) => p.artist === 'Cousin' || p.artist === 'DJ')).toBe(false);
    expect(picks[0]!.reason).toBe('Goes with Current');
  });

  it('goes by the song, and lets lists that agree win', async () => {
    const yt = (title: string, artist: string, durationSec: number | null = 200): UnifiedTrack => ({ ...track(title, artist, durationSec), source: 'youtube', id: `yt:${title}`, sourceTrackId: title });
    const names = 'abcdefghijklm'.split('').map((l) => yt(`Neighbour song ${l.repeat(4)}`, `Singer ${l}`));
    const bySong = new RecoEngine(
      similar,
      {
        related: async () => [],
        search: async () => [],
        neighbours: async () => ({
          radio: [...names.slice(0, 6), yt('Hindi one', 'Kishore'), ...names.slice(6)],
          alike: [yt('Neighbour song ffff', 'Singer f', null)],
        }),
      },
      { lookup: async (title) => ({ language: title === 'Hindi one' ? 'hindi' : 'tamil', year: 1990 }) },
    );
    const picks = await bySong.pick({ ...base, current: yt('Now playing', 'Current') });
    expect(picks[0]!.title).toBe('Neighbour song ffff');
    expect(picks).toHaveLength(8);
    expect(picks.some((p) => p.title === 'Hindi one')).toBe(false);
    expect(picks.every((p) => p.durationSec)).toBe(true);
  });

  it('moves on when asked for other songs', async () => {
    const first = await engine.pick({ ...base, count: 2 });
    const shown = new Set(first.map((t) => songKey(t.title, t.artist)));
    const second = await engine.pick({ ...base, count: 2, alreadyShown: shown });
    expect(second.some((t) => shown.has(songKey(t.title, t.artist)))).toBe(false);
  });
});
