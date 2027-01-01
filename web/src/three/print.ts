import {
  BoxGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Matrix4,
  Mesh,
  Path,
  RingGeometry,
  ShaderMaterial,
  Shape,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  Vector4,
  type BufferGeometry,
  type Material,
  type Texture,
} from 'three';
import { INK } from '../lib/ink';

/**
 * The turntable as a screen print: four flat inks with hard edges and no soft
 * shading anywhere. Everything here draws in finished screen colours, so the
 * inks match the page around the canvas exactly.
 */
export const R = 1.5;
const LABEL_R = 0.54;
export const THICK = 0.035;

const glsl = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `vec3(${[n >> 16, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(4)).join(', ')})`;
};

const INKS = /* glsl */ `
  const vec3 CREAM = ${glsl(INK.cream)};
  const vec3 RED = ${glsl(INK.red)};
  const vec3 BLACK = ${glsl(INK.black)};

  // How far each ink has been pulled down the sheet (cream, red, black), then the sheet height.
  uniform vec4 uPress;

  float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
  float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + 1.0), f.x), f.y);
  }

  void lay(vec3 ink) {
    float pulled = ink.r - ink.g > 0.4 ? uPress.y : ink.g > 0.5 ? uPress.x : uPress.z;
    if (pulled < 1.0) {
      float ragged = (hash(floor(gl_FragCoord.x * 0.2)) - 0.5) * 0.05;
      if (gl_FragCoord.y / uPress.w + ragged < 1.03 - pulled * 1.06) discard;
    }
    gl_FragColor = vec4(ink, 1.0);
  }
`;

const vertex = /* glsl */ `
  varying vec3 vP;
  varying vec3 vW;
  varying vec3 vN;
  varying vec3 vT;
  varying vec3 vR;
  varying vec2 vUv;
  void main() {
    vP = position;
    vUv = uv;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    mat3 m = mat3(modelMatrix);
    vN = m * normal;
    vT = m * vec3(-position.y, position.x, 0.0);
    vR = m * vec3(position.xy, 0.0);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const varyings = /* glsl */ `
  precision highp float;
  varying vec3 vP;
  varying vec3 vW;
  varying vec3 vN;
  varying vec3 vT;
  varying vec3 vR;
  varying vec2 vUv;
`;

// Light on grooves, cut the way a printmaker would: one tapering stroke per groove.
// The fan of light stays put while the record turns, and the stroke ends flicker with it.
const vinylFragment = /* glsl */ `
  ${varyings}
  ${INKS}
  uniform vec3 uFanA;
  uniform vec3 uFanB;
  uniform float uPulse;

  float fan(float r, vec3 T, vec3 O, vec3 V, vec3 along, float wide, float seed) {
    vec3 H = normalize(along + V * 0.16);
    float d = abs(dot(T, H));
    float x = r * 62.0;
    float i = floor(x);
    float f = abs(fract(x) - 0.5) * 2.0;
    vec2 a = vP.xy / r;
    float flicker = noise(vec2(i * 7.3 + seed + a.x * 2.2, a.y * 2.2));
    float h = hash(i + seed);
    float gap = smoothstep(0.022, 0.006, abs(r - 0.82)) + smoothstep(0.022, 0.006, abs(r - 1.07)) + smoothstep(0.022, 0.006, abs(r - 1.27));
    float reach = mix(0.12, 0.92, h * sqrt(h)) * (0.66 + 0.68 * flicker) * wide * (1.0 - 0.8 * min(1.0, gap));
    // Real grooves light up on both sides. A printmaker keeps the better one.
    float t = dot(O, H) > 0.0 ? clamp((reach - d) / reach * 1.9, 0.0, 0.92) : 0.0;
    float aa = fwidth(x) * 1.4;
    float stroke = smoothstep(t + aa, t - aa, f) * step(0.001, t);
    return mix(stroke, t, smoothstep(0.7, 1.6, aa));
  }

  void main() {
    float r = length(vP.xy);
    vec3 T = normalize(vT);
    vec3 O = normalize(vR);
    vec3 V = normalize(cameraPosition - vW);
    float lit = fan(r, T, O, V, uFanA, 1.0, 0.0);
    lit = max(lit, fan(r, T, O, V, uFanB, 0.7, 40.0));

    // Dust on the plate. It goes round with the record.
    vec2 cell = vP.xy * 15.0;
    vec2 id = floor(cell);
    vec2 at = vec2(hash2(id), hash2(id + 9.0)) * 0.7 + 0.15;
    float speck = step(0.9, hash2(id + 4.0)) * smoothstep(0.07, 0.03, length(fract(cell) - at));
    lit = max(lit, speck * 0.85);

    // One clean ring runs in through the grooves when the needle lands.
    if (uPulse > 0.0 && uPulse < 1.0) lit = max(lit, smoothstep(0.03, 0.018, abs(r - mix(1.4, 0.5, uPulse))));
    lay(mix(BLACK, CREAM, lit));
  }
