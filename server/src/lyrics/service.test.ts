import { describe, expect, it } from 'vitest';
import { isSameSong } from './service.js';

describe('isSameSong', () => {
  const awake = { title: 'Awake', artists: ['Tycho'], duration: 283 };
  const munbe = { title: 'Munbe Vaa', artists: ['Naresh Iyer', 'Shreya Ghoshal'], duration: 358 };

  it('refuses a different song by the same artist', () => {
    expect(isSameSong({ title: 'See (Beacon Remix)', artist: 'Tycho, Beacon' }, awake)).toBe(false);
  });

  it('refuses the same title by somebody else, or a much shorter cut', () => {
    expect(isSameSong({ title: 'Awake', artist: 'Kaivon', duration: 254 }, awake)).toBe(false);
    expect(isSameSong({ title: 'Munbe Vaa', artist: 'Naresh Iyer', duration: 173 }, munbe)).toBe(false);
  });

  it('accepts film songs credited to the composer instead of the singers', () => {
    expect(isSameSong({ title: 'Munbe Vaa', artist: 'A.R. Rahman', duration: 357 }, munbe)).toBe(true);
    expect(isSameSong({ title: 'Munbe Vaa', artist: 'A.R. Rahman, Shreya Ghoshal, Naresh Iyer' }, munbe)).toBe(true);
  });

  it('recognises the title in Tamil script', () => {
    expect(isSameSong({ title: 'முன்பே வா', artist: 'Naresh Iyer', duration: 358 }, munbe)).toBe(true);
  });
});
