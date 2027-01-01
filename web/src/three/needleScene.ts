import {
  BoxGeometry,
  CanvasTexture,
  DirectionalLight,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { R, THICK, brass, disposeTree, labelTexture, makeRecord, makeTonearm, roomReflections } from './parts';

/** Figured mahogany for the top of the gramophone, drawn once. */
function mahogany(): CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#4a2315';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 520; i++) {
    const y = Math.random() * size;
    const bend = 14 + Math.random() * 34;
    const dark = Math.random() > 0.42;
    ctx.strokeStyle = dark ? `rgba(24,8,4,${0.05 + Math.random() * 0.16})` : `rgba(178,96,54,${0.03 + Math.random() * 0.1})`;
    ctx.lineWidth = 0.6 + Math.random() * 3.4;
    ctx.beginPath();
    for (let x = -20; x <= size + 20; x += 32) {
      const yy = y + Math.sin(x * 0.0055 + y * 0.011) * bend + Math.sin(x * 0.017 + i) * 3;
      if (x < 0) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.repeat.set(1.15, 1.15);
  tex.anisotropy = 8;
  return tex;
}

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

export function createNeedleScene(canvas: HTMLCanvasElement, opts: { title: string; cover: HTMLImageElement | null }): NeedleScene {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor('#0c0705');
  const scene = new Scene();
  const env = roomReflections(renderer);
  const camera = new PerspectiveCamera(32, 1, 0.05, 40);

  const lamp = new DirectionalLight('#ffdfae', 1.9);
  lamp.position.set(3.5, 4.5, 6);
  scene.add(lamp);

  const top = new Mesh(
    new BoxGeometry(14, 10, 0.3),
    new MeshStandardMaterial({ map: mahogany(), roughness: 0.52, metalness: 0, envMap: env, envMapIntensity: 0.3 }),
  );
  top.position.set(0.3, 0, -0.26);
  scene.add(top);

  const metal = brass(env);
  const rim = new Mesh(new TorusGeometry(R + 0.045, 0.032, 20, 160), metal);
  rim.position.z = -0.03;
  scene.add(rim);

  const record = makeRecord(labelTexture(opts));
  (record.vinyl.uniforms.uLampPos!.value as Vector3).set(3.2, 4.4, 4.4);
  scene.add(record.spin);

  const arm = makeTonearm(metal, env);
  scene.add(arm.group);

  // A soft shadow under the arm is what makes the drop read as a drop.
  const shade = makeTonearm(metal, env);
  const shadow = new MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.34, depthWrite: false });
  shade.group.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh) {
      m.material = shadow;
      m.renderOrder = 5;
    }
  });
  const flat = new Group();
  flat.scale.z = 0.001;
  flat.position.z = THICK / 2 + 0.02;
  flat.add(shade.group);
  scene.add(flat);

  const look = new Vector3();
  const resize = () => {
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Keep the whole record and its arm in view on a tall phone as well as a wide screen.
    camera.fov = camera.aspect < 1 ? 50 : 32;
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
      record.vinyl.uniforms.uPulse!.value = MathUtils.clamp((t - TOUCH_AT) / 0.75, 0, 1);

      const radius = mix(2.14, 1.4, swing);
      const lift = 1 - lower;
      arm.place(radius, lift);
      shade.place(radius, lift);
      flat.position.x = -0.05 - lift * 0.14;
      flat.position.y = -0.06 - lift * 0.17;
      shadow.opacity = 0.22 + lower * 0.24;

      const tall = camera.aspect < 1;
      camera.position.set(mix(tall ? 0.35 : 1.0, 0, push), mix(tall ? -2.6 : -3.5, -0.02, push), mix(tall ? 6.4 : 4.9, 0.55, push));
      look.set(mix(tall ? 0.3 : 0.55, 0, push), mix(0.1, 0, push), 0);
      camera.up.set(0, 1, 0);
      camera.lookAt(look);
      renderer.render(scene, camera);
    },
    dispose() {
      observer.disconnect();
      disposeTree(scene);
      env.dispose();
      renderer.dispose();
    },
  };
}
