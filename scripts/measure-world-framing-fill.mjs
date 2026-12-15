#!/usr/bin/env node
// Measure how a finished world is framed in the editor, and where the save
// notice rests, for the island and garden fixtures at desktop and phone
// sizes. Generation is deterministic (scripts/fixture-generation.mjs); model,
// review, publish and account APIs are blocked, and so is every non-loopback
// host, so no provider calls are made.
//
// Usage:
//   TEST_URL=http://127.0.0.1:3000 node scripts/measure-world-framing-fill.mjs <evidence directory>
// Options (environment):
//   FILL_SIZES     comma list of sizes below (default: all)
//   FILL_FIXTURES  island,garden (default: both)
//   FILL_RENDERER  gpu or swiftshader (default: swiftshader)
//   FILL_RELOAD=1  also reload the saved world and measure its open frame
//
// Fill is the projected extent of the world's navigation bounds over the
// free frame (src/lib/editor-frame-viewport.ts) in the limiting direction.
// Each run fails when that fill is below 0.75, when the world is clipped by
// the frame, when the passing notice overlaps the world, or when a notice
// that rests in a declared notice band (--sheet-notice-band above the phone
// sheet, --workspace-notice-band along the workspace's foot) does not fit in
// it. The report and screenshots go to the evidence directory.
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const output = process.argv[2];
if (!output || process.argv.length !== 3)
  throw Error(
    "Usage: node scripts/measure-world-framing-fill.mjs <evidence directory>",
  );
const evidence = resolve(output);
await mkdir(evidence, { recursive: true });

const origin = process.env.TEST_URL ?? "http://127.0.0.1:3000";
const renderer = process.env.FILL_RENDERER ?? "swiftshader";
const PROMPTS = {
  island:
    "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.",
  garden: "A garden whose flowers open when clicked",
};
const DONE = {
  island: "Your island is alive!",
  garden: "Your little garden is ready.",
};
const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const phone = (width, height) => ({
  viewport: { width, height },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent: MOBILE_UA,
});
const SIZES = {
  "1440x900": { viewport: { width: 1440, height: 900 } },
  "1280x720": { viewport: { width: 1280, height: 720 } },
  "390x844": phone(390, 844),
  "844x390": phone(844, 390),
  "568x320": phone(568, 320),
  "390x640": phone(390, 640),
  "375x629": phone(375, 629),
  "360x620": phone(360, 620),
};
const sizeNames = (process.env.FILL_SIZES ?? Object.keys(SIZES).join(","))
  .split(",")
  .filter(Boolean);
const fixtureNames = (process.env.FILL_FIXTURES ?? "island,garden")
  .split(",")
  .filter(Boolean);
for (const name of sizeNames)
  if (!SIZES[name]) throw Error(`Unknown size ${name}.`);
for (const name of fixtureNames)
  if (!PROMPTS[name]) throw Error(`Unknown fixture ${name}.`);

