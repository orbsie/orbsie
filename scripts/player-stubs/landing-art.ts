// Standalone-player stand-in for the landing globe's sculpted surface and its
// miniature landmarks (src/lib/landing-orb-geometry.ts and
// src/components/landing-orb-landmarks.tsx, ~105 KB of minified model code).
// The player opens a finished world directly in the "editing" phase, so the
// landing Planet never mounts. If that ever changes, the globe degrades to a
// plain sphere without landmarks instead of failing. Themes, lighting and
// presentation stay real: the workspace still reads them.
import * as THREE from "three";
import type { LandingOrbLandmarks as RealLandingOrbLandmarks } from "@/components/landing-orb-landmarks";
import type {
  landingOrbGeometry as realLandingOrbGeometry,
  orbLandmarkGeometry as realOrbLandmarkGeometry,
} from "@/lib/landing-orb-geometry";
import { ORB_PLANET_RADIUS } from "@/lib/landing-orb-presentation";

export const landingOrbGeometry: typeof realLandingOrbGeometry = () =>
  new THREE.SphereGeometry(ORB_PLANET_RADIUS, 48, 32);

// Used by src/lib/landing-orb-resource-cache.ts to cache landmark meshes;
// the player never draws landmarks, so an empty geometry is enough.
export const orbLandmarkGeometry: typeof realOrbLandmarkGeometry = () =>
  new THREE.BufferGeometry();

export function LandingOrbLandmarks(
  props: Parameters<typeof RealLandingOrbLandmarks>[0],
): null {
  void props;
  return null;
}
