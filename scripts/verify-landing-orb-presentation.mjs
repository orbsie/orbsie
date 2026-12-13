#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect as playwrightExpect } from "@playwright/test";
import { build } from "esbuild";

const url = process.env.TEST_URL;
const output = process.argv[2];
assert(
  url && output && process.argv.length === 3,
  "Usage: TEST_URL=<optimized URL> node scripts/verify-landing-orb-presentation.mjs NEW_EVIDENCE_DIRECTORY",
);
const { origin } = new URL(url);
const expect = playwrightExpect.configure({ timeout: 15000 });
const native = process.env.ORBSIE_LANDING_GPU === "native";
const expectedVersion = process.env.ORBSIE_LANDING_ART_VERSION ?? "v11";
assert(/^v\d+$/.test(expectedVersion), "Expected an art version such as v11");
const selected = new Set(
  (process.env.ORBSIE_LANDING_SCENARIOS ?? "").split(",").filter(Boolean),
);
const themes = [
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
const phone = { width: 390, height: 844 };
const themeMarker = "[data-landing-orb-theme]";
const canvas = `canvas${themeMarker}, .software-world${themeMarker} canvas`;
const prompt = "What experience to build?";
const freezeStyle = `body * { visibility: hidden !important; }
  ${canvas} { visibility: visible !important; }`;
const report = {
  url,
  servedCommit: process.env.ORBSIE_APP_SOURCE_COMMIT ?? null,
  requestedGpu: native ? "native ANGLE Vulkan" : "SwiftShader",
  artVersion: expectedVersion,
  scope:
    "Chromium desktop and Chromium touch emulation with intercepted read-only requests",
  cases: [],
};

function installBrowserProbe(random) {
  Math.random = () => random;
  const contexts = new WeakMap();
  const artImages = new Set();
  const imageSource = Object.getOwnPropertyDescriptor(
    HTMLImageElement.prototype,
    "src",
  );
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    ...imageSource,
    set(value) {
      imageSource.set.call(this, value);
      if (new URL(this.src).pathname.startsWith("/landing-art/"))
        artImages.add(new WeakRef(this));
    },
  });
  const presentationChanges = [];
  new MutationObserver(() => {
    const element = document.querySelector("canvas[data-landing-orb-theme]");
    if (!element) return;
    const { landingOrbTier: tier = null, landingOrbSurface: surface = null } =
      element.dataset;
    const previous = presentationChanges.at(-1);
    if (tier !== previous?.tier || surface !== previous?.surface)
      presentationChanges.push({ atMs: performance.now(), tier, surface });
  }).observe(document, {
    subtree: true,
    attributes: true,
    attributeFilter: [
      "data-landing-orb-theme",
      "data-landing-orb-tier",
      "data-landing-orb-surface",
    ],
  });
  const resources = [
    "Texture",
    "Buffer",
    "Framebuffer",
    "Renderbuffer",
    "Program",
  ];
  function state(gl) {
    if (!contexts.has(gl))
      contexts.set(gl, {
        frames: new Map(),
        live: Object.fromEntries(resources.map((type) => [type, 0])),
        objects: new WeakSet(),
      });
    return contexts.get(gl);
  }

  const api = WebGL2RenderingContext.prototype;
  for (const type of resources) {
    const create = api["create" + type];
    const remove = api["delete" + type];
    api["create" + type] = function (...args) {
      const value = create.apply(this, args);
      if (value) {
        const tracked = state(this);
        tracked.objects.add(value);
        tracked.live[type]++;
      }
      return value;
    };
    api["delete" + type] = function (value) {
      const tracked = state(this);
      if (tracked.objects.delete(value)) tracked.live[type]--;
      return remove.call(this, value);
    };
  }
  for (const [method, indexed, instanced] of [
    ["drawArrays", false, false],
    ["drawElements", true, false],
    ["drawArraysInstanced", false, true],
    ["drawElementsInstanced", true, true],
  ]) {
    const draw = api[method];
    api[method] = function (...args) {
      if (this.canvas.dataset.landingOrbTheme) {
        const t = document.timeline.currentTime;
        const tracked = state(this);
        if (tracked.firstDraw === undefined)
          tracked.firstDraw = performance.now();
        if (!tracked.frames.has(t)) {
          tracked.frames.set(t, { calls: 0, triangles: 0 });
          if (tracked.frames.size > 180)
            tracked.frames.delete(tracked.frames.keys().next().value);
        }
        const frame = tracked.frames.get(t);
        const count = args[indexed ? 1 : 2];
        const mode = args[0];
        const triangles =
          mode === this.TRIANGLES
            ? Math.floor(count / 3)
            : mode === this.TRIANGLE_STRIP || mode === this.TRIANGLE_FAN
              ? Math.max(0, count - 2)
              : 0;
        frame.calls++;
        frame.triangles += triangles * (instanced ? args[indexed ? 4 : 3] : 1);
      }
      return draw.apply(this, args);
    };
  }

  window.readOrbProbe = (element, since, until) => {
    const retained = new Set();
    for (const ref of artImages) {
      const image = ref.deref();
      if (image) retained.add(image);
      else artImages.delete(ref);
    }
    const images = [...retained].map((image) => ({
      path: new URL(image.src).pathname,
      width: image.naturalWidth,
      height: image.naturalHeight,
    }));
    if (element.closest(".software-world"))
      return { renderer: "Canvas2D", images, presentationChanges };
    const gl = element.getContext("webgl2");
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const tracked = state(gl);
    return {
      renderer: info
        ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER),
      firstObservedWebGLDrawMs: tracked.firstDraw ?? null,
      images,
      presentationChanges,
      frames: [...tracked.frames]
        .filter(([time]) => time >= since && time < until)
        .map(([, frame]) => frame),
      live: { ...tracked.live },
    };
  };
}

