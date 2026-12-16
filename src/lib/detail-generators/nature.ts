import { z } from "zod";
import {
  DetailRecipeBuilder,
  applyTransform,
  clamp,
  headingPitch,
  icosphere,
  lerp,
  mapMesh,
  mixColor,
  orientOutward,
  radialJitter,
  shadeColor,
  tiltToward,
  type DetailMesh,
  type DetailTransform,
} from "./helpers";
import { detailPaletteSchema, type DetailGeneratorParams } from "./schema";
import type { DetailRng, DetailVec3, Generator } from "./types";

// The nature family: trees, bushes, rocks, crystals, mushrooms and plants.
// Every generator builds near the requested size, so the final fitting
// transform only corrects small differences, and keeps within the
// browser-manifold caps (checked again by DetailRecipeBuilder.finish).

const TAU = Math.PI * 2;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** Flat diamond section: width along the sweep's width direction. */
const DIAMOND: [number, number][] = [
  [-1, 0],
  [0, 1],
  [1, 0],
  [0, -1],
];

const commonParams = {
  lean: z.number().finite().min(-1).max(1).optional(),
  age: z.number().finite().min(0).max(1).optional(),
  density: z.number().finite().min(0).max(1).optional(),
  palette: detailPaletteSchema.optional(),
  finish: z.enum(["painted", "textured"]).optional(),
};

function countParam(min: number, max: number) {
  return z.number().int().min(min).max(max).optional();
}

function defineGenerator<Params extends DetailGeneratorParams>(
  generator: Generator<Params>,
): Generator {
  return generator as unknown as Generator;
}

/** How far, per axis, a build follows a request away from natural shape. */
const BUILD_ASPECT_SPREAD = 1.6;

/**
 * The size generators model at. Each axis follows the request within a
 * factor of two of the generator's natural proportions (relative to their
 * geometric mean), so a tall narrow tree grows tall and narrow, while an
 * absurd box (a 16 m wide, 0.3 m deep conifer) is modelled near natural
 * shape and stretched by the fit. The result is scaled so its largest side
 * lies within 0.75-12 m. Fitting restores the exact request, so tiny and
 * huge props keep sane recipe coordinates, mesh tolerances and triangle
 * counts.
 */
function buildSize(size: DetailVec3, natural: DetailVec3): DetailVec3 {
  const ratio = size.map((value, axis) => value / natural[axis]);
  const mean = Math.cbrt(ratio[0] * ratio[1] * ratio[2]);
  const shaped = ratio.map(
    (value, axis) =>
      clamp(value, mean / BUILD_ASPECT_SPREAD, mean * BUILD_ASPECT_SPREAD) *
      natural[axis],
  );
  const largest = Math.max(...shaped);
  const factor =
    largest < 0.75 ? 0.75 / largest : largest > 12 ? 12 / largest : 1;
  return shaped.map((value) => value * factor) as DetailVec3;
}

function colorFor(
  params: DetailGeneratorParams,
  role: "primary" | "secondary" | "accent",
  fallback: string,
) {
  return params.palette?.[role]?.toLowerCase() ?? fallback;
}

/** A lumpy, faceted unit blob: low-frequency bumps plus vertex jitter. */
function lumpyBlob(
  rng: DetailRng,
  detail: 0 | 1 | 2,
  options: { lumps?: number; lumpHeight?: number; jitter?: number } = {},
): DetailMesh {
  const lumps = Array.from({ length: options.lumps ?? 5 }, () => {
    const z = rng.range(-1, 1);
    const angle = rng.range(0, TAU);
    const radius = Math.sqrt(1 - z * z);
    return {
      direction: [
        radius * Math.cos(angle),
        z,
        radius * Math.sin(angle),
      ] as DetailVec3,
      height: rng.range(-1, 1) * (options.lumpHeight ?? 0.12),
    };
  });
  const jitter = options.jitter ?? 0.07;
  return radialJitter(icosphere(detail), (direction) => {
    let radius = 1 + rng.jitter(jitter);
    for (const lump of lumps) {
      const alignment =
        direction[0] * lump.direction[0] +
        direction[1] * lump.direction[1] +
        direction[2] * lump.direction[2];
      if (alignment > 0) radius += lump.height * alignment * alignment;
    }
    return radius;
  });
}

/** Compress the part of a mesh below `level` so it sits on a flat base. */
function flattenBelow(
  mesh: DetailMesh,
  level: number,
  keep = 0.12,
): DetailMesh {
  return mapMesh(mesh, ([x, y, z]) => [
    x,
    y < level ? level + (y - level) * keep : y,
    z,
  ]);
}

/** The inverse of applyTransform: model space back into a part's space. */
function inverseTransform(
  point: DetailVec3,
  { position, rotation, scale }: DetailTransform,
): DetailVec3 {
  let [x, y, z] = point;
  if (position) {
    x -= position[0];
    y -= position[1];
    z -= position[2];
  }
  if (rotation) {
    const [ax, ay, az] = rotation;
    let c = Math.cos(ax);
    let s = Math.sin(ax);
    [y, z] = [c * y + s * z, -s * y + c * z];
    c = Math.cos(ay);
    s = Math.sin(ay);
    [x, z] = [c * x - s * z, s * x + c * z];
    c = Math.cos(az);
    s = Math.sin(az);
    [x, y] = [c * x + s * y, -s * x + c * y];
  }
  if (scale) {
    x /= scale[0];
    y /= scale[1];
    z /= scale[2];
  }
  return [x, y, z];
}

