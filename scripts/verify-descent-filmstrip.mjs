#!/usr/bin/env node
/**
 * Deterministic descent filmstrip. Pins the shared parcel transition at fixed
 * progress values through the test-only `__orbsieDescentProbe` global and
 * captures the real editor in WebGL and Canvas2D.
 *
 * Usage: ORBSIE_TEST_URL=http://127.0.0.1:3017 \
 *   node scripts/verify-descent-filmstrip.mjs NEW_EVIDENCE_DIRECTORY
 *
 * Optional environment:
 *   ORBSIE_DESCENT_GPU=native         use the host GPU instead of SwiftShader
 *   ORBSIE_DESCENT_CAPTURE_ONLY=1     capture frames without geometry checks
 *   ORBSIE_DESCENT_BASELINE=DIRECTORY compare each canvas capture with the
 *                                     same frame of an earlier run
 *   ORBSIE_DESCENT_THEMES             comma-separated theme ids (default: fern
 *                                     archipelago, ringed gas giant, geode)
 *   ORBSIE_DESCENT_RENDERERS, ORBSIE_DESCENT_VIEWPORTS
 *     comma-separated subsets of webgl,software and desktop,phone
 *   ORBSIE_DESCENT_PROGRESS           comma-separated progress values
 *   ORBSIE_DESCENT_WORLD=wide         spread the fixture seeds ninefold, to a
 *                                     world about 58 m across its farthest seed
 *   ORBSIE_DESCENT_DEBUG=1            also save the comparison layers
 *
 * The generation route is a local stream of fixture seed reservations that
 * stays open, so every frame shows seed orbs and no provider is called.
 * Each frame is saved twice: the whole page, and the scene canvas alone in
 * canvas/, which the stability, baseline and layer checks compare.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import sharp from "sharp";

const url = process.env.ORBSIE_TEST_URL ?? "http://127.0.0.1:3017";
const origin = new URL(url).origin;
const output = process.argv[2];
if (!output || process.argv.length !== 3)
  throw Error(
    "Usage: node scripts/verify-descent-filmstrip.mjs NEW_EVIDENCE_DIRECTORY",
  );
const captureOnly = process.env.ORBSIE_DESCENT_CAPTURE_ONLY === "1";
const native = process.env.ORBSIE_DESCENT_GPU === "native";
const baseline = process.env.ORBSIE_DESCENT_BASELINE;
const debugLayers = process.env.ORBSIE_DESCENT_DEBUG === "1";
const wideWorld = process.env.ORBSIE_DESCENT_WORLD === "wide";
assert.ok(
  [undefined, "", "wide"].includes(process.env.ORBSIE_DESCENT_WORLD),
  "ORBSIE_DESCENT_WORLD must be wide or unset",
);
const pick = (name, values, known = values) => {
  const requested = process.env[name]?.split(",").filter(Boolean);
  if (!requested) return values;
  const chosen = known.filter((value) =>
    requested.includes(typeof value === "string" ? value : value.name),
  );
  assert.equal(chosen.length, requested.length, `${name} has unknown entries`);
  return chosen;
};
const themeOrder = [
  "fern-archipelago",
  "deep-sea-currents",
  "ice-fractures",
  "desert-canyons",
  "molten-cracks",
  "lunar-impact",
  "neon-circuitry",
  "candy-strata",
  "ringed-gas-giant",
  "crystal-geode",
];
// The default set covers an ocean world, a ringed giant and the highest relief;
// any theme can be requested by id.
const themes = pick(
  "ORBSIE_DESCENT_THEMES",
  ["fern-archipelago", "ringed-gas-giant", "crystal-geode"],
  themeOrder,
);
const renderers = pick("ORBSIE_DESCENT_RENDERERS", ["webgl", "software"]);
const viewports = pick("ORBSIE_DESCENT_VIEWPORTS", [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844, mobile: true },
]);
const progresses = process.env.ORBSIE_DESCENT_PROGRESS
  ? process.env.ORBSIE_DESCENT_PROGRESS.split(",").map(Number)
  : [0.15, 0.35, 0.55, 0.75, 0.95];
assert.ok(
  progresses.every((value) => value >= 0 && value <= 1),
  "ORBSIE_DESCENT_PROGRESS must list values from 0 through 1",
);
// LANDING_ORB_THEMES order in src/lib/landing-orb-themes.ts.

// Pixels whose summed RGB difference exceeds this belong to a layer.
const LAYER_DIFFERENCE = 36;
// Canvas2D antialiasing may spill this far past the clip circle.
const DISC_TOLERANCE = 1.5;
// Seeds stand on the globe, so pixels just above its limb are expected; a
// seed whose ray misses a sphere this much larger floats beside the globe.
const BESIDE_GLOBE_MARGIN = 0.06;

await mkdir(output);
await mkdir(join(output, "canvas"));

async function fixtureSeeds() {
  const bundled = await build({
    stdin: {
      contents: `export { fixtureEntities } from './src/lib/fixtures';`,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
  });
  const { fixtureEntities } = await import(
    `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`
  );
  const spread = wideWorld ? 9 : 1;
  return fixtureEntities(false).map((entity) => ({
    type: "reserve_entity",
    entity: {
      ...entity,
      position: [
        entity.position[0] * spread,
        entity.position[1],
        entity.position[2] * spread,
      ],
      geometry: undefined,
      stage: "seed",
    },
  }));
}

const seeds = await fixtureSeeds();
const openStreams = new Set();
const stream = createServer((request, response) => {
  request.resume();
  response.writeHead(200, {
    "Content-Type": "application/x-ndjson",
    "Cache-Control": "no-store",
  });
  openStreams.add(response);
  response.on("close", () => openStreams.delete(response));
  let index = 0;
  const next = () => {
    if (response.destroyed || index >= seeds.length) return;
    response.write(JSON.stringify(seeds[index++]) + "\n");
    setTimeout(next, 40);
  };
  next();
});
await new Promise((resolve) => stream.listen(0, "127.0.0.1", resolve));
const streamUrl = `http://127.0.0.1:${stream.address().port}/api/generate`;

const report = {
  scope:
    "Pinned descent progress in the real editor; seed reservations from src/lib/fixtures.ts on a local stream; zero provider calls",
  source: url,
  gpu: native ? "native" : "swiftshader",
  world: wideWorld ? "wide" : "fixture",
  captureOnly,
  progresses,
  frames: [],
  failures: [],
  externalRequests: [],
  pageErrors: [],
};

const browser = await chromium.launch({
  headless: true,
  args: native
    ? [
        "--use-gl=angle",
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
        "--enable-gpu",
      ]
    : [
        "--no-sandbox",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
});

async function raw(buffer) {
  const { data, info } = await sharp(buffer)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function difference(a, b, index) {
  return (
    Math.abs(a.data[index] - b.data[index]) +
    Math.abs(a.data[index + 1] - b.data[index + 1]) +
    Math.abs(a.data[index + 2] - b.data[index + 2])
  );
}

function changedPixels(a, b) {
  let count = 0;
  for (let index = 0; index < a.data.length; index += 3)
    if (difference(a, b, index) > LAYER_DIFFERENCE) count++;
  return count;
}

function invert4(m) {
  const inv = new Array(16);
  inv[0] =
    m[5] * m[10] * m[15] -
    m[5] * m[11] * m[14] -
    m[9] * m[6] * m[15] +
    m[9] * m[7] * m[14] +
    m[13] * m[6] * m[11] -
    m[13] * m[7] * m[10];
  inv[4] =
    -m[4] * m[10] * m[15] +
    m[4] * m[11] * m[14] +
    m[8] * m[6] * m[15] -
    m[8] * m[7] * m[14] -
    m[12] * m[6] * m[11] +
    m[12] * m[7] * m[10];
  inv[8] =
    m[4] * m[9] * m[15] -
    m[4] * m[11] * m[13] -
    m[8] * m[5] * m[15] +
    m[8] * m[7] * m[13] +
    m[12] * m[5] * m[11] -
    m[12] * m[7] * m[9];
  inv[12] =
    -m[4] * m[9] * m[14] +
    m[4] * m[10] * m[13] +
    m[8] * m[5] * m[14] -
    m[8] * m[6] * m[13] -
    m[12] * m[5] * m[10] +
    m[12] * m[6] * m[9];
  inv[1] =
    -m[1] * m[10] * m[15] +
    m[1] * m[11] * m[14] +
    m[9] * m[2] * m[15] -
    m[9] * m[3] * m[14] -
    m[13] * m[2] * m[11] +
    m[13] * m[3] * m[10];
  inv[5] =
    m[0] * m[10] * m[15] -
    m[0] * m[11] * m[14] -
    m[8] * m[2] * m[15] +
    m[8] * m[3] * m[14] +
    m[12] * m[2] * m[11] -
    m[12] * m[3] * m[10];
  inv[9] =
    -m[0] * m[9] * m[15] +
    m[0] * m[11] * m[13] +
    m[8] * m[1] * m[15] -
    m[8] * m[3] * m[13] -
    m[12] * m[1] * m[11] +
    m[12] * m[3] * m[9];
  inv[13] =
    m[0] * m[9] * m[14] -
    m[0] * m[10] * m[13] -
    m[8] * m[1] * m[14] +
    m[8] * m[2] * m[13] +
    m[12] * m[1] * m[10] -
    m[12] * m[2] * m[9];
  inv[2] =
    m[1] * m[6] * m[15] -
    m[1] * m[7] * m[14] -
    m[5] * m[2] * m[15] +
    m[5] * m[3] * m[14] +
    m[13] * m[2] * m[7] -
    m[13] * m[3] * m[6];
  inv[6] =
    -m[0] * m[6] * m[15] +
    m[0] * m[7] * m[14] +
    m[4] * m[2] * m[15] -
    m[4] * m[3] * m[14] -
    m[12] * m[2] * m[7] +
    m[12] * m[3] * m[6];
  inv[10] =
    m[0] * m[5] * m[15] -
    m[0] * m[7] * m[13] -
    m[4] * m[1] * m[15] +
    m[4] * m[3] * m[13] +
    m[12] * m[1] * m[7] -
    m[12] * m[3] * m[5];
  inv[14] =
    -m[0] * m[5] * m[14] +
    m[0] * m[6] * m[13] +
    m[4] * m[1] * m[14] -
    m[4] * m[2] * m[13] -
    m[12] * m[1] * m[6] +
    m[12] * m[2] * m[5];
  inv[3] =
    -m[1] * m[6] * m[11] +
    m[1] * m[7] * m[10] +
    m[5] * m[2] * m[11] -
    m[5] * m[3] * m[10] -
    m[9] * m[2] * m[7] +
    m[9] * m[3] * m[6];
  inv[7] =
    m[0] * m[6] * m[11] -
    m[0] * m[7] * m[10] -
    m[4] * m[2] * m[11] +
    m[4] * m[3] * m[10] +
    m[8] * m[2] * m[7] -
    m[8] * m[3] * m[6];
  inv[11] =
    -m[0] * m[5] * m[11] +
    m[0] * m[7] * m[9] +
    m[4] * m[1] * m[11] -
    m[4] * m[3] * m[9] -
    m[8] * m[1] * m[7] +
    m[8] * m[3] * m[5];
  inv[15] =
    m[0] * m[5] * m[10] -
    m[0] * m[6] * m[9] -
    m[4] * m[1] * m[10] +
    m[4] * m[2] * m[9] +
    m[8] * m[1] * m[6] -
    m[8] * m[2] * m[5];
  const det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
  return inv.map((value) => value / det);
}

function transform(m, [x, y, z, w]) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12] * w,
    m[1] * x + m[5] * y + m[9] * z + m[13] * w,
    m[2] * x + m[6] * y + m[10] * z + m[14] * w,
    m[3] * x + m[7] * y + m[11] * z + m[15] * w,
  ];
}

/** Exact silhouette test: does the camera ray through a pixel hit the globe? */
function globeSilhouette(webgl, width, height, scale = 1) {
  const inverse = invert4(webgl.camera.projectionView);
  const [cx, cy, cz] = webgl.planet.center;
  const radius = webgl.planet.radius * scale;
  const [ox, oy, oz] = webgl.camera.position;
  return (x, y) => {
    const ndc = [((x + 0.5) / width) * 2 - 1, 1 - ((y + 0.5) / height) * 2];
    const far = transform(inverse, [ndc[0], ndc[1], 1, 1]);
    const dx = far[0] / far[3] - ox;
    const dy = far[1] / far[3] - oy;
    const dz = far[2] / far[3] - oz;
    const length = Math.hypot(dx, dy, dz);
    const ux = dx / length;
    const uy = dy / length;
    const uz = dz / length;
    const lx = cx - ox;
    const ly = cy - oy;
    const lz = cz - oz;
    const along = lx * ux + ly * uy + lz * uz;
    if (along < 0) return false;
    const closest = lx * lx + ly * ly + lz * lz - along * along;
    return closest <= radius * radius;
  };
}

