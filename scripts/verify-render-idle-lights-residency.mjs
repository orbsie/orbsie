/**
 * Browser acceptance for WebGL frame cadence, the entity light pool and
 * catalog residency, at desktop and 390x844 touch sizes.
 *
 * Fixture worlds are streamed from this script (no provider calls) and the
 * WebGL2 context is instrumented: default-framebuffer clears count rendered
 * frames, offscreen clears count shadow-map passes, linkProgram counts shader
 * programs (with the point-light count parsed from their source), and
 * 36-index draws count FormationProxy boxes.
 *
 * - idle: 40 static objects. Once the editor settles (the shadow map stops
 *   updating), 10 s with no input: shadow passes stay at about zero and,
 *   where the display rate is measurable, rendered frames are at most half
 *   the display frames. A wheel zoom renders every frame again. The light
 *   scenario also records the longest frame gap around the pool's mount.
 * - platform: a rotated tree (a hierarchical scene, whose formations move
 *   through group.matrix) and a moving platform. With no input the editor
 *   keeps rendering every frame and keeps updating the platform's shadow.
 * - lights: three light-bearing collectibles. Panning a lamp off screen and
 *   back, and collecting a lamp in play, link no shader program; every lit
 *   program uses the pool's fixed point-light count.
 * - trees: 60 catalog trees at overview zoom draw no proxy box.
 *
 * TEST_URL defaults to http://127.0.0.1:3035; with next dev, set
 * BETTER_AUTH_URL to the same origin so catalog playback accepts the page.
 * Evidence goes to
 * ORBSIE_RENDER_EVIDENCE_DIR. ORBSIE_RENDER_GPU=1 uses the host GPU (ANGLE
 * Vulkan) rather than SwiftShader; ORBSIE_RENDER_ONLY limits scenarios
 * (comma-separated) and ORBSIE_RENDER_VIEWS limits sizes (desktop,mobile).
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const TEST_URL = process.env.TEST_URL ?? "http://127.0.0.1:3035";
const origin = new URL(TEST_URL).origin;
const EVIDENCE_DIR =
  process.env.ORBSIE_RENDER_EVIDENCE_DIR ??
  `docs/evidence/render-idle-lights-residency-${Date.now()}`;
const GPU = process.env.ORBSIE_RENDER_GPU === "1";
const ONLY = (
  process.env.ORBSIE_RENDER_ONLY ?? "idle,platform,lights,trees"
).split(",");
const VIEWS = (process.env.ORBSIE_RENDER_VIEWS ?? "desktop,mobile").split(",");
const DONE = "Fixture world ready.";
const BLOCKED = [
  /^\/api\/generate\/review/,
  /^\/api\/generate\/campaign/,
  /^\/api\/chatgpt\//,
  /^\/api\/publish/,
  /^\/api\/provider-session/,
  /^\/api\/models/,
  /^\/api\/generation-diagnostics/,
  /^\/api\/auth\/sign-/,
];
const BLOCKED_WRITES = [
  /^\/api\/projects/,
  /^\/api\/generation-runs/,
  /^\/api\/generated-models/,
  /^\/api\/orb-session/,
];
const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  mobile: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
};
/** Vertices of the procedural tree, drawn once per resident tree. */
const CATALOG_TREE_VERTICES = 342;

const report = {
  passed: false,
  url: TEST_URL,
  renderer: GPU ? "gpu (ANGLE Vulkan)" : "swiftshader",
  scope:
    "Fixture NDJSON streamed by this script; zero provider calls. Counts come from WebGL2 call instrumentation in the page.",
  externalRequests: [],
  blockedRequests: [],
  pageErrors: [],
  runs: {},
};
await mkdir(EVIDENCE_DIR, { recursive: true });

