import type { ManifoldToplevel } from "manifold-3d";

export interface AssemblySolidInput {
  readonly positions: Float32Array;
  readonly indices?: Uint32Array;
  /** Three.js column-major affine 4x4 matrix. */
  readonly matrix: readonly number[];
}

export type AssemblySolidResult =
  | {
      readonly status: "penetrating";
      readonly overlapVolumeCubicMeters: number;
    }
  | { readonly status: "touching"; readonly gapMeters: number }
  | { readonly status: "separated"; readonly gapMeters: number }
  | { readonly status: "beyond-range"; readonly minimumGapMeters: number }
  | {
      readonly status: "inconclusive";
      readonly reason: "unsupported-solid" | "numeric-range" | "kernel-error";
    };

export const ASSEMBLY_CONTACT_TOLERANCE_METERS = 0.0001;
export const ASSEMBLY_SOLID_MAX_TRIANGLES = 16_000;

const GAP_SEARCH_METERS = 1;
const MAX_CENTERED_COORDINATE_METERS =
  (ASSEMBLY_CONTACT_TOLERANCE_METERS / 16) * 2 ** 23;

interface WeldedSolid {
  readonly positions: Float64Array;
  readonly triangles: Uint32Array;
}

interface PreparedSolid {
  readonly positions: Float32Array;
  readonly triangles: Uint32Array;
}

interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

function inconclusive(
  reason: "unsupported-solid" | "numeric-range" | "kernel-error",
): AssemblySolidResult {
  return { status: "inconclusive", reason };
}

function pointKey(x: number, y: number, z: number): string {
  return `${x === 0 ? 0 : x},${y === 0 ? 0 : y},${z === 0 ? 0 : z}`;
}

