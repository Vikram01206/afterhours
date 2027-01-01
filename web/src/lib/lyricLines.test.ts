import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keepLine, keptLine } from './lyricLines';

describe('lyrics lined up on this device', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  });

  it('remembers each song and source, and forgets when asked', () => {
    keepLine('yt:a', 'lrclib', [{ songMs: 1000, lyricMs: 500 }]);
    expect(keptLine('yt:a', 'lrclib')).toEqual([{ songMs: 1000, lyricMs: 500 }]);
    expect(keptLine('yt:a', 'kugou')).toEqual([]);
    keepLine('yt:a', 'lrclib', []);
    expect(keptLine('yt:a', 'lrclib')).toEqual([]);
  });

  it('keeps the 200 newest songs', () => {
    for (let i = 0; i < 230; i++) keepLine(`yt:${i}`, 's', [{ songMs: i, lyricMs: i }]);
    expect(keptLine('yt:10', 's')).toEqual([]);
    expect(keptLine('yt:229', 's')).toHaveLength(1);
  });
});
