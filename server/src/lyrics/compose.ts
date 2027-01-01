import { indicLanguage, romanise, syllables } from './romanise.js';

/** Turns whatever a lyrics source returned into the word-by-word form the player draws. */

const toMs = (t: string): number => {
  const parts = t.replace(/s$/, '').split(':').map(Number);
  return Math.round(parts.reduce((sum, p) => sum * 60 + (Number.isFinite(p) ? p : 0), 0) * 1000);
};
const toTime = (ms: number): string => {
  const t = Math.max(0, Math.round(ms));
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(t / 60_000))}:${pad(Math.floor((t % 60_000) / 1000))}.${pad(t % 1000, 3)}`;
};
const decode = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&');
const encode = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function plainText(ttml: string): string {
  return decode(ttml.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

interface Word {
  beginMs: number;
  endMs: number;
  text: string;
}

/** Nobody holds a plain word longer than this, so a long gap after a line stays a gap. */
const SLOWEST_BEAT_MS = 330;

/** Share a line's time between its words by how long each takes to sing. */
export function estimateWords(text: string, beginMs: number, endMs: number): Word[] {
  const words = text.split(/\s+/).filter(Boolean);
  const beats = words.map(syllables);
  const total = beats.reduce((a, b) => a + b, 0);
  if (total === 0) return [];
  const span = Math.min((endMs - beginMs) * 0.95, total * SLOWEST_BEAT_MS + 200);
  let at = beginMs;
  return words.map((word, i) => {
    const start = at;
    at += (span * beats[i]!) / total;
    return { beginMs: Math.round(start), endMs: Math.round(at), text: word };
  });
}

/**
 * Add what a source left out: word timing where there is only line timing, and a
 * second line in English letters where the words are in an Indian script.
 */
export function enrich(ttml: string): { ttml: string; language: string | null; estimated: boolean } {
  const language = indicLanguage(plainText(ttml));
  const second: string[] = [];
  let estimated = false;
  let n = 0;

  let out = ttml.replace(/<p\b([^>]*)>([\s\S]*?)<\/p>/g, (whole, attrs: string, inner: string) => {
    n++;
    const key = /itunes:key="([^"]+)"/.exec(attrs)?.[1] ?? `L${n}`;
    const begin = /\bbegin="([^"]+)"/.exec(attrs)?.[1];
    const end = /\bend="([^"]+)"/.exec(attrs)?.[1];
    const keyed = attrs.includes('itunes:key=') ? attrs : `${attrs} itunes:key="${key}"`;
    if (!begin || !end) return whole;

    let words: Word[] = [];
    let body = inner;
    for (const m of inner.matchAll(/<span\b[^>]*\bbegin="([^"]+)"[^>]*\bend="([^"]+)"[^>]*>([^<]*)<\/span>(\s*)/g)) {
      if (m[3]!.trim()) words.push({ beginMs: toMs(m[1]!), endMs: toMs(m[2]!), text: decode(m[3]!) + (m[4] ? ' ' : '') });
    }
    if (words.length === 0) {
      const text = decode(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (!text) return whole;
      words = estimateWords(text, toMs(begin), toMs(end)).map((w) => ({ ...w, text: `${w.text} ` }));
      estimated = true;
      body = words
        .map((w) => `<span begin="${toTime(w.beginMs)}" end="${toTime(w.endMs)}">${encode(w.text.trim())}</span>`)
        .join(' ');
    }
    if (language && indicLanguage(words.map((w) => w.text).join(''))) {
      second.push(
        `<text for="${key}">${words
          // Kept just inside each word, so it pairs with that word and not its neighbour
          .map((w) => `<span begin="${toTime(w.beginMs + 4)}" end="${toTime(Math.max(w.beginMs + 8, w.endMs - 4))}">${encode(romanise(w.text.trim()))}</span>`)
          .join(' ')}</text>`,
      );
    }
    return `<p${keyed}>${body}</p>`;
  });

  if (estimated) out = out.replace(/itunes:timing="Line"/, 'itunes:timing="Word"');
  if (second.length > 0 && !/<transliteration\b/.test(out)) {
    const block = `<transliterations><transliteration xml:lang="${language}-Latn">${second.join('')}</transliteration></transliterations>`;
    out = out.includes('</head>')
      ? out.replace('</head>', `<metadata><iTunesMetadata xmlns="http://music.apple.com/lyric-ttml-internal">${block}</iTunesMetadata></metadata></head>`)
      : out.replace(/(<tt\b[^>]*>)/, `$1<head><metadata><iTunesMetadata xmlns="http://music.apple.com/lyric-ttml-internal">${block}</iTunesMetadata></metadata></head>`);
  }
  if (language && !/<tt\b[^>]*xml:lang=/.test(out)) out = out.replace(/<tt\b/, `<tt xml:lang="${language}"`);
  return { ttml: out, language, estimated };
}

/** The same lyrics with the English-letter line as the only line. */
export function inEnglishLetters(ttml: string): string {
  return ttml
    .replace(/<transliterations>[\s\S]*?<\/transliterations>/, '')
    .replace(/xml:lang="(\w+)"/, 'xml:lang="$1-Latn"')
    .replace(/>([^<]+)</g, (_, text: string) => `>${encode(romanise(decode(text)))}<`);
}
