import { describe, expect, it } from "vitest";
import {
  bandEnergy,
  colourClusters,
  deltaE2000,
  edgeDensity,
  edgeDensityHalf,
  flicker,
  lumaOf,
  meanAbsoluteDifference,
  polygonMask,
  rgbToLab,
  shapeMetrics,
  valueRange,
} from "../scripts/detail-bench/metrics.mjs";
import { compareRuns, deltaThreshold } from "../scripts/detail-bench/gallery.mjs";

const W = 128;
const H = 128;

function image(fn: (x: number, y: number) => number | [number, number, number]) {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = fn(x, y);
      const [r, g, b] = Array.isArray(v) ? v : [v, v, v];
      const p = (y * W + x) * 4;
      rgba[p] = r;
      rgba[p + 1] = g;
      rgba[p + 2] = b;
      rgba[p + 3] = 255;
    }
  return rgba;
}

/** Deterministic xorshift noise in -1..1. */
function noise(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

const checkerboard = image((x, y) => ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 200 : 60));
const gradient = image((x) => Math.round(60 + (140 * x) / (W - 1)));
const flat = image(() => 128);
const rand = noise(7);
const grain = image(() => Math.max(0, Math.min(255, Math.round(128 + 40 * rand()))));

const luma = (rgba: Uint8Array) => lumaOf(rgba, W, H);