async function observe(page, frames = 0) {
  return page.locator(canvas).evaluate(async (element, count) => {
    const times = [];
    for (let frame = 0; frame <= count; frame++)
      times.push(
        await new Promise((resolve) => requestAnimationFrame(resolve)),
      );
    const quantile = (values, p) =>
      values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1] ??
      null;
    const { frames = [], ...probe } = window.readOrbProbe(
      element,
      times[0],
      times.at(-1),
    );
    const intervals = times.slice(1).map((time, index) => time - times[index]);
    const composer = document.querySelector(".composer-shell");
    const assets = performance.getEntriesByType("resource");
    return {
      ...probe,
      tier: element.dataset.landingOrbTier ?? null,
      surface: element.dataset.landingOrbSurface ?? null,
      size: {
        backingWidth: element.width,
        backingHeight: element.height,
        dpr: devicePixelRatio,
      },
      viewport: {
        width: innerWidth,
        height: innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
      },
      composer: composer?.getBoundingClientRect().toJSON() ?? null,
      firstContentfulPaintMs:
        performance.getEntriesByName("first-contentful-paint")[0]?.startTime ??
        null,
      assets: assets
        .filter((entry) =>
          new URL(entry.name).pathname.startsWith("/landing-art/"),
        )
        .map((entry) => ({
          path: new URL(entry.name).pathname,
          encodedBytes: entry.encodedBodySize,
          transferBytes: entry.transferSize,
          finishedMs: entry.responseEnd,
        })),
      routeTransferBytes: assets.reduce(
        (sum, entry) => sum + entry.transferSize,
        0,
      ),
      samples: {
        browserFrames: intervals.length,
        webGLDrawnFrames: frames.length,
        frameIntervalP50Ms: quantile(intervals, 0.5),
        frameIntervalP95Ms: quantile(intervals, 0.95),
        submittedDrawsP50: quantile(
          frames.map(({ calls }) => calls),
          0.5,
        ),
        submittedTrianglesP50: quantile(
          frames.map(({ triangles }) => triangles),
          0.5,
        ),
      },
    };
  }, frames);
}

async function ready(page, theme, expectedSurface = "detail") {
  const target = page.locator(canvas);
  await expect(
    page.locator("[data-renderer-availability=ready]"),
  ).toBeVisible();
  await expect(page.locator(themeMarker)).toHaveAttribute(
    "data-landing-orb-theme",
    theme,
  );
  if (expectedSurface)
    await expect(target).toHaveAttribute(
      "data-landing-orb-surface",
      expectedSurface,
      { timeout: 15000 },
    );
  await expect(page.getByPlaceholder(prompt)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create", exact: true }),
  ).toBeVisible();
}

