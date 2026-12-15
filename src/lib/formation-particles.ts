import * as THREE from "three";

const DEFAULT_MAX_POINTS = 2048;
const HARD_MAX_POINTS = 4096;
/** Sampled points per square metre of world surface before bucketing. */
const POINTS_PER_SQUARE_METRE = 96;
/** Count buckets keep shared per-shape samples to a handful per recipe. */
const POINT_COUNT_BUCKETS = [256, 512, 1024, 2048, 3072, HARD_MAX_POINTS];
const MIN_POINT_DIAMETER = 0.03;
const MAX_POINT_DIAMETER = 0.35;
const GOLDEN_RATIO = 0.6180339887498949;
const TRIANGLE_PROBE_RATIO = 0.7548776662466927;

type FormationAttribute =
  THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
type Vec3 = readonly [number, number, number];
export type FormationTextureUv = readonly [number, number];

export interface FormationTextureSample {
  readonly pixels: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly colorSpace: "srgb" | "srgb-linear" | "";
  readonly wrapS: THREE.Wrapping;
  readonly wrapT: THREE.Wrapping;
  readonly magFilter: THREE.MagnificationTextureFilter;
  readonly minFilter: THREE.MinificationTextureFilter;
}

/**
 * Flat read access to an attribute: component k of vertex v is
 * values[v * stride + offset + k], the value getX/getY/getZ return.
 */
interface AttributeView {
  readonly values: ArrayLike<number>;
  readonly stride: number;
  readonly offset: number;
  readonly count: number;
  readonly itemSize: number;
}

/** The sampleable triangles of a mesh: three vertex indices and an area each. */
interface SurfaceTriangles {
  readonly vertices: Uint32Array;
  readonly areas: Float64Array;
  readonly count: number;
}

function emptyFormationParticles(): THREE.BufferGeometry {
  const output = new THREE.BufferGeometry();
  for (const name of ["position", "color", "aFrom", "aFromColor", "normal"])
    output.setAttribute(name, new THREE.Float32BufferAttribute([], 3));
  output.computeBoundingBox();
  output.computeBoundingSphere();
  return output;
}

function boundedPointCount(maxPoints: number): number {
  if (maxPoints === Number.POSITIVE_INFINITY) return HARD_MAX_POINTS;
  if (maxPoints === Number.NEGATIVE_INFINITY) return 0;
  if (Number.isNaN(maxPoints)) return DEFAULT_MAX_POINTS;
  if (!Number.isFinite(maxPoints)) return DEFAULT_MAX_POINTS;
  return Math.max(0, Math.min(HARD_MAX_POINTS, Math.floor(maxPoints)));
}

function attributeView(attribute: FormationAttribute): AttributeView {
  const { count, itemSize } = attribute;
  if (!attribute.normalized) {
    if ("isInterleavedBufferAttribute" in attribute)
      return {
        values: attribute.data.array,
        stride: attribute.data.stride,
        offset: attribute.offset,
        count,
        itemSize,
      };
    return {
      values: attribute.array,
      stride: itemSize,
      offset: 0,
      count,
      itemSize,
    };
  }
  // Normalized integers decode through three once, so values match getX.
  const vertices = Math.ceil(count);
  const values = new Float64Array(vertices * 3);
  for (let vertex = 0; vertex < vertices; vertex++) {
    values[vertex * 3] = attribute.getX(vertex);
    if (itemSize >= 2) values[vertex * 3 + 1] = attribute.getY(vertex);
    if (itemSize >= 3) values[vertex * 3 + 2] = attribute.getZ(vertex);
  }
  return { values, stride: 3, offset: 0, count, itemSize };
}

function optionalView(
  attribute: FormationAttribute | undefined,
): AttributeView | undefined {
  return attribute && attributeView(attribute);
}

/** Whether `components` values of `vertex` exist and are finite. */
function finiteVertex(
  view: AttributeView,
  vertex: number,
  components: 2 | 3,
): boolean {
  if (view.itemSize < components || vertex < 0 || vertex >= view.count)
    return false;
  const base = vertex * view.stride + view.offset;
  return (
    Number.isFinite(view.values[base]) &&
    Number.isFinite(view.values[base + 1]) &&
    (components === 2 || Number.isFinite(view.values[base + 2]))
  );
}

