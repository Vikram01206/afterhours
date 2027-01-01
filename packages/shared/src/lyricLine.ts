/**
 * "This line is being sung now", as said by someone in the room. One of these moves all
 * the words; several of them stretch the words between to fit.
 */
export interface LyricAnchor {
  songMs: number;
  lyricMs: number;
}

export const MAX_LYRIC_ANCHORS = 60;

function between(x: number, from: 'songMs' | 'lyricMs', to: 'songMs' | 'lyricMs', anchors: readonly LyricAnchor[]): number {
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  if (!first || !last) return x;
  if (x <= first[from]) return x + first[to] - first[from];
  if (x >= last[from]) return x + last[to] - last[from];
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1]!;
    const b = anchors[i]!;
    if (x <= b[from]) return a[to] + ((x - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
  }
  return x;
}

/** Where the words should be when the song is here. */
export const lyricTimeAt = (songMs: number, anchors: readonly LyricAnchor[]): number => between(songMs, 'songMs', 'lyricMs', anchors);

/** Where in the song a line is sung. */
export const songTimeAt = (lyricMs: number, anchors: readonly LyricAnchor[]): number => between(lyricMs, 'lyricMs', 'songMs', anchors);

/**
 * Add what somebody just told us. Words that came with real timing only need moving, so
 * the newest one replaces the rest. Guessed timing keeps them all and gets better each time.
 */
export function addAnchor(anchors: readonly LyricAnchor[], next: LyricAnchor, guessed: boolean): LyricAnchor[] {
  if (!guessed) return [next];
  // Words are sung in order, so drop any older one that no longer can be true.
  const kept = anchors.filter(
    (a) => (a.songMs < next.songMs - 200 && a.lyricMs < next.lyricMs) || (a.songMs > next.songMs + 200 && a.lyricMs > next.lyricMs),
  );
  return [...kept, next].sort((a, b) => a.songMs - b.songMs).slice(-MAX_LYRIC_ANCHORS);
}
