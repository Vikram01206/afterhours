/**
 * Indian scripts in everyday English letters, the way people type them to friends:
 * "முன்பே வா" becomes "munbe vaa", not "muṉpē vā".
 */

// ── Tamil ───────────────────────────────────────────────────────────────
// Tamil writes one letter for a hard and a soft sound (க is both k and g). Which one
// is meant depends on the letters beside it, so each letter looks at its neighbours.

const TA_VOWELS: Record<string, string> = {
  அ: 'a', ஆ: 'aa', இ: 'i', ஈ: 'ee', உ: 'u', ஊ: 'oo', எ: 'e', ஏ: 'e', ஐ: 'ai', ஒ: 'o', ஓ: 'o', ஔ: 'au',
};
const TA_SIGNS: Record<string, string> = {
  'ா': 'aa', 'ி': 'i', 'ீ': 'ee', 'ு': 'u', 'ூ': 'oo', 'ெ': 'e', 'ே': 'e', 'ை': 'ai', 'ொ': 'o', 'ோ': 'o', 'ௌ': 'au',
};
const TA_PLAIN: Record<string, string> = {
  ங: 'ng', ஞ: 'nj', ண: 'n', ந: 'n', ம: 'm', ய: 'y', ர: 'r', ல: 'l', வ: 'v', ழ: 'zh', ள: 'l', ன: 'n',
  ஜ: 'j', ஷ: 'sh', ஸ: 's', ஹ: 'h', ஶ: 'sh',
};
const PULLI = '்';
const NASAL = new Set(['ங', 'ஞ', 'ண', 'ந', 'ம', 'ன']);

function tamilStop(letter: string, before: string | null, doubledNext: boolean, closed: boolean, atStart: boolean): string {
  // `before` is the consonant this one is joined to, if any. A closed letter has no vowel
  // of its own and is always said hard: the ட் in காட்சி.
  const soft = !closed && (before !== null ? NASAL.has(before) || 'யரலவழள'.includes(before) : !atStart);
  switch (letter) {
    case 'க':
      return doubledNext || before === 'க' || !soft ? 'k' : 'g';
    case 'ச':
      if (doubledNext) return 'c';
      if (before === 'ச' || before === 'ட' || before === 'ற') return 'ch';
      return before === 'ஞ' ? 'j' : 's';
    case 'ட':
      return doubledNext || before === 'ட' || !soft ? 't' : 'd';
    case 'த':
      if (doubledNext) return 't';
      return before === 'த' || !soft ? 'th' : 'dh';
    case 'ப':
      return doubledNext || before === 'ப' || !soft ? 'p' : 'b';
    default:
      return letter;
  }
}

function tamilWord(word: string): string {
  const ch = [...word.normalize('NFC').replace(/ஸ்ரீ|ஶ்ரீ/g, '\u0001')];
  let out = '';
  for (let i = 0; i < ch.length; i++) {
    const c = ch[i]!;
    if (c === '\u0001') {
      out += 'sri';
      continue;
    }
    if (TA_VOWELS[c]) {
      out += TA_VOWELS[c];
      continue;
    }
    if (!/[\u0B95-\u0BB9]/.test(c)) {
      if (!TA_SIGNS[c] && c !== PULLI && c !== 'ஃ') out += c;
      continue;
    }
    const mark = ch[i + 1] ?? '';
    const bare = mark === PULLI;
    const nextLetter = bare ? (ch[i + 2] ?? '') : '';
    const before = ch[i - 1] === PULLI ? (ch[i - 2] ?? null) : null;
    const atStart = i === 0 || !/[\u0B80-\u0BFF]/.test(ch[i - 1]!);

    if (c === 'ற') {
      if (bare && nextLetter === 'ற') out += 't';
      else if (before === 'ன') out += 'dr';
      else out += 'r';
    } else if (c === 'ங' && bare && nextLetter === 'க') out += 'n';
    else if (c === 'ஞ' && bare && nextLetter === 'ச') out += 'n';
    else if (TA_PLAIN[c]) out += TA_PLAIN[c];
    else out += tamilStop(c, before, bare && nextLetter === c, bare, atStart);

    if (bare) i++;
    else if (TA_SIGNS[mark]) {
      out += TA_SIGNS[mark];
      i++;
    } else out += 'a';
  }
  return out;
}

// ── Hindi and its relatives ─────────────────────────────────────────────
// These alphabets sit in Unicode in the same order, so one table serves them all.

