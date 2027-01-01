import { describe, expect, it } from 'vitest';
import { guessLines } from './service.js';

describe('words nobody has timed', () => {
  it('spreads them over the song, longer lines for longer', () => {
    const out = guessLines('one two\n\none two three four five six seven eight\nend', 200);
    const at = [...out.matchAll(/begin="([\d:.]+)" end="([\d:.]+)"/g)].map((m) => [m[1]!, m[2]!].map((t) => t.split(':').reduce((n, p) => n * 60 + Number(p), 0)));
    expect(at).toHaveLength(3);
    expect(at[0]![0]).toBeCloseTo(16, 0);
    expect(at[2]![1]).toBeLessThanOrEqual(200);
    expect(at[1]![1]! - at[1]![0]!).toBeGreaterThan(at[0]![1]! - at[0]![0]!);
    expect(at[1]![0]).toBeGreaterThan(at[0]![1]!);
  });
});
