import {
  MAX_CATALOG_SURFACE_PREPARED_VERTICES,
  MAX_CATALOG_SURFACE_REGION_DIMENSION,
  MAX_CATALOG_SURFACE_SOURCE_VERTICES,
} from "./catalog-material-profile.mjs";

const MAX_REGIONS = 4096;
const BARYCENTRIC_EPSILON = 1e-12;

function channelToLinear(byte) {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** Merge neighboring texels with identical surface visibility and emission. */
export function catalogMaterialRegions({
  mask,
  emitter,
  alphaCutoff,
  emissiveFactor = [1, 1, 1],
}) {
  const image = mask ?? emitter;
  if (!image)
    throw new Error("Catalog material profile requires image pixels.");
  const { width, height } = image;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_CATALOG_SURFACE_REGION_DIMENSION ||
    height > MAX_CATALOG_SURFACE_REGION_DIMENSION
  )
    throw new Error(
      "Catalog material region image exceeds its dimension limit.",
    );
  for (const map of [mask, emitter]) {
    if (
      map &&
      (map.width !== width ||
        map.height !== height ||
        map.pixels.length !== width * height * 4)
    )
      throw new Error(
        "Catalog material region maps must have matching RGBA dimensions.",
      );
  }

  const alphaThreshold = (alphaCutoff ?? 0) * 255;
  const keyFor = (x, y) => {
    if (x === width) return -1;
    const offset = (y * width + x) * 4;
    if (mask && mask.pixels[offset + 3] < alphaThreshold) return -1;
    return emitter
      ? (emitter.pixels[offset] << 16) |
          (emitter.pixels[offset + 1] << 8) |
          emitter.pixels[offset + 2]
      : 0;
  };
  const regions = [];
  let previousRow = new Map();
  let hasHole = false;
  let hasEmission = false;
  for (let y = 0; y < height; y++) {
    const row = new Map();
    for (let start = 0; start < width;) {
      const rgb = keyFor(start, y);
      let end = start + 1;
      while (end < width && keyFor(end, y) === rgb) end++;
      if (rgb < 0) hasHole = true;
      else {
        hasEmission ||=
          (emissiveFactor[0] > 0 && ((rgb >>> 16) & 255) > 0) ||
          (emissiveFactor[1] > 0 && ((rgb >>> 8) & 255) > 0) ||
          (emissiveFactor[2] > 0 && (rgb & 255) > 0);
        const signature = `${start},${end},${rgb}`;
        let region = previousRow.get(signature);
        if (region) region.maxV = (y + 1) / height;
        else {
          if (regions.length >= MAX_REGIONS)
            throw new Error("Catalog material exceeds the texel region limit.");
          region = {
            minU: start / width,
            maxU: end / width,
            minV: y / height,
            maxV: (y + 1) / height,
            emission: [
              channelToLinear((rgb >>> 16) & 255),
              channelToLinear((rgb >>> 8) & 255),
              channelToLinear(rgb & 255),
            ],
          };
          regions.push(region);
        }
        row.set(signature, region);
      }
      start = end;
    }
    previousRow = row;
  }
  if (!regions.length || (mask && !hasHole) || (emitter && !hasEmission))
    throw new Error(
      "Catalog material pixels must contain the declared cutout and emission.",
    );
  return regions;
}

function clip(polygon, axis, value, direction) {
  const clipped = [];
  let last = polygon.at(-1);
  let lastDistance = (last[axis] - value) * direction;
  for (const next of polygon) {
    const distance = (next[axis] - value) * direction;
    if (distance >= 0 !== lastDistance >= 0) {
      const t = lastDistance / (lastDistance - distance);
      clipped.push(last.map((n, index) => n + (next[index] - n) * t));
    }
    if (distance >= 0) clipped.push(next);
    last = next;
    lastDistance = distance;
  }
  return clipped;
}

function clipToRegion(triangle, region) {
  let polygon = triangle;
  for (const [axis, boundary, direction] of [
    [0, region.minU, 1],
    [0, region.maxU, -1],
    [1, region.minV, 1],
    [1, region.maxV, -1],
  ]) {
    polygon = clip(polygon, axis, boundary, direction);
    if (polygon.length < 3) return [];
  }
  return polygon;
}

function intersectsAxis(low, high, start, end) {
  if (low === high) return start <= low && (low < end || end === 1);
  return low < end && high > start;
}

/**
 * Plan an exact nearest-sampled partition. Each emitted vertex carries UV
 * and two barycentric weights. Geometry buffers are allocated after planning.
 */
export function planCatalogMaterialTriangles(sources, regions, limit) {
  const sourceVertices = sources.reduce(
    (count, source) => count + source.count,
    0,
  );
  if (
    !Number.isSafeInteger(sourceVertices) ||
    sourceVertices > MAX_CATALOG_SURFACE_SOURCE_VERTICES
  )
    throw new Error("Catalog material exceeds the source triangle limit.");
  const maximum = Math.min(MAX_CATALOG_SURFACE_PREPARED_VERTICES, limit);
  const triangles = [];
  for (const source of sources) {
    if (!Number.isInteger(source.count) || source.count < 3 || source.count % 3)
      throw new Error("Catalog material requires complete source triangles.");
    for (let offset = 0; offset < source.count; offset += 3) {
      const corners = [0, 1, 2].map((index) => source.vertex(offset + index));
      const triangle = corners.map((index, corner) => {
        const [u, v] = source.uv(index);
        if (
          ![u, v].every(
            (value) => Number.isFinite(value) && value >= 0 && value <= 1,
          )
        )
          throw new Error(
            "Catalog material profile requires UVs within [0, 1].",
          );
        return [u, v, Number(corner === 1), Number(corner === 2)];
      });
      const us = triangle.map(([u]) => u);
      const vs = triangle.map(([, v]) => v);
      const minU = Math.min(...us);
      const maxU = Math.max(...us);
      const minV = Math.min(...vs);
      const maxV = Math.max(...vs);
      for (const region of regions) {
        if (
          !intersectsAxis(minU, maxU, region.minU, region.maxU) ||
          !intersectsAxis(minV, maxV, region.minV, region.maxV)
        )
          continue;
        const polygon = clipToRegion(triangle, region);
        const a = polygon[0];
        for (let i = 1; i + 1 < polygon.length; i++) {
          const b = polygon[i];
          const c = polygon[i + 1];
          const area =
            (b[2] - a[2]) * (c[3] - a[3]) - (b[3] - a[3]) * (c[2] - a[2]);
          if (Math.abs(area) <= BARYCENTRIC_EPSILON) continue;
          if ((triangles.length + 1) * 3 > maximum)
            throw new Error(
              "Catalog material exceeds the prepared triangle limit.",
            );
          triangles.push({
            corners,
            vertices: [a, b, c],
            emission: region.emission,
          });
        }
      }
    }
  }
  if (!triangles.length)
    throw new Error("Catalog material cutout removes all visible geometry.");
  return triangles;
}
