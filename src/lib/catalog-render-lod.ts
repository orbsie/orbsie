import { BufferAttribute, BufferGeometry } from "three";
import type { GeneratedRenderLOD } from "./generated-render-lod";

/** Reductions retain an exact planar surface and discard only its interior corners. */
export const MAX_CATALOG_LOD_SOURCE_VERTICES = 65_000;
const MIN_SOURCE_TRIANGLES = 64;
const MAX_FAN_TRIANGLES = 8;
const ATTRIBUTE_SIZES = { position: 3, normal: 3, color: 3, uv: 2 };
type AttributeName = keyof typeof ATTRIBUTE_SIZES;

export interface CatalogLODPrimitive {
  readonly start: number;
  readonly count: number;
}

export interface CatalogDisplayLODTransfer {
  readonly attributes: Partial<Record<AttributeName, Float32Array>>;
  readonly index: Uint16Array;
  readonly maxDisplacement: number;
}

function validAttributes(source: BufferGeometry) {
  const position = source.getAttribute("position");
  if (
    source.index ||
    !source.boundingBox ||
    source.boundingBox.isEmpty() ||
    !position ||
    position.count < 3 * MIN_SOURCE_TRIANGLES ||
    position.count > MAX_CATALOG_LOD_SOURCE_VERTICES ||
    position.count % 3 !== 0
  )
    return;
  const entries: [AttributeName, Float32Array][] = [];
  for (const [name, attribute] of Object.entries(source.attributes)) {
    if (name === "formationPosition" || name === "formationColor") continue;
    const size = ATTRIBUTE_SIZES[name as AttributeName];
    if (
      !Object.hasOwn(ATTRIBUTE_SIZES, name) ||
      attribute.normalized ||
      attribute.itemSize !== size ||
      attribute.count !== position.count ||
      !(attribute.array instanceof Float32Array) ||
      !attribute.array.every(Number.isFinite)
    )
      return;
    entries.push([name as AttributeName, attribute.array]);
  }
  return entries;
}

function orient(
  x: number[],
  y: number[],
  a: number,
  b: number,
  c: number,
): number {
  return (x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a]);
}

