import type { BufferGeometry } from "three";

/**
 * A deep copy of geometry userData. It holds plain data only (flags, areas,
 * ids, material spans); anything structuredClone cannot copy is dropped
 * from the copy rather than shared with the source.
 */
export function cloneGeometryUserData(
  userData: Record<string, unknown>,
): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(userData)) {
    try {
      copy[key] = structuredClone(value);
    } catch {
      // Functions and other uncloneable values stay with the source.
    }
  }
  return copy;
}

/**
 * An owned copy of a cached or shared geometry. BufferGeometry.clone()
 * copies attributes but assigns the source's userData object by reference,
 * so a flag set on one copy (particleBridge, formationArea) would leak into
 * the cached template and every sibling made from it. Give each copy its own.
 */
export function cloneOwnedGeometry<T extends BufferGeometry>(source: T): T {
  const geometry = source.clone() as T;
  geometry.userData = cloneGeometryUserData(source.userData);
  return geometry;
}
