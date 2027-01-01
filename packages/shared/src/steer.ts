/**
 * Gentle speed changes that pull a listener back onto the room's clock.
 * Starts once the gap could be noticed and keeps going until it is really gone,
 * so nobody is left sitting at the edge of "close enough".
 */
const START_MS = 18;
const STOP_MS = 5;
const CATCH_UP_MS = 2500;
const MAX_CHANGE = 0.04;
const MIN_CHANGE = 0.005;

export function steer(driftMs: number, steering: boolean): { rate: number; steering: boolean } {
  const gap = Math.abs(driftMs);
  if (gap < (steering ? STOP_MS : START_MS)) return { rate: 1, steering: false };
  const change = Math.min(MAX_CHANGE, Math.max(MIN_CHANGE, gap / CATCH_UP_MS));
  return { rate: driftMs > 0 ? 1 - change : 1 + change, steering: true };
}

/**
 * Some players land late after a jump, by about the same amount each time.
 * Aim ahead by what was seen last time, moving most of the way toward it.
 */
export function learnSeekLead(leadMs: number, landedDriftMs: number): number {
  return Math.round(Math.min(3000, Math.max(0, leadMs - landedDriftMs * 0.85)));
}