async function capture(page, row, label) {
  const path = `${row.name}-${label}.png`;
  await page.screenshot({
    path: join(output, path),
    fullPage: true,
    scale: "css",
  });
  row.screenshots.push(path);
}

async function canvasHash(page) {
  const png = await page
    .locator(canvas)
    .screenshot({ style: freezeStyle, scale: "css" });
  return createHash("sha256").update(png).digest("hex");
}

async function motion(page, row, name, timeline = false) {
  const started = Date.now();
  const samples = [];
  for (const targetMs of timeline ? [0, 3000, 8000] : [0, 550]) {
    const remaining = targetMs - (Date.now() - started);
    if (remaining > 0) await page.waitForTimeout(remaining);
    samples.push({
      elapsedMs: Date.now() - started,
      sha256: await canvasHash(page),
    });
    if (timeline) await capture(page, row, `${name}-${targetMs}ms`);
  }
  row.motion ??= {};
  row.motion[name] = samples;
  return new Set(samples.map(({ sha256 }) => sha256)).size;
}

async function loseWebGL(page, theme) {
  await page.locator(canvas).evaluate((element) => {
    const extension = element
      .getContext("webgl2")
      .getExtension("WEBGL_lose_context");
    if (!extension) throw Error("WEBGL_lose_context extension unavailable");
    extension.loseContext();
  });
  await softwareReady(page, theme);
}

async function softwareReady(page, theme) {
  await expect(
    page.locator("[data-renderer-availability=ready]"),
  ).toBeVisible();
  await expect(page.locator(`.software-world${themeMarker}`)).toHaveAttribute(
    "data-landing-orb-theme",
    theme,
  );
}

async function observeCompatibilityPortrait(page, row) {
  await loseWebGL(page, row.theme);
  await expect
    .poll(() =>
      page
        .locator(canvas)
        .evaluate((element) =>
          window
            .readOrbProbe(element)
            .images.some(
              ({ path, width }) => path.includes("-portrait-") && width > 0,
            ),
        ),
    )
    .toBe(true);
  await page.waitForTimeout(350);
  row.software = await observe(page);
  await capture(page, row, "canvas2d-live-reduced");
}

async function loseWebGLDuringDescent(page, theme) {
  await page.evaluate(() => {
    const app = document.querySelector(".app");
    const composer = app.querySelector(".composer-shell");
    const canvas = app.querySelector("canvas[data-landing-orb-theme]");
    const extension = canvas
      .getContext("webgl2")
      .getExtension("WEBGL_lose_context");
    if (!extension) throw Error("WEBGL_lose_context extension unavailable");
    window.descentLoss = new Promise((resolve) => {
      const watcher = new MutationObserver(() => {
        if (
          !app.classList.contains("is-workspace") ||
          !composer.hasAttribute("data-parcel-moving")
        )
          return;
        watcher.disconnect();
        clearTimeout(timer);
        const box = composer.getBoundingClientRect().toJSON();
        extension.loseContext();
        resolve({ contextLossRequestedMs: performance.now(), composer: box });
      });
      const timer = setTimeout(() => {
        watcher.disconnect();
        resolve(null);
      }, 5000);
      watcher.observe(app, {
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "data-parcel-moving"],
      });
    });
  });
  await page.getByRole("button", { name: "Continue your saved world" }).click();
  const observed = await page.evaluate(() => window.descentLoss);
  assert(observed, "No in-progress composer transition was observed");
  await softwareReady(page, theme);
  return observed;
}

