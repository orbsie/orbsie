import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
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
import {
  bundleDelta,
  compareRuns,
  deltaThreshold,
  relativeChange,
  writeGallery,
} from "../scripts/detail-bench/gallery.mjs";
import { analyzeCapture } from "../scripts/detail-bench/analyze.mjs";
import { builtInFailures, evaluateGates, exportPassed, hasPerfGates } from "../scripts/detail-bench/gates.mjs";
import { createRouteLog, guardSummary, installGuard } from "../scripts/detail-bench/guard.mjs";
import { assertPortFree, resolveRunDir } from "../scripts/detail-bench/options.mjs";
import { skippedFromScratch } from "../scripts/detail-bench/player-build.mjs";
import { decodeImage, regionMetrics } from "../scripts/detail-bench/metrics.mjs";

const scratch: string[] = [];
async function tempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}
afterAll(async () => {
  await Promise.all(scratch.map((dir) => rm(dir, { recursive: true, force: true })));
});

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

/** A one-capture metrics.json document for comparison tests. */
function oneCapture(viewport: string, camera: string, m: Record<string, unknown>) {
  return { visual: { worlds: { astra: { [viewport]: { cameras: { [camera]: m } } } } } };
}

describe("detail bench comparison", () => {
  it("keeps relative deltas from a zero baseline finite", () => {
    // 98 of 216 baseline captures have blobIndex 0; a tiny change must not read as +1e6.
    expect(relativeChange("blobIndex", 0, 0.005)).toBeCloseTo(0.025, 6);
    expect(relativeChange("blobIndex", 0, 0.05)).toBeCloseTo(0.25, 6);
    expect(relativeChange("blobIndex", 0.5, 0.4)).toBeCloseTo(-0.2, 6);
    expect(relativeChange("E_half", 0, 0)).toBe(0);
    expect(relativeChange("E_half", 0.1, 0.12)).toBeCloseTo(0.2, 6);
    const run = (blobIndex: number) => oneCapture("phone", "zoom", { objects: { E_half: 0.1, E_full: 0.05 }, F: 0.1, blobIndex });
    const small = compareRuns(run(0), run(0.005), null);
    expect(small.summary["phone/play+zoom"].blobIndex.verdict).toBe("within noise");
    expect(small.summary["phone/play+zoom"].blobIndex.absolute).toBeCloseTo(0.005, 6);
    expect(small.captures["astra/phone/zoom"].blobIndex.significant).toBe(false);
    const big = compareRuns(run(0), run(0.05), null);
    expect(big.summary["phone/play+zoom"].blobIndex.relative).toBeCloseTo(0.25, 6);
    expect(big.summary["phone/play+zoom"].blobIndex.verdict).toBe("worse");
    const gone = compareRuns(run(0.05), run(0), null);
    expect(gone.summary["phone/play+zoom"].blobIndex.relative).toBeCloseTo(-0.25, 6);
    expect(gone.summary["phone/play+zoom"].blobIndex.verdict).toBe("better");
  });

  it("judges flicker per unit of edge density, not raw flicker", () => {
    const run = (E_full: number, F: number) => oneCapture("desktop", "zoom", { objects: { E_half: 2 * E_full, E_full }, F, blobIndex: 0 });
    // Twice the edges and twice the raw flicker: more detail, the same shimmer per edge.
    const detail = compareRuns(run(0.05, 0.1), run(0.1, 0.2), null).summary["desktop/play+zoom"];
    expect(detail.E_full.verdict).toBe("better");
    expect(detail.F.verdict).toBe("up");
    expect(detail.F_edge.verdict).toBe("within noise");
    // The same edges with twice the flicker is shimmer.
    const shimmer = compareRuns(run(0.05, 0.1), run(0.05, 0.2), null).summary["desktop/play+zoom"];
    expect(shimmer.F_edge.verdict).toBe("worse");
    // noise.json recorded before F_edge existed: its noise is the sum of its parts'.
    const noise = { perMetric: { F: { maxRel: 0.02 }, E_full: { maxRel: 0.01 } }, summary: { "desktop/all": { F: 0, E_full: 0.03 } } };
    expect(deltaThreshold(noise, "F_edge")).toBeCloseTo(0.09, 6);
    expect(deltaThreshold(noise, "F_edge", "desktop/all")).toBeCloseTo(0.09, 6);
  });

  it("reports bundle deltas only from a fresh player build", () => {
    const base = { runtimeJs: 1000, modelingWorker: 50 };
    const committed = bundleDelta(base, { source: "committed", runtimeJs: 1000 });
    expect(committed.deltaBytes).toBeUndefined();
    expect(committed.note).toMatch(/No fresh build/);
    const built = bundleDelta(base, { source: "built", runtimeJs: 1200, modelingWorker: 50, build: { exitCode: 0 } });
    expect(built.deltaBytes).toEqual({ runtimeJs: 200, modelingWorker: 0 });
    expect(bundleDelta(base, { source: "built", runtimeJs: 9e6, build: { exitCode: 1 } }).note).toMatch(/exited 1/);
  });

  it("writes a blind sheet that does not reveal the baseline, and a self-contained gallery", async () => {
    const root = await tempDir("bench-blind-");
    const beforeDir = join(root, "docs/evidence/detail-bench/baseline");
    const afterDir = join(root, "candidate-out");
    const cams = ["overview", "zoom", "play-walk"];
    for (const [dir, label] of [
      [beforeDir, "base"],
      [afterDir, "cand"],
    ]) {
      const cameras = Object.fromEntries(cams.map((c) => [c, { objects: { E_half: 0.1, E_full: 0.05 }, F: 0.1, blobIndex: 0 }]));
      await mkdir(join(dir, "images/astra/desktop"), { recursive: true });
      await writeFile(join(dir, "metrics.json"), JSON.stringify({ createdAt: label, renderer: "gpu", target: { commit: label }, corpus: [{ name: "astra" }], visual: { worlds: { astra: { desktop: { cameras } } } } }));
      for (const c of cams) await writeFile(join(dir, "images/astra/desktop", `${c}.webp`), `${label}:${c}`);
    }
    const before = JSON.parse(await readFile(join(beforeDir, "metrics.json"), "utf8"));
    const after = JSON.parse(await readFile(join(afterDir, "metrics.json"), "utf8"));
    await writeGallery({ beforeDir, afterDir, deltas: compareRuns(before, after, null), out: afterDir, blind: true });
    const html = await readFile(join(afterDir, "blind/index.html"), "utf8");
    for (const leak of ["baseline", "before", "after", "images/", "../", root, beforeDir, afterDir]) expect(html).not.toContain(leak);
    const files = (await readdir(join(afterDir, "blind"))).sort();
    expect(files).toEqual(["index.html", "pair-01-a.webp", "pair-01-b.webp", "pair-02-a.webp", "pair-02-b.webp"]);
    const key = JSON.parse(await readFile(join(afterDir, "blind-key.json"), "utf8"));
    expect(key.pairs.map((p: { capture: string }) => p.capture).sort()).toEqual(["astra/desktop/overview", "astra/desktop/zoom"]);
    for (const pair of key.pairs) {
      const cam = pair.capture.split("/")[2];
      const afterSide = pair.files[pair.after.toLowerCase()];
      const beforeSide = pair.files[pair.after === "A" ? "b" : "a"];
      expect(await readFile(join(afterDir, "blind", afterSide), "utf8")).toBe(`cand:${cam}`);
      expect(await readFile(join(afterDir, "blind", beforeSide), "utf8")).toBe(`base:${cam}`);
    }
    // The gallery copies the baseline images next to itself instead of linking out.
    const gallery = await readFile(join(afterDir, "gallery.html"), "utf8");
    expect(gallery).not.toContain("../");
    expect(gallery).toContain('src="before/images/astra/desktop/zoom.webp"');
    expect(await readFile(join(afterDir, "before/images/astra/desktop/zoom.webp"), "utf8")).toBe("base:zoom");
  });

  it("analyzeCapture's single pass agrees with regionMetrics on the object mask", async () => {
    const dir = await tempDir("bench-analyze-");
    const W = 96;
    const H = 80;
    const inBox = (x: number, y: number) => x >= 20 && x < 70 && y >= 15 && y < 60;
    const rgba = new Uint8Array(W * H * 4);
    const labels = new Uint8Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const box = inBox(x, y);
        const v = box ? ((Math.floor(x / 5) + Math.floor(y / 5)) % 2 ? 210 : 70) : 40 + x;
        rgba.set(box ? [v, Math.round(v * 0.6), 40, 255] : [v, v, v + 20, 255], i * 4);
        labels[i] = box ? 1 : y < 10 ? 0 : 255;
      }
    await sharp(Buffer.from(rgba), { raw: { width: W, height: H, channels: 4 } }).png().toFile(join(dir, "overview.png"));
    await writeFile(join(dir, "overview.labels.bin"), labels);
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const capture = {
      clip: { width: W },
      labels: { width: W, height: H, ids: ["box"] },
      entities: [{ id: "box", min: [0, 0, 0], max: [1, 1, 1], meshes: 1, triangles: 12 }],
      matrices: { projection: identity, view: identity, position: [0, 0, 5] },
      shifted: false,
      proxies: 3,
    };
    const result = await analyzeCapture(dir, "overview", capture, { avatar: null, readiness: { proxies: 7 } });
    const decoded = await decodeImage(await readFile(join(dir, "overview.png")));
    const mask = Uint8Array.from(labels, (l) => (l === 1 ? 1 : 0));
    const reference = regionMetrics(decoded.rgba, lumaOf(decoded.rgba, W, H), W, H, mask) as Record<string, number | null>;
    const objects = result.objects as Record<string, number | null>;
    expect(objects.pixels).toBe(reference.pixels);
    for (const metric of ["E_full", "E_half", "HB", "V", "S", "concavity"]) expect(objects[metric], metric).toBeCloseTo(reference[metric] as number, 4);
    expect(objects.C).toBe(reference.C);
    expect(objects.E_full).toBeGreaterThan(0.1);
    // Residency proxies: the capture's own scene-wide count wins over readiness.
    expect(result.proxies).toBe(3);
    expect((await analyzeCapture(dir, "overview", { ...capture, proxies: undefined }, { avatar: null, readiness: { proxies: 7 } })).proxies).toBe(7);
  });
});

