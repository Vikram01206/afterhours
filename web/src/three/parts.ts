import {
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  Path,
  RingGeometry,
  SRGBColorSpace,
  ShaderMaterial,
  Shape,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/** Shared pieces of the turntable: a pressed record, its label, and brass fittings. */

export const R = 1.5;
export const LABEL_R = 0.54;
export const THICK = 0.035;

/** Warm lamp, and the soft green the lacquered room throws back. */
const LAMP = new Color('#ffe3b3');
const WALL = new Color('#86b59c');

const vinylVertex = /* glsl */ `
  varying vec2 vP;
  varying vec3 vW;
  varying vec3 vT;
  varying vec3 vN;
  void main() {
    vP = position.xy;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    vT = mat3(modelMatrix) * vec3(-position.y, position.x, 0.0);
    vN = mat3(modelMatrix) * vec3(0.0, 0.0, 1.0);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

// Grooves run around the disc, so light stretches into the bow-tie shape real vinyl has.
const vinylFragment = /* glsl */ `
  precision highp float;
  varying vec2 vP;
  varying vec3 vW;
  varying vec3 vT;
  varying vec3 vN;
  uniform vec3 uLamp;
  uniform vec3 uWall;
  uniform vec3 uLampPos;
  uniform vec3 uWallPos;
  uniform float uPower;
  uniform float uOpacity;
  uniform float uPulse;

  float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }

  float groove(vec3 T, vec3 L, vec3 V, float sharp) {
    float d = dot(T, normalize(L + V));
    return pow(max(0.0, 1.0 - d * d), sharp);
  }

  void main() {
    float r = length(vP);
    vec3 T = normalize(vT);
    vec3 N = normalize(vN);
    vec3 V = normalize(cameraPosition - vW);
    if (dot(N, V) < 0.0) N = -N;

    float ring = hash(floor(r * 210.0));
    float fine = hash(floor(r * 620.0));
    float band = 0.0;
    band += smoothstep(0.012, 0.0, abs(r - 0.78));
    band += smoothstep(0.010, 0.0, abs(r - 0.97));
    band += smoothstep(0.012, 0.0, abs(r - 1.19));
    band += smoothstep(0.016, 0.0, abs(r - 1.46));
    band += smoothstep(0.05, 0.0, abs(r - 0.59));

    vec3 L1 = normalize(uLampPos - vW);
    vec3 L2 = normalize(uWallPos - vW);
    float play = 1.0 - clamp(band, 0.0, 1.0) * 0.75;
    float a = groove(T, L1, V, mix(70.0, 260.0, ring)) * max(0.0, dot(N, L1));
    float b = groove(T, L2, V, mix(50.0, 180.0, fine)) * max(0.0, dot(N, L2));

    vec3 col = vec3(0.011, 0.010, 0.009);
    col += uLamp * a * (0.28 + 0.62 * ring) * play * 0.72;
    col += uWall * b * (0.25 + 0.6 * fine) * play * 0.34;
    col += uLamp * pow(1.0 - max(0.0, dot(N, V)), 4.0) * 0.07;
    // A ring of light runs out through the grooves when the needle lands.
    float wave = smoothstep(0.16, 0.0, abs(r - mix(1.3, 0.5, uPulse))) * sin(3.14159 * clamp(uPulse, 0.0, 1.0));
    col += uLamp * wave * (0.25 + 0.75 * ring) * 0.5;
    col *= uPower;
    gl_FragColor = vec4(col, uOpacity);
    #include <colorspace_fragment>
  }