`;

// Lit or not lit, with a dry-brush edge between the two.
const solidFragment = /* glsl */ `
  ${varyings}
  ${INKS}
  uniform vec3 uLit;
  uniform vec3 uShade;
  uniform vec3 uSun;
  uniform float uCut;
  void main() {
    float l = dot(normalize(vN), uSun) + (noise(vP.xy * 46.0 + vP.z * 31.0) - 0.5) * 0.11;
    float aa = fwidth(l) + 0.001;
    lay(mix(uShade, uLit, smoothstep(uCut - aa, uCut + aa, l)));
  }
`;

// The platter's edge: machined bands that run from light into shadow at different points.
const rimFragment = /* glsl */ `
  ${varyings}
  ${INKS}
  uniform vec3 uSun;
  uniform float uDepth;
  uniform vec3 uGround;
  void main() {
    float k = (-vP.z / uDepth) * 8.0;
    float band = floor(k);
    float f = fract(k);
    float l = dot(normalize(vN), uSun);
    float a = atan(vP.y, vP.x);
    float cut = mix(-0.05, 0.5, hash(band + 3.0)) + (noise(vec2(a * 60.0, band * 9.0)) - 0.5) * 0.12;
    float aa = fwidth(k) * 1.2;
    float thick = mix(0.34, 0.84, hash(band + 11.0)) * clamp((l - cut) * 5.0, 0.0, 1.0);
    thick = max(thick, band < 0.5 ? 0.3 : 0.0);
    float on = smoothstep(thick + aa, thick - aa, abs(f - 0.5) * 2.0) * step(0.001, thick);
    vec3 ink = band > 4.5 ? uGround : CREAM;
    lay(mix(BLACK, ink, on));
  }
`;

const labelFragment = /* glsl */ `
  ${varyings}
  ${INKS}
  uniform sampler2D uMap;
  void main() {
    lay(mix(BLACK, RED, texture2D(uMap, vUv).r));
  }
