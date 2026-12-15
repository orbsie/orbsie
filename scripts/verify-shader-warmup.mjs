/**
 * Verifies the landing shader warm-up (src/lib/shader-warmup.ts) on a cold
 * page: no WebGL program links while a first build's seeds and shapes form,
 * when an object is selected, or when Play starts, and a smooth landing while
 * the warm-up runs.
 *
 * Usage, against a running Orbsie server (start it with the provider
 * variables blank; generation is served by local fixture streams, and
 * BETTER_AUTH_URL set to the same origin so catalog playback accepts the
 * page):
 *
 *   SHADER_WARMUP_ORIGIN=http://127.0.0.1:3681 node scripts/verify-shader-warmup.mjs
 *
 * It exits non-zero when a check fails. The driver's shader caches are off,
 * but the browser's own GPU caches start empty in every run too, so the
 * descent's first frames also pay for compositing the workspace interface:
 * those frames are reported, not failed.
 *
 * Options (environment):
 * - SHADER_WARMUP_VIEWPORTS: comma-separated WxH list; widths under 600 are
 *   emulated as a touch phone. Default "1440x900,390x844".
 * - SHADER_WARMUP_WORLDS: "island" (the procedural fixture world; selection
 *   and Play are checked there) and/or "catalog" (catalog models, repeated
 *   static models in instanced batches, a lit torch and an authored horizon
 *   that fogs the workspace). Default "island,catalog".
 * - SHADER_WARMUP_OUTPUT: directory for the JSON report and screenshots.
 * - SHADER_WARMUP_LANDING_MS: landing time before Create (default 6000).
 * - SHADER_WARMUP_CHROMIUM_ARGS: replaces the GPU flags (default: ANGLE on
 *   Vulkan with the GPU blocklist ignored).
 *
 * Each page runs in a new browser with the GPU driver's shader disk caches
 * off, so every program is compiled cold. Requests to other hosts and to
 * provider, review, campaign and publishing endpoints are aborted.
 */
import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const origin = process.env.SHADER_WARMUP_ORIGIN ?? "http://127.0.0.1:3681";
const viewports = (process.env.SHADER_WARMUP_VIEWPORTS ?? "1440x900,390x844")
  .split(",")
  .map((entry) => entry.trim().split("x").map(Number));
const worlds = (process.env.SHADER_WARMUP_WORLDS ?? "island,catalog")
  .split(",")
  .map((entry) => entry.trim());
const output = process.env.SHADER_WARMUP_OUTPUT;
const landingMs = Number(process.env.SHADER_WARMUP_LANDING_MS ?? 6000);
const chromiumArgs = process.env.SHADER_WARMUP_CHROMIUM_ARGS?.split(" ") ?? [
  "--use-gl=angle",
  "--use-angle=vulkan",
  "--enable-features=Vulkan",
  "--ignore-gpu-blocklist",
  "--enable-gpu",
];
const coldDriverCaches = {
  __GL_SHADER_DISK_CACHE: "0",
  __GL_SHADER_DISK_CACHE_SKIP_CLEANUP: "1",
  MESA_SHADER_CACHE_DISABLE: "true",
  MESA_GLSL_CACHE_DISABLE: "true",
};
const blockedPaths = [
  "**/api/generate/review**",
  "**/api/generate/campaign**",
  "**/api/chatgpt/**",
  "**/api/publish**",
  "**/api/provider-session**",
  "**/api/generation-diagnostics**",
];
const ISLAND_PROMPT =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.";
const CATALOG_PROMPT = "Make a little torch-lit camp with barrels and pines.";
const CATALOG_DONE = "Your torch-lit camp is ready.";

/** A first build of catalog models, streamed like the fixture worlds. */
function catalogCommands() {
  const entity = (id, label, position, scale = 1) => ({
    id,
    label,
    position,
    color: "#c9b28c",
    scale: [scale, scale, scale],
    behavior: { type: "static" },
    stage: "seed",
  });
  const placed = [
    ...[0, 1, 2].map((index) => [
      entity(`barrel-${index}`, `Barrel ${index + 1}`, [
        index * 1.3 - 3,
        0,
        -1,
      ]),
      "kaykit.dungeon.wood-barrel",
    ]),
    ...[0, 1, 2].map((index) => [
      entity(`pine-${index}`, `Pine ${index + 1}`, [index * 1.8 + 2, 0, -3], 2),
      "kenney.nature.tree-default",
    ]),
    [entity("torch", "Camp torch", [0, 0.4, -4]), "kaykit.dungeon.wall-torch"],
    [
      entity("crate", "Supply crate", [1.5, 0, 2], 1.5),
      "kaykit.space-base.cargo-crate",
    ],
  ];
  const commands = [
    {
      type: "set_environment",
      artDirection: {
        lighting: {
          keyColor: null,
          keyIntensity: null,
          ambient: null,
          horizon: "#8fa7c9",
        },
      },
    },
  ];
  for (const [value, assetId] of placed) {
    commands.push({ type: "reserve_entity", entity: value });
    commands.push({
      type: "set_geometry",
      id: value.id,
      geometry: { kind: "asset", assetId, detail: "refined" },
    });
    if (value.id === "torch")
      commands.push({
        type: "set_light",
        id: "torch",
        light: { color: "#ffb16b", intensity: 3.5, distance: 6 },
      });
  }
  commands.push({ type: "commit_revision", message: CATALOG_DONE });
  return commands;
}