const browser = await chromium.launch({
  args: GPU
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

function entity(id, kind, position, extra = {}) {
  return {
    id,
    label: extra.label ?? id,
    position,
    color: extra.color ?? "#7fae6a",
    scale: extra.scale ?? [1, 1, 1],
    behavior: extra.behavior ?? { type: "static" },
    ...(extra.rotation ? { rotation: extra.rotation } : {}),
    ...(extra.light ? { light: extra.light } : {}),
    geometry:
      kind === "asset"
        ? { kind: "asset", assetId: extra.assetId }
        : { kind, detail: "refined" },
    stage: "ready",
  };
}

function commands(entities) {
  const out = [];
  for (const item of entities) {
    out.push({
      type: "reserve_entity",
      entity: { ...item, geometry: undefined, stage: "seed" },
    });
    if (item.geometry.kind !== "asset")
      out.push({
        type: "set_geometry",
        id: item.id,
        geometry: { ...item.geometry, detail: "coarse" },
      });
    out.push({ type: "set_geometry", id: item.id, geometry: item.geometry });
  }
  out.push({ type: "commit_revision", message: DONE });
  return out;
}

const STATIC_KINDS = ["tree", "rock", "mushroom", "pond", "arch"];
const STATIC_COLORS = ["#6d9d58", "#bed0bc", "#e9a0a0", "#7bced0", "#eddbb7"];
const WORLDS = {
  idle: () =>
    Array.from({ length: 40 }, (_, index) =>
      entity(
        `static-${index}`,
        STATIC_KINDS[index % STATIC_KINDS.length],
        [((index % 8) - 3.5) * 2.4, 0, (Math.floor(index / 8) - 2) * 2.4],
        { color: STATIC_COLORS[index % STATIC_COLORS.length] },
      ),
    ),
  platform: () => [
    // Any rotation makes the scene hierarchical: formations then move only
    // through group.matrix, which the idle fingerprint must still see.
    entity("rotated-tree", "tree", [-3, 0, -2], { rotation: [0, 0.6, 0] }),
    entity("moving-platform", "platform", [2, 0.6, 0], {
      color: "#eddbb7",
      scale: [2, 0.4, 2],
      behavior: { type: "move", axis: "y", speed: 1.2, amplitude: 1 },
    }),
    ...Array.from({ length: 8 }, (_, index) =>
      entity(`rock-${index}`, "rock", [-6 + index * 1.7, 0, 4], {
        color: "#bed0bc",
      }),
    ),
  ],
  lights: () => [
    ...[0, 1, 2].map((index) =>
      entity(
        `lamp-${index}`,
        "crystal",
        [[-2, 2, 0][index], 0.8, [3, 2, -3][index]],
        {
          color: "#a1f0d7",
          scale: [0.6, 0.6, 0.6],
          behavior: { type: "collect" },
          light: {
            color: ["#ffd27a", "#9fe8ff", "#ffa0e0"][index],
            intensity: 4,
            distance: 6,
          },
        },
      ),
    ),
    ...Array.from({ length: 8 }, (_, index) =>
      entity(`tree-${index}`, "tree", [-6 + index * 1.7, 0, -6]),
    ),
    entity("rock", "rock", [-5, 0, 4], { color: "#bed0bc" }),
  ],
  trees: () =>
    Array.from({ length: 60 }, (_, index) =>
      entity(
        `tree-${String(index).padStart(2, "0")}`,
        "asset",
        [
          ((index % 10) - 4.5) * 1.6,
          0.05,
          (Math.floor(index / 10) - 2.5) * 1.6,
        ],
        { assetId: "kenney.nature.tree-default", color: "#ffffff" },
      ),
    ),
};

/** Installed before the app: counts what the WebGL2 renderer does. */
function instrumentWebGL(treeVertices) {
  window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
  const counters = (window.__renderVerifier = {
    raf: 0,
    frames: 0,
    offscreenClears: 0,
    links: [],
    proxyBoxes: 0,
    frameLog: [],
    current: { trees: 0, boxes: 0 },
  });
  const tick = () => {
    counters.raf += 1;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const proto = WebGL2RenderingContext.prototype;
  const bound = new WeakMap();
  const sources = new WeakMap();
  const attached = new WeakMap();
  const isApp = (gl) =>
    gl.canvas instanceof HTMLCanvasElement &&
    Boolean(gl.canvas.closest?.(".gameplay-region"));
  const bindFramebuffer = proto.bindFramebuffer;
  proto.bindFramebuffer = function (target, framebuffer) {
    if (target === this.FRAMEBUFFER || target === this.DRAW_FRAMEBUFFER)
      bound.set(this, framebuffer);
    return bindFramebuffer.call(this, target, framebuffer);
  };
  const clear = proto.clear;
  proto.clear = function (mask) {
    if (isApp(this)) {
      if (bound.get(this)) counters.offscreenClears += 1;
      else if (mask & this.COLOR_BUFFER_BIT) {
        counters.frames += 1;
        counters.frameLog.push({ at: performance.now(), ...counters.current });
        if (counters.frameLog.length > 4000) counters.frameLog.shift();
        counters.current = { trees: 0, boxes: 0 };
      }
    }
    return clear.call(this, mask);
  };
  const shaderSource = proto.shaderSource;
  proto.shaderSource = function (shader, source) {
    sources.set(shader, source);
    return shaderSource.call(this, shader, source);
  };
  const attachShader = proto.attachShader;
  proto.attachShader = function (program, shader) {
    const list = attached.get(program) ?? [];
    list.push(shader);
    attached.set(program, list);
    return attachShader.call(this, program, shader);
  };
  const linkProgram = proto.linkProgram;
  proto.linkProgram = function (program) {
    if (isApp(this)) {
      let pointLights = null;
      for (const shader of attached.get(program) ?? []) {
        const match = /pointLights\[ (\d+) \]/.exec(sources.get(shader) ?? "");
        if (match) pointLights = Number(match[1]);
      }
      counters.links.push({ at: performance.now(), pointLights });
    }
    return linkProgram.call(this, program);
  };
  const drawElements = proto.drawElements;
  proto.drawElements = function (mode, count, type, offset) {
    if (isApp(this) && !bound.get(this) && count === 36) {
      counters.proxyBoxes += 1;
      counters.current.boxes += 1;
    }
    return drawElements.call(this, mode, count, type, offset);
  };
  const drawArrays = proto.drawArrays;
  proto.drawArrays = function (mode, first, count) {
    if (isApp(this) && !bound.get(this) && count === treeVertices)
      counters.current.trees += 1;
    return drawArrays.call(this, mode, first, count);
  };
  const drawArraysInstanced = proto.drawArraysInstanced;
  proto.drawArraysInstanced = function (mode, first, count, instances) {
    if (isApp(this) && !bound.get(this) && count === treeVertices)
      counters.current.trees += instances;
    return drawArraysInstanced.call(this, mode, first, count, instances);
  };
}

async function openWorld(label, world, view) {
  const run = { label, view };
  report.runs[label] = run;
  const context = await browser.newContext({
    serviceWorkers: "block",
    ...VIEWPORTS[view],
  });
  const body =
    commands(WORLDS[world]())
      .map((command) => JSON.stringify(command))
      .join("\n") + "\n";
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      if (url.protocol === "http:" || url.protocol === "https:") {
        report.externalRequests.push(url.href);
        return route.abort();
      }
      return route.fallback();
    }
    if (
      BLOCKED.some((pattern) => pattern.test(url.pathname)) ||
      (!["GET", "HEAD"].includes(request.method()) &&
        BLOCKED_WRITES.some((pattern) => pattern.test(url.pathname)))
    ) {
      report.blockedRequests.push(`${request.method()} ${url.pathname}`);
      return route.abort();
    }
    if (url.pathname === "/api/trial")
      return route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } });
    if (url.pathname === "/api/generate")
      return route.fulfill({
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson",
          "Cache-Control": "no-store",
        },
        body,
      });
    return route.fallback();
  });
  await context.addInitScript(instrumentWebGL, CATALOG_TREE_VERTICES);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) =>
    report.pageErrors.push(`${label}: ${error.message.slice(0, 300)}`),
  );
  await page.goto(TEST_URL, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 90_000 });
  await page.waitForTimeout(1500);
  run.linksBeforeBuild = await page.evaluate(
    () => window.__renderVerifier.links.length,
  );
  await page.locator("#prompt").fill(`Fixture ${world} world`);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page
    .getByText(DONE, { exact: false })
    .first()
    .waitFor({ timeout: 90_000 })
    .catch(async (error) => {
      run.pageText = (
        await page
          .locator("main.app")
          .innerText()
          .catch(() => "")
      ).slice(0, 1200);
      await page
        .screenshot({ path: `${EVIDENCE_DIR}/${label}-build-failure.png` })
        .catch(() => {});
      await context.close();
      throw error;
    });
  await page
    .locator(".authoring-activity-message .pulse-orb")
    .first()
    .waitFor({ state: "detached", timeout: 30_000 })
    .catch(() => {});
  return { context, page, run };
}