// The page measures the free frame with the editor's own code.
const frameBundle = await build({
  entryPoints: ["src/lib/editor-frame-viewport.ts"],
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  globalName: "__framingFill",
});
// Navigation bounds exactly as the editor's frame_content receives them.
const boundsBundle = await build({
  stdin: {
    contents: `export { committedWorldNavigationBounds } from "./src/lib/world-navigation-bounds";`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const { committedWorldNavigationBounds } = await import(
  `data:text/javascript;base64,${Buffer.from(boundsBundle.outputFiles[0].contents).toString("base64")}`
);

const BLOCKED = [
  /^\/api\/generate\/review/,
  /^\/api\/generate\/campaign/,
  /^\/api\/chatgpt\//,
  /^\/api\/provider-session/,
  /^\/api\/models/,
  /^\/api\/generation-diagnostics/,
  /^\/api\/publish/,
  /^\/api\/waitlist/,
  /^\/api\/auth\/sign-/,
  /^\/api\/trial\/reset-recent/,
];
const BLOCKED_WRITES = [
  /^\/api\/projects/,
  /^\/api\/generation-runs/,
  /^\/api\/generated-models/,
  /^\/api\/orb-session/,
];

async function measure(page) {
  const project = await page.evaluate(() =>
    JSON.parse(JSON.stringify(window.__orbsieLookProbe.webgl.project())),
  );
  const bounds = committedWorldNavigationBounds(project);
  return page.evaluate((bounds) => {
    const { camera, gl } = window.__orbsieLookProbe.webgl.three();
    camera.updateMatrixWorld();
    const canvas = gl.domElement.getBoundingClientRect();
    const host = gl.domElement.parentElement;
    const editor = host.closest(".app.is-workspace:not(.is-public)");
    const viewport = window.__framingFill.measureEditorFrameViewport(host);
    const pixels = (x, y) => ({
      x: canvas.left + ((x + 1) / 2) * canvas.width,
      y: canvas.top + ((1 - y) / 2) * canvas.height,
    });
    const ndc = viewport?.frameViewport;
    const frame = ndc && {
      left: pixels(ndc.left, 0).x,
      right: pixels(ndc.right, 0).x,
      top: pixels(0, ndc.top).y,
      bottom: pixels(0, ndc.bottom).y,
    };
    const world = {
      left: Infinity,
      right: -Infinity,
      top: Infinity,
      bottom: -Infinity,
    };
    let behind = 0;
    const point = camera.position.clone();
    for (const { min, max } of bounds)
      for (let corner = 0; corner < 8; corner++) {
        point
          .set(
            corner & 1 ? max[0] : min[0],
            corner & 2 ? max[1] : min[1],
            corner & 4 ? max[2] : min[2],
          )
          .project(camera);
        if (point.z > 1 || point.z < -1) behind++;
        const { x, y } = pixels(point.x, point.y);
        world.left = Math.min(world.left, x);
        world.right = Math.max(world.right, x);
        world.top = Math.min(world.top, y);
        world.bottom = Math.max(world.bottom, y);
      }
    const fill = frame && {
      x: (world.right - world.left) / (frame.right - frame.left),
      y: (world.bottom - world.top) / (frame.bottom - frame.top),
      clipped:
        behind > 0 ||
        world.left < frame.left - 0.5 ||
        world.right > frame.right + 0.5 ||
        world.top < frame.top - 0.5 ||
        world.bottom > frame.bottom + 0.5,
    };
    if (fill) fill.limiting = Math.max(fill.x, fill.y);
    const rect = (element) => {
      const box = element?.getBoundingClientRect();
      return (
        box && {
          left: box.left,
          right: box.right,
          top: box.top,
          bottom: box.bottom,
        }
      );
    };
    const toastElement = document.querySelector(".toast");
    const toast = rect(toastElement);
    const passing =
      toastElement &&
      !toastElement.matches(".error, :has(> .toast-actions)") &&
      toastElement.parentElement === editor;
    const band = (element, property) =>
      element
        ? Number.parseFloat(
            getComputedStyle(element).getPropertyValue(property),
          )
        : NaN;
    const sheet = editor?.querySelector(":scope > .chat-panel");
    const bands = {
      sheet: band(sheet, "--sheet-notice-band") || 0,
      workspace: band(editor, "--workspace-notice-band") || 0,
    };
    // A passing notice that rests in a declared band must fit inside it.
    let restingBand = null;
    if (passing && editor && !editor.dataset.noticeBand) {
      const sheetTop = rect(sheet)?.top;
      const editorBottom = rect(editor).bottom;
      if (
        bands.sheet &&
        toast.bottom <= sheetTop + 0.5 &&
        toast.bottom > sheetTop - bands.sheet
      )
        restingBand = { top: sheetTop - bands.sheet, bottom: sheetTop };
      else if (bands.workspace && toast.bottom > editorBottom - bands.workspace)
        restingBand = {
          top: editorBottom - bands.workspace,
          bottom: editorBottom,
        };
    }
    const overlap =
      toast && frame
        ? Math.max(
            0,
            Math.min(toast.right, world.right) -
              Math.max(toast.left, world.left),
          ) *
          Math.max(
            0,
            Math.min(toast.bottom, world.bottom) -
              Math.max(toast.top, world.top),
          )
        : 0;
    return {
      canvas: rect(gl.domElement),
      frame,
      world,
      fill,
      worldPixels: {
        width: world.right - world.left,
        height: world.bottom - world.top,
      },
      toast: toast && { text: toastElement.textContent, passing, ...toast },
      noticeBand: editor?.dataset.noticeBand ?? null,
      bands,
      restingBand,
      notice: {
        overlapsWorldPx2: overlap,
        outsideRestingBand: Boolean(
          restingBand &&
          (toast.top < restingBand.top - 0.5 ||
            toast.bottom > restingBand.bottom + 0.5),
        ),
      },
      zoom:
        document
          .querySelector('[aria-label^="Zoom in, currently"]')
          ?.getAttribute("aria-label") ?? null,
    };
  }, bounds);
}

function failures(stage, measured) {
  if (!measured) return [`${stage}: no measurement`];
  const found = [];
  if (!measured.fill) found.push(`${stage}: no free frame`);
  else {
    if (measured.fill.limiting < 0.75)
      found.push(`${stage}: fill ${measured.fill.limiting.toFixed(3)} < 0.75`);
    if (measured.fill.clipped) found.push(`${stage}: world clipped`);
  }
  if (measured.notice.overlapsWorldPx2 > 0)
    found.push(
      `${stage}: notice overlaps the world by ${measured.notice.overlapsWorldPx2.toFixed(0)} px²`,
    );
  if (measured.notice.outsideRestingBand)
    found.push(`${stage}: notice taller than its declared band`);
  return found;
}

const args =
  renderer === "gpu"
    ? [
        "--use-gl=angle",
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
        "--enable-gpu",
      ]
    : [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ];
const browser = await chromium.launch({ headless: true, args });
const report = { origin, renderer, runs: {} };
let failed = false;
try {
  for (const sizeName of sizeNames)
    for (const fixture of fixtureNames) {
      const label = `${fixture}-${sizeName}`;
      const run = {
        external: [],
        blocked: [],
        pageErrors: [],
        failures: [],
      };
      report.runs[label] = run;
      const options = SIZES[sizeName];
      const context = await browser.newContext({
        serviceWorkers: "block",
        ...options,
      });
      await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
          if (url.protocol === "http:" || url.protocol === "https:") {
            run.external.push(`${request.method()} ${request.url()}`);
            return route.abort();
          }
          return route.fallback();
        }
        const write = !["GET", "HEAD"].includes(request.method());
        if (
          url.pathname.startsWith("/api/") &&
          (BLOCKED.some((pattern) => pattern.test(url.pathname)) ||
            (write &&
              BLOCKED_WRITES.some((pattern) => pattern.test(url.pathname))))
        ) {
          run.blocked.push(`${request.method()} ${url.pathname}`);
          return route.abort();
        }
        return route.fallback();
      });
      // Registered after the blocklist, so it handles /api/generate first.
      await installFixtureGeneration(context);
      await context.addInitScript(() => {
        window.__orbsieLookProbe = {};
      });
      await context.addInitScript({
        content: `${frameBundle.outputFiles[0].text}\nwindow.__framingFill = __framingFill;`,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(30_000);
      page.on("pageerror", (error) =>
        run.pageErrors.push(error.message.slice(0, 300)),
      );
      const shot = (stage) =>
        page.screenshot({ path: `${evidence}/${label}-${stage}.png` });
      const settled = () =>
        page
          .locator('canvas[data-navigation-settled="true"]')
          .first()
          .waitFor({ timeout: 30_000 });
      try {
        await page.goto(origin, { waitUntil: "domcontentloaded" });
        await page
          .locator("main.app[data-renderer-availability=ready]")
          .waitFor({ timeout: 120_000 });
        const prompt = page.locator("#prompt");
        await prompt.click();
        await prompt.fill(PROMPTS[fixture]);
        const create = page.getByRole("button", {
          name: "Create",
          exact: true,
        });
        if (options.hasTouch) await create.tap();
        else await create.click();
        await page
          .getByText(DONE[fixture], { exact: false })
          .first()
          .waitFor({ timeout: 120_000 });
        await page
          .locator(".authoring-activity-message .pulse-orb")
          .first()
          .waitFor({ state: "detached", timeout: 30_000 })
          .catch(() => {});
        await settled();
        await page.waitForTimeout(1_200);
        run.afterBuild = await measure(page);
        await shot("build-complete");
        run.failures.push(...failures("after build", run.afterBuild));
        if (!run.afterBuild.toast)
          run.failures.push("after build: no save notice shown");
        const fit = page.getByRole("button", { name: "Frame content" });
        if (options.hasTouch) await fit.tap();
        else await fit.click();
        await page.waitForTimeout(400);
        await settled();
        await page.waitForTimeout(300);
        run.afterFit = await measure(page);
        await shot("after-fit");
        run.failures.push(...failures("after Frame content", run.afterFit));
        if (process.env.FILL_RELOAD === "1") {
          await page.reload({ waitUntil: "domcontentloaded" });
          await page
            .locator("main.app[data-renderer-availability=ready]")
            .waitFor({ timeout: 120_000 });
          await settled();
          await page.waitForTimeout(2_500);
          run.afterReload = await measure(page);
          await shot("after-reload");
          run.failures.push(...failures("after reload", run.afterReload));
        }
      } catch (error) {
        run.failures.push(`run: ${error.message.split("\n")[0].slice(0, 300)}`);
        await shot("failure").catch(() => {});
      }
      await context.close();
      if (run.external.length)
        run.failures.push(`${run.external.length} external requests`);
      if (run.pageErrors.length)
        run.failures.push(`${run.pageErrors.length} page errors`);
      failed ||= run.failures.length > 0;
      const after = run.afterBuild;
      console.log(
        label,
        after?.fill
          ? `fill ${after.fill.limiting.toFixed(3)} (x ${after.fill.x.toFixed(3)}, y ${after.fill.y.toFixed(3)}), world ${after.worldPixels.width.toFixed(0)}x${after.worldPixels.height.toFixed(0)} px, notice overlap ${after.notice.overlapsWorldPx2.toFixed(0)} px², notice band ${after.noticeBand ?? "kept clear"}`
          : "not measured",
        run.failures.length ? `FAILED: ${run.failures.join("; ")}` : "ok",
      );
    }
} finally {
  await browser.close();
  await writeFile(
    `${evidence}/report.json`,
    `${JSON.stringify(report, null, 2)}\n`,
  );
}
console.log(failed ? "failed" : "passed", evidence);
process.exitCode = failed ? 1 : 0;
