import type { LyricsPayload } from '@afterhours/shared';
import type { RoomStore } from '../db/store.js';
import { baseTitle, norm, primaryArtist, similarity } from '../reco/text.js';
import { enrich, inEnglishLetters, plainText } from './compose.js';
import { indicLanguage, romanise, syllables } from './romanise.js';

/**
 * Server-side lyrics race modeled on BitChord's app/src/lyrics/ architecture.
 * Solves browser CORS restrictions for KuGou, Genius, and boidu.dev without an extension.
 * Returns raw Apple TTML when available, or constructs clean TTML from synced LRC so
 * @uimaxbai/am-lyrics renders everything uniformly.
 */
const CACHE_TTL_MS = 12 * 60 * 60_000;
const FETCH_TIMEOUT_MS = 5000;
/** Once something usable is in, how long the slower sources get to beat it. */
const GOOD_ENOUGH_MS = 1600;

interface Wanted {
  title: string;
  artists: string[];
  duration: number | null;
}

/** An answer, and how much longer or shorter its recording is than ours. */
type Found = LyricsPayload & { gapSec?: number | null };

const gapOf = (got: number | undefined, want: Wanted): number | null => (got && want.duration ? Math.abs(got - want.duration) : null);

const LANGUAGE_TAG = /\s+-\s+(?:tamil|hindi|telugu|malayalam|kannada|english|punjabi|bengali)(?:\s+version)?\s*$/i;

/** Whether a source's answer is the song that was asked for. Missing details are given the benefit of the doubt. */
export function isSameSong(got: { title?: string; artist?: string; duration?: number }, want: Wanted): boolean {
  const close = want.duration && got.duration ? Math.abs(got.duration - want.duration) : null;
  if (close !== null && close > 12) return false;
  let title = 1;
  if (got.title) {
    // A title in Tamil script has to be compared by sound with one typed in English letters.
    const a = norm(romanise(baseTitle(got.title)));
    const b = norm(romanise(baseTitle(want.title)));
    const squeeze = (s: string) => s.replace(/(.)\1+/g, '$1').replace(/[h\s]/g, '');
    title = squeeze(a) === squeeze(b) ? 1 : Math.max(similarity(a, b), a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a)) ? 0.8 : 0);
  }
  if (title < 0.6) return false;
  if (!got.artist || want.artists.length === 0) return true;
  const sung = romanise(got.artist);
  const artist = Math.max(
    ...want.artists.flatMap((w) => sung.split(/,|&|\/|;| x | feat\.? /i).map((g) => similarity(w, g))),
  );
  // Film songs are credited to the composer in one place and the singers in another.
  return artist >= 0.5 || (title >= 0.95 && close !== null && close <= 3);
}

const CREDITS = [
  /\s*[([]\s*(feat|ft|featuring|with)\b[^)\]]*[)\]]/gi,
  /\s+(feat|ft|featuring)\.?\s+.*$/gi,
  /\s*[([]\s*(official\s*)?(music\s*)?(video|audio|visuali[sz]er|lyrics?\s*video|lyrics?|m\/?v|hd|hq|4k|full\s*song)\s*[)\]]/gi,
  /\s*[([]\s*official\s*[)\]]/gi,
];

