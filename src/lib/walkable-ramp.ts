import { Vector3, type Matrix4 } from "three";
import type { Vec3 } from "./scene-transform";

// Unit wedge rising toward local +Z. The first and second points span the
// low edge, and the fifth point completes the walkable plane.
export const RAMP_VERTICES = [
  [-0.5, 0, -0.5],
  [0.5, 0, -0.5],
  [-0.5, 0, 0.5],
  [0.5, 0, 0.5],
  [-0.5, 1, 0.5],
  [0.5, 1, 0.5],
] as const;

export const RAMP_TRIANGLES = [
  0,
  4,
  5,
  0,
  5,
  1, // slope
  0,
  1,
  3,
  0,
  3,
  2, // bottom
  2,
  3,
  5,
  2,
  5,
  4, // high end
  0,
  2,
  4,
  1,
  5,
  3, // sides
] as const;

const EDGE_EPSILON = 1e-8;

export function rampSupportSurface(matrix: Matrix4) {
  const origin = new Vector3(...RAMP_VERTICES[0]).applyMatrix4(matrix);
  const width = new Vector3(...RAMP_VERTICES[1])
    .applyMatrix4(matrix)
    .sub(origin);
  const slope = new Vector3(...RAMP_VERTICES[4])
    .applyMatrix4(matrix)
    .sub(origin);
  const projectedArea = width.x * slope.z - slope.x * width.z;
  // The rendered top faces up only if this projected orientation matches
  // the affine transform's handedness, including horizontal reflections.
  const volumeScale = matrix.determinant();
  if (
    !Number.isFinite(projectedArea) ||
    !Number.isFinite(volumeScale) ||
    projectedArea * Math.sign(volumeScale) <= 0
  )
    return undefined;

  function project([x, , z]: Vec3) {
    const dx = x - origin.x;
    const dz = z - origin.z;
    return [
      (dx * slope.z - dz * slope.x) / projectedArea,
      (width.x * dz - width.z * dx) / projectedArea,
    ] as const;
  }

  const height = ([u, v]: readonly [number, number]) =>
    origin.y + u * width.y + v * slope.y;
  const contains = (coordinates: readonly [number, number]) =>
    coordinates.every(
      (value) => value >= -EDGE_EPSILON && value <= 1 + EDGE_EPSILON,
    );

  return {
    heightAt(position: Vec3) {
      const coordinates = project(position);
      return contains(coordinates) ? height(coordinates) : undefined;
    },
    // Clip a horizontal player step to the top face. Heights at the two
    // intersections let a grounded player follow a slope through a seam,
    // and an airborne player land only when entering it from above.
    trace(from: Vec3, to: Vec3) {
      const start = project(from);
      const end = project(to);
      let entry = 0;
      let exit = 1;
      for (const axis of [0, 1] as const) {
        const change = end[axis] - start[axis];
        if (Math.abs(change) < EDGE_EPSILON) {
          if (start[axis] < -EDGE_EPSILON || start[axis] > 1 + EDGE_EPSILON)
            return undefined;
          continue;
        }
        const a = -start[axis] / change;
        const b = (1 - start[axis]) / change;
        entry = Math.max(entry, Math.min(a, b));
        exit = Math.min(exit, Math.max(a, b));
        if (entry > exit + EDGE_EPSILON) return undefined;
      }
      const startHeight = height(start);
      const heightChange = height(end) - startHeight;
      return {
        entry,
        entryHeight: startHeight + entry * heightChange,
        exitHeight: startHeight + exit * heightChange,
        endHeight: contains(end) ? height(end) : undefined,
      };
    },
  };
}
