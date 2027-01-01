import type { LyricAnchor } from '@afterhours/shared';

/** Lined-up lyrics kept on this device, for when the server cannot keep them for everyone. */
const KEY = 'afterhours:lyricLines';
const MAX_SONGS = 200;

type Kept = Record<string, LyricAnchor[]>;

function read(): Kept {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Kept) ?? {};
  } catch {
    return {};
  }
}

export const keptLine = (trackId: string, sourceId: string): LyricAnchor[] => read()[`${trackId}|${sourceId}`] ?? [];

export function keepLine(trackId: string, sourceId: string, anchors: LyricAnchor[]): void {
  const { [`${trackId}|${sourceId}`]: _old, ...rest } = read();
  // Newest last, so the songs nobody has touched for longest are the ones to go.
  const all = Object.entries(rest).slice(-(MAX_SONGS - 1));
  if (anchors.length > 0) all.push([`${trackId}|${sourceId}`, anchors]);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(all)));
  } catch {
    // Private mode: it lasts until the song changes
  }
}
