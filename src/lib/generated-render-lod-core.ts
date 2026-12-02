import { BufferAttribute, BufferGeometry } from "three";
import {
  generatedMaterialSpans,
  GENERATED_SURFACE_ATTRIBUTE,
  type GeneratedMaterialSpan,
} from "./generated-materials";
import type { GeneratedRenderLOD } from "./generated-render-lod";

const MIN_SOURCE_TRIANGLES = 1800;
const MAX_SOURCE_TRIANGLES = 34_000;
const GRID_CELLS = 28;
const RASTER_SIDE = 36;
const MAX_RASTER_PIXEL_TESTS = 8_000_000;
const MAX_SILHOUETTE_DIFFERENCE = 0.06;
const MAX_BOUNDS_DRIFT = 0.012;
const MAX_VERTEX_DISPLACEMENT = 0.05;
const VIEWS = [
  [
    [1, 0, 0],
    [0, 1, 0],
  ],
  [
    [1, 0, 0],
    [0, 0, 1],
  ],
  [
    [0, 1, 0],
    [0, 0, 1],
  ],
  [
    [1, 0, 1],
    [1, 2, -1],
  ],
  [
    [1, 0, -1],
    [1, 2, 1],
  ],
  [
    [1, 0, 1],
    [1, -2, -1],
  ],
] as const;

const VISUAL_ATTRIBUTES = ["normal", "color", GENERATED_SURFACE_ATTRIBUTE];

export function canReduceGeneratedGeometry(source: BufferGeometry): boolean {
  const position = source.getAttribute("position");
  return (
    !source.index &&
    position?.array instanceof Float32Array &&
    position.itemSize === 3 &&
    position.count % 3 === 0 &&
    position.count / 3 >= MIN_SOURCE_TRIANGLES &&
    position.count / 3 <= MAX_SOURCE_TRIANGLES &&
    Boolean(source.boundingBox)
  );
}

function project(
  positions: Float32Array,
  [horizontal, vertical]: (typeof VIEWS)[number],
) {
  const points = new Float32Array((positions.length / 3) * 2);
  for (let index = 0; index < positions.length / 3; index++) {
    const x = positions[3 * index];
    const y = positions[3 * index + 1];
    const z = positions[3 * index + 2];
    points[2 * index] =
      x * horizontal[0] + y * horizontal[1] + z * horizontal[2];
    points[2 * index + 1] = x * vertical[0] + y * vertical[1] + z * vertical[2];
  }
  return points;
}

function rasterize(
  points: Float32Array,
  exactProjection: readonly [number, number, number, number],
  work: { remaining: number },
): Uint8Array | undefined {
  const [minX, minY, maxX, maxY] = exactProjection;
  const sx = (RASTER_SIDE - 2) / Math.max(maxX - minX, 1e-9);
  const sy = (RASTER_SIDE - 2) / Math.max(maxY - minY, 1e-9);
  const pixels = new Uint8Array(RASTER_SIDE * RASTER_SIDE);
  for (let index = 0; index < points.length; index += 6) {
    const ax = 1 + (points[index] - minX) * sx;
    const ay = 1 + (points[index + 1] - minY) * sy;
    const bx = 1 + (points[index + 2] - minX) * sx;
    const by = 1 + (points[index + 3] - minY) * sy;
    const cx = 1 + (points[index + 4] - minX) * sx;
    const cy = 1 + (points[index + 5] - minY) * sy;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-9) continue;
    const direction = Math.sign(area);
    const left = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const right = Math.min(RASTER_SIDE - 1, Math.floor(Math.max(ax, bx, cx)));
    const top = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const bottom = Math.min(RASTER_SIDE - 1, Math.floor(Math.max(ay, by, cy)));
    work.remaining -= (right - left + 1) * (bottom - top + 1);
    if (work.remaining < 0) return undefined;
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const pixel = y * RASTER_SIDE + x;
        if (pixels[pixel]) continue;
        const px = x + 0.5;
        const py = y + 0.5;
        if (
          ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) * direction >=
            -1e-9 &&
          ((cx - bx) * (py - by) - (cy - by) * (px - bx)) * direction >=
            -1e-9 &&
          ((ax - cx) * (py - cy) - (ay - cy) * (px - cx)) * direction >= -1e-9
        )
          pixels[pixel] = 1;
      }
    }
  }
  return pixels;
}

