/**
 * The whole site is a screen print: four flat inks on one sheet. These are the same
 * four in CSS (styles/tokens.css), on canvases, and in the 3D scenes (three/print.ts).
 */
export const INK = { sage: '#93a78d', cream: '#f8dfb0', red: '#f4481d', black: '#12130f' } as const;

/** Sage after dark. The same as --ground at night in styles/tokens.css. */
export const NIGHT_GROUND = '#2a3429';

const CREAM = '248,223,176';
const BLACK = '18,19,15';

/** Seeded, so the sheet looks the same on every visit. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Worn ink: pale flecks that show on black and dark ones that show on the paper. */
function wornInk(): HTMLCanvasElement {
  const size = 420;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seeded(7);
  for (let i = 0; i < 1300; i++) {
    const pale = rand() < 0.6;
    ctx.fillStyle = pale ? `rgba(${CREAM},${0.1 + rand() * 0.3})` : `rgba(${BLACK},${0.05 + rand() * 0.12})`;
    const big = rand() ** 9 * 2.2;
    ctx.fillRect(rand() * size, rand() * size, 0.5 + rand() * 0.6 + big, 0.5 + rand() * 0.6 + big);
  }
  for (let i = 0; i < 9; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.strokeStyle = `rgba(${CREAM},${0.16 + rand() * 0.2})`;
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 16, y + 8 + rand() * 22);
    ctx.stroke();
  }
  return canvas;
}

/** A record seen from above, with the same tapering strokes of light as the 3D one. */
function vinyl(): HTMLCanvasElement {
  const size = 900;
  const mid = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seeded(23);
  ctx.fillStyle = INK.black;
  ctx.beginPath();
  ctx.arc(mid, mid, mid - 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = INK.cream;
  const rings = 58;
  const pitch = (mid * 0.62) / rings;
  // Which way each fan of light points, and how wide it opens.
  for (const [towards, wide] of [[-0.72, 0.95], [0.5, 0.68]] as const) {
    for (let i = 0; i < rings; i++) {
      const gap = i % 17 === 16;
      const h = rand();
      const reach = (0.12 + 0.8 * h * Math.sqrt(h)) * wide * (gap ? 0.25 : 1);
      const skew = (rand() - 0.5) * 0.12;
      const r = mid * 0.36 + (i + 0.5) * pitch;
      const steps = 22;
      for (let s = 0; s < steps; s++) {
        const from = -1 + (s / steps) * 2;
        const to = from + 2 / steps;
        const d = Math.abs(from + 1 / steps);
        ctx.lineWidth = Math.min(0.9, (1 - d) * 1.9) * pitch;
        ctx.beginPath();
        ctx.arc(mid, mid, r, towards + skew + from * reach, towards + skew + to * reach + 0.004);
        ctx.stroke();
      }
    }
  }
  ctx.fillStyle = INK.cream;
  for (let i = 0; i < 130; i++) {
    const a = rand() * Math.PI * 2;
    const r = mid * (0.36 + rand() * 0.62);
    const s = 0.8 + rand() * 1.6;
    ctx.fillRect(mid + Math.cos(a) * r, mid + Math.sin(a) * r, s, s);
  }
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(mid, mid, mid - 9, -1.5, 1.35);
  ctx.stroke();
  return canvas;
}

/** Draw the textures once and hand them to the stylesheet as --worn and --vinyl. */
export function pressInks(): void {
  for (const [name, draw] of [['--worn', wornInk], ['--vinyl', vinyl]] as const) {
    draw().toBlob((blob) => {
      if (blob) document.documentElement.style.setProperty(name, `url(${URL.createObjectURL(blob)})`);
    });
  }
}
