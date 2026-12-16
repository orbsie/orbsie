/**
 * Image metrics for the detail bench. Every metric is a pure function of
 * typed arrays; sharp is used only by decodeImage/encodeWebp at the edges.
 *
 * Conventions
 * - Images are RGBA Uint8 (sRGB), row-major, top row first.
 * - Luma is Rec. 709 weights on the encoded values, scaled to 0..1.
 * - Masks are Uint8Array (0 = out, non-zero = in) of the same size.
 *
 * Metrics (inside a mask)
 * - E_full: share of pixels whose Sobel gradient magnitude exceeds 0.06 after
 *   a sigma 1 Gaussian blur. Sobel is normalized so a hard step of height h
 *   between two pixel columns reads h.
 * - E_half: the same at half resolution (2x2 box average; a half-res pixel is
 *   in the mask when at least 2 of its 4 source pixels are). Headline metric:
 *   per-pixel grain averages out before the edge test.
 * - HB: RMS of the difference of Gaussians (sigma 0.7 minus sigma 2.5)
 *   divided by (mean luma + 0.05).
 * - V: luma p95 minus p5.
 * - S: P^2 / (4 pi A) per connected component (marching-squares perimeter),
 *   area-weighted. A disc reads about 1.
 * - concavity: 1 - area / convex hull area, area-weighted over components.
 * - C: Lab colour clusters at least deltaE2000 8 apart, each holding at least
 *   0.5% of the mask.
 * - F: mean |delta L*| between two renders offset by a quarter pixel.
 */

export const EDGE_THRESHOLD = 0.06;
export const CLUSTER_DELTA_E = 8;
export const CLUSTER_MIN_SHARE = 0.005;
export const MIN_COMPONENT_PIXELS = 24;

export function lumaOf(rgba, width, height) {
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4)
    out[i] = (0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]) / 255;
  return out;
}

function kernel(sigma) {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const weights = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-(i * i) / (2 * sigma * sigma));
    weights[i + radius] = w;
    sum += w;
  }
  for (let i = 0; i < weights.length; i++) weights[i] /= sum;
  return { weights, radius };
}

/** Separable Gaussian blur with clamped edges. */
export function gaussianBlur(src, width, height, sigma) {
  const { weights, radius } = kernel(sigma);
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = x + k < 0 ? 0 : x + k >= width ? width - 1 : x + k;
        acc += weights[k + radius] * src[row + xx];
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const yy = y + k < 0 ? 0 : y + k >= height ? height - 1 : y + k;
        acc += weights[k + radius] * tmp[yy * width + x];
      }
      out[y * width + x] = acc;
    }
  return out;
}

/** Sobel gradient magnitude, normalized so a hard step of h reads h. */
export function sobelMagnitude(src, width, height) {
  const out = new Float32Array(src.length);
  const at = (x, y) =>
    src[(y < 0 ? 0 : y >= height ? height - 1 : y) * width + (x < 0 ? 0 : x >= width ? width - 1 : x)];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const gx =
        (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) -
          at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) / 4;
      const gy =
        (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) -
          at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) / 4;
      out[y * width + x] = Math.hypot(gx, gy);
    }
  return out;
}

/** 2x2 box downsample of a scalar field and its mask. */
export function halfResolution(values, mask, width, height) {
  const w = Math.floor(width / 2);
  const h = Math.floor(height / 2);
  const outValues = new Float32Array(w * h);
  const outMask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = 2 * y * width + 2 * x;
      const b = a + width;
      outValues[y * w + x] = (values[a] + values[a + 1] + values[b] + values[b + 1]) / 4;
      if (mask)
        outMask[y * w + x] = (mask[a] ? 1 : 0) + (mask[a + 1] ? 1 : 0) + (mask[b] ? 1 : 0) + (mask[b + 1] ? 1 : 0) >= 2 ? 1 : 0;
    }
  return { values: outValues, mask: mask ? outMask : undefined, width: w, height: h };
}

const fullMask = (n) => new Uint8Array(n).fill(1);

function countIn(mask) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) n++;
  return n;
}