async function frame(page) {
  // Two animation frames apply a probe change; a third paints it.
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
      ),
  );
  await page.waitForTimeout(120);
  return page.screenshot();
}

async function canvasOnly(page, enabled) {
  await page.evaluate((enabled) => {
    const id = "orbsie-descent-canvas-only";
    document.getElementById(id)?.remove();
    if (!enabled) return;
    const style = document.createElement("style");
    style.id = id;
    style.textContent =
      "body * { visibility: hidden !important; } canvas { visibility: visible !important; }";
    document.head.append(style);
  }, enabled);
}

async function setProbe(page, values) {
  await page.evaluate((next) => {
    const probe = window.__orbsieDescentProbe;
    for (const [key, value] of Object.entries(next))
      if (value === undefined) delete probe[key];
      else probe[key] = value;
  }, values);
}

async function runScenario(theme, renderer, viewport) {
  const label = `${renderer}-${viewport.name}-${theme}`;
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    isMobile: Boolean(viewport.mobile),
    hasTouch: Boolean(viewport.mobile),
    reducedMotion: "no-preference",
    serviceWorkers: "block",
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const target = new URL(request.url());
    if (
      target.origin === origin ||
      ["data:", "blob:"].includes(target.protocol)
    )
      return route.fallback();
    report.externalRequests.push(`${request.method()} ${target.origin}`);
    return route.abort("blockedbyclient");
  });
  for (const path of [
    "**/api/generate/review**",
    "**/api/generate/campaign**",
    "**/api/chatgpt/**",
    "**/api/publish**",
    "**/api/provider-session**",
  ])
    await context.route(path, (route) => route.abort("blockedbyclient"));
  await context.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } }),
  );
  await context.route("**/api/generate", (route) =>
    route.request().method() === "POST"
      ? route.continue({ url: streamUrl })
      : route.abort("blockedbyclient"),
  );
  await context.addInitScript(
    ({ slot, slots, software }) => {
      try {
        sessionStorage.removeItem("orbsie.landing-orb-theme");
      } catch {}
      // Draws are a fixed sequence so star fields and other randomness
      // repeat. Until the globe shows its theme, every draw stays inside the
      // requested theme's tenth of the range (framework start-up also draws).
      let seed = 0x5eed;
      let pinned = true;
      Math.random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const value = seed / 4294967296;
        if (pinned && document.querySelector("[data-landing-orb-theme]"))
          pinned = false;
        return pinned ? (slot + 0.05 + 0.9 * value) / slots : value;
      };
      window.__orbsieDescentProbe = {};
      if (software) {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, attributes) {
          if (/webgl/.test(kind)) return null;
          return getContext.call(this, kind, attributes);
        };
      }
    },
    {
      slot: themeOrder.indexOf(theme),
      slots: themeOrder.length,
      software: renderer === "software",
    },
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    // The forced compatibility path is expected to refuse a WebGL context;
    // the app reports that and falls back to Canvas2D.
    if (
      renderer === "software" &&
      /Error creating WebGL context/i.test(error.message)
    )
      return;
    report.pageErrors.push(`${label}: ${error.message}`);
  });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 90000 });
  const shown = await page
    .locator("[data-landing-orb-theme]")
    .first()
    .getAttribute("data-landing-orb-theme");
  await page.waitForTimeout(1500);
  await setProbe(page, { hold: 0 });
  const prompt = page.getByPlaceholder("What experience to build?");
  await prompt.fill("Make a sunny little island with friendly trees");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.locator(".app.is-workspace").waitFor({ timeout: 30000 });
  // Let every reservation arrive and its seed orb settle.
  await page.waitForTimeout(seeds.length * 40 + 1800);

  for (const progress of progresses) {
    await setProbe(page, {
      hold: progress,
      hidePlanet: undefined,
      hideIsland: undefined,
    });
    const name = `${label}-p${String(Math.round(progress * 100)).padStart(2, "0")}.png`;
    await writeFile(join(output, name), await frame(page));
    // Layer comparisons read the canvas alone: page overlays have their own
    // animations (progress captions, spinners) that are not part of the scene.
    await canvasOnly(page, true);
    const canvasPng = await frame(page);
    await writeFile(join(output, "canvas", name), canvasPng);
    const a = await raw(canvasPng);
    const stable = changedPixels(a, await raw(await frame(page)));
    const record = {
      name,
      theme,
      shownTheme: shown,
      renderer,
      viewport: viewport.name,
      progress,
      unstablePixels: stable,
    };
    if (baseline && existsSync(join(baseline, "canvas", name)))
      record.baselineChangedPixels = changedPixels(
        a,
        await raw(await readFile(join(baseline, "canvas", name))),
      );
    if (!captureOnly) {
      const geometry = await page.evaluate(
        (kind) => window.__orbsieDescentProbe[kind] ?? null,
        renderer,
      );
      assert.ok(geometry, `${name}: the ${renderer} probe reported nothing`);
      assert.ok(
        Math.abs(geometry.progress - progress) < 1e-6,
        `${name}: progress was not pinned`,
      );
      await setProbe(page, { hideIsland: true });
      const withoutIslandPng = await frame(page);
      if (debugLayers)
        await writeFile(
          join(output, name.replace(".png", "-no-island.png")),
          withoutIslandPng,
        );
      const withoutIsland = await raw(withoutIslandPng);
      if (renderer === "webgl") {
        await setProbe(page, { hidePlanet: true });
        const neither = await raw(await frame(page));
        await setProbe(page, { hideIsland: undefined });
        const islandOnly = await raw(await frame(page));
        const inside = globeSilhouette(geometry, a.width, a.height);
        const nearGlobe = globeSilhouette(
          geometry,
          a.width,
          a.height,
          1 + BESIDE_GLOBE_MARGIN,
        );
        let seedPixels = 0;
        let visibleSeedPixels = 0;
        let hiddenInGlobe = 0;
        let besideGlobe = 0;
        for (let y = 0; y < a.height; y++)
          for (let x = 0; x < a.width; x++) {
            const index = (y * a.width + x) * 3;
            const alone = difference(islandOnly, neither, index);
            if (alone <= LAYER_DIFFERENCE) continue;
            seedPixels++;
            if (!nearGlobe(x, y)) besideGlobe++;
            const shownHere = difference(a, withoutIsland, index);
            if (shownHere > LAYER_DIFFERENCE / 2) visibleSeedPixels++;
            else if (inside(x, y)) hiddenInGlobe++;
          }
        Object.assign(record, {
          globeOpacity: geometry.planet.opacity,
          seedPixels,
          visibleSeedPixels,
          seedPixelsHiddenInsideGlobe: hiddenInGlobe,
          seedPixelsBesideGlobe: besideGlobe,
          // Informational: the pose derives the globe from the parcel, so
          // this restates the pose; the pixel checks test the renderer.
          islandOutsideGlobe: geometry.islandOutsideGlobe,
        });
        if (geometry.planet.opacity > 0.5) {
          // With only a few seed pixels on screen the hidden-seed check
          // cannot tell; the record says so instead of passing silently.
          if (seedPixels < 24) record.hiddenSeedCheck = "too few seed pixels";
          if (hiddenInGlobe > Math.max(12, seedPixels * 0.02))
            report.failures.push(
              `${name}: ${hiddenInGlobe} of ${seedPixels} seed-orb pixels are hidden inside the globe`,
            );
          if (besideGlobe > Math.max(12, seedPixels * 0.02))
            report.failures.push(
              `${name}: ${besideGlobe} of ${seedPixels} seed-orb pixels float beside the globe`,
            );
        }
      } else {
        const { disc } = geometry;
        let outside = 0;
        let entityPixels = 0;
        for (let y = 0; y < a.height; y++)
          for (let x = 0; x < a.width; x++) {
            const index = (y * a.width + x) * 3;
            if (difference(a, withoutIsland, index) <= LAYER_DIFFERENCE)
              continue;
            entityPixels++;
            if (
              !disc ||
              Math.hypot(x + 0.5 - disc.x, y + 0.5 - disc.y) >
                disc.radius + DISC_TOLERANCE
            )
              outside++;
          }
        Object.assign(record, {
          globeOpacity: geometry.globeOpacity,
          entityPixels,
          entityPixelsOutsideGlobe: outside,
        });
        if (progress < 0.84 && outside > 0)
          report.failures.push(
            `${name}: ${outside} entity pixels are drawn outside the globe disc`,
          );
      }
      await setProbe(page, { hidePlanet: undefined, hideIsland: undefined });
    }
    await canvasOnly(page, false);
    report.frames.push(record);
    console.log(JSON.stringify(record));
  }
  await setProbe(page, { hold: undefined });
  await context.close();
}

try {
  for (const viewport of viewports)
    for (const renderer of renderers)
      for (const theme of themes) await runScenario(theme, renderer, viewport);
  assert.equal(
    report.frames.length,
    themes.length * renderers.length * viewports.length * progresses.length,
  );
  if (report.pageErrors.length)
    report.failures.push(...report.pageErrors.map((error) => `page: ${error}`));
  if (report.externalRequests.length)
    report.failures.push(
      `Unexpected external requests: ${[...new Set(report.externalRequests)].join(", ")}`,
    );
  for (const record of report.frames)
    if (record.shownTheme !== record.theme)
      report.failures.push(
        `${record.name}: expected the ${record.theme} globe, saw ${record.shownTheme}`,
      );
} finally {
  await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2));
  for (const response of openStreams) response.destroy();
  stream.close();
  await browser.close();
}
if (report.failures.length) {
  console.error(report.failures.join("\n"));
  process.exitCode = 1;
} else console.log(`${report.frames.length} frames passed in ${output}`);