function unit([x, y, z]: DetailVec3): DetailVec3 {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

/**
 * Accent positions (fruit, berries, blossoms) on the outside of overlapping
 * blob instances such as canopy clumps. Each sits on a blob vertex, pushed
 * out by `lift` meters, faces away from `centre` and is kept only when no
 * other blob covers it, so the union never swallows it. Picks are spread at
 * least `spacing` apart; fewer than `count` come back when the hull is small.
 */
function hullAccents(
  rng: DetailRng,
  blob: DetailMesh,
  clumps: readonly DetailTransform[],
  centre: DetailVec3,
  count: number,
  options: { lift: number; spacing: number; minUp: number },
): DetailVec3[] {
  const radii = blob.vertices.map((vertex) => Math.hypot(...vertex));
  const directions = blob.vertices.map(unit);
  // A point is covered when it lies inside a blob: compare its distance with
  // the blob radius along the nearest vertex direction.
  const covered = (point: DetailVec3, clump: DetailTransform) => {
    const local = inverseTransform(point, clump);
    const distance = Math.hypot(...local);
    if (distance === 0) return true;
    const direction = unit(local);
    let best = -2;
    let radius = 1;
    directions.forEach((candidate, index) => {
      const alignment =
        candidate[0] * direction[0] +
        candidate[1] * direction[1] +
        candidate[2] * direction[2];
      if (alignment > best) {
        best = alignment;
        radius = radii[index];
      }
    });
    return distance < radius * 1.04;
  };
  const candidates: DetailVec3[] = [];
  clumps.forEach((clump, index) => {
    const origin = clump.position ?? [0, 0, 0];
    for (const vertex of blob.vertices) {
      const surface = applyTransform(vertex, clump);
      const out = unit([
        surface[0] - origin[0],
        surface[1] - origin[1],
        surface[2] - origin[2],
      ]);
      const away = unit([
        surface[0] - centre[0],
        surface[1] - centre[1],
        surface[2] - centre[2],
      ]);
      if (
        out[1] < options.minUp ||
        out[0] * away[0] + out[1] * away[1] + out[2] * away[2] < 0.35
      )
        continue;
      const point: DetailVec3 = [
        surface[0] + out[0] * options.lift,
        surface[1] + out[1] * options.lift,
        surface[2] + out[2] * options.lift,
      ];
      if (clumps.some((other, j) => j !== index && covered(point, other)))
        continue;
      candidates.push(point);
    }
  });
  // Seeded shuffle, then greedy picks that keep accents apart.
  for (let index = candidates.length - 1; index > 0; index -= 1) {
    const swap = rng.int(0, index);
    [candidates[index], candidates[swap]] = [
      candidates[swap],
      candidates[index],
    ];
  }
  const picks: DetailVec3[] = [];
  for (const candidate of candidates) {
    if (picks.length >= count) break;
    if (
      picks.every(
        (pick) =>
          Math.hypot(
            pick[0] - candidate[0],
            pick[1] - candidate[1],
            pick[2] - candidate[2],
          ) >= options.spacing,
      )
    )
      picks.push(candidate);
  }
  return picks;
}

/** Below this many visible accents, a model drops its accent slot. */
const MIN_VISIBLE_ACCENTS = 3;

type Point2 = [number, number];

/** Convex hull, counter-clockwise, of a solid's xz footprint. */
function footprint(points: DetailVec3[]): Point2[] {
  const sorted = points
    .map(([x, , z]): Point2 => [x, z])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Point2, a: Point2, b: Point2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: Point2[]) => {
    const hull: Point2[] = [];
    for (const point of list) {
      while (
        hull.length >= 2 &&
        cross(hull[hull.length - 2], hull[hull.length - 1], point) <= 0
      )
        hull.pop();
      hull.push(point);
    }
    hull.pop();
    return hull;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

/** Whether two convex footprints stay at least `gap` apart on some axis. */
function footprintsApart(a: Point2[], b: Point2[], gap: number) {
  for (const polygon of [a, b])
    for (let index = 0; index < polygon.length; index += 1) {
      const [x0, z0] = polygon[index];
      const [x1, z1] = polygon[(index + 1) % polygon.length];
      const length = Math.hypot(x1 - x0, z1 - z0) || 1;
      const axis: Point2 = [(z1 - z0) / length, (x0 - x1) / length];
      const project = (list: Point2[]) =>
        list.map(([x, z]) => x * axis[0] + z * axis[1]);
      const pa = project(a);
      const pb = project(b);
      if (
        Math.min(...pb) - Math.max(...pa) >= gap ||
        Math.min(...pa) - Math.max(...pb) >= gap
      )
        return true;
    }
  return false;
}

/**
 * A rounded box surface subdivided into near-square cells, displaced along
 * its radial directions: a leafy, faceted hedge block. Spans [-1, 1].
 */
function lumpyBox(
  rng: DetailRng,
  cells: [number, number, number],
  jitter: number,
): DetailMesh {
  const [nx, ny, nz] = cells;
  const index = new Map<string, number>();
  const vertices: DetailVec3[] = [];
  const triangles: [number, number, number][] = [];
  const vertex = (i: number, j: number, k: number) => {
    const key = `${i},${j},${k}`;
    let id = index.get(key);
    if (id === undefined) {
      const cube: DetailVec3 = [
        (2 * i) / nx - 1,
        (2 * j) / ny - 1,
        (2 * k) / nz - 1,
      ];
      const length = Math.hypot(...cube);
      const direction = cube.map((value) => value / length) as DetailVec3;
      // Superellipsoid with exponent 6: flat faces, rounded edges.
      const norm = Math.pow(
        direction.reduce(
          (total, value) => total + Math.pow(Math.abs(value), 6),
          0,
        ),
        1 / 6,
      );
      const radius = (1 + rng.jitter(jitter)) / norm;
      id = vertices.length;
      vertices.push(direction.map((value) => value * radius) as DetailVec3);
      index.set(key, id);
    }
    return id;
  };
  const quad = (a: number, b: number, c: number, d: number) => {
    triangles.push([a, b, c], [a, c, d]);
  };
  for (let a = 0; a < ny; a += 1)
    for (let b = 0; b < nz; b += 1) {
      quad(
        vertex(nx, a, b),
        vertex(nx, a + 1, b),
        vertex(nx, a + 1, b + 1),
        vertex(nx, a, b + 1),
      );
      quad(
        vertex(0, a, b),
        vertex(0, a, b + 1),
        vertex(0, a + 1, b + 1),
        vertex(0, a + 1, b),
      );
    }
  for (let a = 0; a < nx; a += 1)
    for (let b = 0; b < nz; b += 1) {
      quad(
        vertex(a, ny, b),
        vertex(a, ny, b + 1),
        vertex(a + 1, ny, b + 1),
        vertex(a + 1, ny, b),
      );
      quad(
        vertex(a, 0, b),
        vertex(a + 1, 0, b),
        vertex(a + 1, 0, b + 1),
        vertex(a, 0, b + 1),
      );
    }
  for (let a = 0; a < nx; a += 1)
    for (let b = 0; b < ny; b += 1) {
      quad(
        vertex(a, b, nz),
        vertex(a + 1, b, nz),
        vertex(a + 1, b + 1, nz),
        vertex(a, b + 1, nz),
      );
      quad(
        vertex(a, b, 0),
        vertex(a, b + 1, 0),
        vertex(a + 1, b + 1, 0),
        vertex(a + 1, b, 0),
      );
    }
  return orientOutward({ vertices, triangles });
}

/** Pointed n-sided crystal: body from y = 0 to 1, tip to 1 + tip. */
function crystalPrism(sides: number, tip: number, rng: DetailRng): DetailMesh {
  const vertices: DetailVec3[] = [];
  const triangles: [number, number, number][] = [];
  const offset = rng.range(0, TAU);
  for (let ring = 0; ring < 2; ring += 1)
    for (let side = 0; side < sides; side += 1) {
      const angle = offset + (TAU * side) / sides;
      const radius = ring ? rng.range(0.92, 1.04) : rng.range(0.82, 0.9);
      vertices.push([
        radius * Math.cos(angle),
        ring ? rng.range(0.94, 1.04) : 0,
        radius * Math.sin(angle),
      ]);
    }
  vertices.push([rng.jitter(0.12), 1 + tip, rng.jitter(0.12)]);
  const apex = vertices.length - 1;
  for (let side = 1; side < sides - 1; side += 1)
    triangles.push([0, side, side + 1]);
  for (let side = 0; side < sides; side += 1) {
    const next = (side + 1) % sides;
    triangles.push([side, sides + side, sides + next]);
    triangles.push([side, sides + next, next]);
    triangles.push([sides + side, apex, sides + next]);
  }
  return orientOutward({ vertices, triangles });
}

/**
 * Closed shell from stacked rings of equal length: a fan from `top` into the
 * first ring, bands between rings, and a fan from the last ring to `bottom`.
 */
function ringShell(
  top: DetailVec3,
  rings: DetailVec3[][],
  bottom: DetailVec3,
): DetailMesh {
  const size = rings[0].length;
  const vertices: DetailVec3[] = [top, bottom, ...rings.flat()];
  const at = (ring: number, index: number) => 2 + ring * size + (index % size);
  const triangles: [number, number, number][] = [];
  for (let index = 0; index < size; index += 1) {
    triangles.push([0, at(0, index + 1), at(0, index)]);
    for (let ring = 0; ring + 1 < rings.length; ring += 1) {
      triangles.push([
        at(ring, index),
        at(ring, index + 1),
        at(ring + 1, index + 1),
      ]);
      triangles.push([
        at(ring, index),
        at(ring + 1, index + 1),
        at(ring + 1, index),
      ]);
    }
    triangles.push([
      1,
      at(rings.length - 1, index),
      at(rings.length - 1, index + 1),
    ]);
  }
  return orientOutward({ vertices, triangles });
}

/**
 * An annular slab of uniform vertical thickness under a band of rings: the
 * top follows `rings`, the underside is the same band lowered by
 * `thickness` with the same triangulation, closed by inner and outer walls.
 * Lifted off a surface built from the same rings, it never crosses it.
 */
function offsetBand(rings: DetailVec3[][], thickness: number): DetailMesh {
  const size = rings[0].length;
  const lower = (point: DetailVec3): DetailVec3 => [
    point[0],
    point[1] - thickness,
    point[2],
  ];
  const vertices: DetailVec3[] = [...rings.flat(), ...rings.flat().map(lower)];
  const top = (ring: number, index: number) => ring * size + (index % size);
  const under = (ring: number, index: number) =>
    (rings.length + ring) * size + (index % size);
  const last = rings.length - 1;
  const triangles: [number, number, number][] = [];
  for (let k = 0; k < size; k += 1) {
    triangles.push([top(0, k), under(0, k), under(0, k + 1)]);
    triangles.push([top(0, k), under(0, k + 1), top(0, k + 1)]);
    for (let ring = 0; ring < last; ring += 1) {
      triangles.push([top(ring, k), top(ring, k + 1), top(ring + 1, k + 1)]);
      triangles.push([top(ring, k), top(ring + 1, k + 1), top(ring + 1, k)]);
      triangles.push([
        under(ring, k),
        under(ring + 1, k + 1),
        under(ring, k + 1),
      ]);
      triangles.push([
        under(ring, k),
        under(ring + 1, k),
        under(ring + 1, k + 1),
      ]);
    }
    triangles.push([top(last, k), top(last, k + 1), under(last, k + 1)]);
    triangles.push([top(last, k), under(last, k + 1), under(last, k)]);
  }
  return orientOutward({ vertices, triangles });
}

/**
 * One conifer tier: a drooping skirt of needle lobes. Ridges run along each
 * lobe like a branch under its needles, valleys pull in between lobes, and
 * the underside is hollowed so tiers read as layered boughs.
 */
function coniferSkirt(
  rng: DetailRng,
  options: {
    lobes: number;
    phase: number;
    apex: number;
    rim: number;
    radius: number;
    droop: number;
    lift?: number;
  },
): { mesh: DetailMesh; middle: DetailVec3[]; outer: DetailVec3[] } {
  const { lobes, phase, apex, rim, radius, droop } = options;
  const fall = apex - rim;
  // Vertical relief follows the radius, but a wide, shallow tier keeps it
  // within its fall so ridges never fold over the apex or the underside.
  const relief = Math.min(radius, fall * 2.5);
  const surface = (fraction: number) =>
    apex -
    fall * Math.pow(fraction, 0.85) +
    (options.lift ?? 0) * Math.sin(Math.PI * fraction) * relief;
  const count = lobes * 2;
  const ring = (
    fraction: number,
    valley: number,
    rise: number,
    tipDrop: number,
  ) =>
    Array.from({ length: count }, (_, index): DetailVec3 => {
      const ridge = index % 2 === 0;
      const angle =
        phase + (Math.PI * index) / lobes + (ridge ? rng.jitter(0.06) : 0);
      const r = radius * fraction * (ridge ? rng.range(0.94, 1.06) : valley);
      const y =
        surface(fraction) +
        (ridge
          ? rise * relief - tipDrop * droop * relief
          : -rise * relief * 0.6) +
        rng.jitter(fall * 0.02);
      return [r * Math.cos(angle), y, r * Math.sin(angle)];
    });
  const inner = ring(0.36, 0.9, 0.05, 0);
  const middle = ring(0.7, 0.8, 0.06, 0.35);
  const outer = ring(1, 0.64, 0.02, 1);
  // The hollow underside stays well inside the outer valleys and low, so
  // steep tiers with many lobes keep a clear wall between top and bottom.
  const underY = rim + Math.min(0.3 * (surface(0.5) - rim), 0.2 * radius);
  const under = Array.from({ length: count }, (_, index): DetailVec3 => {
    const angle = phase + (Math.PI * index) / lobes;
    const r = radius * (index % 2 ? 0.36 : 0.44);
    return [r * Math.cos(angle), underY, r * Math.sin(angle)];
  });
  return {
    mesh: ringShell(
      [0, apex, 0],
      [inner, middle, outer, under],
      [0, underY + fall * 0.12, 0],
    ),
    middle,
    outer,
  };
}

/**
 * A lobed flower head or cup: petal ridges and notches around a centre,
 * tips raised by `cup` x radius, with a matching underside `thickness`
 * below so petals have volume. Base is the centre of the underside.
 */
function bloomMesh(
  rng: DetailRng,
  options: {
    petals: number;
    radius: number;
    cup: number;
    notch: number;
    thickness: number;
    base: DetailVec3;
    phase?: number;
  },
): DetailMesh {
  const { petals, radius, cup, notch, thickness, base } = options;
  const phase = options.phase ?? rng.range(0, TAU);
  const count = petals * 2;
  // One jitter per petal tip, shared by the top and underside rings.
  const spread = Array.from({ length: count }, () => rng.range(0.95, 1.05));
  const ring = (fraction: number, drop: number) =>
    Array.from({ length: count }, (_, index): DetailVec3 => {
      const tip = index % 2 === 0;
      const angle = phase + (Math.PI * index) / petals;
      const notchPull =
        fraction > 0.9
          ? Math.max(0.55, 1 - notch)
          : fraction > 0.5
            ? 0.7
            : 0.95;
      const r = radius * fraction * (tip ? spread[index] : notchPull);
      const rise = cup * radius * Math.pow(fraction, 1.6) * (tip ? 1 : 0.85);
      return [
        base[0] + r * Math.cos(angle),
        base[1] + thickness + rise - drop,
        base[2] + r * Math.sin(angle),
      ];
    });
  // The underside is the top surface lowered by `thickness` with the same
  // triangulation, so the two never cross; they meet only at the rim.
  const vertices: DetailVec3[] = [
    [base[0], base[1] + thickness * 1.2, base[2]],
    [base[0], base[1], base[2]],
    ...ring(0.3, 0),
    ...ring(0.68, 0),
    ...ring(1, 0),
    ...ring(0.68, thickness),
    ...ring(0.3, thickness),
  ];
  const top = (ring: number, index: number) =>
    2 + ring * count + (index % count);
  const under = (ring: number, index: number) =>
    2 + (4 - ring) * count + (index % count);
  const triangles: [number, number, number][] = [];
  for (let k = 0; k < count; k += 1) {
    triangles.push([0, top(0, k + 1), top(0, k)]);
    triangles.push([1, under(0, k), under(0, k + 1)]);
    for (let ring = 0; ring < 2; ring += 1) {
      triangles.push([top(ring, k), top(ring, k + 1), top(ring + 1, k + 1)]);
      triangles.push([top(ring, k), top(ring + 1, k + 1), top(ring + 1, k)]);
      const outer = ring === 1 ? top : under;
      triangles.push([
        under(ring, k),
        outer(ring + 1, k + 1),
        under(ring, k + 1),
      ]);
      triangles.push([
        under(ring, k),
        outer(ring + 1, k),
        outer(ring + 1, k + 1),
      ]);
    }
  }
  return orientOutward({ vertices, triangles });
}

/** Serrated frond widths: lobes alternate wide and narrow along a taper. */
function serratedProfiles(
  knots: number,
  width: number,
  envelope: (fraction: number) => number,
  notch: number,
  thickness: number,
): [number, number][] {
  return Array.from({ length: knots }, (_, index) => {
    const fraction = index / (knots - 1);
    const lobe = index === 0 || index === knots - 1 || index % 2 ? 1 : notch;
    const w = Math.max(width * 0.03, width * envelope(fraction) * lobe);
    return [w, Math.max(w * 0.22, thickness)];
  });
}

// ---- conifer ----------------------------------------------------------------

const CONIFER_STYLES = ["fir", "spruce", "pine", "snowy"] as const;
const coniferPresets = {
  fir: {
    tiers: 7,
    lobes: 9,
    tierLobes: 72,
    base: 0.14,
    top: 0.8,
    taper: 0.88,
    droop: 0.22,
    lift: 0,
    overlap: 1.7,
    needles: "#2f6a3c",
    dark: "#24553a",
    trunk: "#5b3d2a",
  },
  spruce: {
    tiers: 7,
    lobes: 9,
    tierLobes: 66,
    base: 0.1,
    top: 0.82,
    taper: 0.92,
    droop: 0.32,
    lift: 0,
    overlap: 1.9,
    needles: "#2a5c44",
    dark: "#1f4a37",
    trunk: "#4f3626",
  },
  pine: {
    tiers: 4,
    lobes: 7,
    tierLobes: 54,
    base: 0.45,
    top: 0.86,
    taper: 0.55,
    droop: 0.05,
    lift: 0.12,
    overlap: 1.3,
    needles: "#4b7a36",
    dark: "#3b672f",
    trunk: "#7a4e33",
  },
  snowy: {
    tiers: 5,
    lobes: 7,
    tierLobes: 38,
    base: 0.14,
    top: 0.8,
    taper: 0.88,
    droop: 0.24,
    lift: 0,
    overlap: 1.7,
    needles: "#2c5e45",
    dark: "#234d3a",
    trunk: "#56402f",
  },
} satisfies Record<(typeof CONIFER_STYLES)[number], unknown>;

const CONIFER_SIZE: DetailVec3 = [3, 6, 3];
const conifer = defineGenerator({
  id: "conifer",
  version: 1,
  family: "nature",
  summary:
    "evergreen of layered drooping needle tiers with ridged lobes, flared trunk and spire",
  styles: CONIFER_STYLES,
  sizeRange: { min: [0.3, 0.6, 0.3], max: [16, 32, 16] },
  defaultSize: CONIFER_SIZE,
  paramSchema: z.strictObject({
    style: z.enum(CONIFER_STYLES).optional(),
    tiers: countParam(3, 10),
    count: countParam(5, 14),
    ...commonParams,
  }),
  build({ size, params }, rng) {
    const style = params.style ?? "fir";
    const preset = coniferPresets[style];
    const [width, height, depth] = buildSize(size, CONIFER_SIZE);
    const reachMax = Math.min(width, depth) / 2;
    const age = params.age ?? 0.5;
    const density = params.density ?? 0.5;
    const snowy = style === "snowy";
    // Snow doubles each tier's cost, so a snowy tree draws at most 8.
    const tiers = Math.min(params.tiers ?? preset.tiers, snowy ? 8 : 10);
    // Tiers x lobes bounds the triangle count: measured worst cases over
    // extreme boxes cost about 40 (fir), 44 (spruce), 52 (pine) and 76
    // (snowy) triangles per tier-lobe after union seams.
    const lobes = Math.min(
      params.count ??
        clamp(Math.round(preset.lobes + (density - 0.5) * 4), 5, 14),
      Math.max(4, Math.floor(preset.tierLobes / tiers)),
    );

    const b = new DetailRecipeBuilder("conifer");
    const primary = colorFor(params, "primary", preset.needles);
    const needles = b.slot("needles", primary, {
      role: "primary",
      roughness: 0.86,
    });
    const needlesDark = b.slot(
      "needles-dark",
      params.palette?.primary ? shadeColor(primary, 0.8) : preset.dark,
      { roughness: 0.9 },
    );
    const trunk = b.slot("trunk", colorFor(params, "secondary", preset.trunk), {
      role: "secondary",
      roughness: 0.95,
      surface: "deep-grooved-pine-bark",
    });
    const snow = snowy
      ? b.slot("snow", colorFor(params, "accent", "#eef3f6"), {
          role: "accent",
          roughness: 0.7,
          surface: "crusted-snow",
        })
      : undefined;

    const trunkRadius = clamp(
      height * 0.026 * (0.8 + 0.7 * age),
      height * 0.01,
      reachMax * 0.22,
    );
    const firstY = height * preset.base;
    const lastY = height * preset.top;
    const step = tiers > 1 ? (lastY - firstY) / (tiers - 1) : height * 0.2;
    const crown = lastY + step * preset.overlap;
    b.part(
      trunk,
      b.revolve(
        "trunk",
        [
          [0, 0],
          [trunkRadius * 1.8, 0],
          [trunkRadius * 1.25, height * 0.025],
          [trunkRadius, height * 0.08],
          [trunkRadius * 0.6, lerp(firstY, crown, 0.5)],
          [trunkRadius * 0.3, crown],
          [0, crown + height * 0.01],
        ],
        10,
      ),
    );
    for (let tier = 0; tier < tiers; tier += 1) {
      const u = tiers === 1 ? 0 : tier / (tiers - 1);
      const rim = firstY + step * tier + rng.jitter(step * 0.08);
      const radius =
        reachMax * (1 - preset.taper * Math.pow(u, 0.95)) * rng.range(0.93, 1);
      const apex = rim + step * preset.overlap * (1 + 0.25 * (1 - u));
      const options = {
        lobes,
        phase: rng.range(0, TAU),
        apex,
        rim,
        radius: Math.max(radius, trunkRadius * 2.2),
        droop: preset.droop * (0.8 + 0.4 * age),
        lift: preset.lift,
      };
      const skirt = coniferSkirt(rng, options);
      b.part(
        tier % 2 ? needlesDark : needles,
        b.mesh(`tier${tier}`, skirt.mesh.vertices, skirt.mesh.triangles),
      );
      if (snow) {
        // Snow rests on the tier's visible outer band, lifted clear of it
        // and below the tier above, so no boolean union is needed.
        const gap = height * 0.005;
        const depthOfSnow = Math.max(height * 0.006, (apex - rim) * 0.07);
        const lift = (point: DetailVec3): DetailVec3 => [
          point[0],
          point[1] + gap + depthOfSnow,
          point[2],
        ];
        // It covers the upper part of the band; the drooping tips stay green.
        const edge = skirt.middle.map((point, index): DetailVec3 => [
          lerp(point[0], skirt.outer[index][0], 0.6),
          lerp(point[1], skirt.outer[index][1], 0.6),
          lerp(point[2], skirt.outer[index][2], 0.6),
        ]);
        const cap = offsetBand(
          [skirt.middle.map(lift), edge.map(lift)],
          depthOfSnow,
        );
        b.part(snow, b.mesh(`snow${tier}`, cap.vertices, cap.triangles));
      }
    }
    const tipRadius = Math.max(
      trunkRadius * 1.5,
      reachMax * (1 - preset.taper) * 0.5,
    );
    // The spire starts under the crown but always below the tree top.
    const tipBase = Math.min(
      crown - step * 0.4,
      height - Math.max(step * 0.5, height * 0.04),
    );
    b.part(
      needles,
      b.revolve(
        "tip",
        [
          [0, tipBase],
          [tipRadius, tipBase + step * 0.15],
          [tipRadius * 0.4, lerp(tipBase, height, 0.55)],
          [0, height],
        ],
        8,
      ),
    );
    b.anchor("top", [0, height, 0]);
    b.anchor("base", [0, 0, 0]);
    const lean = params.lean ?? 0;
    return b.finish(size, {
      creaseDegrees: 30,
      tilt: lean ? [0, 0, -lean * 0.14] : undefined,
    });
  },
});

// ---- broadleaf ----------------------------------------------------------------

const BROADLEAF_STYLES = ["oak", "maple", "birch", "fruit"] as const;
const broadleafPresets = {
  oak: {
    fork: 0.36,
    limbs: 3,
    clumps: 12,
    canopy: 0.62,
    girth: 0.05,
    foliage: "#4d7a32",
    light: "#6b963c",
    trunk: "#5b4331",
    accent: "#3a2a20",
  },
  maple: {
    fork: 0.4,
    limbs: 3,
    clumps: 11,
    canopy: 0.66,
    girth: 0.042,
    foliage: "#3f7c39",
    light: "#5f9a42",
    trunk: "#5e4636",
    accent: "#3a2a20",
  },
  birch: {
    fork: 0.5,
    limbs: 2,
    clumps: 9,
    canopy: 0.56,
    girth: 0.03,
    foliage: "#7aa645",
    light: "#9dc25a",
    trunk: "#e6e1d6",
    accent: "#2f2b28",
  },
  fruit: {
    fork: 0.38,
    limbs: 3,
    clumps: 10,
    canopy: 0.6,
    girth: 0.045,
    foliage: "#467d36",
    light: "#66993f",
    trunk: "#6a4a36",
    accent: "#d23a2c",
  },
} satisfies Record<(typeof BROADLEAF_STYLES)[number], unknown>;

const BROADLEAF_SIZE: DetailVec3 = [5, 6, 5];
const broadleaf = defineGenerator({
  id: "broadleaf",
  version: 1,
  family: "nature",
  summary:
    "deciduous tree with a forked trunk, roots and faceted canopy clumps",
  styles: BROADLEAF_STYLES,
  sizeRange: { min: [0.4, 0.6, 0.4], max: [24, 30, 24] },
  defaultSize: BROADLEAF_SIZE,
  paramSchema: z.strictObject({
    style: z.enum(BROADLEAF_STYLES).optional(),
    count: countParam(8, 12),
    ...commonParams,
  }),
  build({ size, params }, rng) {
    const style = params.style ?? "oak";
    const preset = broadleafPresets[style];
    const [width, height, depth] = buildSize(size, BROADLEAF_SIZE);
    const age = params.age ?? 0.5;
    const density = params.density ?? 0.5;
    const lean = params.lean ?? 0;
    const clumps =
      params.count ??
      clamp(Math.round(preset.clumps + (density - 0.5) * 4), 8, 12);

    const b = new DetailRecipeBuilder("broadleaf");
    const primary = colorFor(params, "primary", preset.foliage);
    const foliage = b.slot("foliage", primary, {
      role: "primary",
      roughness: 0.85,
      surface: "velvety-moss-cushions",
    });
    const foliageLight = b.slot(
      "foliage-light",
      params.palette?.primary
        ? mixColor(primary, "#e8f0a0", 0.25)
        : preset.light,
      { roughness: 0.85 },
    );
    const trunk = b.slot("trunk", colorFor(params, "secondary", preset.trunk), {
      role: "secondary",
      roughness: 0.95,
      surface: "silvered-bark",
    });
    const accent =
      style === "birch" || style === "fruit"
        ? b.slot("accent", colorFor(params, "accent", preset.accent), {
            role: "accent",
            roughness: style === "fruit" ? 0.45 : 0.9,
          })
        : undefined;

    const canopyHalf = (height * preset.canopy) / 2;
    const canopyY = height - canopyHalf;
    const radiusX = (width / 2) * 0.72;
    const radiusZ = (depth / 2) * 0.72;
    const clumpRadius = Math.min(
      ((radiusX + radiusZ) / 2) * (0.62 - clumps * 0.015),
      canopyHalf * 0.75,
    );
    const girth = clamp(
      height * preset.girth * (0.75 + 0.6 * age),
      height * 0.015,
      Math.min(width, depth) * 0.12,
    );
    const lx = lean * width * 0.12;
    const forkY = height * preset.fork;
    const fork: DetailVec3 = [lx, forkY, rng.jitter(girth * 0.5)];

    // Trunk with a flared base; roots spread from it.
    b.part(
      trunk,
      b.sweep(
        "trunk",
        [
          [0, 0, 0],
          [
            lx * 0.2 + rng.jitter(girth * 0.3),
            forkY * 0.35,
            rng.jitter(girth * 0.3),
          ],
          [
            lx * 0.6 + rng.jitter(girth * 0.3),
            forkY * 0.72,
            rng.jitter(girth * 0.3),
          ],
          fork,
        ],
        [
          [girth * 3.2, girth * 3.2],
          [girth * 2.1, girth * 2.1],
          [girth * 1.9, girth * 1.9],
          [girth * 1.7, girth * 1.7],
        ],
        { segments: 8, samplesPerSpan: 2 },
      ),
    );
    const rootLength = girth * 3.4;
    const root = b.sweep(
      "root",
      [
        [0, girth * 0.9, 0],
        [rootLength * 0.55, girth * 0.45, 0],
        [rootLength, girth * 0.16, 0],
      ],
      [
        [girth * 1.1, girth * 1.3],
        [girth * 0.7, girth * 0.7],
        [girth * 0.3, girth * 0.3],
      ],
      { segments: 8 },
    );
    const roots = 4;
    b.part(
      trunk,
      b.instances(
        root,
        Array.from({ length: roots }, (_, index) => ({
          rotation: [
            0,
            -(index / roots) * TAU - rng.range(0, 1.2),
            0,
          ] as DetailVec3,
          scale: [rng.range(0.8, 1.15), 1, 1] as DetailVec3,
        })),
      ),
    );

    // Clump centres spread over the canopy ellipsoid, highest first.
    const centers: DetailVec3[] = [];
    const turn = rng.range(0, TAU);
    for (let index = 0; index < clumps; index += 1) {
      if (index === 0) {
        centers.push([lx, canopyY + canopyHalf * 0.35, 0]);
        continue;
      }
      const t = (index - 0.5) / (clumps - 1);
      const yNorm = 0.75 - 1.25 * t;
      const ring = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
      const angle = turn + index * GOLDEN_ANGLE;
      const reach = rng.range(0.72, 0.92);
      centers.push([
        lx + Math.cos(angle) * radiusX * ring * reach,
        canopyY + yNorm * canopyHalf * 0.62,
        Math.sin(angle) * radiusZ * ring * reach,
      ]);
    }
    // Limbs from the fork into the largest low clumps, plus a leader.
    const limbs = clamp(preset.limbs + (age > 0.7 ? 1 : 0), 2, 4);
    const targets = [
      0,
      ...centers
        .slice(1)
        .map((_, i) => i + 1)
        .filter((i) => i > clumps / 3)
        .slice(0, limbs),
    ];
    targets.forEach((target, index) => {
      const end = centers[target];
      const mid: DetailVec3 = [
        lerp(fork[0], end[0], 0.45),
        lerp(fork[1], end[1], 0.6) + girth,
        lerp(fork[2], end[2], 0.45),
      ];
      b.part(
        trunk,
        b.sweep(
          `limb${index}`,
          [
            [fork[0], fork[1] - girth * 1.5, fork[2]],
            mid,
            [
              lerp(mid[0], end[0], 0.8),
              lerp(mid[1], end[1], 0.8),
              lerp(mid[2], end[2], 0.8),
            ],
          ],
          [
            [girth * 1.35, girth * 1.35],
            [girth * 0.95, girth * 0.95],
            [girth * 0.5, girth * 0.5],
          ],
          { segments: 8, samplesPerSpan: 2 },
        ),
      );
    });

    const clumpMesh = lumpyBlob(rng, 1, {
      lumps: 4,
      lumpHeight: 0.18,
      jitter: 0.1,
    });
    const clump = b.mesh("clump", clumpMesh.vertices, clumpMesh.triangles);
    const tuftMesh = lumpyBlob(rng, 0, {
      lumps: 2,
      lumpHeight: 0.1,
      jitter: 0.12,
    });
    const tuft = b.mesh("tuft", tuftMesh.vertices, tuftMesh.triangles);
    const dark: DetailTransform[] = [];
    const light: DetailTransform[] = [];
    centers.forEach((center, index) => {
      const scale =
        clumpRadius * rng.range(0.85, 1.12) * (index === 0 ? 1.08 : 1);
      (index % 3 === 1 ? light : dark).push({
        position: center,
        rotation: [rng.range(0, 1), rng.range(0, TAU), rng.range(0, 1)],
        scale: [
          scale,
          scale * rng.range(0.78, 0.92),
          scale * rng.range(0.92, 1.08),
        ],
      });
    });
    b.part(foliage, b.instances(clump, dark, "clumps"));
    b.part(foliageLight, b.instances(clump, light, "clumps-light"));
    // Small tufts break the outline of the clumps; a dense canopy has
    // fewer, keeping the tree within 3,500 triangles.
    const tufts = centers
      .slice(0, Math.min(clumps, 20 - clumps))
      .map((center, index) => {
        const angle = turn + index * 2.4 + rng.range(-0.4, 0.4);
        const up = rng.range(0.15, 0.7);
        const out = Math.sqrt(1 - up * up);
        const distance = clumpRadius * 0.9;
        const scale = clumpRadius * rng.range(0.38, 0.5);
        return {
          position: [
            center[0] + Math.cos(angle) * out * distance,
            center[1] + up * distance * 0.8,
            center[2] + Math.sin(angle) * out * distance,
          ] as DetailVec3,
          rotation: [rng.range(0, TAU), rng.range(0, TAU), 0] as DetailVec3,
          scale: [scale, scale, scale] as DetailVec3,
        };
      });
    b.part(foliageLight, b.instances(tuft, tufts, "tufts"));

    if (accent && style === "fruit") {
      // Fruit hangs on the outer hull of the canopy, never inside a clump.
      const fruitRadius = clumpRadius * 0.16;
      const placements = hullAccents(
        rng,
        clumpMesh,
        [...dark, ...light],
        [lx, canopyY, 0],
        8,
        {
          lift: fruitRadius * 0.45,
          spacing: fruitRadius * 3,
          minUp: -0.75,
        },
      );
      if (placements.length >= MIN_VISIBLE_ACCENTS) {
        const fruitMesh = icosphere(0);
        const fruit = b.mesh("fruit", fruitMesh.vertices, fruitMesh.triangles);
        b.part(
          accent,
          b.instances(
            fruit,
            placements.map((position) => ({
              position,
              scale: [fruitRadius, fruitRadius * 1.05, fruitRadius],
            })),
            "fruits",
          ),
        );
      }
    }
    if (accent && style === "birch") {
      const mark = b.box("mark", [girth * 1.1, girth * 0.22, girth * 0.5]);
      const marks: DetailTransform[] = [];
      for (let index = 0; index < 10; index += 1) {
        const t = rng.range(0.12, 0.95);
        const angle = rng.range(0, TAU);
        const radius = girth * lerp(1.0, 0.85, t) * 0.95;
        marks.push({
          position: [
            lx * 0.6 * t + Math.cos(angle) * radius,
            forkY * t,
            Math.sin(angle) * radius,
          ],
          rotation: [0, -angle + Math.PI / 2, rng.jitter(0.15)],
          scale: [rng.range(0.7, 1.3), 1, 1],
        });
      }
      b.part(accent, b.instances(mark, marks, "marks"));
    }
    b.anchor("top", [lx, height, 0]);
    b.anchor("fork", fork);
    return b.finish(size, { creaseDegrees: 18 });
  },
});

// ---- bush ----------------------------------------------------------------------

const BUSH_STYLES = ["round", "berry", "flowering", "hedge"] as const;

const BUSH_SIZE: DetailVec3 = [1.4, 1, 1.4];
const bush = defineGenerator({
  id: "bush",
  version: 1,
  family: "nature",
  summary:
    "leafy shrub of faceted clumps, with berries or flowers, or a trimmed hedge",
  styles: BUSH_STYLES,
  sizeRange: { min: [0.15, 0.12, 0.15], max: [12, 4, 12] },
  defaultSize: BUSH_SIZE,
  paramSchema: z.strictObject({
    style: z.enum(BUSH_STYLES).optional(),
    count: countParam(4, 10),
    ...commonParams,
  }),
  build({ size, params }, rng) {
    const style = params.style ?? "round";
    const [width, height, depth] = buildSize(size, BUSH_SIZE);
    const density = params.density ?? 0.5;
    const hedge = style === "hedge";
    const accented = style === "berry" || style === "flowering";
    // Clumps cost 80 triangles and accents 20, before union seams. Keep
    // the bush within 1,200: berries and blossoms leave room for 8 clumps.
    const clumps = Math.min(
      accented ? 8 : 10,
      params.count ??
        clamp(Math.round((hedge ? 9 : 7) + (density - 0.5) * 4), 4, 10),
    );
    const b = new DetailRecipeBuilder("bush");
    const primary = colorFor(params, "primary", hedge ? "#3f6f34" : "#4b7d38");
    const foliage = b.slot("foliage", primary, {
      role: "primary",
      roughness: 0.88,
      surface: "velvety-moss-cushions",
    });
    const foliageLight = b.slot(
      "foliage-light",
      colorFor(params, "secondary", mixColor(primary, "#d8e890", 0.22)),
      { role: "secondary", roughness: 0.88 },
    );
    const accentColor =
      style === "flowering"
        ? "#f2a6c8"
        : style === "berry"
          ? "#b8243a"
          : "#f4f1e6";
    const accent =
      style === "berry" || style === "flowering"
        ? b.slot("accent", colorFor(params, "accent", accentColor), {
            role: "accent",
            roughness: style === "berry" ? 0.35 : 0.7,
          })
        : undefined;

    const centers: { at: DetailVec3; radius: number }[] = [];
    if (hedge) {
      // A leafy block: a subdivided rounded box with faceted lumps, plus
      // small tufts along the top for a clipped-but-alive silhouette.
      const area = 2 * (width * height + width * depth + height * depth);
      const cell = Math.sqrt(area / 240);
      const cells: [number, number, number] = [
        clamp(Math.round(width / cell), 2, 18),
        clamp(Math.round(height / cell), 2, 10),
        clamp(Math.round(depth / cell), 2, 18),
      ];
      const block = lumpyBox(rng, cells, 0.035);
      const core = b.mesh("hedge-block", block.vertices, block.triangles);
      b.part(
        foliage,
        b.transform(
          core,
          {
            position: [0, height * 0.46, 0],
            scale: [width * 0.49, height * 0.46, depth * 0.49],
          },
          "hedge-at",
        ),
      );
      const long = width >= depth ? 0 : 2;
      const span = long === 0 ? width : depth;
      const across = long === 0 ? depth : width;
      const tuftMesh = lumpyBlob(rng, 0, { lumps: 2, jitter: 0.1 });
      const tuft = b.mesh("tuft", tuftMesh.vertices, tuftMesh.triangles);
      const radius = Math.min(
        across * 0.2,
        height * 0.18,
        (span / clumps) * 0.6,
      );
      const tufts: DetailTransform[] = [];
      for (let index = 0; index < clumps; index += 1) {
        const t = (index + 0.5) / clumps - 0.5;
        const at: DetailVec3 = [0, height * 0.9, 0];
        at[long] = t * (span - radius * 2) + rng.jitter(radius * 0.4);
        at[2 - long] = rng.jitter(across * 0.25);
        const scale = radius * rng.range(0.85, 1.15);
        tufts.push({
          position: at,
          rotation: [rng.range(0, TAU), rng.range(0, TAU), 0],
          scale: [scale, scale * 0.8, scale],
        });
      }
      b.part(foliageLight, b.instances(tuft, tufts, "tufts"));
      return b.finish(size, { creaseDegrees: 18 });
    } else {
      const rx = width / 2;
      const rz = depth / 2;
      const radius = Math.min(rx, rz, height * 0.62) * (0.72 - clumps * 0.018);
      const turn = rng.range(0, TAU);
      for (let index = 0; index < clumps; index += 1) {
        if (index === 0) {
          centers.push({
            at: [0, height - radius * 1.05, 0],
            radius: radius * 1.1,
          });
          continue;
        }
        const angle = turn + index * GOLDEN_ANGLE;
        const ring = index / clumps;
        const spread = lerp(0.35, 0.95, Math.sqrt(ring));
        centers.push({
          at: [
            Math.cos(angle) * (rx - radius) * spread,
            radius * rng.range(0.75, 0.95) +
              (height - 2 * radius) * (1 - ring) * 0.6,
            Math.sin(angle) * (rz - radius) * spread,
          ],
          radius: radius * rng.range(0.85, 1.08),
        });
      }
    }
    const clumpMesh = lumpyBlob(rng, 1, {
      lumps: 4,
      lumpHeight: 0.16,
      jitter: 0.09,
    });
    const clump = b.mesh("clump", clumpMesh.vertices, clumpMesh.triangles);
    const dark: DetailTransform[] = [];
    const light: DetailTransform[] = [];
    centers.forEach(({ at, radius }, index) => {
      (index % 3 === 2 ? light : dark).push({
        position: at,
        rotation: [rng.range(0, 1), rng.range(0, TAU), rng.range(0, 1)],
        scale: [
          radius * rng.range(1.0, 1.12),
          radius * rng.range(0.82, 0.95),
          radius,
        ],
      });
    });
    b.part(foliage, b.instances(clump, dark, "clumps"));
    if (light.length)
      b.part(foliageLight, b.instances(clump, light, "clumps-light"));
    if (accent) {
      const dot =
        style === "berry" ? icosphere(0) : lumpyBlob(rng, 0, { jitter: 0.05 });
      // Clumps cost about 112 triangles with their seams, and a visible
      // accent about 31; keep the bush within 1,200 even in a flat box.
      const total = clamp(Math.floor((1000 - clumps * 112) / 31), 3, 8);
      const mean =
        centers.reduce((sum, { radius }) => sum + radius, 0) / centers.length;
      const dotSize = mean * (style === "berry" ? 0.12 : 0.17);
      // Berries and blossoms sit on the outer hull, never inside a clump.
      const positions = hullAccents(
        rng,
        clumpMesh,
        [...dark, ...light],
        [0, height * 0.45, 0],
        total,
        { lift: dotSize * 0.4, spacing: dotSize * 2.6, minUp: -0.15 },
      );
      if (positions.length >= MIN_VISIBLE_ACCENTS) {
        const dotNode = b.mesh(
          style === "berry" ? "berry" : "blossom",
          dot.vertices,
          dot.triangles,
        );
        b.part(
          accent,
          b.instances(
            dotNode,
            positions.map((position) => ({
              position,
              rotation: [rng.range(0, 1), rng.range(0, TAU), 0],
              scale: [
                dotSize,
                style === "berry" ? dotSize : dotSize * 0.55,
                dotSize,
              ],
            })),
            style === "berry" ? "berries" : "blossoms",
          ),
        );
      }
    }
    return b.finish(size, { creaseDegrees: 18 });
  },
});

// ---- rock ------------------------------------------------------------------------

const ROCK_STYLES = ["boulder", "slab", "spire", "cluster"] as const;

const ROCK_SIZE: DetailVec3 = [1.4, 0.9, 1.1];
const rock = defineGenerator({
  id: "rock",
  version: 1,
  family: "nature",
  summary:
    "faceted stone: boulder, flat slab, tall spire or a cluster of rocks",
  styles: ROCK_STYLES,
  sizeRange: { min: [0.08, 0.05, 0.08], max: [30, 30, 30] },
  defaultSize: ROCK_SIZE,
  paramSchema: z.strictObject({
    style: z.enum(ROCK_STYLES).optional(),
    count: countParam(2, 4),
    ...commonParams,
  }),
  build({ size, params }, rng) {
    const style = params.style ?? "boulder";
    const [width, height, depth] = buildSize(size, ROCK_SIZE);
    const age = params.age ?? 0.5;
    const b = new DetailRecipeBuilder("rock");
    const primary = colorFor(params, "primary", "#8a8478");
    const stone = b.slot("rock", primary, {
      role: "primary",
      roughness: 0.92,
      surface: "lichen-covered-granite",
    });
    const roughness = lerp(0.06, 0.12, age);
    const shape = (detail: 1 | 2, kind: (typeof ROCK_STYLES)[number]) => {
      let mesh = lumpyBlob(rng, detail, {
        lumps: 6,
        lumpHeight: 0.22,
        jitter: roughness,
      });
      if (kind === "slab")
        mesh = mapMesh(mesh, ([x, y, z]) => [
          x,
          y > 0.35 ? 0.35 + (y - 0.35) * 0.3 : y,
          z,
        ]);
      if (kind === "spire")
        mesh = mapMesh(mesh, ([x, y, z]) => {
          const taper = lerp(1, 0.35, (y + 1) / 2);
          return [x * taper, y, z * taper];
        });
      return flattenBelow(mesh, kind === "spire" ? -0.7 : -0.45, 0.1);
    };
    if (style === "cluster") {
      const count = params.count ?? 3;
      // Rocks stand apart on their footprints, so no union seams are
      // added: 320 + 80 per small rock, 80 + 80 each for four rocks.
      const big = shape(count > 3 ? 1 : 2, "boulder");
      const main = b.mesh("rock-main", big.vertices, big.triangles);
      const lowest = (mesh: DetailMesh) =>
        Math.min(...mesh.vertices.map((vertex) => vertex[1]));
      const mainTransform: DetailTransform = {
        position: [-width * 0.12, -lowest(big) * height * 0.62, 0],
        scale: [width * 0.36, height * 0.62, depth * 0.38],
      };
      b.part(stone, b.transform(main, mainTransform));
      const darkStone = b.slot(
        "rock-dark",
        colorFor(params, "secondary", shadeColor(primary, 0.82)),
        {
          role: "secondary",
          roughness: 0.94,
          surface: "deep-gray-mica-schist",
        },
      );
      const small = shape(1, "boulder");
      const pebble = b.mesh("rock-small", small.vertices, small.triangles);
      const placed = [
        footprint(
          big.vertices.map((vertex) => applyTransform(vertex, mainTransform)),
        ),
      ];
      const gap = Math.min(width, depth) * 0.008;
      const placements: DetailTransform[] = [];
      for (let index = 0; index < count; index += 1) {
        const angle = -0.6 + (index * TAU * 0.62) / count + rng.jitter(0.25);
        const scale = rng.range(0.2, 0.32);
        const spin = rng.range(0, TAU);
        for (let step = 0; step < 80; step += 1) {
          const reach = 0.12 + step * 0.012;
          const transform: DetailTransform = {
            position: [
              -width * 0.12 + Math.cos(angle) * width * reach,
              -lowest(small) * height * scale,
              Math.sin(angle) * depth * reach,
            ],
            rotation: [0, spin, 0],
            scale: [width * scale * 0.7, height * scale, depth * scale * 0.7],
          };
          const shape = footprint(
            small.vertices.map((vertex) => applyTransform(vertex, transform)),
          );
          if (placed.every((other) => footprintsApart(shape, other, gap))) {
            placed.push(shape);
            placements.push(transform);
            break;
          }
        }
      }
      b.part(darkStone, b.instances(pebble, placements, "rocks-small"));
    } else {
      const mesh = shape(2, style);
      const node = b.mesh("rock", mesh.vertices, mesh.triangles);
      b.part(
        stone,
        b.transform(node, {
          scale: [
            width / 2,
            style === "spire" ? height / 1.7 : height / 1.45,
            depth / 2,
          ],
        }),
      );
    }
    return b.finish(size, { creaseDegrees: 0.5 });
  },
});

// ---- crystal cluster --------------------------------------------------------------

const CRYSTAL_STYLES = ["cluster", "spire", "ring"] as const;

const CRYSTAL_SIZE: DetailVec3 = [1, 1.2, 1];
const crystalCluster = defineGenerator({
  id: "crystal-cluster",
  version: 1,
  family: "nature",
  summary: "pointed hexagonal crystals growing from a rock base",
  styles: CRYSTAL_STYLES,
  sizeRange: { min: [0.08, 0.08, 0.08], max: [10, 12, 10] },
  defaultSize: CRYSTAL_SIZE,
  paramSchema: z.strictObject({
    style: z.enum(CRYSTAL_STYLES).optional(),
    count: countParam(3, 7),
    ...commonParams,
  }),
  build({ size, params }, rng) {
    const style = params.style ?? "cluster";
    const [width, height, depth] = buildSize(size, CRYSTAL_SIZE);
    const count = params.count ?? (style === "spire" ? 6 : 7);
    const b = new DetailRecipeBuilder("crystal-cluster");
    const primary = colorFor(params, "primary", "#78c8e4");
    const crystal = b.slot("crystal", primary, {
      role: "primary",
      roughness: 0.18,
      metalness: 0.05,
      surface: "frosted-amethyst-crystal",
    });
    const crystalLight = b.slot(
      "crystal-light",
      colorFor(params, "secondary", mixColor(primary, "#ffffff", 0.38)),
      { role: "secondary", roughness: 0.12, metalness: 0.05 },
    );
    const base = b.slot("base", colorFor(params, "accent", "#5d5a66"), {
      role: "accent",
      roughness: 0.92,
      surface: "deep-gray-mica-schist",
    });
    const baseHeight = height * (style === "ring" ? 0.2 : 0.16);
    const baseMesh = flattenBelow(
      lumpyBlob(rng, 1, { lumps: 4, lumpHeight: 0.15, jitter: 0.08 }),
      -0.1,
      0.05,
    );
    const baseNode = b.mesh("base-rock", baseMesh.vertices, baseMesh.triangles);
    b.part(
      base,
      b.transform(baseNode, {
        position: [0, baseHeight * 0.1, 0],
        scale: [width * 0.4, baseHeight, depth * 0.4],
      }),
    );
    const tall = crystalPrism(6, 0.45, rng);
    const stout = crystalPrism(6, 0.3, rng);
    const tallNode = b.mesh("crystal-tall", tall.vertices, tall.triangles);
    const stoutNode = b.mesh("crystal-stout", stout.vertices, stout.triangles);
    const tallSet: DetailTransform[] = [];
    const stoutSet: DetailTransform[] = [];
    const reachX = width * 0.45;
    const reachZ = depth * 0.45;
    const turn = rng.range(0, TAU);
    for (let index = 0; index < count; index += 1) {
      const lead = index === 0;
      const angle = turn + index * GOLDEN_ANGLE + rng.jitter(0.3);
      let radial: number;
      let tilt: number;
      let length: number;
      if (style === "ring") {
        radial = rng.range(0.45, 0.6);
        tilt = rng.range(0.35, 0.65);
        length = height * rng.range(0.55, 0.85);
      } else if (style === "spire") {
        radial = lead ? 0 : rng.range(0.3, 0.55);
        tilt = lead ? rng.range(0, 0.06) : rng.range(0.35, 0.7);
        length = lead ? height * 0.98 : height * rng.range(0.28, 0.45);
      } else {
        radial = lead
          ? rng.range(0, 0.08)
          : rng.range(0.15, 0.5) * Math.sqrt(index / count);
        tilt = lead ? rng.range(0, 0.12) : radial * 1.3 + rng.range(0.05, 0.25);
        length = lead ? height * 0.95 : height * rng.range(0.4, 0.78);
      }
      const radius =
        Math.min(width, depth) * (lead ? 0.11 : rng.range(0.06, 0.09));
      const position: DetailVec3 = [
        Math.cos(angle) * reachX * radial,
        baseHeight * 0.4,
        Math.sin(angle) * reachZ * radial,
      ];
      const tip = lead || index % 2 === 0 ? 1.45 : 1.3;
      (index % 2 === 0 ? tallSet : stoutSet).push({
        position,
        rotation: tiltToward(angle, tilt, rng.range(0, TAU)),
        scale: [radius, length / tip, radius],
      });
    }
    b.part(crystal, b.instances(tallNode, tallSet, "crystals"));
    if (stoutSet.length)
      b.part(crystalLight, b.instances(stoutNode, stoutSet, "crystals-light"));
    return b.finish(size, { creaseDegrees: 0.5 });
  },
});

// ---- mushroom ------------------------------------------------------------------------

const MUSHROOM_STYLES = ["toadstool", "porcini", "bell", "cluster"] as const;
const mushroomPresets = {
  toadstool: {
    cap: "#c8322b",
    stem: "#f1ead8",
    gills: "#efe4cc",
    spots: "#fbf6ea",
    capHeight: 0.42,
    capWidth: 1,
    stemWidth: 0.16,
    flat: 0.75,
  },
  porcini: {
    cap: "#8a5a34",
    stem: "#e2d2b0",
    gills: "#d9c48e",
    spots: "#fbf6ea",
    capHeight: 0.4,
    capWidth: 1,
    stemWidth: 0.26,
    flat: 0.62,
  },
  bell: {
    cap: "#b7956a",
    stem: "#eee6d4",
    gills: "#d8cbb0",
    spots: "#fbf6ea",
    capHeight: 0.55,
    capWidth: 0.85,
    stemWidth: 0.12,
    flat: 1.25,
  },
  cluster: {
    cap: "#c08a52",
    stem: "#efe5d0",
    gills: "#e3d2b0",
    spots: "#fbf6ea",
    capHeight: 0.42,
    capWidth: 1,
    stemWidth: 0.15,
    flat: 0.8,
  },
} satisfies Record<(typeof MUSHROOM_STYLES)[number], unknown>;

/**
 * Revolve profiles for one mushroom whose cap spans radius 1 and top at
 * y = 1. `domeSteps` profile points shape the dome between top and rim.
 */
function mushroomProfiles(
  preset: (typeof mushroomPresets)[keyof typeof mushroomPresets],
  porcini: boolean,
  domeSteps: number,
) {
  const capBottom = 1 - preset.capHeight;
  const rim = capBottom + preset.capHeight * 0.12;
  const cap: [number, number][] = [[0, 1]];
  for (let step = 1; step <= domeSteps; step += 1) {
    const theta = (step / domeSteps) * (Math.PI / 2);
    cap.push([
      Math.sin(theta) * preset.capWidth,
      rim + (1 - rim) * Math.pow(Math.cos(theta), preset.flat),
    ]);
  }
  cap.push([preset.capWidth * 0.94, capBottom]);
  cap.push([preset.capWidth * 0.3, capBottom + preset.capHeight * 0.08]);
  cap.push([0, capBottom + preset.capHeight * 0.1]);
  const stem = preset.stemWidth;
  const stemTop = capBottom + preset.capHeight * 0.06;
  const stemProfile: [number, number][] = porcini
    ? [
        [0, 0],
        [stem * 1.2, 0],
        [stem * 1.5, stemTop * 0.25],
        [stem * 1.1, stemTop * 0.65],
        [stem * 0.85, stemTop],
        [0, stemTop],
      ]
    : [
        [0, 0],
        [stem * 1.35, 0],
        [stem * 1.05, stemTop * 0.12],
        [stem * 0.88, stemTop * 0.6],
        [stem * 0.95, stemTop],
        [0, stemTop],
      ];
  // A thin wedge under the cap: cheap, so the cap can be finely revolved.
  const gills: [number, number][] = [
    [stem * 0.7, capBottom - preset.capHeight * 0.02],
    [preset.capWidth * 0.9, capBottom + preset.capHeight * 0.03],
    [stem * 0.7, capBottom + preset.capHeight * 0.09],
  ];
  return { cap, stem: stemProfile, gills, capBottom, rim };
}

const MUSHROOM_SIZE: DetailVec3 = [0.5, 0.6, 0.5];
const mushroom = defineGenerator({
  id: "mushroom",
  version: 1,
  family: "nature",
  summary:
    "mushroom with domed cap, gills and stem; spotted toadstool or a cluster",
  styles: MUSHROOM_STYLES,
  sizeRange: { min: [0.05, 0.05, 0.05], max: [6, 8, 6] },
  defaultSize: MUSHROOM_SIZE,
  paramSchema: z.strictObject({
    style: z.enum(MUSHROOM_STYLES).optional(),
    count: countParam(2, 4),
    ...commonParams,
  }),
  build({ size, params }, rng) {
    const style = params.style ?? "toadstool";
    const preset = mushroomPresets[style];
    const [width, height, depth] = buildSize(size, MUSHROOM_SIZE);
    const b = new DetailRecipeBuilder("mushroom");
    const cap = b.slot("cap", colorFor(params, "primary", preset.cap), {
      role: "primary",
      roughness: 0.55,
    });
    const stem = b.slot("stem", colorFor(params, "secondary", preset.stem), {
      role: "secondary",
      roughness: 0.8,
    });
    const gillSlot = b.slot("gills", preset.gills, { roughness: 0.85 });
    const cluster = style === "cluster";
    // A single cap is the whole silhouette: a finely revolved dome (14
    // triangles per segment) reads smooth instead of banded. A cluster
    // shares the budget between its caps.
    const profiles = mushroomProfiles(
      preset,
      style === "porcini",
      cluster ? 4 : 5,
    );
    const count = cluster ? (params.count ?? 3) : 1;
    // About 18 triangles per segment for a cluster cap and stem pair.
    const segments = cluster ? clamp(Math.floor(600 / count / 18), 8, 16) : 20;
    const capNode = b.revolve("cap", profiles.cap, segments);
    const stemNode = b.revolve("stem", profiles.stem, cluster ? segments : 12);
    const gillNode = cluster
      ? undefined
      : b.revolve("gills", profiles.gills, 12);
    // Unit mushroom: cap radius 1, height 1. Place copies at the request.
    const units: DetailTransform[] = [];
    if (cluster) {
      const turn = rng.range(0, TAU);
      for (let index = 0; index < count; index += 1) {
        const lead = index === 0;
        const share = lead ? 1 : rng.range(0.5, 0.78);
        const unitHeight = height * share;
        const capRadius =
          Math.min(width, depth) * (lead ? 0.3 : 0.22 * share + 0.05);
        const angle = turn + (index * TAU) / Math.max(1, count - 1);
        const offset = lead ? 0 : Math.min(width, depth) * rng.range(0.22, 0.3);
        units.push({
          position: [Math.cos(angle) * offset, 0, Math.sin(angle) * offset],
          rotation: lead
            ? [0, rng.range(0, TAU), 0]
            : tiltToward(angle, rng.range(0.12, 0.3)),
          scale: [capRadius, unitHeight, capRadius],
        });
      }
      b.part(cap, b.instances(capNode, units, "caps"));
      b.part(stem, b.instances(stemNode, units, "stems"));
    } else {
      const lean = (params.lean ?? 0) * 0.18;
      const unit: DetailTransform = {
        rotation: [0, rng.range(0, TAU), lean],
        scale: [width / 2, height, depth / 2],
      };
      b.part(cap, b.transform(capNode, unit, "cap-at"));
      b.part(stem, b.transform(stemNode, unit, "stem-at"));
      b.part(gillSlot, b.transform(gillNode!, unit, "gills-at"));
      if (style === "toadstool") {
        const spots = b.slot(
          "spots",
          colorFor(params, "accent", preset.spots),
          {
            role: "accent",
            roughness: 0.7,
          },
        );
        const spotMesh = lumpyBlob(rng, 0, { lumps: 1, jitter: 0.06 });
        const spotNode = b.mesh("spot", spotMesh.vertices, spotMesh.triangles);
        const placements: DetailTransform[] = [];
        const total = 6;
        const turn = rng.range(0, TAU);
        for (let index = 0; index < total; index += 1) {
          const theta = lerp(0.12, 1.15, Math.sqrt((index + 0.5) / total));
          const angle = turn + index * GOLDEN_ANGLE;
          const r = Math.sin(theta) * preset.capWidth;
          const y =
            profiles.rim +
            (1 - profiles.rim) * Math.pow(Math.cos(theta), preset.flat);
          const spot = rng.range(0.09, 0.15);
          const local: DetailVec3 = [
            r * Math.cos(angle) * 0.985,
            y - 0.012,
            r * Math.sin(angle) * 0.985,
          ];
          const tilt = theta * 0.9;
          const normal = applyTransform(
            [
              Math.sin(tilt) * Math.cos(angle),
              Math.cos(tilt),
              Math.sin(tilt) * Math.sin(angle),
            ],
            { rotation: unit.rotation },
          );
          placements.push({
            position: applyTransform(local, unit),
            rotation: tiltToward(
              Math.atan2(normal[2], normal[0]),
              Math.acos(clamp(normal[1], -1, 1)),
              rng.range(0, TAU),
            ),
            scale: [
              spot * width * 0.5,
              spot * height * 0.22,
              spot * depth * 0.5,
            ],
          });
        }
        b.part(spots, b.instances(spotNode, placements, "spots"));
      }
    }
    return b.finish(size);
  },
});

// ---- plant ------------------------------------------------------------------------------

const PLANT_STYLES = ["fern", "flower", "reeds", "lily"] as const;
/** Fronds, flowers, blades and pads each style accepts. */
const PLANT_COUNTS = {
  fern: [3, 10],
  flower: [1, 4],
  reeds: [4, 18],
  lily: [1, 8],
} satisfies Record<(typeof PLANT_STYLES)[number], [number, number]>;

const PLANT_SIZE: DetailVec3 = [0.8, 0.7, 0.8];
const plant = defineGenerator({
  id: "plant",
  version: 1,
  family: "nature",
  summary:
    "small plant: arching fern fronds, petalled flowers, reeds with cattails or lily pads",
  styles: PLANT_STYLES,
  sizeRange: { min: [0.06, 0.05, 0.06], max: [6, 6, 6] },
  defaultSize: PLANT_SIZE,
  paramSchema: z
    .strictObject({
      style: z.enum(PLANT_STYLES).optional(),
      count: countParam(1, 18),
      ...commonParams,
    })
    .superRefine(({ style = "fern", count }, context) => {
      const [min, max] = PLANT_COUNTS[style];
      if (count !== undefined && (count < min || count > max))
        context.addIssue({
          code: "custom",
          path: ["count"],
          message: `A ${style} plant takes count ${min}-${max}.`,
        });
    }),
  build({ size, params }, rng) {
    const style = params.style ?? "fern";
    const [width, height, depth] = buildSize(size, PLANT_SIZE);
    const b = new DetailRecipeBuilder("plant");
    const radius = Math.min(width, depth) / 2;
    if (style === "fern") {
      const leaf = b.slot("frond", colorFor(params, "primary", "#4f8a3a"), {
        role: "primary",
        roughness: 0.8,
        surface: "waxed-tropical-leaf",
      });
      const leafDark = b.slot(
        "frond-dark",
        colorFor(params, "secondary", "#3d7230"),
        { role: "secondary", roughness: 0.85 },
      );
      const fronds = clamp(params.count ?? 7, 3, 10);
      const knots = clamp(Math.floor(1200 / fronds / 8), 9, 25) | 1;
      const length = Math.hypot(radius, height) * 0.95;
      const steepest = clamp(Math.atan2(height * 1.25, radius), 0.2, 1.3);
      const path: DetailVec3[] = Array.from({ length: knots }, (_, index) => {
        const s = index / (knots - 1);
        return [length * s, length * (0.5 * s - 0.62 * s * s), 0];
      });
      // Narrow enough that neighbouring fronds do not touch, so no union.
      const frondWidth =
        length * Math.min(0.36, 0.84 * Math.sin(Math.PI / fronds));
      const stipe = Math.max(0.027 / Math.sin(Math.PI / fronds), 0.06) * length;
      const frond = b.sweep(
        "frond",
        path,
        serratedProfiles(
          knots,
          frondWidth,
          (s) =>
            s < 0.22
              ? 0.1
              : Math.min(1, (s - 0.22) * 5) * Math.pow(1 - s, 0.5) * 1.05 +
                0.04,
          0.28,
          Math.max(length * 0.012, 0.002),
        ),
        { polygon: DIAMOND, widthDirection: [0, 0, 1] },
      );
      const placements = Array.from({ length: fronds }, (_, index) => {
        const angle = (index / fronds) * TAU + rng.jitter(0.12);
        const pitch = steepest * rng.range(0.6, 1);
        const scale = rng.range(0.8, 1.05);
        return {
          position: [
            Math.cos(angle) * stipe,
            length * 0.02,
            Math.sin(angle) * stipe,
          ] as DetailVec3,
          rotation: headingPitch(angle, pitch, rng.jitter(0.12)),
          scale: [scale, scale, scale] as DetailVec3,
        };
      });
      b.part(
        leaf,
        b.instances(
          frond,
          placements.filter((_, i) => i % 3 !== 1),
          "fronds",
        ),
      );
      const darker = placements.filter((_, i) => i % 3 === 1);
      if (darker.length)
        b.part(leafDark, b.instances(frond, darker, "fronds-dark"));
      const crownMesh = lumpyBlob(rng, 0, { lumps: 2, jitter: 0.1 });
      const crown = b.mesh("crown", crownMesh.vertices, crownMesh.triangles);
      b.part(
        leafDark,
        b.transform(crown, {
          position: [0, stipe * 0.35, 0],
          scale: [stipe * 1.35, stipe * 0.8, stipe * 1.35],
        }),
      );
      return b.finish(size);
    }
    if (style === "reeds") {
      const blades = b.slot("blades", colorFor(params, "primary", "#6b9a42"), {
        role: "primary",
        roughness: 0.8,
      });
      const dry = b.slot(
        "blades-dry",
        colorFor(params, "secondary", "#b8a46a"),
        {
          role: "secondary",
          roughness: 0.85,
        },
      );
      const heads = b.slot("heads", colorFor(params, "accent", "#5b3a24"), {
        role: "accent",
        roughness: 0.9,
      });
      // Blades crowd a narrow footprint and their union seams multiply;
      // a footprint narrower than half the height holds fewer reeds.
      const crowding = Math.min(1, radius / (height * 0.5));
      const count = clamp(
        params.count ?? 14,
        4,
        Math.max(4, Math.round(18 * crowding)),
      );
      const blade = b.sweep(
        "blade",
        [
          [0, 0, 0],
          [height * 0.02, height * 0.35, 0],
          [height * 0.07, height * 0.68, 0],
          [height * 0.16, height * 0.95, 0],
        ],
        // Wide enough to stay a few pixels across at play distance, which
        // keeps thin blades from shimmering while the camera moves.
        [
          [height * 0.05, height * 0.013],
          [height * 0.045, height * 0.011],
          [height * 0.032, height * 0.009],
          [height * 0.006, height * 0.004],
        ],
        {
          polygon: DIAMOND,
          widthDirection: [0, 0, 1],
          samplesPerSpan: count <= 14 ? 2 : undefined,
        },
      );
      const green: DetailTransform[] = [];
      const brown: DetailTransform[] = [];
      for (let index = 0; index < count; index += 1) {
        const angle = rng.range(0, TAU);
        const distance = radius * Math.sqrt(rng.next()) * 0.55;
        const tall = rng.range(0.55, 0.95);
        (index % 4 === 3 ? brown : green).push({
          position: [Math.cos(angle) * distance, 0, Math.sin(angle) * distance],
          rotation: [0, -angle + rng.jitter(0.5), -rng.range(0, 0.25)],
          scale: [rng.range(0.7, 1.2), tall, 1],
        });
      }
      b.part(blades, b.instances(blade, green, "blades-set"));
      if (brown.length)
        b.part(dry, b.instances(blade, brown, "blades-dry-set"));
      const stalks = clamp(Math.round(count / 5), 1, 4);
      const stalk = b.cylinder("stalk", height * 0.012, height * 0.98, 6);
      const head = b.revolve(
        "cattail",
        [
          [0, -0.5],
          [0.7, -0.42],
          [1, -0.25],
          [1, 0.25],
          [0.7, 0.42],
          [0, 0.5],
        ],
        8,
      );
      const stalkSet: DetailTransform[] = [];
      const headSet: DetailTransform[] = [];
      for (let index = 0; index < stalks; index += 1) {
        const angle = rng.range(0, TAU);
        const distance = radius * rng.range(0.05, 0.35);
        const top = height * rng.range(0.82, 1);
        const lean = rng.range(0, 0.08);
        const base: DetailVec3 = [
          Math.cos(angle) * distance,
          0,
          Math.sin(angle) * distance,
        ];
        const rotation = tiltToward(angle, lean);
        stalkSet.push({
          position: applyTransform([0, top * 0.5, 0], {
            position: base,
            rotation,
          }),
          rotation,
          scale: [1, top / (height * 0.98), 1],
        });
        headSet.push({
          position: applyTransform([0, top * 0.86, 0], {
            position: base,
            rotation,
          }),
          rotation,
          scale: [height * 0.024, height * 0.16, height * 0.024],
        });
      }
      b.part(blades, b.instances(stalk, stalkSet, "stalks"));
      b.part(heads, b.instances(head, headSet, "cattails"));
      return b.finish(size);
    }
    if (style === "lily") {
      const pads = b.slot("pads", colorFor(params, "primary", "#4f8a3c"), {
        role: "primary",
        roughness: 0.55,
        surface: "waxed-tropical-leaf",
      });
      const petals = b.slot(
        "petals",
        colorFor(params, "secondary", "#f2b8cf"),
        { role: "secondary", roughness: 0.6 },
      );
      const center = b.slot("center", colorFor(params, "accent", "#f2c94c"), {
        role: "accent",
        roughness: 0.7,
      });
      const count = clamp(params.count ?? 4, 1, 8);
      const notch = 0.38;
      const outline: [number, number][] = [[0, 0]];
      for (let index = 0; index <= 14; index += 1) {
        const angle = notch / 2 + ((TAU - notch) * index) / 14;
        outline.push([Math.cos(angle), Math.sin(angle)]);
      }
      const pad = b.extrude("pad", outline, 0.05);
      const padRadius = radius * (count > 3 ? 0.42 : 0.55);
      const padSet: DetailTransform[] = [];
      for (let index = 0; index < count; index += 1) {
        const angle = (index / count) * TAU + rng.jitter(0.4);
        const distance =
          index === 0 ? 0 : radius - padRadius * rng.range(0.85, 1.0);
        const scale = padRadius * (index === 0 ? 1 : rng.range(0.7, 1));
        padSet.push({
          position: [
            Math.cos(angle) * distance,
            scale * 0.025,
            Math.sin(angle) * distance,
          ],
          rotation: [-Math.PI / 2, 0, rng.range(0, TAU)],
          scale: [scale, scale, scale],
        });
      }
      b.part(pads, b.instances(pad, padSet, "pad-set"));
      // A two-layer lotus cup on the first pad.
      const cupRadius = clamp(
        height * 0.75,
        padRadius * 0.25,
        padRadius * 0.65,
      );
      // A tall box raises the lotus on a stalk above the pads, as lotus
      // flowers stand, rather than stretching the bloom.
      const padTop = padRadius * 0.05;
      const stalk = Math.max(0, height - cupRadius * 1.05 - padTop);
      const base: DetailVec3 = [
        padSet[0].position![0],
        padTop + stalk,
        padSet[0].position![2],
      ];
      if (stalk > cupRadius * 0.3) {
        const stalkNode = b.cylinder(
          "stalk",
          cupRadius * 0.06,
          stalk + cupRadius * 0.04,
          8,
        );
        b.part(
          pads,
          b.transform(stalkNode, {
            position: [base[0], padTop + stalk / 2, base[2]],
          }),
        );
      }
      const outer = bloomMesh(rng, {
        petals: 8,
        radius: cupRadius,
        cup: 0.85,
        notch: 0.42,
        thickness: cupRadius * 0.05,
        base,
      });
      const inner = bloomMesh(rng, {
        petals: 6,
        radius: cupRadius * 0.62,
        cup: 1.45,
        notch: 0.4,
        thickness: cupRadius * 0.04,
        base: [base[0], base[1] + cupRadius * 0.08, base[2]],
        phase: 0.4,
      });
      b.part(petals, b.mesh("lotus-outer", outer.vertices, outer.triangles));
      b.part(petals, b.mesh("lotus-inner", inner.vertices, inner.triangles));
      const middle = icosphere(1);
      const middleNode = b.mesh(
        "lotus-center",
        middle.vertices,
        middle.triangles,
      );
      b.part(
        center,
        b.transform(middleNode, {
          position: [base[0], base[1] + cupRadius * 0.22, base[2]],
          scale: [cupRadius * 0.2, cupRadius * 0.14, cupRadius * 0.2],
        }),
      );
      return b.finish(size, { creaseDegrees: 24 });
    }
    // Flowers: stems, two leaves each, a petalled head and a centre.
    const stems = b.slot("stem", "#4c7f36", { roughness: 0.8 });
    const petals = b.slot("petals", colorFor(params, "primary", "#e9557a"), {
      role: "primary",
      roughness: 0.6,
    });
    const center = b.slot("center", colorFor(params, "accent", "#f4c430"), {
      role: "accent",
      roughness: 0.7,
    });
    const count = clamp(params.count ?? 3, 1, 4);
    const stem = b.sweep(
      "flower-stem",
      [
        [0, 0, 0],
        [0.04, 0.5, 0],
        [0, 1, 0],
      ],
      [
        [0.04, 0.04],
        [0.032, 0.032],
        [0.028, 0.028],
      ],
      { segments: 8 },
    );
    const leafShape = b.sweep(
      "flower-leaf",
      [
        [0, 0, 0],
        [0.25, 0.1, 0],
        [0.55, 0.12, 0],
        [0.8, 0.05, 0],
      ],
      [
        [0.05, 0.02],
        [0.22, 0.03],
        [0.18, 0.025],
        [0.02, 0.01],
      ],
      { polygon: DIAMOND, widthDirection: [0, 0, 1] },
    );
    const head = bloomMesh(rng, {
      petals: count >= 3 ? 6 : 8,
      radius: 1,
      cup: 0.28,
      notch: 0.3,
      thickness: 0.06,
      base: [0, 0, 0],
    });
    const headNode = b.mesh("flower-head", head.vertices, head.triangles);
    const middle = icosphere(count >= 2 ? 0 : 1);
    const middleNode = b.mesh(
      "flower-center",
      middle.vertices,
      middle.triangles,
    );
    const stemSet: DetailTransform[] = [];
    const leafSet: DetailTransform[] = [];
    const headSet: DetailTransform[] = [];
    const centerSet: DetailTransform[] = [];
    const bloom = Math.min(radius * (count === 1 ? 0.9 : 0.5), height * 0.35);
    const turn = rng.range(0, TAU);
    for (let index = 0; index < count; index += 1) {
      const angle =
        turn + (index * TAU) / Math.max(1, count - 1) + rng.jitter(0.3);
      const distance = index === 0 ? 0 : radius * rng.range(0.5, 0.62);
      const base: DetailVec3 = [
        Math.cos(angle) * distance,
        0,
        Math.sin(angle) * distance,
      ];
      const stemHeight =
        (height - bloom * 0.3) * (index === 0 ? 1 : rng.range(0.6, 0.85));
      // The stem radius is 0.04 * thickness: at least 1.4% of the height.
      const thickness = Math.max(0.15, bloom * 0.35, height * 0.35);
      const tilt = index === 0 ? 0 : rng.range(0.05, 0.2);
      const stemTransform: DetailTransform = {
        position: base,
        rotation: tiltToward(angle, tilt, rng.range(0, TAU)),
        scale: [thickness, stemHeight, thickness],
      };
      stemSet.push(stemTransform);
      // Points on the stem's axis, which bends 0.04 toward local +X.
      const along = (v: number) =>
        applyTransform(
          [0.04 * (v < 0.5 ? v / 0.5 : (1 - v) / 0.5), v, 0],
          stemTransform,
        );
      const stemRadius = 0.02 * thickness;
      // Leaves and heads sit just clear of the stem: separate shells need
      // no boolean union, which keeps the triangle count predictable.
      for (let side = 0; side < 2; side += 1) {
        const leafAngle = angle + side * Math.PI + rng.jitter(0.5);
        const leafLength = Math.max(radius * 0.45, stemHeight * 0.3);
        const center = along(rng.range(0.1, 0.3));
        const reach = stemRadius * 1.5 + leafLength * 0.03;
        leafSet.push({
          position: [
            center[0] + Math.cos(leafAngle) * reach,
            center[1],
            center[2] + Math.sin(leafAngle) * reach,
          ],
          rotation: headingPitch(leafAngle, rng.range(0.25, 0.6)),
          scale: [leafLength, leafLength, leafLength],
        });
      }
      const top = along(1);
      const below = along(0.9);
      const axis = top.map((value, i) => value - below[i]);
      const axisLength = Math.hypot(...axis);
      const headSize = bloom * 0.5 * (index === 0 ? 1 : rng.range(0.8, 1));
      const lift = headSize * 0.02 + stemRadius;
      const headAt: DetailVec3 = [
        top[0] + (axis[0] / axisLength) * lift,
        top[1] + (axis[1] / axisLength) * lift,
        top[2] + (axis[2] / axisLength) * lift,
      ];
      headSet.push({
        position: headAt,
        rotation: tiltToward(angle, tilt * 1.5, rng.range(0, TAU)),
        scale: [headSize, headSize, headSize],
      });
      centerSet.push({
        position: [headAt[0], headAt[1] + headSize * 0.14, headAt[2]],
        scale: [headSize * 0.3, headSize * 0.2, headSize * 0.3],
      });
    }
    b.part(stems, b.instances(stem, stemSet, "stems"));
    b.part(stems, b.instances(leafShape, leafSet, "leaves"));
    b.part(petals, b.instances(headNode, headSet, "heads"));
    b.part(center, b.instances(middleNode, centerSet, "centers"));
    return b.finish(size, { creaseDegrees: 30 });
  },
});

/** The nature family, in catalogue order. */
export const generators: Generator[] = [
  conifer,
  broadleaf,
  bush,
  rock,
  crystalCluster,
  mushroom,
  plant,
];