async function loadLocalFixture(page) {
  const bundle = await build({
    stdin: {
      contents: `
        import { blankProject } from "./src/lib/protocol";
        import { fixtureEntities } from "./src/lib/fixtures";
        export default {
          ...blankProject(), id: "orb-presentation-resume", revision: 1,
          title: "Orb presentation fixture", entities: fixtureEntities(true),
        };
      `,
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
  });
  const source = Buffer.from(bundle.outputFiles[0].contents).toString("base64");
  const { default: project } = await import(
    `data:text/javascript;base64,${source}`
  );
  await page.evaluate(
    (fixture) =>
      new Promise((resolve, reject) => {
        sessionStorage.removeItem("orbsie.landing-orb-theme");
        const request = indexedDB.open("keyval-store", 1);
        request.onupgradeneeded = () =>
          request.result.createObjectStore("keyval");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction("keyval", "readwrite");
          const store = transaction.objectStore("keyval");
          store.put({ [fixture.id]: fixture }, "orbsie-library");
          store.put(
            { project: fixture, history: [], future: [], savedAt: Date.now() },
            "orbsie-draft",
          );
          store.put(
            { [fixture.id]: { project: fixture, history: [], future: [] } },
            "orbsie-history",
          );
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      }),
    project,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
}

async function workspace(page, cycle) {
  if (cycle === 1) {
    await page
      .getByRole("button", { name: "Continue your saved world" })
      .click();
  } else {
    await page.getByRole("button", { name: "Your worlds" }).click();
    await page
      .getByRole("button", { name: /Orb presentation fixture/ })
      .click();
  }
  await expect(page.locator(".app.is-workspace")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Zoom in\b/ })).toBeVisible();
}

async function back(page, theme, surface = "detail") {
  await page.getByRole("button", { name: "Back to planet" }).click();
  await ready(page, theme, surface);
}

async function cycles(page, row) {
  const cdp = await page.context().newCDPSession(page);
  await page.locator(canvas).evaluate((element) => {
    window.initialOrbCanvas = element;
  });
  row.cycles = [];
  for (let cycle = 0; cycle <= 5; cycle++) {
    if (cycle > 0) {
      await workspace(page, cycle);
      await back(page, row.theme);
    }
    await page.waitForTimeout(1000);
    await cdp.send("HeapProfiler.collectGarbage");
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    const { documents, nodes, jsEventListeners } = await cdp.send(
      "Memory.getDOMCounters",
    );
    const { live, images } = await observe(page);
    const sameCanvas = await page
      .locator(canvas)
      .evaluate((element) => element === window.initialOrbCanvas);
    row.cycles.push({
      cycle,
      usedHeapBytes: usedSize,
      documents,
      nodes,
      jsEventListeners,
      live,
      retainedArtImageNodes: images.length,
      sameCanvas,
    });
  }
  assert(
    row.cycles.every(({ sameCanvas }) => sameCanvas),
    "A workspace return replaced the WebGL canvas",
  );
  const late = row.cycles.slice(3);
  assert.deepEqual(
    late.at(-1).live,
    late[0].live,
    "WebGL resource counts did not return to the cycle 3 counts",
  );
  assert.equal(
    late.at(-1).retainedArtImageNodes,
    late[0].retainedArtImageNodes,
    "Retained art image node count changed from cycle 3",
  );
  await cdp.detach();
}

const small = { width: 320, height: 568 };
const landscape = { width: 568, height: 320 };
const scenarios = [
  {
    name: "wide-rings",
    theme: "ringed-gas-giant",
    viewport: { width: 1440, height: 900 },
  },
  {
    name: "desktop-geode",
    theme: "crystal-geode",
    viewport: { width: 1080, height: 760 },
  },
  { name: "small-neon", theme: "neon-circuitry", viewport: small, touch: true },
  { name: "small-geode", theme: "crystal-geode", viewport: small, touch: true },
  {
    name: "small-rings",
    theme: "ringed-gas-giant",
    viewport: small,
    touch: true,
  },
  {
    name: "landscape-rings",
    theme: "ringed-gas-giant",
    viewport: landscape,
    touch: true,
  },
  {
    name: "live-motion",
    theme: "ringed-gas-giant",
    viewport: phone,
    touch: true,
    motion: true,
  },
  {
    name: "failed-texture",
    theme: "neon-circuitry",
    viewport: phone,
    touch: true,
    failSurface: true,
  },
  {
    name: "workspace-cycles",
    theme: "crystal-geode",
    viewport: phone,
    touch: true,
    cycles: true,
  },
  {
    name: "descent-context-loss",
    theme: "fern-archipelago",
    viewport: phone,
    touch: true,
    descentLoss: true,
  },
];
const followup = [
  ["ice", "ice-fractures"],
  ["desert", "desert-canyons"],
  ["molten", "molten-cracks"],
].flatMap(([name, theme]) => [
  { name: `wide-${name}`, theme, viewport: { width: 1440, height: 900 } },
  { name: `phone-${name}`, theme, viewport: phone, touch: true },
]);
const requestedScenarios = selected.size
  ? [...scenarios, ...followup].filter(({ name }) => selected.has(name))
  : scenarios;