function finiteCorners(
  view: AttributeView,
  a: number,
  b: number,
  c: number,
  components: 2 | 3 = 3,
): boolean {
  return (
    finiteVertex(view, a, components) &&
    finiteVertex(view, b, components) &&
    finiteVertex(view, c, components)
  );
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

/** Blends component `k` of a triangle's corners with barycentric weights. */
function blend(
  view: AttributeView,
  a: number,
  b: number,
  c: number,
  k: number,
  wa: number,
  wb: number,
  wc: number,
): number {
  const { values, stride, offset } = view;
  return (
    values[a * stride + offset + k] * wa +
    values[b * stride + offset + k] * wb +
    values[c * stride + offset + k] * wc
  );
}

/** Blends one triple attribute across a triangle's corners into `target`. */
function interpolate(
  target: Float32Array,
  offset: number,
  view: AttributeView,
  a: number,
  b: number,
  c: number,
  wa: number,
  wb: number,
  wc: number,
): void {
  target[offset] = blend(view, a, b, c, 0, wa, wb, wc);
  target[offset + 1] = blend(view, a, b, c, 1, wa, wb, wc);
  target[offset + 2] = blend(view, a, b, c, 2, wa, wb, wc);
}

/** Blends white (the colour of an uncoloured mesh) into `target`. */
function interpolateWhite(
  target: Float32Array,
  offset: number,
  wa: number,
  wb: number,
  wc: number,
): void {
  const white = wa + wb + wc;
  target[offset] = white;
  target[offset + 1] = white;
  target[offset + 2] = white;
}

/** Writes the unnormalized face normal (edge cross product) into `out`. */
function faceCross(
  position: AttributeView,
  a: number,
  b: number,
  c: number,
  out: Float64Array,
): void {
  const { values, stride, offset } = position;
  const pa = a * stride + offset;
  const pb = b * stride + offset;
  const pc = c * stride + offset;
  const abx = values[pb] - values[pa];
  const aby = values[pb + 1] - values[pa + 1];
  const abz = values[pb + 2] - values[pa + 2];
  const acx = values[pc] - values[pa];
  const acy = values[pc + 1] - values[pa + 1];
  const acz = values[pc + 2] - values[pa + 2];
  out[0] = aby * acz - abz * acy;
  out[1] = abz * acx - abx * acz;
  out[2] = abx * acy - aby * acx;
}

/** Area of triangle (a, b, c), or NaN when a corner is unreadable. */
function triangleArea(
  position: AttributeView,
  a: number,
  b: number,
  c: number,
  cross: Float64Array,
): number {
  if (!finiteCorners(position, a, b, c)) return Number.NaN;
  faceCross(position, a, b, c, cross);
  return 0.5 * Math.hypot(cross[0], cross[1], cross[2]);
}

function wrapCoordinate(value: number, wrapping: THREE.Wrapping): number {
  if (wrapping === THREE.ClampToEdgeWrapping)
    return Math.max(0, Math.min(1, value));
  if (wrapping === THREE.MirroredRepeatWrapping) {
    const period = Math.floor(value);
    const remainder = value - period;
    return period % 2 === 0 ? remainder : 1 - remainder;
  }
  return fractional(value);
}

function wrapIndex(
  value: number,
  size: number,
  wrapping: THREE.Wrapping,
): number {
  if (wrapping === THREE.ClampToEdgeWrapping)
    return Math.max(0, Math.min(size - 1, value));
  const period = wrapping === THREE.MirroredRepeatWrapping ? size * 2 : size;
  let result = value % period;
  if (result < 0) result += period;
  if (wrapping === THREE.MirroredRepeatWrapping)
    result = result >= size ? period - 1 - result : result;
  return result;
}

function srgbToLinear(value: number): number {
  return value <= 0.04045
    ? value / 12.92
    : Math.pow((value + 0.055) / 1.055, 2.4);
}

function textureLinearFilter(texture: FormationTextureSample): boolean {
  // Formation samples have no screen-space derivatives or mip level. Use the
  // declared base-level magnification policy so the worker and renderer stay
  // deterministic for every valid sampler combination.
  return texture.magFilter === THREE.LinearFilter;
}

function texel(texture: FormationTextureSample, x: number, y: number): Vec3 {
  const offset =
    (wrapIndex(x, texture.width, texture.wrapS) +
      wrapIndex(y, texture.height, texture.wrapT) * texture.width) *
    4;
  const pixels = texture.pixels;
  const channels: Vec3 = [
    (pixels[offset] ?? 0) / 255,
    (pixels[offset + 1] ?? 0) / 255,
    (pixels[offset + 2] ?? 0) / 255,
  ];
  return texture.colorSpace === "srgb"
    ? [
        srgbToLinear(channels[0]),
        srgbToLinear(channels[1]),
        srgbToLinear(channels[2]),
      ]
    : channels;
}

/** Sample one atlas UV in the same bounded, linear-space way as formation particles. */
export function sampleTexture(
  texture: FormationTextureSample,
  uv: FormationTextureUv,
): Vec3 {
  const u = wrapCoordinate(uv[0], texture.wrapS);
  const v = wrapCoordinate(uv[1], texture.wrapT);
  const x = u * texture.width - 0.5;
  const y = v * texture.height - 0.5;
  if (!textureLinearFilter(texture))
    return texel(texture, Math.floor(x + 0.5), Math.floor(y + 0.5));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = x0 + 1;
  const y1 = y0 + 1;
  const fx = x - x0;
  const fy = y - y0;
  const c00 = texel(texture, x0, y0);
  const c10 = texel(texture, x1, y0);
  const c01 = texel(texture, x0, y1);
  const c11 = texel(texture, x1, y1);
  return [
    (c00[0] * (1 - fx) + c10[0] * fx) * (1 - fy) +
      (c01[0] * (1 - fx) + c11[0] * fx) * fy,
    (c00[1] * (1 - fx) + c10[1] * fx) * (1 - fy) +
      (c01[1] * (1 - fx) + c11[1] * fx) * fy,
    (c00[2] * (1 - fx) + c10[2] * fx) * (1 - fy) +
      (c01[2] * (1 - fx) + c11[2] * fx) * fy,
  ];
}

/**
 * Writes the unit normal of each corner of triangle (a, b, c) into `out`
 * (nine values), falling back to the face normal where the mesh has none.
 */
function cornerNormals(
  position: AttributeView,
  normal: AttributeView | undefined,
  a: number,
  b: number,
  c: number,
  area: number,
  out: Float64Array,
  cross: Float64Array,
): void {
  let faceComputed = false;
  for (let corner = 0; corner < 3; corner++) {
    const vertex = corner === 0 ? a : corner === 1 ? b : c;
    const slot = corner * 3;
    if (normal && finiteVertex(normal, vertex, 3)) {
      const base = vertex * normal.stride + normal.offset;
      const x = normal.values[base];
      const y = normal.values[base + 1];
      const z = normal.values[base + 2];
      const length = Math.hypot(x, y, z);
      if (length > 1e-8) {
        out[slot] = x / length;
        out[slot + 1] = y / length;
        out[slot + 2] = z / length;
        continue;
      }
    }
    if (!faceComputed) {
      faceCross(position, a, b, c, cross);
      faceComputed = true;
    }
    out[slot] = cross[0] / (2 * area);
    out[slot + 1] = cross[1] / (2 * area);
    out[slot + 2] = cross[2] / (2 * area);
  }
}

/**
 * Indexes the triangles particles can sit on: positive area and every
 * attribute the mesh carries readable at all three corners. Reads the
 * attributes in place, so a large mesh costs no per-triangle allocation.
 */
function collectTriangles(
  geometry: THREE.BufferGeometry,
  position: AttributeView,
  color: AttributeView | undefined,
  uv: AttributeView | undefined,
  from: AttributeView | undefined,
  fromColor: AttributeView | undefined,
): SurfaceTriangles | undefined {
  if (position.itemSize < 3 || position.count < 3) return undefined;
  const index = geometry.index;
  const triangleCount = Math.floor((index?.count ?? position.count) / 3);
  const vertices = new Uint32Array(triangleCount * 3);
  const areas = new Float64Array(triangleCount);
  const cross = new Float64Array(3);
  let count = 0;
  for (let triangle = 0; triangle < triangleCount; triangle++) {
    const offset = triangle * 3;
    const a = index ? (indexAt(index, offset) ?? -1) : offset;
    const b = index ? (indexAt(index, offset + 1) ?? -1) : offset + 1;
    const c = index ? (indexAt(index, offset + 2) ?? -1) : offset + 2;
    const area = triangleArea(position, a, b, c, cross);
    if (!Number.isFinite(area) || area <= 0) continue;
    if (color && !finiteCorners(color, a, b, c)) continue;
    if (uv && !finiteCorners(uv, a, b, c, 2)) continue;
    if (from && !finiteCorners(from, a, b, c)) continue;
    if (fromColor && !finiteCorners(fromColor, a, b, c)) continue;
    vertices[count * 3] = a;
    vertices[count * 3 + 1] = b;
    vertices[count * 3 + 2] = c;
    areas[count] = area;
    count++;
  }
  return count ? { vertices, areas, count } : undefined;
}

function radialNormals(
  positions: Float32Array,
  box: THREE.Box3 | null,
): THREE.Float32BufferAttribute {
  const normals = new Float32Array(positions.length);
  const center =
    box && !box.isEmpty() ? box.getCenter(new THREE.Vector3()) : undefined;
  for (let offset = 0; offset < positions.length; offset += 3) {
    const x = positions[offset] - (center?.x ?? 0);
    const y = positions[offset + 1] - (center?.y ?? 0);
    const z = positions[offset + 2] - (center?.z ?? 0);
    const length = Math.hypot(x, y, z);
    if (length > 1e-8) {
      normals[offset] = x / length;
      normals[offset + 1] = y / length;
      normals[offset + 2] = z / length;
    } else normals[offset + 1] = 1;
  }
  return new THREE.Float32BufferAttribute(normals, 3);
}

/** Total triangle area of a geometry in its local units (0 when invalid). */
export function formationSurfaceArea(geometry: THREE.BufferGeometry): number {
  const attribute = geometry.getAttribute("position") as
    FormationAttribute | undefined;
  if (!attribute || attribute.itemSize < 3) return 0;
  const position = attributeView(attribute);
  const index = geometry.index;
  const triangleCount = Math.floor((index?.count ?? position.count) / 3);
  const cross = new Float64Array(3);
  let area = 0;
  for (let triangle = 0; triangle < triangleCount; triangle++) {
    const offset = triangle * 3;
    const ia = index ? (indexAt(index, offset) ?? -1) : offset;
    const ib = index ? (indexAt(index, offset + 1) ?? -1) : offset + 1;
    const ic = index ? (indexAt(index, offset + 2) ?? -1) : offset + 2;
    const value = triangleArea(position, ia, ib, ic, cross);
    if (Number.isFinite(value)) area += value;
  }
  return area;
}

/** World-space surface area of a local-area shape under a (possibly non-uniform) scale. */
export function formationWorldArea(
  localArea: number,
  scale: number | readonly [number, number, number],
): number {
  const factor =
    typeof scale === "number"
      ? scale * scale
      : Math.cbrt(Math.abs(scale[0] * scale[1] * scale[2])) ** 2;
  const area = localArea * factor;
  return Number.isFinite(area) && area > 0 ? area : 0;
}

/**
 * Point count for a bridge over this much world surface: it grows with area
 * and is bucketed so identical recipes at similar sizes share one sample.
 */
export function formationPointBudget(worldArea: number): number {
  const wanted = Math.ceil(
    (Number.isFinite(worldArea) ? Math.max(0, worldArea) : 0) *
      POINTS_PER_SQUARE_METRE,
  );
  return (
    POINT_COUNT_BUCKETS.find((bucket) => bucket >= wanted) ?? HARD_MAX_POINTS
  );
}

/**
 * World-space point diameter that closes the surface: N discs of diameter d
 * cover about 1.77x the area when d = 1.5 * sqrt(area / N).
 */
export function formationPointDiameter(
  worldArea: number,
  count: number,
): number {
  const diameter =
    1.5 * Math.sqrt(Math.max(0, worldArea) / Math.max(1, Math.floor(count)));
  return Math.min(
    MAX_POINT_DIAMETER,
    Math.max(MIN_POINT_DIAMETER, Number.isFinite(diameter) ? diameter : 0),
  );
}

export function formationParticles(
  geometry: THREE.BufferGeometry,
  maxPoints = DEFAULT_MAX_POINTS,
  texture?: FormationTextureSample,
): THREE.BufferGeometry {
  const pointCount = boundedPointCount(maxPoints);
  if (pointCount === 0) return emptyFormationParticles();
  const preparedPosition = geometry.getAttribute("formationPosition");
  const preparedColor = geometry.getAttribute("formationColor");
  if (
    preparedPosition?.itemSize === 3 &&
    preparedColor?.itemSize === 3 &&
    preparedPosition.count > 0 &&
    preparedPosition.count <= HARD_MAX_POINTS &&
    preparedColor.count === preparedPosition.count &&
    preparedPosition.array instanceof Float32Array &&
    preparedColor.array instanceof Float32Array &&
    preparedPosition.array.every(Number.isFinite) &&
    preparedColor.array.every(Number.isFinite)
  ) {
    const count = Math.min(pointCount, preparedPosition.count);
    const output = new THREE.BufferGeometry();
    for (const [name, attribute] of [
      ["position", preparedPosition],
      ["color", preparedColor],
      ["aFrom", preparedPosition],
      ["aFromColor", preparedColor],
    ] as const)
      output.setAttribute(
        name,
        new THREE.Float32BufferAttribute(
          attribute.array.slice(0, count * 3),
          3,
        ),
      );
    output.computeBoundingBox();
    output.computeBoundingSphere();
    // Worker-prepared samples carry no normals (they would count against the
    // asset byte budget); shade them as a rounded volume instead.
    output.setAttribute(
      "normal",
      radialNormals(
        output.getAttribute("position").array as Float32Array,
        output.boundingBox,
      ),
    );
    return output;
  }
  const positionAttribute = geometry.getAttribute("position") as
    FormationAttribute | undefined;
  if (!positionAttribute) return emptyFormationParticles();
  const position = attributeView(positionAttribute);
  const view = (name: string) =>
    optionalView(geometry.getAttribute(name) as FormationAttribute | undefined);
  const color = view("color");
  const uv = view("uv");
  const fromAttribute = view("aFrom");
  const fromColorAttribute = view("aFromColor");
  const triangles = collectTriangles(
    geometry,
    position,
    color,
    uv,
    fromAttribute,
    fromColorAttribute,
  );
  if (!triangles) return emptyFormationParticles();
  const { vertices, areas, count } = triangles;
  const from = fromAttribute ?? position;
  const fromColor = fromColorAttribute ?? color;
  const normal = view("normal");

  let largestArea = 0;
  for (let triangle = 0; triangle < count; triangle++)
    largestArea = Math.max(largestArea, areas[triangle]);
  const cumulative = new Float64Array(count);
  let totalWeight = 0;
  for (let triangle = 0; triangle < count; triangle++) {
    totalWeight += areas[triangle] / largestArea;
    cumulative[triangle] = totalWeight;
  }

  const positions = new Float32Array(pointCount * 3);
  const colors = new Float32Array(pointCount * 3);
  const fromPositions = new Float32Array(pointCount * 3);
  const fromColors = new Float32Array(pointCount * 3);
  const normals = new Float32Array(pointCount * 3);
  const corners = new Float64Array(9);
  const cross = new Float64Array(3);
  for (let sample = 0; sample < pointCount; sample++) {
    // Stable [0, 1) sequences with no dependency on Math.random().
    const triangleProbe = fractional((sample + 1.5) * GOLDEN_RATIO);
    const barycentricRootProbe = fractional(
      (sample + 0.5) * TRIANGLE_PROBE_RATIO,
    );
    const barycentricSplitProbe = fractional(
      (sample + 0.25) * 0.5698402909980532,
    );
    const targetWeight = triangleProbe * totalWeight;
    let low = 0;
    let high = count - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (targetWeight < cumulative[middle]) high = middle;
      else low = middle + 1;
    }
    const a = vertices[low * 3];
    const b = vertices[low * 3 + 1];
    const c = vertices[low * 3 + 2];
    const root = Math.sqrt(barycentricRootProbe);
    const wa = 1 - root;
    const wb = root * (1 - barycentricSplitProbe);
    const wc = root * barycentricSplitProbe;
    const offset = sample * 3;
    interpolate(positions, offset, position, a, b, c, wa, wb, wc);
    if (color) interpolate(colors, offset, color, a, b, c, wa, wb, wc);
    else interpolateWhite(colors, offset, wa, wb, wc);
    if (texture && uv) {
      const sampled = sampleTexture(texture, [
        blend(uv, a, b, c, 0, wa, wb, wc),
        blend(uv, a, b, c, 1, wa, wb, wc),
      ]);
      colors[offset] *= sampled[0];
      colors[offset + 1] *= sampled[1];
      colors[offset + 2] *= sampled[2];
    }
    interpolate(fromPositions, offset, from, a, b, c, wa, wb, wc);
    if (fromColor)
      interpolate(fromColors, offset, fromColor, a, b, c, wa, wb, wc);
    else interpolateWhite(fromColors, offset, wa, wb, wc);
    cornerNormals(position, normal, a, b, c, areas[low], corners, cross);
    for (let axis = 0; axis < 3; axis++)
      normals[offset + axis] =
        corners[axis] * wa + corners[3 + axis] * wb + corners[6 + axis] * wc;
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

/** Run in the decode worker before accounting for cache/transfer byte limits. */
export function prepareFormationParticles(
  geometry: THREE.BufferGeometry,
  texture?: FormationTextureSample,
): void {
  geometry.userData.formationArea = formationSurfaceArea(geometry);
  const particles = formationParticles(geometry, DEFAULT_MAX_POINTS, texture);
  geometry.setAttribute(
    "formationPosition",
    particles.getAttribute("position").clone(),
  );
  geometry.setAttribute(
    "formationColor",
    particles.getAttribute("color").clone(),
  );
  particles.dispose();
}
