/**
 * The surface sampler of src/lib/formation-particles.ts as it was before it
 * stopped allocating per triangle (commit 39b22bd9), kept verbatim so tests
 * can prove the faster sampler produces identical particles.
 */
import * as THREE from "three";
import {
  sampleTexture,
  type FormationTextureSample,
} from "../../src/lib/formation-particles";

const GOLDEN_RATIO = 0.6180339887498949;
const TRIANGLE_PROBE_RATIO = 0.7548776662466927;

type FormationAttribute =
  THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
type Vec3 = readonly [number, number, number];
type FormationTextureUv = readonly [number, number];

interface SurfaceTriangle {
  readonly position: readonly [Vec3, Vec3, Vec3];
  readonly color: readonly [Vec3, Vec3, Vec3];
  readonly uv:
    | readonly [FormationTextureUv, FormationTextureUv, FormationTextureUv]
    | undefined;
  readonly from: readonly [Vec3, Vec3, Vec3];
  readonly fromColor: readonly [Vec3, Vec3, Vec3];
  readonly normal: readonly [Vec3, Vec3, Vec3];
  readonly area: number;
}

function readTriple(
  attribute: FormationAttribute | undefined,
  index: number,
): Vec3 | undefined {
  if (
    !attribute ||
    attribute.itemSize < 3 ||
    index < 0 ||
    index >= attribute.count
  )
    return undefined;
  const value: Vec3 = [
    attribute.getX(index),
    attribute.getY(index),
    attribute.getZ(index),
  ];
  return value.every(Number.isFinite) ? value : undefined;
}

