/**
 * Your seat in each room you have been in, kept on this device. Coming back takes the same
 * seat, so a room never ends up with two or three of you, and whoever started it is still
 * its host.
 */
const KEY = 'afterhours:seats';
const MAX_ROOMS = 40;

export interface Seat {
  token: string;
  name: string;
}

/** Oldest visit first. A list, because an object would sort six-digit codes by number. */
type Seats = [code: string, seat: Seat][];

const keyOf = (code: string) => code.trim().toUpperCase();

function read(): Seats {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(kept) ? (kept as Seats) : [];
  } catch {
    return [];
  }
}

function write(seats: Seats): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(seats.slice(-MAX_ROOMS)));
  } catch {
    // Private mode: the seat lasts as long as the tab
  }
}

export const seatIn = (code: string): Seat | null => read().find(([k]) => k === keyOf(code))?.[1] ?? null;

export function keepSeat(code: string, seat: Seat): void {
  const key = keyOf(code);
  write([...read().filter(([k]) => k !== key), [key, seat]]);
}

export function giveUpSeat(code: string): void {
  write(read().filter(([k]) => k !== keyOf(code)));
}
