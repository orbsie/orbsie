#!/usr/bin/env node
/**
 * Detail bench: an inference-free yardstick for "more detailed, less blobby"
 * and for phone performance. See scripts/detail-bench/README.md.
 *
 *   node scripts/detail-bench.mjs --out DIR [options]
 *
 * Target (pick one; default builds and starts this worktree on port 3811):
 *   --origin http://127.0.0.1:PORT   measure an already-running server
 *   --app-dir DIR [--port N]         build (next build) and start DIR
 *   --no-build                       with --app-dir: start the existing build
 *
 * What to run:
 *   --profile visual|perf|export|structural|all   (comma list; default visual)
 *   --perf-profiles desktop-gpu,phone-emu,phone-emu-cpu4
 *   --corpus A|A-only|synthetic|gallery|B|PATH    (comma list; default A)
 *   --corpus-dir DIR                 directory for gallery or B
 *   --worlds a,b  --viewports desktop,phone  --cameras overview,zoom,...
 *   --renderer gpu|swiftshader       (default gpu: ANGLE/Vulkan)
 *   --repeat 2                       capture twice and record the noise floor
 *   --concurrency N                  parallel browser contexts (default 2)
 *
 * Comparison:
 *   --baseline DIR   pin cameras to DIR's poses and compare against it
 *   --compare DIR    compare against DIR (gallery.html, deltas.json)
 *   --gate FILE      JSON gates; exit 1 when any fails
 *   --target-commit SHA  record the measured build's commit (with --origin)
 *   --blind          also write a 20-pair blind A/B sheet (answer key apart)
 *
 * Output (--out DIR): metrics.json, cameras.json, images/<world>/<viewport>/
 * <camera>.webp, noise.json (with --repeat 2), perf.json, export.json,
 * gallery.html and deltas.json (with --compare/--baseline).
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { Worker } from "node:worker_threads";
import { BENCH_ROOT, resolveCorpus } from "./detail-bench/corpus.mjs";
import { createRouteLog, guardSummary } from "./detail-bench/guard.mjs";
import { decodeImage, meanAbsoluteDifference } from "./detail-bench/metrics.mjs";
import { packImages } from "./detail-bench/images.mjs";
import { benchThreeSource } from "./detail-bench/page.mjs";
import { CAMERAS, GPU_ARGS, SWIFTSHADER_ARGS, VIEWPORTS, captureWorld } from "./detail-bench/render.mjs";

// ------------------------------------------------------------------ args ---
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      out._.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const list = (value, fallback) => (value === undefined || value === true ? fallback : String(value).split(",").filter(Boolean));
const OUT = resolve(args.out ?? `/dev/shm/detail-bench-${new Date().toISOString().replace(/[:.]/g, "-")}`);
const WORK = resolve(args.work ?? join("/dev/shm", `detail-bench-work-${process.pid}`));
const profiles = new Set(list(args.profile, ["visual"]).flatMap((p) => (p === "all" ? ["structural", "visual", "perf", "export"] : [p])));
const viewports = list(args.viewports, Object.keys(VIEWPORTS));
const cameras = list(args.cameras, CAMERAS);
const renderer = args.renderer === "swiftshader" ? "swiftshader" : "gpu";
const repeat = Math.max(1, Number(args.repeat ?? 1));
const concurrency = Math.max(1, Number(args.concurrency ?? 2));
const baselineDir = args.baseline ? resolve(args.baseline) : undefined;
const compareDir = args.compare ? resolve(args.compare) : baselineDir;

// --------------------------------------------------------------- helpers ---
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function git(dir, ...cmd) {
  return new Promise((done) => {
    const child = spawn("git", ["-C", dir, ...cmd], { stdio: ["ignore", "pipe", "ignore"] });
    let text = "";
    child.stdout.on("data", (d) => (text += d));
    child.on("close", () => done(text.trim()));
  });
}
async function fileSize(path) {
  try {
    return (await stat(path)).size;
  } catch {
    return null;
  }
}
async function pool(items, size, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await fn(items[index], index);
      }
    }),
  );
  return results;
}
function log(...parts) {
  console.log(`[detail-bench ${new Date().toISOString().slice(11, 19)}]`, ...parts);
}

// ---------------------------------------------------------------- server ---
const BLANK_PROVIDERS = {
  OPENAI_API_KEY: "",
  OPENROUTER_API_KEY_FREE: "",
  OPENROUTER_TEST_KEY: "",
  OPENROUTER_API_KEY: "",
  FREE_GENERATION_PROVIDER: "",
  NEXT_TELEMETRY_DISABLED: "1",
  TMPDIR: process.env.TMPDIR ?? "/dev/shm",
};
function run(cmd, cmdArgs, options) {
  return new Promise((done, fail) => {
    const child = spawn(cmd, cmdArgs, { stdio: "inherit", ...options });
    child.on("close", (code) => (code === 0 ? done() : fail(Error(`${cmd} ${cmdArgs.join(" ")} exited ${code}`))));
  });
}
async function startServer(appDir, port) {
  const origin = `http://127.0.0.1:${port}`;
  if (!args["no-build"]) {
    log(`next build in ${appDir}`);
    await run("npx", ["next", "build"], { cwd: appDir, env: { ...process.env, ...BLANK_PROVIDERS } });
  }
  log(`next start ${origin}`);
  const child = spawn("npx", ["next", "start", "-p", String(port), "-H", "127.0.0.1"], {
    cwd: appDir,
    env: { ...process.env, ...BLANK_PROVIDERS, BETTER_AUTH_URL: origin },
    stdio: ["ignore", "ignore", "inherit"],
    detached: true,
  });
  for (let i = 0; i < 120; i++) {
    try {
      const response = await fetch(origin, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return { origin, stop: () => process.kill(-child.pid, "SIGTERM") };
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  process.kill(-child.pid, "SIGTERM");
  throw Error(`Server at ${origin} did not start.`);
}

// ------------------------------------------------------------ structural ---
async function structural(worlds) {
  const bundled = await build({
    entryPoints: [join(BENCH_ROOT, "src/lib/detail-inspection.ts")],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    logLevel: "silent",
  });
  const inspection = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`);
  const perWorld = {};
  const scenes = [];
  for (const world of worlds) {
    const scene = inspection.inspectSceneDetail(world.project);
    scenes.push(scene);
    perWorld[world.name] = {
      summary: scene.summary,
      underFloor: scene.underFloor,
      entities: scene.entities.map((d) => ({
        id: d.id,
        kind: d.kind,
        role: d.role,
        leaves: d.leaves,
        nodes: d.nodes,
        materialSlots: d.materialSlots,
        sphereShare: +d.sphereShare.toFixed(3),
        singlePrimitive: d.singlePrimitive,
        generator: d.generator?.id ?? null,
        surfaced: d.surfaced,
        floorPasses: d.floor.passes,
      })),
    };
  }
  return { aggregate: inspection.aggregateSceneDetail(scenes), worlds: perWorld };
}

// ---------------------------------------------------------------- visual ---
async function visualRun(worlds, origin, runDir, posesByKey) {
  const { chromium } = await import("@playwright/test");
  const threeSource = await benchThreeSource(args["app-dir"] ? resolve(args["app-dir"]) : BENCH_ROOT);
  const browser = await chromium.launch({ headless: true, args: renderer === "gpu" ? GPU_ARGS : SWIFTSHADER_ARGS });
  const routeLog = createRouteLog();
  const jobs = worlds.flatMap((world) => viewports.map((viewportName) => ({ world, viewportName })));
  const started = Date.now();
  try {
    await pool(jobs, concurrency, async ({ world, viewportName }) => {
      const t = Date.now();
      const report = await captureWorld(browser, {
        world,
        viewportName,
        origin,
        outDir: runDir,
        routeLog,
        threeSource,
        poses: posesByKey?.[`${world.name}/${viewportName}`],
        cameras,
      });
      log(`${world.name}/${viewportName}: ${Object.keys(report.captures).length} cameras in ${((Date.now() - t) / 1000).toFixed(1)} s${report.notes.length ? ` (${report.notes.join("; ")})` : ""}`);
    });
  } finally {
    await browser.close();
  }
  return { guard: guardSummary(routeLog), seconds: Math.round((Date.now() - started) / 1000) };
}

/** Analyzes every captured world/viewport on a pool of worker threads. */
async function analyzeRun(worlds, runDir) {
  const out = {};
  const jobs = worlds
    .flatMap((w) => viewports.map((v) => [w.name, v]))
    .filter(([name, v]) => existsSync(join(runDir, name, v, "capture.json")));
  const size = Math.max(1, Math.min(Number(args["analyze-threads"] ?? 8), jobs.length));
  const workers = Array.from({ length: size }, () => new Worker(new URL("./detail-bench/analyze-worker.mjs", import.meta.url)));
  let next = 0;
  try {
    // One lane per worker; each lane takes the next job when its worker is free.
    await Promise.all(
      workers.map(async (worker) => {
        while (next < jobs.length) {
          const index = next++;
          const [name, viewportName] = jobs[index];
          const reply = await new Promise((done, fail) => {
            const onMessage = (message) => {
              worker.off("error", fail);
              done(message);
            };
            worker.once("message", onMessage);
            worker.once("error", fail);
            worker.postMessage({ id: index, dir: join(runDir, name, viewportName) });
          });
          if (reply.error) throw Error(`${name}/${viewportName}: ${reply.error}`);
          (out[name] ??= {})[viewportName] = reply.result;
        }
      }),
    );
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }
  return out;
}

