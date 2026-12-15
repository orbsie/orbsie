import type { BufferGeometry } from "three";

/** Development builds report userData that does not survive a copy. */
function warnLossyUserData(key: string, problem: string) {
  if (typeof process !== "undefined" && process.env.NODE_ENV === "production")
    return;
  console.warn(
    `Geometry userData "${key}" ${problem}; keep geometry userData plain data.`,
  );
}

/**
 * A deep copy of geometry userData.
 *
 * Geometry userData must hold plain data only: flags, numbers, strings,
 * arrays, plain objects and typed arrays (areas, ids, material spans).
 * structuredClone strips prototypes, so a class instance such as a
 * THREE.Box3 would come back as a plain object without its methods, and a
 * function cannot be copied at all: it is left out of the copy rather than
 * shared with the source. Development builds warn about either at the top
 * level.
 */
export function cloneGeometryUserData(
  userData: Record<string, unknown>,
): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(userData)) {
    let cloned: unknown;
    try {
      cloned = structuredClone(value);
    } catch {
      warnLossyUserData(key, "cannot be copied and was left out");
      continue;
    }
    if (
      typeof value === "object" &&
      value !== null &&
      Object.getPrototypeOf(cloned) !== Object.getPrototypeOf(value)
    )
      warnLossyUserData(key, "lost its class when copied");
    copy[key] = cloned;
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
