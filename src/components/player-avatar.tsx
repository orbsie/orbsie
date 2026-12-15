import { useEffect, useMemo, type RefObject } from "react";
import * as THREE from "three";
import {
  AVATAR_LIMB_COUNT,
  AVATAR_LIMB_PIVOTS,
  avatarBlink,
  avatarGeometry,
  isSharedAvatarGeometry,
} from "@/lib/avatar-model";

/**
 * The Play avatar: one mesh (avatar-model.ts) in a lit standard material
 * whose vertex shader poses it every frame from six uniforms:
 * - walk: the arms and legs swing about their pivots with a phase that
 *   follows the distance walked, and the body dips with each stride;
 * - air: the arms rise and the legs part while airborne;
 * - lean: the body leans into a turn, at most 8 degrees;
 * - blink and breath: a seeded blink every 3 to 5 s, and idle breathing.
 * A depth material runs the same pose, so the shadow follows the limbs.
 * Squash and stretch stays on the mesh's own scale (avatar-squash.ts).
 * All time comes from the R3F clock the caller passes in, so a frozen clock
 * freezes the avatar; reduced motion turns the swing, blink and breath off.
 */

export type AvatarUniforms = {
  uAvatarPivot: { value: THREE.Vector3[] };
  uAvatarPhase: { value: number };
  uAvatarSwing: { value: number };
  uAvatarAir: { value: number };
  uAvatarLean: { value: number };
  uAvatarBlink: { value: number };
  uAvatarBreath: { value: number };
};

export function createAvatarUniforms(): AvatarUniforms {
  return {
    uAvatarPivot: {
      value: AVATAR_LIMB_PIVOTS.map((pivot) => new THREE.Vector3(...pivot)),
    },
    uAvatarPhase: { value: 0 },
    uAvatarSwing: { value: 0 },
    uAvatarAir: { value: 0 },
    uAvatarLean: { value: 0 },
    uAvatarBlink: { value: 0 },
    uAvatarBreath: { value: 0 },
  };
}

/**
 * avatarPose(p, turn) poses a rest-pose point and returns, in turn, the
 * rotation for its normal: the eyes blink about their line; the arms and
 * legs swing (pitch) about their pivots, the arms rising (roll) and the
 * legs parting in the air; everything above the hips breathes and dips with
 * each stride, the head bobbing a little more; all of it leans about the
 * feet. Kept compact: the source ships in the player runtime.
 */
const POSE_HEADER = /* glsl */ `
attribute float aLimb;
uniform vec3 uAvatarPivot[${AVATAR_LIMB_COUNT}];
uniform float uAvatarPhase;
uniform float uAvatarSwing;
uniform float uAvatarAir;
uniform float uAvatarLean;
uniform float uAvatarBlink;
uniform float uAvatarBreath;
mat3 avatarRotX(float a) {
float c = cos(a);
float s = sin(a);
return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
}
mat3 avatarRotZ(float a) {
float c = cos(a);
float s = sin(a);
return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0);
}
vec3 avatarPose(vec3 p, out mat3 turn) {
float limb = floor(aLimb + 0.5);
float walk = sin(uAvatarPhase);
float swing = uAvatarSwing * (1.0 - uAvatarAir);
turn = mat3(1.0);
if (limb > 6.5) {
float line = uAvatarPivot[7].y;
p.y = line + (p.y - line) * (1.0 - 0.92 * uAvatarBlink);
}
if (limb > 1.5 && limb < 5.5) {
float side = mod(limb, 2.0) < 0.5 ? 1.0 : -1.0;
vec3 pivot = uAvatarPivot[int(limb)];
float pitch = 0.0;
float roll = 0.0;
if (limb < 3.5) {
pitch = side * walk * 0.8 * swing - 0.35 * uAvatarAir;
roll = side * 2.3 * uAvatarAir;
} else {
pitch = -side * walk * 0.7 * swing + side * 0.4 * uAvatarAir;
}
turn = avatarRotZ(roll) * avatarRotX(pitch);
p = pivot + turn * (p - pivot);
}
if (limb < 3.5 || limb > 5.5) {
float hip = uAvatarPivot[4].y;
p.y = hip + (p.y - hip) * (1.0 + uAvatarBreath) - 0.022 * swing * abs(walk);
if (limb > 0.5 && (limb < 1.5 || limb > 5.5))
p.y += 0.006 * swing * cos(2.0 * uAvatarPhase);
}
vec3 foot = uAvatarPivot[0];
mat3 lean = avatarRotZ(uAvatarLean);
turn = lean * turn;
return foot + lean * (p - foot);
}
`;

function bindUniforms(
  shader: THREE.WebGLProgramParametersWithUniforms,
  uniforms: AvatarUniforms,
) {
  Object.assign(shader.uniforms, uniforms);
}

export function createAvatarMaterial(
  uniforms: AvatarUniforms = createAvatarUniforms(),
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0,
  });
  material.onBeforeCompile = (shader) => {
    bindUniforms(shader, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>\n${POSE_HEADER}\nvarying float vAvatarGlow;`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
mat3 avatarTurn;
vec3 avatarPosed = avatarPose(position, avatarTurn);
objectNormal = avatarTurn * objectNormal;
vAvatarGlow = step(5.5, aLimb) * step(aLimb, 6.5);`,
      )
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\ntransformed = avatarPosed;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying float vAvatarGlow;",
      )
      .replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vAvatarGlow * 0.6 * diffuseColor.rgb;",
      );
  };
  material.customProgramCacheKey = () => "orbsie-avatar-v1";
  return material;
}