function cleanTitle(title: string): string {
  let out = title;
  for (const re of CREDITS) out = out.replace(re, ' ');
  return out.replace(/\s+/g, ' ').trim().replace(/[,\-–—]+$/, '').trim() || title.trim();
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function msToTtmlTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(clamped / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const frac = clamped % 1000;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}.${pad3(frac)}` : `${pad2(m)}:${pad2(s)}.${pad3(frac)}`;
}

function parseLrcToTtml(lrc: string): { ttml: string; wordSynced: boolean } | null {
  interface ParsedLine {
    beginMs: number;
    endMs: number;
    text: string;
    words?: { beginMs: number; endMs: number; text: string }[];
  }
  const lines: ParsedLine[] = [];
  const enhancedRe = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>([^<]*)/g;

  for (const rawLine of lrc.split(/\r?\n/)) {
    const tagMatch = /^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\](.*)$/.exec(rawLine.trim());
    if (!tagMatch) continue;
    const min = Number(tagMatch[1]);
    const sec = Number(tagMatch[2]);
    const fracRaw = tagMatch[3] ?? '0';
    const fracMs = fracRaw.length === 1 ? Number(fracRaw) * 100 : fracRaw.length === 2 ? Number(fracRaw) * 10 : Number(fracRaw);
    const beginMs = min * 60_000 + sec * 1000 + fracMs;
    const rest = (tagMatch[4] ?? '').trim();
    if (!rest) continue;

    // Check for enhanced word-level timestamps: <mm:ss.xx>word
    enhancedRe.lastIndex = 0;
    const wordMatches: { beginMs: number; text: string }[] = [];
    let m: RegExpExecArray | null;
    while ((m = enhancedRe.exec(rest)) !== null) {
      const wm = Number(m[1]);
      const ws = Number(m[2]);
      const wf = m[3] ?? '0';
      const wFracMs = wf.length === 1 ? Number(wf) * 100 : wf.length === 2 ? Number(wf) * 10 : Number(wf);
      const wt = (m[4] ?? '').trim();
      if (wt) wordMatches.push({ beginMs: wm * 60_000 + ws * 1000 + wFracMs, text: wt });
    }

    if (wordMatches.length >= 2) {
      const words = wordMatches.map((w, idx) => ({
        beginMs: w.beginMs,
        endMs: wordMatches[idx + 1]?.beginMs ?? w.beginMs + 450,
        text: w.text,
      }));
      lines.push({
        beginMs,
        endMs: words[words.length - 1]!.endMs,
        text: words.map((w) => w.text).join(' '),
        words,
      });
    } else {
      lines.push({ beginMs, endMs: beginMs + 4000, text: rest });
    }
  }

  if (!lines.length) return null;
  lines.sort((a, b) => a.beginMs - b.beginMs);
  for (let i = 0; i < lines.length - 1; i++) {
    const nextBegin = lines[i + 1]!.beginMs;
    if (lines[i]!.words?.length) {
      const lastWord = lines[i]!.words![lines[i]!.words!.length - 1]!;
      if (lastWord.endMs > nextBegin) lastWord.endMs = Math.max(lastWord.beginMs + 120, nextBegin);
      lines[i]!.endMs = Math.max(lastWord.endMs, nextBegin);
    } else {
      lines[i]!.endMs = Math.max(lines[i]!.beginMs + 500, nextBegin);
    }
  }

  const hasWords = lines.some((l) => Boolean(l.words?.length));
  const body = lines
    .map((line) => {
      const begin = msToTtmlTime(line.beginMs);
      const end = msToTtmlTime(line.endMs);
      if (line.words?.length) {
        const spans = line.words
          .map((w) => `<span begin="${msToTtmlTime(w.beginMs)}" end="${msToTtmlTime(w.endMs)}">${escapeXml(w.text)}</span>`)
          .join(' ');
        return `<p begin="${begin}" end="${end}">${spans}</p>`;
      }
      return `<p begin="${begin}" end="${end}">${escapeXml(line.text)}</p>`;
    })
    .join('\n');

  const ttml = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="${hasWords ? 'Word' : 'Line'}">\n<body><div>\n${body}\n</div></body>\n</tt>`;
  return { ttml, wordSynced: hasWords };
}

function buildUnsyncedTtml(plainText: string): string {
  const paragraphs = plainText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => `<p>${escapeXml(l)}</p>`)
    .join('\n');
  return `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="None">\n<body><div>\n${paragraphs}\n</div></body>\n</tt>`;
}

/** When nobody knows the timing, share the song out between the lines by how long each takes to sing. */
export function guessLines(text: string, durationSec: number): string {
  const rows = text.split(/\r?\n/).map((l) => l.trim());
  const weigh = (l: string) => (l ? l.split(/\s+/).reduce((n, w) => n + syllables(w), 0) + 2 : 3);
  const total = rows.reduce((n, l) => n + weigh(l), 0);
  const from = Math.min(20, durationSec * 0.08) * 1000;
  const span = durationSec * 940 - from;
  let at = from;
  const body = rows
    .map((l) => {
      const begin = at;
      at += (span * weigh(l)) / Math.max(1, total);
      return l ? `<p begin="${msToTtmlTime(begin)}" end="${msToTtmlTime(at)}">${escapeXml(l)}</p>` : '';
    })
    .filter(Boolean)
    .join('\n');
  return `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Line">\n<body><div>\n${body}\n</div></body>\n</tt>`;
}

