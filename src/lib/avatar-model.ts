import * as THREE from "three";

/**
 * The Play avatar's mesh: a small stylized explorer built from primitives
 * and merged into one indexed BufferGeometry, so the whole character is one
 * draw call and one shadow pass. Every vertex carries a vertex colour and a
 * limb id (`aLimb`); the avatar's vertex shader (player-avatar.tsx) swings
 * the arms and legs about their pivots, bobs, breathes, blinks and leans.
 *
 * Local frame: y up, facing +z, centred on the player position like the old
 * capsule (0.8 m tall), so the feet rest at y = -0.4.
 */

/** Limb ids in the `aLimb` attribute. */
export const AVATAR_LIMB = Object.freeze({
  body: 0,
  head: 1,
  armLeft: 2,
  armRight: 3,
  legLeft: 4,
  legRight: 5,
  /** The antenna tip: moves with the head and glows. */
  glow: 6,
  /** Sclera, pupils and catchlights: move with the head and blink. */
  eyes: 7,
});
export const AVATAR_LIMB_COUNT = 8;

/** Half the avatar's height: the capsule's, so the feet stay planted. */
export const AVATAR_HALF_HEIGHT = 0.4;

type Vec3 = readonly [number, number, number];

/**
 * Pivot of each limb, indexed by limb id. The body's is the ground contact
 * (the lean pivot); the head's, the glow's and the eyes' the neck, except
 * that the eyes blink about their own line.
 */
export const AVATAR_LIMB_PIVOTS: readonly Vec3[] = Object.freeze([
  [0, -AVATAR_HALF_HEIGHT, 0],
  [0, 0.02, 0],
  [0.118, -0.035, 0],
  [-0.118, -0.035, 0],
  [0.058, -0.19, 0],
  [-0.058, -0.19, 0],
  [0, 0.02, 0],
  [0, 0.13, 0.13],
] as const);

export const AVATAR_COLORS = Object.freeze({
  /** The old capsule's cream. */
  body: "#fff8db",
  /** The old capsule's teal eye: hair cap, mitts, and the default accent. */
  accent: "#3a665c",
  /** Belt, hem, trousers, brows and the antenna stalk. */
  trim: "#294a42",
  boot: "#1f302c",
  sclera: "#ffffff",
  ink: "#16201d",
  catchlight: "#ffffff",
  cheek: "#f2a196",
  /** The old capsule's glow. */
  glow: "#f1c071",
});

type Part = {
  geometry: THREE.BufferGeometry;
  limb: number;
  color: string;
  /** Takes the world's accent colour: the scarf and the backpack. */
  accent?: boolean;
};

const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();
const euler = new THREE.Euler();
const translation = new THREE.Vector3();
const scaling = new THREE.Vector3();

function part(
  geometry: THREE.BufferGeometry,
  limb: number,
  color: string,
  position: Vec3,
  scale: Vec3 = [1, 1, 1],
  rotation: Vec3 = [0, 0, 0],
  accent = false,
): Part {
  matrix.compose(
    translation.set(...position),
    quaternion.setFromEuler(euler.set(...rotation)),
    scaling.set(...scale),
  );
  geometry.applyMatrix4(matrix);
  return { geometry, limb, color, accent };
}

/** A dome of `segments` around +z (a hemisphere turned to face forward). */
function dome(segments: number, rings: number) {
  return new THREE.SphereGeometry(
    1,
    segments,
    rings,
    0,
    Math.PI * 2,
    0,
    Math.PI / 2,
  ).rotateX(Math.PI / 2);
}

/** Surface point and outward yaw on the head ellipsoid at (x, y). */
const HEAD_CENTER_Y = 0.142;
const HEAD_RADII: Vec3 = [0.155, 0.142, 0.148];
function onHead(x: number, y: number, lift = 0): { at: Vec3; yaw: number } {
  const [a, b, c] = HEAD_RADII;
  const dy = y - HEAD_CENTER_Y;
  const z = c * Math.sqrt(Math.max(0, 1 - (x / a) ** 2 - (dy / b) ** 2));
  // Gradient of the ellipsoid: the outward normal's yaw about y.
  const yaw = Math.atan2(x / (a * a), z / (c * c));
  return {
    at: [x + Math.sin(yaw) * lift, y, z + Math.cos(yaw) * lift],
    yaw,
  };
}

