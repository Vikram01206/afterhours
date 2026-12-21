import type { RoomPlayback, RoomQueue } from './types.js';

export interface QueueMoveDelta {
  fromIndex: number;
  toIndex: number;
  trackId: string;
}

/**
 * Finds the active queue index matching trackId, preferring playback.queueIndex hint
 * and searching forward first (adapted from BitChord queueReading.ts).
 */
export function queueIndexOf(queue: RoomQueue, playback: RoomPlayback, trackId: string | null | undefined): number {
  if (!trackId) return -1;
  const items = queue.items;
  const hint = playback.queueSeq === queue.seq ? playback.queueIndex : queue.index;
  if (hint >= 0 && hint < items.length && items[hint]?.id === trackId) return hint;
  let best = -1;
  let bestDistance = Number.MAX_SAFE_INTEGER;
  for (let i = 0; i < items.length; i++) {
    if (items[i]?.id !== trackId) continue;
    const distance = i >= hint ? i - hint : (hint - i) * 2 + 1;
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  }
  return best;
}

export function moveArrayItem<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex < 0 || fromIndex >= items.length || toIndex < 0 || toIndex >= items.length || fromIndex === toIndex) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  if (moved !== undefined) next.splice(toIndex, 0, moved);
  return next;
}

export function detectSingleMove(before: string[], after: string[], baseOffset = 0): QueueMoveDelta | null {
  if (before.length !== after.length || !before.length || before.every((id, i) => id === after[i])) return null;
  const counts = (list: string[]) => list.reduce((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map<string, number>());
  const a = counts(before);
  const b = counts(after);
  if (a.size !== b.size || [...a].some(([id, n]) => b.get(id) !== n)) return null;
  for (let from = 0; from < before.length; from++) {
    const item = before[from]!;
    const without = before.filter((_, i) => i !== from);
    for (let to = 0; to < before.length; to++) {
      if (from === to) continue;
      const simulated = [...without.slice(0, to), item, ...without.slice(to)];
      if (simulated.every((id, i) => id === after[i])) {
        return { fromIndex: baseOffset + from, toIndex: baseOffset + to, trackId: item };
      }
    }
  }
  return null;
}

export function effectivePositionAt(playback: RoomPlayback, serverNowMs: number): number {
  if (!playback.track) return 0;
  if (!playback.isPlaying) return Math.max(0, playback.positionMs);
  const elapsed = Math.max(0, serverNowMs - playback.anchorMs);
  const pos = Math.max(0, playback.positionMs + elapsed);
  return playback.track.durationSec ? Math.min(pos, playback.track.durationSec * 1000) : pos;
}

export function msUntilAnchor(playback: RoomPlayback, serverNowMs: number): number {
  if (!playback.isPlaying) return 0;
  return Math.max(0, playback.anchorMs - serverNowMs);
}