/** Share of in-mask pixels with a structural edge (E_full on luma). */
export function edgeDensity(luma, width, height, mask = fullMask(luma.length)) {
  const n = countIn(mask);
  if (!n) return null;
  const gradient = sobelMagnitude(gaussianBlur(luma, width, height, 1), width, height);
  let edges = 0;
  for (let i = 0; i < gradient.length; i++) if (mask[i] && gradient[i] > EDGE_THRESHOLD) edges++;
  return edges / n;
}

/** E_half: edge density after a 2x2 downsample. */
export function edgeDensityHalf(luma, width, height, mask = fullMask(luma.length)) {
  const half = halfResolution(luma, mask, width, height);
  return edgeDensity(half.values, half.width, half.height, half.mask);
}

/** Per-pixel gradient magnitude after the sigma 1 blur (for heat maps). */
export function edgeMap(luma, width, height) {
  return sobelMagnitude(gaussianBlur(luma, width, height, 1), width, height);
}

/** HB: DoG (0.7 - 2.5) RMS over (mean luma + 0.05). */
export function bandEnergy(luma, width, height, mask = fullMask(luma.length)) {
  const n = countIn(mask);
  if (!n) return null;
  const fine = gaussianBlur(luma, width, height, 0.7);
  const coarse = gaussianBlur(luma, width, height, 2.5);
  let energy = 0;
  let mean = 0;
  for (let i = 0; i < luma.length; i++)
    if (mask[i]) {
      const d = fine[i] - coarse[i];
      energy += d * d;
      mean += luma[i];
    }
  return Math.sqrt(energy / n) / (mean / n + 0.05);
}

/** Quantile of in-mask values (q in 0..1). */
export function maskedQuantiles(values, mask, qs) {
  const picked = [];
  for (let i = 0; i < values.length; i++) if (!mask || mask[i]) picked.push(values[i]);
  if (!picked.length) return qs.map(() => null);
  picked.sort((a, b) => a - b);
  return qs.map((q) => picked[Math.min(picked.length - 1, Math.max(0, Math.round(q * (picked.length - 1))))]);
}

/** V: luma p95 - p5. */
export function valueRange(luma, mask) {
  const [p5, p95] = maskedQuantiles(luma, mask, [0.05, 0.95]);
  return p5 === null ? null : p95 - p5;
}

export function maskedMean(values, mask) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < values.length; i++)
    if (!mask || mask[i]) {
      sum += values[i];
      n++;
    }
  return n ? sum / n : null;
}

/** 8-connected components of a binary mask: {labels, components:[{label, area}]}. */
export function components(mask, width, height) {
  const labels = new Int32Array(mask.length);
  const out = [];
  const stack = [];
  let next = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue;
    next++;
    let area = 0;
    labels[start] = next;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop();
      area++;
      const x = i % width;
      const y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          const j = yy * width + xx;
          if (mask[j] && !labels[j]) {
            labels[j] = next;
            stack.push(j);
          }
        }
    }
    out.push({ label: next, area });
  }
  return { labels, components: out };
}

/**
 * Perimeter of one labelled region by marching squares on pixel centres with
 * midpoint interpolation (pixels outside the image count as outside).
 */
export function regionPerimeter(labels, label, width, height) {
  const inside = (x, y) =>
    x >= 0 && y >= 0 && x < width && y < height && labels[y * width + x] === label ? 1 : 0;
  const diagonal = Math.SQRT1_2;
  let perimeter = 0;
  for (let y = -1; y < height; y++)
    for (let x = -1; x < width; x++) {
      const code =
        (inside(x, y) << 3) | (inside(x + 1, y) << 2) | (inside(x + 1, y + 1) << 1) | inside(x, y + 1);
      if (code === 0 || code === 15) continue;
      // Single-corner cases cut a corner (diagonal of a half cell); two
      // adjacent corners give a straight unit segment; opposite corners give
      // two diagonals.
      switch (code) {
        case 1: case 2: case 4: case 8:
        case 14: case 13: case 11: case 7:
          perimeter += diagonal;
          break;
        case 3: case 6: case 9: case 12:
          perimeter += 1;
          break;
        case 5: case 10:
          perimeter += 2 * diagonal;
          break;
      }
    }
  return perimeter;
}