/** Retriangulate an affine, strictly convex disk using only old boundary corners. */
function flatFan(
  center: number,
  triangles: readonly number[],
  corners: Uint32Array,
  attributes: readonly [AttributeName, Float32Array][],
  positions: Float32Array,
) {
  if (triangles.length < 3 || triangles.length > MAX_FAN_TRIANGLES) return;
  const links = new Map<number, number>();
  for (const triangle of triangles) {
    const start = triangle * 3;
    let pivot = 0;
    while (pivot < 3 && corners[start + pivot] !== center) pivot++;
    const from = corners[start + ((pivot + 1) % 3)];
    const to = corners[start + ((pivot + 2) % 3)];
    if (from === to || links.has(from)) return;
    links.set(from, to);
  }
  const ring = [links.keys().next().value!];
  while (ring.length < triangles.length) {
    const next = links.get(ring.at(-1)!);
    if (next === undefined || ring.includes(next)) return;
    ring.push(next);
  }
  if (links.get(ring.at(-1)!) !== ring[0]) return;

  const points = [...ring, center];
  const a = ring[0] * 3,
    b = ring[1] * 3,
    c = ring[2] * 3;
  const u = [
    positions[b] - positions[a],
    positions[b + 1] - positions[a + 1],
    positions[b + 2] - positions[a + 2],
  ];
  const v = [
    positions[c] - positions[a],
    positions[c + 1] - positions[a + 1],
    positions[c + 2] - positions[a + 2],
  ];
  const normal = [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const magnitudes = normal.map(Math.abs);
  const dominant = magnitudes.indexOf(Math.max(...magnitudes));
  const x = points.map((index) => positions[3 * index + ((dominant + 1) % 3)]);
  const y = points.map((index) => positions[3 * index + ((dominant + 2) % 3)]);
  const elevation = points.map((index) => positions[3 * index + dominant]);
  const span = Math.max(
    Math.max(...x) - Math.min(...x),
    Math.max(...y) - Math.min(...y),
  );
  const epsilon = span * span * 1e-8;
  const area = orient(x, y, 0, 1, 2);
  if (!(Math.abs(area) > epsilon)) return;
  const sign = Math.sign(area);
  for (let index = 0; index < ring.length; index++) {
    const next = (index + 1) % ring.length;
    for (let point = 0; point < points.length; point++) {
      if (point === index || point === next) continue;
      if (orient(x, y, index, next, point) * sign <= epsilon) return;
    }
  }

  let maxResidual = 0;
  for (let index = 3; index < points.length; index++) {
    const wa = orient(x, y, index, 1, 2) / area;
    const wb = orient(x, y, 0, index, 2) / area;
    const wc = 1 - wa - wb;
    const residual = Math.abs(
      wa * elevation[0] +
        wb * elevation[1] +
        wc * elevation[2] -
        elevation[index],
    );
    if (residual > span * 1e-6) return;
    maxResidual = Math.max(maxResidual, residual);
    for (const [name, values] of attributes) {
      if (name === "position") continue;
      const size = ATTRIBUTE_SIZES[name];
      for (let channel = 0; channel < size; channel++) {
        const v0 = values[points[0] * size + channel];
        const v1 = values[points[1] * size + channel];
        const v2 = values[points[2] * size + channel];
        const actual = values[points[index] * size + channel];
        if (
          Math.abs(wa * v0 + wb * v1 + wc * v2 - actual) >
          1e-6 * Math.max(1, Math.abs(actual))
        )
          return;
      }
    }
  }
  const output: number[] = [];
  for (let index = 1; index < ring.length - 1; index++)
    output.push(ring[0], ring[index], ring[index + 1]);
  // The old and new surfaces may deviate to either side of the fitted plane.
  return { corners: output, displacement: 2 * maxResidual };
}

export function deriveCatalogDisplayLOD(
  source: BufferGeometry,
  primitives: readonly CatalogLODPrimitive[],
): CatalogDisplayLODTransfer | undefined {
  const attributes = validAttributes(source);
  if (!attributes) return;
  const positions = source.getAttribute("position").array as Float32Array;
  const outputCorners: number[] = [];
  let nextStart = 0;
  let maxDisplacement = 0;
  for (const { start, count } of primitives) {
    if (
      start !== nextStart ||
      !Number.isSafeInteger(count) ||
      count < 3 ||
      count % 3 ||
      start + count > positions.length / 3
    )
      return;
    nextStart += count;
    // A corner is welded only to an identical position and identical visible
    // attributes inside its one source primitive, preserving atlas seams.
    const bySignature = new Map<string, number>();
    const incidence = new Map<number, number[]>();
    const corners = new Uint32Array(count);
    for (let corner = 0; corner < count; corner++) {
      const original = start + corner;
      let signature = "";
      for (const [name, values] of attributes) {
        const size = ATTRIBUTE_SIZES[name];
        for (let component = 0; component < size; component++)
          signature += `${values[original * size + component]},`;
      }
      const index = bySignature.get(signature) ?? original;
      bySignature.set(signature, index);
      corners[corner] = index;
      const incident = incidence.get(index);
      const triangle = Math.floor(corner / 3);
      // Saturate instead of collecting unbounded incidences at dense poles.
      if (!incident) incidence.set(index, [triangle]);
      else if (incident.length <= MAX_FAN_TRIANGLES) incident.push(triangle);
    }
    const removed = new Uint8Array(count / 3);
    const replacements = new Map<number, number[]>();
    for (const [center, incident] of incidence) {
      if (incident.some((triangle) => removed[triangle])) continue;
      const replacement = flatFan(
        center,
        incident,
        corners,
        attributes,
        positions,
      );
      if (!replacement) continue;
      for (const triangle of incident) removed[triangle] = 1;
      replacements.set(incident[0], replacement.corners);
      maxDisplacement = Math.max(maxDisplacement, replacement.displacement);
    }
    for (let triangle = 0; triangle < removed.length; triangle++) {
      const replacement = replacements.get(triangle);
      if (replacement) outputCorners.push(...replacement);
      else if (!removed[triangle])
        outputCorners.push(
          corners[triangle * 3],
          corners[triangle * 3 + 1],
          corners[triangle * 3 + 2],
        );
    }
  }
  if (
    nextStart !== positions.length / 3 ||
    outputCorners.length > nextStart * 0.9
  )
    return;
  const used = new Map<number, number>();
  const index = new Uint16Array(outputCorners.length);
  for (const [corner, original] of outputCorners.entries()) {
    const value = used.get(original) ?? used.size;
    used.set(original, value);
    index[corner] = value;
  }
  const compact: CatalogDisplayLODTransfer["attributes"] = {};
  for (const [name, values] of attributes) {
    const size = ATTRIBUTE_SIZES[name];
    const output = new Float32Array(used.size * size);
    for (const [original, reduced] of used)
      for (let component = 0; component < size; component++)
        output[reduced * size + component] =
          values[original * size + component];
    compact[name] = output;
  }
  return { attributes: compact, index, maxDisplacement };
}

export function catalogDisplayLODBytes(lod: CatalogDisplayLODTransfer): number {
  return (
    lod.index.byteLength +
    Object.values(lod.attributes).reduce(
      (total, attribute) => total + attribute.byteLength,
      0,
    )
  );
}

export function reconstructCatalogDisplayLOD(
  source: BufferGeometry,
  transfer: CatalogDisplayLODTransfer | undefined,
): GeneratedRenderLOD | undefined {
  if (!transfer?.attributes || !(transfer.index instanceof Uint16Array)) return;
  const { attributes, index } = transfer;
  const count = (attributes.position?.length ?? 0) / 3;
  const exact = source.getAttribute("position");
  if (
    !exact ||
    !source.boundingBox ||
    !Number.isInteger(count) ||
    count < 3 ||
    count > exact.count ||
    !Number.isFinite(transfer.maxDisplacement) ||
    transfer.maxDisplacement < 0 ||
    index.length < 3 ||
    index.length % 3 !== 0 ||
    index.length > exact.count * 0.9 ||
    !index.every((value) => value < count)
  )
    return;
  const geometry = new BufferGeometry();
  for (const [name, size] of Object.entries(ATTRIBUTE_SIZES)) {
    const attribute = attributes[name as AttributeName];
    if (
      Boolean(attribute) !== source.hasAttribute(name) ||
      (attribute &&
        (!(attribute instanceof Float32Array) ||
          attribute.length !== count * size ||
          !attribute.every(Number.isFinite)))
    ) {
      geometry.dispose();
      return;
    }
    if (attribute)
      geometry.setAttribute(name, new BufferAttribute(attribute, size));
  }
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingBox();
  if (!geometry.boundingBox?.equals(source.boundingBox)) {
    geometry.dispose();
    return;
  }
  geometry.boundingSphere = source.boundingSphere?.clone() ?? null;
  return {
    geometry,
    boundsDrift: 0,
    silhouetteDifference: 0,
    maxDisplacement: transfer.maxDisplacement,
  };
}