function screenDifference(left: Uint8Array, right: Uint8Array): number {
  let differing = 0;
  let occupied = 0;
  for (let pixel = 0; pixel < left.length; pixel++) {
    if (!left[pixel] && !right[pixel]) continue;
    occupied++;
    if (left[pixel] === right[pixel]) continue;
    differing++;
    const x = pixel % RASTER_SIDE;
    const y = Math.floor(pixel / RASTER_SIDE);
    const other = left[pixel] ? right : left;
    let neighbor = false;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        if (
          x + dx >= 0 &&
          x + dx < RASTER_SIDE &&
          y + dy >= 0 &&
          y + dy < RASTER_SIDE &&
          other[(y + dy) * RASTER_SIDE + x + dx]
        )
          neighbor = true;
    if (!neighbor) return Infinity;
  }
  return occupied ? differing / occupied : 0;
}

function silhouetteDifference(
  original: Float32Array,
  candidate: Float32Array,
): number {
  let difference = 0;
  const work = { remaining: MAX_RASTER_PIXEL_TESTS };
  for (const basis of VIEWS) {
    const exact = project(original, basis);
    const range: [number, number, number, number] = [
      Infinity,
      Infinity,
      -Infinity,
      -Infinity,
    ];
    for (let index = 0; index < exact.length; index += 2) {
      range[0] = Math.min(range[0], exact[index]);
      range[1] = Math.min(range[1], exact[index + 1]);
      range[2] = Math.max(range[2], exact[index]);
      range[3] = Math.max(range[3], exact[index + 1]);
    }
    const before = rasterize(exact, range, work);
    const after = rasterize(project(candidate, basis), range, work);
    if (!before || !after) return Infinity;
    difference = Math.max(difference, screenDifference(before, after));
    if (difference > MAX_SILHOUETTE_DIFFERENCE) return difference;
  }
  return difference;
}

function clusters(
  positions: Float32Array,
  min: number[],
  max: number[],
  cell: number,
) {
  const byCell = new Map<number, number>();
  const vertex = new Uint32Array(positions.length / 3);
  let displacementSquared = 0;
  const stride = GRID_CELLS + 3;
  for (let index = 0; index < vertex.length; index++) {
    let key = 0;
    for (let axis = 0; axis < 3; axis++) {
      const coordinate = positions[index * 3 + axis];
      // Keep each exact bounding plane separate from its neighboring cell.
      const bucket =
        coordinate === min[axis]
          ? 0
          : coordinate === max[axis]
            ? stride - 1
            : 1 +
              Math.min(GRID_CELLS, Math.floor((coordinate - min[axis]) / cell));
      key = key * stride + bucket;
    }
    const existing = byCell.get(key);
    const representative = existing ?? index;
    if (existing === undefined) byCell.set(key, index);
    vertex[index] = representative;
    displacementSquared = Math.max(
      displacementSquared,
      (positions[index * 3] - positions[representative * 3]) ** 2 +
        (positions[index * 3 + 1] - positions[representative * 3 + 1]) ** 2 +
        (positions[index * 3 + 2] - positions[representative * 3 + 2]) ** 2,
    );
  }
  return { vertex, maxDisplacement: Math.sqrt(displacementSquared) };
}

function distinctFaces(
  spans: readonly GeneratedMaterialSpan[],
  representative: Uint32Array,
  positions: Float32Array,
) {
  const corners: number[] = [];
  const surfaces: GeneratedMaterialSpan[] = [];
  for (const span of spans) {
    const start = corners.length;
    let originalArea = 0;
    let reducedArea = 0;
    const duplicates = new Set<string>();
    for (let index = span.start; index < span.start + span.count; index += 3) {
      const a = representative[index],
        b = representative[index + 1],
        c = representative[index + 2];
      const [nx, ny, nz] = triangleCross(
        positions,
        index,
        index + 1,
        index + 2,
      );
      originalArea += Math.hypot(nx, ny, nz);
      if (a === b || b === c || a === c) continue;
      const first = Math.min(a, b, c);
      const key =
        first === a
          ? `${a},${b},${c}`
          : first === b
            ? `${b},${c},${a}`
            : `${c},${a},${b}`;
      const [cx, cy, cz] = triangleCross(positions, a, b, c);
      // A front-facing source triangle must keep its orientation when drawn.
      if (nx * cx + ny * cy + nz * cz <= 0 || duplicates.has(key)) continue;
      duplicates.add(key);
      reducedArea += Math.hypot(cx, cy, cz);
      corners.push(index, index + 1, index + 2);
    }
    const count = corners.length - start;
    if (
      !count ||
      !(originalArea > 0) ||
      Math.abs(reducedArea / originalArea - 1) > 0.18
    )
      return undefined;
    surfaces.push({ ...span, start, count });
  }
  return { corners, surfaces };
}

