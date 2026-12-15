import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { useOrb } from "@/lib/store";

/**
 * A portal's face: one transparent disc whose fragment shader draws a
 * swirl of spiral arms broken up by polar noise, a bright rim, a luminous
 * see-through core and a slow ring drifting outward. While Play judges the
 * portal locked (the PortalGates overlay reports it), the swirl dims to
 * PORTAL_SWIRL_LOCKED_GLOW and brightens as it opens. Its time is the R3F
 * clock's, frozen under reduced motion.
 */

/** Local frame of the disc, shared with the PortalGates ring. */
export const PORTAL_DISC_CENTER_Y = 1.2;
export const PORTAL_DISC_RADIUS = 0.63;
/** 64 triangles: the swirl is all in the fragment shader. */
const PORTAL_DISC_SEGMENTS = 64;
export const PORTAL_SWIRL_LOCKED_GLOW = 0.35;
const PORTAL_COLOR = "#bdedcf";
const PORTAL_DEEP_COLOR = "#2f8a76";
/** Long sessions keep shader time small enough for mediump precision. */
const TIME_WRAP_SECONDS = 3600;

/** Openness (0 locked, 1 open) of each portal the gate overlay judges. */
const gateOpenness = new Map<string, number>();

/** Report a gate's openness; undefined when the overlay stops judging it. */
export function setPortalSwirlOpenness(entityId: string, mix?: number) {
  if (mix === undefined) gateOpenness.delete(entityId);
  else gateOpenness.set(entityId, Math.min(1, Math.max(0, mix)));
}

/** Glow for a portal: full outside Play and for portals no gate judges. */
export function portalSwirlGlow(entityId: string, playing: boolean): number {
  const open = playing ? (gateOpenness.get(entityId) ?? 1) : 1;
  return PORTAL_SWIRL_LOCKED_GLOW + (1 - PORTAL_SWIRL_LOCKED_GLOW) * open;
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
vUv = uv;
gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * Spiral arms winding inward, broken up by noise sampled round the twisted
 * angle's circle (so it wraps with the angle), over a deep base; a ring
 * drifting from the core to the rim every 3 s; a pale, see-through core
 * and a bright rim. Highlights stay a pale mint, never white, so nothing
 * in the portal reads, or measures, as the win's white glint. Kept
 * compact: the source ships in the player runtime.
 */
const FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uGlow;
uniform vec3 uColor;
uniform vec3 uDeep;
varying vec2 vUv;
float portalHash(vec2 p) {
return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float portalNoise(vec2 p) {
vec2 i = floor(p);
vec2 f = fract(p);
vec2 u = f * f * (3.0 - 2.0 * f);
return mix(
mix(portalHash(i), portalHash(i + vec2(1.0, 0.0)), u.x),
mix(portalHash(i + vec2(0.0, 1.0)), portalHash(i + vec2(1.0, 1.0)), u.x),
u.y
);
}
void main() {
vec2 p = vUv * 2.0 - 1.0;
float r = length(p);
float edge = 1.0 - smoothstep(0.96, 1.0, r);
float angle = atan(p.y, p.x);
float twist = angle + 4.2 * r - uTime * 1.1;
vec2 polar = vec2(cos(twist), sin(twist)) * (1.2 + 2.2 * r);
vec2 drift = vec2(cos(uTime * 0.2), sin(uTime * 0.2)) * 2.0;
float n = portalNoise(polar * 1.6 + drift) * 0.65
+ portalNoise(polar * 3.3 - drift.yx) * 0.35;
float arms = 0.5 + 0.5 * sin(3.0 * twist + 2.6 * n);
float swirl = smoothstep(0.2, 0.95, arms) * (0.55 + 0.45 * n);
float wave = fract(uTime / 3.0);
float ring = exp(-pow((r - wave) * 9.0, 2.0)) * (1.0 - wave);
float rim = smoothstep(0.8, 0.985, r);
float core = 1.0 - smoothstep(0.0, 0.42, r);
vec3 color = mix(uDeep, uColor, swirl);
color += uColor * ring * 0.55;
color = mix(color, vec3(1.0), core * 0.65);
color = mix(color, uColor * 1.3 + 0.12, rim);
color = min(color, vec3(0.56, 0.88, 0.6));
float alpha = mix(0.62, 0.95, swirl) * (1.0 - core * 0.3) + rim * 0.4 + ring * 0.2;
gl_FragColor = vec4(color * uGlow, clamp(alpha, 0.0, 1.0) * edge * mix(0.75, 1.0, uGlow));
#include <colorspace_fragment>
}
`;

export function createPortalSwirlMaterial(): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uGlow: { value: 1 },
      uColor: { value: new THREE.Color(PORTAL_COLOR) },
      uDeep: { value: new THREE.Color(PORTAL_DEEP_COLOR) },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  material.customProgramCacheKey = () => "orbsie-portal-swirl-v1";
  return material;
}

let discGeometry: THREE.CircleGeometry | undefined;
/** The disc every portal shares (never disposed). */
export function portalSwirlGeometry(): THREE.CircleGeometry {
  discGeometry ??= new THREE.CircleGeometry(
    PORTAL_DISC_RADIUS,
    PORTAL_DISC_SEGMENTS,
  );
  return discGeometry;
}

let motionPreference: MediaQueryList | undefined;
function prefersReducedMotion() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  motionPreference ??= window.matchMedia("(prefers-reduced-motion: reduce)");
  return motionPreference.matches;
}

export function PortalSwirl({ entityId }: { entityId: string }) {
  const material = useMemo(createPortalSwirlMaterial, []);
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ clock }) => {
    const { uniforms } = material;
    uniforms.uTime.value = prefersReducedMotion()
      ? 0
      : clock.elapsedTime % TIME_WRAP_SECONDS;
    uniforms.uGlow.value = portalSwirlGlow(
      entityId,
      useOrb.getState().playing,
    );
  });
  return (
    <mesh
      name="portal-swirl"
      position={[0, PORTAL_DISC_CENTER_Y, 0]}
      geometry={portalSwirlGeometry()}
      material={material}
    />
  );
}
