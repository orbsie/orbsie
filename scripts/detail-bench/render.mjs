/**
 * Visual capture for the detail bench (Playwright). For one world and one
 * viewport: seed IndexedDB with the draft and its generated GLBs, resume it,
 * wait until every formation is ready, freeze the scene clock and capture
 * seven cameras. Each capture writes the canvas pixels (overlays hidden), a
 * per-entity label map from an ID pass, and the camera matrices.
 *
 * Cameras: overview (union AABB of non-floor entities, 35 degree elevation,
 * the app's own heading), zoom (x3 closer), focus-1..3 (the three largest
 * non-floor entities), play-start and play-walk (1.5 s of scripted forward
 * input in fixed 1/60 s steps).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { installGuard } from "./guard.mjs";
import { pageBootstrap } from "./page.mjs";

export const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 7a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  },
};
export const EDITOR_CAMERAS = ["overview", "zoom", "focus-1", "focus-2", "focus-3"];
export const PLAY_CAMERAS = ["play-start", "play-walk"];
export const CAMERAS = [...EDITOR_CAMERAS, ...PLAY_CAMERAS];

export const GPU_ARGS = [
  "--use-gl=angle",
  "--use-angle=vulkan",
  "--enable-features=Vulkan",
  "--ignore-gpu-blocklist",
  "--enable-gpu",
];
export const SWIFTSHADER_ARGS = [
  "--no-sandbox",
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
];

const HIDE_OVERLAYS = `
body *:not([data-bench-main]) { visibility: hidden !important; }
[data-bench-main] { visibility: visible !important; }
* { caret-color: transparent !important; }`;

const FLOOR_RATIO = 0.25;
const FLOOR_AREA = 6;

/** A flat, large AABB is a floor (excluded from framing and object masks). */
export function isFloorBox(min, max) {
  if (!min || !max) return false;
  const w = max[0] - min[0];
  const h = max[1] - min[1];
  const d = max[2] - min[2];
  return h < FLOOR_RATIO * Math.min(w, d) && w * d >= FLOOR_AREA;
}

const sub = (a, b) => a.map((v, i) => v - b[i]);
const len = (a) => Math.hypot(...a);

function framePose(center, radius, heading, elevationDeg, fovDeg, aspect, margin = 1) {
  const el = (elevationDeg * Math.PI) / 180;
  const vHalf = (fovDeg * Math.PI) / 360;
  const hHalf = Math.atan(Math.tan(vHalf) * aspect);
  const distance = Math.max(1.2, (radius * margin) / Math.sin(Math.min(vHalf, hHalf)));
  const offset = [Math.sin(heading) * Math.cos(el), Math.sin(el), Math.cos(heading) * Math.cos(el)];
  return {
    position: center.map((c, i) => +(c + offset[i] * distance).toFixed(4)),
    target: center.map((c) => +c.toFixed(4)),
    distance: +distance.toFixed(4),
  };
}

/** Bench camera poses from the scene's entity AABBs and the app's heading. */
export function computePoses(info) {
  const boxes = info.entities.filter((e) => e.min && e.max && e.visible);
  const objects = boxes.filter((e) => !isFloorBox(e.min, e.max));
  const use = objects.length ? objects : boxes;
  if (!use.length) return null;
  const min = [0, 1, 2].map((i) => Math.min(...use.map((e) => e.min[i])));
  const max = [0, 1, 2].map((i) => Math.max(...use.map((e) => e.max[i])));
  const center = min.map((v, i) => (v + max[i]) / 2);
  const radius = Math.max(1.5, len(sub(max, min)) / 2);
  const dir = info.camera.direction;
  const heading = Math.round((Math.atan2(-dir[0], -dir[2]) * 180) / Math.PI) * (Math.PI / 180);
  const { fov, aspect } = info.camera;
  const overview = framePose(center, radius, heading, 35, fov, aspect, 1.0);
  const zoom = {
    position: center.map((c, i) => +(c + (overview.position[i] - c) / 3).toFixed(4)),
    target: overview.target,
    distance: +(overview.distance / 3).toFixed(4),
  };
  const poses = { overview: { ...overview, fov }, zoom: { ...zoom, fov } };
  const largest = [...use]
    .map((e) => ({ e, volume: [0, 1, 2].reduce((v, i) => v * Math.max(0.05, e.max[i] - e.min[i]), 1) }))
    .sort((a, b) => b.volume - a.volume || a.e.id.localeCompare(b.e.id))
    .slice(0, 3);
  largest.forEach(({ e }, index) => {
    const c = e.min.map((v, i) => (v + e.max[i]) / 2);
    const r = Math.max(0.35, len(sub(e.max, e.min)) / 2);
    poses[`focus-${index + 1}`] = { ...framePose(c, r, heading, 30, fov, aspect, 1.15), fov, entity: e.id };
  });
  return poses;
}