/** Headline metrics of one capture (the values deltas and noise are judged on). */
export function headline(camera) {
  return {
    E_half: camera.objects?.E_half ?? null,
    E_full: camera.objects?.E_full ?? null,
    HB: camera.objects?.HB ?? null,
    V: camera.objects?.V ?? null,
    S: camera.objects?.S ?? null,
    concavity: camera.objects?.concavity ?? null,
    C: camera.objects?.C ?? null,
    F: camera.F ?? null,
    blobIndex: camera.blobIndex ?? null,
    band_E_half: camera.terrainBand?.E_half ?? null,
    band_HB: camera.terrainBand?.HB ?? null,
    avatarCssHeight: camera.avatarCssHeight ?? null,
    wallTopFront: camera.wallTopFront?.ratio ?? null,
    objectPixels: camera.objects?.pixels ?? null,
  };
}

/**
 * Coarse-pointer tier checks: phones render a 1024 shadow map and never keep
 * more than 64 full formations (desktop: 2048 and 96).
 */
export const TIERS = { phone: { shadowMapSize: 1024, maxFullFormations: 64 }, desktop: { shadowMapSize: 2048, maxFullFormations: 96 } };
function tierChecks(visual) {
  const failures = [];
  const rows = {};
  for (const [world, vps] of Object.entries(visual))
    for (const [vp, data] of Object.entries(vps)) {
      const tier = TIERS[vp];
      if (!tier) continue;
      const full = Math.max(data.fullFormations ?? 0, ...Object.values(data.cameras).map((c) => c.fullFormations ?? 0));
      const row = { shadowMapSize: data.shadowMapSize, pixelRatio: data.pixelRatio, maxFullFormations: full };
      rows[`${world}/${vp}`] = row;
      if (data.shadowMapSize !== null && data.shadowMapSize !== tier.shadowMapSize) failures.push(`${world}/${vp}: shadow map ${data.shadowMapSize}`);
      if (full > tier.maxFullFormations) failures.push(`${world}/${vp}: ${full} full formations`);
    }
  return { expected: TIERS, failures, rows };
}

