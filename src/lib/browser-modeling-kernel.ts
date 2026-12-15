import {
  browserModelRecipeSchema,
  browserRadialArrayFrame,
  type BrowserModelRecipe,
} from "./browser-modeling";
import {
  BROWSER_MESH_INVALID_ERROR,
  BrowserMeshInvalidError,
  BrowserMeshValidationBudgetError,
  formatMeshCount,
  validateBrowserMesh,
  type ValidatedBrowserMesh,
} from "./browser-mesh-validation";
import { BrowserModelGeometryError } from "./browser-modeling-errors";
import { validateBrowserLoft } from "./browser-loft-validation";
import { validateBrowserTube } from "./browser-tube-validation";
import { validateBrowserSweep } from "./browser-sweep-validation";
import {
  buildBeveledProfile,
  insetConvexProfile,
} from "./browser-profile-modifiers";
import {
  MAX_BROWSER_MODEL_MATERIAL_RUNS,
  type BrowserModelMaterial,
  type BrowserModelMaterialSpan,
  validateBrowserModelMaterialSpans,
} from "./browser-modeling-materials";

export type BrowserModelVec3 = readonly [number, number, number];

export interface BrowserModelKernelMesh {
  readonly numProp: number;
  readonly vertProperties: Float32Array;
  readonly triVerts: Uint32Array;
  readonly runIndex?: Uint32Array;
  readonly runOriginalID?: Uint32Array;
}

export interface BrowserModelKernelBounds {
  readonly min: BrowserModelVec3;
  readonly max: BrowserModelVec3;
}

/** The small structural surface required from a Manifold-compatible backend. */
export interface BrowserModelKernelManifold {
  add(other: BrowserModelKernelManifold): BrowserModelKernelManifold;
  subtract(other: BrowserModelKernelManifold): BrowserModelKernelManifold;
  intersect(other: BrowserModelKernelManifold): BrowserModelKernelManifold;
  scale(value: BrowserModelVec3): BrowserModelKernelManifold;
  rotate(degrees: BrowserModelVec3): BrowserModelKernelManifold;
  translate(value: BrowserModelVec3): BrowserModelKernelManifold;
  mirror(normal: BrowserModelVec3): BrowserModelKernelManifold;
  minGap(other: BrowserModelKernelManifold, searchLength: number): number;
  numVert(): number;
  numTri(): number;
  volume(): number;
  status(): string;
  boundingBox(): BrowserModelKernelBounds;
  getMesh(): BrowserModelKernelMesh;
  asOriginal?(): BrowserModelKernelManifold;
  originalID?(): number;
  /** Split edges longer than `length`; used only by the deformation fallback. */
  refineToLength?(length: number): BrowserModelKernelManifold;
  /** Move every vertex in place; topology and provenance runs are unchanged. */
  warp?(
    warpVertex: (vertex: [number, number, number]) => void,
  ): BrowserModelKernelManifold;
  delete(): void;
}

/** Static constructors matching Manifold's cube, sphere, and cylinder API. */
export interface BrowserModelKernel {
  cube(size: BrowserModelVec3, center: boolean): BrowserModelKernelManifold;
  sphere(radius: number, segments: number): BrowserModelKernelManifold;
  cylinder(
    depth: number,
    radiusLow: number,
    radiusHigh: number,
    segments: number,
    center: boolean,
  ): BrowserModelKernelManifold;
  /** Construct an uncentered Z extrusion; the evaluator centers it explicitly. */
  extrude(
    profile: [number, number][],
    depth: number,
  ): BrowserModelKernelManifold;
  /** Construct a capped Z-axis revolve from a radius/height profile. */
  revolve(
    profile: [number, number][],
    segments: number,
    degrees: number,
  ): BrowserModelKernelManifold;
  /** Compose separated solids without boolean-merging their surfaces. */
  compose(
    manifolds: readonly BrowserModelKernelManifold[],
  ): BrowserModelKernelManifold;
  /** Batch boolean union; pairwise `add` is used when a backend omits it. */
  union?(
    manifolds: readonly BrowserModelKernelManifold[],
  ): BrowserModelKernelManifold;
  /** Construct a fixed-property triangle mesh after browser-side validation. */
  mesh(
    vertices: Float32Array,
    triangles: Uint32Array,
  ): BrowserModelKernelManifold;
}

export interface BrowserModelMeshBounds {
  readonly min: [number, number, number];
  readonly max: [number, number, number];
}

export interface BrowserModelEvaluationStatistics {
  readonly triangles: number;
  readonly vertices: number;
  readonly bytes: number;
}

export interface BrowserModelEvaluation {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly bounds: BrowserModelMeshBounds;
  readonly statistics: BrowserModelEvaluationStatistics;
  readonly materialSpans?: readonly BrowserModelMaterialSpan[];
  /** Non-fatal repairs the kernel applied, such as merging touching parts. */
  readonly warnings?: readonly string[];
}

export interface BrowserModelEvaluationOptions {
  /**
   * Apply checks that only newly authored geometry must pass. Rebuilds of
   * saved recipes omit this so their verified geometry stays reproducible.
   */
  readonly newBuild?: boolean;
}

/** Intermediate budgets for every node before the final output is read. */
export const browserModelKernelLimits = Object.freeze({
  maxTriangles: 100_000,
  maxVertices: 100_000,
  maxMeshBytes: 8 * 1024 * 1024,
});

const MODEL_SPACE_LIMIT = 100;

/**
 * Limits for the evaluated output. The generated GLB validator counts each
 * triangle corner as a vertex against its 100,000-vertex workload, so a baked
 * model holds at most 33,333 triangles. New builds must also stay within the
 * ±100 m model space.
 */
export const browserModelOutputLimits = Object.freeze({
  maxTriangles: 33_333,
  maxExtentMeters: MODEL_SPACE_LIMIT,
});

export const MAX_BROWSER_MODEL_WARNINGS = 8;
export const MAX_BROWSER_MODEL_WARNING_LENGTH = 200;

const KERNEL_PREFIX = "[browser-modeling-kernel] ";
const GEOMETRY_EPSILON = 1e-6;
const GAP_SEARCH_LENGTH = MODEL_SPACE_LIMIT * 4;
const MAX_SEPARATION_PAIRS = 4_096;
const DEFORMATION_REFINEMENT_DIVISIONS = 32;
/** Twist fallback: Y-spanning edges are split into at least this many pieces. */
const MIN_TWIST_VERTICAL_STEPS = 8;
/** Twist preserves volume exactly; a refined result may differ by this much. */
const MAX_TWIST_VOLUME_ERROR = 0.02;
/** Finer subdivisions tried after a twist exceeds its volume tolerance. */
const MAX_TWIST_REFINEMENTS = 2;