`;

export function vinylMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: vinylVertex,
    fragmentShader: vinylFragment,
    transparent: true,
    side: DoubleSide,
    uniforms: {
      uLamp: { value: LAMP },
      uWall: { value: WALL },
      uLampPos: { value: new Vector3(3.4, 4.2, 4.2) },
      uWallPos: { value: new Vector3(-5, -1.6, 3.2) },
      uPower: { value: 1 },
      uOpacity: { value: 1 },
      uPulse: { value: 0 },
    },
  });
}

/** The label needs these before it is painted, because it is only painted once. */
export const labelFonts = () =>
  Promise.all(
    ['400 90px "Libre Caslon Display"', 'italic 400 50px "Libre Caslon Text"', '400 90px "Tiro Tamil"'].map((f) =>
      document.fonts.load(f, 'Aஅ').catch(() => []),
    ),
  );

/** An oxblood label with gilt lettering, or the cover of the song that is on. */
export function labelTexture(opts: { title?: string; cover?: CanvasImageSource | null } = {}): CanvasTexture {
  const size = 1024;
  const mid = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const gilt = '#d6b981';
  if (opts.cover) {
    ctx.drawImage(opts.cover, 0, 0, size, size);
  } else {
    const ground = ctx.createRadialGradient(mid, mid * 0.8, 40, mid, mid, mid);
    ground.addColorStop(0, '#6d222b');
    ground.addColorStop(1, '#4c141c');
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = gilt;
    ctx.textAlign = 'center';
    ctx.font = '400 104px "Libre Caslon Display", "Tiro Tamil", serif';
    ctx.letterSpacing = '12px';
    ctx.fillText('AFTERHOURS', mid + 6, mid - 190, size * 0.72);
    ctx.letterSpacing = '0px';
    ctx.font = 'italic 400 54px "Libre Caslon Text", "Tiro Tamil", serif';
    ctx.fillText(opts.title ?? 'Side A', mid, mid + 200, size * 0.66);
    ctx.font = '400 40px "Libre Caslon Text", serif';
    ctx.fillText('33⅓ r.p.m.', mid, mid + 278);
    ctx.strokeStyle = gilt;
    ctx.lineWidth = 2.5;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(mid + side * 110, mid);
      ctx.lineTo(mid + side * 400, mid);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = gilt;
  for (const [radius, width] of [[mid - 14, 7], [mid - 34, 2.5], [84, 3]] as const) {
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(mid, mid, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Reflections for the brass. */
export function roomReflections(renderer: WebGLRenderer): Texture {
  const pmrem = new PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  pmrem.dispose();
  return env;
}

export function brass(env: Texture, roughness = 0.24): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: '#c9a262', metalness: 1, roughness, envMap: env, envMapIntensity: 0.95, transparent: true });
}

export interface RecordParts {
  spin: Group;
  vinyl: ShaderMaterial;
  label: MeshBasicMaterial;
}

export function makeRecord(label: Texture): RecordParts {
  const spin = new Group();
  const vinyl = vinylMaterial();
  const labelMat = new MeshBasicMaterial({ map: label, transparent: true });
  const face = new Mesh(new RingGeometry(LABEL_R - 0.01, R, 160, 1), vinyl);
  face.position.z = THICK / 2;
  const edge = new Mesh(
    new CylinderGeometry(R, R, THICK, 160, 1, true).rotateX(Math.PI / 2),
    new MeshBasicMaterial({ color: '#0c0b0a' }),
  );
  const labelMesh = new Mesh(new CircleGeometry(LABEL_R, 96), labelMat);
  labelMesh.position.z = THICK / 2 + 0.004;
  const hole = new Mesh(new CircleGeometry(0.03, 32), new MeshBasicMaterial({ color: '#0a0908' }));
  hole.position.z = THICK / 2 + 0.008;
  // See-through parts draw in this order, so the disc never covers what lies on it.
  face.renderOrder = 1;
  labelMesh.renderOrder = 2;
  hole.renderOrder = 3;
  spin.add(edge, face, labelMesh, hole);
  return { spin, vinyl, label: labelMat };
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

const PIVOT = new Vector3(R + 0.44, R * 0.64, 0);
const ARM = 1.78;
const TO_CENTRE = Math.atan2(-PIVOT.y, -PIVOT.x);
const REACH = Math.hypot(PIVOT.x, PIVOT.y);

/** Arm angle that puts the needle on the groove this far from the centre. */
function angleFor(radius: number): number {
  return Math.acos((ARM * ARM + REACH * REACH - radius * radius) / (2 * ARM * REACH));
}

export interface Tonearm {
  group: Group;
  /** \`radius\`: which groove it is over. \`lift\`: 1 is raised clear, 0 is on the record. */
  place(radius: number, lift: number): void;
}

export function makeTonearm(metal: MeshStandardMaterial, env: Texture): Tonearm {
  const group = new Group();
  group.position.copy(PIVOT);
  const ebony = new MeshStandardMaterial({ color: '#17120f', metalness: 0.2, roughness: 0.35, envMap: env, envMapIntensity: 0.7, transparent: true });

  const disc = (radius: number, height: number, z: number, mat: Material) => {
    const m = new Mesh(new CylinderGeometry(radius, radius * 1.03, height, 64).rotateX(Math.PI / 2), mat);
    m.position.z = z;
    return m;
  };
  group.add(disc(0.27, 0.05, 0.0, metal), disc(0.2, 0.12, 0.07, ebony), disc(0.13, 0.12, 0.17, metal));

  // Everything that swings. Inside it, everything that tips.
  const swing = new Group();
  const tip = new Group();
  swing.position.z = 0.25;
  swing.add(tip);
  group.add(swing);

  const curve = new CatmullRomCurve3([
    new Vector3(0.36, 0, 0),
    new Vector3(0, 0, 0),
    new Vector3(-0.5, -0.012, 0.004),
    new Vector3(-1.0, -0.075, 0),
    new Vector3(-1.4, -0.06, -0.012),
    new Vector3(-ARM + 0.2, 0.0, -0.03),
  ]);
  tip.add(new Mesh(new TubeGeometry(curve, 90, 0.026, 18), metal));
  const weight = new Mesh(new CylinderGeometry(0.098, 0.098, 0.2, 48).rotateZ(Math.PI / 2), metal);
  weight.position.x = 0.36;
  const weightBand = new Mesh(new CylinderGeometry(0.1015, 0.1015, 0.035, 48).rotateZ(Math.PI / 2), ebony);
  weightBand.position.x = 0.31;
  const joint = new Mesh(new SphereGeometry(0.075, 32, 20), metal);
  tip.add(weight, weightBand, joint);

  const shell = new Shape();
  shell.moveTo(0.14, 0.035);
  shell.lineTo(-0.13, 0.062);
  shell.quadraticCurveTo(-0.17, 0, -0.13, -0.062);
  shell.lineTo(0.14, -0.035);
  shell.closePath();
  const head = new Mesh(new ExtrudeGeometry(shell, { depth: 0.05, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 3 }), ebony);
  head.position.set(-ARM + 0.1, 0, -0.07);
  const lifter = new Mesh(new TubeGeometry(new CatmullRomCurve3([new Vector3(0, 0, 0), new Vector3(0.0, -0.1, 0.02), new Vector3(-0.03, -0.17, 0.05)]), 20, 0.009, 10), metal);
  lifter.position.set(-ARM + 0.08, -0.05, -0.03);
  const needle = new Mesh(new CylinderGeometry(0.008, 0.001, 0.07, 12).rotateX(Math.PI / 2), metal);
  needle.position.set(-ARM + 0.02, 0, -0.105);
  tip.add(head, lifter, needle);
  group.traverse((o) => (o.renderOrder = 6));

  return {
    group,
    place(radius, lift) {
      // The arm is modelled pointing along -x, so turn it half way round first.
      swing.rotation.z = TO_CENTRE + angleFor(radius) - Math.PI;
      tip.rotation.y = -0.052 + lift * 0.15;
    },
  };
}

/** Free everything a scene graph is holding on the graphics card. */
export function disposeTree(root: Group | { traverse: Group['traverse'] }): void {
  root.traverse((o) => {
    const mesh = o as Mesh;
    (mesh.geometry as BufferGeometry | undefined)?.dispose();
    const mats = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
    for (const m of mats) {
      (m as MeshBasicMaterial).map?.dispose();
      m.dispose();
    }
  });
}