function cross(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** Convex hull area of a labelled region (pixel-centre hull plus half-pixel border). */
export function regionHullArea(labels, label, width, height) {
  const points = [];
  for (let y = 0; y < height; y++) {
    let first = -1;
    let last = -1;
    for (let x = 0; x < width; x++)
      if (labels[y * width + x] === label) {
        if (first < 0) first = x;
        last = x;
      }
    if (first >= 0) {
      points.push([first - 0.5, y - 0.5], [first - 0.5, y + 0.5], [last + 0.5, y - 0.5], [last + 0.5, y + 0.5]);
    }
  }
  if (points.length < 3) return 0;
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const lower = [];
  for (const p of points) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  let area = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

/** S and concavity of a binary mask, area-weighted over its components. */
export function shapeMetrics(mask, width, height) {
  const { labels, components: parts } = components(mask, width, height);
  const kept = parts.filter((c) => c.area >= MIN_COMPONENT_PIXELS);
  if (!kept.length) return { S: null, concavity: null, components: 0, area: 0 };
  let total = 0;
  let s = 0;
  let concavity = 0;
  for (const part of kept) {
    const perimeter = regionPerimeter(labels, part.label, width, height);
    const hull = regionHullArea(labels, part.label, width, height);
    s += part.area * ((perimeter * perimeter) / (4 * Math.PI * part.area));
    concavity += part.area * (hull > 0 ? Math.max(0, 1 - part.area / hull) : 0);
    total += part.area;
  }
  return { S: s / total, concavity: concavity / total, components: kept.length, area: total };
}

// ------------------------------------------------------------------ colour --
function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
const LINEAR = new Float32Array(256).map((_, i) => srgbToLinear(i));

export function rgbToLab(r, g, b) {
  const R = LINEAR[r];
  const G = LINEAR[g];
  const B = LINEAR[b];
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(X);
  const fy = f(Y);
  const fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIEDE2000 colour difference. */
export function deltaE2000([L1, a1, b1], [L2, a2, b2]) {
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h = (a, b) => {
    if (a === 0 && b === 0) return 0;
    const v = Math.atan2(b, a) / rad;
    return v < 0 ? v + 360 : v;
  };
  const h1p = h(a1p, b1);
  const h2p = h(a2p, b2);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * rad) / 2);
  const Lmp = (L1 + L2) / 2;
  const Cmp = (C1p + C2p) / 2;
  let hmp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hmp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
    else hmp = (h1p + h2p) / 2;
  }
  const T =
    1 - 0.17 * Math.cos((hmp - 30) * rad) + 0.24 * Math.cos(2 * hmp * rad) +
    0.32 * Math.cos((3 * hmp + 6) * rad) - 0.2 * Math.cos((4 * hmp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hmp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lmp - 50) ** 2) / Math.sqrt(20 + (Lmp - 50) ** 2);
  const Sc = 1 + 0.045 * Cmp;
  const Sh = 1 + 0.015 * Cmp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt(
    (dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh),
  );
}

/**
 * C: greedy Lab clustering. Pixels are binned on a 4-unit Lab grid; bins are
 * visited by population and join the first cluster within deltaE2000 8, else
 * start one. Clusters with at least 0.5% of the mask count.
 */
export function colourClusters(rgba, mask, n = mask.length) {
  const bins = new Map();
  let total = 0;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    const p = i * 4;
    const key = (rgba[p] >> 2) * 4096 + (rgba[p + 1] >> 2) * 64 + (rgba[p + 2] >> 2);
    bins.set(key, (bins.get(key) ?? 0) + 1);
    total++;
  }
  if (!total) return null;
  const labBins = new Map();
  for (const [key, count] of bins) {
    const r = (Math.floor(key / 4096) << 2) + 2;
    const g = ((Math.floor(key / 64) % 64) << 2) + 2;
    const b = ((key % 64) << 2) + 2;
    const lab = rgbToLab(r, g, b);
    const qk = `${Math.round(lab[0] / 4)}:${Math.round(lab[1] / 4)}:${Math.round(lab[2] / 4)}`;
    const entry = labBins.get(qk);
    if (entry) {
      entry.count += count;
    } else labBins.set(qk, { lab, count });
  }
  const sorted = [...labBins.values()].sort((a, b) => b.count - a.count);
  const clusters = [];
  for (const bin of sorted) {
    const home = clusters.find((c) => deltaE2000(c.lab, bin.lab) <= CLUSTER_DELTA_E);
    if (home) home.count += bin.count;
    else clusters.push({ lab: bin.lab, count: bin.count });
  }
  return clusters.filter((c) => c.count / total >= CLUSTER_MIN_SHARE).length;
}