/** A kernel rejection with a short machine-readable reason. */
class BrowserModelKernelError extends BrowserModelGeometryError {
  constructor(
    message: string,
    readonly reason: string,
    options?: { readonly cause?: unknown },
  ) {
    super(message, options);
  }
}

/** A clean geometry rejection attributed to the recipe node that caused it. */
export class BrowserModelNodeError extends BrowserModelGeometryError {
  constructor(
    readonly nodeId: string,
    readonly nodeKind: string,
    readonly reason: string,
    message: string,
    options: { readonly cause: unknown },
  ) {
    super(message, options);
    this.name = "BrowserModelNodeError";
  }
}

function fail(message: string, cause?: unknown, reason = "geometry"): never {
  throw new BrowserModelKernelError(`${KERNEL_PREFIX}${message}`, reason, {
    cause,
  });
}

function requireValid(
  condition: unknown,
  message: string,
  reason = "geometry",
): asserts condition {
  if (!condition) fail(message, undefined, reason);
}

/**
 * True for a deterministic recipe rejection whose whole cause chain is made of
 * geometry errors. Backend, WASM, and infrastructure failures are not clean.
 */
export function isCleanBrowserModelGeometryError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 8; depth += 1) {
    if (!(current instanceof BrowserModelGeometryError)) return false;
    if (current.cause === undefined) return true;
    current = current.cause;
  }
  return false;
}

function causeChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error;
  while (current instanceof Error && chain.length < 8) {
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

/** The first reason code in a geometry error's cause chain. */
export function browserModelGeometryReason(error: unknown): string {
  for (const entry of causeChain(error)) {
    const reason = (entry as { reason?: unknown }).reason;
    if (typeof reason === "string" && /^[a-z][a-z0-9-]{0,47}$/.test(reason))
      return reason;
  }
  return "geometry";
}

function describeGeometryError(error: Error): string {
  const detailed = causeChain(error).find(
    (entry) =>
      entry instanceof BrowserMeshInvalidError ||
      entry instanceof BrowserMeshValidationBudgetError,
  );
  const generic =
    error.message === BROWSER_MESH_INVALID_ERROR || error === detailed;
  if (generic && detailed instanceof BrowserMeshInvalidError)
    return `${BROWSER_MESH_INVALID_ERROR} ${detailed.reason}: ${detailed.detail}.`;
  if (generic && detailed instanceof BrowserMeshValidationBudgetError)
    return `Browser mesh validation budget exhausted (${detailed.detail}); use fewer vertices, path samples, or section segments.`;
  let message = error.message;
  if (message.startsWith(KERNEL_PREFIX))
    message = message.slice(KERNEL_PREFIX.length);
  if (
    detailed instanceof BrowserMeshInvalidError &&
    !message.includes(detailed.detail)
  )
    message = `${message} (${detailed.reason}: ${detailed.detail})`;
  return message;
}

/**
 * Prefix a clean geometry rejection with its node. Infrastructure and WASM
 * failures pass through unchanged so callers still classify them as
 * unavailable rather than as a recipe rejection.
 */
function attributeToNode(
  error: unknown,
  node: { readonly id: string; readonly kind: string } | undefined,
): unknown {
  if (
    !node ||
    error instanceof BrowserModelNodeError ||
    !(error instanceof BrowserModelGeometryError) ||
    !isCleanBrowserModelGeometryError(error)
  )
    return error;
  // Kernel messages that already lead with this node keep their exact text.
  const attributed = `${KERNEL_PREFIX}node ${node.id}`;
  const message = [" ", ":"].some((separator) =>
    error.message.startsWith(`${attributed}${separator}`),
  )
    ? error.message
    : `${KERNEL_PREFIX}node ${node.id} (${node.kind}): ${describeGeometryError(error)}`;
  return new BrowserModelNodeError(
    node.id,
    node.kind,
    browserModelGeometryReason(error),
    message,
    { cause: error },
  );
}

function degrees(value: BrowserModelVec3): [number, number, number] {
  const factor = 180 / Math.PI;
  return [value[0] * factor, value[1] * factor, value[2] * factor];
}

function axisDegrees(axis: "x" | "y" | "z"): [number, number, number] {
  if (axis === "x") return [0, 90, 0];
  if (axis === "y") return [-90, 0, 0];
  return [0, 0, 0];
}

function signedProfileArea(profile: readonly [number, number][]): number {
  let twiceArea = 0;
  for (let index = 0; index < profile.length; index += 1) {
    const next = profile[(index + 1) % profile.length];
    twiceArea += profile[index][0] * next[1] - next[0] * profile[index][1];
  }
  return twiceArea / 2;
}

function normalizedProfile(
  profile: readonly [number, number][],
): [number, number][] {
  const points = profile.map(([x, y]) => [x, y] as [number, number]);
  return signedProfileArea(points) < 0 ? points.reverse() : points;
}

function assertStatus(object: BrowserModelKernelManifold, nodeId: string) {
  const status = object.status();
  requireValid(
    status === "NoError",
    `backend rejected node ${nodeId} with status ${status}.`,
    "backend-status",
  );
  const triangles = object.numTri();
  requireValid(
    Number.isInteger(triangles) &&
      triangles >= 0 &&
      triangles <= browserModelKernelLimits.maxTriangles,
    `backend node ${nodeId} exceeds the triangle budget.`,
    "triangle-budget",
  );
}

function assertModelBounds(
  object: BrowserModelKernelManifold,
  nodeId: string,
): BrowserModelKernelBounds {
  const bounds = object.boundingBox();
  for (const side of [bounds.min, bounds.max])
    for (const value of side)
      requireValid(
        Number.isFinite(value) && Math.abs(value) <= MODEL_SPACE_LIMIT,
        `node ${nodeId} exceeds the model-space coordinate budget.`,
        "model-extent",
      );
  return bounds;
}

function assertSolid(object: BrowserModelKernelManifold, nodeId: string) {
  requireValid(
    object.numTri() > 0 &&
      object.numVert() > 0 &&
      Number.isFinite(object.volume()) &&
      object.volume() > GEOMETRY_EPSILON ** 3,
    `node ${nodeId} must produce a nonempty positively oriented solid.`,
    "empty-solid",
  );
}

function geometryCost(
  objects: readonly BrowserModelKernelManifold[],
  nodeId: string,
) {
  let vertices = 0;
  let triangles = 0;
  for (const object of objects) {
    const objectVertices = object.numVert();
    const objectTriangles = object.numTri();
    requireValid(
      Number.isSafeInteger(objectVertices) && objectVertices >= 0,
      `node ${nodeId} produced an invalid vertex count.`,
    );
    requireValid(
      Number.isSafeInteger(objectTriangles) && objectTriangles >= 0,
      `node ${nodeId} produced an invalid triangle count.`,
    );
    vertices += objectVertices;
    triangles += objectTriangles;
  }
  requireValid(
    vertices <= browserModelKernelLimits.maxVertices &&
      triangles <= browserModelKernelLimits.maxTriangles &&
      vertices * 3 * Float32Array.BYTES_PER_ELEMENT +
        triangles * 3 * Uint32Array.BYTES_PER_ELEMENT <=
        browserModelKernelLimits.maxMeshBytes,
    `node ${nodeId} exceeds the expanded geometry budget.`,
    "geometry-budget",
  );
}

function aabbGap(
  first: BrowserModelKernelBounds,
  second: BrowserModelKernelBounds,
): number {
  let squared = 0;
  for (let axis = 0; axis < 3; axis += 1) {
    const gap = Math.max(
      0,
      first.min[axis] - second.max[axis],
      second.min[axis] - first.max[axis],
    );
    squared += gap * gap;
  }
  return Math.sqrt(squared);
}

/** Whether two solids touch or overlap; a pair farther apart is separated. */
function touchesOrOverlaps(
  first: BrowserModelKernelManifold,
  second: BrowserModelKernelManifold,
  nodeId: string,
  pairChecks: { value: number },
): boolean {
  pairChecks.value += 1;
  requireValid(
    pairChecks.value <= MAX_SEPARATION_PAIRS,
    `node ${nodeId} exceeds the separation-check budget.`,
    "separation-budget",
  );
  const firstBounds = assertModelBounds(first, nodeId);
  const secondBounds = assertModelBounds(second, nodeId);
  if (aabbGap(firstBounds, secondBounds) > GEOMETRY_EPSILON) return false;
  let gap: number;
  try {
    gap = first.minGap(second, GAP_SEARCH_LENGTH);
  } catch (cause) {
    fail(`node ${nodeId} separation check failed.`, cause);
  }
  return !(Number.isFinite(gap) && gap > GEOMETRY_EPSILON);
}

function unionSolids(
  members: readonly BrowserModelKernelManifold[],
  kernel: BrowserModelKernel,
  nodeId: string,
  own: (
    value: BrowserModelKernelManifold,
    nodeId: string,
  ) => BrowserModelKernelManifold,
): BrowserModelKernelManifold {
  let merged: BrowserModelKernelManifold;
  try {
    if (kernel.union) merged = own(kernel.union(members), nodeId);
    else {
      merged = members[0];
      for (const member of members.slice(1))
        merged = own(merged.add(member), nodeId);
    }
  } catch (cause) {
    if (isCleanBrowserModelGeometryError(cause)) throw cause;
    fail(`node ${nodeId} could not merge touching solids.`, cause);
  }
  assertSolid(merged!, nodeId);
  assertModelBounds(merged!, nodeId);
  return merged!;
}

function describeMembers(labels: readonly string[]): string {
  const shown = labels.slice(0, 4).join(", ");
  return labels.length > 4 ? `${shown} and ${labels.length - 4} more` : shown;
}

function rotateThreeEuler(
  object: BrowserModelKernelManifold,
  radians: BrowserModelVec3,
  nodeId: string,
  own: (
    value: BrowserModelKernelManifold,
    nodeId: string,
  ) => BrowserModelKernelManifold,
): BrowserModelKernelManifold {
  const [x, y, z] = degrees(radians);
  // Manifold's combined rotate([x, y, z]) applies its axes in the opposite
  // matrix order to Three.js Euler XYZ. Axis calls in reverse order produce
  // Three's Rx * Ry * Rz matrix while retaining the recipe's XYZ convention.
  let rotated = object;
  if (z !== 0) rotated = own(rotated.rotate([0, 0, z]), nodeId);
  if (y !== 0) rotated = own(rotated.rotate([0, y, 0]), nodeId);
  if (x !== 0) rotated = own(rotated.rotate([x, 0, 0]), nodeId);
  return rotated;
}

/**
 * Compose solids without merging separated surfaces. Inputs that touch or
 * overlap are grouped into clusters, each cluster is merged with one boolean
 * union, and a warning records the repair. Recipes whose inputs are all
 * separated take the original compose path unchanged.
 */
function composeSeparated(
  objects: readonly BrowserModelKernelManifold[],
  kernel: BrowserModelKernel,
  nodeId: string,
  pairChecks: { value: number },
  own: (
    value: BrowserModelKernelManifold,
    nodeId: string,
  ) => BrowserModelKernelManifold,
  warn: (message: string) => void,
  labels: readonly string[] = objects.map((_, index) => `copy ${index + 1}`),
): BrowserModelKernelManifold {
  requireValid(
    objects.length >= 2,
    `node ${nodeId} needs at least two inputs.`,
  );
  for (const object of objects) {
    assertSolid(object, nodeId);
    assertModelBounds(object, nodeId);
  }
  geometryCost(objects, nodeId);
  const parent = objects.map((_, index) => index);
  const root = (index: number): number => {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  };
  let touchingPairs = 0;
  for (let first = 0; first < objects.length; first += 1)
    for (let second = first + 1; second < objects.length; second += 1) {
      const firstRoot = root(first);
      const secondRoot = root(second);
      // Inputs already in one cluster are merged regardless, so skip their
      // costly gap check. All-separated inputs check every pair as before.
      if (
        firstRoot !== secondRoot &&
        touchesOrOverlaps(objects[first], objects[second], nodeId, pairChecks)
      ) {
        touchingPairs += 1;
        parent[Math.max(firstRoot, secondRoot)] = Math.min(
          firstRoot,
          secondRoot,
        );
      }
    }
  let parts: readonly BrowserModelKernelManifold[] = objects;
  if (touchingPairs > 0) {
    const clusters = new Map<number, number[]>();
    for (let index = 0; index < objects.length; index += 1) {
      const cluster = clusters.get(root(index));
      if (cluster) cluster.push(index);
      else clusters.set(root(index), [index]);
    }
    parts = [...clusters.values()].map((members) => {
      if (members.length === 1) return objects[members[0]];
      warn(
        `node ${nodeId}: merged touching or overlapping ${describeMembers(
          members.map((index) => labels[index] ?? `input ${index + 1}`),
        )} into one solid with union; space parts apart to keep them separate.`,
      );
      return unionSolids(
        members.map((index) => objects[index]),
        kernel,
        nodeId,
        own,
      );
    });
    if (parts.length === 1) return parts[0];
  }
  let result: BrowserModelKernelManifold;
  try {
    result = kernel.compose(parts);
  } catch (cause) {
    fail(`node ${nodeId} composition failed.`, cause);
  }
  const composed = own(result!, nodeId);
  assertSolid(composed, nodeId);
  assertModelBounds(composed, nodeId);
  return composed;
}

function assertCopyBudget(
  input: BrowserModelKernelManifold,
  count: number,
  nodeId: string,
): void {
  assertSolid(input, nodeId);
  assertModelBounds(input, nodeId);
  geometryCost(
    Array.from({ length: count }, () => input),
    nodeId,
  );
}

function transformCopy(
  input: BrowserModelKernelManifold,
  transform: {
    readonly position: BrowserModelVec3;
    readonly rotation: BrowserModelVec3;
    readonly scale: BrowserModelVec3;
  },
  nodeId: string,
  own: (
    value: BrowserModelKernelManifold,
    nodeId: string,
  ) => BrowserModelKernelManifold,
): BrowserModelKernelManifold {
  let copy = own(input.scale(transform.scale), nodeId);
  copy = rotateThreeEuler(copy, transform.rotation, nodeId, own);
  copy = own(copy.translate(transform.position), nodeId);
  assertSolid(copy, nodeId);
  assertModelBounds(copy, nodeId);
  return copy;
}

function varyLatticeValue(seed: number, iy: number): number {
  let hash = Math.imul(seed + 0x9e3779b9, 0x85ebca6b);
  hash ^= Math.imul(iy, 0x27d4eb2f);
  hash >>>= 0;
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2545f491);
  hash ^= hash >>> 13;
  return ((hash >>> 0) / 4294967296) * 2 - 1;
}