`;

/** Where the light comes from: up and to the right, so shadows fall towards the reader. */
const SUN = new Vector3(0.62, 0.55, 0.56).normalize();
const vec = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return new Vector3((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

export interface Press {
  /** Cream, red, black: 0 is not printed yet and 1 is done. `w` is the canvas height in pixels. */
  value: Vector4;
}

export const makePress = (): Press => ({ value: new Vector4(1, 1, 1, 1) });

const shader = (press: Press, fragmentShader: string, uniforms: Record<string, { value: unknown }> = {}) =>
  new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader,
    side: DoubleSide,
    uniforms: { uPress: press, ...uniforms },
  });

/** `cut`: how directly the light has to hit before the lit ink is used. 2 is never, -2 is always. */
export const solid = (press: Press, lit: string, shade: string = INK.black, cut = 0.34) =>
  shader(press, solidFragment, {
    uLit: { value: vec(lit) },
    uShade: { value: vec(shade) },
    uSun: { value: SUN },
    uCut: { value: cut },
  });

/** Any CSS colour as red, green and blue from 0 to 1. */
export function readColour(css: string): Vector3 {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return new Vector3(r! / 255, g! / 255, b! / 255);
}

/** The label needs these before it is painted, because it is only painted once. */
export const labelFonts = () =>
  Promise.all(
    ['400 90px "Young Serif"', '700 90px "Noto Serif Tamil"'].map((f) => document.fonts.load(f, 'Aஅ').catch(() => [])),
  );

/**
 * A red label with black type, or the song's cover cut down to red and black.
 * Only the red channel is read: white prints red and black prints black.
 */
export function printLabel(opts: { title?: string; cover?: CanvasImageSource | null } = {}): CanvasTexture {
  const size = 1024;
  const mid = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: Boolean(opts.cover) })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const serif = '"Young Serif", "Noto Serif Tamil", Georgia, serif';
  const around = (text: string, radius: number, step: number) => {
    [...text].forEach((ch, i) => {
      ctx.save();
      ctx.translate(mid, mid);
      ctx.rotate((i - (text.length - 1) / 2) * step);
      ctx.fillText(ch, 0, -radius);
      ctx.restore();
    });
  };
  if (opts.cover) {
    ctx.drawImage(opts.cover, 0, 0, size, size);
    twoInks(ctx, size);
  } else {
    ctx.font = `400 124px ${serif}`;
    around('AFTERHOURS', 372, 0.262);
    if (opts.title) {
      ctx.font = `700 76px ${serif}`;
      ctx.fillText(opts.title, mid, mid + 206, size * 0.72);
    } else {
      ctx.font = `400 64px ${serif}`;
      ctx.fillText('SIDE A', mid, mid + 196);
      ctx.fillText('33⅓', mid, mid + 264);
    }
    // Bars that thin out towards the rim, so the turning is easy to see.
    for (let i = 0; i < 5; i++) {
      const y = mid + 340 + i * 27;
      const half = Math.sqrt(Math.max(0, 452 ** 2 - (y - mid) ** 2));
      ctx.fillRect(mid - half, y, half * 2, 15 - i * 2.6);
    }
  }
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(mid, mid, mid - 30, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new CanvasTexture(canvas);
  tex.anisotropy = 8;
  return tex;
}

/** Cut a picture down to black and white with a halftone in between. */
function twoInks(ctx: CanvasRenderingContext2D, size: number): void {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  const light = new Float32Array(size * size);
  const seen: number[] = [];
  for (let i = 0; i < light.length; i++) {
    light[i] = 0.3 * d[i * 4]! + 0.59 * d[i * 4 + 1]! + 0.11 * d[i * 4 + 2]!;
    if (i % 97 === 0) seen.push(light[i]!);
  }
  // Stretch to the picture's own darkest and lightest parts, so dim covers still read.
  seen.sort((a, b) => a - b);
  const low = seen[Math.floor(seen.length * 0.06)]!;
  const span = Math.max(40, seen[Math.floor(seen.length * 0.94)]! - low);
  const dot = Math.PI / 7;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const v = (light[i]! - low) / span;
      const screen = 0.5 + 0.27 * Math.sin((x + y) * dot) * Math.sin((x - y) * dot);
      const on = Math.max(0, Math.min(1, (v - screen) * 9 + 0.5)) * 255;
      d[i * 4] = on;
      d[i * 4 + 1] = on;
      d[i * 4 + 2] = on;
    }
  }
  ctx.putImageData(img, 0, 0);
}

export interface PrintRecord {
  spin: Group;
  vinyl: ShaderMaterial;
}

export function makePrintRecord(press: Press, label: Texture): PrintRecord {
  const spin = new Group();
  const black = solid(press, INK.black);
  const vinyl = shader(press, vinylFragment, {
    // Which way each fan of light points: back right, and front right.
    uFanA: { value: new Vector3(0.62, 0.45, -0.64) },
    uFanB: { value: new Vector3(0.84, -0.3, 0.45) },
    uPulse: { value: 0 },
  });
  const top = THICK / 2;
  const at = (mesh: Mesh, z: number) => {
    mesh.position.z = z;
    return mesh;
  };
  spin.add(
    new Mesh(new CylinderGeometry(R, R, THICK, 180, 1, true).rotateX(Math.PI / 2), black),
    at(new Mesh(new RingGeometry(LABEL_R - 0.02, R, 180, 1), vinyl), top),
    // A sliver of bare paper where the red was printed a hair out of line.
    at(new Mesh(new RingGeometry(LABEL_R - 0.03, LABEL_R + 0.012, 96), solid(press, INK.cream, INK.cream)), top + 0.002),
    at(new Mesh(new CircleGeometry(LABEL_R, 96), shader(press, labelFragment, { uMap: { value: label } })), top + 0.004),
    new Mesh(new CylinderGeometry(0.034, 0.042, 0.1, 32).rotateX(Math.PI / 2).translate(0, 0, top + 0.05), solid(press, INK.cream, INK.black, 0.86)),
  );
  return { spin, vinyl };
}

const DECK_TOP = -0.36;
const PIVOT = new Vector3(1.34, 1.42, 0);
const ARM = 1.62;
const REACH = Math.hypot(PIVOT.x, PIVOT.y);

export interface PrintTable {
  group: Group;
  /** `radius`: which groove the needle is over. `lift`: 1 is raised clear, 0 is playing. */
  place(radius: number, lift: number): void;
  /** Change the paper behind it and the colour of the deck, for day and night. */
  paint(ground: Vector3, night: boolean): void;
}

/** In the dark a cream deck would be a lamp, so it is stained wood instead. The light on the record stays cream. */
const DECK_AT_NIGHT = '#4a4634';

/** Everything under and around the record: deck, platter, tonearm, and their shadows. */
export function makeTable(press: Press, ground: Vector3 = vec(INK.sage), night = false): PrintTable {
  const group = new Group();
  const black = solid(press, INK.black);
  const cream = solid(press, INK.cream);
  const paper = solid(press, INK.cream, INK.cream);
  const add = (geo: BufferGeometry, mat: Material, x = 0, y = 0, z = 0, to: Group = group) => {
    const m = new Mesh(geo, mat);
    m.position.set(x, y, z);
    to.add(m);
    return m;
  };
  const drum = (radius: number, height: number, segments = 64, open = false) =>
    new CylinderGeometry(radius, radius, height, segments, 1, open).rotateX(Math.PI / 2);

  // Deck, with the record sitting left of centre the way it does on a real one.
  const W = 4.5;
  const D = 4.1;
  const midX = 0.5;
  const wood = solid(press, night ? DECK_AT_NIGHT : INK.cream);
  add(new BoxGeometry(W, D, 0.42), wood, midX, 0, DECK_TOP - 0.21);

  // Platter, and the shadow it throws on the deck.
  const P = R + 0.1;
  add(new CircleGeometry(P, 120), black, -0.07, -0.16, DECK_TOP + 0.004);
  const depth = -DECK_TOP - 0.02;
  const rim = shader(press, rimFragment, { uSun: { value: SUN }, uDepth: { value: depth }, uGround: { value: ground } });
  add(drum(P, depth, 180, true).translate(0, 0, -depth / 2), rim, 0, 0, -0.02);
  add(new CircleGeometry(P, 180), black, 0, 0, -0.02);
  add(new RingGeometry(R + 0.03, R + 0.052, 200, 1, -3.5, 4.3), paper, 0, 0, -0.016);

  // The board the arm stands on.
  const board = new Shape();
  board.moveTo(-0.62, 0.86);
  board.lineTo(0.9, 0.86);
  board.lineTo(0.9, -2.5);
  board.lineTo(0.34, -2.5);
  board.lineTo(-0.1, -0.7);
  board.closePath();
  add(new ExtrudeGeometry(board, { depth: 0.05, bevelEnabled: false }), black, PIVOT.x, PIVOT.y, DECK_TOP);

  // Tower, counterweight rest and cueing post.
  add(new BoxGeometry(0.5, 0.42, 0.66), black, PIVOT.x, PIVOT.y, DECK_TOP + 0.33);
  add(new BoxGeometry(0.56, 0.48, 0.055), cream, PIVOT.x, PIVOT.y, DECK_TOP + 0.685);
  add(drum(0.13, 0.5), black, PIVOT.x + 0.5, PIVOT.y - 0.22, DECK_TOP + 0.25);
  add(new RingGeometry(0.085, 0.13, 48), paper, PIVOT.x + 0.5, PIVOT.y - 0.22, DECK_TOP + 0.502);
  add(drum(0.09, 0.34), cream, PIVOT.x + 0.48, PIVOT.y - 0.62, DECK_TOP + 0.17);

  // Start button, near corner.
  add(drum(0.17, 0.07), black, midX - W / 2 + 0.36, -D / 2 + 0.34, DECK_TOP + 0.035);
  add(new RingGeometry(0.115, 0.14, 48), paper, midX - W / 2 + 0.36, -D / 2 + 0.34, DECK_TOP + 0.072);

  const curve = new CatmullRomCurve3([
    new Vector3(0.5, 0, 0.02),
    new Vector3(0, 0, 0),
    new Vector3(-0.5, 0, -0.02),
    new Vector3(-0.86, -0.05, -0.06),
    new Vector3(-1.1, -0.045, -0.12),
    new Vector3(-ARM + 0.34, 0, -0.19),
  ]);
  const shell = new Shape();
  shell.moveTo(0.26, 0.075);
  shell.lineTo(0.2, 0.115);
  shell.lineTo(-0.2, 0.15);
  shell.lineTo(-0.27, 0.05);
  shell.lineTo(-0.24, -0.15);
  shell.lineTo(0.2, -0.115);
  shell.lineTo(0.26, -0.075);
  shell.closePath();
  const lift = new Shape();
  lift.moveTo(0.05, -0.1);
  lift.quadraticCurveTo(0.02, -0.24, -0.1, -0.33);
  lift.lineTo(-0.15, -0.29);
  lift.quadraticCurveTo(-0.06, -0.2, -0.07, -0.1);
  lift.closePath();

  const swings: { swing: Group; tip: Group }[] = [];
  const arm = (shadow: Material | null) => {
    const swing = new Group();
    const tip = new Group();
    swing.position.set(PIVOT.x, PIVOT.y, 0.52);
    swing.add(tip);
    add(new TubeGeometry(curve, 80, 0.052, 20), shadow ?? solid(press, INK.cream, INK.black, 0.2), 0, 0, 0, tip);
    add(new CylinderGeometry(0.19, 0.19, 0.3, 48).rotateZ(Math.PI / 2), shadow ?? solid(press, INK.cream, INK.black, 0.5), 0.52, 0, 0.02, tip);
    add(new SphereGeometry(0.12, 32, 20), shadow ?? solid(press, INK.cream, INK.black, 0.55), 0, 0, 0, tip);
    add(new CylinderGeometry(0.066, 0.066, 0.09, 32).rotateZ(Math.PI / 2), shadow ?? black, -ARM + 0.38, 0, -0.182, tip);
    add(new ExtrudeGeometry(shell, { depth: 0.13, bevelEnabled: false }), shadow ?? solid(press, INK.red, INK.black, 0.3), -ARM + 0.06, 0, -0.35, tip);
    add(new ExtrudeGeometry(lift, { depth: 0.03, bevelEnabled: false }), shadow ?? solid(press, INK.red, INK.black, 0.3), -ARM + 0.06, 0, -0.28, tip);
    add(new BoxGeometry(0.2, 0.16, 0.1), shadow ?? black, -ARM - 0.02, 0, -0.4, tip);
    swings.push({ swing, tip });
    return swing;
  };
  group.add(arm(null));

  // The arm again, squashed flat along the light and printed solid black.
  const shade = new Group();
  const z0 = THICK / 2 + 0.012;
  const lean = { x: 0.62, y: 0.5 };
  shade.matrixAutoUpdate = false;
  shade.matrix = new Matrix4().set(1, 0, -lean.x, lean.x * z0, 0, 1, -lean.y, lean.y * z0, 0, 0, 0.0001, z0, 0, 0, 0, 1);
  shade.add(arm(black));
  group.add(shade);

  const toCentre = Math.atan2(-PIVOT.y, -PIVOT.x);
  return {
    group,
    paint(behind, dark) {
      rim.uniforms.uGround!.value = behind;
      wood.uniforms.uLit!.value = vec(dark ? DECK_AT_NIGHT : INK.cream);
    },
    place(radius, lifted) {
      const angle = Math.acos((ARM * ARM + REACH * REACH - radius * radius) / (2 * ARM * REACH));
      for (const { swing, tip } of swings) {
        // The arm is modelled pointing along -x, so turn it half way round first.
        swing.rotation.z = toCentre + angle - Math.PI;
        tip.rotation.y = lifted * 0.16;
      }
    },
  };
}

/** A watch hand in the Breguet style: a thin blade with an open ring near the tip. */
export function makeHand(metal: Material): Mesh {
  const from = LABEL_R + 0.05;
  const ringAt = R - 0.3;
  const ring = 0.075;
  const tip = R - 0.06;
  const s = new Shape();
  s.moveTo(-0.014, from);
  s.lineTo(-0.011, ringAt - ring);
  s.absarc(0, ringAt, ring, Math.PI * 1.45, Math.PI * 0.55, true);
  s.lineTo(0, tip);
  s.absarc(0, ringAt, ring, Math.PI * 0.45, -Math.PI * 0.45, true);
  s.lineTo(0.014, from);
  s.closePath();
  const open = new Path();
  open.absarc(0.008, ringAt, ring * 0.66, 0, Math.PI * 2, true);
  s.holes.push(open);
  const mesh = new Mesh(
    new ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2, curveSegments: 24 }),
    metal,
  );
  mesh.position.z = THICK / 2 + 0.016;
  mesh.renderOrder = 4;
  return mesh;
}

/** Free everything a scene graph is holding on the graphics card. */
export function disposeTree(root: Group | { traverse: Group['traverse'] }): void {
  root.traverse((o) => {
    const mesh = o as Mesh;
    (mesh.geometry as BufferGeometry | undefined)?.dispose();
    const mats = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
    for (const m of mats) {
      m.dispose();
    }
  });
}
