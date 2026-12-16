import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import sharp from "sharp";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const appUrl = process.env.TEST_URL ?? "http://localhost:3031";
const appOrigin = new URL(appUrl).origin;
const appSourceCommit = process.env.ORBSIE_APP_SOURCE_COMMIT ?? null;
// The legacy garden toggles bloom flowers with no game program. The modern
// garden (ORBSIE_FIXTURE_VARIANT=modern) scores each flower click through a
// game program, and the flower must still open, in WebGL and in the Canvas2D
// renderer the app uses without a GPU.
const fixtureVariant = process.env.ORBSIE_FIXTURE_VARIANT ?? "legacy";
const modern = fixtureVariant === "modern";
const evidenceDirectory =
  process.env.ORBSIE_GARDEN_EVIDENCE ??
  (modern
    ? "docs/evidence/garden-interaction-modern"
    : "docs/evidence/garden-interaction");
/** A program bloom must grow the flower's screen box this much in 600 ms. */
const PROGRAM_BLOOM_MIN_GROWTH = 1.25;
const PROGRAM_BLOOM_WINDOW_MS = 600;

const report = {
  passed: false,
  scope:
    "One deterministic local garden generation, reload persistence, export, and standalone flower interaction run",
  fixtureVariant,
  webglRenderer: process.env.ORBSIE_GARDEN_RENDERER ?? "swiftshader",
  appUrl,
  appSourceCommit,
  sourceCommitSupplied: Boolean(appSourceCommit),
  fixtureGeneration: true,
  liveProviderCalls: 0,
  generationRequests: 0,
  externalRequests: [],
  standaloneExternalRequests: [],
  pageErrors: [],
  checks: {},
};

/** 2 for a pink petal pixel, 1 for lavender, 0 for anything else. */
function flowerPixel(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 28 || max < 90) return 0;
  // Petal colors only: the garden's yellow flowers match the sandstone arch
  // and sunlit grass too closely to tell apart by color.
  if (r > 115 && b > 95 && r > g * 1.12 && b > g * 1.04) return 2;
  return b > 125 && b > r * 1.04 && r > g * 0.92 ? 1 : 0;
}

const cdpSessions = new WeakMap();
/**
 * A PNG of the page straight from the compositor: no font or caret waits,
 * so frames can be sampled quickly after a click.
 */
async function capture(page) {
  let session = cdpSessions.get(page);
  if (!session) {
    session = await page.context().newCDPSession(page);
    cdpSessions.set(page, session);
  }
  const { data } = await session.send("Page.captureScreenshot", {
    format: "png",
  });
  return Buffer.from(data, "base64");
}

async function coloredComponents(page) {
  return componentsInImage(await capture(page));
}

/** Rendered flowers, waiting up to 10 s for the first ones to appear. */
async function renderedFlowers(page) {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const components = await coloredComponents(page);
    if (components.length || Date.now() > deadline) return components;
    await page.waitForTimeout(250);
  }
}

async function componentsInImage(screenshot) {
  const { data, info } = await sharp(screenshot)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const mask = new Uint8Array(width * height);
  for (let y = 130; y < height - 90; y++) {
    for (let x = 80; x < width - 40; x++) {
      const offset = (y * width + x) * 4;
      mask[y * width + x] = flowerPixel(
        data[offset],
        data[offset + 1],
        data[offset + 2],
      );
    }
  }
  const components = [];
  const stack = [];
  for (let y = 130; y < height - 90; y++) {
    for (let x = 80; x < width - 40; x++) {
      const start = y * width + x;
      if (!mask[start]) continue;
      let pink = mask[start] === 2 ? 1 : 0;
      mask[start] = 0;
      stack.push(start);
      let area = 0;
      let xsum = 0;
      let ysum = 0;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      while (stack.length) {
        const index = stack.pop();
        const cx = index % width;
        const cy = Math.floor(index / width);
        area += 1;
        xsum += cx;
        ysum += cy;
        minX = Math.min(minX, cx);
        maxX = Math.max(maxX, cx);
        minY = Math.min(minY, cy);
        maxY = Math.max(maxY, cy);
        for (const [nx, ny] of [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ]) {
          if (nx < 80 || nx >= width - 40 || ny < 130 || ny >= height - 90)
            continue;
          const next = ny * width + nx;
          if (mask[next]) {
            if (mask[next] === 2) pink += 1;
            mask[next] = 0;
            stack.push(next);
          }
        }
      }
      if (area >= 20)
        components.push({
          area,
          pink,
          x: xsum / area,
          y: ysum / area,
          minX,
          maxX,
          minY,
          maxY,
        });
    }
  }
  return components.sort((a, b) => b.area - a.area);
}

