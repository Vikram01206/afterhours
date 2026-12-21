import { useEffect, useRef } from 'react';
import { apiUrl } from '../config';

type Rgb = [number, number, number];

const DEFAULT_CELLS: Rgb[] = [
  [36, 26, 20], [54, 38, 25], [29, 23, 19], [22, 18, 16],
  [68, 46, 28], [46, 33, 23], [72, 58, 36], [30, 24, 20],
  [28, 22, 18], [58, 41, 26], [38, 28, 21], [24, 20, 17],
  [22, 18, 15], [34, 25, 19], [44, 32, 22], [19, 16, 14],
];

function shapeCell([r, g, b]: Rgb): Rgb {
  const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const sat = [r, g, b].map((v) => gray + (v - gray) * 1.25) as Rgb;
  const lum = gray / 255;
  const scale = lum > 0.32 ? 0.32 / lum : 1;
  return sat.map((v) => Math.round(Math.min(255, Math.max(0, v * scale)))) as Rgb;
}

function artworkProxyUrl(url: string): string {
  if (url.startsWith('/api/')) return apiUrl(url);
  return apiUrl(`/api/artwork?url=${encodeURIComponent(url)}`);
}

/**
 * 4x4 album-art averaged drifting mesh canvas (adapted from BitChord MeshBackdrop.tsx).
 * Capped at 30fps and respects prefers-reduced-motion.
 */
export function MeshBackdrop({ artworkUrl, playing }: { artworkUrl: string | null | undefined; playing: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cellsRef = useRef<Rgb[]>(DEFAULT_CELLS);

  useEffect(() => {
    if (!artworkUrl) {
      cellsRef.current = DEFAULT_CELLS;
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = artworkProxyUrl(artworkUrl);
    img.onload = () => {
      if (cancelled) return;
      try {
        const side = 12;
        const c = document.createElement('canvas');
        c.width = side;
        c.height = side;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, side, side);
        const data = ctx.getImageData(0, 0, side, side).data;
        const cells: Rgb[] = [];
        for (let row = 0; row < 4; row++) {
          for (let col = 0; col < 4; col++) {
            const sum: Rgb = [0, 0, 0];
            for (let y = row * 3; y < row * 3 + 3; y++) {
              for (let x = col * 3; x < col * 3 + 3; x++) {
                const i = (y * side + x) * 4;
                sum[0] += data[i] ?? 24;
                sum[1] += data[i + 1] ?? 18;
                sum[2] += data[i + 2] ?? 14;
              }
            }
            cells.push(shapeCell([sum[0] / 9, sum[1] / 9, sum[2] / 9]));
          }
        }
        cellsRef.current = cells;
      } catch {
        cellsRef.current = DEFAULT_CELLS;
      }
    };
    return () => {
      cancelled = true;
    };
  }, [artworkUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let lastFrame = 0;

    const draw = (timeMs: number) => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#120f0d';
      ctx.fillRect(0, 0, w, h);

      const t = reducedMotion ? 0 : timeMs * 0.00025;
      const cells = cellsRef.current;
      for (let i = 0; i < 6; i++) {
        const cell = cells[(i * 3) % cells.length] ?? DEFAULT_CELLS[0]!;
        const cx = w * (0.2 + 0.6 * (0.5 + 0.45 * Math.sin(t * (0.7 + i * 0.13) + i * 1.4)));
        const cy = h * (0.18 + 0.64 * (0.5 + 0.45 * Math.cos(t * (0.6 + i * 0.11) + i * 1.9)));
        const radius = Math.max(w, h) * (0.42 + 0.12 * Math.sin(t + i));
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
        grad.addColorStop(0, `rgba(${cell[0]}, ${cell[1]}, ${cell[2]}, 0.58)`);
        grad.addColorStop(1, 'rgba(18, 15, 13, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }

      if (playing && !reducedMotion) {
        rafId = requestAnimationFrame((ts) => {
          if (ts - lastFrame >= 33) {
            lastFrame = ts;
            draw(ts);
          } else {
            rafId = requestAnimationFrame(draw);
          }
        });
      }
    };

    draw(performance.now());
    return () => cancelAnimationFrame(rafId);
  }, [playing, artworkUrl]);

  return (
    <canvas
      ref={canvasRef}
      width={64}
      height={40}
      aria-hidden="true"
      className="fixed inset-0 h-full w-full pointer-events-none opacity-85"
      style={{ zIndex: 0, filter: 'blur(42px) saturate(118%)', transform: 'scale(1.15)' }}
    />
  );
}
