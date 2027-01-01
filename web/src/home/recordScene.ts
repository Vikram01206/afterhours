import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  Group,
  MathUtils,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  SRGBColorSpace,
  Scene,
  Vector3,
  WebGLRenderer,
  type Mesh,
  type MeshStandardMaterial,
} from 'three';
import { R, brass, disposeTree, labelTexture, makeHand, makeRecord, makeTonearm, roomReflections, type RecordParts } from '../three/parts';

/**
 * The home page story, told with one record:
 *   0.00  one record playing under a lamp
 *   0.10  the needle lifts away
 *   0.30  three friends, three records, each turning out of time
 *   0.60  the hands swing into line
 *   0.80  they close up into one record again
 *   1.00  the camera drops through the label
 * Every record carries a brass watch hand, so "same second" can be seen.
 */

interface Disc extends RecordParts {
  tilt: Group;
  hand: Mesh;
  metal: MeshStandardMaterial;
}

const smooth = (a: number, b: number, v: number) => MathUtils.smoothstep(v, a, b);
const mix = MathUtils.lerp;

/** How far from the beat each friend is, as a share of one turn. */
const OFFSETS = [0, 0.29, -0.37];

export interface DiscMark {
  x: number;
  y: number;
  /** Distance from the shared beat, in milliseconds. */
  offMs: number;
}

export interface RecordScene {
  setProgress(p: number): void;
  setPower(power: number): void;
  setPointer(x: number, y: number): void;
  setRunning(running: boolean): void;
  onFrame: ((marks: DiscMark[]) => void) | null;
  dispose(): void;
}

export function createRecordScene(canvas: HTMLCanvasElement, opts: { still: boolean }): RecordScene {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = SRGBColorSpace;

  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1, 0.05, 60);
  const lampPos = new Vector3(3.4, 4.2, 4.2);
  const wallPos = new Vector3(-5, -1.6, 3.2);

  const env = roomReflections(renderer);
  const key = new DirectionalLight('#ffe2b0', 1.6);
  key.position.set(3, 5, 6);
  scene.add(key);

  const labelTex = labelTexture();
  const discs: Disc[] = OFFSETS.map(() => {
    const record = makeRecord(labelTex);
    const metal = brass(env, 0.2);
    const hand = makeHand(metal);
    record.spin.add(hand);
    const tilt = new Group();
    tilt.add(record.spin);
    scene.add(tilt);
    return { ...record, tilt, hand, metal };
  });

  const arm = makeTonearm(brass(env), env);
  discs[0]!.tilt.add(arm.group);

  // Dust in the lamp light
  const DUST = 220;
  const dustPos = new Float32Array(DUST * 3);
  for (let i = 0; i < DUST; i++) {
    dustPos[i * 3] = (Math.random() - 0.5) * 9;
    dustPos[i * 3 + 1] = (Math.random() - 0.5) * 6;
    dustPos[i * 3 + 2] = (Math.random() - 0.5) * 5;
  }
  const dustGeo = new BufferGeometry();
  dustGeo.setAttribute('position', new BufferAttribute(dustPos, 3));
  const dustMat = new PointsMaterial({
    color: '#f2dcae',
    size: 0.015,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  const dust = new Points(dustGeo, dustMat);
  scene.add(dust);

  let progress = 0;
  let power = opts.still ? 1 : 0;
  let pointerX = 0;
  let pointerY = 0;
  let easedX = 0;
  let easedY = 0;
  let clock = 0;
  let last = performance.now();
  let raf = 0;
  let running = false;
  let wide = true;
  const projected = new Vector3();

  const api: RecordScene = {
    setProgress(p) {
      progress = p;
      if (opts.still) render(0);
    },
    setPower(v) {
      power = v;
    },
    setPointer(x, y) {
      pointerX = x;
      pointerY = y;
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
    onFrame: null,
    dispose() {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      disposeTree(scene);
      env.dispose();
      renderer.dispose();
    },
  };

  function render(dt: number): void {
    const p = progress;
    clock += dt;
    easedX += (pointerX - easedX) * Math.min(1, dt * 4);
    easedY += (pointerY - easedY) * Math.min(1, dt * 4);

    const split = smooth(0.1, 0.32, p) * (1 - smooth(0.66, 0.8, p));
    const sync = smooth(0.42, 0.6, p);
    const dive = smooth(0.82, 1, p);
    const face = smooth(0.08, 0.34, p);
    const turn = -clock * 1.15;

    // Hero: off to the right on wide screens. On phones it sits under the text, small
    // enough that the arm beside it is in view too.
    const heroX = wide ? 1.16 : -0.2;
    const heroY = wide ? -0.3 : -1.14;
    const heroSize = wide ? 1 : 0.56;
    const heroTilt = wide ? -0.92 : -0.6;
    // Three records have to fit side by side (or stacked) in whatever window this is.
    const halfHeight = Math.tan(MathUtils.degToRad(camera.fov / 2)) * (wide ? 7.1 : 8.4);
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
        mix(heroX, side * gapX * split + (wide ? 0 : -0.55 * split), face),
        mix(heroY, storyY + side * gapY * split, face),
        i === 0 ? 0 : -0.06 * i * (1 - split),
      );
      // Each record gets the lamp from the same side, so all three catch it alike.
      (d.vinyl.uniforms.uLampPos!.value as Vector3).copy(lampPos).add(d.tilt.position);
      (d.vinyl.uniforms.uWallPos!.value as Vector3).copy(wallPos).add(d.tilt.position);
      const scale = mix(heroSize, mix(1, size, split), face);
      d.tilt.scale.setScalar(scale);
      d.tilt.rotation.set(
        mix(heroTilt, -0.34, face) * (1 - dive) + easedY * 0.12,
        mix(wide ? -0.34 : 0, side * -0.2 * split, face) * (1 - dive) + easedX * 0.16,
        mix(wide ? 0.24 : 0.1, 0, face),
      );

      const shown = i === 0 ? 1 : smooth(0.1, 0.16, p) * (1 - smooth(0.77, 0.8, p));
      d.tilt.visible = shown > 0.001;
      d.vinyl.uniforms.uOpacity!.value = shown;
      d.vinyl.uniforms.uPower!.value = power * (1 - dive * 0.5);
      d.label.opacity = shown;
      d.label.color.setScalar(power * (0.12 + 0.88 * power));
      // The hands matter once there is more than one of them.
      const needed = smooth(0.12, 0.24, p) * (1 - smooth(0.74, 0.8, p));
      d.metal.opacity = shown * needed;
      d.hand.visible = needed > 0.01;
      // They catch the lamp for a moment as they fall into line.
      d.metal.envMapIntensity = power * (0.95 + 1.4 * Math.exp(-Math.pow((p - 0.6) / 0.035, 2)));
    });

    // The needle plays until the first scroll, then lifts and swings out of the way.
    const away = smooth(0.02, 0.1, p);
    arm.group.visible = p < 0.16 && power > 0.02;
    arm.place(mix(1.2, 2.05, away), smooth(0, 0.04, p));
    arm.group.position.x = R + 0.44 + smooth(0.08, 0.16, p) * 3.2;

    dust.rotation.y = clock * 0.02 + easedX * 0.08;
    dust.position.y = Math.sin(clock * 0.1) * 0.15;
    dustMat.opacity = 0.5 * power * (1 - dive);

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
    render(0);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  return api;
}