function nearestComponent(components, point) {
  return components
    .map((component) => ({
      component,
      distance: Math.hypot(component.x - point.x, component.y - point.y),
    }))
    .sort((a, b) => a.distance - b.distance)[0]?.component;
}

async function bloomFromRenderedFlower(page, beforePath, afterPath, target) {
  const before = await renderedFlowers(page);
  assert.ok(before.length, "No rendered flower color was found before click.");
  const candidate = target
    ? nearestComponent(
        before.filter(({ area }) => area >= 60),
        target,
      )
    : (before.find(
        (component) =>
          component.maxX - component.minX <= 70 &&
          component.maxY - component.minY <= 70,
      ) ?? before[0]);
  assert.ok(
    candidate &&
      (!target ||
        Math.hypot(candidate.x - target.x, candidate.y - target.y) < 60),
    `No rendered flower near ${target?.id ?? "the target"}.`,
  );
  await page.waitForTimeout(350);
  const baseline = nearestComponent(await coloredComponents(page), candidate);
  assert.ok(
    baseline &&
      Math.hypot(baseline.x - candidate.x, baseline.y - candidate.y) < 3,
    "Flower moved before click.",
  );
  assert.ok(
    Math.abs(baseline.area / candidate.area - 1) < 0.05,
    "Flower area was not stable before click.",
  );
  await page.screenshot({ path: beforePath });
  await page.mouse.click(candidate.x, candidate.y);
  await page.waitForTimeout(350);
  const after = await coloredComponents(page);
  await page.screenshot({ path: afterPath });
  const nearby = (component) =>
    component &&
    Math.hypot(component.x - candidate.x, component.y - candidate.y) < 80;
  const afterCandidate = nearestComponent(after, candidate);
  assert.ok(
    nearby(afterCandidate),
    "The clicked flower was not rendered after click.",
  );
  assert.ok(
    afterCandidate.area > candidate.area * 1.12,
    `Flower pixels did not expand after click (${candidate.area} -> ${afterCandidate.area}).`,
  );
  await page.mouse.click(afterCandidate.x, afterCandidate.y);
  await page.waitForTimeout(350);
  const restored = nearestComponent(await coloredComponents(page), candidate);
  assert.ok(
    restored &&
      Math.hypot(restored.x - candidate.x, restored.y - candidate.y) < 3,
    "Flower did not return to its original position.",
  );
  assert.ok(
    Math.abs(restored.area / candidate.area - 1) < 0.05,
    "Second click did not restore the original flower size.",
  );
  await page.screenshot({
    path: afterPath.replace("-after.png", "-restored.png"),
  });
  return {
    baseline,
    restored,
    before: candidate,
    after: afterCandidate,
    componentCountBefore: before.length,
    componentCountAfter: after.length,
  };
}

const boxArea = ({ minX, maxX, minY, maxY }) =>
  (maxX - minX + 1) * (maxY - minY + 1);

/** The first number in the play HUD (editor `.game-hud`, player `.player-hud`). */
async function hudScore(page) {
  const text = await page
    .locator(".game-hud, .player-hud")
    .first()
    .innerText()
    .catch(() => "");
  const match = /-?\d+/.exec(text);
  return match ? Number(match[0]) : null;
}

/**
 * Pause the page's fake clock, which follows real time until now. A busy
 * page (Canvas2D on a loaded machine) can pass a near target before the
 * pause lands, so retry further ahead.
 */
async function pauseSoon(page) {
  for (let margin = 500; ; margin *= 4) {
    const now = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(now + margin);
      return;
    } catch (error) {
      if (margin > 30_000 || !/the past/.test(String(error))) throw error;
    }
  }
}

/** Records the WebGL contexts a page creates, so their work can be drained. */
function recordWebglContexts() {
  const contexts = (window.__gardenWebglContexts = []);
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    const context = getContext.call(this, kind, ...args);
    if (
      context &&
      String(kind).includes("webgl") &&
      !contexts.some((recorded) => recorded.deref() === context)
    )
      contexts.push(new WeakRef(context));
    return context;
  };
}

