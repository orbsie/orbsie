#!/usr/bin/env node
// Recolour a generated object that wears a surface material, in the real
// editor, and check the object keeps its material in the new hue instead of
// multiplying the two colours to near-black (a satin-brass gate recoloured to
// #3b7bd8 rendered almost black).
//
// The editor, browser modeling and both renderers run locally. Only
// /api/config, /api/trial and /api/generate are fulfilled; generation returns
// fixed command streams. No provider or model call is made.
//
//   TEST_URL=http://127.0.0.1:3000 node scripts/verify-surface-recolor-browser.mjs NEW_DIR
//   ORBSIE_RENDERER=software ... runs the software renderer.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import sharp from "sharp";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";

const origin = process.env.TEST_URL ?? "http://localhost:3048";
const output = process.argv[2];
if (!output) throw Error("Provide a new evidence directory.");
await mkdir(output);
const software = process.env.ORBSIE_RENDERER === "software";
const id = "gate";
const recolor = "#3b7bd8";
const fixture = [
  {
    type: "reserve_entity",
    entity: {
      id,
      label: "Locked brass gate",
      position: [0, 0, 0],
      scale: [1, 1, 1],
      color: "#b98d54",
      stage: "seed",
    },
  },
  {
    type: "set_geometry",
    id,
    geometry: {
      kind: "generated",
      detail: "refined",
      job: {
        backend: "browser-manifold",
        recipe: {
          version: 1,
          revision: 0,
          output: "gate-raised",
          nodes: [
            { id: "gate-panel", kind: "box", size: [1.45, 0.95, 1.45] },
            {
              id: "gate-raised",
              kind: "transform",
              input: "gate-panel",
              position: [0, 0.475, 0],
              rotation: [0, 0, 0],
              scale: [1, 1, 1],
            },
          ],
        },
      },
    },
  },
  {
    type: "set_surface",
    id,
    surface: { id: "satin-brass", repeatMeters: 0.35 },
  },
  { type: "commit_revision", message: "Brass gate ready." },
];
const edit = [
  { type: "set_material", id, color: recolor },
  { type: "commit_revision", message: "The gate is blue now." },
];

const report = {
  origin,
  renderer: software ? "software" : "webgl",
  recolor,
  pageErrors: [],
  generationRequests: 0,
  passed: false,
};
const browser = await chromium.launch({
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});

