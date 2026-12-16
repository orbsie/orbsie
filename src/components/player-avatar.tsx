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
 * freezes the avatar; reduced motion holds the rest pose: no swing, raised
 * arms, lean, blink or breath.
 */

export type AvatarUniforms = {
  uAvPivot: { value: THREE.Vector3[] };
  uAvPhase: { value: number };
  uAvSwing: { value: number };
  uAvAir: { value: number };
  uAvLean: { value: number };
  uAvBlink: { value: number };
  uAvBreath: { value: number };
};

export function createAvatarUniforms(): AvatarUniforms {
  return {
    uAvPivot: {
      value: AVATAR_LIMB_PIVOTS.map((pivot) => new THREE.Vector3(...pivot)),
    },
    uAvPhase: { value: 0 },
    uAvSwing: { value: 0 },
    uAvAir: { value: 0 },
    uAvLean: { value: 0 },
    uAvBlink: { value: 0 },
    uAvBreath: { value: 0 },
  };
}

/**
 * avatarPose(p, t) poses a rest-pose point p and returns, in t, the
 * rotation for its normal: the eyes (limb 7) blink about their line; the
 * arms (2, 3) and legs (4, 5) swing (pitch, avatarRX) about their pivots,
 * the arms rising (roll, avatarRZ) and the legs parting in the air;
 * everything above the hips breathes and dips with each stride, the head
 * bobbing a little more; all of it leans about the feet. Locals: l limb,
 * w walk sine, s swing (none in the air), d side, v pivot, h hip, f foot,
 * n lean. Written compact because the source ships in the player runtime.
 */
const POSE_HEADER = /* glsl */ `
attribute float aLimb;
uniform vec3 uAvPivot[${AVATAR_LIMB_COUNT}];
uniform float uAvPhase,uAvSwing,uAvAir,uAvLean,uAvBlink,uAvBreath;
mat3 avatarRX(float a){float c=cos(a),s=sin(a);return mat3(1,0,0,0,c,s,0,-s,c);}
mat3 avatarRZ(float a){float c=cos(a),s=sin(a);return mat3(c,s,0,-s,c,0,0,0,1);}
vec3 avatarPose(vec3 p,out mat3 t){
float l=floor(aLimb+.5),w=sin(uAvPhase),s=uAvSwing*(1.-uAvAir);
t=mat3(1);
if(l>6.5){float e=uAvPivot[7].y;p.y=e+(p.y-e)*(1.-.92*uAvBlink);}
if(l>1.5&&l<5.5){
float d=mod(l,2.)<.5?1.:-1.;
vec3 v=uAvPivot[int(l)];
t=l<3.5?avatarRZ(d*2.3*uAvAir)*avatarRX(d*w*.8*s-.35*uAvAir):avatarRX(d*(.4*uAvAir-w*.7*s));
p=v+t*(p-v);
}
if(l<3.5||l>5.5){
float h=uAvPivot[4].y;
p.y=h+(p.y-h)*(1.+uAvBreath)-.022*s*abs(w);
if(l>.5&&(l<1.5||l>5.5))p.y+=.006*s*cos(2.*uAvPhase);
}
vec3 f=uAvPivot[0];
mat3 n=avatarRZ(uAvLean);
t=n*t;
return f+n*(p-f);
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
        `#include <common>\n${POSE_HEADER}varying float vAvatarGlow;`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
mat3 avatarTurn;
vec3 avatarPosed=avatarPose(position,avatarTurn);
objectNormal=avatarTurn*objectNormal;
vAvatarGlow=step(5.5,aLimb)*step(aLimb,6.5);`,
      )
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\ntransformed=avatarPosed;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying float vAvatarGlow;",
      )
      .replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\ntotalEmissiveRadiance+=vAvatarGlow*.6*diffuseColor.rgb;",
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
        "#include <begin_vertex>\nmat3 avatarTurn;\ntransformed=avatarPose(position,avatarTurn);",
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
  uniforms.uAvPhase.value = 0;
  uniforms.uAvSwing.value = 0;
  uniforms.uAvAir.value = 0;
  uniforms.uAvLean.value = 0;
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
  const swing = uniforms.uAvSwing;
  swing.value = still
    ? 0
    : approach(swing.value, Math.min(1, speed / FULL_SWING_SPEED), 10, dt);
  if (swing.value < 1e-3) swing.value = 0;
  if (!still)
    uniforms.uAvPhase.value =
      (uniforms.uAvPhase.value +
        (distance / STRIDE_CYCLE_METERS) * TWO_PI) %
      TWO_PI;
  rig.airborneFor = airborne ? rig.airborneFor + dt : 0;
  const air = uniforms.uAvAir;
  air.value = still
    ? 0
    : approach(air.value, rig.airborneFor > AIR_DELAY ? 1 : 0, 12, dt);
  if (air.value < 1e-3) air.value = 0;
  let turn = 0;
  if (facing !== undefined && rig.facing !== undefined && dt > 0) {
    let change = facing - rig.facing;
    change -= Math.round(change / TWO_PI) * TWO_PI;
    turn = change / dt;
  }
  rig.facing = facing;
  const lean = uniforms.uAvLean;
  lean.value = still
    ? 0
    : approach(
        lean.value,
        Math.max(-MAX_LEAN, Math.min(MAX_LEAN, -turn * 0.06)) * swing.value,
        8,
        dt,
      );
  if (Math.abs(lean.value) < 1e-4) lean.value = 0;
  uniforms.uAvBlink.value = still ? 0 : avatarBlink(time);
  uniforms.uAvBreath.value = still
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
