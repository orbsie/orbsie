/**
 * Performance profiles for the detail bench. For each world and profile:
 * restore-to-settled time, then 10 s of editor orbit (bench camera on a
 * circle around the overview target, one pose per frame) and 10 s of
 * scripted play (forward, left, right, back), on the real clock.
 *
 * Profiles: desktop-gpu (1440x900, DPR 1), phone-emu (390x844, DPR 2, touch,
 * coarse pointer) and phone-emu-cpu4 (phone-emu with CDP CPU throttling 4x).
 *
 * Recorded per phase: rAF interval p50/p95/p99 and frames over 20 ms; GPU ms
 * per frame from EXT_disjoint_timer_query_webgl2 when exposed; draw calls
 * and triangles per frame (renderer.info summed over a frame's renders);
 * programs, geometries and textures; long tasks; JS heap.
 *
 * Optionally (--perf-extras) runs scripts/measure-build-smoothness.mjs with
 * BUILD_THROTTLE=4 and scripts/verify-render-idle-lights-residency.mjs, both
 * fixture-only, against the same origin. They run from the target checkout
 * (a candidate may update them with its behaviour), falling back to the
 * bench's copies when the target has none.
 *
 * Perf numbers are single runs on a shared host. Lanes run concurrently by
 * default; a perf gate needs --perf-concurrency 1 on the same host as the
 * baseline (the CLI switches to 1 when a gate reads perf.*).
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { createRouteLog, guardSummary } from "./guard.mjs";
import { benchThreeSource } from "./page.mjs";
import { GPU_ARGS, computePoses, loadWorld, openBenchPage } from "./render.mjs";
import { BENCH_ROOT } from "./corpus.mjs";

export const PERF_PROFILES = {
  "desktop-gpu": { viewport: "desktop", cpu: 1 },
  "phone-emu": { viewport: "phone", cpu: 1 },
  "phone-emu-cpu4": { viewport: "phone", cpu: 4 },
};

const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))] : null);
const r2 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : +v.toFixed(2));

function frameStats(times) {
  const intervals = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
  return {
    frames: intervals.length,
    p50: r2(quantile(intervals, 0.5)),
    p95: r2(quantile(intervals, 0.95)),
    p99: r2(quantile(intervals, 0.99)),
    max: r2(intervals.at(-1) ?? null),
    over20ms: intervals.filter((v) => v > 20).length,
  };
}

async function phaseMarks(page) {
  return page.evaluate(() => ({ t: performance.now(), frames: window.__benchFrames.count, info: window.__benchPerf.frameInfo.length, gpu: window.__benchPerf.gpu.length, long: window.__benchPerf.longTasks.length }));
}

async function phaseResult(page, from) {
  const data = await page.evaluate((from) => {
    const f = window.__benchFrames;
    const times = [];
    for (let i = from.frames; i < f.count; i++) times.push(f.times[i]);
    const p = window.__benchPerf;
    const { gl } = window.__orbsieLookProbe.webgl.three();
    return {
      times,
      info: p.frameInfo.filter((x) => x.t >= from.t),
      gpu: p.gpu.slice(from.gpu),
      long: p.longTasks.filter((x) => x.start >= from.t),
      memory: { programs: gl.info.programs?.length ?? null, geometries: gl.info.memory.geometries, textures: gl.info.memory.textures },
      heap: performance.memory?.usedJSHeapSize ?? null,
    };
  }, from);
  const calls = data.info.map((x) => x.calls).sort((a, b) => a - b);
  const triangles = data.info.map((x) => x.triangles).sort((a, b) => a - b);
  const gpu = [...data.gpu].sort((a, b) => a - b);
  return {
    ...frameStats(data.times),
    gpuMs: gpu.length ? { p50: r2(quantile(gpu, 0.5)), p95: r2(quantile(gpu, 0.95)), samples: gpu.length } : null,
    drawCalls: { p50: quantile(calls, 0.5), max: calls.at(-1) ?? null },
    triangles: { p50: quantile(triangles, 0.5), max: triangles.at(-1) ?? null },
    longTasks: { count: data.long.length, over50ms: data.long.filter((x) => x.duration > 50).length, maxMs: r2(Math.max(0, ...data.long.map((x) => x.duration))) },
    ...data.memory,
    heapMB: data.heap ? r2(data.heap / 1048576) : null,
  };
}

async function orbit(page, pose, seconds) {
  await page.evaluate(
    async ({ pose, seconds }) => {
      const b = window.__bench;
      const target = pose.target;
      const dx = pose.position[0] - target[0];
      const dz = pose.position[2] - target[2];
      const radius = Math.hypot(dx, dz);
      const start = Math.atan2(dx, dz);
      const height = pose.position[1];
      const t0 = performance.now();
      b.gpuQuery = "on";
      await new Promise((resolve) => {
        const tick = (now) => {
          const k = (now - t0) / (seconds * 1000);
          const angle = start + k * Math.PI * 2 * 0.5;
          b.setPose({ ...pose, position: [target[0] + Math.sin(angle) * radius, height, target[2] + Math.cos(angle) * radius] });
          if (k >= 1) return resolve();
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      b.setPose(null);
      b.gpuQuery = null;
    },
    { pose, seconds },
  );
}

async function scriptedPlay(page, context, touch, seconds) {
  const play = page.locator(".play-toolbar button", { hasText: /^Play/ }).first();
  if (!(await play.isVisible().catch(() => false))) return false;
  if (touch) await play.tap();
  else await play.click();
  await page.waitForTimeout(1000);
  await page.evaluate(() => (window.__bench.gpuQuery = "on"));
  const plan = [["w", 0.3], ["a", 0.2], ["d", 0.2], ["s", 0.3]];
  const cdp = touch ? await context.newCDPSession(page) : null;
  for (const [key, share] of plan) {
    const ms = seconds * 1000 * share;
    if (!touch) {
      await page.keyboard.down(key);
      await page.waitForTimeout(ms);
      await page.keyboard.up(key);
      continue;
    }
    const b = await page.locator(`.touch-controls button[aria-label="Move ${key}"]`).first().boundingBox().catch(() => null);
    if (!b) {
      await page.waitForTimeout(ms);
      continue;
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2, id: 1 }] });
    await page.waitForTimeout(ms);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  await page.evaluate(() => (window.__bench.gpuQuery = null));
  return true;
}

async function perfWorld(browser, { world, profileName, origin, routeLog, threeSource, seconds }) {
  const profile = PERF_PROFILES[profileName];
  const touch = profile.viewport === "phone";
  const { context, page, errors } = await openBenchPage(browser, { origin, viewportName: profile.viewport, routeLog, threeSource });
  page.setDefaultTimeout(30000 * profile.cpu);
  const out = { world: world.name, profile: profileName };
  try {
    const cdp = await context.newCDPSession(page);
    if (profile.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
    const load = await loadWorld(page, world, { touch, readyTimeoutMs: 90000 });
    out.restoreToSettledMs = load.restoreToSettledMs;
    out.ready = !load.readiness.timedOut;
    // The restore reloads the page, so every long task so far belongs to it.
    out.restoreLongTasks = await page.evaluate(() => {
      const long = window.__benchPerf.longTasks;
      return { count: long.length, over50ms: long.filter((x) => x.duration > 50).length, maxMs: Math.round(Math.max(0, ...long.map((x) => x.duration))) };
    });
    const info = await page.evaluate(() => window.__bench.sceneInfo());
    out.shadowMapSize = info.shadowMapSize;
    out.pixelRatio = info.pixelRatio;
    // Residency proxies are drawn apart from entity roots; readiness counts them.
    out.proxies = load.readiness.proxies ?? null;
    out.fullFormations = load.readiness.full ?? null;
    out.gpuTimer = await page.evaluate(() => Boolean(window.__orbsieLookProbe.webgl.three().gl.getContext().getExtension("EXT_disjoint_timer_query_webgl2")));
    const poses = computePoses(info);
    if (poses) {
      const from = await phaseMarks(page);
      await orbit(page, poses.overview, seconds);
      out.orbit = await phaseResult(page, from);
    }
    const from = await phaseMarks(page);
    if (await scriptedPlay(page, context, touch, seconds)) out.play = await phaseResult(page, from);
    else out.play = null;
  } catch (error) {
    out.error = String(error?.message ?? error).split("\n")[0].slice(0, 300);
  } finally {
    out.pageErrors = errors.filter((e) => e.startsWith("pageerror"));
    await context.close();
  }
  return out;
}

/** The checkout a verifier script runs from: the target's when it has the script. */
export function scriptHome(script, appDir) {
  return appDir && existsSync(join(appDir, script)) ? appDir : BENCH_ROOT;
}

