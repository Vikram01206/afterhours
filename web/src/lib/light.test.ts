import { describe, expect, it, vi } from 'vitest';

vi.mock('../config', () => ({ apiUrl: (p: string) => p }));
vi.mock('./prefs', () => ({ usePrefs: () => 'song' }));

const { GROUNDS, NEWSPRINT, groundColour, groundFromPixels } = await import('./light');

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

/** How bright an oklch() colour is, from 0 to 1, as contrast rules count it. */
function brightness(css: string): number {
  const [L, C, h] = css.match(/[\d.]+/g)!.map(Number) as [number, number, number];
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767 * l - 3.3077 * m + 0.231 * s, -1.2684 * l + 2.6098 * m - 0.3413 * s, -0.0042 * l - 0.7034 * m + 1.7076 * s];
  const [r, g, bl] = rgb.map((v) => Math.min(1, Math.max(0, v))) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}

describe('day and night', () => {
  const BLACK = 0.0065; // #12130f
  const QUIET_CREAM = 0.464; // --ink-3 at night, the faintest type on a ground
  it.each([...GROUNDS, NEWSPRINT].map((g) => [g.name, g] as const))('%s can be read on, light and dark', (_, g) => {
    expect((brightness(groundColour(g)) + 0.05) / (BLACK + 0.05)).toBeGreaterThan(4.5);
    expect((QUIET_CREAM + 0.05) / (brightness(groundColour(g, true)) + 0.05)).toBeGreaterThan(4.5);
  });
});