for (const name of selected)
  assert(
    requestedScenarios.some((item) => item.name === name),
    `Unknown scenario: ${name}`,
  );
await mkdir(output);

const startTime = Date.now();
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
report.browser = browser.version();

async function run(item, row) {
  const reducedMotion =
    item.motion || item.descentLoss ? "no-preference" : "reduce";
  const context = await browser.newContext({
    viewport: item.viewport,
    reducedMotion,
    deviceScaleFactor: item.touch ? 2 : 1,
    isMobile: !!item.touch,
    hasTouch: !!item.touch,
    serviceWorkers: "block",
  });
  const artRequests = row.artResponses;
  try {
    await context.addInitScript(
      installBrowserProbe,
      (themes.indexOf(item.theme) + 0.5) / themes.length,
    );
    await context.route("**/*", (route) => {
      const request = route.request();
      const destination = new URL(request.url());
      const path = destination.pathname;
      if (
        /^\/api\/(?:generate|generation)(?:[/-]|$)/.test(path) ||
        !["GET", "HEAD"].includes(request.method())
      ) {
        row.blockedWrites.push({ method: request.method(), path });
        return route.abort();
      }
      if (destination.origin !== origin) return route.abort();
      if (path === "/api/config")
        return route.fulfill({ json: { accounts: false } });
      if (path === "/api/trial")
        return route.fulfill({
          json: { enabled: true, remaining: 25, limit: 25 },
        });
      if (item.failSurface && /^\/landing-art\/.*-surface\.webp$/.test(path))
        return route.fulfill({
          status: 404,
          body: "Presentation fixture: unavailable surface",
        });
      return route.continue();
    });

    const page = await context.newPage();
    page.on("pageerror", (error) => row.pageErrors.push(error.message));
    page.on("response", (response) => {
      const path = new URL(response.url()).pathname;
      if (path.startsWith("/landing-art/"))
        artRequests.push({ path, status: response.status() });
    });
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    assert.equal(
      response?.status(),
      200,
      "Expected successful landing navigation",
    );
    if (item.cycles || item.descentLoss) await loadLocalFixture(page);
    await ready(page, item.theme, item.failSurface ? "procedural" : "detail");
    if (item.failSurface) {
      await expect
        .poll(() => artRequests.some(({ status }) => status === 404))
        .toBe(true);
      const textbox = page.getByPlaceholder(prompt);
      await textbox.focus();
      await textbox.pressSequentially("Orb texture fallback fixture");
      await expect(textbox).toHaveValue("Orb texture fallback fixture");
      await expect(textbox).toBeFocused();
      await textbox.press("ControlOrMeta+a");
      const selection = await textbox.evaluate(
        (element) => element.selectionEnd - element.selectionStart,
      );
      assert.equal(selection, "Orb texture fallback fixture".length);
    }

    if (item.motion) {
      row.opening = await observe(page, 1);
      const moving = await motion(page, row, "webgl-normal", true);
      assert.equal(
        moving,
        3,
        "Normal motion produced duplicate timeline frames",
      );
    } else {
      await capture(page, row, "opening");
    }
    await page.waitForTimeout(1000);
    row.landing = await observe(page, 60);
    assert.equal(
      row.landing.viewport.width,
      item.viewport.width,
      "CSS viewport did not match the requested width",
    );
    assert(
      row.landing.viewport.scrollWidth <= row.landing.viewport.width,
      "Horizontal overflow",
    );
    assert(
      ["compact", "high"].includes(row.landing.tier),
      "Missing live tier marker",
    );
    const byTier = artRequests.filter(
      ({ path }) => !path.includes("-portrait-"),
    );
    assert(
      byTier.some(
        ({ path }) =>
          path ===
          `/landing-art/${expectedVersion}/${item.theme}${row.landing.tier === "compact" ? "-compact" : ""}-surface.webp`,
      ),
      "Runtime tier did not match its requested surface",
    );
    const budget =
      row.landing.tier === "compact"
        ? { draws: 26, triangles: 80000, encodedBytes: 600000 }
        : { draws: 32, triangles: 120000, encodedBytes: 1300000 };
    const servedMaps = row.landing.assets.filter(
      ({ path }) => !path.includes("-portrait-"),
    );
    const totalMapBytes = servedMaps.reduce(
      (bytes, asset) => bytes + asset.encodedBytes,
      0,
    );
    row.budgetObservation = {
      actualTier: row.landing.tier,
      totalMapBytes,
      meetsEncodedBytes: totalMapBytes <= budget.encodedBytes,
      meetsDraws:
        row.landing.samples.submittedDrawsP50 === null
          ? null
          : row.landing.samples.submittedDrawsP50 <= budget.draws,
      meetsTriangles:
        row.landing.samples.submittedTrianglesP50 === null
          ? null
          : row.landing.samples.submittedTrianglesP50 <= budget.triangles,
    };

    if (item.motion) {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForTimeout(350);
      assert.equal(
        await motion(page, row, "webgl-live-reduced"),
        1,
        "WebGL still changed with reduced motion",
      );
      await capture(page, row, "webgl-live-reduced");
      await observeCompatibilityPortrait(page, row);
      assert.equal(
        await motion(page, row, "canvas2d-live-reduced"),
        1,
        "Canvas2D still changed with reduced motion",
      );
      await page.emulateMedia({ reducedMotion: "no-preference" });
      assert.equal(
        await motion(page, row, "canvas2d-live-normal"),
        2,
        "Canvas2D did not respond to the live preference change",
      );
    }
    if (item.cycles) await cycles(page, row);
    if (item.descentLoss) {
      row.duringDescentLoss = await loseWebGLDuringDescent(page, item.theme);
      await expect(
        page.getByRole("button", { name: /^Zoom in\b/ }),
      ).toBeVisible();
      await capture(page, row, "canvas2d-workspace");
      await back(page, item.theme, null);
      await capture(page, row, "canvas2d-return");
    }
    assert.deepEqual(row.blockedWrites, []);
    assert.deepEqual(row.pageErrors, []);
    const prefix = `/landing-art/${expectedVersion}/${item.theme}`;
    const allowedAssets = new RegExp(
      `^${prefix}-(?:(?:compact-)?(?:surface|normal|orm|emissive)|portrait-(?:1024|2048))\\.webp$`,
    );
    for (const { path, status } of artRequests) {
      assert.match(path, allowedAssets, `Unexpected art response: ${path}`);
      assert.equal(
        status,
        item.failSurface && path.endsWith("-surface.webp") ? 404 : 200,
        path,
      );
    }
    if (!item.failSurface) {
      const base =
        row.landing.tier === "compact" ? `${prefix}-compact` : prefix;
      for (const layer of ["surface", "normal", "orm"])
        assert(
          artRequests.some(
            ({ path, status }) =>
              path === `${base}-${layer}.webp` && status === 200,
          ),
          `Missing selected ${layer} map`,
        );
    }
  } finally {
    await context.close();
  }
}

try {
  for (const item of requestedScenarios) {
    const row = {
      name: item.name,
      theme: item.theme,
      requestedViewport: item.viewport,
      touchEmulated: !!item.touch,
      screenshots: [],
      artResponses: [],
      blockedWrites: [],
      pageErrors: [],
    };
    report.cases.push(row);
    try {
      await run(item, row);
      row.passed = true;
    } catch (error) {
      row.passed = false;
      row.error = error instanceof Error ? error.message : String(error);
    }
    console.log(
      `${row.passed ? "PASS" : "FAIL"} ${row.name}${row.error ? ` ${row.error}` : ""}`,
    );
  }
  report.passed = report.cases.every(({ passed }) => passed);
  if (!report.passed) process.exitCode = 1;
} finally {
  report.durationMs = Date.now() - startTime;
  await writeFile(
    join(output, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  await browser.close();
}