function smoothWeight(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function varyNoise(seed: number, y: number, cell: number): number {
  const fy = y / cell;
  const iy = Math.floor(fy);
  const ty = smoothWeight(fy - iy);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return lerp(varyLatticeValue(seed, iy), varyLatticeValue(seed, iy + 1), ty);
}

/**
 * Upper bound on the triangles `refineToLength(length)` produces: an edge of
 * length L gains floor(L / length) split points, so a triangle whose longest
 * edge has n pieces becomes at most n² triangles.
 */
function refinedTriangleEstimate(
  mesh: BrowserModelEvaluation,
  length: number,
): number {
  const { vertices, indices } = mesh;
  let total = 0;
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    let longest = 0;
    for (let edge = 0; edge < 3; edge += 1) {
      const a = indices[triangle + edge] * 3;
      const b = indices[triangle + ((edge + 1) % 3)] * 3;
      longest = Math.max(
        longest,
        Math.hypot(
          vertices[a] - vertices[b],
          vertices[a + 1] - vertices[b + 1],
          vertices[a + 2] - vertices[b + 2],
        ),
      );
    }
    const pieces = Math.floor(longest / length) + 1;
    total += pieces * pieces;
    if (total > Number.MAX_SAFE_INTEGER / 4) break;
  }
  return total;
}

function deformedSolid(
  inputObject: BrowserModelKernelManifold,
  kernel: BrowserModelKernel,
  nodeId: string,
  operation: string,
  own: (
    value: BrowserModelKernelManifold,
    nodeId: string,
  ) => BrowserModelKernelManifold,
  warn: (message: string) => void,
  makeDeformer: (
    bounds: BrowserModelMeshBounds,
  ) => (
    x: number,
    y: number,
    z: number,
    t: number,
    centerX: number,
    centerZ: number,
    index: number,
  ) => [number, number, number],
): BrowserModelKernelManifold {
  const input = readMesh(inputObject, nodeId);
  const height = input.bounds.max[1] - input.bounds.min[1];
  requireValid(
    height > GEOMETRY_EPSILON,
    `node ${nodeId} deformation input has no extent along Y.`,
    "flat",
  );
  const centerX = (input.bounds.min[0] + input.bounds.max[0]) / 2;
  const centerZ = (input.bounds.min[2] + input.bounds.max[2]) / 2;
  const slice = (y: number) =>
    (y - (input.bounds.min[1] + height / 2)) / height;
  const vertexCount = input.vertices.length / 3;
  const vertices: [number, number, number][] = new Array(vertexCount);
  const deformVertex = makeDeformer(input.bounds);
  for (let index = 0; index < vertexCount; index += 1) {
    const y = input.vertices[index * 3 + 1];
    vertices[index] = deformVertex(
      input.vertices[index * 3],
      y,
      input.vertices[index * 3 + 2],
      slice(y),
      centerX,
      centerZ,
      index,
    );
  }
  const triangles: [number, number, number][] = [];
  for (let index = 0; index < input.indices.length; index += 3)
    triangles.push([
      input.indices[index],
      input.indices[index + 1],
      input.indices[index + 2],
    ]);
  // The original path moves only the input's vertices and rebuilds one
  // validated shell. Results that succeed this way keep their exact bytes.
  let legacyFailure: BrowserModelGeometryError | undefined;
  let validated: ValidatedBrowserMesh | undefined;
  try {
    validated = validateBrowserMesh(vertices, triangles);
  } catch (error) {
    if (!(error instanceof BrowserModelGeometryError)) throw error;
    legacyFailure = error;
  }
  if (validated) {
    let built;
    try {
      built = kernel.mesh(validated.vertices, validated.triangles);
    } catch (cause) {
      throw new BrowserModelGeometryError(BROWSER_MESH_INVALID_ERROR, {
        cause,
      });
    }
    try {
      const deformed = own(built, nodeId);
      assertSolid(deformed, nodeId);
      assertModelBounds(deformed, nodeId);
      return deformed;
    } catch (error) {
      if (!isCleanBrowserModelGeometryError(error)) throw error;
      legacyFailure = error as BrowserModelGeometryError;
    }
  }
  if (
    typeof inputObject.refineToLength !== "function" ||
    typeof inputObject.warp !== "function"
  )
    throw legacyFailure;

  // Disconnected, large, or invalid rebuilt inputs: subdivide the solid and
  // warp its vertices in place. Twist, taper (positive scales), and vary
  // (scales within 1 ± amplitude) map each Y slice injectively, so warp keeps
  // a valid solid without the mesh self-intersection check.
  const outputLimit = browserModelOutputLimits.maxTriangles;
  const extent = Math.max(
    input.bounds.max[0] - input.bounds.min[0],
    height,
    input.bounds.max[2] - input.bounds.min[2],
  );
  let length = extent / DEFORMATION_REFINEMENT_DIVISIONS;
  // A twist turns each slice by a different angle, so flat inputs also need
  // vertical subdivision; the volume check below catches a coarse result.
  if (operation === "twist")
    length = Math.min(length, height / MIN_TWIST_VERTICAL_STEPS);
  let estimate = refinedTriangleEstimate(input, length);
  for (let attempt = 0; attempt < 8 && estimate > outputLimit; attempt += 1) {
    length *= 2;
    estimate = refinedTriangleEstimate(input, length);
  }
  requireValid(
    estimate <= outputLimit,
    `node ${nodeId}: ${operation} input would need ${formatMeshCount(estimate)} triangles after subdivision > ${formatMeshCount(outputLimit)}; lower the input's segments or parts.`,
    "triangle-budget",
  );
  // Twist preserves volume exactly. Straight edges between warped vertices
  // fold a coarsely split twist, so split finer while the output allows.
  const volumeBefore = operation === "twist" ? inputObject.volume() : 0;
  let warped: BrowserModelKernelManifold;
  let warpedTriangles: number;
  let volumeChange = 0;
  for (let refinement = 0; ; refinement += 1) {
    let refined: BrowserModelKernelManifold;
    try {
      refined = inputObject.refineToLength(length);
    } catch (cause) {
      fail(`node ${nodeId} deformation subdivision failed.`, cause);
    }
    refined = own(refined!, nodeId);
    requireValid(
      typeof refined.warp === "function",
      `backend does not support deformation required by node ${nodeId}.`,
    );
    let warpedObject: BrowserModelKernelManifold;
    let vertexIndex = 0;
    try {
      warpedObject = refined.warp((vertex) => {
        const [x, y, z] = deformVertex(
          vertex[0],
          vertex[1],
          vertex[2],
          slice(vertex[1]),
          centerX,
          centerZ,
          vertexIndex++,
        );
        vertex[0] = x;
        vertex[1] = y;
        vertex[2] = z;
      });
    } catch (cause) {
      fail(`node ${nodeId} deformation warp failed.`, cause);
    }
    warped = own(warpedObject!, nodeId);
    warpedTriangles = warped.numTri();
    requireValid(
      warpedTriangles <= outputLimit,
      `node ${nodeId}: ${operation} produced ${formatMeshCount(warpedTriangles)} triangles > ${formatMeshCount(outputLimit)}; lower the input's segments or parts.`,
      "triangle-budget",
    );
    assertSolid(warped, nodeId);
    assertModelBounds(warped, nodeId);
    if (operation !== "twist") break;
    volumeChange = Math.abs(warped.volume() - volumeBefore) / volumeBefore;
    // Halving the length roughly quadruples the triangles.
    if (
      !(volumeChange > MAX_TWIST_VOLUME_ERROR) ||
      refinement >= MAX_TWIST_REFINEMENTS ||
      warpedTriangles * 4 > outputLimit
    )
      break;
    length /= 2;
  }
  requireValid(
    volumeChange <= MAX_TWIST_VOLUME_ERROR,
    `node ${nodeId}: twist changed the input volume by ${Math.round(volumeChange * 100)}% after subdivision; make the input taller, simplify it, or lower the angle.`,
    "deformation-accuracy",
  );
  warn(
    `node ${nodeId}: ${operation} subdivided its input to ${formatMeshCount(warpedTriangles)} triangles because it could not move the original vertices (${browserModelGeometryReason(legacyFailure)}).`,
  );
  return warped;
}