function runScript(script, env, timeoutMs, cwd = BENCH_ROOT) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [script], { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let tail = "";
    const keep = (d) => {
      tail = (tail + d).slice(-4000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ exitCode: code, tail });
    });
  });
}

/** Markdown table of the headline perf numbers per world and profile. */
export function perfTable(result) {
  const rows = [
    "| world | profile | restore ms | orbit p50/p95/p99 ms | orbit >20 ms | play p50/p95/p99 ms | play >20 ms | GPU p50/p95 ms (orbit) | draw calls | triangles | long tasks restore / play | heap MB | full / proxies | shadow |",
    "| --- | --- | ---: | --- | ---: | --- | ---: | --- | ---: | ---: | --- | ---: | --- | ---: |",
  ];
  const triple = (p) => (p ? `${p.p50}/${p.p95}/${p.p99}` : "–");
  for (const [world, profiles] of Object.entries(result.worlds))
    for (const [profile, r] of Object.entries(profiles))
      rows.push(
        `| ${world} | ${profile} | ${r.restoreToSettledMs ?? "–"} | ${triple(r.orbit)} | ${r.orbit?.over20ms ?? "–"} | ${triple(r.play)} | ${r.play?.over20ms ?? "–"} | ${r.orbit?.gpuMs ? `${r.orbit.gpuMs.p50}/${r.orbit.gpuMs.p95}` : "–"} | ${r.orbit?.drawCalls?.p50 ?? "–"} | ${r.orbit?.triangles?.p50 ?? "–"} | ${r.restoreLongTasks ? `${r.restoreLongTasks.count} (max ${r.restoreLongTasks.maxMs})` : "–"} / ${r.play?.longTasks ? `${r.play.longTasks.count} (max ${r.play.longTasks.maxMs})` : "–"} | ${r.orbit?.heapMB ?? "–"} | ${r.fullFormations ?? "–"} / ${r.proxies ?? "–"} | ${r.shadowMapSize ?? "–"} |${r.error ? ` ERROR: ${r.error}` : ""}`,
      );
  return rows.join("\n");
}