const counters = (page) =>
  page.evaluate(() => {
    const value = window.__renderVerifier;
    return {
      raf: value.raf,
      frames: value.frames,
      shadowPasses: value.offscreenClears,
      links: value.links.length,
      proxyBoxes: value.proxyBoxes,
      at: performance.now(),
    };
  });

function difference(after, before) {
  return {
    seconds: Number(((after.at - before.at) / 1000).toFixed(2)),
    displayFrames: after.raf - before.raf,
    renderedFrames: after.frames - before.frames,
    shadowPasses: after.shadowPasses - before.shadowPasses,
    programLinks: after.links - before.links,
    proxyBoxes: after.proxyBoxes - before.proxyBoxes,
  };
}

async function canvasCenter(page) {
  const box = await page
    .locator(".gameplay-region canvas")
    .first()
    .boundingBox();
  return { box, x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Longest wait for a still editor to throttle (30 frames at ~5 fps). */
const SETTLE_BUDGET_MS = 20_000;

/**
 * Waits until the shadow map stops updating for 1.5 s, or the budget ends.
 * The cadence throttles after a frame-count settle, so software rendering
 * takes several seconds. Returns how long that took, or null.
 */
async function waitForShadowsToFreeze(page) {
  const started = Date.now();
  let last = await counters(page);
  let stillSince = Date.now();
  while (Date.now() - started < SETTLE_BUDGET_MS) {
    await page.waitForTimeout(250);
    const current = await counters(page);
    if (current.shadowPasses !== last.shadowPasses) stillSince = Date.now();
    else if (Date.now() - stillSince >= 1500) return stillSince - started;
    last = current;
  }
  return null;
}

async function idle(view) {
  const { context, page, run } = await openWorld(`idle-${view}`, "idle", view);
  try {
    await page.mouse.move(5, 5);
    run.shadowsFrozeAfterMs = await waitForShadowsToFreeze(page);
    const start = await counters(page);
    await page.waitForTimeout(10_000);
    run.idle = difference(await counters(page), start);
    const center = await canvasCenter(page);
    const woken = await counters(page);
    await page.mouse.move(center.x, center.y);
    for (let step = 0; step < 4; step++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(120);
    }
    await page.waitForTimeout(500);
    run.afterWheel = difference(await counters(page), woken);
    await page.screenshot({ path: `${EVIDENCE_DIR}/idle-${view}.png` });
    // A still editor freezes its shadow map.
    assert.notEqual(run.shadowsFrozeAfterMs, null, "a still editor settles");
    assert.ok(run.idle.shadowPasses <= 3, "idle shadow passes stay near 0");
    // Below 30 Hz the display rate is the render rate (software rendering):
    // the frame ratio says nothing there.
    run.idle.frameRatioMeasured = run.idle.displayFrames >= 300;
    if (run.idle.frameRatioMeasured)
      assert.ok(
        run.idle.renderedFrames <= 0.5 * run.idle.displayFrames,
        "idle renders at most half the display frames",
      );
    assert.ok(
      run.afterWheel.renderedFrames >= 0.8 * run.afterWheel.displayFrames,
      "input renders every display frame again",
    );
    run.passed = true;
  } finally {
    await context.close();
  }
}

async function platform(view) {
  const { context, page, run } = await openWorld(
    `platform-${view}`,
    "platform",
    view,
  );
  try {
    await page.mouse.move(5, 5);
    // As long as a still editor may take to throttle, then measure.
    await page.waitForTimeout(SETTLE_BUDGET_MS / 2);
    const start = await counters(page);
    await page.waitForTimeout(10_000);
    run.noInput = difference(await counters(page), start);
    run.platformY = await page.evaluate(() => {
      const value = window.__ORBSIE_GAMEPLAY_READ__?.();
      return value?.entities?.find((item) => item.id === "moving-platform")
        ?.position?.[1];
    });
    await page.screenshot({ path: `${EVIDENCE_DIR}/platform-${view}.png` });
    // The platform moves through group.matrix: the editor must not idle.
    assert.ok(
      run.noInput.renderedFrames >= 0.8 * run.noInput.displayFrames,
      "a moving platform keeps every display frame",
    );
    assert.ok(
      run.noInput.shadowPasses >= 0.9 * run.noInput.renderedFrames,
      "the moving platform's shadow keeps updating",
    );
    run.passed = true;
  } finally {
    await context.close();
  }
}

async function lights(view) {
  const { context, page, run } = await openWorld(
    `lights-${view}`,
    "lights",
    view,
  );
  try {
    await page.waitForTimeout(6000);
    const built = await counters(page);
    const center = await canvasCenter(page);
    const panStart = await counters(page);
    for (const dx of [center.box.width * 0.45, -center.box.width * 0.45]) {
      await page.mouse.move(center.x, center.y);
      await page.mouse.down();
      await page.mouse.move(center.x + dx, center.y, { steps: 12 });
      await page.mouse.up();
      await page.waitForTimeout(900);
    }
    run.pan = difference(await counters(page), panStart);
    const play = page.locator(".play-toolbar button", { hasText: /^Play/ });
    if (view === "mobile") await play.tap();
    else await play.click();
    await page.waitForFunction(
      () => window.__ORBSIE_GAMEPLAY_READ__?.().playing === true,
    );
    const playStart = await counters(page);
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const state = await page.evaluate(() => {
        const value = window.__ORBSIE_GAMEPLAY_READ__?.();
        if (!value) return null;
        const [x, , z] = value.player.position;
        const target = value.entities
          .filter(
            (item) =>
              item.behavior === "collect" && !value.scoreIds.includes(item.id),
          )
          .map((item) => ({
            dx: item.position[0] - x,
            dz: item.position[2] - z,
          }))
          .sort((a, b) => Math.hypot(a.dx, a.dz) - Math.hypot(b.dx, b.dz))[0];
        return { collected: value.scoreIds.length, target };
      });
      if (!state || state.collected > 0 || !state.target) break;
      const keys = [];
      if (Math.abs(state.target.dx) > 0.15)
        keys.push(state.target.dx < 0 ? "ArrowLeft" : "ArrowRight");
      if (Math.abs(state.target.dz) > 0.15)
        keys.push(state.target.dz < 0 ? "ArrowUp" : "ArrowDown");
      if (!keys.length) keys.push("ArrowUp");
      for (const key of keys) await page.keyboard.down(key);
      await page.waitForTimeout(90);
      for (const key of keys) await page.keyboard.up(key);
    }
    await page.waitForTimeout(1200);
    run.playAndCollect = difference(await counters(page), playStart);
    run.collected = await page.evaluate(
      () => window.__ORBSIE_GAMEPLAY_READ__?.().scoreIds,
    );
    const links = await page.evaluate(() => window.__renderVerifier.links);
    const firstLit = links.findIndex((link) => (link.pointLights ?? 0) > 0);
    run.programsAfterFirstLight = links.length - Math.max(0, firstLit);
    run.pointLightCounts = [
      ...new Set(
        links
          .slice(Math.max(0, firstLit))
          .map((link) => link.pointLights)
          .filter((count) => count !== null),
      ),
    ];
    run.linksDuringBuild = built.links - run.linksBeforeBuild;
    // Informational: the longest gap between rendered frames around the
    // light pool's mount, when every lit program changes its light count.
    run.poolMount = await page.evaluate(() => {
      const { links, frameLog } = window.__renderVerifier;
      const mount = links.find((link) => (link.pointLights ?? 0) > 0)?.at;
      if (mount === undefined) return null;
      const frames = frameLog
        .map((frame) => frame.at)
        .filter((at) => at >= mount - 250 && at <= mount + 1500);
      let longestFrameGapMs = 0;
      for (let index = 1; index < frames.length; index++)
        longestFrameGapMs = Math.max(
          longestFrameGapMs,
          frames[index] - frames[index - 1],
        );
      return {
        longestFrameGapMs: Math.round(longestFrameGapMs),
        framesInWindow: frames.length,
      };
    });
    await page.screenshot({ path: `${EVIDENCE_DIR}/lights-${view}.png` });
    assert.ok(run.collected?.length > 0, "a lamp was collected");
    assert.equal(run.pan.programLinks, 0, "panning a lamp away links nothing");
    assert.equal(
      run.playAndCollect.programLinks,
      0,
      "playing and collecting a lamp links nothing",
    );
    assert.equal(
      run.pointLightCounts.length,
      1,
      "every lit program uses the pool's fixed point-light count",
    );
    run.passed = true;
  } finally {
    await context.close();
  }
}

async function trees(view) {
  const { context, page, run } = await openWorld(
    `trees-${view}`,
    "trees",
    view,
  );
  try {
    await page.waitForTimeout(3000);
    const start = await counters(page);
    await page.waitForTimeout(1000);
    run.overview = difference(await counters(page), start);
    run.lastFrame = await page.evaluate(() =>
      window.__renderVerifier.frameLog.at(-1),
    );
    await page.screenshot({ path: `${EVIDENCE_DIR}/trees-${view}.png` });
    assert.ok(run.overview.renderedFrames > 0, "the overview renders");
    assert.equal(run.overview.proxyBoxes, 0, "no on-screen tree is a box");
    run.passed = true;
  } finally {
    await context.close();
  }
}

const SCENARIOS = { idle, platform, lights, trees };
try {
  for (const view of VIEWS)
    for (const name of ONLY) {
      try {
        await SCENARIOS[name](view);
      } catch (error) {
        const run = report.runs[`${name}-${view}`] ?? {};
        run.error = String(error).slice(0, 800);
        report.runs[`${name}-${view}`] = run;
      }
    }
  assert.deepEqual(report.externalRequests, []);
  assert.deepEqual(report.pageErrors, []);
  assert.ok(
    Object.values(report.runs).every((run) => run.passed),
    "every scenario passed",
  );
  report.passed = true;
} catch (error) {
  report.error = String(error).slice(0, 800);
  process.exitCode = 1;
} finally {
  await browser.close();
  await writeFile(
    `${EVIDENCE_DIR}/report.json`,
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report, null, 2));
}