async function tap(page, locator, touch) {
  if (touch) await locator.tap();
  else await locator.click();
}

async function seedDraft(page, world) {
  const models = [...world.glbs.values()].map(({ metadata, glb }) => ({
    metadata,
    b64: Buffer.from(glb).toString("base64"),
  }));
  await page.evaluate(
    async ({ models, project }) => {
      const open = indexedDB.open("keyval-store");
      const db = await new Promise((resolve, reject) => {
        open.onupgradeneeded = () => open.result.createObjectStore("keyval");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const put = (value, key) =>
        new Promise((resolve, reject) => {
          const request = db.transaction("keyval", "readwrite").objectStore("keyval").put(value, key);
          request.onsuccess = resolve;
          request.onerror = () => reject(request.error);
        });
      for (const m of models) {
        const bin = atob(m.b64);
        const glb = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) glb[i] = bin.charCodeAt(i);
        await put({ metadata: m.metadata, glb }, `orbsie-model:${m.metadata.sha256}`);
      }
      await put({ project, history: [], future: [], savedAt: Date.now() }, "orbsie-draft");
      db.close();
    },
    { models, project: world.project },
  );
  return models.length;
}

async function waitReady(page, timeoutMs) {
  const started = Date.now();
  let stableSince = 0;
  let last;
  while (Date.now() - started < timeoutMs) {
    last = await page.evaluate(() => window.__bench.readiness()).catch((error) => ({ error: String(error) }));
    const done = last && !last.error && last.notReady.length === 0 && last.settled !== "false";
    if (done) {
      stableSince ||= Date.now();
      if (Date.now() - stableSince >= 1500) return { ...last, ms: Date.now() - started, timedOut: false };
    } else stableSince = 0;
    await page.waitForTimeout(250);
  }
  return { ...last, ms: Date.now() - started, timedOut: true };
}

/**
 * Wait until no texture, program or geometry has been added for stableMs
 * (environment maps and surface textures finish loading after formations
 * are ready), drawing a frame per poll so uploads happen.
 */
async function waitResourcesStable(page, { stableMs = 1500, timeoutMs = 15000 } = {}) {
  const started = Date.now();
  let last = null;
  let since = Date.now();
  while (Date.now() - started < timeoutMs) {
    await page.evaluate(() => window.__bench.frames(1));
    const signature = await page.evaluate(() => window.__bench.resourceSignature());
    if (signature !== last) {
      last = signature;
      since = Date.now();
    } else if (Date.now() - since >= stableMs) return { signature, ms: Date.now() - started, timedOut: false };
    await page.waitForTimeout(150);
  }
  return { signature: last, ms: Date.now() - started, timedOut: true };
}

async function dismissNotices(page) {
  for (const name of ["Dismiss message", "Dismiss hint", "Close"]) {
    const button = page.getByRole("button", { name, exact: true });
    for (let i = 0; i < 3; i++)
      if (await button.first().isVisible().catch(() => false))
        await button.first().click({ timeout: 2000 }).catch(() => {});
  }
}

/** Open a fresh context with the guard and bench helpers. */
export async function openBenchPage(browser, { origin, viewportName, routeLog, threeSource, extraInit }) {
  const context = await browser.newContext({ serviceWorkers: "block", ...VIEWPORTS[viewportName] });
  await installGuard(context, routeLog);
  await context.addInitScript({ content: threeSource });
  await context.addInitScript(pageBootstrap);
  if (extraInit) await context.addInitScript(extraInit);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message.slice(0, 300)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text().slice(0, 300)}`);
  });
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.locator("main.app[data-renderer-availability=ready]").waitFor({ timeout: 120000 });
  return { context, page, errors };
}

/** Load a world into the editor and wait until it is fully formed. */
export async function loadWorld(page, world, { touch, readyTimeoutMs = 60000 }) {
  const seeded = await seedDraft(page, world);
  const t0 = Date.now();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("main.app[data-renderer-availability=ready]").waitFor({ timeout: 120000 });
  const resume = page.getByRole("button", { name: "Continue your saved world" });
  await resume.waitFor({ timeout: 30000 });
  await tap(page, resume, touch);
  await page.waitForFunction(() => window.__bench?.probeReady(), null, { timeout: 60000 });
  await page.evaluate(() => window.__bench.install());
  const readiness = await waitReady(page, readyTimeoutMs);
  await dismissNotices(page);
  return { seededModels: seeded, readiness, restoreToSettledMs: Date.now() - t0 };
}

async function captureFrame(page, dir, name, { flickerShift = true, touch } = {}) {
  await page.evaluate(() => window.__bench.markCanvas());
  await page.evaluate(() => window.__bench.frames(3));
  const style = await page.addStyleTag({ content: HIDE_OVERLAYS });
  const canvas = page.locator("[data-bench-main]");
  const box = await canvas.boundingBox();
  const clip = {
    x: Math.max(0, box.x),
    y: Math.max(0, box.y),
    width: Math.min(box.width, VIEWPORT_OF(page).width - Math.max(0, box.x)),
    height: Math.min(box.height, VIEWPORT_OF(page).height - Math.max(0, box.y)),
  };
  await page.screenshot({ path: join(dir, `${name}.png`), clip, animations: "disabled" });
  let shifted = false;
  if (flickerShift) {
    await page.evaluate(() => window.__bench.shiftProjection(0.25));
    await page.evaluate(() => window.__bench.frames(3));
    await page.screenshot({ path: join(dir, `${name}.shift.png`), clip, animations: "disabled" });
    await page.evaluate(() => window.__bench.shiftProjection(0));
    await page.evaluate(() => window.__bench.frames(2));
    shifted = true;
  }
  await style.evaluate((node) => node.remove());
  const ids = await page.evaluate(() => window.__bench.idPass());
  await writeFile(join(dir, `${name}.labels.bin`), Buffer.from(ids.data, "base64"));
  const matrices = await page.evaluate(() => window.__bench.cameraMatrices());
  const info = await page.evaluate(() => window.__bench.sceneInfo());
  return {
    name,
    clip,
    shifted,
    labels: { width: ids.width, height: ids.height, ids: ids.ids },
    matrices,
    entities: info.entities,
    proxies: info.proxies ?? null,
    css: info.css,
    buffer: info.buffer,
    pixelRatio: info.pixelRatio,
    renderer: info.info,
    camera: info.camera,
    shadowMapSize: info.shadowMapSize,
    lights: info.lights,
    touch: Boolean(touch),
  };
}

const viewportSizes = new WeakMap();
const VIEWPORT_OF = (page) => viewportSizes.get(page) ?? page.viewportSize();

async function holdForward(page, context, touch, start) {
  if (!touch) {
    if (start) await page.keyboard.down("w");
    else await page.keyboard.up("w");
    return true;
  }
  const button = page.locator('.touch-controls button[aria-label="Move w"]').first();
  const b = await button.boundingBox().catch(() => null);
  if (!b) return false;
  const cdp = (holdForward.cdp ??= new WeakMap()).get(page) ?? (await context.newCDPSession(page));
  holdForward.cdp.set(page, cdp);
  await cdp.send("Input.dispatchTouchEvent", {
    type: start ? "touchStart" : "touchEnd",
    touchPoints: start ? [{ x: b.x + b.width / 2, y: b.y + b.height / 2, id: 1 }] : [],
  });
  return true;
}

/**
 * Capture every camera of one world in one viewport. `poses` pins the editor
 * cameras (from a baseline); otherwise they are computed from this scene.
 */
export async function captureWorld(browser, { world, viewportName, origin, outDir, routeLog, threeSource, poses: pinned, cameras = CAMERAS }) {
  const touch = viewportName === "phone";
  const dir = join(outDir, world.name, viewportName);
  await mkdir(dir, { recursive: true });
  const report = { world: world.name, viewport: viewportName, captures: {}, notes: [] };
  const { context, page, errors } = await openBenchPage(browser, { origin, viewportName, routeLog, threeSource });
  try {
    report.renderer = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");
      return { renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null, dpr: devicePixelRatio };
    });
    const load = await loadWorld(page, world, { touch });
    Object.assign(report, load);
    if (load.readiness.timedOut) report.notes.push(`not ready after ${load.readiness.ms} ms: ${load.readiness.notReady?.join(", ")}`);
    await page.evaluate(() => window.__bench.markCanvas());
    const info = await page.evaluate(() => window.__bench.sceneInfo());
    report.scene = {
      css: info.css,
      buffer: info.buffer,
      pixelRatio: info.pixelRatio,
      shadowMapSize: info.shadowMapSize,
      appCamera: info.camera,
      entities: info.entities,
    };
    const poses = pinned ?? computePoses(info);
    report.poses = poses;
    // Freeze one second early, then step that second at a fixed rate, so
    // frame-rate-dependent easing (crystal bob, scale lerps) converges to the
    // same pose in every run.
    await page.evaluate(async () => {
      window.__bench.freeze(11);
      await window.__bench.step(60);
    });
    report.resources = await waitResourcesStable(page);
    if (report.resources.timedOut) report.notes.push(`resources still changing after ${report.resources.ms} ms`);
    if (poses)
      for (const name of EDITOR_CAMERAS) {
        if (!cameras.includes(name) || !poses[name]) continue;
        await page.evaluate((pose) => window.__bench.setPose(pose), poses[name]);
        report.captures[name] = await captureFrame(page, dir, name, { touch });
      }
    await page.evaluate(() => window.__bench.setPose(null));
    if (cameras.some((c) => PLAY_CAMERAS.includes(c))) {
      const play = page.locator(".play-toolbar button", { hasText: /^Play/ }).first();
      if (!(await play.isVisible().catch(() => false))) report.notes.push("Play is not available in this world.");
      else {
        await tap(page, play, touch);
        await page.waitForTimeout(1200);
        await page.evaluate(() => window.__bench.step(150));
        await dismissNotices(page);
        await page.evaluate(() => window.__bench.step(6));
        report.playResources = await waitResourcesStable(page, { stableMs: 1000 });
        const before = await page.evaluate(() => window.__bench.looseObjects());
        report.captures["play-start"] = await captureFrame(page, dir, "play-start", { touch });
        const pressed = await holdForward(page, context, touch, true);
        await page.evaluate(() => window.__bench.step(90));
        if (pressed) await holdForward(page, context, touch, false);
        await page.evaluate(() => window.__bench.step(30));
        const after = await page.evaluate(() => window.__bench.looseObjects());
        report.captures["play-walk"] = await captureFrame(page, dir, "play-walk", { touch });
        report.avatar = detectAvatar(before, after);
        if (!pressed) report.notes.push("Forward touch control not found.");
      }
    }
  } catch (error) {
    report.notes.push(`FAILED: ${String(error?.message ?? error).split("\n")[0].slice(0, 300)}`);
  } finally {
    report.errors = errors;
    await writeFile(join(dir, "capture.json"), JSON.stringify(report, null, 1));
    await context.close().catch(() => {});
  }
  return report;
}

/** The avatar is the top-most loose object that moved during the walk. */
export function detectAvatar(before, after) {
  let best;
  for (const [uuid, a] of Object.entries(before)) {
    const b = after[uuid];
    if (!b) continue;
    const moved = Math.hypot(b.position[0] - a.position[0], b.position[2] - a.position[2]);
    if (moved < 0.3) continue;
    if (!best || a.depth < best.depth || (a.depth === best.depth && moved > best.moved))
      best = { uuid, depth: a.depth, moved, start: a, end: b };
  }
  return best ?? null;
}
