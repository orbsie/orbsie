/**
 * Packs raw PNG captures into the bench output: WebP screenshots under
 * images/<world>/<viewport>/<camera>.webp and half-resolution edge heat maps
 * (Sobel after a sigma-1 blur, the metric's edge map) under heat/.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { EDGE_THRESHOLD, decodeImage, edgeMap, encodeWebp, lumaOf } from "./metrics.mjs";

/** Maps edge strength to a dark-to-hot ramp; the metric threshold is the first orange. */
export function heatRgba(edges, width, height) {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < edges.length; i++) {
    const t = Math.min(1, edges[i] / (EDGE_THRESHOLD * 4));
    const p = i * 4;
    out[p] = Math.round(255 * Math.min(1, t * 2.2));
    out[p + 1] = Math.round(255 * Math.max(0, Math.min(1, (t - 0.25) * 1.6)));
    out[p + 2] = Math.round(255 * Math.max(0, Math.min(1, (t - 0.7) * 3.3)) + (1 - t) * 24);
    out[p + 3] = 255;
  }
  return out;
}

async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

export async function packImages(runDir, outDir, keys, { quality = 72, heat = true } = {}) {
  let bytes = 0;
  await pool(keys, 6, async ([world, viewport, camera]) => {
    const src = join(runDir, world, viewport, `${camera}.png`);
    if (!existsSync(src)) return;
    const image = await decodeImage(await readFile(src));
    const dest = join(outDir, "images", world, viewport);
    await mkdir(dest, { recursive: true });
    await encodeWebp(image.rgba, image.width, image.height, join(dest, `${camera}.webp`), { quality });
    bytes += (await stat(join(dest, `${camera}.webp`))).size;
    if (!heat) return;
    const edges = edgeMap(lumaOf(image.rgba, image.width, image.height), image.width, image.height);
    const heatDir = join(outDir, "heat", world, viewport);
    await mkdir(heatDir, { recursive: true });
    const half = { width: Math.round(image.width / 2), height: Math.round(image.height / 2) };
    await encodeWebp(heatRgba(edges, image.width, image.height), image.width, image.height, join(heatDir, `${camera}.webp`), { quality: 60, resize: half });
    bytes += (await stat(join(heatDir, `${camera}.webp`))).size;
  });
  return bytes;
}
