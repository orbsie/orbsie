/**
 * Turns raw captures (render.mjs) into metrics. Pure apart from file I/O.
 *
 * Per capture: metrics inside the union object mask (every non-floor entity),
 * inside a terrain band (ground and floor pixels within 6 m of an object's
 * footprint, by ray-plane intersection at y = 0), and per entity. Plus the
 * flicker F, the blob index, the avatar's projected height and the wall
 * top/front luma ratio for grid walls (astra's courier wall).
 *
 * Residency proxies (the placeholder boxes of entities beyond the full-
 * formation ceiling, e.g. 48 of stress-96's entities on phones) are drawn
 * outside entity roots. The ID pass labels them "other scene mesh", so they
 * are excluded from object and per-entity metrics and can fall inside the
 * terrain band. `proxies` counts them scene-wide (from readiness for
 * captures recorded before the per-capture count existed).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CLUSTER_MIN_SHARE,
  EDGE_THRESHOLD,
  colourClusters,
  decodeImage,
  erode,
  flicker,
  gaussianBlur,
  halfResolution,
  lumaOf,
  polygonMask,
  shapeMetrics,
  sobelMagnitude,
} from "./metrics.mjs";
import { isFloorBox } from "./render.mjs";

const OTHER = 255;
const BAND_METERS = 6;
const MIN_ENTITY_PIXELS = 150;
const GRID_ID = /-r\d+-c\d+$/;

function resampleLabels(labels, fromW, fromH, toW, toH) {
  if (fromW === toW && fromH === toH) return labels;
  const out = new Uint8Array(toW * toH);
  for (let y = 0; y < toH; y++) {
    const sy = Math.min(fromH - 1, Math.floor(((y + 0.5) * fromH) / toH));
    for (let x = 0; x < toW; x++) {
      const sx = Math.min(fromW - 1, Math.floor(((x + 0.5) * fromW) / toW));
      out[y * toW + x] = labels[sy * fromW + sx];
    }
  }
  return out;
}

// Column-major 4x4 helpers (three.js layout).
function mul(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
}
function invert(m) {
  const inv = new Array(16);
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  const d = 1 / det;
  inv[0] = (a11 * b11 - a12 * b10 + a13 * b09) * d;
  inv[1] = (a02 * b10 - a01 * b11 - a03 * b09) * d;
  inv[2] = (a31 * b05 - a32 * b04 + a33 * b03) * d;
  inv[3] = (a22 * b04 - a21 * b05 - a23 * b03) * d;
  inv[4] = (a12 * b08 - a10 * b11 - a13 * b07) * d;
  inv[5] = (a00 * b11 - a02 * b08 + a03 * b07) * d;
  inv[6] = (a32 * b02 - a30 * b05 - a33 * b01) * d;
  inv[7] = (a20 * b05 - a22 * b02 + a23 * b01) * d;
  inv[8] = (a10 * b10 - a11 * b08 + a13 * b06) * d;
  inv[9] = (a01 * b08 - a00 * b10 - a03 * b06) * d;
  inv[10] = (a30 * b04 - a31 * b02 + a33 * b00) * d;
  inv[11] = (a21 * b02 - a20 * b04 - a23 * b00) * d;
  inv[12] = (a11 * b07 - a10 * b09 - a12 * b06) * d;
  inv[13] = (a00 * b09 - a01 * b07 + a02 * b06) * d;
  inv[14] = (a31 * b01 - a30 * b03 - a32 * b00) * d;
  inv[15] = (a20 * b03 - a21 * b01 + a22 * b00) * d;
  return inv;
}
function transform(m, [x, y, z]) {
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  return [
    (m[0] * x + m[4] * y + m[8] * z + m[12]) / w,
    (m[1] * x + m[5] * y + m[9] * z + m[13]) / w,
    (m[2] * x + m[6] * y + m[10] * z + m[14]) / w,
    w,
  ];
}

/** Project a world point to image pixels; null when behind the camera. */
export function projector(matrices, width, height) {
  const viewProjection = mul(matrices.projection, matrices.view);
  return (point) => {
    const [x, y, z, w] = transform(viewProjection, point);
    if (w <= 0 || z > 1) return null;
    return [((x + 1) / 2) * width, ((1 - y) / 2) * height];
  };
}

