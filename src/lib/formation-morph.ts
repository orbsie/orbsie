import * as THREE from "three";
import {
  addFormationSource,
  captureFormationSnapshot,
  formationEase,
} from "./geometry";

/** A plain, owned float attribute of three components per vertex. */
function ownedTriplets(
  attribute:
    THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined,
  count: number,
): THREE.BufferAttribute | undefined {
  return attribute instanceof THREE.BufferAttribute &&
    attribute.itemSize === 3 &&
    !attribute.normalized &&
    attribute.count === count &&
    attribute.array instanceof Float32Array &&
    attribute.array.length === count * 3
    ? attribute
    : undefined;
}

/** The values and version at which an attribute was last seen finite. */
const finiteVersions = new WeakMap<
  THREE.BufferAttribute,
  { readonly array: unknown; readonly version: number }
>();

function markFinite(attribute: THREE.BufferAttribute) {
  finiteVersions.set(attribute, {
    array: attribute.array,
    version: attribute.version,
  });
}

function finite(attribute: THREE.BufferAttribute): boolean {
  const seen = finiteVersions.get(attribute);
  if (seen?.array === attribute.array && seen.version === attribute.version)
    return true;
  const values = attribute.array as Float32Array;
  // Any infinite or NaN value turns the sum NaN; finite ones add zero.
  let sum = 0;
  for (let index = 0; index < values.length; index++) sum += values[index] * 0;
  if (sum !== 0) return false;
  markFinite(attribute);
  return true;
}

/**
 * Whether every value of an attribute is finite. The answer is kept until
 * the attribute's values change (a new array or version), so an unchanged
 * attribute, such as a shared template, is scanned once.
 */
export function formationAttributeFinite(
  attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
): boolean {
  return attribute instanceof THREE.BufferAttribute && finite(attribute);
}

/**
 * Notes that an attribute was just written with finite values only (copies
 * of finite ones), so the next in-place restart need not scan it.
 */
export function noteFormationAttributeFinite(
  attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
): void {
  if (attribute instanceof THREE.BufferAttribute) markFinite(attribute);
}

/**
 * A morph source last seen equal to its target: both arrays and versions
 * then. While neither changes, the source still equals it; a recolor
 * leaves positions alone, so restarting a settled shape again need not
 * compare them.
 */
const equalTargets = new WeakMap<
  THREE.BufferAttribute,
  {
    readonly target: THREE.BufferAttribute;
    readonly from: unknown;
    readonly to: unknown;
    readonly fromVersion: number;
    readonly toVersion: number;
  }
>();

function markEqual(
  source: THREE.BufferAttribute,
  target: THREE.BufferAttribute,
) {
  equalTargets.set(source, {
    target,
    from: source.array,
    to: target.array,
    fromVersion: source.version,
    toVersion: target.version,
  });
}

function knownEqual(
  source: THREE.BufferAttribute,
  target: THREE.BufferAttribute,
): boolean {
  const seen = equalTargets.get(source);
  return (
    seen?.target === target &&
    seen.from === source.array &&
    seen.to === target.array &&
    seen.fromVersion === source.version &&
    seen.toVersion === target.version
  );
}

/**
 * Moves a morph source toward its target by `ease`, which is what the morph
 * draws, and uploads it only if a value changed. `target` is finite, and so
 * is `source` unless `ease` is 1, which does not read it.
 */
function collapse(
  source: THREE.BufferAttribute,
  target: THREE.BufferAttribute,
  ease: number,
) {
  if (ease === 0) return;
  const from = source.array as Float32Array;
  const to = target.array as Float32Array;
  let changed = false;
  if (ease === 1) {
    if (knownEqual(source, target)) return;
    for (let index = 0; index < from.length; index++)
      if (from[index] !== to[index]) {
        changed = true;
        break;
      }
    if (changed) {
      from.set(to);
      source.needsUpdate = true;
      // An exact copy of finite values.
      markFinite(source);
    }
    markEqual(source, target);
    return;
  }
  for (let index = 0; index < from.length; index++) {
    const start = from[index];
    const value = start + (to[index] - start) * ease;
    if (Math.fround(value) !== start) {
      from[index] = value;
      changed = true;
    }
  }
  if (!changed) return;
  source.needsUpdate = true;
  // Values between two finite ones.
  markFinite(source);
}

/**
 * Restarts a formation's morph from what it draws at `progress`, in place:
 * its source positions and colours (`aFrom`, `aFromColor`) become the shape
 * and colours shown now, exactly as
 * `addFormationSource(geometry, captureFormationSnapshot(geometry, progress))`
 * sets them, without allocating attributes or uploading values that did not
 * change. The caller then sets the morph's progress. A geometry whose
 * attributes are not owned, finite float triplets takes that path instead.
 */
export function restartFormationInPlace(
  geometry: THREE.BufferGeometry,
  progress: number,
): void {
  const count = geometry.getAttribute("position")?.count ?? 0;
  const positions = ownedTriplets(geometry.getAttribute("position"), count);
  const colors = ownedTriplets(geometry.getAttribute("color"), count);
  const from = ownedTriplets(geometry.getAttribute("aFrom"), count);
  const fromColors = ownedTriplets(geometry.getAttribute("aFromColor"), count);
  const ease = formationEase(progress);
  if (
    count === 0 ||
    !positions ||
    !colors ||
    !from ||
    !fromColors ||
    // A snapshot replaces non-finite values: leave those to it.
    (ease > 0 && (!finite(positions) || !finite(colors))) ||
    (ease < 1 && (!finite(from) || !finite(fromColors)))
  ) {
    addFormationSource(geometry, captureFormationSnapshot(geometry, progress));
    return;
  }
  collapse(from, positions, ease);
  collapse(fromColors, colors, ease);
}
