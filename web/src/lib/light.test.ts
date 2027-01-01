import { describe, expect, it, vi } from 'vitest';

vi.mock('../config', () => ({ apiUrl: (p: string) => p }));
vi.mock('./prefs', () => ({ usePrefs: () => 'song' }));

const { groundFromPixels } = await import('./light');

/** A 100-pixel picture from [r, g, b, how many] blocks. */
function picture(...blocks: [number, number, number, number][]): Uint8ClampedArray {
  return new Uint8ClampedArray(blocks.flatMap(([r, g, b, n]) => Array.from({ length: n }, () => [r, g, b, 255]).flat()));
}
const ground = (...blocks: [number, number, number, number][]) => groundFromPixels(picture(...blocks)).name;

describe('groundFromPixels', () => {
  it('prints a black and white cover on newsprint', () => {
    expect(ground([255, 255, 255, 60], [20, 20, 20, 40])).toBe('Newsprint');
  });

  it('follows one bright detail on a white cover', () => {
    expect(ground([255, 255, 255, 85], [235, 80, 170, 15])).toBe('Rose');
  });

  it('turns loud colours into the nearest muted one', () => {
    expect(ground([250, 30, 20, 100])).toBe('Rose');
    expect(ground([20, 60, 220, 100])).toBe('Sky');
    expect(ground([120, 40, 200, 100])).toBe('Lilac');
    expect(ground([0, 170, 190, 100])).toBe('Teal');
    expect(ground([240, 170, 20, 100])).toBe('Mustard');
    expect(ground([20, 220, 130, 100])).toBe('Sage');
  });
});
