import { useEffect, useState } from 'react';
import { apiUrl } from '../config';
import { usePrefs } from './prefs';
import { useNight } from './theme';

/** One background ink, in OKLCH. */
export interface Ground {
  name: string;
  light: number;
  chroma: number;
  hue: number;
}

/**
 * Covers can be any colour at all, and a room printed in most of them looks cheap.
 * So a cover never sets the colour itself: it picks the nearest of these muted inks.
 * All of them carry black type, and all of them let the red stand out.
 */
export const GROUNDS: Ground[] = [
  { name: 'Rose', light: 0.765, chroma: 0.062, hue: 22 },
  { name: 'Mustard', light: 0.775, chroma: 0.108, hue: 84 },
  { name: 'Olive', light: 0.715, chroma: 0.068, hue: 114 },
  { name: 'Sage', light: 0.706, chroma: 0.043, hue: 139 },
  { name: 'Teal', light: 0.69, chroma: 0.056, hue: 196 },
  { name: 'Sky', light: 0.735, chroma: 0.055, hue: 240 },
  { name: 'Lilac', light: 0.725, chroma: 0.05, hue: 312 },
];

export const SAGE = GROUNDS[3]!;
/** For black and white covers. */
export const NEWSPRINT: Ground = { name: 'Newsprint', light: 0.79, chroma: 0.014, hue: 90 };

/** At night the same ink is printed deep enough for cream type, a little brighter for the yellows, which go muddy. */
export const groundColour = ({ light, chroma, hue }: Ground, night = false): string =>
  night ? `oklch(${(0.315 + (light - 0.69) * 0.25).toFixed(3)} ${(chroma * 0.72).toFixed(3)} ${hue})` : `oklch(${light} ${chroma} ${hue})`;

const BINS = 24;
const SIDE = 32;

function toOklch(r: number, g: number, b: number): [number, number, number] {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const [lr, lg, lb] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

const hueGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** The ground closest to the strongest colour in a picture. */
export function groundFromPixels(data: Uint8ClampedArray): Ground {
  const bins = Array.from({ length: BINS }, () => ({ weight: 0, x: 0, y: 0 }));
  let colourful = 0;
  let counted = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [L, C, h] = toOklch(data[i]!, data[i + 1]!, data[i + 2]!);
    counted++;
    if (C > 0.045) colourful++;
    if (L < 0.14 || L > 0.95 || C < 0.02) continue;
    const weight = Math.pow(C, 1.2);
    const bin = bins[Math.floor((h / 360) * BINS) % BINS]!;
    const rad = (h * Math.PI) / 180;
    bin.weight += weight;
    bin.x += Math.cos(rad) * weight;
    bin.y += Math.sin(rad) * weight;
  }
  // One bright detail on a white cover is enough to colour the room.
  if (colourful / Math.max(1, counted) < 0.04) return NEWSPRINT;
  const main = bins.reduce((best, b) => (b.weight > best.weight ? b : best));
  const hue = ((Math.atan2(main.y, main.x) * 180) / Math.PI + 360) % 360;
  return GROUNDS.reduce((best, g) => (hueGap(g.hue, hue) < hueGap(best.hue, hue) ? g : best));
}

/** A cover from our own address, for canvases, 3D and lock screens, which may not read other sites. */
export function coverForCanvas(url: string): string {
  return url.startsWith('/api/') ? apiUrl(url) : apiUrl(`/api/artwork?url=${encodeURIComponent(url)}`);
}

const images = new Map<string, Promise<HTMLImageElement>>();

/** A cover that canvas and WebGL are allowed to read. */
export function loadCover(url: string): Promise<HTMLImageElement> {
  const hit = images.get(url);
  if (hit) return hit;
  const run = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => {
      images.delete(url);
      reject(new Error('Cover did not load'));
    };
    img.src = coverForCanvas(url);
  });
  if (images.size > 60) images.clear();
  images.set(url, run);
  return run;
}

async function groundFromCover(url: string): Promise<Ground> {
  try {
    const img = await loadCover(url);
    const canvas = document.createElement('canvas');
    canvas.width = SIDE;
    canvas.height = SIDE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, SIDE, SIDE);
    return groundFromPixels(ctx.getImageData(0, 0, SIDE, SIDE).data);
  } catch {
    return SAGE;
  }
}

/** Print the whole page on a colour that suits a cover, or on the one this listener picked. */
export function useRoomLight(artworkUrl: string | null | undefined): void {
  const picked = usePrefs((s) => s.light);
  const night = useNight();
  const [fromArt, setFromArt] = useState<Ground>(SAGE);
  useEffect(() => {
    let live = true;
    if (!artworkUrl) setFromArt(SAGE);
    else void groundFromCover(artworkUrl).then((g) => live && setFromArt(g));
    return () => {
      live = false;
    };
  }, [artworkUrl]);
  useEffect(() => {
    const ground = (picked !== 'song' && GROUNDS.find((g) => g.name === picked)) || fromArt;
    document.documentElement.style.setProperty('--ground', groundColour(ground, night));
  }, [fromArt, picked, night]);
  useEffect(() => () => void document.documentElement.style.removeProperty('--ground'), []);
}