/** New builds keep every output coordinate inside the ±100 m model space. */
function assertOutputExtent(
  object: BrowserModelKernelManifold,
  nodeId: string,
): void {
  const limit = browserModelOutputLimits.maxExtentMeters;
  const bounds = object.boundingBox();
  let reach = 0;
  for (const side of [bounds.min, bounds.max])
    for (const value of side)
      reach = Math.max(
        reach,
        Number.isFinite(value) ? Math.abs(value) : Infinity,
      );
  requireValid(
    reach <= limit,
    `node ${nodeId}: output reaches ${Number.isFinite(reach) ? formatMeshCount(Math.ceil(reach)) : "a non-finite"} m > ±${limit} m model space; lower its scale or move it closer to the origin.`,
    "model-extent",
  );
}

/** The final output must fit the generated GLB workload. */
function assertOutputTriangles(
  object: BrowserModelKernelManifold,
  nodeId: string,
): void {
  const limit = browserModelOutputLimits.maxTriangles;
  const triangles = object.numTri();
  requireValid(
    Number.isSafeInteger(triangles) && triangles <= limit,
    `node ${nodeId}: ${formatMeshCount(triangles)} triangles > ${formatMeshCount(limit)} output triangle budget; lower segments, subdivisions, or copy count.`,
    "triangle-budget",
  );
}

function assertBounds(
  bounds: BrowserModelKernelBounds,
): BrowserModelMeshBounds {
  const min = [...bounds.min] as [number, number, number];
  const max = [...bounds.max] as [number, number, number];
  requireValid(
    min.length === 3 && max.length === 3,
    "backend bounds must have three coordinates.",
  );
  for (let index = 0; index < 3; index += 1) {
    requireValid(
      Number.isFinite(min[index]) && Number.isFinite(max[index]),
      "backend bounds must be finite.",
    );
    requireValid(min[index] <= max[index], "backend bounds must be ordered.");
  }
  return { min, max };
}

