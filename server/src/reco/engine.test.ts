import { describe, expect, it } from 'vitest';
import type { UnifiedTrack } from '@afterhours/shared';
import { RecoEngine, bestMatch, buildTaste, diversify, pickSeeds, scoreCandidates, type Candidate, type RoomSignal } from './engine.js';
import type { SimilarMusic } from './similar.js';
import { baseTitle, isNotASong, songKey } from './text.js';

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

  it('moves on when asked for other songs', async () => {
    const first = await engine.pick({ ...base, count: 2 });
    const shown = new Set(first.map((t) => songKey(t.title, t.artist)));
    const second = await engine.pick({ ...base, count: 2, alreadyShown: shown });
    expect(second.some((t) => shown.has(songKey(t.title, t.artist)))).toBe(false);
  });
});