function readAndValidateSolid(input: AssemblySolidInput): WeldedSolid | null {
  if (!(input.positions instanceof Float32Array)) return null;
  const positions = input.positions;
  if (positions.length < 12 || positions.length % 3 !== 0) return null;

  let indices: Uint32Array;
  if (input.indices === undefined) {
    if (positions.length % 9 !== 0) return null;
    indices = new Uint32Array(positions.length / 3);
    for (let index = 0; index < indices.length; index++) indices[index] = index;
  } else {
    if (!(input.indices instanceof Uint32Array)) return null;
    indices = input.indices;
  }
  if (
    indices.length < 12 ||
    indices.length % 3 !== 0 ||
    indices.length / 3 > ASSEMBLY_SOLID_MAX_TRIANGLES ||
    positions.length / 3 > ASSEMBLY_SOLID_MAX_TRIANGLES * 3
  )
    return null;
  for (const value of positions) if (!Number.isFinite(value)) return null;

  const inputVertexCount = positions.length / 3;
  for (const index of indices) if (index >= inputVertexCount) return null;
  const weldedPositions: number[] = [];
  const inputToWelded = new Uint32Array(inputVertexCount);
  inputToWelded.fill(0xffff_ffff);
  const weldByPosition = new Map<string, number>();
  for (const vertex of indices) {
    if (inputToWelded[vertex] !== 0xffff_ffff) continue;
    const offset = vertex * 3;
    const x = positions[offset];
    const y = positions[offset + 1];
    const z = positions[offset + 2];
    const key = pointKey(x, y, z);
    let welded = weldByPosition.get(key);
    if (welded === undefined) {
      welded = weldedPositions.length / 3;
      weldByPosition.set(key, welded);
      weldedPositions.push(x, y, z);
    }
    inputToWelded[vertex] = welded;
  }

  const triangles = new Uint32Array(indices.length);
  const edgeUses = new Map<string, { count: number; direction: number }>();
  for (let index = 0; index < indices.length; index += 3) {
    const a = indices[index];
    const b = indices[index + 1];
    const c = indices[index + 2];
    const wa = inputToWelded[a];
    const wb = inputToWelded[b];
    const wc = inputToWelded[c];
    if (wa === wb || wb === wc || wc === wa) return null;
    const ax = weldedPositions[wa * 3];
    const ay = weldedPositions[wa * 3 + 1];
    const az = weldedPositions[wa * 3 + 2];
    const abx = weldedPositions[wb * 3] - ax;
    const aby = weldedPositions[wb * 3 + 1] - ay;
    const abz = weldedPositions[wb * 3 + 2] - az;
    const acx = weldedPositions[wc * 3] - ax;
    const acy = weldedPositions[wc * 3 + 1] - ay;
    const acz = weldedPositions[wc * 3 + 2] - az;
    const crossX = aby * acz - abz * acy;
    const crossY = abz * acx - abx * acz;
    const crossZ = abx * acy - aby * acx;
    if (crossX === 0 && crossY === 0 && crossZ === 0) return null;

    triangles[index] = wa;
    triangles[index + 1] = wb;
    triangles[index + 2] = wc;
    for (const [from, to] of [
      [wa, wb],
      [wb, wc],
      [wc, wa],
    ] as const) {
      const key = from < to ? `${from}:${to}` : `${to}:${from}`;
      const direction = from < to ? 1 : -1;
      const use = edgeUses.get(key);
      if (use) {
        use.count++;
        use.direction += direction;
      } else {
        edgeUses.set(key, { count: 1, direction });
      }
    }
  }

  if (
    [...edgeUses.values()].some(
      (edge) => edge.count !== 2 || edge.direction !== 0,
    )
  )
    return null;

  // A closed, consistently oriented triangle set must enclose positive volume.
  // Centering the signed-volume sum avoids cancellation for baked meshes whose
  // local origin is far from the actual solid.
  let signedVolume = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let vertex = 0; vertex < weldedPositions.length / 3; vertex++) {
    for (let axis = 0; axis < 3; axis++) {
      const value = weldedPositions[vertex * 3 + axis];
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
  }
  const reference = [0, 1, 2].map(
    (axis) => min[axis] + (max[axis] - min[axis]) / 2,
  );
  for (let offset = 0; offset < triangles.length; offset += 3) {
    const a = triangles[offset];
    const b = triangles[offset + 1];
    const c = triangles[offset + 2];
    const ax = weldedPositions[a * 3] - reference[0];
    const ay = weldedPositions[a * 3 + 1] - reference[1];
    const az = weldedPositions[a * 3 + 2] - reference[2];
    const bx = weldedPositions[b * 3] - reference[0];
    const by = weldedPositions[b * 3 + 1] - reference[1];
    const bz = weldedPositions[b * 3 + 2] - reference[2];
    const cx = weldedPositions[c * 3] - reference[0];
    const cy = weldedPositions[c * 3 + 1] - reference[1];
    const cz = weldedPositions[c * 3 + 2] - reference[2];
    signedVolume +=
      (ax * (by * cz - bz * cy) +
        ay * (bz * cx - bx * cz) +
        az * (bx * cy - by * cx)) /
      6;
  }
  if (!Number.isFinite(signedVolume) || signedVolume <= 0) return null;

  return {
    positions: Float64Array.from(weldedPositions),
    triangles,
  };
}

function matrixIsValid(matrix: readonly number[]): boolean {
  return (
    matrix.length === 16 &&
    matrix.every(Number.isFinite) &&
    matrix[3] === 0 &&
    matrix[7] === 0 &&
    matrix[11] === 0 &&
    matrix[15] === 1
  );
}

