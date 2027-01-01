import { Group, LinearSRGBColorSpace, MathUtils, PerspectiveCamera, Scene, Vector3, WebGLRenderer, type Mesh } from 'three';
import { INK, NIGHT_GROUND } from '../lib/ink';
import { R, disposeTree, makeHand, makePress, makePrintRecord, makeTable, printLabel, readColour, solid, type PrintRecord } from '../three/print';

/**
 * The home page story, printed in four inks and told with one record:
 *   0.00  a turntable, close up, playing
 *   0.10  the needle lifts and the deck drops out of the picture
 *   0.30  three friends, three records, each turning out of time
 *   0.60  the hands swing into line
 *   0.80  they close up into one record again
 *   1.00  the camera drops through the label
 * Every record carries a red clock hand, so "same second" can be seen.
 */

interface Disc extends PrintRecord {
  tilt: Group;
  hand: Mesh;
}

const smooth = (a: number, b: number, v: number) => MathUtils.smoothstep(v, a, b);
const mix = MathUtils.lerp;

/** How far from the beat each friend is, as a share of one turn. */
const OFFSETS = [0, 0.29, -0.37];

/**
 * Where the turntable sits in the opening: beside the text on wide windows, and
 * under it on tall ones. `top` is how high it may reach before it runs into the text.
 */
function heroPose(wide: boolean, halfWidth: number, top: number) {
  if (wide) return { x: halfWidth * 0.46, y: -0.3, size: Math.min(1.5, halfWidth * 0.332), tilt: -0.98, yaw: 0.12 };
  // The arm stands 1.86 record-sizes above the middle of the record.
  const size = MathUtils.clamp((top + 1.95) / 1.86, 0.5, halfWidth * 0.74);
  return { x: halfWidth - size * 1.84, y: top - size * 1.86, size, tilt: -0.92, yaw: 0.14 };
}

export interface DiscMark {
  x: number;
  y: number;
  /** Distance from the shared beat, in milliseconds. */
  offMs: number;
}

export interface RecordScene {
  setProgress(p: number): void;
  /** How much of the poster has been printed: 0 is a bare sheet, 3 is all three inks. */
  setPrinted(inks: number): void;
  setRunning(running: boolean): void;
  setNight(night: boolean): void;
  /** Where the opening text ends, in pixels from the top. */
  setTextEnd(px: number): void;
  onFrame: ((marks: DiscMark[]) => void) | null;
  dispose(): void;
}