function indexAt(
  index: THREE.BufferAttribute,
  offset: number,
): number | undefined {
  const value = index.getX(offset);
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function fractional(value: number): number {
  return value - Math.floor(value);
}

/** Stable [0, 1) sequences with no dependency on Math.random(). */
function sampleCoordinate(index: number): [number, number, number] {
  const triangleProbe = fractional((index + 1.5) * GOLDEN_RATIO);
  const barycentricRoot = fractional((index + 0.5) * TRIANGLE_PROBE_RATIO);
  const barycentricSplit = fractional((index + 0.25) * 0.5698402909980532);
  return [triangleProbe, barycentricRoot, barycentricSplit];
}

function writeInterpolation(
  target: Float32Array,
  offset: number,
  values: readonly [Vec3, Vec3, Vec3],
  weights: readonly [number, number, number],
): void {
  const [a, b, c] = values;
  const [wa, wb, wc] = weights;
  target[offset] = a[0] * wa + b[0] * wb + c[0] * wc;
  target[offset + 1] = a[1] * wa + b[1] * wb + c[1] * wc;
  target[offset + 2] = a[2] * wa + b[2] * wb + c[2] * wc;
}

function readPair(
  attribute: FormationAttribute | undefined,
  index: number,
): FormationTextureUv | undefined {
  if (
    !attribute ||
    attribute.itemSize < 2 ||
    index < 0 ||
    index >= attribute.count
  )
    return undefined;
  const value: FormationTextureUv = [
    attribute.getX(index),
    attribute.getY(index),
  ];
  return value.every(Number.isFinite) ? value : undefined;
}

function unitOr(value: Vec3 | undefined, fallback: Vec3): Vec3 {
  if (!value) return fallback;
  const length = Math.hypot(value[0], value[1], value[2]);
  return length > 1e-8
    ? [value[0] / length, value[1] / length, value[2] / length]
    : fallback;
}

function makeTriangle(
  position: FormationAttribute,
  color: FormationAttribute | undefined,
  uv: FormationAttribute | undefined,
  from: FormationAttribute | undefined,
  fromColor: FormationAttribute | undefined,
  normal: FormationAttribute | undefined,
  indices: readonly [number, number, number],
): SurfaceTriangle | undefined {
  const [ia, ib, ic] = indices;
  const a = readTriple(position, ia);
  const b = readTriple(position, ib);
  const c = readTriple(position, ic);
  if (!a || !b || !c) return undefined;

  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const area = 0.5 * Math.hypot(crossX, crossY, crossZ);
  if (!Number.isFinite(area) || area <= 0) return undefined;
  const face: Vec3 = [
    crossX / (2 * area),
    crossY / (2 * area),
    crossZ / (2 * area),
  ];
  const resolvedNormal: [Vec3, Vec3, Vec3] = [
    unitOr(readTriple(normal, ia), face),
    unitOr(readTriple(normal, ib), face),
    unitOr(readTriple(normal, ic), face),
  ];

  const targetColor = color
    ? [readTriple(color, ia), readTriple(color, ib), readTriple(color, ic)]
    : undefined;
  if (targetColor && targetColor.some((value) => !value)) return undefined;
  const resolvedColor = targetColor as [Vec3, Vec3, Vec3] | undefined;
  const textureUv = uv
    ? [readPair(uv, ia), readPair(uv, ib), readPair(uv, ic)]
    : undefined;
  if (textureUv && textureUv.some((value) => !value)) return undefined;
  const source = from
    ? [readTriple(from, ia), readTriple(from, ib), readTriple(from, ic)]
    : undefined;
  if (source && source.some((value) => !value)) return undefined;
  const resolvedSource = (source as [Vec3, Vec3, Vec3] | undefined) ?? [
    a,
    b,
    c,
  ];
  const sourceColor = fromColor
    ? [
        readTriple(fromColor, ia),
        readTriple(fromColor, ib),
        readTriple(fromColor, ic),
      ]
    : undefined;
  if (sourceColor && sourceColor.some((value) => !value)) return undefined;
  const resolvedSourceColor = (sourceColor as [Vec3, Vec3, Vec3] | undefined) ??
    resolvedColor ?? [
      [1, 1, 1],
      [1, 1, 1],
      [1, 1, 1],
    ];

  return {
    position: [a, b, c],
    color: resolvedColor ?? [
      [1, 1, 1],
      [1, 1, 1],
      [1, 1, 1],
    ],
    uv: textureUv as
      [FormationTextureUv, FormationTextureUv, FormationTextureUv] | undefined,
    from: resolvedSource,
    fromColor: resolvedSourceColor,
    normal: resolvedNormal,
    area,
  };
}

function collectTriangles(geometry: THREE.BufferGeometry): SurfaceTriangle[] {
  const position = geometry.getAttribute("position") as
    FormationAttribute | undefined;
  if (!position || position.itemSize < 3 || position.count < 3) return [];

  const color = geometry.getAttribute("color") as
    FormationAttribute | undefined;
  const uv = geometry.getAttribute("uv") as FormationAttribute | undefined;
  const from = geometry.getAttribute("aFrom") as FormationAttribute | undefined;
  const fromColor = geometry.getAttribute("aFromColor") as
    FormationAttribute | undefined;
  const normal = geometry.getAttribute("normal") as
    FormationAttribute | undefined;
  const triangles: SurfaceTriangle[] = [];
  const index = geometry.index;
  const triangleCount = Math.floor((index?.count ?? position.count) / 3);
  for (let triangle = 0; triangle < triangleCount; triangle++) {
    const offset = triangle * 3;
    const indices: [number, number, number] = index
      ? [
          indexAt(index, offset) ?? -1,
          indexAt(index, offset + 1) ?? -1,
          indexAt(index, offset + 2) ?? -1,
        ]
      : [offset, offset + 1, offset + 2];
    if (indices.some((value) => value >= position.count)) continue;
    const sampled = makeTriangle(
      position,
      color,
      uv,
      from,
      fromColor,
      normal,
      indices,
    );
    if (sampled) triangles.push(sampled);
  }
  return triangles;
}

/** The reference sampler; `pointCount` is already bounded and positive. */
export function referenceSurfaceParticles(
  geometry: THREE.BufferGeometry,
  pointCount: number,
  texture?: FormationTextureSample,
): THREE.BufferGeometry | undefined {
  const triangles = collectTriangles(geometry);
  if (!triangles.length) return undefined;

  let largestArea = 0;
  for (const triangle of triangles)
    largestArea = Math.max(largestArea, triangle.area);
  const cumulative = new Float64Array(triangles.length);
  let totalWeight = 0;
  for (let index = 0; index < triangles.length; index++) {
    totalWeight += triangles[index].area / largestArea;
    cumulative[index] = totalWeight;
  }

  const positions = new Float32Array(pointCount * 3);
  const colors = new Float32Array(pointCount * 3);
  const fromPositions = new Float32Array(pointCount * 3);
  const fromColors = new Float32Array(pointCount * 3);
  const normals = new Float32Array(pointCount * 3);
  for (let sample = 0; sample < pointCount; sample++) {
    const [triangleProbe, barycentricRootProbe, barycentricSplitProbe] =
      sampleCoordinate(sample);
    const targetWeight = triangleProbe * totalWeight;
    let low = 0;
    let high = cumulative.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (targetWeight < cumulative[middle]) high = middle;
      else low = middle + 1;
    }
    const triangle = triangles[low];
    const root = Math.sqrt(barycentricRootProbe);
    const weights: [number, number, number] = [
      1 - root,
      root * (1 - barycentricSplitProbe),
      root * barycentricSplitProbe,
    ];
    const offset = sample * 3;
    writeInterpolation(positions, offset, triangle.position, weights);
    writeInterpolation(colors, offset, triangle.color, weights);
    if (texture && triangle.uv) {
      const uv: FormationTextureUv = [
        triangle.uv[0][0] * weights[0] +
          triangle.uv[1][0] * weights[1] +
          triangle.uv[2][0] * weights[2],
        triangle.uv[0][1] * weights[0] +
          triangle.uv[1][1] * weights[1] +
          triangle.uv[2][1] * weights[2],
      ];
      const sampled = sampleTexture(texture, uv);
      colors[offset] *= sampled[0];
      colors[offset + 1] *= sampled[1];
      colors[offset + 2] *= sampled[2];
    }
    writeInterpolation(fromPositions, offset, triangle.from, weights);
    writeInterpolation(fromColors, offset, triangle.fromColor, weights);
    writeInterpolation(normals, offset, triangle.normal, weights);
    const length = Math.hypot(
      normals[offset],
      normals[offset + 1],
      normals[offset + 2],
    );
    if (length > 1e-8)
      for (let axis = 0; axis < 3; axis++) normals[offset + axis] /= length;
    else normals[offset + 1] = 1;
  }

  const output = new THREE.BufferGeometry();
  output.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  output.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  output.setAttribute(
    "aFrom",
    new THREE.Float32BufferAttribute(fromPositions, 3),
  );
  output.setAttribute(
    "aFromColor",
    new THREE.Float32BufferAttribute(fromColors, 3),
  );
  output.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  output.computeBoundingBox();
  output.computeBoundingSphere();
  return output;
}

/** Total triangle area of a geometry in its local units (0 when invalid). */
export function referenceSurfaceArea(geometry: THREE.BufferGeometry): number {
  const position = geometry.getAttribute("position") as
    FormationAttribute | undefined;
  if (!position || position.itemSize < 3) return 0;
  const index = geometry.index;
  const triangleCount = Math.floor((index?.count ?? position.count) / 3);
  let area = 0;
  for (let triangle = 0; triangle < triangleCount; triangle++) {
    const offset = triangle * 3;
    const ia = index ? (indexAt(index, offset) ?? -1) : offset;
    const ib = index ? (indexAt(index, offset + 1) ?? -1) : offset + 1;
    const ic = index ? (indexAt(index, offset + 2) ?? -1) : offset + 2;
    const a = readTriple(position, ia);
    const b = readTriple(position, ib);
    const c = readTriple(position, ic);
    if (!a || !b || !c) continue;
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];
    const value =
      0.5 *
      Math.hypot(
        aby * acz - abz * acy,
        abz * acx - abx * acz,
        abx * acy - aby * acx,
      );
    if (Number.isFinite(value)) area += value;
  }
  return area;
}