function readMesh(
  object: BrowserModelKernelManifold,
  nodeId: string,
  materialAssignments?: ReadonlyMap<number, BrowserModelMaterial>,
): BrowserModelEvaluation {
  const mesh = object.getMesh();
  requireValid(
    Number.isInteger(mesh.numProp) && mesh.numProp >= 3,
    "backend mesh properties are invalid.",
  );
  requireValid(
    mesh.vertProperties.byteLength + mesh.triVerts.byteLength <=
      browserModelKernelLimits.maxMeshBytes,
    "backend mesh exceeds the byte budget.",
    "byte-budget",
  );
  requireValid(
    mesh.vertProperties.length % mesh.numProp === 0,
    "backend vertex properties have an invalid stride.",
  );
  requireValid(
    mesh.triVerts.length % 3 === 0,
    "backend triangle indices are incomplete.",
  );

  const vertices = mesh.vertProperties.length / mesh.numProp;
  const triangles = mesh.triVerts.length / 3;
  requireValid(
    vertices <= browserModelKernelLimits.maxVertices,
    "backend mesh exceeds the vertex budget.",
    "vertex-budget",
  );
  requireValid(
    triangles <= browserModelKernelLimits.maxTriangles,
    "backend mesh exceeds the triangle budget.",
    "triangle-budget",
  );
  requireValid(
    object.numTri() === triangles,
    `backend triangle count changed while reading node ${nodeId}.`,
  );

  const positions = new Float32Array(vertices * 3);
  for (let vertex = 0; vertex < vertices; vertex += 1) {
    for (let coordinate = 0; coordinate < 3; coordinate += 1) {
      const value = mesh.vertProperties[vertex * mesh.numProp + coordinate];
      requireValid(
        Number.isFinite(value),
        `backend mesh has a non-finite position at vertex ${vertex}.`,
      );
      positions[vertex * 3 + coordinate] = value;
    }
  }
  for (const index of mesh.triVerts)
    requireValid(
      index < vertices,
      `backend mesh index ${index} is out of range.`,
    );

  const bytes = positions.byteLength + mesh.triVerts.byteLength;
  requireValid(
    bytes <= browserModelKernelLimits.maxMeshBytes,
    "output mesh exceeds the byte budget.",
    "byte-budget",
  );
  let materialSpans: BrowserModelMaterialSpan[] | undefined;
  if (materialAssignments?.size) {
    const runIndex = mesh.runIndex;
    const runOriginalID = mesh.runOriginalID;
    requireValid(
      runIndex instanceof Uint32Array &&
        runOriginalID instanceof Uint32Array &&
        runIndex.length === runOriginalID.length + 1 &&
        runOriginalID.length > 0 &&
        runOriginalID.length <= MAX_BROWSER_MODEL_MATERIAL_RUNS,
      "backend mesh has invalid material provenance runs.",
    );
    requireValid(
      runIndex[0] === 0 &&
        runIndex[runIndex.length - 1] === mesh.triVerts.length,
      "backend material provenance does not cover the complete index buffer.",
    );
    const spans: BrowserModelMaterialSpan[] = [];
    let foundAssignedSurface = false;
    for (let run = 0; run < runOriginalID.length; run += 1) {
      const startIndex = runIndex[run];
      const endIndex = runIndex[run + 1];
      requireValid(
        startIndex % 3 === 0 &&
          endIndex % 3 === 0 &&
          endIndex >= startIndex &&
          endIndex <= mesh.triVerts.length,
        "backend material provenance has an invalid triangle range.",
      );
      if (endIndex === startIndex) continue;
      const material = materialAssignments.get(runOriginalID[run]);
      if (material) foundAssignedSurface = true;
      const previous = spans.at(-1);
      const sameMaterial =
        previous?.material?.id === material?.id &&
        previous?.material?.color === material?.color &&
        previous?.material?.roughness === material?.roughness &&
        previous?.material?.metalness === material?.metalness;
      if (previous && sameMaterial) {
        spans[spans.length - 1] = {
          ...previous,
          indexCount: previous.indexCount + endIndex - startIndex,
        };
      } else {
        spans.push({
          startIndex,
          indexCount: endIndex - startIndex,
          ...(material ? { material } : {}),
        });
      }
    }
    if (foundAssignedSurface) {
      try {
        materialSpans = validateBrowserModelMaterialSpans(
          spans,
          mesh.triVerts.length,
        );
      } catch {
        throw new BrowserModelGeometryError(
          "backend mesh material spans are invalid.",
        );
      }
    }
  }
  return {
    vertices: positions,
    indices: new Uint32Array(mesh.triVerts),
    bounds: assertBounds(object.boundingBox()),
    statistics: { triangles, vertices, bytes },
    ...(materialSpans ? { materialSpans } : {}),
  };
}