let catalogTransport;
async function catalogGeneration(context) {
  if (!catalogTransport) {
    const server = createServer(async (request, response) => {
      for await (const chunk of request) void chunk;
      response.writeHead(200, {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-store",
      });
      for (const command of catalogCommands()) {
        if (response.destroyed) break;
        await new Promise((resolve) => setTimeout(resolve, 240));
        response.write(JSON.stringify(command) + "\n");
      }
      response.end();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    server.unref();
    catalogTransport = `http://127.0.0.1:${server.address().port}/api/generate`;
  }
  // Registered after the fixture's own route, so it takes precedence.
  await context.route("**/api/generate", (route) =>
    route.continue({ url: catalogTransport }),
  );
}

/** Runs in the page: frames, program creations, first seed and marks. */
function pageProbe() {
  window.__orbsieLookProbe = {};
  window.__orbsieFormationVisibilityProbe = {};
  const probe = (window.__shaderWarmupProbe = {
    stage: "landing",
    last: 0,
    frames: [],
    created: [],
    submitAt: null,
    firstSeedAt: null,
  });
  const loop = (time) => {
    const programs =
      window.__orbsieLookProbe?.webgl?.three?.()?.gl?.info?.programs;
    if (programs && !programs.__shaderWarmupProbe) {
      programs.__shaderWarmupProbe = true;
      const push = programs.push;
      programs.push = function (...added) {
        const stack = new Error().stack ?? "";
        for (const program of added)
          probe.created.push({
            at: performance.now(),
            stage: probe.stage,
            type: program.type,
            warmup: stack.includes("ShaderWarmup"),
            environment: stack.includes("PMREMGenerator"),
          });
        return push.apply(this, added);
      };
    }
    if (probe.last) probe.frames.push([time, time - probe.last, probe.stage]);
    if (
      probe.submitAt !== null &&
      probe.firstSeedAt === null &&
      Object.values(window.__orbsieFormationVisibilityProbe).some(Boolean)
    )
      probe.firstSeedAt = time;
    probe.last = time;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  document.addEventListener(
    "submit",
    () => {
      if (probe.submitAt !== null) return;
      probe.submitAt = performance.now();
      probe.stage = "build";
    },
    true,
  );
}

function frameStats(durations) {
  const sorted = [...durations].sort((a, b) => a - b);
  const round = (value) => (value === undefined ? null : +value.toFixed(1));
  return {
    frames: sorted.length,
    p95: round(sorted[Math.floor(sorted.length * 0.95)]),
    max: round(sorted.at(-1)),
    over50: sorted.filter((value) => value > 50).length,
  };
}

async function run(world, [width, height]) {
  const phone = width < 600;
  const browser = await chromium.launch({
    args: chromiumArgs,
    env: { ...process.env, ...coldDriverCaches },
  });
  const result = { world, viewport: `${width}x${height}`, failures: [] };
  try {
    const context = await browser.newContext({
      viewport: { width, height },
      serviceWorkers: "block",
      ...(phone && { isMobile: true, hasTouch: true, deviceScaleFactor: 3 }),
    });
    const allowed = new URL(origin).origin;
    await context.route(
      (url) => url.origin !== allowed,
      (route) => route.abort(),
    );
    for (const path of blockedPaths)
      await context.route(path, (route) => route.abort());
    await installFixtureGeneration(context);
    if (world === "catalog") await catalogGeneration(context);
    await context.addInitScript(pageProbe);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error).slice(0, 300)));
    await page.goto(origin);
    await page
      .locator("main.app[data-renderer-availability=ready]")
      .waitFor({ timeout: 90_000 });
    const renderer = await page.evaluate(() => {
      const gl = window.__orbsieLookProbe?.webgl?.three?.()?.gl;
      const context = gl?.getContext();
      const info = context?.getExtension("WEBGL_debug_renderer_info");
      return {
        parallelCompile: Boolean(
          gl?.extensions.has("KHR_parallel_shader_compile"),
        ),
        name: info ? context.getParameter(info.UNMASKED_RENDERER_WEBGL) : null,
      };
    });
    result.renderer = renderer;
    await page.waitForTimeout(landingMs);
    const marks = await page.evaluate(() =>
      Object.fromEntries(
        ["orbsie-shader-warmup-start", "orbsie-shader-warmup-warm"].map(
          (name) => [name, performance.getEntriesByName(name)[0]?.startTime],
        ),
      ),
    );
    result.warmup = {
      startedAtMs: marks["orbsie-shader-warmup-start"] ?? null,
      warmAtMs: marks["orbsie-shader-warmup-warm"] ?? null,
    };
    if (result.warmup.warmAtMs === null)
      result.failures.push("The warm-up did not finish on the landing.");

    await page
      .locator("#prompt")
      .fill(world === "catalog" ? CATALOG_PROMPT : ISLAND_PROMPT);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await page
      .getByText(world === "catalog" ? CATALOG_DONE : "Your island is alive!", {
        exact: false,
      })
      .first()
      .waitFor({ timeout: 120_000 });
    // Catalog models finish loading and forming after the commit message.
    await page.waitForTimeout(world === "catalog" ? 4000 : 2500);
    await page.evaluate(() => {
      window.__shaderWarmupProbe.completeAt = performance.now();
      window.__shaderWarmupProbe.stage = "built";
    });
    if (output)
      await page.screenshot({
        path: join(output, `built-${world}-${width}.png`),
      });

    if (world === "island") {
      await page.evaluate(() => {
        window.__shaderWarmupProbe.stage = "select";
      });
      await page
        .getByRole("button", { name: "Show objects", exact: true })
        .click();
      await page
        .locator("#object-finder")
        .getByRole("button", { name: /Friendly tree/ })
        .first()
        .click();
      await page.waitForTimeout(2000);
      const clear = page.getByRole("button", { name: "Clear selected object" });
      if (await clear.isVisible().catch(() => false)) await clear.click();
      await page.waitForTimeout(500);
      await page.evaluate(() => {
        window.__shaderWarmupProbe.stage = "play";
      });
      await page.locator(".play-toolbar button", { hasText: /^Play/ }).click();
      await page.waitForTimeout(2500);
      if (!phone) {
        await page.keyboard.down("w");
        await page.waitForTimeout(1200);
        await page.keyboard.up("w");
        await page.keyboard.press("Space");
      }
      await page.waitForTimeout(1000);
    }

    const probe = await page.evaluate(() => window.__shaderWarmupProbe);
    const relative = (time) =>
      time === null || time === undefined
        ? null
        : Math.round(time - probe.submitAt);
    const warmStart = result.warmup.startedAtMs ?? Infinity;
    const warmEnd = result.warmup.warmAtMs ?? probe.submitAt;
    result.landingWhileWarming = frameStats(
      probe.frames
        .filter(([time]) => time >= warmStart && time <= warmEnd + 16)
        .map(([, duration]) => duration),
    );
    result.warmup.programs = probe.created.filter(
      ({ stage, warmup }) => stage === "landing" && warmup,
    ).length;
    result.firstSeedMs = relative(probe.firstSeedAt);
    result.completeMs = relative(probe.completeAt);
    const forming = probe.frames.filter(
      ([time]) => time >= probe.firstSeedAt && time <= probe.completeAt,
    );
    result.build = frameStats(
      probe.frames
        .filter(([time]) => time >= probe.submitAt && time <= probe.completeAt)
        .map(([, duration]) => duration),
    );
    result.forming = frameStats(forming.map(([, duration]) => duration));
    result.longFrames = probe.frames
      .filter(([time, duration]) => time >= probe.submitAt && duration > 50)
      .map(([time, duration, stage]) => ({
        atMs: relative(time),
        ms: +duration.toFixed(1),
        stage,
      }));
    const linked = (filter) =>
      probe.created.filter(filter).map(({ at, type, warmup, environment }) => ({
        atMs: relative(at),
        type,
        ...(warmup && { warmup }),
        ...(environment && { environment }),
      }));
    result.programLinks = {
      // PMREM programs: the workspace sky is filtered once as the descent
      // starts, before the first seed.
      descentStart: linked(
        ({ at }) =>
          at >= probe.submitAt &&
          (probe.firstSeedAt === null || at < probe.firstSeedAt),
      ),
      forming: linked(
        ({ at }) => at >= probe.firstSeedAt && at <= probe.completeAt,
      ),
      ...(world === "island" && {
        select: linked(({ stage }) => stage === "select"),
        play: linked(({ stage }) => stage === "play"),
      }),
    };
    if (probe.firstSeedAt === null)
      result.failures.push("No seed became visible.");
    for (const [stage, links] of Object.entries(result.programLinks))
      if (stage !== "descentStart" && links.length > 0)
        result.failures.push(`${links.length} program links while ${stage}.`);
    if (result.landingWhileWarming.over50 > 0)
      result.failures.push("A landing frame over 50 ms while warming.");
    result.pageErrors = errors;
    await context.close();
  } catch (error) {
    result.failures.push(String(error).split("\n")[0]);
  } finally {
    await browser.close();
  }
  return result;
}

if (output) await mkdir(output, { recursive: true });
const results = [];
for (const viewport of viewports)
  for (const world of worlds) {
    const result = await run(world, viewport);
    results.push(result);
    console.log(JSON.stringify(result));
  }
const report = {
  origin,
  passed: results.every(({ failures }) => failures.length === 0),
  results,
};
if (output)
  await writeFile(
    join(output, "shader-warmup-report.json"),
    JSON.stringify(report, null, 2),
  );
console.log(JSON.stringify({ passed: report.passed }));
process.exitCode = report.passed ? 0 : 1;