/** Linear-light luminance of an sRGB pixel. */
function luminance([r, g, b]) {
  const linear = (value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

async function pixels(path) {
  const { data, info } = await sharp(path)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

// The gate is the only object, and only its colour changes between the two
// shots: pixels that changed right of the chat panel (which covers the
// canvas's left third at this viewport) are the gate's.
function changedRegion(before, after) {
  const viewportLeft = Math.round(before.width * 0.36);
  const mask = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  for (let pixel = 0; pixel < before.width * before.height; pixel++) {
    const offset = pixel * 3;
    const distance = Math.hypot(
      before.data[offset] - after.data[offset],
      before.data[offset + 1] - after.data[offset + 1],
      before.data[offset + 2] - after.data[offset + 2],
    );
    if (distance < 40) continue;
    const x = pixel % before.width;
    const y = Math.floor(pixel / before.width);
    if (x < viewportLeft) continue;
    mask.push(pixel);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { mask, box: { minX, minY, maxX, maxY } };
}

function stats(image, mask) {
  const sum = [0, 0, 0];
  const lums = [];
  for (const pixel of mask) {
    const rgb = [...image.data.subarray(pixel * 3, pixel * 3 + 3)];
    for (let channel = 0; channel < 3; channel++) sum[channel] += rgb[channel];
    lums.push(luminance(rgb));
  }
  const mean = sum.map((value) => value / mask.length);
  lums.sort((a, b) => a - b);
  const average = lums.reduce((total, value) => total + value, 0) / lums.length;
  return {
    meanSrgb: mean.map((value) => Math.round(value)),
    meanLuminance: Number(average.toFixed(4)),
    // Brightness spread across the face: the material's pattern and sheen.
    luminanceP10: Number(lums[Math.floor(lums.length * 0.1)].toFixed(4)),
    luminanceP90: Number(lums[Math.floor(lums.length * 0.9)].toFixed(4)),
  };
}

try {
  const context = await browser.newContext({
    viewport: { width: 1120, height: 750 },
    reducedMotion: "reduce",
  });
  if (software)
    await context.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, attributes) {
        if (["webgl", "webgl2", "experimental-webgl"].includes(kind))
          return null;
        return getContext.call(this, kind, attributes);
      };
    });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (["data:", "blob:"].includes(url.protocol)) return route.continue();
    if (url.origin !== new URL(origin).origin) return route.abort();
    if (url.pathname === "/api/trial")
      return route.fulfill({
        json: { enabled: true, limit: 25, remaining: 25 },
      });
    if (url.pathname === "/api/config")
      return route.fulfill({
        json: { accounts: false, groundedAuthoringProgress: true },
      });
    if (url.pathname === "/api/generate") {
      const commands = ++report.generationRequests === 1 ? fixture : edit;
      return route.fulfill({
        contentType: "application/x-ndjson",
        body:
          commands.map((command) => JSON.stringify(command)).join("\n") + "\n",
      });
    }
    if (url.pathname.startsWith("/api/")) return route.abort();
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(40_000);
  page.on("pageerror", (error) => {
    if (
      software &&
      /THREE\.WebGLRenderer: Error creating WebGL context/.test(error.message)
    )
      return;
    report.pageErrors.push(error.message);
  });
  const entry = new URL(origin);
  entry.hash = `builder=${encodeURIComponent(JSON.stringify({ url: "http://127.0.0.1:9999", token: "a".repeat(43) }))}`;
  await page.goto(entry.href);
  await expect(
    page.locator(software ? ".software-world canvas" : "canvas").first(),
  ).toBeVisible();
  await page
    .getByPlaceholder("What experience to build?")
    .fill("Build a satin brass gate.");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const saved = async (predicate) => {
    let gate;
    await expect
      .poll(
        async () => {
          if (
            await page
              .getByRole("button", { name: "Download diagnostics" })
              .isVisible()
          )
            throw Error("The editor rejected a fixture command.");
          gate = (await storageSnapshot(page)).project?.entities.find(
            (entity) => entity.id === id,
          );
          return Boolean(gate?.geometry?.model?.sha256 && predicate(gate));
        },
        { timeout: 60_000 },
      )
      .toBe(true);
    return gate;
  };
  const before = await saved((gate) => gate.surface?.id === "satin-brass");
  await expect(
    page.getByRole("button", { name: "Share Orb", exact: true }),
  ).toBeEnabled();
  await page.waitForTimeout(2500);
  const canvas = page
    .locator(software ? ".software-world canvas" : "canvas")
    .first();
  await canvas.screenshot({ path: join(output, "before.png") });

  await page.locator("#prompt").fill("Make the gate blue.");
  await page.getByRole("button", { name: /^(?:Change this|Send)$/ }).click();
  const after = await saved((gate) => gate.geometry?.tint === recolor);
  assert.equal(after.surface?.id, "satin-brass");
  assert.equal(after.geometry.model.sha256, before.geometry.model.sha256);
  await expect(
    page.getByRole("button", { name: "Share Orb", exact: true }),
  ).toBeEnabled();
  await page.waitForTimeout(2500);
  await canvas.screenshot({ path: join(output, "after.png") });

  const shots = {
    before: await pixels(join(output, "before.png")),
    after: await pixels(join(output, "after.png")),
  };
  const { mask, box } = changedRegion(shots.before, shots.after);
  assert(mask.length > 2000, "The recolour must visibly change the gate.");
  report.changedPixels = mask.length;
  report.region = box;
  const crop = {
    left: Math.max(0, box.minX - 12),
    top: Math.max(0, box.minY - 12),
    width:
      Math.min(shots.before.width, box.maxX + 13) - Math.max(0, box.minX - 12),
    height:
      Math.min(shots.before.height, box.maxY + 13) - Math.max(0, box.minY - 12),
  };
  for (const name of ["before", "after"])
    await sharp(join(output, `${name}.png`))
      .extract(crop)
      .toFile(join(output, `${name}-crop.png`));
  report.before = stats(shots.before, mask);
  report.after = stats(shots.after, mask);
  const [r, g, b] = report.after.meanSrgb;
  // Blue, like the requested #3b7bd8, rather than near-black.
  assert(b > r * 1.6 && b > g, `The recoloured gate is not blue: ${[r, g, b]}`);
  assert(
    report.after.meanLuminance >= report.before.meanLuminance * 0.35,
    "The recoloured gate is far darker than the brass gate.",
  );
  assert(b >= 90, `The recoloured gate is near-black: ${[r, g, b]}`);
  // The brushed pattern and metallic sheen still vary across the face.
  assert(
    report.after.luminanceP90 / Math.max(report.after.luminanceP10, 1e-4) >=
      Math.min(
        1.25,
        report.before.luminanceP90 / Math.max(report.before.luminanceP10, 1e-4),
      ),
    "The recoloured gate lost the material's brightness variation.",
  );
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.failure = String(error).slice(0, 1500);
  process.exitCode = 1;
} finally {
  await browser.close();
  await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