const VOWELS: Record<number, string> = {
  0x05: 'a', 0x06: 'aa', 0x07: 'i', 0x08: 'ee', 0x09: 'u', 0x0a: 'oo', 0x0b: 'ri', 0x0e: 'e', 0x0f: 'e', 0x10: 'ai', 0x12: 'o', 0x13: 'o', 0x14: 'au',
};
const SIGNS: Record<number, string> = {
  0x3e: 'aa', 0x3f: 'i', 0x40: 'ee', 0x41: 'u', 0x42: 'oo', 0x43: 'ri', 0x46: 'e', 0x47: 'e', 0x48: 'ai', 0x4a: 'o', 0x4b: 'o', 0x4c: 'au',
};
const CONSONANTS: Record<number, string> = {
  0x15: 'k', 0x16: 'kh', 0x17: 'g', 0x18: 'gh', 0x19: 'ng', 0x1a: 'ch', 0x1b: 'chh', 0x1c: 'j', 0x1d: 'jh', 0x1e: 'ny',
  0x1f: 't', 0x20: 'th', 0x21: 'd', 0x22: 'dh', 0x23: 'n', 0x24: 't', 0x25: 'th', 0x26: 'd', 0x27: 'dh', 0x28: 'n', 0x29: 'n',
  0x2a: 'p', 0x2b: 'ph', 0x2c: 'b', 0x2d: 'bh', 0x2e: 'm', 0x2f: 'y', 0x30: 'r', 0x31: 'r', 0x32: 'l', 0x33: 'l', 0x34: 'zh',
  0x35: 'v', 0x36: 'sh', 0x37: 'sh', 0x38: 's', 0x39: 'h',
  0x58: 'q', 0x59: 'kh', 0x5a: 'gh', 0x5b: 'z', 0x5c: 'r', 0x5d: 'rh', 0x5e: 'f', 0x5f: 'y',
};
const DOTTED: Record<number, string> = { 0x15: 'q', 0x1c: 'z', 0x21: 'r', 0x22: 'rh', 0x2b: 'f' };
const SOUTHERN: Record<number, string> = { 0x24: 'th', 0x26: 'dh' };

interface Piece {
  consonant: string;
  vowel: string;
  /** True when the vowel is only implied by the script and may be silent. */
  implied: boolean;
}

function indicWord(word: string, base: number, dropsSilentA: boolean): string {
  const pieces: Piece[] = [];
  const codes = [...word.normalize('NFC')].map((c) => c.codePointAt(0)!);
  for (let i = 0; i < codes.length; i++) {
    const off = codes[i]! - base;
    const last = pieces[pieces.length - 1];
    if (off < 0 || off > 0x7f) {
      if (codes[i] !== 0x200c && codes[i] !== 0x200d) pieces.push({ consonant: String.fromCodePoint(codes[i]!), vowel: '', implied: false });
    } else if (VOWELS[off]) pieces.push({ consonant: '', vowel: VOWELS[off], implied: false });
    else if (CONSONANTS[off]) {
      const dotted = codes[i + 1] === base + 0x3c;
      const letter = (dotted && DOTTED[off]) || (!dropsSilentA && SOUTHERN[off]) || CONSONANTS[off];
      if (dotted) i++;
      pieces.push({ consonant: letter, vowel: 'a', implied: true });
    } else if (SIGNS[off] && last) {
      last.vowel = SIGNS[off];
      last.implied = false;
    } else if (off === 0x4d && last) {
      last.vowel = '';
      last.implied = false;
    } else if (off === 0x01 || off === 0x02 || off === 0x70) {
      pieces.push({ consonant: 'n', vowel: '', implied: false });
    } else if (off === 0x03) pieces.push({ consonant: 'h', vowel: '', implied: false });
  }
  if (dropsSilentA && pieces.length > 1) {
    const end = pieces[pieces.length - 1]!;
    if (end.implied) end.vowel = '';
    // "apane" is said "apne": an implied a between two voiced syllables goes quiet.
    for (let i = pieces.length - 2; i > 0; i--) {
      const here = pieces[i]!;
      if (here.implied && pieces[i - 1]!.vowel && pieces[i + 1]!.vowel && pieces[i + 1]!.consonant) here.vowel = '';
    }
  }
  return pieces.map((p) => p.consonant + p.vowel).join('');
}

const SCRIPTS: { lang: string; base: number; dropsSilentA: boolean }[] = [
  { lang: 'hi', base: 0x0900, dropsSilentA: true },
  { lang: 'bn', base: 0x0980, dropsSilentA: true },
  { lang: 'pa', base: 0x0a00, dropsSilentA: true },
  { lang: 'gu', base: 0x0a80, dropsSilentA: true },
  { lang: 'ta', base: 0x0b80, dropsSilentA: false },
  { lang: 'te', base: 0x0c00, dropsSilentA: false },
  { lang: 'kn', base: 0x0c80, dropsSilentA: false },
  { lang: 'ml', base: 0x0d00, dropsSilentA: false },
];

/** The Indian language most of this text is written in, or null for anything else. */
export function indicLanguage(text: string): string | null {
  let best: string | null = null;
  let most = 0;
  for (const { lang, base } of SCRIPTS) {
    let n = 0;
    for (const c of text) {
      const code = c.codePointAt(0)!;
      if (code >= base && code < base + 0x80) n++;
    }
    if (n > most) {
      most = n;
      best = lang;
    }
  }
  const letters = (text.match(/\p{L}|\p{M}/gu) ?? []).length;
  return most > 0 && most >= letters * 0.35 ? best : null;
}

export function romanise(text: string): string {
  return text
    .split(/(\s+)/)
    .map((word) => {
      const script = SCRIPTS.find(({ base }) => [...word].some((c) => c.codePointAt(0)! >= base && c.codePointAt(0)! < base + 0x80));
      if (!script) return word;
      return script.lang === 'ta' ? tamilWord(word) : indicWord(word, script.base, script.dropsSilentA);
    })
    .join('');
}

/** Roughly how many beats a word takes to sing. */
export function syllables(word: string): number {
  const latin = indicLanguage(word) ? romanise(word) : word;
  return Math.max(1, (latin.toLowerCase().match(/[aeiouy\u00c0-\u024f]+/g) ?? []).length);
}
