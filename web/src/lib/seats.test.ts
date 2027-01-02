import { beforeEach, describe, expect, it, vi } from 'vitest';
import { giveUpSeat, keepSeat, seatIn } from './seats';

describe('your seat in each room', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  });

  it('is kept per room, and given up when the room says so', () => {
    keepSeat('043232', { token: 'a', name: 'V' });
    keepSeat('900001', { token: 'b', name: 'V' });
    keepSeat('043232', { token: 'c', name: 'Vik' });
    expect(seatIn('043232')).toEqual({ token: 'c', name: 'Vik' });
    giveUpSeat('043232');
    expect(seatIn('043232')).toBeNull();
    expect(seatIn('900001')?.token).toBe('b');
  });

  it('forgets the rooms visited longest ago, not the smallest codes', () => {
    for (let i = 60; i > 0; i--) keepSeat(String(100000 + i), { token: String(i), name: 'V' });
    expect(seatIn('100060')).toBeNull();
    expect(seatIn('100001')?.token).toBe('1');
  });
});
