import { describe, expect, it, vi } from 'vitest';

vi.mock('../config', () => ({ apiUrl: (p: string) => p }));
vi.mock('./prefs', () => ({ usePrefs: () => 'song' }));

const { lacquerFromPixels } = await import('./light');

/** A 100-pixel picture from [r, g, b, how many] blocks. */
function picture(...blocks: [number, number, number, number][]): Uint8ClampedArray {
  return new Uint8ClampedArray(blocks.flatMap(([r, g, b, n]) => Array.from({ length: n }, () => [r, g, b, 255]).flat()));
}
const wall = (...blocks: [number, number, number, number][]) => lacquerFromPixels(picture(...blocks)).name;

describe('lacquerFromPixels', () => {
  it('keeps a black and white cover black', () => {
    expect(wall([255, 255, 255, 60], [20, 20, 20, 40])).toBe('Ebony');
  });

  it('follows one bright detail on a white cover', () => {
    expect(wall([255, 255, 255, 85], [235, 80, 170, 15])).toBe('Aubergine');
  });

  it('turns loud colours into the nearest respectable one', () => {
    expect(wall([250, 30, 20, 100])).toBe('Oxblood');
    expect(wall([20, 60, 220, 100])).toBe('Navy');
    expect(wall([240, 170, 20, 100])).toBe('Tobacco');
    expect(wall([20, 220, 130, 100])).toBe('Bottle green');
  });
});
