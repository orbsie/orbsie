import * as THREE from "three";

/**
 * Per-vertex surface finish read by the formation material.
 *
 * Contract shared by the geometry side (bevels, junction occlusion) and the
 * material side (occlusion, edge highlights):
 * - attribute name `orbsieFinish`, item size 4, signed bytes, normalized;
 * - x: occlusion, 1 = fully open, lower = occluded;
 * - y, z, w: signed per-vertex edge coordinates; 1 means no edge, the
 *   magnitude falls to 0 at a hard edge, and a negative value marks a
 *   concave edge;
 * - `geometry.userData.orbsieFinishAt`: the time (performance.now() ms) the
 *   finish was attached, so the material can fade it in;
 * - a mesh without the attribute reads FINISH_DEFAULT (open, no edges).
 */
export const FINISH_ATTRIBUTE = "orbsieFinish";
export const FINISH_ITEM_SIZE = 4;
export const FINISH_AT_KEY = "orbsieFinishAt";
export const FINISH_DEFAULT: readonly [number, number, number, number] = [
  1, 1, 1, 1,
];

const BYTE_MAX = 127;

/** Encode a finish component in [-1, 1] as a normalized signed byte. */
export function encodeFinishComponent(value: number): number {
  const v = Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 1;
  return Math.round(v * BYTE_MAX);
}

/** Decode a stored signed byte the way WebGL reads a normalized byte. */
export function decodeFinishComponent(byte: number): number {
  return Math.max(-1, byte / BYTE_MAX);
}

/** A finish attribute for `count` vertices, every vertex open with no edges. */
export function createFinishAttribute(count: number): THREE.BufferAttribute {
  const data = new Int8Array(Math.max(0, count) * FINISH_ITEM_SIZE);
  data.fill(BYTE_MAX);
  return new THREE.BufferAttribute(data, FINISH_ITEM_SIZE, true);
}

/** Write one vertex's finish. Edges default to "no edge". */
export function writeFinish(
  attribute: THREE.BufferAttribute,
  index: number,
  occlusion: number,
  edges: readonly [number, number, number] = [1, 1, 1],
): void {
  const array = attribute.array as Int8Array;
  const o = index * FINISH_ITEM_SIZE;
  array[o] = encodeFinishComponent(occlusion);
  array[o + 1] = encodeFinishComponent(edges[0]);
  array[o + 2] = encodeFinishComponent(edges[1]);
  array[o + 3] = encodeFinishComponent(edges[2]);
}

/** Read one vertex's finish as decoded floats [occlusion, ey, ez, ew]. */
export function readFinish(
  attribute: THREE.BufferAttribute,
  index: number,
): [number, number, number, number] {
  const array = attribute.array as Int8Array;
  const o = index * FINISH_ITEM_SIZE;
  return [
    decodeFinishComponent(array[o]),
    decodeFinishComponent(array[o + 1]),
    decodeFinishComponent(array[o + 2]),
    decodeFinishComponent(array[o + 3]),
  ];
}

/** Attach a finish to a geometry and stamp when it arrived. */
export function attachFinish(
  geometry: THREE.BufferGeometry,
  attribute: THREE.BufferAttribute,
  at: number = typeof performance === "undefined" ? 0 : performance.now(),
): void {
  geometry.setAttribute(FINISH_ATTRIBUTE, attribute);
  geometry.userData[FINISH_AT_KEY] = at;
}

/** When the geometry's finish arrived, or undefined without one. */
export function finishAttachedAt(
  geometry: THREE.BufferGeometry,
): number | undefined {
  if (!geometry.hasAttribute(FINISH_ATTRIBUTE)) return undefined;
  const at = geometry.userData[FINISH_AT_KEY];
  return typeof at === "number" && Number.isFinite(at) ? at : undefined;
}