/**
 * Pause the page's fake clock and wait for the WebGL work already queued.
 *
 * The fake clock fires requestAnimationFrame from timers, not from the
 * compositor, so on SwiftShader the page queues frames faster than the GPU
 * process runs them. A navigation, or any other page in this browser, then
 * waits behind that queue: after a garden build a reload took 17-37 s on the
 * fake clock (wave 6 and wave 7 alike) but 1.3-1.8 s on real frames, where
 * the compositor holds frames back. A canvas readback returns only once its
 * context has run everything queued before it (Chromium's WebGL finish() is
 * just a flush). Returns the drain time; the caller resumes the clock when
 * it needs time again.
 */
async function pauseAndDrainFrames(page) {
  await pauseSoon(page);
  const started = Date.now();
  let timer;
  try {
    await Promise.race([
      page.evaluate(() => {
        for (const recorded of window.__gardenWebglContexts ?? []) {
          const context = recorded.deref();
          if (context && !context.isContextLost()) context.canvas.toDataURL();
        }
      }),
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(new Error("Queued WebGL frames did not drain in 120 s.")),
          120_000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  return Date.now() - started;
}

/**
 * A flower click in a world with a game program: the program scores it and
 * the flower opens. The page runs on Playwright's fake clock, paused here,
 * so frames are captured at fixed 50 ms steps of game time after the click
 * however slow the renderer is.
 */
async function programBloomFromRenderedFlower(page, prefix, target) {
  const before = await renderedFlowers(page);
  assert.ok(before.length, "No rendered flower color was found before click.");
  // One flower head, not touching heads merged into one piece. The closer
  // play camera shows a head up to about 110 px wide (Canvas2D, 1440 px).
  const oneHead = (component) =>
    component.maxX - component.minX <= 120 &&
    component.maxY - component.minY <= 70;
  // Pink heads are found whole. A lavender head's pale lit facets fail the
  // petal test under the authored key light, so its shaded facets can show
  // as separate pieces, and the growth samples would follow the wrong piece.
  const candidate = target
    ? nearestComponent(
        before.filter(({ area }) => area >= 60),
        target,
      )
    : (before.find(
        (component) =>
          oneHead(component) && component.pink * 2 >= component.area,
      ) ??
      before.find(oneHead) ??
      before[0]);
  assert.ok(
    candidate &&
      (!target ||
        Math.hypot(candidate.x - target.x, candidate.y - target.y) < 60),
    `No rendered flower near ${target?.id ?? "the target"}.`,
  );
  const scoreBefore = await hudScore(page);
  await pauseSoon(page);
  await page.clock.runFor(100);
  const baselineImage = await capture(page);
  const baseline = nearestComponent(
    await componentsInImage(baselineImage),
    candidate,
  );
  assert.ok(
    baseline &&
      Math.hypot(baseline.x - candidate.x, baseline.y - candidate.y) < 3,
    "Flower moved before click.",
  );
  await writeFile(`${prefix}-before.png`, baselineImage);
  await page.mouse.click(candidate.x, candidate.y);
  const samples = [];
  for (let ms = 50; ms <= PROGRAM_BLOOM_WINDOW_MS; ms += 50) {
    await page.clock.runFor(50);
    const image = await capture(page);
    const component = nearestComponent(
      await componentsInImage(image),
      baseline,
    );
    const near =
      component &&
      Math.hypot(component.x - baseline.x, component.y - baseline.y) < 80;
    samples.push({
      ms,
      area: near ? boxArea(component) : 0,
      growth: near
        ? Number((boxArea(component) / boxArea(baseline)).toFixed(3))
        : 0,
    });
    if (ms === 200 || ms === PROGRAM_BLOOM_WINDOW_MS)
      await writeFile(`${prefix}-after-${ms}ms.png`, image);
  }
  const scoreAfter = await hudScore(page);
  await page.clock.resume();
  const growth = Math.max(0, ...samples.map((sample) => sample.growth));
  assert.equal(
    scoreAfter,
    (scoreBefore ?? 0) + 1,
    `The flower click did not score (${scoreBefore} -> ${scoreAfter}).`,
  );
  assert.ok(
    growth >= PROGRAM_BLOOM_MIN_GROWTH,
    `The flower did not open within ${PROGRAM_BLOOM_WINDOW_MS} ms (box area x${growth.toFixed(2)}).`,
  );
  return {
    ...(target ? { entityId: target.id } : {}),
    clicked: { x: Math.round(candidate.x), y: Math.round(candidate.y) },
    baselineBoxArea: boxArea(baseline),
    samples,
    maxGrowth: growth,
    scoreBefore,
    scoreAfter,
  };
}

/**
 * Screen point of an entity's flower head in the editor's WebGL scene, from
 * the opt-in look probe. Entities share the frame of the gameplay cue root.
 */
async function flowerHeadOnScreen(page, id) {
  const point = await page.evaluate((id) => {
    const probe = window.__orbsieLookProbe?.webgl;
    if (!probe) return null;
    const { scene, camera, size } = probe.three();
    const frame = scene.getObjectByName("gameplay-cues")?.parent;
    const entity = probe.project().entities.find((item) => item.id === id);
    if (!frame || !entity) return null;
    frame.updateWorldMatrix(true, false);
    const head = camera.position.clone();
    head.set(
      entity.position[0],
      entity.position[1] + 0.8 * (entity.scale?.[1] ?? 1),
      entity.position[2],
    );
    frame.localToWorld(head).project(camera);
    const canvas = document.querySelector(".gameplay-region canvas");
    const rect = canvas?.getBoundingClientRect() ?? { left: 0, top: 0 };
    return {
      x: rect.left + ((head.x + 1) / 2) * size.width,
      y: rect.top + ((1 - head.y) / 2) * size.height,
    };
  }, id);
  assert.ok(point, `Could not locate ${id} on screen.`);
  return { id, ...point };
}

/** Generate the modern garden and click a flower in Play, without a GPU. */
async function canvas2dProgramBloom() {
  const softwareBrowser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });
  try {
    const softwareContext = await softwareBrowser.newContext({
      viewport: { width: 1440, height: 1000 },
    });
    await installFixtureGeneration(softwareContext);
    await softwareContext.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === appOrigin || url.protocol === "data:")
        return route.fallback();
      report.externalRequests.push(url.href);
      return route.abort();
    });
    await softwareContext.addInitScript(() => {
      window.__ORBSIE_SOFTWARE_WORLD_DIAGNOSTICS_REQUESTED__ = true;
      // Headless Chromium can still fall back to software WebGL without a
      // GPU; refuse WebGL so the app takes its Canvas2D renderer, as on a
      // machine with no WebGL at all (as in verify-oneshot-games.mjs).
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        if (["webgl", "webgl2", "experimental-webgl"].includes(kind))
          return null;
        return getContext.call(this, kind, ...args);
      };
    });
    const softwarePage = await softwareContext.newPage();
    softwarePage.on("pageerror", (error) => {
      // The refused context is the point of this pass.
      if (
        error.message !== "THREE.WebGLRenderer: Error creating WebGL context."
      )
        report.pageErrors.push(`canvas2d: ${error.message}`);
    });
    await softwarePage.clock.install();
    await softwarePage.goto(appUrl);
    await softwarePage.waitForSelector("canvas");
    await softwarePage
      .getByPlaceholder("What experience to build?")
      .fill("A garden whose flowers open when clicked");
    await softwarePage
      .getByRole("button", { name: "Create", exact: true })
      .click();
    await expect(
      softwarePage.getByText("Your little garden is ready.", { exact: false }),
    ).toBeVisible({ timeout: 30000 });
    await softwarePage
      .getByRole("button", { name: "Play", exact: true })
      .click();
    await expect(
      softwarePage.getByRole("button", { name: "Restart game" }),
    ).toBeVisible();
    await softwarePage.waitForTimeout(1200);
    const renderer = await softwarePage.evaluate(
      () => window.__ORBSIE_SOFTWARE_WORLD_DIAGNOSTICS_READ__?.().renderer,
    );
    assert.equal(renderer, "software", "The Canvas2D renderer did not run.");
    const bloom = await programBloomFromRenderedFlower(
      softwarePage,
      `${evidenceDirectory}/canvas2d-flower`,
    );
    await softwareContext.close();
    return { renderer, ...bloom };
  } finally {
    await softwareBrowser.close();
  }
}