/** Evaluate the validated recipe through only the injected kernel surface. */
export function evaluateBrowserModelRecipe(
  input: BrowserModelRecipe,
  kernel: BrowserModelKernel,
  options: BrowserModelEvaluationOptions = {},
): BrowserModelEvaluation {
  const recipe = browserModelRecipeSchema.parse(input);
  const byId = new Map(recipe.nodes.map((node) => [node.id, node]));
  const memo = new Map<string, BrowserModelKernelManifold>();
  const owned: BrowserModelKernelManifold[] = [];
  const pairChecks = { value: 0 };
  const materialAssignments = new Map<number, BrowserModelMaterial>();
  const warnings: string[] = [];
  const warn = (message: string) => {
    const bounded = message.slice(0, MAX_BROWSER_MODEL_WARNING_LENGTH);
    if (
      warnings.length < MAX_BROWSER_MODEL_WARNINGS &&
      !warnings.includes(bounded)
    )
      warnings.push(bounded);
  };

  const own = (object: BrowserModelKernelManifold, nodeId: string) => {
    if (!owned.includes(object)) owned.push(object);
    assertStatus(object, nodeId);
    return object;
  };

  const evaluateNode = (nodeId: string): BrowserModelKernelManifold => {
    const cached = memo.get(nodeId);
    if (cached) return cached;
    let object: BrowserModelKernelManifold;
    try {
      object = buildNode(nodeId);
    } catch (error) {
      throw attributeToNode(error, byId.get(nodeId));
    }
    memo.set(nodeId, object);
    return object;
  };

  const buildNode = (nodeId: string): BrowserModelKernelManifold => {
    const node = byId.get(nodeId);
    requireValid(node, `recipe node does not exist: ${nodeId}.`);

    let object: BrowserModelKernelManifold;
    switch (node.kind) {
      case "box":
        object = own(kernel.cube(node.size, true), node.id);
        break;
      case "sphere":
        object = own(kernel.sphere(node.radius, node.segments), node.id);
        break;
      case "cylinder": {
        const cylinder = own(
          kernel.cylinder(
            node.depth,
            node.radius,
            node.radius,
            node.segments,
            true,
          ),
          node.id,
        );
        const rotation = axisDegrees(node.axis);
        object = rotation.every((value) => value === 0)
          ? cylinder
          : own(cylinder.rotate(rotation), node.id);
        break;
      }
      case "extrude": {
        const extruded = own(
          kernel.extrude(normalizedProfile(node.profile), node.depth),
          node.id,
        );
        object = own(extruded.translate([0, 0, -node.depth / 2]), node.id);
        break;
      }
      case "shell": {
        requireValid(
          node.floor < node.depth,
          `shell ${node.id} requires a floor thinner than its depth.`,
        );
        const profile = normalizedProfile(node.profile);
        const cavityProfile = insetConvexProfile(profile, node.wall);
        const flatOuter = own(kernel.extrude(profile, node.depth), node.id);
        const outer = own(
          flatOuter.translate([0, 0, -node.depth / 2]),
          node.id,
        );
        const capMargin = Math.min(node.wall, node.floor) / 2;
        const flatCavity = own(
          kernel.extrude(cavityProfile, node.depth - node.floor + capMargin),
          node.id,
        );
        const cavity = own(
          flatCavity.translate([0, 0, -node.depth / 2 + node.floor]),
          node.id,
        );
        object = own(outer.subtract(cavity), node.id);
        break;
      }
      case "bevel": {
        const mesh = buildBeveledProfile(
          node.profile,
          node.depth,
          node.radius,
          node.segments,
          node.selection,
        );
        object = own(kernel.mesh(mesh.vertices, mesh.triangles), node.id);
        break;
      }
      case "revolve": {
        const sweepDegrees = node.sweepDegrees ?? 360;
        const revolved = own(
          kernel.revolve(
            normalizedProfile(node.profile),
            node.segments,
            sweepDegrees,
          ),
          node.id,
        );
        // Extremely small positive sweeps can collapse numerically.
        if (sweepDegrees < 360) assertSolid(revolved, node.id);
        // In Y-up space, 0° lies on +X and a positive sweep turns toward -Z.
        object = own(revolved.rotate([-90, 0, 0]), node.id);
        break;
      }
      case "mesh": {
        // Validation errors carry their reason and detail to the node error.
        const validated = validateBrowserMesh(node.vertices, node.triangles);
        try {
          object = own(
            kernel.mesh(validated.vertices, validated.triangles),
            node.id,
          );
        } catch (cause) {
          throw new BrowserModelGeometryError(BROWSER_MESH_INVALID_ERROR, {
            cause,
          });
        }
        break;
      }
      case "tube": {
        let generated;
        try {
          generated = validateBrowserTube(
            node.path,
            node.radius,
            node.segments,
          );
        } catch (cause) {
          throw new BrowserModelGeometryError(BROWSER_MESH_INVALID_ERROR, {
            cause,
          });
        }
        try {
          object = own(
            kernel.mesh(generated.vertices, generated.triangles),
            node.id,
          );
        } catch (cause) {
          throw new BrowserModelGeometryError(BROWSER_MESH_INVALID_ERROR, {
            cause,
          });
        }
        break;
      }
      case "sweep": {
        let generated;
        try {
          generated = validateBrowserSweep(node.path, node.profiles, {
            interpolation: node.interpolation,
            rollDegrees: node.rollDegrees,
            section: node.section,
            widthDirection: node.widthDirection,
          });
        } catch (cause) {
          if (cause instanceof BrowserMeshValidationBudgetError)
            throw new BrowserModelGeometryError(
              `Sweep ${node.id} exhausted the mesh validation budget. Reduce its path samples or section segments.`,
              { cause },
            );
          throw new BrowserModelGeometryError(BROWSER_MESH_INVALID_ERROR, {
            cause,
          });
        }
        try {
          object = own(
            kernel.mesh(generated.vertices, generated.triangles),
            node.id,
          );
        } catch (cause) {
          throw new BrowserModelGeometryError(BROWSER_MESH_INVALID_ERROR, {
            cause,
          });
        }
        break;
      }
      case "loft": {
        try {
          const generated = validateBrowserLoft(node.sections);
          object = own(
            kernel.mesh(generated.vertices, generated.triangles),
            node.id,
          );
        } catch (cause) {
          if (cause instanceof BrowserMeshValidationBudgetError)
            throw new BrowserModelGeometryError(
              `Loft ${node.id} exhausted the mesh validation budget. Reduce the number of sections or points per profile.`,
              { cause },
            );
          if (
            cause instanceof BrowserModelGeometryError &&
            cause.message !== BROWSER_MESH_INVALID_ERROR
          )
            throw cause;
          throw new BrowserModelGeometryError(
            `Loft ${node.id} must form one closed solid within ±${MODEL_SPACE_LIMIT} meters. Check for crossed point correspondence, overlapping sections, or collapsed faces.`,
            { cause },
          );
        }
        break;
      }
      case "compose": {
        object = composeSeparated(
          node.inputs.map((inputId) => evaluateNode(inputId)),
          kernel,
          node.id,
          pairChecks,
          own,
          warn,
          node.inputs,
        );
        break;
      }
      case "material": {
        const inputObject = evaluateNode(node.input);
        const asOriginal = inputObject.asOriginal;
        requireValid(
          typeof asOriginal === "function",
          `backend does not support material provenance required by node ${node.id}.`,
        );
        object = own(asOriginal.call(inputObject), node.id);
        const getOriginalID = object.originalID;
        requireValid(
          typeof getOriginalID === "function",
          `backend does not support material provenance required by node ${node.id}.`,
        );
        const originalID = getOriginalID.call(object);
        requireValid(
          Number.isInteger(originalID) && originalID >= 0,
          `backend returned an invalid original ID for material node ${node.id}.`,
        );
        requireValid(
          !materialAssignments.has(originalID),
          `backend reused original ID ${originalID} for material node ${node.id}.`,
        );
        materialAssignments.set(originalID, {
          id: node.id,
          color: node.color,
          roughness: node.roughness,
          metalness: node.metalness,
        });
        break;
      }
      case "mirror": {
        const inputObject = evaluateNode(node.input);
        assertCopyBudget(inputObject, 1, node.id);
        object = own(inputObject.mirror(node.normal), node.id);
        if (node.origin) {
          const [nx, ny, nz] = node.normal;
          const [ox, oy, oz] = node.origin;
          // Shifting the mirror plane adds twice the projection of its origin onto the normal.
          const offset =
            (2 * (ox * nx + oy * ny + oz * nz)) / (nx * nx + ny * ny + nz * nz);
          if (offset !== 0)
            object = own(
              object.translate([offset * nx, offset * ny, offset * nz]),
              node.id,
            );
        }
        assertSolid(object, node.id);
        assertModelBounds(object, node.id);
        break;
      }
      case "linear-array": {
        const inputObject = evaluateNode(node.input);
        assertCopyBudget(inputObject, node.count, node.id);
        const copies: BrowserModelKernelManifold[] = [inputObject];
        for (let index = 1; index < node.count; index += 1) {
          const copy = own(
            inputObject.translate([
              node.offset[0] * index,
              node.offset[1] * index,
              node.offset[2] * index,
            ]),
            node.id,
          );
          assertSolid(copy, node.id);
          assertModelBounds(copy, node.id);
          copies.push(copy);
        }
        object = composeSeparated(
          copies,
          kernel,
          node.id,
          pairChecks,
          own,
          warn,
        );
        break;
      }
      case "path-array": {
        const inputObject = evaluateNode(node.input);
        assertCopyBudget(inputObject, node.count, node.id);
        const first = node.path[0];
        const points = node.closed ? [...node.path, first] : node.path;
        let total = 0;
        const spans = points.slice(1).map(([endX, endY, endZ], index) => {
          const start = points[index];
          const dx = endX - start[0];
          const dy = endY - start[1];
          const dz = endZ - start[2];
          const length = Math.hypot(dx, dy, dz);
          total += length;
          return { start, dx, dy, dz, length, endDistance: total };
        });
        const copies: BrowserModelKernelManifold[] = [];
        const divisions = node.closed ? node.count : node.count - 1;
        let spanIndex = 0;
        for (let index = 0; index < node.count; index += 1) {
          const distance = (index / divisions) * total;
          while (
            spanIndex < spans.length - 1 &&
            distance >= spans[spanIndex].endDistance
          )
            spanIndex += 1;
          const { start, dx, dy, dz, length, endDistance } = spans[spanIndex];
          const fraction = 1 - (endDistance - distance) / length;
          let copy = inputObject;
          const horizontal = Math.hypot(dx, dz);
          if (node.orientation === "tangent" && dy !== 0) {
            const pitch = (-Math.atan2(dy, horizontal) * 180) / Math.PI;
            copy = own(copy.rotate([pitch, 0, 0]), node.id);
          }
          if (
            (node.orientation === "heading" ||
              node.orientation === "tangent") &&
            horizontal > GEOMETRY_EPSILON
          ) {
            const heading = (Math.atan2(dx, dz) * 180) / Math.PI;
            copy = own(copy.rotate([0, heading, 0]), node.id);
          }
          copy = own(
            copy.translate([
              start[0] + dx * fraction,
              start[1] + dy * fraction,
              start[2] + dz * fraction,
            ]),
            node.id,
          );
          copies.push(copy);
        }
        object = composeSeparated(
          copies,
          kernel,
          node.id,
          pairChecks,
          own,
          warn,
        );
        break;
      }
      case "radial-array": {
        const frame = browserRadialArrayFrame(node, byId);
        requireValid(
          frame,
          `node ${node.id} requires an outer source transform.`,
        );
        const [cx, cy, cz] = node.center;
        const { relative, axis, u, v } = frame;
        const inputObject = evaluateNode(node.input);
        assertCopyBudget(inputObject, node.count, node.id);
        const copies = [inputObject];
        const divisions =
          Math.abs(node.sweepDegrees) === 360 ? node.count : node.count - 1;
        const pivotLocal =
          node.orientation === "rotate-with-array"
            ? own(inputObject.translate([-cx, -cy, -cz]), node.id)
            : undefined;
        for (let index = 1; index < node.count; index += 1) {
          const angle = node.sweepDegrees * (index / divisions);
          if (pivotLocal) {
            const rotation: [number, number, number] = [0, 0, 0];
            rotation[axis] = angle;
            const rotated = own(pivotLocal.rotate(rotation), node.id);
            copies.push(own(rotated.translate(node.center), node.id));
          } else {
            const radians = (angle * Math.PI) / 180;
            const cosine = Math.cos(radians);
            const sine = Math.sin(radians);
            const offset: [number, number, number] = [0, 0, 0];
            offset[u] = cosine * relative[u] - sine * relative[v] - relative[u];
            offset[v] = sine * relative[u] + cosine * relative[v] - relative[v];
            copies.push(own(inputObject.translate(offset), node.id));
          }
        }
        object = composeSeparated(
          copies,
          kernel,
          node.id,
          pairChecks,
          own,
          warn,
        );
        break;
      }
      case "instances": {
        const inputObject = evaluateNode(node.input);
        assertCopyBudget(inputObject, node.transforms.length, node.id);
        const copies = node.transforms.map((transform) =>
          transformCopy(inputObject, transform, node.id, own),
        );
        object =
          copies.length === 1
            ? copies[0]
            : composeSeparated(copies, kernel, node.id, pairChecks, own, warn);
        break;
      }
      case "transform": {
        const inputObject = evaluateNode(node.input);
        const scaled = own(inputObject.scale(node.scale), node.id);
        const rotated = rotateThreeEuler(scaled, node.rotation, node.id, own);
        object = own(rotated.translate(node.position), node.id);
        break;
      }
      case "twist": {
        const inputObject = evaluateNode(node.input);
        object = deformedSolid(
          inputObject,
          kernel,
          node.id,
          "twist",
          own,
          warn,
          () => {
            const angle = node.angle;
            return (x, y, z, t, centerX, centerZ) => {
              const theta = angle * t;
              const dx = x - centerX;
              const dz = z - centerZ;
              const cosine = Math.cos(theta);
              const sine = Math.sin(theta);
              return [
                centerX + cosine * dx + sine * dz,
                y,
                centerZ - sine * dx + cosine * dz,
              ];
            };
          },
        );
        break;
      }
      case "taper": {
        const inputObject = evaluateNode(node.input);
        object = deformedSolid(
          inputObject,
          kernel,
          node.id,
          "taper",
          own,
          warn,
          () => {
            const bottomScale = node.bottomScale;
            const topScale = node.topScale;
            return (x, y, z, t, centerX, centerZ) => {
              const scale = bottomScale * (0.5 - t) + topScale * (0.5 + t);
              return [
                centerX + (x - centerX) * scale,
                y,
                centerZ + (z - centerZ) * scale,
              ];
            };
          },
        );
        break;
      }
      case "vary": {
        const inputObject = evaluateNode(node.input);
        object = deformedSolid(
          inputObject,
          kernel,
          node.id,
          "vary",
          own,
          warn,
          (bounds) => {
            const seed = node.seed;
            const amplitude = node.amplitude;
            const cell = Math.max(
              Math.max(
                bounds.max[0] - bounds.min[0],
                bounds.max[1] - bounds.min[1],
                bounds.max[2] - bounds.min[2],
              ) / 4,
              0.25,
            );
            return (x, y, z, _t, centerX, centerZ) => {
              const scale = 1 + varyNoise(seed, y, cell) * amplitude;
              return [
                centerX + (x - centerX) * scale,
                y,
                centerZ + (z - centerZ) * scale,
              ];
            };
          },
        );
        break;
      }
      case "boolean": {
        let result = evaluateNode(node.operands[0]);
        for (const operandId of node.operands.slice(1)) {
          const operand = evaluateNode(operandId);
          result = own(
            node.operation === "union"
              ? result.add(operand)
              : node.operation === "subtract"
                ? result.subtract(operand)
                : result.intersect(operand),
            node.id,
          );
        }
        object = result;
        break;
      }
    }
    return object;
  };

  let result: BrowserModelEvaluation | undefined;
  let operationFailed = false;
  let operationError: unknown;
  let cleanupError: unknown;
  try {
    const output = evaluateNode(recipe.output);
    try {
      assertOutputTriangles(output, recipe.output);
      if (options.newBuild) assertOutputExtent(output, recipe.output);
      result = readMesh(output, recipe.output, materialAssignments);
    } catch (error) {
      throw attributeToNode(error, byId.get(recipe.output));
    }
  } catch (error) {
    operationFailed = true;
    operationError = error;
  } finally {
    for (const object of [...owned].reverse()) {
      try {
        object.delete();
      } catch (error) {
        cleanupError ??= error;
      }
    }
  }
  if (operationFailed) {
    // A failed cleanup may mean the WASM aborted, so a clean rejection must
    // not tell the worker pool its state is intact.
    if (
      cleanupError !== undefined &&
      isCleanBrowserModelGeometryError(operationError)
    )
      throw new Error("backend object cleanup failed after evaluation.", {
        cause: operationError,
      });
    throw operationError;
  }
  if (cleanupError !== undefined)
    throw new Error("backend object cleanup failed after evaluation.");
  requireValid(result, "backend evaluation produced no result.");
  return warnings.length ? { ...result, warnings } : result;
}
