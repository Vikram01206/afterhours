import { useEffect, useRef } from 'react';
import { apiUrl } from '../config';

type Rgb = [number, number, number];

const DEFAULT_AURA: Rgb = [145, 42, 52];

const DEFAULT_CELLS: Rgb[] = [
  [36, 26, 20], [54, 38, 25], [29, 23, 19], [22, 18, 16],
  [68, 46, 28], [46, 33, 23], [72, 58, 36], [30, 24, 20],
  [28, 22, 18], [58, 41, 26], [38, 28, 21], [24, 20, 17],
  [22, 18, 15], [34, 25, 19], [44, 32, 22], [19, 16, 14],
];

function shapeCell([r, g, b]: Rgb): Rgb {
  const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const sat = [r, g, b].map((v) => gray + (v - gray) * 1.38) as Rgb;
  const lum = gray / 255;
  const scale = lum > 0.34 ? 0.34 / lum : 1;
  return sat.map((v) => Math.round(Math.min(255, Math.max(0, v * scale)))) as Rgb;
}

/** Pick the richest chromatic tone from cover cells so Liquid Glass borders & glow match the song. */
function pickAuraAccent(rawCells: Rgb[]): Rgb {
  let best: Rgb = DEFAULT_AURA;
  let bestScore = -1;
  for (const [r, g, b] of rawCells) {
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;
    const avg = (r + g + b) / 3;
    const score = chroma * (avg > 28 && avg < 225 ? 1.25 : 0.45);
    if (score > bestScore) {
      bestScore = score;
      best = [r, g, b];
    }
  }
  if (bestScore < 18) return DEFAULT_AURA;
  const maxC = Math.max(...best, 1);
  const scale = maxC < 120 ? 145 / maxC : maxC > 215 ? 205 / maxC : 1;
  return best.map((v) => Math.round(Math.min(230, Math.max(22, v * scale)))) as Rgb;
}

function artworkProxyUrl(url: string): string {
  if (url.startsWith('/api/')) return apiUrl(url);
  return apiUrl(`/api/artwork?url=${encodeURIComponent(url)}`);
}

/**
 * Song-reactive 4x4 album-art drifting aura + CSS `--aura-rgb` theme sync
 * layered behind slowly spinning vinyl grooves (capped at 30fps, reduced-motion aware).
 */
export function MeshBackdrop({ artworkUrl, playing }: { artworkUrl: string | null | undefined; playing: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cellsRef = useRef<Rgb[]>(DEFAULT_CELLS);

  useEffect(() => {
    const setAura = (rgb: Rgb) => {
      document.documentElement.style.setProperty('--aura-rgb', `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`);
    };

    if (!artworkUrl) {
      cellsRef.current = DEFAULT_CELLS;
      setAura(DEFAULT_AURA);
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
        const rawCells: Rgb[] = [];
        const shapedCells: Rgb[] = [];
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
            const avg: Rgb = [sum[0] / 9, sum[1] / 9, sum[2] / 9];
            rawCells.push(avg);
            shapedCells.push(shapeCell(avg));
          }
        }
        cellsRef.current = shapedCells;
        setAura(pickAuraAccent(rawCells));
      } catch {
        cellsRef.current = DEFAULT_CELLS;
        setAura(DEFAULT_AURA);
      }
    };
    return () => {
      cancelled = true;
    };
  }, [artworkUrl]);

  useEffect(() => {
    return () => {
      document.documentElement.style.setProperty('--aura-rgb', `${DEFAULT_AURA[0]}, ${DEFAULT_AURA[1]}, ${DEFAULT_AURA[2]}`);
    };
  }, []);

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
      ctx.fillStyle = '#140b0c';
      ctx.fillRect(0, 0, w, h);

      const t = reducedMotion ? 0 : timeMs * 0.00028;
      const cells = cellsRef.current;
      for (let i = 0; i < 6; i++) {
        const cell = cells[(i * 3) % cells.length] ?? DEFAULT_CELLS[0]!;
        const cx = w * (0.18 + 0.64 * (0.5 + 0.45 * Math.sin(t * (0.7 + i * 0.13) + i * 1.4)));
        const cy = h * (0.16 + 0.66 * (0.5 + 0.45 * Math.cos(t * (0.6 + i * 0.11) + i * 1.9)));
        const radius = Math.max(w, h) * (0.45 + 0.12 * Math.sin(t + i));
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
        grad.addColorStop(0, `rgba(${cell[0]}, ${cell[1]}, ${cell[2]}, 0.64)`);
        grad.addColorStop(1, 'rgba(20, 11, 12, 0)');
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
    <div className="pointer-events-none fixed inset-0 overflow-hidden" style={{ zIndex: 0 }} aria-hidden="true">
      <canvas
        ref={canvasRef}
        width={64}
        height={40}
        className="h-full w-full scale-110"
        style={{ filter: 'blur(38px)' }}
      />
      <div
        className="absolute inset-0 transition-colors duration-1000"
        style={{
          background:
            'radial-gradient(68% 60% at 24% 44%, rgba(var(--aura-rgb), 0.24), transparent 72%), linear-gradient(180deg, rgba(16, 8, 9, 0.28) 0%, rgba(16, 8, 9, 0.56) 100%)',
        }}
      />
      <div
        className={`vinyl-backdrop-rings vinyl-backdrop-spinning absolute -left-24 top-1/2 h-[640px] w-[640px] -translate-y-1/2 rounded-full opacity-55 lg:left-6 lg:h-[740px] lg:w-[740px] ${
          playing ? '' : 'vinyl-paused'
        }`}
      />
    </div>
  );
}