function avatarParts(): Part[] {
  const { body, accent, trim, boot, sclera, ink, catchlight, cheek, glow } =
    AVATAR_COLORS;
  const L = AVATAR_LIMB;
  const parts: Part[] = [];

  // Torso: a lathe with a bevelled hem in the trim colour below the body.
  const hem = [
    [0, -0.262],
    [0.112, -0.262],
    [0.15, -0.253],
    [0.161, -0.237],
    [0.157, -0.221],
    [0.141, -0.212],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  parts.push(part(new THREE.LatheGeometry(hem, 16), L.body, trim, [0, 0, 0]));
  const torso = [
    [0.141, -0.212],
    [0.131, -0.19],
    [0.127, -0.15],
    [0.131, -0.095],
    [0.128, -0.05],
    [0.116, -0.02],
    [0.092, 0.004],
    [0.052, 0.021],
    [0.0, 0.026],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  parts.push(
    part(new THREE.LatheGeometry(torso, 16), L.body, body, [0, 0, 0]),
    // Belt and buckle.
    part(
      new THREE.CylinderGeometry(0.1315, 0.1315, 0.03, 16, 1, true),
      L.body,
      trim,
      [0, -0.15, 0],
    ),
    part(new THREE.BoxGeometry(0.038, 0.026, 0.012), L.body, glow, [
      0, -0.15, 0.131,
    ]),
    // A round badge on the chest.
    part(
      new THREE.CircleGeometry(0.022, 10),
      L.body,
      accent,
      [0.051, -0.078, 0.1225],
      [1, 1, 1],
      [-0.05, 0.395, 0],
    ),
    // Scarf: a ring round the neck and a tail over the chest.
    part(
      new THREE.TorusGeometry(0.086, 0.03, 6, 16),
      L.body,
      accent,
      [0, 0.012, 0],
      [1, 1, 1],
      [Math.PI / 2, 0, 0],
      true,
    ),
    part(
      new THREE.BoxGeometry(0.046, 0.1, 0.018),
      L.body,
      accent,
      [-0.045, -0.035, 0.117],
      [1, 1, 1],
      [-0.12, -0.38, 0.12],
      true,
    ),
    // Backpack: a rounded bag with a flap.
    part(
      new THREE.SphereGeometry(1, 8, 6),
      L.body,
      accent,
      [0, -0.09, -0.152],
      [0.09, 0.086, 0.048],
      [0, 0, 0],
      true,
    ),
    part(
      new THREE.BoxGeometry(0.15, 0.045, 0.07),
      L.body,
      trim,
      [0, -0.026, -0.148],
      [1, 1, 1],
      [0.18, 0, 0],
    ),
  );

  // Head, hair cap and antenna.
  parts.push(
    part(
      new THREE.SphereGeometry(1, 18, 12),
      L.head,
      body,
      [0, HEAD_CENTER_Y, 0],
      HEAD_RADII,
    ),
    part(
      new THREE.SphereGeometry(1, 18, 7, 0, Math.PI * 2, 0, Math.PI * 0.43),
      L.head,
      accent,
      [0, HEAD_CENTER_Y + 0.006, -0.006],
      [0.163, 0.152, 0.158],
      [-0.2, 0, 0],
    ),
    part(
      new THREE.CylinderGeometry(0.008, 0.011, 0.09, 6, 1, true),
      L.head,
      trim,
      [0, 0.318, -0.012],
    ),
    part(new THREE.SphereGeometry(0.03, 10, 6), L.glow, glow, [
      0, 0.37, -0.012,
    ]),
  );

  // Face: domed eyes (sclera, pupil, catchlight), brows, cheeks and a smile.
  for (const side of [1, -1]) {
    const eye = onHead(0.058 * side, 0.13, -0.008);
    parts.push(
      part(
        dome(12, 4),
        L.eyes,
        sclera,
        eye.at,
        [0.034, 0.043, 0.013],
        [0, eye.yaw, 0],
      ),
    );
    const pupil = onHead(0.056 * side, 0.127, -0.002);
    parts.push(
      part(
        dome(10, 3),
        L.eyes,
        ink,
        pupil.at,
        [0.024, 0.032, 0.011],
        [0, pupil.yaw, 0],
      ),
    );
    const shine = onHead(0.056 * side + 0.009, 0.139, 0.0095);
    parts.push(
      part(
        new THREE.CircleGeometry(0.008, 6),
        L.eyes,
        catchlight,
        shine.at,
        [1, 1, 1],
        [0, shine.yaw, 0],
      ),
    );
    const brow = onHead(0.06 * side, 0.19, 0.002);
    parts.push(
      part(
        new THREE.BoxGeometry(0.042, 0.009, 0.01),
        L.head,
        trim,
        brow.at,
        [1, 1, 1],
        [-0.3, brow.yaw, 0.14 * side],
      ),
    );
    const blush = onHead(0.097 * side, 0.088, -0.004);
    parts.push(
      part(
        dome(8, 3),
        L.head,
        cheek,
        blush.at,
        [0.026, 0.015, 0.008],
        [0, blush.yaw, 0],
      ),
    );
  }
  const mouth = onHead(0, 0.082, 0.0);
  parts.push(
    part(
      new THREE.TorusGeometry(0.018, 0.0045, 3, 8, Math.PI),
      L.head,
      ink,
      mouth.at,
      [1, 1, 1],
      [-0.25, 0, Math.PI],
    ),
  );

  // Arms: tapered sleeves with cuffs and mitts, hanging from the shoulders.
  for (const [limb, side] of [
    [L.armLeft, 1],
    [L.armRight, -1],
  ] as const) {
    const [px, py] = AVATAR_LIMB_PIVOTS[limb];
    const tilt = 0.34 * side;
    const along = (distance: number): Vec3 => [
      px + Math.sin(tilt) * distance,
      py - Math.cos(tilt) * distance,
      0,
    ];
    parts.push(
      // The shoulder: rounds off the sleeve's top where it leaves the torso.
      part(new THREE.SphereGeometry(0.04, 8, 5), limb, body, [px, py, 0]),
      part(
        new THREE.CylinderGeometry(0.036, 0.03, 0.15, 8, 2, true),
        limb,
        body,
        along(0.06),
        [1, 1, 1],
        [0, 0, tilt],
      ),
      part(
        new THREE.CylinderGeometry(0.0335, 0.0335, 0.018, 8, 1, true),
        limb,
        trim,
        along(0.128),
        [1, 1, 1],
        [0, 0, tilt],
      ),
      part(
        new THREE.SphereGeometry(1, 8, 6),
        limb,
        accent,
        along(0.162),
        [0.04, 0.045, 0.038],
        [0, 0, tilt],
      ),
    );
  }

  // Legs in trousers, and boots with soles.
  for (const [limb, side] of [
    [L.legLeft, 1],
    [L.legRight, -1],
  ] as const) {
    const x = 0.058 * side;
    parts.push(
      part(
        new THREE.CylinderGeometry(0.044, 0.04, 0.16, 8, 1, true),
        limb,
        trim,
        [x, -0.27, 0],
      ),
      part(
        dome(10, 4),
        limb,
        boot,
        [x, -AVATAR_HALF_HEIGHT, 0.016],
        [0.056, 0.078, 0.062],
        [-Math.PI / 2, 0, 0],
      ),
      part(
        new THREE.CircleGeometry(1, 10),
        limb,
        boot,
        [x, -AVATAR_HALF_HEIGHT, 0.016],
        [0.056, 0.078, 1],
        [Math.PI / 2, 0, 0],
      ),
    );
  }
  return parts;
}

export type AvatarGeometryRanges = {
  /** Vertex ranges [start, end) that take the world's accent colour. */
  accent: readonly (readonly [number, number])[];
};

function mergeParts(parts: Part[]): {
  geometry: THREE.BufferGeometry;
  ranges: AvatarGeometryRanges;
} {
  let vertices = 0;
  let indices = 0;
  for (const { geometry } of parts) {
    const count = geometry.getAttribute("position").count;
    vertices += count;
    indices += geometry.index ? geometry.index.count : count;
  }
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const color = new Float32Array(vertices * 3);
  const limb = new Uint8Array(vertices);
  const index =
    vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
  const accent: [number, number][] = [];
  const paint = new THREE.Color();
  let vertex = 0;
  let cursor = 0;
  for (const part of parts) {
    const source = part.geometry;
    const sourcePosition = source.getAttribute("position");
    const sourceNormal = source.getAttribute("normal");
    const count = sourcePosition.count;
    paint.set(part.color);
    for (let item = 0; item < count; item++) {
      const at = (vertex + item) * 3;
      position[at] = sourcePosition.getX(item);
      position[at + 1] = sourcePosition.getY(item);
      position[at + 2] = sourcePosition.getZ(item);
      normal[at] = sourceNormal.getX(item);
      normal[at + 1] = sourceNormal.getY(item);
      normal[at + 2] = sourceNormal.getZ(item);
      color[at] = paint.r;
      color[at + 1] = paint.g;
      color[at + 2] = paint.b;
      limb[vertex + item] = part.limb;
    }
    if (source.index)
      for (let item = 0; item < source.index.count; item++)
        index[cursor++] = vertex + source.index.getX(item);
    else for (let item = 0; item < count; item++) index[cursor++] = vertex + item;
    if (part.accent) accent.push([vertex, vertex + count]);
    vertex += count;
    source.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(color, 3));
  geometry.setAttribute("aLimb", new THREE.BufferAttribute(limb, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingBox();
  // The walk swings the limbs and raises the arms past the rest pose:
  // bound the motion, not the rest pose, so the avatar is never culled.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.62);
  return { geometry, ranges: { accent } };
}

let base:
  | { geometry: THREE.BufferGeometry; ranges: AvatarGeometryRanges }
  | undefined;

/** Build the avatar geometry: deterministic, the same arrays every time. */
export function buildAvatarGeometry(): {
  geometry: THREE.BufferGeometry;
  ranges: AvatarGeometryRanges;
} {
  return mergeParts(avatarParts());
}

/**
 * The shared avatar geometry, built once. With an `accent` colour (the
 * world's art-direction accent), a copy whose scarf and backpack take it;
 * the caller owns and disposes that copy.
 */
export function avatarGeometry(accent?: string): THREE.BufferGeometry {
  base ??= buildAvatarGeometry();
  if (!accent) return base.geometry;
  const copy = base.geometry.clone();
  copy.boundingSphere = base.geometry.boundingSphere!.clone();
  const color = copy.getAttribute("color") as THREE.BufferAttribute;
  const paint = new THREE.Color(accent);
  for (const [start, end] of base.ranges.accent)
    for (let vertex = start; vertex < end; vertex++)
      color.setXYZ(vertex, paint.r, paint.g, paint.b);
  return copy;
}

/** True for the shared geometry, which no component may dispose. */
export function isSharedAvatarGeometry(geometry: THREE.BufferGeometry) {
  return geometry === base?.geometry;
}

/**
 * Blink amount (0 open, 1 shut) at `time` seconds: one blink in each 4 s
 * window at a seeded offset, so blinks come every 3 to 5 s, the same on
 * every run, and a frozen clock freezes them.
 */
export const AVATAR_BLINK_SECONDS = 0.16;
export function avatarBlink(time: number, seed = 0x5eed): number {
  if (!Number.isFinite(time) || time < 0) return 0;
  const window = Math.floor(time / 4);
  // A small integer hash of the window and seed, in [0, 1).
  let hash = Math.imul(window ^ seed, 0x45d9f3b) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b) >>> 0;
  hash = (hash ^ (hash >>> 16)) >>> 0;
  const offset = 0.5 + hash / 4294967296;
  const local = time - window * 4 - offset;
  if (local < 0 || local > AVATAR_BLINK_SECONDS) return 0;
  return Math.sin((Math.PI * local) / AVATAR_BLINK_SECONDS);
}