export function createRecordScene(canvas: HTMLCanvasElement, opts: { still: boolean }): RecordScene {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  // The inks are already finished screen colours.
  renderer.outputColorSpace = LinearSRGBColorSpace;

  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1, 0.05, 60);
  const press = makePress();

  const label = printLabel();
  const discs: Disc[] = OFFSETS.map(() => {
    const record = makePrintRecord(press, label);
    const hand = makeHand(solid(press, INK.red, INK.red));
    record.spin.add(hand);
    const tilt = new Group();
    tilt.add(record.spin);
    scene.add(tilt);
    return { ...record, tilt, hand };
  });

  const table = makeTable(press);
  scene.add(table.group);

  let progress = 0;
  let clock = 0;
  let last = performance.now();
  let raf = 0;
  let running = false;
  let wide = true;
  let textEnd = 440;
  const projected = new Vector3();

  const api: RecordScene = {
    setProgress(p) {
      progress = p;
      if (opts.still) render(0);
    },
    setPrinted(v) {
      const ink = (i: number) => MathUtils.clamp(v - i, 0, 1);
      press.value.set(ink(0), ink(1), ink(2), press.value.w);
    },
    setRunning(next) {
      if (opts.still || next === running) return;
      running = next;
      cancelAnimationFrame(raf);
      if (running) {
        last = performance.now();
        raf = requestAnimationFrame(loop);
      }
    },
    setNight(night) {
      table.paint(readColour(night ? NIGHT_GROUND : INK.sage), night);
      if (!running) render(0);
    },
    setTextEnd(px) {
      textEnd = px;
      if (!running) render(0);
    },
    onFrame: null,
    dispose() {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      disposeTree(scene);
      label.dispose();
      renderer.dispose();
    },
  };

  function render(dt: number): void {
    const p = progress;
    clock += dt;

    const split = smooth(0.1, 0.32, p) * (1 - smooth(0.66, 0.8, p));
    const sync = smooth(0.42, 0.6, p);
    const dive = smooth(0.82, 1, p);
    const face = smooth(0.08, 0.34, p);
    const turn = -clock * 1.15;

    // Hero: a close-up, cropped by the edge of the sheet. Beside the text on wide
    // screens and under it on phones, where the record runs off the left instead.
    // Three records have to fit side by side (or stacked) in whatever window this is.
    const halfHeight = Math.tan(MathUtils.degToRad(camera.fov / 2)) * (wide ? 7.1 : 8.4);
    const top = halfHeight * (1 - (2 * (textEnd + 22)) / Math.max(1, canvas.clientHeight));
    const hero = heroPose(wide, halfHeight * camera.aspect, top);
    const gapX = wide ? Math.min(2.55, halfHeight * camera.aspect * 0.64) : 0;
    const gapY = wide ? 0 : 1.3;
    const size = (wide ? gapX * 0.45 : 0.57) / R;

    discs.forEach((d, i) => {
      const side = i === 0 ? 0 : i === 1 ? 1 : -1;
      const wander = Math.sin(clock * (0.7 + i * 0.23) + i * 2) * 0.05;
      const off = (OFFSETS[i]! + (i ? wander : 0)) * (1 - sync);
      d.spin.rotation.z = turn + off * Math.PI * 2;

      const storyY = wide ? 0.42 : 0.5;
      d.tilt.position.set(
        mix(hero.x, side * gapX * split + (wide ? 0 : -0.55 * split), face),
        mix(hero.y, storyY + side * gapY * split, face),
        i === 0 ? 0 : -0.06 * i * (1 - split),
      );
      d.tilt.scale.setScalar(mix(hero.size, mix(1, size, split), face));
      d.tilt.rotation.set(
        mix(hero.tilt, -0.34, face) * (1 - dive),
        mix(0, side * -0.2 * split, face) * (1 - dive),
        mix(hero.yaw, 0, face),
      );

      // The other two hide behind the first until they slide out.
      d.tilt.visible = i === 0 || split > 0.001;
      // The hands matter once there is more than one of them.
      const needed = smooth(0.12, 0.24, p) * (1 - smooth(0.74, 0.8, p));
      d.hand.visible = needed > 0.01;
      d.hand.scale.set(Math.max(0.01, needed), 1, 1);
    });

    // The needle plays until the first scroll, then lifts and the deck drops away.
    const away = smooth(0.03, 0.17, p);
    table.group.visible = away < 1;
    table.place(mix(1.06, 1.9, smooth(0.01, 0.08, p)), smooth(0, 0.035, p));
    table.group.scale.setScalar(hero.size);
    table.group.rotation.set(hero.tilt, 0, hero.yaw);
    table.group.position.set(hero.x + away * 1.5, hero.y - away * 5.2, -away * 1.6);

    const target = discs[0]!.tilt.position;
    camera.position.set(mix(0, target.x, dive), mix(0, target.y, dive), mix(wide ? 7.1 : 8.4, 0.16, dive * dive));
    camera.lookAt(mix(0, target.x, dive), mix(0, target.y, dive), 0);

    renderer.render(scene, camera);

    if (api.onFrame) {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      api.onFrame(
        discs.map((d, i) => {
          const edge = R * d.tilt.scale.x;
          projected.copy(d.tilt.position);
          if (wide) projected.y -= edge * 1.06;
          else projected.x += edge * 1.14;
          projected.project(camera);
          const wander = Math.sin(clock * (0.7 + i * 0.23) + i * 2) * 0.05;
          return {
            x: (projected.x * 0.5 + 0.5) * w,
            y: (-projected.y * 0.5 + 0.5) * h - (wide ? 0 : 24),
            offMs: Math.round((OFFSETS[i]! + (i ? wander : 0)) * (1 - sync) * 1800),
          };
        }),
      );
    }
  }

  function loop(now: number): void {
    if (!running) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    render(dt);
    raf = requestAnimationFrame(loop);
  }

  function resize(): void {
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    wide = w / h > 0.9;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, w < 700 ? 1.75 : 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    press.value.w = canvas.height;
    render(0);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  return api;
}