function boxCorners(min, max) {
  const out = [];
  for (let i = 0; i < 8; i++)
    out.push([i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]);
  return out;
}

function hull2d(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), pts[i]) <= 0) upper.pop();
    upper.push(pts[i]);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

const round = (v, d = 4) => (v === null || v === undefined || !Number.isFinite(v) ? null : +v.toFixed(d));

/** Analyze one capture directory entry. */
export async function analyzeCapture(dir, name, capture, report) {
  const image = await decodeImage(await readFile(join(dir, `${name}.png`)));
  const { rgba, width, height } = image;
  const rawLabels = new Uint8Array(await readFile(join(dir, `${name}.labels.bin`)));
  const labels = resampleLabels(rawLabels, capture.labels.width, capture.labels.height, width, height);
  const ids = capture.labels.ids;
  const entityById = new Map(capture.entities.map((e) => [e.id, e]));
  const floorLabels = new Set();
  ids.forEach((id, i) => {
    const e = entityById.get(id);
    if (e && isFloorBox(e.min, e.max)) floorLabels.add(i + 1);
  });
  const n = width * height;
  const luma = lumaOf(rgba, width, height);
  const edges = sobelMagnitude(gaussianBlur(luma, width, height, 1), width, height);
  const half = halfResolution(luma, undefined, width, height);
  const halfEdges = sobelMagnitude(gaussianBlur(half.values, half.width, half.height, 1), half.width, half.height);
  const fine = gaussianBlur(luma, width, height, 0.7);
  const coarse = gaussianBlur(luma, width, height, 2.5);

  // Object mask and terrain band.
  const objectMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const l = labels[i];
    if (l && l !== OTHER && !floorLabels.has(l)) objectMask[i] = 1;
  }
  const footprints = capture.entities
    .filter((e) => e.min && !isFloorBox(e.min, e.max))
    .map((e) => [e.min[0] - BAND_METERS, e.min[2] - BAND_METERS, e.max[0] + BAND_METERS, e.max[2] + BAND_METERS]);
  const bandMask = new Uint8Array(n);
  const inverse = invert(mul(capture.matrices.projection, capture.matrices.view));
  if (inverse && footprints.length)
    for (let y = 0; y < height; y++) {
      const ny = 1 - ((y + 0.5) / height) * 2;
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const l = labels[i];
        if (!(l === OTHER || floorLabels.has(l))) continue;
        const nx = ((x + 0.5) / width) * 2 - 1;
        const a = transform(inverse, [nx, ny, -1]);
        const b = transform(inverse, [nx, ny, 1]);
        const dy = b[1] - a[1];
        if (Math.abs(dy) < 1e-9) continue;
        const t = -a[1] / dy;
        if (t < 0 || t > 1) continue;
        const gx = a[0] + (b[0] - a[0]) * t;
        const gz = a[2] + (b[2] - a[2]) * t;
        for (const f of footprints)
          if (gx >= f[0] && gx <= f[2] && gz >= f[1] && gz <= f[3]) {
            bandMask[i] = 1;
            break;
          }
      }
    }

  // Per-label accumulation in one pass (labels 0..255, plus 256 = objects, 257 = band).
  const SLOTS = 258;
  const count = new Float64Array(SLOTS);
  const edgeCount = new Float64Array(SLOTS);
  const dog = new Float64Array(SLOTS);
  const lumaSum = new Float64Array(SLOTS);
  const lumaValues = Array.from({ length: SLOTS }, () => []);
  const add = (slot, i) => {
    count[slot]++;
    if (edges[i] > EDGE_THRESHOLD) edgeCount[slot]++;
    const d = fine[i] - coarse[i];
    dog[slot] += d * d;
    lumaSum[slot] += luma[i];
    lumaValues[slot].push(luma[i]);
  };
  for (let i = 0; i < n; i++) {
    const l = labels[i];
    if (l) add(l, i);
    if (objectMask[i]) add(256, i);
    if (bandMask[i]) add(257, i);
  }
  const halfCount = new Float64Array(SLOTS);
  const halfEdgeCount = new Float64Array(SLOTS);
  for (let y = 0; y < half.height; y++)
    for (let x = 0; x < half.width; x++) {
      const a = 2 * y * width + 2 * x;
      const quad = [a, a + 1, a + width, a + width + 1];
      const j = y * half.width + x;
      const isEdge = halfEdges[j] > EDGE_THRESHOLD;
      const tally = new Map();
      for (const q of quad) tally.set(labels[q], (tally.get(labels[q]) ?? 0) + 1);
      for (const [l, c] of tally)
        if (l && c >= 2) {
          halfCount[l]++;
          if (isEdge) halfEdgeCount[l]++;
        }
      let obj = 0;
      let band = 0;
      for (const q of quad) {
        obj += objectMask[q];
        band += bandMask[q];
      }
      if (obj >= 2) {
        halfCount[256]++;
        if (isEdge) halfEdgeCount[256]++;
      }
      if (band >= 2) {
        halfCount[257]++;
        if (isEdge) halfEdgeCount[257]++;
      }
    }
  const regionStats = (slot) => {
    if (!count[slot]) return { pixels: 0 };
    const sorted = lumaValues[slot].sort((a, b) => a - b);
    const mean = lumaSum[slot] / count[slot];
    return {
      pixels: count[slot],
      E_full: round(edgeCount[slot] / count[slot]),
      E_half: halfCount[slot] ? round(halfEdgeCount[slot] / halfCount[slot]) : null,
      HB: round(Math.sqrt(dog[slot] / count[slot]) / (mean + 0.05)),
      V: round(quantile(sorted, 0.95) - quantile(sorted, 0.05)),
      meanLuma: round(mean),
    };
  };
  const objects = regionStats(256);
  if (objects.pixels) {
    objects.C = colourClusters(rgba, objectMask);
    Object.assign(objects, roundShape(shapeMetrics(objectMask, width, height)));
  }
  const band = regionStats(257);
  if (band.pixels) band.C = colourClusters(rgba, bandMask);

  // Per entity: region stats plus shape and colour on its bounding-box crop.
  const bx0 = new Int32Array(256).fill(width);
  const by0 = new Int32Array(256).fill(height);
  const bx1 = new Int32Array(256).fill(-1);
  const by1 = new Int32Array(256).fill(-1);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      const l = labels[i];
      if (!l) continue;
      if (x < bx0[l]) bx0[l] = x;
      if (x > bx1[l]) bx1[l] = x;
      if (y < by0[l]) by0[l] = y;
      if (y > by1[l]) by1[l] = y;
    }
  const entities = {};
  ids.forEach((id, index) => {
    const label = index + 1;
    if (count[label] < MIN_ENTITY_PIXELS) return;
    const stats = regionStats(label);
    const x0 = bx0[label], x1 = bx1[label], y0 = by0[label], y1 = by1[label];
    const cw = x1 - x0 + 3;
    const ch = y1 - y0 + 3;
    const crop = new Uint8Array(cw * ch);
    const cropRgba = new Uint8Array(cw * ch * 4);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * width + x;
        if (labels[i] !== label) continue;
        const j = (y - y0 + 1) * cw + (x - x0 + 1);
        crop[j] = 1;
        cropRgba.set(rgba.subarray(i * 4, i * 4 + 4), j * 4);
      }
    Object.assign(stats, roundShape(shapeMetrics(crop, cw, ch)));
    stats.C = colourClusters(cropRgba, crop);
    stats.floor = floorLabels.has(label);
    stats.cssHeight = round((y1 - y0 + 1) / (width / capture.clip.width), 1);
    entities[id] = stats;
  });

  // Blob index: share of object pixels on entities with concavity < 0.05 and E_full < 0.05.
  let blobPixels = 0;
  let objectPixels = 0;
  for (const [id, stats] of Object.entries(entities)) {
    if (stats.floor) continue;
    objectPixels += stats.pixels;
    if (stats.concavity !== null && stats.concavity < 0.05 && stats.E_full < 0.05) blobPixels += stats.pixels;
  }

  const result = {
    size: { width, height },
    dpr: width / capture.clip.width,
    objects,
    terrainBand: band,
    blobIndex: objectPixels ? round(blobPixels / objectPixels) : null,
    entities,
    proxies: capture.proxies ?? report.readiness?.proxies ?? null,
    fullFormations: capture.entities.filter((e) => !e.proxy && e.meshes > 0).length,
    triangles: capture.entities.reduce((s, e) => s + (e.triangles || 0), 0),
  };

  if (capture.shifted) {
    const shifted = await decodeImage(await readFile(join(dir, `${name}.shift.png`)));
    if (shifted.width === width && shifted.height === height) result.F = round(flicker(rgba, shifted.rgba, objectMask));
  }

  // Avatar projected height (CSS px) on play cameras.
  const avatar = report.avatar;
  const box = name === "play-start" ? avatar?.start : name === "play-walk" ? avatar?.end : undefined;
  if (box) {
    const project = projector(capture.matrices, width, height);
    const ys = boxCorners(box.min, box.max).map(project).filter(Boolean).map((p) => p[1]);
    if (ys.length === 8) result.avatarCssHeight = round((Math.max(...ys) - Math.min(...ys)) / result.dpr, 1);
  }

  // Wall top/front luma ratio for grid walls.
  const walls = ids.map((id, i) => ({ id, label: i + 1 })).filter(({ id }) => GRID_ID.test(id));
  if (walls.length) {
    const project = projector(capture.matrices, width, height);
    const cam = capture.matrices.position;
    let top = 0, topN = 0, front = 0, frontN = 0;
    for (const { id, label } of walls) {
      const e = entityById.get(id);
      if (!e?.min || count[label] < MIN_ENTITY_PIXELS) continue;
      const own = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (labels[i] === label) own[i] = 1;
      const inner = erode(own, width, height, 2);
      const [x0, y0, z0] = e.min;
      const [x1, y1, z1] = e.max;
      const faces = {
        top: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]],
        "+z": [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
        "-z": [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]],
        "+x": [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]],
        "-x": [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
      };
      const normals = { "+z": [0, 0, 1], "-z": [0, 0, -1], "+x": [1, 0, 0], "-x": [-1, 0, 0] };
      const sample = (corners) => {
        const pts = corners.map(project);
        if (pts.some((p) => !p)) return null;
        const mask = polygonMask(hull2d(pts), width, height);
        let sum = 0, k = 0;
        for (let i = 0; i < n; i++) if (mask[i] && inner[i]) {
          sum += luma[i];
          k++;
        }
        return { sum, k };
      };
      const t = sample(faces.top);
      if (t && t.k) {
        top += t.sum;
        topN += t.k;
      }
      let best = null;
      for (const [key, normal] of Object.entries(normals)) {
        const c = faces[key].reduce((s, p) => s.map((v, i) => v + p[i] / 4), [0, 0, 0]);
        const toCam = cam.map((v, i) => v - c[i]);
        if (normal[0] * toCam[0] + normal[1] * toCam[1] + normal[2] * toCam[2] <= 0) continue;
        const s = sample(faces[key]);
        if (s && (!best || s.k > best.k)) best = s;
      }
      if (best && best.k) {
        front += best.sum;
        frontN += best.k;
      }
    }
    if (topN >= 200 && frontN >= 200)
      result.wallTopFront = { ratio: round(top / topN / (front / frontN)), topLuma: round((top / topN) * 255, 1), frontLuma: round((front / frontN) * 255, 1), pixels: [topN, frontN] };
  }
  return result;
}

function roundShape(shape) {
  return { S: round(shape.S), concavity: round(shape.concavity), components: shape.components };
}

/** Analyze every capture of one world/viewport directory. */
export async function analyzeWorldViewport(dir) {
  const report = JSON.parse(await readFile(join(dir, "capture.json"), "utf8"));
  const cameras = {};
  for (const [name, capture] of Object.entries(report.captures)) cameras[name] = await analyzeCapture(dir, name, capture, report);
  return {
    world: report.world,
    viewport: report.viewport,
    renderer: report.renderer?.renderer ?? null,
    readiness: report.readiness,
    restoreToSettledMs: report.restoreToSettledMs,
    shadowMapSize: report.scene?.shadowMapSize ?? null,
    pixelRatio: report.scene?.pixelRatio ?? null,
    proxies: report.readiness?.proxies ?? null,
    fullFormations: report.scene?.entities?.filter((e) => !e.proxy && e.meshes > 0).length ?? null,
    notes: report.notes,
    pageErrors: (report.errors ?? []).filter((e) => e.startsWith("pageerror")),
    cameras,
  };
}

export { CLUSTER_MIN_SHARE };