function determinant3(matrix: readonly number[]): number {
  const a = matrix[0],
    b = matrix[4],
    c = matrix[8],
    d = matrix[1],
    e = matrix[5],
    f = matrix[9],
    g = matrix[2],
    h = matrix[6],
    i = matrix[10];
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

function transformedPoints(
  solid: WeldedSolid,
  matrix: readonly number[],
  translationAnchor: readonly number[],
): Float64Array | null {
  const output = new Float64Array(solid.positions.length);
  const translation = [
    matrix[12] - translationAnchor[0],
    matrix[13] - translationAnchor[1],
    matrix[14] - translationAnchor[2],
  ];
  for (let vertex = 0; vertex < solid.positions.length / 3; vertex++) {
    const x = solid.positions[vertex * 3];
    const y = solid.positions[vertex * 3 + 1];
    const z = solid.positions[vertex * 3 + 2];
    const transformed = [
      matrix[0] * x + matrix[4] * y + matrix[8] * z + translation[0],
      matrix[1] * x + matrix[5] * y + matrix[9] * z + translation[1],
      matrix[2] * x + matrix[6] * y + matrix[10] * z + translation[2],
    ];
    if (!transformed.every(Number.isFinite)) return null;
    output.set(transformed, vertex * 3);
  }
  return output;
}

function boundsFor(positions: Float64Array): Bounds {
  const bounds: Bounds = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
  };
  for (let vertex = 0; vertex < positions.length / 3; vertex++) {
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[vertex * 3 + axis];
      bounds.min[axis] = Math.min(bounds.min[axis], value);
      bounds.max[axis] = Math.max(bounds.max[axis], value);
    }
  }
  return bounds;
}

function boundsGap(left: Bounds, right: Bounds): number {
  let squared = 0;
  for (let axis = 0; axis < 3; axis++) {
    const distance = Math.max(
      0,
      left.min[axis] - right.max[axis],
      right.min[axis] - left.max[axis],
    );
    squared += distance * distance;
  }
  return Math.sqrt(squared);
}

function prepareTransformedSolid(
  solid: WeldedSolid,
  transformed: Float64Array,
  pairCenter: readonly number[],
  reverseWinding: boolean,
): PreparedSolid | null {
  const positions = new Float32Array(transformed.length);
  let maximumMagnitude = 0;
  for (let index = 0; index < transformed.length; index++) {
    const centered = transformed[index] - pairCenter[index % 3];
    const rounded = Math.fround(centered);
    if (!Number.isFinite(rounded)) return null;
    maximumMagnitude = Math.max(maximumMagnitude, Math.abs(rounded));
    positions[index] = rounded;
  }
  if (maximumMagnitude > MAX_CENTERED_COORDINATE_METERS) return null;

  const triangles = new Uint32Array(solid.triangles);
  if (reverseWinding) {
    for (let index = 0; index < triangles.length; index += 3) {
      const temporary = triangles[index + 1];
      triangles[index + 1] = triangles[index + 2];
      triangles[index + 2] = temporary;
    }
  }
  for (let index = 0; index < triangles.length; index += 3) {
    const a = triangles[index] * 3;
    const b = triangles[index + 1] * 3;
    const c = triangles[index + 2] * 3;
    const abx = positions[b] - positions[a];
    const aby = positions[b + 1] - positions[a + 1];
    const abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a];
    const acy = positions[c + 1] - positions[a + 1];
    const acz = positions[c + 2] - positions[a + 2];
    if (
      aby * acz - abz * acy === 0 &&
      abz * acx - abx * acz === 0 &&
      abx * acy - aby * acx === 0
    )
      return null;
  }
  return { positions, triangles };
}

function dispose(manifold: { delete(): void } | null): void {
  if (!manifold) return;
  try {
    manifold.delete();
  } catch {
    // Continue releasing the other native objects if one destructor fails.
  }
}

/**
 * Measures the physical relationship between two baked, closed triangle solids.
 * The input positions are local float geometry; matrices place them in meters.
 */
