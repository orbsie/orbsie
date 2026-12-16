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
/**
 * Shader time wraps here to stay small enough for mediump precision. At
 * 220π s the twist (1.1 rad/s) and the drift (0.2 rad/s) both complete
 * whole turns, so the swirl does not jump; only the 3 s ring restarts.
 */
export const PORTAL_SWIRL_TIME_WRAP_SECONDS = 220 * Math.PI;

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
void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
`;

/**
 * Spiral arms winding inward (t, the twisted angle), broken up by two
 * octaves of value noise (k) sampled round the twisted angle's circle so it
 * wraps with the angle, over a deep base; a ring (g) drifting from the core
 * to the rim every 3 s; a pale, see-through core (c) and a bright rim (m).
 * Highlights stay a pale mint, never white, so nothing in the portal reads,
 * or measures, as the win's white glint. The angle is offset off the
 * disc's centre vertex, where atan(0, 0) is undefined. Written compact
 * because the source ships in the player runtime.
 */
const FRAGMENT = /* glsl */ `
uniform float uTime,uGlow;
uniform vec3 uColor,uDeep;
varying vec2 vUv;
float portalHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float portalNoise(vec2 p){
vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f);
return mix(mix(portalHash(i),portalHash(i+vec2(1,0)),u.x),mix(portalHash(i+vec2(0,1)),portalHash(i+1.),u.x),u.y);
}
void main(){
vec2 p=vUv*2.-1.;
float r=length(p),t=atan(p.y,p.x+1e-5)+4.2*r-uTime*1.1;
vec2 q=vec2(cos(t),sin(t))*(1.2+2.2*r),d=vec2(cos(uTime*.2),sin(uTime*.2))*2.;
float k=portalNoise(q*1.6+d)*.65+portalNoise(q*3.3-d.yx)*.35,
s=smoothstep(.2,.95,.5+.5*sin(3.*t+2.6*k))*(.55+.45*k),
w=fract(uTime/3.),e=(r-w)*9.,g=exp(-e*e)*(1.-w),
m=smoothstep(.8,.985,r),c=1.-smoothstep(0.,.42,r);
vec3 o=mix(mix(uDeep,uColor,s)+uColor*g*.55,vec3(1),c*.65);
o=min(mix(o,uColor*1.3+.12,m),vec3(.56,.88,.6));
gl_FragColor=vec4(o*uGlow,clamp(mix(.62,.95,s)*(1.-c*.3)+m*.4+g*.2,0.,1.)*(1.-smoothstep(.96,1.,r))*mix(.75,1.,uGlow));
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
      : clock.elapsedTime % PORTAL_SWIRL_TIME_WRAP_SECONDS;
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