function flatten(visual) {
  const rows = {};
  for (const [world, vps] of Object.entries(visual))
    for (const [vp, data] of Object.entries(vps))
      for (const [cam, metrics] of Object.entries(data.cameras)) rows[`${world}/${vp}/${cam}`] = headline(metrics);
  return rows;
}

const median = (xs) => {
  const s = xs.filter((x) => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = (s.length - 1) / 2;
  return +((s[Math.floor(m)] + s[Math.ceil(m)]) / 2).toFixed(4);
};

function summarize(visual) {
  const rows = flatten(visual);
  const summary = {};
  for (const vp of viewports)
    for (const group of ["all", "play+zoom"]) {
      const keys = Object.keys(rows).filter((k) => {
        const [, v, cam] = k.split("/");
        if (v !== vp) return false;
        return group === "all" || cam === "zoom" || cam.startsWith("play");
      });
      const metrics = {};
      for (const metric of ["E_half", "E_full", "HB", "V", "S", "concavity", "C", "F", "blobIndex", "band_E_half", "avatarCssHeight"])
        metrics[metric] = median(keys.map((k) => rows[k][metric]));
      summary[`${vp}/${group}`] = metrics;
    }
  return summary;
}

async function noiseFloor(runA, runB, dirA, dirB, worlds) {
  const a = flatten(runA);
  const b = flatten(runB);
  const perMetric = {};
  for (const key of Object.keys(a)) {
    if (!b[key]) continue;
    for (const [metric, va] of Object.entries(a[key])) {
      const vb = b[key][metric];
      if (va === null || vb === null) continue;
      const abs = Math.abs(va - vb);
      const rel = abs / Math.max(Math.abs(va), Math.abs(vb), 1e-6);
      const entry = (perMetric[metric] ??= { n: 0, maxRel: 0, maxAbs: 0, sumRel: 0, worst: null });
      entry.n++;
      entry.sumRel += rel;
      if (rel > entry.maxRel) {
        entry.maxRel = rel;
        entry.worst = key;
      }
      entry.maxAbs = Math.max(entry.maxAbs, abs);
    }
  }
  for (const entry of Object.values(perMetric)) {
    entry.meanRel = +(entry.sumRel / entry.n).toFixed(5);
    entry.maxRel = +entry.maxRel.toFixed(5);
    entry.maxAbs = +entry.maxAbs.toFixed(5);
    delete entry.sumRel;
  }
  const mad = [];
  for (const world of worlds)
    for (const vp of viewports)
      for (const cam of cameras) {
        const pa = join(dirA, world.name, vp, `${cam}.png`);
        const pb = join(dirB, world.name, vp, `${cam}.png`);
        if (!existsSync(pa) || !existsSync(pb)) continue;
        const [ia, ib] = await Promise.all([decodeImage(await readFile(pa)), decodeImage(await readFile(pb))]);
        mad.push({ key: `${world.name}/${vp}/${cam}`, mad: +(meanAbsoluteDifference(ia.rgba, ib.rgba) ?? NaN).toFixed(4) });
      }
  mad.sort((x, y) => y.mad - x.mad);
  // Noise of the summary medians, which the summary deltas are judged on.
  const sa = summarize(runA);
  const sb = summarize(runB);
  const summary = {};
  for (const [group, metrics] of Object.entries(sa)) {
    summary[group] = {};
    for (const [metric, va] of Object.entries(metrics)) {
      const vb = sb[group]?.[metric];
      if (va === null || vb === null || vb === undefined) continue;
      summary[group][metric] = +(Math.abs(va - vb) / Math.max(Math.abs(va), Math.abs(vb), 1e-6)).toFixed(5);
    }
  }
  return {
    summary,
    perMetric,
    mad: { images: mad.length, max: mad[0]?.mad ?? null, mean: mad.length ? +(mad.reduce((s, m) => s + m.mad, 0) / mad.length).toFixed(4) : null, worst: mad.slice(0, 10) },
    rule: "A delta counts only if it exceeds max(3 x noise, 5%): summary deltas use the summary-median noise, per-capture deltas the per-capture maxRel.",
  };
}

// ----------------------------------------------------------------- gates ---
function evaluateGates(gates, metrics, deltas) {
  const results = [];
  for (const gate of gates.gates ?? []) {
    let value;
    if (gate.metric?.startsWith("summary.")) {
      const [, key, metric] = gate.metric.split(".");
      value = metrics.visual?.summary?.[key]?.[metric] ?? null;
    } else if (gate.metric?.startsWith("delta.")) {
      const [, key, metric] = gate.metric.split(".");
      value = deltas?.summary?.[key]?.[metric]?.relative ?? null;
    } else if (gate.metric?.startsWith("perf.")) {
      const [, profile, world, ...path] = gate.metric.split(".");
      value = path.reduce((node, key) => node?.[key], metrics.perf?.worlds?.[world]?.[profile]) ?? null;
      if (typeof value !== "number") value = null;
    } else if (gate.metric === "guard.violations") value = metrics.guard?.violations ?? null;
    else if (gate.metric === "export.pageErrors") value = metrics.export?.pageErrors ?? null;
    const pass =
      value !== null &&
      (gate.min === undefined || value >= gate.min) &&
      (gate.max === undefined || value <= gate.max);
    results.push({ ...gate, value, pass });
  }
  return results;
}

// ------------------------------------------------------------------ main ---
async function main() {
  await mkdir(OUT, { recursive: true });
  await mkdir(WORK, { recursive: true });
  const worldsAll = await resolveCorpus(args.corpus ?? "A", { corpusDir: args["corpus-dir"] });
  const only = list(args.worlds, null);
  const worlds = only ? worldsAll.filter((w) => only.includes(w.name)) : worldsAll;
  if (!worlds.length) throw Error("No worlds selected.");
  const appDir = args["app-dir"] ? resolve(args["app-dir"]) : BENCH_ROOT;
  const metrics = {
    version: 1,
    createdAt: new Date().toISOString(),
    target: {
      origin: args.origin ?? null,
      appDir: args.origin ? null : appDir,
      commit: args["target-commit"] ?? (args.origin ? null : await git(appDir, "rev-parse", "HEAD")),
      benchCommit: await git(BENCH_ROOT, "rev-parse", "HEAD"),
    },
    renderer,
    viewports,
    cameras,
    corpus: worlds.map((w) => ({ name: w.name, corpus: w.corpus, source: w.source, projectSha256: sha256(JSON.stringify(w.project)) })),
  };
  if (profiles.has("structural") || profiles.has("visual")) metrics.structural = await structural(worlds);

  let server;
  let origin = args.origin ? new URL(args.origin).origin : undefined;
  const needsServer = ["visual", "perf", "export"].some((p) => profiles.has(p));
  try {
    if (needsServer && !origin) {
      server = await startServer(appDir, Number(args.port ?? 3811));
      origin = server.origin;
    }
    metrics.target.origin = origin ?? null;
    const runtimeDir = join(appDir, "public/player");
    metrics.bundle = {
      runtimeJs: await fileSize(join(runtimeDir, "runtime.js")),
      generatedGeometryWorker: await fileSize(join(runtimeDir, "generated-geometry-worker.js")),
      assetGeometryWorker: await fileSize(join(runtimeDir, "asset-geometry-worker.js")),
      modelingWorker: await fileSize(join(appDir, "public/modeling/worker.js")),
      note: "Sizes of the target's committed or locally built public/ bundles.",
    };

    if (profiles.has("visual")) {
      let posesByKey;
      if (baselineDir && existsSync(join(baselineDir, "cameras.json")))
        posesByKey = JSON.parse(await readFile(join(baselineDir, "cameras.json"), "utf8"));
      const runs = [];
      for (let r = 0; r < repeat; r++) {
        const runDir = join(WORK, `run-${r + 1}`);
        await rm(runDir, { recursive: true, force: true });
        log(`visual run ${r + 1}/${repeat}: ${worlds.length} worlds x ${viewports.length} viewports`);
        const result = await visualRun(worlds, origin, runDir, posesByKey);
        log(`visual run ${r + 1} captured in ${result.seconds} s; analyzing`);
        const visual = await analyzeRun(worlds, runDir);
        runs.push({ runDir, visual, ...result });
        // Later runs reuse the first run's cameras.
        if (!posesByKey) {
          posesByKey = {};
          for (const w of worlds)
            for (const v of viewports) {
              const file = join(runDir, w.name, v, "capture.json");
              if (existsSync(file)) posesByKey[`${w.name}/${v}`] = JSON.parse(await readFile(file, "utf8")).poses;
            }
        }
      }
      const first = runs[0];
      metrics.guard = first.guard;
      metrics.visual = { seconds: first.seconds, summary: summarize(first.visual), worlds: first.visual };
      metrics.tiers = tierChecks(first.visual);
      if (metrics.tiers.failures.length) log(`tier failures: ${metrics.tiers.failures.join("; ")}`);
      // A focus-N camera exists only when the world has N non-floor objects.
      const failedCaptures = [];
      const notApplicable = [];
      for (const w of worlds)
        for (const vp of viewports) {
          const data = first.visual[w.name]?.[vp];
          const poses = posesByKey?.[`${w.name}/${vp}`];
          const missing = [];
          for (const c of cameras) {
            if (data?.cameras[c]) continue;
            if (c.startsWith("focus-") && poses && !poses[c]) notApplicable.push(`${w.name}/${vp}/${c}`);
            else missing.push(c);
          }
          if (missing.length || !data || data.readiness?.timedOut)
            failedCaptures.push({ key: `${w.name}/${vp}`, missing, notes: data?.notes ?? ["not captured"] });
        }
      metrics.visual.coverage = {
        requested: worlds.length * viewports.length * cameras.length,
        captured: Object.keys(flatten(first.visual)).length,
        notApplicable,
        failed: failedCaptures,
      };
      if (failedCaptures.length) log(`capture failures: ${failedCaptures.map((f) => `${f.key} ${f.missing.join(",")}`).join("; ")}`);
      await writeFile(join(OUT, "cameras.json"), JSON.stringify(posesByKey, null, 1));
      metrics.imagesBytes = await packImages(
        first.runDir,
        OUT,
        worlds.flatMap((w) => viewports.flatMap((v) => cameras.map((c) => [w.name, v, c]))),
        { quality: Number(args["webp-quality"] ?? 72), heat: !args["no-heat"] },
      );
      if (runs.length > 1) {
        metrics.guard.violations += runs.slice(1).reduce((s, r) => s + r.guard.violations, 0);
        const noise = await noiseFloor(first.visual, runs[1].visual, first.runDir, runs[1].runDir, worlds);
        noise.runs = runs.map((r) => ({ seconds: r.seconds }));
        await writeFile(join(OUT, "noise.json"), JSON.stringify(noise, null, 1));
        log(`noise: max MAD ${noise.mad.max}/255; per metric maxRel ${Object.entries(noise.perMetric).map(([k, v]) => `${k}=${v.maxRel}`).join(" ")}`);
      }
    }
    if (profiles.has("perf") || [...profiles].some((p) => p.startsWith("desktop-") || p.startsWith("phone-"))) {
      const { perfRun } = await import("./detail-bench/perf.mjs");
      metrics.perf = await perfRun({ worlds, origin, appDir, profiles: list(args["perf-profiles"], ["desktop-gpu", "phone-emu", "phone-emu-cpu4"]), out: OUT, args, log });
      metrics.guard = { ...(metrics.guard ?? {}), perfViolations: metrics.perf.guard.violations };
    }
    if (profiles.has("export")) {
      const { exportSmoke } = await import("./detail-bench/export-smoke.mjs");
      metrics.export = await exportSmoke({ appDir, out: OUT, log, renderer });
    }
  } finally {
    server?.stop();
  }

  let deltas;
  if (compareDir && metrics.visual) {
    const { compareRuns } = await import("./detail-bench/gallery.mjs");
    const before = JSON.parse(await readFile(join(compareDir, "metrics.json"), "utf8"));
    const noise = existsSync(join(compareDir, "noise.json")) ? JSON.parse(await readFile(join(compareDir, "noise.json"), "utf8")) : null;
    deltas = compareRuns(before, metrics, noise);
    await writeFile(join(OUT, "deltas.json"), JSON.stringify(deltas, null, 1));
  }
  if (args.gate) {
    const gates = JSON.parse(await readFile(resolve(args.gate), "utf8"));
    metrics.gates = evaluateGates(gates, metrics, deltas);
  }
  await writeFile(join(OUT, "metrics.json"), JSON.stringify(metrics, null, 1));
  if (metrics.visual) {
    const { writeGallery } = await import("./detail-bench/gallery.mjs");
    if (compareDir) await writeGallery({ beforeDir: compareDir, afterDir: OUT, deltas, out: OUT, blind: Boolean(args.blind) });
    else await writeGallery({ beforeDir: OUT, out: OUT });
    log(`gallery: ${join(OUT, "gallery.html")}`);
  }
  if (!args["keep-work"]) await rm(WORK, { recursive: true, force: true });
  else log(`raw captures kept in ${WORK}`);
  const violations = (metrics.guard?.violations ?? 0) + (metrics.guard?.perfViolations ?? 0) + (metrics.export?.guard?.violations ?? 0);
  const failedGates = (metrics.gates ?? []).filter((g) => !g.pass);
  if (metrics.tiers?.failures.length) failedGates.push({ name: "phone tiers", value: metrics.tiers.failures.join("; ") });
  if (metrics.visual?.coverage.failed.length)
    failedGates.push({ name: "capture coverage", value: metrics.visual.coverage.failed.map((f) => f.key).join("; ") });
  log(`wrote ${join(OUT, "metrics.json")}; request violations ${violations}; failed gates ${failedGates.length}`);
  if (violations) {
    console.error("FAIL: the run attempted generate, provider, publish or non-loopback requests.");
    process.exitCode = 2;
  } else if (failedGates.length) {
    for (const g of failedGates) console.error(`FAIL gate ${g.name ?? g.metric}: ${g.value}`);
    process.exitCode = 1;
  }
}

await main();
