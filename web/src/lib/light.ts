import { useEffect, useState } from 'react';
import { apiUrl } from '../config';
import { usePrefs } from './prefs';

/** One wall colour. \`hue\` and \`chroma\` are OKLCH. */
export interface Lacquer {
  name: string;
  hue: number;
  chroma: number;
}

/**
 * Covers can be any colour at all, and a room painted in most of them looks cheap.
 * So a cover never sets the colour itself: it picks the nearest of these, which all
 * sit well with brass and ivory.
 */
export const LACQUERS: Lacquer[] = [
  { name: 'Oxblood', hue: 20, chroma: 0.072 },
  { name: 'Tobacco', hue: 54, chroma: 0.046 },
  { name: 'Loden', hue: 122, chroma: 0.038 },
  { name: 'Bottle green', hue: 163, chroma: 0.045 },
  { name: 'Petrol', hue: 215, chroma: 0.045 },
  { name: 'Navy', hue: 264, chroma: 0.055 },
  { name: 'Aubergine', hue: 345, chroma: 0.052 },
];

export const BOTTLE_GREEN = LACQUERS[3]!;
/** For black and white covers. */
export const EBONY: Lacquer = { name: 'Ebony', hue: 62, chroma: 0.01 };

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

/** The wall colour closest to the strongest colour in a picture. */
export function lacquerFromPixels(data: Uint8ClampedArray): Lacquer {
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
  if (colourful / Math.max(1, counted) < 0.04) return EBONY;
  const main = bins.reduce((best, b) => (b.weight > best.weight ? b : best));
  const hue = ((Math.atan2(main.y, main.x) * 180) / Math.PI + 360) % 360;
  return LACQUERS.reduce((best, l) => (hueGap(l.hue, hue) < hueGap(best.hue, hue) ? l : best));
}

export function lacquerToVars({ hue, chroma }: Lacquer): Record<string, string> {
  const col = (l: number, c: number) => `oklch(${l} ${c.toFixed(4)} ${hue})`;
  return {
    '--field': col(0.262, chroma * 0.93),
    '--deep': col(0.198, chroma * 0.73),
    '--raised': col(0.325, chroma),
    '--line': col(0.455, chroma * 0.93),
    '--glow': col(0.372, chroma * 1.33),
    '--lacquer': col(0.345, chroma * 1.45),
  };
}

function proxied(url: string): string {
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
    img.src = proxied(url);
  });
  if (images.size > 60) images.clear();
  images.set(url, run);
  return run;
}

async function lacquerFromCover(url: string): Promise<Lacquer> {
  try {
    const img = await loadCover(url);
    const canvas = document.createElement('canvas');
    canvas.width = SIDE;
    canvas.height = SIDE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, SIDE, SIDE);
    return lacquerFromPixels(ctx.getImageData(0, 0, SIDE, SIDE).data);
  } catch {
    return BOTTLE_GREEN;
  }
}

/** Paint the whole page to suit a cover, or in the colour this listener picked. */
export function useRoomLight(artworkUrl: string | null | undefined): void {
  const picked = usePrefs((s) => s.light);
  const [fromArt, setFromArt] = useState<Lacquer>(BOTTLE_GREEN);
  useEffect(() => {
    let live = true;
    if (!artworkUrl) setFromArt(BOTTLE_GREEN);
    else void lacquerFromCover(artworkUrl).then((l) => live && setFromArt(l));
    return () => {
      live = false;
    };
  }, [artworkUrl]);
  useEffect(() => {
    const lacquer = (picked !== 'song' && LACQUERS.find((l) => l.name === picked)) || fromArt;
    const root = document.documentElement;
    for (const [k, v] of Object.entries(lacquerToVars(lacquer))) root.style.setProperty(k, v);
  }, [fromArt, picked]);
  useEffect(
    () => () => {
      for (const k of Object.keys(lacquerToVars(BOTTLE_GREEN))) document.documentElement.style.removeProperty(k);
    },
    [],
  );
}
