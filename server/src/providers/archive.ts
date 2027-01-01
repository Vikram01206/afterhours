import type { UnifiedTrack } from '@afterhours/shared';
import type { ResolvedStream, StreamOptions, StreamProvider } from './types.js';

const ARCHIVE_API = 'https://archive.org';
const STREAM_CACHE_MS = 15 * 60_000;
const FILES_CACHE_MS = 60 * 60_000;

interface ArchiveSearchDoc {
  identifier?: string;
  title?: string;
  creator?: string | string[];
}

interface ArchiveFileEntry {
  name?: string;
  source?: string;
  format?: string;
  length?: string;
  title?: string;
  artist?: string;
  creator?: string;
  original?: string;
}

interface CachedStream {
  stream: ResolvedStream;
  expiresAtMs: number;
}

function parseArchiveLength(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Math.round(Number(trimmed));
    return sec > 0 ? sec : null;
  }
  const parts = trimmed.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0]! * 60 + Math.round(parts[1]!);
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + Math.round(parts[2]!);
  return null;
}

function sanitizeLuceneTerm(raw: string): string {
  return raw
    .replace(/[+\-&|!(){}\[\]^"~*?:\\/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseArchiveTrackId(sourceTrackId: string): { identifier: string; fileName: string } | null {
  const sep = sourceTrackId.indexOf('::');
  if (sep <= 0) return null;
  const identifier = sourceTrackId.slice(0, sep);
  const fileName = sourceTrackId.slice(sep + 2);
  if (!identifier || !fileName) return null;
  return { identifier, fileName };
}

/** The FLAC made from the same master as an MP3: either one may be derived from the other. */
export function findFlacSibling(files: readonly ArchiveFileEntry[], mp3Name: string): ArchiveFileEntry | null {
  const mp3 = files.find((f) => f.name === mp3Name);
  const stem = (n: string) => n.replace(/\.[^.]+$/, '').replace(/_vbr$/i, '').toLowerCase();
  const flacs = files.filter((f) => /\.flac$/i.test(f.name ?? ''));
  return (
    flacs.find((f) => mp3?.original && (f.name === mp3.original || f.original === mp3.original)) ??
    flacs.find((f) => stem(f.name!) === stem(mp3Name)) ??
    null
  );
}

function flacLabel(file: ArchiveFileEntry): string {
  return /24/.test(file.format ?? '') ? 'FLAC 24-bit' : 'FLAC';
}

function cleanFileTitle(name: string): string {
  return name
    .replace(/\.mp3$/i, '')
    .replace(/^\d+[\s._-]+/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Official Internet Archive Open Audio Provider.
 * Streams full-length MP3 recordings (netlabels, jazz, electronic, live sets, classics) with zero API key or bot gates.
 */
export class ArchiveProvider implements StreamProvider {
  readonly id = 'archive' as const;
  private readonly streamCache = new Map<string, CachedStream>();
  private readonly filesCache = new Map<string, { files: ArchiveFileEntry[]; expiresAtMs: number }>();

  invalidateCache(sourceTrackId: string): void {
    this.streamCache.delete(sourceTrackId);
    this.streamCache.delete(`${sourceTrackId}|flac`);
  }

  private async itemFiles(identifier: string, signal?: AbortSignal): Promise<ArchiveFileEntry[]> {
    const cached = this.filesCache.get(identifier);
    if (cached && cached.expiresAtMs > Date.now()) return cached.files;
    const res = await fetch(`${ARCHIVE_API}/metadata/${encodeURIComponent(identifier)}/files`, {
      signal: signal ?? AbortSignal.timeout(6500),
    });
    if (!res.ok) return [];
    const files = ((await res.json()) as { result?: ArchiveFileEntry[] }).result ?? [];
    if (this.filesCache.size > 300) this.filesCache.clear();
    this.filesCache.set(identifier, { files, expiresAtMs: Date.now() + FILES_CACHE_MS });
    return files;
  }

  private async fetchItemTracks(doc: ArchiveSearchDoc, signal?: AbortSignal): Promise<UnifiedTrack[]> {
    const identifier = doc.identifier?.trim();
    if (!identifier) return [];
    const fallbackArtist = Array.isArray(doc.creator)
      ? doc.creator.filter(Boolean).join(', ')
      : (doc.creator ?? 'Internet Archive');
    const albumTitle = doc.title?.trim() || null;

    try {
      const allFiles = await this.itemFiles(identifier, signal);
      const allMp3 = allFiles.filter((f) => f.name?.toLowerCase().endsWith('.mp3'));
      const originals = allMp3.filter((f) => f.source === 'original');
      const pool = (
        originals.length > 0
          ? originals
          : allMp3.filter((f) => !/_64kb\.mp3$/i.test(f.name ?? ''))
      ).slice(0, 12);

      const tracks: UnifiedTrack[] = [];
      const seenKeys = new Set<string>();
      for (const file of pool) {
        if (!file.name) continue;
        const durationSec = parseArchiveLength(file.length);
        // Skip tiny voice snippets or massive multi-hour continuous dumps without track splits
        if (durationSec !== null && (durationSec < 35 || durationSec > 1800)) continue;
        const sourceTrackId = `${identifier}::${file.name}`;
        if (sourceTrackId.length > 190) continue;
        const trackTitle = file.title?.trim() || cleanFileTitle(file.name) || albumTitle || 'Archive Track';
        // Re-uploads are often named only by a numeric id, which tells a listener nothing.
        if (!/\p{L}/u.test(trackTitle)) continue;
        const flac = findFlacSibling(allFiles, file.name);
        const dedupeKey = `${identifier}::${trackTitle.toLowerCase()}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);
        tracks.push({
          id: `archive:${sourceTrackId}`,
          source: 'archive',
          sourceTrackId,
          title: trackTitle,
          artist: file.artist?.trim() || file.creator?.trim() || fallbackArtist || 'Internet Archive',
          album: albumTitle,
          durationSec,
          artworkUrl: `${ARCHIVE_API}/services/img/${encodeURIComponent(identifier)}`,
          formatLabel: 'MP3 · Archive',
          losslessLabel: flac ? flacLabel(flac) : null,
        });
        if (tracks.length >= 3) break;
      }
      return tracks;
    } catch {
      return [];
    }
  }

  async search(query: string, signal?: AbortSignal): Promise<UnifiedTrack[]> {
    const clean = sanitizeLuceneTerm(query);
    if (!clean) return [];

    try {
      const lucene = `mediatype:audio AND (collection:audio_music OR collection:netlabels OR collection:etree) AND ("${clean}" OR title:(${clean}) OR creator:(${clean}))`;
      const url = new URL(`${ARCHIVE_API}/advancedsearch.php`);
      url.searchParams.set('q', lucene);
      url.searchParams.append('fl[]', 'identifier');
      url.searchParams.append('fl[]', 'title');
      url.searchParams.append('fl[]', 'creator');
      url.searchParams.append('sort[]', 'downloads desc');
      url.searchParams.set('rows', '4');
      url.searchParams.set('page', '1');
      url.searchParams.set('output', 'json');

      const res = await fetch(url, { signal: signal ?? AbortSignal.timeout(6500) });
      if (!res.ok) return [];
      const payload = (await res.json()) as { response?: { docs?: ArchiveSearchDoc[] } };
      const docs = (payload.response?.docs ?? []).slice(0, 4);
      if (docs.length === 0) return [];

      const lists = await Promise.all(docs.map((doc) => this.fetchItemTracks(doc, signal)));
      const out: UnifiedTrack[] = [];
      const seen = new Set<string>();
      for (const list of lists) {
        for (const t of list) {
          if (seen.has(t.id)) continue;
          seen.add(t.id);
          out.push(t);
          if (out.length >= 8) return out;
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  async resolveStream(sourceTrackId: string, signal?: AbortSignal, opts: StreamOptions = {}): Promise<ResolvedStream> {
    const cacheKey = opts.lossless ? `${sourceTrackId}|flac` : sourceTrackId;
    const cached = this.streamCache.get(cacheKey);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.stream;
    }

    const parsed = parseArchiveTrackId(sourceTrackId);
    if (!parsed) throw new Error('Invalid Internet Archive track id');

    const flac = opts.lossless
      ? findFlacSibling(await this.itemFiles(parsed.identifier, signal).catch(() => []), parsed.fileName)
      : null;
    const encodedFile = (flac?.name ?? parsed.fileName)
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const endpoint = `${ARCHIVE_API}/download/${encodeURIComponent(parsed.identifier)}/${encodedFile}`;

    const res = await fetch(endpoint, {
      method: 'GET',
      redirect: 'manual',
      signal: signal ?? AbortSignal.timeout(8000),
    });
    if (res.body) {
      await res.body.cancel().catch(() => {});
    }

    let finalUrl = endpoint;
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (loc && loc.startsWith('https://')) {
        finalUrl = loc;
      }
    } else if (!res.ok) {
      throw new Error(`Archive.org returned HTTP ${res.status}`);
    }

    const resolved: ResolvedStream = {
      url: finalUrl,
      mimeType: flac ? 'audio/flac' : 'audio/mpeg',
      formatLabel: flac ? `${flacLabel(flac)} · Archive` : 'MP3 · Archive',
      durationSec: null,
    };
    this.streamCache.set(cacheKey, { stream: resolved, expiresAtMs: Date.now() + STREAM_CACHE_MS });
    return resolved;
  }

  async getRelated(sourceTrackId: string): Promise<UnifiedTrack[]> {
    const parsed = parseArchiveTrackId(sourceTrackId);
    if (!parsed) return [];
    const sameItem = await this.fetchItemTracks({ identifier: parsed.identifier });
    const filtered = sameItem.filter((t) => t.sourceTrackId !== sourceTrackId);
    if (filtered.length >= 3) return filtered;

    try {
      const metaRes = await fetch(`${ARCHIVE_API}/metadata/${encodeURIComponent(parsed.identifier)}/metadata`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!metaRes.ok) return filtered;
      const meta = (await metaRes.json()) as { result?: { creator?: string | string[]; subject?: string | string[] } };
      const rawCreator = Array.isArray(meta.result?.creator) ? meta.result?.creator[0] : meta.result?.creator;
      const rawSubject = Array.isArray(meta.result?.subject) ? meta.result?.subject[0] : meta.result?.subject;
      const q = (rawCreator || rawSubject || '').trim();
      if (!q) return filtered;
      const more = await this.search(q);
      const seen = new Set(filtered.map((t) => t.id));
      for (const t of more) {
        if (t.sourceTrackId !== sourceTrackId && !seen.has(t.id)) {
          seen.add(t.id);
          filtered.push(t);
        }
      }
      return filtered.slice(0, 10);
    } catch {
      return filtered;
    }
  }
}