export function measureAssemblySolidPair(
  module: ManifoldToplevel,
  left: AssemblySolidInput,
  right: AssemblySolidInput,
): AssemblySolidResult {
  if (!matrixIsValid(left.matrix) || !matrixIsValid(right.matrix))
    return inconclusive("unsupported-solid");
  const leftDeterminant = determinant3(left.matrix);
  const rightDeterminant = determinant3(right.matrix);
  if (
    !Number.isFinite(leftDeterminant) ||
    !Number.isFinite(rightDeterminant) ||
    leftDeterminant === 0 ||
    rightDeterminant === 0
  )
    return inconclusive("unsupported-solid");

  const leftSolid = readAndValidateSolid(left);
  const rightSolid = readAndValidateSolid(right);
  if (!leftSolid || !rightSolid) return inconclusive("unsupported-solid");

  const translationAnchor = [left.matrix[12], left.matrix[13], left.matrix[14]];
  const leftTransformed = transformedPoints(
    leftSolid,
    left.matrix,
    translationAnchor,
  );
  const rightTransformed = transformedPoints(
    rightSolid,
    right.matrix,
    translationAnchor,
  );
  if (!leftTransformed || !rightTransformed)
    return inconclusive("numeric-range");

  const leftWorldBounds = boundsFor(leftTransformed);
  const rightWorldBounds = boundsFor(rightTransformed);
  const lowerBoundGap = boundsGap(leftWorldBounds, rightWorldBounds);
  if (!Number.isFinite(lowerBoundGap)) return inconclusive("numeric-range");
  if (lowerBoundGap > GAP_SEARCH_METERS) {
    return { status: "beyond-range", minimumGapMeters: GAP_SEARCH_METERS };
  }

  const combinedMin = [0, 1, 2].map((axis) =>
    Math.min(leftWorldBounds.min[axis], rightWorldBounds.min[axis]),
  );
  const combinedMax = [0, 1, 2].map((axis) =>
    Math.max(leftWorldBounds.max[axis], rightWorldBounds.max[axis]),
  );
  const pairCenter = combinedMin.map(
    (minimum, axis) => minimum + (combinedMax[axis] - minimum) / 2,
  );
  if (!pairCenter.every(Number.isFinite)) return inconclusive("numeric-range");

  const preparedLeft = prepareTransformedSolid(
    leftSolid,
    leftTransformed,
    pairCenter,
    leftDeterminant < 0,
  );
  const preparedRight = prepareTransformedSolid(
    rightSolid,
    rightTransformed,
    pairCenter,
    rightDeterminant < 0,
  );
  if (!preparedLeft || !preparedRight) return inconclusive("numeric-range");

  let leftManifold: InstanceType<ManifoldToplevel["Manifold"]> | null = null;
  let rightManifold: InstanceType<ManifoldToplevel["Manifold"]> | null = null;
  let intersection: InstanceType<ManifoldToplevel["Manifold"]> | null = null;
  try {
    leftManifold = module.Manifold.ofMesh(
      new module.Mesh({
        numProp: 3,
        vertProperties: preparedLeft.positions,
        triVerts: preparedLeft.triangles,
      }),
    );
    rightManifold = module.Manifold.ofMesh(
      new module.Mesh({
        numProp: 3,
        vertProperties: preparedRight.positions,
        triVerts: preparedRight.triangles,
      }),
    );
    if (
      leftManifold.status() !== "NoError" ||
      rightManifold.status() !== "NoError" ||
      !Number.isFinite(leftManifold.volume()) ||
      !Number.isFinite(rightManifold.volume()) ||
      leftManifold.volume() <= 0 ||
      rightManifold.volume() <= 0
    )
      return inconclusive("unsupported-solid");

    intersection = leftManifold.intersect(rightManifold);
    if (intersection.status() !== "NoError")
      return inconclusive("kernel-error");
    const overlapVolume = intersection.volume();
    if (!Number.isFinite(overlapVolume) || overlapVolume < 0)
      return inconclusive("kernel-error");

    if (overlapVolume > 0)
      return { status: "penetrating", overlapVolumeCubicMeters: overlapVolume };
    const gap = leftManifold.minGap(rightManifold, GAP_SEARCH_METERS);
    if (!Number.isFinite(gap) || gap < 0) return inconclusive("kernel-error");
    if (gap >= GAP_SEARCH_METERS)
      return { status: "beyond-range", minimumGapMeters: GAP_SEARCH_METERS };
    if (gap <= ASSEMBLY_CONTACT_TOLERANCE_METERS)
      return { status: "touching", gapMeters: gap };
    return { status: "separated", gapMeters: gap };
  } catch {
    return inconclusive("kernel-error");
  } finally {
    dispose(intersection);
    dispose(rightManifold);
    dispose(leftManifold);
  }
}
