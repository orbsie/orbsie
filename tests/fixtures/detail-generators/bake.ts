// Shared helpers for detail generator tests and the gallery script: bake a
// generated recipe exactly as the editor does, enumerate fuzz specs and
// measure faceting.
import type { ManifoldToplevel } from "manifold-3d";
import type { BrowserModelRecipe } from "../../../src/lib/browser-modeling";
import { bakeBrowserModelGLB } from "../../../src/lib/browser-modeling-glb";
import { evaluateManifoldBrowserModelRecipe } from "../../../src/lib/browser-modeling-manifold";
import type { DetailGeometry } from "../../../src/lib/detail-generators/schema";
import type { Generator } from "../../../src/lib/detail-generators/types";

export const TRIANGLE_BUDGETS: Record<string, number> = {
  conifer: 3000,
  broadleaf: 3500,
  bush: 1200,
  rock: 600,
  "crystal-cluster": 500,
  mushroom: 800,
  plant: 1500,
};
export const GLB_BUDGET_BYTES = 250 * 1024;

/** Count and tier ranges each generator accepts, per style where it varies. */
export const PARAM_EXTREMES: Record<
  string,
  {
    count?: [number, number];
    tiers?: [number, number];
    byStyle?: Record<string, [number, number]>;
  }
> = {
  conifer: { count: [5, 14], tiers: [3, 10] },
  broadleaf: { count: [8, 12] },
  bush: { count: [4, 10] },
  rock: { count: [2, 4] },
  "crystal-cluster": { count: [3, 7] },
  mushroom: { count: [2, 4] },
  plant: {
    byStyle: { fern: [3, 10], flower: [1, 4], reeds: [4, 18], lily: [1, 8] },
  },
};

export type BakedDetail = {
  glb: Uint8Array;
  triangles: number;
  bounds: { min: number[]; max: number[] };
  milliseconds: number;
};

/** Evaluate and bake a recipe the way the editor's worker does. */
export function bakeDetailRecipe(
  manifold: ManifoldToplevel,
  recipe: BrowserModelRecipe,
  color = "#808080",
): BakedDetail {
  const start = performance.now();
  const evaluation = evaluateManifoldBrowserModelRecipe(recipe, manifold);
  const glb = bakeBrowserModelGLB(evaluation, {
    color,
    ...(recipe.shading ? { creaseDegrees: recipe.shading.creaseDegrees } : {}),
  });
  return {
    glb,
    triangles: evaluation.indices.length / 3,
    bounds: {
      min: [...evaluation.bounds.min],
      max: [...evaluation.bounds.max],
    },
    milliseconds: performance.now() - start,
  };
}