describe("detail bench safety and CLI checks", () => {
  it("the request guard aborts generate, provider, publish and non-loopback requests", async () => {
    let handler: ((route: unknown) => Promise<unknown>) | undefined;
    const context = { route: async (_pattern: string, fn: (route: unknown) => Promise<unknown>) => void (handler = fn) };
    const log = createRouteLog();
    await installGuard(context, log);
    const send = async (url: string, method = "GET") => {
      const calls: string[] = [];
      await handler!({
        request: () => ({ url: () => url, method: () => method }),
        abort: async () => void calls.push("abort"),
        fallback: async () => void calls.push("fallback"),
      });
      return calls[0];
    };
    const forbidden: [string, string][] = [
      ["http://127.0.0.1:3811/api/generate", "POST"],
      ["http://127.0.0.1:3811/api/generate/review/start", "POST"],
      ["http://127.0.0.1:3811/api/generate/campaign", "POST"],
      ["http://127.0.0.1:3811/api/chatgpt/x", "POST"],
      ["http://127.0.0.1:3811/api/models", "GET"],
      ["http://127.0.0.1:3811/api/publish", "POST"],
      ["http://localhost:3811/api/auth/sign-in/social", "POST"],
      ["https://openrouter.ai/api/v1/chat/completions", "POST"],
      ["https://api.openai.com/v1/responses", "POST"],
      ["http://example.com/", "GET"],
    ];
    for (const [url, method] of forbidden) expect(await send(url, method), url).toBe("abort");
    expect(log.violations).toHaveLength(forbidden.length);
    expect(log.violations.map((v: { type: string }) => v.type)).toEqual([
      "generate", "generate", "generate", "provider", "provider", "publish", "provider", "non-loopback", "non-loopback", "non-loopback",
    ]);
    expect(await send("http://127.0.0.1:3811/api/config")).toBe("fallback");
    expect(await send("http://localhost:3811/_next/static/chunk.js")).toBe("fallback");
    expect(await send("data:image/png;base64,AAAA")).toBe("fallback");
    // Writes are aborted and logged, but are not violations.
    expect(await send("http://127.0.0.1:3811/api/projects", "POST")).toBe("abort");
    expect(log.violations).toHaveLength(forbidden.length);
    expect(guardSummary(log).blockedWrites).toEqual(["POST /api/projects"]);
    expect(guardSummary(log).violations).toBe(forbidden.length);
  });

  it("gates fail closed", () => {
    const metrics = { visual: { summary: { "phone/all": { E_half: 0.08 } } }, guard: { violations: 0 }, bundle: { source: "committed", runtimeJs: 1 } };
    const deltas = { summary: { "phone/all": { E_half: { relative: 0.12, absolute: 0.01 } } } };
    const gates = {
      gates: [
        { name: "detail", metric: "delta.phone/all.E_half", min: 0.1 },
        { name: "abs", metric: "absdelta.phone/all.E_half", min: 0.005 },
        { name: "median", metric: "summary.phone/all.E_half", min: 0.05 },
        { name: "perf not run", metric: "perf.phone-emu.astra.orbit.p95", max: 40 },
        { name: "group not compared", metric: "delta.desktop/all.E_half", min: 0 },
        { name: "guard", metric: "guard.violations", max: 0 },
        { name: "committed sizes are not a build", metric: "bundle.runtimeJs", max: 3e6 },
        { name: "export not run", metric: "export.pass", min: 1 },
        { name: "unknown metric", metric: "nonsense", max: 1 },
      ],
    };
    const results = evaluateGates(gates, metrics, deltas);
    expect(results.map((r: { pass: boolean }) => r.pass)).toEqual([true, true, true, false, false, true, false, false, false]);
    expect(results[3].value).toBeNull();
    expect(evaluateGates({ gates: [{ metric: "delta.phone/all.E_half", min: 0.2 }] }, metrics, deltas)[0].pass).toBe(false);
    expect(evaluateGates({ gates: [{ metric: "delta.phone/all.E_half", min: 0 }] }, metrics, undefined)[0].pass).toBe(false);
    expect(hasPerfGates(gates)).toBe(true);
    expect(hasPerfGates({ gates: [gates.gates[0]] })).toBe(false);
  });

  it("an export smoke with an over-budget player, page errors or a failed perf job fails the run", () => {
    const ok = { playerBuild: { exitCode: 0 }, pageErrors: 0, viewports: { desktop: {}, phone: {} }, guard: { violations: 0 } };
    expect(exportPassed(ok)).toBe(true);
    expect(exportPassed({ ...ok, playerBuild: { exitCode: 1 } })).toBe(false);
    expect(exportPassed({ ...ok, pageErrors: 1 })).toBe(false);
    expect(exportPassed({ ...ok, viewports: {} })).toBe(false);
    expect(builtInFailures({ export: { ...ok, pass: true } }, new Set(["export"]))).toEqual([]);
    const overBudget = builtInFailures({ export: { ...ok, playerBuild: { exitCode: 1 }, pass: false } }, new Set(["export"]));
    expect(overBudget).toHaveLength(1);
    expect(overBudget[0].value).toMatch(/build-player exited 1/);
    expect(builtInFailures({}, new Set(["export"]))).toEqual([{ name: "export smoke", value: "did not run" }]);
    expect(builtInFailures({ bundle: { source: "built", build: { exitCode: 1 } } }, new Set(["bundle"]))[0].name).toBe("player build");
    expect(builtInFailures({ perf: { worlds: { astra: { "phone-emu": { error: "timeout" } } } } }, new Set(["perf"]))[0]).toEqual({
      name: "perf jobs",
      value: "astra/phone-emu: timeout",
    });
  });

  it("validates comparison directories before the run", async () => {
    const root = await tempDir("bench-dirs-");
    await mkdir(join(root, "base"));
    await writeFile(join(root, "base/metrics.json"), "{}");
    expect(resolveRunDir(undefined)).toBeUndefined();
    expect(resolveRunDir(join(root, "base"))).toBe(join(root, "base"));
    expect(() => resolveRunDir(join(root, "base"), { require: ["metrics.json", "cameras.json"] })).toThrow(/cameras\.json/);
    expect(() => resolveRunDir(join(root, "missing"))).toThrow(/metrics\.json/);
    // A relative path that is not under the working directory resolves against the bench checkout.
    expect(resolveRunDir("base", { cwd: join(root, "elsewhere"), benchRoot: root })).toBe(join(root, "base"));
  });

  it("refuses a port that another server holds", async () => {
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const port = (server.address() as { port: number }).port;
    await expect(assertPortFree(port)).rejects.toThrow(/already in use/);
    await new Promise((done) => server.close(done));
    await expect(assertPortFree(port)).resolves.toBeUndefined();
  });

  it("builds the player from a scratch copy without env files or tracked outputs", () => {
    for (const path of [".env.local", "src/.env", "node_modules", "node_modules/three/index.js", ".next/BUILD_ID", "public/player/runtime.js", "docs/evidence/x.zip", "tests/a.test.ts", ".git", "tsconfig.tsbuildinfo"])
      expect(skippedFromScratch(path), path).toBe(true);
    for (const path of ["", "src/lib/store.ts", "scripts/build-player.mjs", "assets/catalog/manifest.json", "package.json", "third_party/x/LICENSE"])
      expect(skippedFromScratch(path), path).toBe(false);
  });
});

