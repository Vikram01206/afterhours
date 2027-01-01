import { describe, expect, it } from 'vitest';
import { addAnchor, lyricTimeAt, songTimeAt } from './lyricLine.js';

describe('lining the words up', () => {
  it('leaves the words alone until somebody says otherwise', () => {
    expect(lyricTimeAt(5000, [])).toBe(5000);
  });

  it('moves everything by one tap', () => {
    const one = addAnchor([], { songMs: 42_000, lyricMs: 30_000 }, false);
    expect(lyricTimeAt(50_000, one)).toBe(38_000);
    expect(songTimeAt(38_000, one)).toBe(50_000);
    expect(addAnchor(one, { songMs: 60_000, lyricMs: 49_000 }, false)).toHaveLength(1);
  });

  it('stretches guessed words between taps, both ways', () => {
    let a = addAnchor([], { songMs: 20_000, lyricMs: 10_000 }, true);
    a = addAnchor(a, { songMs: 60_000, lyricMs: 30_000 }, true);
    expect(lyricTimeAt(40_000, a)).toBe(20_000);
    expect(songTimeAt(20_000, a)).toBe(40_000);
    expect(lyricTimeAt(70_000, a)).toBe(40_000);
  });

  it('drops taps that a newer one proves wrong, so time never runs backwards', () => {
    let a = addAnchor([], { songMs: 20_000, lyricMs: 40_000 }, true);
    a = addAnchor(a, { songMs: 30_000, lyricMs: 20_000 }, true);
    expect(a).toEqual([{ songMs: 30_000, lyricMs: 20_000 }]);
  });
});