/** Small deterministic stream for test case selection. */
function stream(seed: number) {
  let state = (seed * 2654435761) >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

/**
 * 64 specs per generator covering every style, the corners of its size
 * range, random and scaled sizes, and the extremes of its params.
 */
export function fuzzSpecs(generator: Generator, seeds = 64): DetailGeometry[] {
  const extremes = PARAM_EXTREMES[generator.id] ?? {};
  const random = stream(generator.id.length * 97 + seeds);
  const { min, max } = generator.sizeRange;
  const specs: DetailGeometry[] = [];
  let corner = 0;
  for (let seed = 0; seed < seeds; seed += 1) {
    const style = generator.styles[seed % generator.styles.length];
    const mode = Math.floor(seed / generator.styles.length) % 4;
    let size: [number, number, number];
    if (mode === 0) size = [...generator.defaultSize];
    else if (mode === 1) {
      const bits = corner++ % 8;
      size = [0, 1, 2].map((axis) =>
        (bits >> axis) & 1 ? max[axis] : min[axis],
      ) as [number, number, number];
    } else if (mode === 2)
      size = [0, 1, 2].map(
        (axis) => min[axis] * Math.pow(max[axis] / min[axis], random()),
      ) as [number, number, number];
    else {
      const low = Math.max(
        ...[0, 1, 2].map((axis) => min[axis] / generator.defaultSize[axis]),
      );
      const high = Math.min(
        ...[0, 1, 2].map((axis) => max[axis] / generator.defaultSize[axis]),
      );
      const factor = low * Math.pow(high / low, random());
      size = generator.defaultSize.map((value) => value * factor) as [
        number,
        number,
        number,
      ];
    }
    size = size.map((value, axis) =>
      Math.min(max[axis], Math.max(min[axis], Number(value.toFixed(3)))),
    ) as [number, number, number];
    const range = extremes.byStyle?.[style] ?? extremes.count;
    const params: Record<string, unknown> = { style };
    if (range && seed % 3 !== 2)
      params.count = seed % 3 === 0 ? range[0] : range[1];
    if (extremes.tiers && seed % 5 < 2)
      params.tiers = seed % 5 === 0 ? extremes.tiers[0] : extremes.tiers[1];
    const pick = <T>(values: T[], salt: number) =>
      values[(seed + salt) % values.length];
    const density = pick([0, 1, undefined], 0);
    const age = pick([1, undefined, 0], 1);
    const lean = pick([-1, 0, 1, undefined], 2);
    if (density !== undefined) params.density = density;
    if (age !== undefined) params.age = age;
    if (lean !== undefined) params.lean = lean;
    if (seed % 7 === 3)
      params.palette = {
        primary: "#a03c78",
        secondary: "#3c78a0",
        accent: "#f0d040",
      };
    if (seed % 2) params.finish = "textured";
    specs.push({
      kind: "detail",
      generator: generator.id,
      seed: (seed * 37 + 11) % 1024,
      size,
      params: params as DetailGeometry["params"],
    });
  }
  return specs;
}

/**
 * Faceting of a baked mesh: among adjacent triangle pairs that are not
 * coplanar (face normals more than half a degree apart), the fraction whose
 * shared edge keeps distinct vertex normals. 1 is fully faceted shading,
 * 0 fully smooth. Coplanar pairs (a quad split in two) cannot differ and
 * are left out.
 */
export function facetedPairFraction(
  positions: Float32Array,
  normals: Float32Array,
  indices: Uint32Array,
) {
  const at = (vertex: number) => [
    positions[vertex * 3],
    positions[vertex * 3 + 1],
    positions[vertex * 3 + 2],
  ];
  const key = (vertex: number) =>
    at(vertex)
      .map((value) => value.toFixed(5))
      .join(",");
  const faceNormal = (triangle: number) => {
    const [a, b, c] = [0, 1, 2].map((corner) =>
      at(indices[triangle * 3 + corner]),
    );
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const length = Math.hypot(...n) || 1;
    return n.map((value) => value / length);
  };
  const dot = (a: number[], b: number[]) =>
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const normalAt = (vertex: number) => [
    normals[vertex * 3],
    normals[vertex * 3 + 1],
    normals[vertex * 3 + 2],
  ];
  const edges = new Map<string, { triangle: number; a: number; b: number }>();
  let pairs = 0;
  let distinct = 0;
  const coplanar = Math.cos((0.5 * Math.PI) / 180);
  for (let triangle = 0; triangle < indices.length / 3; triangle += 1)
    for (let corner = 0; corner < 3; corner += 1) {
      const a = indices[triangle * 3 + corner];
      const b = indices[triangle * 3 + ((corner + 1) % 3)];
      const ka = key(a);
      const kb = key(b);
      const edge = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const other = edges.get(edge);
      if (!other) {
        edges.set(edge, { triangle, a, b });
        continue;
      }
      edges.delete(edge);
      if (dot(faceNormal(triangle), faceNormal(other.triangle)) > coplanar)
        continue;
      pairs += 1;
      const [oa, ob] =
        key(other.a) === ka ? [other.a, other.b] : [other.b, other.a];
      // Distinct: more than a quarter degree apart.
      if (
        dot(normalAt(a), normalAt(oa)) < 0.99999 ||
        dot(normalAt(b), normalAt(ob)) < 0.99999
      )
        distinct += 1;
    }
  return pairs ? distinct / pairs : 0;
}
