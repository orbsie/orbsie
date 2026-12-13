#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

const url = process.env.TEST_URL ?? "http://127.0.0.1:3147";
const origin = new URL(url).origin;
const output = process.argv[2];
const measure = process.env.ORBSIE_MEASURE_LANDING === "1";
const verifyDetails = process.env.ORBSIE_LANDING_DETAIL === "1";
const artVersion = process.env.ORBSIE_LANDING_ART_VERSION;
const fullMatrix = measure || process.env.ORBSIE_LANDING_FULL_MATRIX === "1";
const native = process.env.ORBSIE_LANDING_GPU === "native";
const requestedThemes = process.env.ORBSIE_LANDING_THEMES;
const selectedThemes = requestedThemes
  ? requestedThemes.split(",").map(Number)
  : Array.from({ length: 10 }, (_, index) => index);
assert(
  !artVersion || /^v\d+$/.test(artVersion),
  "Expected an art version such as v11",
);
assert(
  selectedThemes.length > 0 &&
    new Set(selectedThemes).size === selectedThemes.length &&
    selectedThemes.every(
      (index) => Number.isInteger(index) && index >= 0 && index < 10,
    ),
  "ORBSIE_LANDING_THEMES must be distinct indices from 0 through 9",
);
if (!output || process.argv.length !== 3)
  throw Error(
    "Usage: node scripts/verify-landing-orb-themes.mjs NEW_EVIDENCE_DIRECTORY",
  );
await mkdir(output);

const report = {
  scope: "Fresh Chromium documents with deterministic test randomness",
  webgl: [],
  mobile: [],
  software: [],
  reload: null,
  modelRequests: 0,
  blockedWrites: 0,
  source: url,
  requestedGpu: native ? "native" : "swiftshader",
};
const browser = await chromium.launch({
  headless: true,
  args: native
    ? [
        "--use-gl=angle",
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
      ]
    : [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
});

async function setupRenders(random, software, viewport, deviceScaleFactor = 1) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor,
    serviceWorkers: "block",
    reducedMotion: measure ? "no-preference" : "reduce",
  });
  await context.addInitScript(
    ({ random, software, measure }) => {
      Math.random = () => random;
      if (software) {
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...options) {
          if (["webgl", "webgl2", "experimental-webgl"].includes(type))
            return null;
          return original.call(this, type, ...options);
        };
      }
      if (measure) {
        const watcher = new MutationObserver(() => {
          if (
            !document.querySelector("[data-renderer-availability=ready]") ||
            !document.querySelector(
              "canvas[data-landing-orb-theme], .software-world canvas",
            )
          )
            return;
          watcher.disconnect();
          requestAnimationFrame(() =>
            performance.mark("orbsie-observed-theme-frame"),
          );
        });
        watcher.observe(document, {
          attributes: true,
          childList: true,
          subtree: true,
        });
      }
    },
    { random, software, measure },
  );
  await context.route("**/*", (route) => {
    const request = new URL(route.request().url());
    if (/^\/api\/(?:generate|generation)(?:[/-]|$)/.test(request.pathname)) {
      report.modelRequests++;
      return route.abort();
    }
    if (!["GET", "HEAD"].includes(route.request().method())) {
      report.blockedWrites++;
      return route.abort();
    }
    if (request.origin !== origin) return route.abort();
    if (request.pathname === "/api/config")
      return route.fulfill({ json: { accounts: false } });
    if (request.pathname === "/api/trial")
      return route.fulfill({
        json: { enabled: true, remaining: 25, limit: 25 },
      });
    return route.continue();
  });
  return context;
}

async function visibleTheme(page, software) {
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout: 15000,
  });
  if (software)
    await expect(page.locator(".software-world canvas")).toBeVisible();
  await expect(
    page.getByPlaceholder("What experience to build?"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create", exact: true }),
  ).toBeVisible();
  const marker = page.locator("[data-landing-orb-theme]").first();
  await expect(marker).toHaveAttribute("data-landing-orb-theme", /^[a-z-]+$/);
  return marker.getAttribute("data-landing-orb-theme");
}

function verifyThemeArt(visuals, id, software) {
  const file = new RegExp(
    `^/landing-art/(v\\d+)/${id}(?:-(compact))?-(surface|normal|orm|emissive|portrait-(?:1024|2048))\\.webp$`,
  );
  const byTier = new Map();
  let version = artVersion;
  for (const { path, status } of visuals) {
    assert.equal(status, 200, path);
    const match = path.match(file);
    assert(match, `Unexpected landing art for ${id}: ${path}`);
    const [, servedVersion, compact, layer] = match;
    version ??= servedVersion;
    assert.equal(servedVersion, version, path);
    const tier = compact ? "compact" : "high";
    if (!byTier.has(tier)) byTier.set(tier, new Set());
    assert(!byTier.get(tier).has(layer), `Repeated landing art: ${path}`);
    byTier.get(tier).add(layer);
  }
  if (software) {
    assert.equal(visuals.length, 1, `Expected one portrait for ${id}`);
    assert.match(visuals[0].path, /-portrait-(1024|2048)\.webp$/);
  } else {
    assert(byTier.size > 0, `No landing maps for ${id}`);
    for (const [tier, layers] of byTier) {
      for (const layer of ["surface", "normal", "orm"])
        assert(layers.has(layer), `Missing ${tier} ${layer} map for ${id}`);
      assert(
        [...layers].every((layer) => !layer.startsWith("portrait")),
        `Unexpected WebGL portrait for ${id}`,
      );
    }
  }
  return Object.fromEntries(
    [...byTier].map(([tier, layers]) => [tier, [...layers].sort()]),
  );
}

