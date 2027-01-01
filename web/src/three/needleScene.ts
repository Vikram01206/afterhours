import { Group, LinearSRGBColorSpace, MathUtils, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { disposeTree, makePress, makePrintRecord, makeTable, printLabel } from './print';

const ease = (a: number, b: number, t: number) => MathUtils.smootherstep(t, a, b);
const mix = MathUtils.lerp;

/** Seconds into the scene when the needle touches the record. */
export const TOUCH_AT = 1.5;
export const NEEDLE_LENGTH = 2.75;

export interface NeedleScene {
  /** Draw the moment `t` seconds in. */
  draw(t: number): void;
  dispose(): void;
}

/** Any CSS colour as red, green and blue from 0 to 1. */
function readColour(css: string): Vector3 {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return new Vector3(r! / 255, g! / 255, b! / 255);
}

/** The home page's turntable, with this room's song on the label. */
export function createNeedleScene(
  canvas: HTMLCanvasElement,
  opts: { title: string; cover: HTMLImageElement | null; ground: string },
): NeedleScene {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = LinearSRGBColorSpace;
  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1, 0.05, 40);

  const press = makePress();
  const label = printLabel(opts);
  const record = makePrintRecord(press, label);
  const table = makeTable(press, readColour(opts.ground));
  const deck = new Group();
  deck.add(table.group, record.spin);
  scene.add(deck);

  const DISTANCE = 7.1;
  const resize = () => {
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  return {
    draw(t) {
      const swing = ease(0.2, 1.05, t);
      const lower = ease(1.05, TOUCH_AT, t);
      const push = ease(1.75, NEEDLE_LENGTH, t);

      // Up to speed from standing still, then a steady 33 and a third.
      const speed = (33.33 / 60) * Math.PI * 2;
      const spun = t < 0.9 ? (t * t) / 1.8 : t - 0.45;
      record.spin.rotation.z = 0.5 - spun * speed;
      record.vinyl.uniforms.uPulse!.value = MathUtils.clamp((t - TOUCH_AT) / 0.7, 0, 1);
      table.place(mix(1.98, 1.36, swing), 1 - lower);

      // Close up at first, then down into the label as the room appears behind it.
      const tall = camera.aspect < 0.9;
      const halfWidth = Math.tan(MathUtils.degToRad(15)) * DISTANCE * camera.aspect;
      const size = tall ? halfWidth * 0.86 : Math.min(1.45, halfWidth * 0.5);
      const x = tall ? -halfWidth * 0.32 : -halfWidth * 0.06;
      const y = tall ? -0.3 : -0.45;
      deck.scale.setScalar(size);
      deck.position.set(x, y, 0);
      deck.rotation.set(mix(-0.96, -0.1, push), 0, 0.14);
      camera.position.set(mix(0, x, push), mix(0, y, push), mix(DISTANCE, 0.9 * size, push));
      camera.lookAt(mix(0, x, push), mix(0, y, push), 0);
      renderer.render(scene, camera);
    },
    dispose() {
      observer.disconnect();
      disposeTree(scene);
      label.dispose();
      renderer.dispose();
    },
  };
}