/** The shadow pass's depth material, posed like the avatar. */
export function createAvatarDepthMaterial(
  uniforms: AvatarUniforms = createAvatarUniforms(),
): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial();
  material.onBeforeCompile = (shader) => {
    bindUniforms(shader, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${POSE_HEADER}`)
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nmat3 avatarTurn;\ntransformed = avatarPose(position, avatarTurn);",
      );
  };
  material.customProgramCacheKey = () => "orbsie-avatar-depth-v1";
  return material;
}

/** Walk-cycle length: one left and one right stride, in metres. */
const STRIDE_CYCLE_METERS = 1.3;
/** The gameplay walking speed (gameplay.ts MOVE_SPEED), for a full swing. */
const FULL_SWING_SPEED = 4;
const MAX_LEAN = (8 * Math.PI) / 180;
const AIR_DELAY = 0.06;
const TWO_PI = Math.PI * 2;

export type AvatarRig = {
  uniforms: AvatarUniforms;
  material: THREE.MeshStandardMaterial;
  depthMaterial: THREE.MeshDepthMaterial;
  /** Last flat facing, to measure the turn rate for the lean. */
  facing: number | undefined;
  /** Seconds off the ground, so a one-frame step never raises the arms. */
  airborneFor: number;
};

export function createAvatarRig(): AvatarRig {
  const uniforms = createAvatarUniforms();
  return {
    uniforms,
    material: createAvatarMaterial(uniforms),
    depthMaterial: createAvatarDepthMaterial(uniforms),
    facing: undefined,
    airborneFor: 0,
  };
}

/** Back to the rest pose, as on a respawn. */
export function resetAvatarRig(rig: AvatarRig) {
  const { uniforms } = rig;
  uniforms.uAvatarPhase.value = 0;
  uniforms.uAvatarSwing.value = 0;
  uniforms.uAvatarAir.value = 0;
  uniforms.uAvatarLean.value = 0;
  rig.facing = undefined;
  rig.airborneFor = 0;
}

function approach(current: number, target: number, rate: number, dt: number) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

let motionPreference: MediaQueryList | undefined;
function prefersReducedMotion() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  motionPreference ??= window.matchMedia("(prefers-reduced-motion: reduce)");
  return motionPreference.matches;
}

/**
 * Advance the pose by one frame: `walked` metres of horizontal travel this
 * frame (0 for a respawn or a carried ride), `airborne` off the ground, and
 * the flat `facing` (undefined on planets, which do not lean). Writes the
 * six pose uniforms and allocates nothing.
 */
export function advanceAvatarRig(
  rig: AvatarRig,
  time: number,
  delta: number,
  walked: number,
  airborne: boolean,
  facing: number | undefined,
) {
  const dt = Math.min(Math.max(delta, 0), 0.1);
  const { uniforms } = rig;
  const still = prefersReducedMotion();
  const distance = Number.isFinite(walked) && walked > 0 ? walked : 0;
  const speed = dt > 0 ? distance / dt : 0;
  const swing = uniforms.uAvatarSwing;
  swing.value = still
    ? 0
    : approach(swing.value, Math.min(1, speed / FULL_SWING_SPEED), 10, dt);
  if (swing.value < 1e-3) swing.value = 0;
  if (!still)
    uniforms.uAvatarPhase.value =
      (uniforms.uAvatarPhase.value +
        (distance / STRIDE_CYCLE_METERS) * TWO_PI) %
      TWO_PI;
  rig.airborneFor = airborne ? rig.airborneFor + dt : 0;
  const air = uniforms.uAvatarAir;
  air.value = approach(air.value, rig.airborneFor > AIR_DELAY ? 1 : 0, 12, dt);
  if (air.value < 1e-3) air.value = 0;
  let turn = 0;
  if (facing !== undefined && rig.facing !== undefined && dt > 0) {
    let change = facing - rig.facing;
    change -= Math.round(change / TWO_PI) * TWO_PI;
    turn = change / dt;
  }
  rig.facing = facing;
  const lean = uniforms.uAvatarLean;
  lean.value = still
    ? 0
    : approach(
        lean.value,
        Math.max(-MAX_LEAN, Math.min(MAX_LEAN, -turn * 0.06)) * swing.value,
        8,
        dt,
      );
  if (Math.abs(lean.value) < 1e-4) lean.value = 0;
  uniforms.uAvatarBlink.value = still ? 0 : avatarBlink(time);
  uniforms.uAvatarBreath.value = still
    ? 0
    : 0.012 * Math.sin(time * 2.1) * (1 - swing.value);
}

const ignoreRaycast = () => {};

/**
 * The avatar mesh inside the player's group. `accent` is the world's
 * art-direction accent for the scarf and backpack.
 */
export function PlayerAvatar({
  rig,
  accent,
  meshRef,
}: {
  rig: AvatarRig;
  accent?: string;
  meshRef: RefObject<THREE.Mesh | null>;
}) {
  const geometry = useMemo(() => avatarGeometry(accent), [accent]);
  useEffect(
    () => () => {
      if (!isSharedAvatarGeometry(geometry)) geometry.dispose();
    },
    [geometry],
  );
  useEffect(
    () => () => {
      rig.material.dispose();
      rig.depthMaterial.dispose();
    },
    [rig],
  );
  return (
    <mesh
      ref={meshRef}
      name="player-avatar"
      geometry={geometry}
      material={rig.material}
      customDepthMaterial={rig.depthMaterial}
      castShadow
      raycast={ignoreRaycast}
    />
  );
}