function contentType(path) {
  return (
    {
      html: "text/html",
      js: "text/javascript",
      css: "text/css",
      json: "application/json",
    }[path.split(".").pop()] ?? "application/octet-stream"
  );
}

let browser;
let context;
let page;
let standalonePage;
let standaloneServer;
try {
  await mkdir(evidenceDirectory, { recursive: true });
  browser = await chromium.launch({
    headless: true,
    // ORBSIE_GARDEN_RENDERER=gpu uses the machine's GPU for WebGL.
    args:
      process.env.ORBSIE_GARDEN_RENDERER === "gpu"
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
  context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  await installFixtureGeneration(context);
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === appOrigin) return route.fallback();
    if (url.origin === "https://fonts.googleapis.com")
      return route.fulfill({
        status: 200,
        contentType: "text/css",
        body: "/* deterministic local font stub */",
      });
    if (url.origin === "https://fonts.gstatic.com")
      return route.fulfill({ status: 200, body: "" });
    report.externalRequests.push(url.href);
    return route.abort();
  });
  page = await context.newPage();
  page.on("pageerror", (error) => report.pageErrors.push(error.message));
  // Opt-in editor look probe, used to find flower-0 on screen.
  await page.addInitScript(() => {
    window.__orbsieLookProbe = {};
  });
  await page.addInitScript(recordWebglContexts);
  // Modern bloom timing is stepped on a fake clock, installed before load.
  if (modern) await page.clock.install();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.origin === appOrigin &&
      url.pathname === "/api/generate" &&
      request.method() === "POST"
    )
      report.generationRequests += 1;
  });

  await page.goto(appUrl);
  await page.waitForSelector("canvas");
  await page
    .getByPlaceholder("What experience to build?")
    .fill("A garden whose flowers open when clicked");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(
    page
      .getByRole("log", { name: "Conversation" })
      .getByText("Your little garden is ready.", { exact: false }),
  ).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".scene-caption")).toContainText(
    "Click an object to make it your own.",
  );
  report.checks.generation = true;
  await page.screenshot({ path: `${evidenceDirectory}/generated.png` });

  // The reload keeps Playwright's 30 s budget once the fake clock's queued
  // frames have run (see pauseAndDrainFrames). The reloaded page replays the
  // pause, so time resumes once it has loaded.
  const reloadDrainMs = modern ? await pauseAndDrainFrames(page) : 0;
  const reloadStarted = Date.now();
  await page.reload();
  report.checks.reload = {
    queuedFrameDrainMs: reloadDrainMs,
    reloadMs: Date.now() - reloadStarted,
  };
  if (modern) await page.clock.resume();
  // A reload either offers the saved world or reopens it directly.
  const resume = page.getByRole("button", {
    name: "Continue your saved world",
  });
  const restoredMessage = page.getByText("Your little garden is ready.", {
    exact: false,
  });
  await expect(resume.or(restoredMessage).first()).toBeVisible({
    timeout: 15000,
  });
  if (await resume.isVisible()) {
    report.checks.reloadRecoveryPrompt = true;
    await resume.click();
  } else report.checks.reloadReopenedSavedWorld = true;
  await expect(
    page
      .getByRole("log", { name: "Conversation" })
      .getByText("Your little garden is ready.", { exact: false }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.locator(".scene-caption")).toContainText(
    "Click an object to make it your own.",
  );
  report.checks.authoredGardenRestored = true;
  await page.screenshot({ path: `${evidenceDirectory}/reloaded.png` });

  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Restart game" }),
  ).toBeVisible();
  await page.waitForTimeout(1200);
  report.checks.playReady = true;
  report.checks.editorBloom = modern
    ? await programBloomFromRenderedFlower(
        page,
        `${evidenceDirectory}/editor-flower`,
        await flowerHeadOnScreen(page, "flower-0"),
      )
    : await bloomFromRenderedFlower(
        page,
        `${evidenceDirectory}/editor-flower-before.png`,
        `${evidenceDirectory}/editor-flower-after.png`,
        await flowerHeadOnScreen(page, "flower-0"),
      );

  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Download your world/ }).click();
  const download = await downloadPromise;
  const archivePath = `${evidenceDirectory}/garden.zip`;
  await download.saveAs(archivePath);
  report.checks.exported = true;
  const files = unzipSync(await readFile(archivePath));
  const exportedProject = JSON.parse(strFromU8(files["project.json"]));
  // Fixture worlds are titled after the prompt; older builds used a name.
  assert.ok(
    [
      "The daydream garden",
      "A garden whose flowers open when clicked",
    ].includes(exportedProject.title),
    `Unexpected exported title ${JSON.stringify(exportedProject.title)}.`,
  );
  assert.equal(
    exportedProject.entities.filter(
      (entity) => entity.behavior?.type === "bloom",
    ).length,
    12,
  );
  assert.ok(files["index.html"]);
  assert.ok(files["runtime.js"]);
  report.checks.exportedProject = {
    title: exportedProject.title,
    entities: exportedProject.entities.length,
    bloomingFlowers: exportedProject.entities.filter(
      (entity) => entity.behavior?.type === "bloom",
    ).length,
  };

  standaloneServer = createServer((request, response) => {
    const path =
      new URL(request.url ?? "/", "http://standalone.local").pathname.slice(
        1,
      ) || "index.html";
    const bytes = files[path];
    if (!bytes) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": contentType(path),
      "Cache-Control": "no-store",
    });
    response.end(bytes);
  });
  await new Promise((resolve) =>
    standaloneServer.listen(0, "127.0.0.1", resolve),
  );
  const standaloneOrigin = `http://127.0.0.1:${standaloneServer.address().port}`;
  // The editor is done: leave its fake clock paused and its frames drained,
  // so it does not hold the GPU process the standalone player shares.
  if (modern)
    report.checks.editorQueuedFrameDrainMs = await pauseAndDrainFrames(page);
  const standaloneContext = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  await standaloneContext.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === standaloneOrigin || url.protocol === "data:")
      return route.continue();
    report.standaloneExternalRequests.push(url.href);
    return route.abort();
  });
  standalonePage = await standaloneContext.newPage();
  standalonePage.on("pageerror", (error) =>
    report.pageErrors.push(`standalone: ${error.message}`),
  );
  if (modern) await standalonePage.clock.install();
  await standalonePage.goto(standaloneOrigin);
  await expect(standalonePage.locator("main[data-ready=true]")).toBeVisible({
    timeout: 20000,
  });
  report.checks.standaloneReady = true;
  // A shared game opens on its title card; a visitor presses Play.
  const startCard = standalonePage.locator("[data-play-card=start]");
  await expect(startCard).toBeVisible();
  await startCard.getByRole("button", { name: "Play", exact: true }).click();
  await expect(standalonePage.locator("[data-play-card]")).toHaveCount(0);
  report.checks.standaloneStartCardPlayed = true;
  report.checks.standaloneBloom = modern
    ? await programBloomFromRenderedFlower(
        standalonePage,
        `${evidenceDirectory}/standalone-flower`,
      )
    : await bloomFromRenderedFlower(
        standalonePage,
        `${evidenceDirectory}/standalone-flower-before.png`,
        `${evidenceDirectory}/standalone-flower-after.png`,
      );
  await standalonePage.screenshot({
    path: `${evidenceDirectory}/standalone-settled.png`,
  });
  await standaloneContext.close();
  standalonePage = undefined;
  if (modern) report.checks.canvas2dBloom = await canvas2dProgramBloom();

  // The Canvas2D pass generates in its own browser, which is not counted.
  assert.equal(report.generationRequests, 1);
  assert.deepEqual(report.externalRequests, []);
  assert.deepEqual(report.standaloneExternalRequests, []);
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
  await page
    ?.screenshot({ path: `${evidenceDirectory}/failure.png` })
    .catch(() => undefined);
  await standalonePage
    ?.screenshot({
      path: `${evidenceDirectory}/standalone-failure.png`,
    })
    .catch(() => undefined);
} finally {
  await standalonePage
    ?.context()
    .close()
    .catch(() => undefined);
  if (standaloneServer) {
    standaloneServer.closeAllConnections();
    await new Promise((resolve) => standaloneServer.close(resolve));
  }
  await context?.close().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  await writeFile(
    `${evidenceDirectory}/report.json`,
    JSON.stringify(report, null, 2) + "\n",
  );
  await writeFile(
    "/tmp/orbsie-garden-report.md",
    `# Garden interaction evidence\n\n` +
      `- App URL: ${appUrl}\n` +
      `- App source commit: ${appSourceCommit ?? "unverified (ORBSIE_APP_SOURCE_COMMIT not set)"}\n` +
      `- Result: ${report.passed ? "passed" : "failed"}\n` +
      `- Fixture generation requests: ${report.generationRequests}; live provider calls: 0; fixture generation: ${report.fixtureGeneration}\n` +
      `- Evidence directory: ${evidenceDirectory}\n` +
      `- Checks: ${Object.keys(report.checks).join(", ") || "none"}\n` +
      (report.error ? `- Error: ${report.error}\n` : "") +
      `\nScope is one deterministic garden generation, reload recovery, ZIP export, and standalone rendered flower interaction. Bloom evidence is based on a real pointer click at a rendered flower pixel and increased nearby flower-color pixels after the click. It does not certify arbitrary generated worlds, mobile/touch behavior, physical performance, or provider/model integration.\n`,
  );
  console.log(JSON.stringify(report));
}
