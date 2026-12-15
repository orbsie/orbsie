import type * as THREE from "three";
import type { OrbArt, OrbMiniatureShape } from "./landing-orb-art-types";
import {
  landingOrbGeometry,
  orbLandmarkGeometry,
} from "./landing-orb-geometry";
import type { LandingOrbTheme } from "./landing-orb-themes";
import type { LandingOrbTier } from "./render-budget";

/**
 * The visible landing globe is the theme's art turned only by the landing
 * roll, whatever the parcel frame of the current project. Its meshes are
 * therefore built once per theme and tier in the art's own orientation and
 * reused across submits, project switches and remounts. Callers may dispose
 * a cached geometry to free GPU buffers; three.js uploads it again on reuse.
 */
const MAX_PLANET_GEOMETRIES = 4;
const MAX_LANDMARK_GEOMETRIES = 48;
const planetGeometries = new Map<string, THREE.BufferGeometry>();
const landmarkGeometries = new Map<string, THREE.BufferGeometry>();

function cached(
  cache: Map<string, THREE.BufferGeometry>,
  limit: number,
  key: string,
  build: () => THREE.BufferGeometry,
): THREE.BufferGeometry {
  const existing = cache.get(key);
  if (existing) {
    cache.delete(key);
    cache.set(key, existing);
    return existing;
  }
  const geometry = build();
  cache.set(key, geometry);
  for (const [oldest, entry] of cache) {
    if (cache.size <= limit) break;
    cache.delete(oldest);
    entry.dispose();
  }
  return geometry;
}

/** The sculpted globe for one theme, tier and texture mode. */
export function landingPlanetGeometry(
  theme: LandingOrbTheme,
  art: OrbArt | undefined,
  mapped: boolean,
  tier: LandingOrbTier,
): THREE.BufferGeometry {
  return cached(
    planetGeometries,
    MAX_PLANET_GEOMETRIES,
    `${theme.id}:${tier}:${mapped ? "mapped" : "vertex"}:${art ? "art" : "plain"}`,
    () => landingOrbGeometry(theme, art, mapped, undefined, tier),
  );
}

/** One landmark miniature mesh, shared by every batch that draws it. */
export function landingLandmarkGeometry(
  shape: OrbMiniatureShape,
  compact: boolean,
  showcase: boolean | undefined,
): THREE.BufferGeometry {
  return cached(
    landmarkGeometries,
    MAX_LANDMARK_GEOMETRIES,
    `${shape}:${compact}:${Boolean(showcase)}`,
    () => orbLandmarkGeometry(shape, compact, showcase),
  );
}