async function record(index, lane) {
  const software = lane === "software";
  const phone = lane !== "webgl";
  const context = await setupRenders(
    (index + 0.5) / 10,
    software,
    phone ? { width: 390, height: 844 } : { width: 1080, height: 760 },
    fullMatrix && phone ? 2 : 1,
  );
  try {
    const page = await context.newPage();
    const errors = [];
    const visuals = [];
    page.on("response", (response) => {
      const { pathname } = new URL(response.url());
      if (/^\/landing-art\/v\d+\//.test(pathname))
        visuals.push({ path: pathname, status: response.status() });
    });
    page.on("pageerror", (error) => {
      if (!software || !/Error creating WebGL context/i.test(error.message))
        errors.push(error.message);
    });
    await page.goto(url);
    const id = await visibleTheme(page, software);
    if (verifyDetails)
      await expect
        .poll(
          () =>
            visuals.filter(({ path }) =>
              software
                ? /-portrait-(1024|2048)\.webp$/.test(path)
                : /-(surface|normal|orm)\.webp$/.test(path),
            ).length,
        )
        .toBeGreaterThanOrEqual(software ? 1 : 3);
    const timings = measure
      ? await page.evaluate(async () => {
          const frame = () =>
            new Promise((resolve) => requestAnimationFrame(resolve));
          for (let n = 0; n < 40; n++) await frame();
          const values = [];
          let prev = await frame();
          for (let n = 0; n < 90; n++) {
            const current = await frame();
            values.push(current - prev);
            prev = current;
          }
          const sorted = values.toSorted((a, b) => a - b);
          const canvas = document.querySelector(
            "canvas[data-landing-orb-theme], .software-world canvas",
          );
          const gl = canvas.getContext("webgl2");
          const debug = gl?.getExtension("WEBGL_debug_renderer_info");
          return {
            firstContentfulPaintMs:
              performance.getEntriesByName("first-contentful-paint")[0]
                ?.startTime ?? null,
            firstObservedThemeFrameMs:
              performance.getEntriesByName("orbsie-observed-theme-frame")[0]
                ?.startTime ?? null,
            medianMs: sorted[44],
            p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
            samples: values.length,
            backingWidth: canvas.width,
            backingHeight: canvas.height,
            dpr: devicePixelRatio,
            renderer: gl
              ? debug
                ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
                : gl.getParameter(gl.RENDERER)
              : "Canvas2D",
          };
        })
      : undefined;
    const capture = await page.screenshot({
      path: `${output}/${lane}-${id}.png`,
      timeout: 25000,
    });
    assert.deepEqual(errors, []);
    const sha256 = createHash("sha256").update(capture).digest("hex");
    report[lane].push({
      index,
      id,
      sha256,
      ...(verifyDetails
        ? { visuals, artByTier: verifyThemeArt(visuals, id, software) }
        : {}),
      ...(timings ? { timings } : {}),
    });
  } finally {
    await context.close();
  }
}

try {
  for (const index of selectedThemes) await record(index, "webgl");
  assert.equal(
    new Set(report.webgl.map(({ id }) => id)).size,
    selectedThemes.length,
  );
  assert.equal(
    new Set(report.webgl.map(({ sha256 }) => sha256)).size,
    selectedThemes.length,
  );
  if (fullMatrix)
    for (const index of selectedThemes) {
      await record(index, "mobile");
      assert.equal(
        report.mobile.at(-1).id,
        report.webgl.find((row) => row.index === index).id,
      );
    }
  for (const index of fullMatrix
    ? selectedThemes
    : selectedThemes.filter((index) => index === 0 || index === 8)) {
    await record(index, "software");
    assert.equal(
      report.software.at(-1).id,
      report.webgl.find((row) => row.index === index).id,
    );
  }
  const context = await setupRenders(0, false, { width: 1000, height: 720 });
  try {
    const page = await context.newPage();
    await page.goto(url);
    const first = await visibleTheme(page, false);
    await page.reload();
    const second = await visibleTheme(page, false);
    assert.notEqual(first, second);
    report.reload = { first, second };
  } finally {
    await context.close();
  }
  assert.equal(report.modelRequests, 0);
  assert.equal(report.blockedWrites, 0);
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  await writeFile(
    `${output}/report.json`,
    `${JSON.stringify(report, null, 2)}\n`,
  );
  await browser.close();
}
