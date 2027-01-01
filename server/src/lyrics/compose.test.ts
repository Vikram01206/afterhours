import { describe, expect, it } from 'vitest';
import { enrich, estimateWords, inEnglishLetters, plainText } from './compose.js';

const line = (text: string, begin = '00:10.000', end = '00:20.000') =>
  `<tt xmlns="http://www.w3.org/ns/ttml" itunes:timing="Line"><body><div><p begin="${begin}" end="${end}">${text}</p></div></body></tt>`;

describe('estimateWords', () => {
  it('gives longer words longer and leaves the pause after a line alone', () => {
    const [a, b] = estimateWords('va kalaimaane', 10_000, 40_000);
    expect(b!.endMs - b!.beginMs).toBeGreaterThan((a!.endMs - a!.beginMs) * 2);
    expect(b!.endMs).toBeLessThan(13_000);
  });
});

describe('enrich', () => {
  it('times each Tamil word and adds the English-letter line', () => {
    const { ttml, language, estimated } = enrich(line('முன்பே வா'));
    expect(language).toBe('ta');
    expect(estimated).toBe(true);
    expect(ttml.match(/<p[^>]*>.*<\/p>/)![0].match(/<span/g)).toHaveLength(2);
    expect(ttml).toContain('<text for="L1">');
    expect(ttml).toContain('>munbe<');
  });

  it('leaves real word timing untouched', () => {
    const words = line('<span begin="00:10.000" end="00:10.400">Hello</span> <span begin="00:10.400" end="00:11.000">you</span>');
    const out = enrich(words);
    expect(out.estimated).toBe(false);
    expect(out.ttml).toContain('end="00:10.400">Hello</span>');
    expect(out.ttml).not.toContain('transliteration');
  });
});

it('can swap to English letters only', () => {
  const out = inEnglishLetters(enrich(line('முன்பே வா & co')).ttml);
  expect(plainText(out)).toBe('munbe vaa & co');
});