/** When the last line stops, in seconds. */
function lastWordAt(ttml: string): number | null {
  const ends = [...ttml.matchAll(/<p\b[^>]*\bend="([^"]+)"/g)].map((m) => m[1]!.replace(/s$/, '').split(':').reduce((n, p) => n * 60 + (Number(p) || 0), 0));
  return ends.length > 0 ? Math.max(...ends) : null;
}

async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Afterhours/1.0 (https://github.com/afterhours)',
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url: string, headers: Record<string, string> = {}): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Afterhours/1.0 (https://github.com/afterhours)',
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export class LyricsService {
  constructor(private readonly store: RoomStore) {}

  async lookup(params: {
    title: string;
    artist: string;
    durationSec?: number | null;
    preferredSource?: string | null;
    /** "latin" asks for English letters only. */
    script?: string | null;
    /** 0 is the best match. Higher numbers are for when that one had the wrong words. */
    pick?: number;
  }): Promise<LyricsPayload> {
    const want: Wanted = {
      title: cleanTitle(baseTitle(params.title).replace(LANGUAGE_TAG, '')),
      artists: [...new Set(params.artist.replace(/ - Topic$/, '').split(/,|&/).map((x) => primaryArtist(x)).filter(Boolean))].slice(0, 4),
      duration: params.durationSec ? Math.round(params.durationSec) : null,
    };
    const latin = params.script === 'latin';
    const cacheKey = `v4::${norm(want.title)}::${norm(want.artists.join(' '))}::${want.duration ?? 0}::${params.preferredSource ?? 'auto'}::${latin ? 'latin' : 'native'}::${params.pick ?? 0}`;
    const cached = this.store.getCachedLyrics(cacheKey, CACHE_TTL_MS);
    if (cached) return cached;

    let winner = await this.best(want, latin, params.pick ?? 0);
    // A music video can run longer than the record. Its words are right even when its length is not.
    if (!winner && want.duration) {
      winner = await this.best({ ...want, duration: null }, latin, params.pick ?? 0);
      if (winner) winner.otherCut = true;
    }
    if (!winner) {
      return { sourceId: 'none', sourceLabel: 'No lyrics found', wordSynced: false, synced: false, ttml: null, plainText: null };
    }
    const { gapSec, ...found } = winner;
    let payload: LyricsPayload = { ...found, otherCut: Boolean(winner.otherCut) || (gapSec ?? 0) > 4 };
    if (payload.ttml && !payload.synced && payload.plainText && want.duration) {
      payload = { ...payload, ttml: guessLines(payload.plainText, want.duration), guessed: true };
    }
    if (payload.ttml && (payload.synced || payload.guessed)) {
      const full = enrich(payload.ttml);
      payload = {
        ...payload,
        ttml: latin && full.language ? inEnglishLetters(full.ttml) : full.ttml,
        language: full.language,
        estimated: full.estimated,
      };
    }
    this.store.setCachedLyrics(cacheKey, payload);
    return payload;
  }

  /** Ask every source at once and take the best answer that is really this song. */
  private best(want: Wanted, latin: boolean, pick: number): Promise<Found | null> {
    const first = want.artists[0] ?? '';
    const second = want.artists[1];
    const asks: Promise<Found | null>[] = [
      this.fromLrcRed(want),
      this.fromLyricsPlus(want, first),
      // Film songs are often filed under a singer rather than the composer
      ...(second ? [this.fromLyricsPlus(want, second)] : []),
      this.fromUnison(want.title, first, want.duration),
      this.fromLrcLib(want),
      this.fromKuGou(want, first),
    ];

    return new Promise((resolve) => {
      const found: Found[] = [];
      let left = asks.length;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const settle = () => {
        if (timer) clearTimeout(timer);
        // For an Indian song, its own script beats letters borrowed from English, and then
        // real word timing beats line timing. In English only the timing matters.
        const indian = found.some((f) => f.ttml && indicLanguage(plainText(f.ttml)));
        const score = (f: Found) => {
          const native = f.ttml ? Boolean(indicLanguage(plainText(f.ttml))) : false;
          // Words timed to another cut of the song are worse than plainer ones timed to this one.
          const end = f.synced && f.ttml && want.duration ? lastWordAt(f.ttml) : null;
          const wrongCut = Math.min(25, Math.max(0, (f.gapSec ?? 0) - 2) * 3) + (end && end > want.duration! + 3 ? 30 : 0);
          return (f.wordSynced ? 30 : f.synced ? 20 : 0) + (indian && native !== latin ? 40 : 0) - wrongCut;
        };
        // Two sources often carry the same words, and offering those again would not help.
        const seen = new Set<string>();
        const different = [...found]
          .sort((x, y) => score(y) - score(x))
          .filter((f) => {
            const start = norm(romanise(plainText(f.ttml ?? ''))).slice(0, 60);
            return !seen.has(start) && Boolean(seen.add(start));
          });
        resolve(different[pick] ?? null);
      };
      for (const ask of asks) {
        void ask
          .catch(() => null)
          .then((res) => {
            if (res?.ttml) found.push(res);
            left--;
            if (left === 0) settle();
            else if (pick === 0 && res?.synced && !timer) timer = setTimeout(settle, GOOD_ENOUGH_MS);
          });
      }
    });
  }

  private async fromLrcRed(want: Wanted): Promise<Found | null> {
    type Hit = { isrc?: string; title?: string; artist?: string; duration?: number };
    const q = new URLSearchParams({ q: `${want.title} ${want.artists[0] ?? ''}`.trim() });
    const search = await fetchJson<{ results?: Hit[] } | Hit[]>(`https://lrc.red/api/search?${q.toString()}`);
    const list = Array.isArray(search) ? search : (search?.results ?? []);
    const hit = list.find((item) => item.isrc && isSameSong(item, want));
    if (!hit?.isrc) return null;
    const ttml = await fetchText(`https://lrc.red/s/${encodeURIComponent(hit.isrc)}.ttml`);
    if (!ttml || !ttml.includes('<tt')) return null;
    const wordSynced = /itunes:timing=["']Word["']/i.test(ttml) || /<span\s[^>]*begin=/i.test(ttml);
    return {
      sourceId: 'lrc-red',
      sourceLabel: 'lrc.red',
      gapSec: gapOf(hit.duration, want),
      wordSynced,
      synced: true,
      ttml,
      plainText: null,
    };
  }

  private async fromLyricsPlus(want: Wanted, artist: string): Promise<LyricsPayload | null> {
    const { title, duration } = want;
    const q = new URLSearchParams({ title, artist, ...(duration ? { duration: String(duration) } : {}) });
    const mirrors = ['https://lyricsplus.prjktla.my.id/v2/lyrics/get', 'https://lyricsplus.binimum.org/v2/lyrics/get'];
    for (const base of mirrors) {
      const data = await fetchJson<{
        type?: string;
        metadata?: { title?: string; artist?: string };
        lyrics?: { time?: number; duration?: number; text?: string; syllabus?: { time?: number; duration?: number; text?: string }[] }[];
      }>(`${base}?${q.toString()}`);
      if (!data?.lyrics?.length) continue;
      if (!isSameSong({ title: data.metadata?.title, artist: data.metadata?.artist }, want)) return null;
      const isWord = data.type === 'Word' || data.lyrics.some((l) => (l.syllabus?.length ?? 0) > 1);
      const body = data.lyrics
        .map((line) => {
          const begin = line.time ?? 0;
          const end = begin + Math.max(400, line.duration ?? 3000);
          if (line.syllabus?.length) {
            const spans = line.syllabus
              .map((s) => {
                const sb = s.time ?? begin;
                const se = sb + Math.max(80, s.duration ?? 300);
                return `<span begin="${msToTtmlTime(sb)}" end="${msToTtmlTime(se)}">${escapeXml(s.text ?? '')}</span>`;
              })
              .join('');
            return `<p begin="${msToTtmlTime(begin)}" end="${msToTtmlTime(end)}">${spans}</p>`;
          }
          return `<p begin="${msToTtmlTime(begin)}" end="${msToTtmlTime(end)}">${escapeXml(line.text ?? '')}</p>`;
        })
        .join('\n');
      return {
        sourceId: 'lyrics-plus',
        sourceLabel: 'LyricsPlus',
        wordSynced: isWord,
        synced: true,
        ttml: `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="${isWord ? 'Word' : 'Line'}">\n<body><div>\n${body}\n</div></body>\n</tt>`,
        plainText: null,
      };
    }
    return null;
  }

  private async fromUnison(title: string, artist: string, duration: number | null): Promise<LyricsPayload | null> {
    const q = new URLSearchParams({ songName: title, artistName: artist, ...(duration ? { duration: String(duration) } : {}) });
    const data = await fetchJson<{ ttml?: string; syncedLyrics?: string; plainLyrics?: string }>(`https://unison.boidu.dev/api/lyrics?${q.toString()}`);
    if (data?.ttml && data.ttml.includes('<tt')) {
      return {
        sourceId: 'unison',
        sourceLabel: 'Unison',
        wordSynced: /<span\s[^>]*begin=/i.test(data.ttml),
        synced: true,
        ttml: data.ttml,
        plainText: null,
      };
    }
    if (data?.syncedLyrics) {
      const parsed = parseLrcToTtml(data.syncedLyrics);
      if (parsed) {
        return { sourceId: 'unison', sourceLabel: 'Unison', wordSynced: parsed.wordSynced, synced: true, ttml: parsed.ttml, plainText: null };
      }
    }
    return null;
  }

  private async fromLrcLib(want: Wanted): Promise<Found | null> {
    const chosen = await this.searchLrcLib(want);
    if (!chosen) return null;
    const gapSec = gapOf(chosen.duration, want);
    if (chosen.syncedLyrics) {
      const parsed = parseLrcToTtml(chosen.syncedLyrics);
      if (parsed) {
        return {
          sourceId: 'lrclib',
          sourceLabel: 'LRCLIB',
          wordSynced: parsed.wordSynced,
          synced: true,
          ttml: parsed.ttml,
          gapSec,
          plainText: chosen.plainLyrics ?? null,
        };
      }
    }
    if (chosen.plainLyrics) {
      return {
        sourceId: 'lrclib',
        sourceLabel: 'LRCLIB',
        wordSynced: false,
        synced: false,
        ttml: buildUnsyncedTtml(chosen.plainLyrics),
        gapSec,
        plainText: chosen.plainLyrics,
      };
    }
    return null;
  }

  private async searchLrcLib(want: Wanted): Promise<{ syncedLyrics?: string; plainLyrics?: string; duration?: number } | null> {
    type Hit = { trackName?: string; artistName?: string; duration?: number; syncedLyrics?: string; plainLyrics?: string };
    const queries = [
      new URLSearchParams({ track_name: want.title, artist_name: want.artists[0] ?? '' }),
      new URLSearchParams({ q: want.title }),
    ];
    const lists = await Promise.all(queries.map((q) => fetchJson<Hit[]>(`https://lrclib.net/api/search?${q.toString()}`)));
    const hits = lists
      .flatMap((l) => l ?? [])
      .filter((h) => isSameSong({ title: h.trackName, artist: h.artistName, duration: h.duration }, want));
    const rank = (h: Hit) =>
      (h.syncedLyrics ? 20 : 0) + (indicLanguage(h.syncedLyrics ?? h.plainLyrics ?? '') ? 10 : 0) - Math.min(9, gapOf(h.duration, want) ?? 0);
    return hits.sort((a, b) => rank(b) - rank(a))[0] ?? null;
  }

  private async fromKuGou(want: Wanted, artist: string): Promise<Found | null> {
    const { title, duration } = want;
    const q = new URLSearchParams({
      ver: '1',
      man: 'yes',
      client: 'mobi',
      keyword: `${artist} - ${title}`,
      ...(duration ? { duration: String(duration * 1000) } : {}),
    });
    const search = await fetchJson<{
      candidates?: { id?: string; accesskey?: string; song?: string; singer?: string; duration?: number }[];
    }>(
      `https://lyrics.kugou.com/search?${q.toString()}`,
    );
    const hit = search?.candidates?.find((c) =>
      isSameSong({ title: c.song, artist: c.singer, duration: c.duration ? c.duration / 1000 : undefined }, want),
    );
    if (!hit?.id || !hit.accesskey) return null;
    const dl = await fetchJson<{ content?: string }>(
      `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(hit.id)}&accesskey=${encodeURIComponent(hit.accesskey)}&fmt=lrc&charset=utf8`,
    );
    if (!dl?.content) return null;
    const lrc = Buffer.from(dl.content, 'base64').toString('utf8');
    const parsed = parseLrcToTtml(lrc);
    if (!parsed) return null;
    return {
      sourceId: 'kugou',
      sourceLabel: 'KuGou',
      gapSec: gapOf(hit.duration ? hit.duration / 1000 : undefined, want),
      wordSynced: parsed.wordSynced,
      synced: true,
      ttml: parsed.ttml,
      plainText: null,
    };
  }
}