function triangleCross(
  positions: Float32Array,
  a: number,
  b: number,
  c: number,
): [number, number, number] {
  const x = positions[3 * b] - positions[3 * a];
  const y = positions[3 * b + 1] - positions[3 * a + 1];
  const z = positions[3 * b + 2] - positions[3 * a + 2];
  const u = positions[3 * c] - positions[3 * a];
  const v = positions[3 * c + 1] - positions[3 * a + 1];
  const w = positions[3 * c + 2] - positions[3 * a + 2];
  return [y * w - z * v, z * u - x * w, x * v - y * u];
}

/** Derive a display-only candidate from a decoded, verified asset. */
export function deriveGeneratedRenderLOD(
  source: BufferGeometry,
): GeneratedRenderLOD | undefined {
  if (!canReduceGeneratedGeometry(source)) return;
  const exact = source.getAttribute("position").array as Float32Array;
  const min = source.boundingBox!.min.toArray();
  const max = source.boundingBox!.max.toArray();
  const extent = Math.max(
    ...max.map((coordinate, axis) => coordinate - min[axis]),
  );
  if (!(extent > 0)) return;
  const { vertex, maxDisplacement } = clusters(
    exact,
    min,
    max,
    extent / GRID_CELLS,
  );
  if (maxDisplacement > MAX_VERTEX_DISPLACEMENT * extent) return;
  const namedSpans = generatedMaterialSpans(source);
  const result = distinctFaces(
    namedSpans ?? [
      { start: 0, count: vertex.length, roughness: 0, metalness: 0 },
    ],
    vertex,
    exact,
  );
  if (!result || result.corners.length > vertex.length * 0.72) return;
  const position = new Float32Array(result.corners.length * 3);
  const candidateMin = [Infinity, Infinity, Infinity];
  const candidateMax = [-Infinity, -Infinity, -Infinity];
  for (const [index, corner] of result.corners.entries()) {
    for (let axis = 0; axis < 3; axis++) {
      const coordinate = exact[vertex[corner] * 3 + axis];
      position[index * 3 + axis] = coordinate;
      candidateMin[axis] = Math.min(candidateMin[axis], coordinate);
      candidateMax[axis] = Math.max(candidateMax[axis], coordinate);
    }
  }
  const boundsDrift =
    Math.max(
      ...candidateMin.map((coordinate, axis) =>
        Math.abs(coordinate - min[axis]),
      ),
      ...candidateMax.map((coordinate, axis) =>
        Math.abs(coordinate - max[axis]),
      ),
    ) / extent;
  if (boundsDrift > MAX_BOUNDS_DRIFT) return;
  const difference = silhouetteDifference(exact, position);
  if (difference > MAX_SILHOUETTE_DIFFERENCE) return;

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  for (const name of VISUAL_ATTRIBUTES) {
    const sourceAttribute = source.getAttribute(name);
    if (!sourceAttribute) continue;
    const { itemSize, array } = sourceAttribute;
    const values = new Float32Array(result.corners.length * itemSize);
    for (const [index, corner] of result.corners.entries())
      for (let axis = 0; axis < itemSize; axis++)
        values[index * itemSize + axis] = array[corner * itemSize + axis];
    geometry.setAttribute(name, new BufferAttribute(values, itemSize));
  }
  geometry.boundingBox = source.boundingBox!.clone();
  geometry.boundingSphere = source.boundingSphere?.clone() ?? null;
  if (namedSpans) geometry.userData.orbsieMaterialSpans = result.surfaces;
  return {
    geometry,
    maxDisplacement,
    silhouetteDifference: difference,
    boundsDrift,
  };
}