describe("detail bench image metrics", () => {
  it("a checkerboard beats a smooth gradient on E_full and HB", () => {
    const board = luma(checkerboard);
    const ramp = luma(gradient);
    expect(edgeDensity(board, W, H)!).toBeGreaterThan(0.2);
    expect(edgeDensity(ramp, W, H)!).toBe(0);
    expect(edgeDensity(board, W, H)!).toBeGreaterThan(edgeDensity(ramp, W, H)!);
    expect(bandEnergy(board, W, H)!).toBeGreaterThan(10 * bandEnergy(ramp, W, H)!);
    expect(edgeDensityHalf(board, W, H)!).toBeGreaterThan(0.2);
  });

  it("a flat image scores 0", () => {
    const l = luma(flat);
    expect(edgeDensity(l, W, H)).toBe(0);
    expect(edgeDensityHalf(l, W, H)).toBe(0);
    expect(bandEnergy(l, W, H)).toBeCloseTo(0, 6);
    expect(valueRange(l, undefined)).toBe(0);
  });

  it("per-pixel noise raises E_full but E_half stays at 10% or less of the checkerboard's", () => {
    const g = luma(grain);
    const board = luma(checkerboard);
    const full = edgeDensity(g, W, H)!;
    const half = edgeDensityHalf(g, W, H)!;
    expect(full).toBeGreaterThan(edgeDensity(luma(flat), W, H)! + 0.05);
    expect(half).toBeLessThanOrEqual(0.1 * edgeDensityHalf(board, W, H)!);
  });

  it("a gear silhouette beats a disc on S and concavity", () => {
    const cx = W / 2;
    const cy = H / 2;
    const disc = polygonMask(
      Array.from({ length: 96 }, (_, i) => {
        const a = (i / 96) * Math.PI * 2;
        return [cx + 40 * Math.cos(a), cy + 40 * Math.sin(a)];
      }),
      W,
      H,
    );
    const gear = polygonMask(
      Array.from({ length: 192 }, (_, i) => {
        const a = (i / 192) * Math.PI * 2;
        const tooth = Math.floor((i / 192) * 24) % 2 ? 46 : 34;
        return [cx + tooth * Math.cos(a), cy + tooth * Math.sin(a)];
      }),
      W,
      H,
    );
    const d = shapeMetrics(disc, W, H);
    const g = shapeMetrics(gear, W, H);
    expect(d.S!).toBeGreaterThan(0.9);
    expect(d.S!).toBeLessThan(1.15);
    expect(d.concavity!).toBeLessThan(0.03);
    expect(g.S!).toBeGreaterThan(1.5 * d.S!);
    expect(g.concavity!).toBeGreaterThan(d.concavity! + 0.05);
  });

  it("counts Lab colour clusters and ignores slivers", () => {
    const mask = new Uint8Array(W * H).fill(1);
    const twoTone = image((x) => (x < W / 2 ? [200, 40, 40] : [40, 40, 200]));
    expect(colourClusters(twoTone, mask)).toBe(2);
    const sliver = image((x, y) => (x === 0 && y < 10 ? [0, 255, 0] : [200, 40, 40]));
    expect(colourClusters(sliver, mask)).toBe(1);
    expect(colourClusters(flat, mask)).toBe(1);
  });

  it("measures flicker and image differences", () => {
    const mask = new Uint8Array(W * H).fill(1);
    expect(flicker(checkerboard, checkerboard, mask)).toBe(0);
    expect(flicker(checkerboard, flat, mask)!).toBeGreaterThan(10);
    expect(meanAbsoluteDifference(flat, flat)).toBe(0);
    expect(meanAbsoluteDifference(flat, image(() => 130))).toBeCloseTo(2, 6);
  });

  it("implements CIEDE2000 on reference pairs", () => {
    // Sharma, Wu and Dalal (2005) test data, pairs 1 and 17.
    expect(deltaE2000([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 3);
    expect(deltaE2000([50, 2.5, 0], [56, -27, -3])).toBeCloseTo(31.903, 2);
    const white = rgbToLab(255, 255, 255);
    expect(white[0]).toBeCloseTo(100, 1);
  });

  it("counts a delta only above max(3 x noise, 5%)", () => {
    const noise = { perMetric: { E_half: { maxRel: 0.03 }, HB: { maxRel: 0.001 } } };
    expect(deltaThreshold(noise, "E_half")).toBeCloseTo(0.09, 6);
    expect(deltaThreshold(noise, "HB")).toBe(0.05);
    expect(deltaThreshold(null, "S")).toBe(0.05);
    const grouped = { ...noise, summary: { "phone/all": { E_half: 0.001 } } };
    expect(deltaThreshold(grouped, "E_half", "phone/all")).toBe(0.05);
    expect(deltaThreshold(grouped, "E_half", "desktop/all")).toBeCloseTo(0.09, 6);
    const run = (E_half: number, HB: number, blobIndex: number) => ({
      visual: {
        summary: { "phone/all": { E_half, HB, blobIndex } },
        worlds: {
          astra: {
            phone: {
              cameras: { zoom: { objects: { E_half, HB }, blobIndex } },
            },
          },
        },
      },
    });
    const deltas = compareRuns(run(0.1, 0.03, 0.4), run(0.108, 0.036, 0.2), noise);
    const phone = deltas.summary["phone/all"];
    expect(phone.E_half.verdict).toBe("within noise");
    expect(phone.HB.verdict).toBe("better");
    expect(phone.blobIndex.verdict).toBe("better");
    expect(compareRuns(run(0.1, 0.03, 0.2), run(0.1, 0.03, 0.4), noise).summary["phone/all"].blobIndex.verdict).toBe("worse");
    expect(deltas.captures["astra/phone/zoom"].HB.significant).toBe(true);
    expect(deltas.captures["astra/phone/zoom"].E_half.significant).toBe(false);
  });

  it("compares summary medians only over the captures both runs have", () => {
    const capture = (E_half: number) => ({ objects: { E_half }, blobIndex: 0.2 });
    // The baseline covers two worlds; the quick run only re-captures astra, unchanged.
    const baseline = {
      visual: {
        summary: { "phone/all": { E_half: 0.3 } },
        worlds: {
          astra: { phone: { cameras: { zoom: capture(0.1), overview: capture(0.1) } } },
          courier: { phone: { cameras: { zoom: capture(0.5), overview: capture(0.5) } } },
        },
      },
    };
    const quick = {
      visual: {
        summary: { "phone/all": { E_half: 0.1 } },
        worlds: { astra: { phone: { cameras: { zoom: capture(0.1), overview: capture(0.1) } } } },
      },
    };
    const deltas = compareRuns(baseline, quick, null);
    expect(deltas.compared).toEqual({ captures: 2, onlyBefore: 2, onlyAfter: 0 });
    expect(deltas.summary["phone/all"].E_half.before).toBe(0.1);
    expect(deltas.summary["phone/all"].E_half.verdict).toBe("within noise");
    expect(deltas.summary["phone/play+zoom"].E_half.after).toBe(0.1);
    expect(Object.keys(deltas.captures)).toEqual(["astra/phone/zoom", "astra/phone/overview"]);
  });
});
