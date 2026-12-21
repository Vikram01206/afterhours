import type { LyricsPayload } from '@afterhours/shared';
import type { RoomStore } from '../db/store.js';

/**
 * Server-side lyrics race modeled on BitChord's app/src/lyrics/ architecture.
 * Solves browser CORS restrictions for KuGou, Genius, and boidu.dev without an extension.
 * Returns raw Apple TTML when available, or constructs clean TTML from synced LRC so
 * @uimaxbai/am-lyrics renders everything uniformly.
 */
const CACHE_TTL_MS = 12 * 60 * 60_000;
const FETCH_TIMEOUT_MS = 5000;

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

function cleanArtist(artist: string): string {
  return artist.replace(/ - Topic$/, '').split(',')[0]?.trim() || artist.trim();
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

  async lookup(params: { title: string; artist: string; durationSec?: number | null; preferredSource?: string | null }): Promise<LyricsPayload> {
    const title = cleanTitle(params.title);
    const artist = cleanArtist(params.artist);
    const duration = params.durationSec ? Math.round(params.durationSec) : null;
    const cacheKey = `${title.toLowerCase()}::${artist.toLowerCase()}::${duration ?? 0}::${params.preferredSource ?? 'auto'}`;

    const cached = this.store.getCachedLyrics(cacheKey, CACHE_TTL_MS);
    if (cached) return cached;

    const candidates: Array<{ id: string; label: string; run: () => Promise<LyricsPayload | null> }> = [
      { id: 'lrc-red', label: 'lrc.red (Apple TTML)', run: () => this.fromLrcRed(title, artist, duration) },
      { id: 'lyrics-plus', label: 'LyricsPlus', run: () => this.fromLyricsPlus(title, artist, duration) },
      { id: 'unison', label: 'Unison', run: () => this.fromUnison(title, artist, duration) },
      { id: 'lrclib', label: 'LRCLIB', run: () => this.fromLrcLib(title, artist, duration) },
      { id: 'kugou', label: 'KuGou', run: () => this.fromKuGou(title, artist, duration) },
    ];

    if (params.preferredSource) {
      const target = candidates.find((c) => c.id === params.preferredSource);
      if (target) {
        const picked = await target.run();
        if (picked) {
          this.store.setCachedLyrics(cacheKey, picked);
          return picked;
        }
      }
    }

    // Race all providers concurrently, taking highest-priority word-synced first, else first synced.
    const settled = await Promise.all(candidates.map((c) => c.run().catch(() => null)));
    let bestWord: LyricsPayload | null = null;
    let bestSynced: LyricsPayload | null = null;
    let bestPlain: LyricsPayload | null = null;

    for (const res of settled) {
      if (!res) continue;
      if (res.wordSynced && !bestWord) bestWord = res;
      else if (res.synced && !bestSynced) bestSynced = res;
      else if (!bestPlain && (res.plainText || res.ttml)) bestPlain = res;
    }

    const winner = bestWord ?? bestSynced ?? bestPlain ?? {
      sourceId: 'none',
      sourceLabel: 'No lyrics found',
      wordSynced: false,
      synced: false,
      ttml: null,
      plainText: null,
    };

    if (winner.sourceId !== 'none') {
      this.store.setCachedLyrics(cacheKey, winner);
    }
    return winner;
  }

  private async fromLrcRed(title: string, artist: string, duration: number | null): Promise<LyricsPayload | null> {
    const q = new URLSearchParams({ q: `${title} ${artist}` });
    const search = await fetchJson<{ results?: { isrc?: string; title?: string; artist?: string; duration?: number }[] } | { isrc?: string; title?: string; artist?: string; duration?: number }[]>(
      `https://lrc.red/api/search?${q.toString()}`,
    );
    const list = Array.isArray(search) ? search : search?.results ?? [];
    const hit = list.find((item) => {
      if (!item.isrc) return false;
      if (duration && item.duration && Math.abs(item.duration - duration) > 6) return false;
      return true;
    }) ?? list[0];
    if (!hit?.isrc) return null;
    const ttml = await fetchText(`https://lrc.red/s/${encodeURIComponent(hit.isrc)}.ttml`);
    if (!ttml || !ttml.includes('<tt')) return null;
    const wordSynced = /itunes:timing=["']Word["']/i.test(ttml) || /<span\s[^>]*begin=/i.test(ttml);
    return {
      sourceId: 'lrc-red',
      sourceLabel: 'lrc.red',
      wordSynced,
      synced: true,
      ttml,
      plainText: null,
    };
  }

  private async fromLyricsPlus(title: string, artist: string, duration: number | null): Promise<LyricsPayload | null> {
    const q = new URLSearchParams({ title, artist, ...(duration ? { duration: String(duration) } : {}) });
    const mirrors = ['https://lyricsplus.prjktla.my.id/v2/lyrics/get', 'https://lyricsplus.binimum.org/v2/lyrics/get'];
    for (const base of mirrors) {
      const data = await fetchJson<{
        type?: string;
        lyrics?: { time?: number; duration?: number; text?: string; syllabus?: { time?: number; duration?: number; text?: string }[] }[];
      }>(`${base}?${q.toString()}`);
      if (!data?.lyrics?.length) continue;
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

  private async fromLrcLib(title: string, artist: string, duration: number | null): Promise<LyricsPayload | null> {
    const q = new URLSearchParams({ track_name: title, artist_name: artist, ...(duration ? { duration: String(duration) } : {}) });
    const direct = await fetchJson<{ syncedLyrics?: string; plainLyrics?: string }>(`https://lrclib.net/api/get?${q.toString()}`);
    const chosen = direct ?? (await this.searchLrcLib(title, artist, duration));
    if (!chosen) return null;
    if (chosen.syncedLyrics) {
      const parsed = parseLrcToTtml(chosen.syncedLyrics);
      if (parsed) {
        return {
          sourceId: 'lrclib',
          sourceLabel: 'LRCLIB',
          wordSynced: parsed.wordSynced,
          synced: true,
          ttml: parsed.ttml,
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
        plainText: chosen.plainLyrics,
      };
    }
    return null;
  }

  private async searchLrcLib(title: string, artist: string, duration: number | null): Promise<{ syncedLyrics?: string; plainLyrics?: string } | null> {
    const q = new URLSearchParams({ q: `${title} ${artist}` });
    const list = await fetchJson<{ syncedLyrics?: string; plainLyrics?: string; duration?: number }[]>(`https://lrclib.net/api/search?${q.toString()}`);
    if (!list?.length) return null;
    const withSync = list.filter((i) => i.syncedLyrics);
    const pool = withSync.length ? withSync : list;
    if (duration) {
      pool.sort((a, b) => Math.abs((a.duration ?? duration) - duration) - Math.abs((b.duration ?? duration) - duration));
    }
    return pool[0] ?? null;
  }

  private async fromKuGou(title: string, artist: string, duration: number | null): Promise<LyricsPayload | null> {
    const q = new URLSearchParams({
      ver: '1',
      man: 'yes',
      client: 'mobi',
      keyword: `${artist} - ${title}`,
      ...(duration ? { duration: String(duration * 1000) } : {}),
    });
    const search = await fetchJson<{ candidates?: { id?: string; accesskey?: string; score?: number }[] }>(
      `https://lyrics.kugou.com/search?${q.toString()}`,
    );
    const hit = search?.candidates?.[0];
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
      wordSynced: parsed.wordSynced,
      synced: true,
      ttml: parsed.ttml,
      plainText: null,
    };
  }
}