export async function perfRun({ worlds, origin, appDir, profiles, out, args, log, concurrency }) {
  const seconds = Number(args["perf-seconds"] ?? 10);
  const threeSource = await benchThreeSource(BENCH_ROOT);
  // Frames stay capped at the display rate (60 Hz in headless), as users see
  // them: frame cost shows in GPU ms, frames over 20 ms and p99.
  const browser = await chromium.launch({ headless: true, args: GPU_ARGS });
  const routeLog = createRouteLog();
  const result = { seconds, profiles, worlds: {} };
  const started = Date.now();
  // Lanes run concurrently (default one per profile, each lane its own
  // renderer process); --perf-concurrency 1 measures one page at a time.
  const lanes = Math.max(1, Number(concurrency ?? args["perf-concurrency"] ?? profiles.length));
  result.concurrency = lanes;
  const jobs = worlds.flatMap((world) => profiles.map((profileName) => ({ world, profileName })));
  let next = 0;
  try {
    await Promise.all(
      Array.from({ length: Math.min(lanes, jobs.length) }, async () => {
        while (next < jobs.length) {
          const { world, profileName } = jobs[next++];
          const t = Date.now();
          let r = await perfWorld(browser, { world, profileName, origin, routeLog, threeSource, seconds });
          if (r.error) {
            // One retry: a throttled page occasionally misses a 30 s UI wait.
            const first = r.error;
            r = await perfWorld(browser, { world, profileName, origin, routeLog, threeSource, seconds });
            r.retriedAfter = first;
          }
          (result.worlds[world.name] ??= {})[profileName] = r;
          log(`perf ${world.name}/${profileName}: orbit p95 ${r.orbit?.p95 ?? "-"} ms, play p95 ${r.play?.p95 ?? "-"} ms (${((Date.now() - t) / 1000).toFixed(1)} s)${r.error ? ` ERROR ${r.error}` : ""}`);
        }
      }),
    );
  } finally {
    await browser.close();
  }
  result.guard = guardSummary(routeLog);
  if (args["perf-extras"]) {
    const dir = join(out, "perf-extras");
    await mkdir(dir, { recursive: true });
    const smoothScript = "scripts/measure-build-smoothness.mjs";
    const smoothHome = scriptHome(smoothScript, appDir);
    const smooth = await runScript(smoothScript, { TEST_URL: origin, BUILD_THROTTLE: "4", BUILD_RUNS: String(args["build-runs"] ?? 2), BUILD_PLAY_SECONDS: "0", BUILD_OUT: join(dir, "build-smoothness.json") }, 15 * 60000, smoothHome);
    result.buildSmoothness = { exitCode: smooth.exitCode, report: "perf-extras/build-smoothness.json", ranFrom: smoothHome === BENCH_ROOT ? "bench" : "target" };
    try {
      const report = JSON.parse(await readFile(join(dir, "build-smoothness.json"), "utf8"));
      result.buildSmoothness.summary = Object.fromEntries(Object.entries(report.viewports ?? {}).map(([view, v]) => [view, v.summary]));
    } catch {}
    const idleScript = "scripts/verify-render-idle-lights-residency.mjs";
    const idleHome = scriptHome(idleScript, appDir);
    const idle = await runScript(idleScript, { TEST_URL: origin, ORBSIE_RENDER_GPU: "1", ORBSIE_RENDER_EVIDENCE_DIR: join(dir, "render-idle-lights-residency") }, 15 * 60000, idleHome);
    result.renderIdleLightsResidency = { exitCode: idle.exitCode, report: "perf-extras/render-idle-lights-residency/report.json", ranFrom: idleHome === BENCH_ROOT ? "bench" : "target" };
    try {
      const report = JSON.parse(await readFile(join(dir, "render-idle-lights-residency", "report.json"), "utf8"));
      result.renderIdleLightsResidency.passed = Boolean(report.passed);
      result.renderIdleLightsResidency.runs = Object.fromEntries(
        Object.entries(report.runs ?? {}).map(([name, run]) => [name, run.passed ? "pass" : String(run.error ?? "fail").split("\n")[0].slice(0, 200)]),
      );
    } catch {}
    // Keep the evidence small: the verifier's PNG screenshots become WebP.
    const { default: sharp } = await import("sharp");
    const shots = join(dir, "render-idle-lights-residency");
    for (const file of await readdir(shots).catch(() => []))
      if (file.endsWith(".png")) {
        await sharp(join(shots, file)).webp({ quality: 72 }).toFile(join(shots, file.replace(/\.png$/, ".webp")));
        await rm(join(shots, file));
      }
  }
  result.seconds_total = Math.round((Date.now() - started) / 1000);
  await writeFile(join(out, "perf.json"), JSON.stringify(result, null, 1));
  await writeFile(join(out, "perf.md"), `# Detail bench perf\n\n${seconds} s orbit and ${seconds} s scripted play per world and profile; ${result.concurrency} concurrent lane(s); ${result.seconds_total} s total.\n\n${perfTable(result)}\n`);
  return result;
}