/** F: mean |delta L*| inside the mask between two renders. */
export function flicker(rgbaA, rgbaB, mask) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const p = i * 4;
    const la = rgbToLab(rgbaA[p], rgbaA[p + 1], rgbaA[p + 2])[0];
    const lb = rgbToLab(rgbaB[p], rgbaB[p + 1], rgbaB[p + 2])[0];
    sum += Math.abs(la - lb);
    n++;
  }
  return n ? sum / n : null;
}

/** Per-image mean absolute difference over RGB (0..255). */
export function meanAbsoluteDifference(rgbaA, rgbaB) {
  if (rgbaA.length !== rgbaB.length) return null;
  let sum = 0;
  let n = 0;
  for (let p = 0; p < rgbaA.length; p += 4) {
    sum += Math.abs(rgbaA[p] - rgbaB[p]) + Math.abs(rgbaA[p + 1] - rgbaB[p + 1]) + Math.abs(rgbaA[p + 2] - rgbaB[p + 2]);
    n += 3;
  }
  return n ? sum / n : null;
}

/** Fill a convex or simple polygon (screen px) into a mask. */
export function polygonMask(points, width, height) {
  const mask = new Uint8Array(width * height);
  if (points.length < 3) return mask;
  const minY = Math.max(0, Math.floor(Math.min(...points.map((p) => p[1]))));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(...points.map((p) => p[1]))));
  for (let y = minY; y <= maxY; y++) {
    const cy = y + 0.5;
    const xs = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      if ((a[1] <= cy && b[1] > cy) || (b[1] <= cy && a[1] > cy))
        xs.push(a[0] + ((cy - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5));
      const to = Math.min(width - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = from; x <= to; x++) mask[y * width + x] = 1;
    }
  }
  return mask;
}

/** Erode a mask by r pixels (square structuring element). */
export function erode(mask, width, height, r = 1) {
  let current = mask;
  for (let step = 0; step < r; step++) {
    const out = new Uint8Array(current.length);
    for (let y = 1; y < height - 1; y++)
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (
          current[i] && current[i - 1] && current[i + 1] && current[i - width] && current[i + width] &&
          current[i - width - 1] && current[i - width + 1] && current[i + width - 1] && current[i + width + 1]
        )
          out[i] = 1;
      }
    current = out;
  }
  return current;
}

/** Every per-mask metric at once. */
export function regionMetrics(rgba, luma, width, height, mask, { shape = true } = {}) {
  const pixels = countIn(mask);
  if (!pixels) return { pixels: 0 };
  const out = {
    pixels,
    E_full: edgeDensity(luma, width, height, mask),
    E_half: edgeDensityHalf(luma, width, height, mask),
    HB: bandEnergy(luma, width, height, mask),
    V: valueRange(luma, mask),
    meanLuma: maskedMean(luma, mask),
    C: colourClusters(rgba, mask),
  };
  if (shape) Object.assign(out, shapeMetrics(mask, width, height));
  return out;
}

// ------------------------------------------------------------------- I/O ---
export async function decodeImage(input) {
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height };
}

export async function encodeWebp(rgba, width, height, path, { quality = 80, resize } = {}) {
  const { default: sharp } = await import("sharp");
  let image = sharp(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), {
    raw: { width, height, channels: 4 },
  });
  if (resize) image = image.resize(resize.width, resize.height, { fit: "fill" });
  await image.webp({ quality, effort: 4 }).toFile(path);
}
