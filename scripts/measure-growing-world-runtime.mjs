import assert from "node:assert/strict";
import { createServer } from "node:http";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { cpus, platform, release, totalmem, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const runId = new Date().toISOString().replace(/[:.]/g, "-");
const nativeGpu = process.env.PERF_GPU === "native";
const rendererMode = nativeGpu ? "native" : "swiftshader";
const evidenceDirectory = join(
  resolve(
    process.env.PERF_OUTPUT ??
      join(repoRoot, "docs/evidence/growing-world-runtime"),
  ),
  `160-entity-${rendererMode}-${runId}`,
);
const temporaryDirectory = await import("node:fs/promises").then(
  ({ mkdtemp }) => mkdtemp(join(tmpdir(), "orbsie-growing-world-")),
);
const cycleCount = 6;
const entityCount = 160;
const residentCap = 48;
const selectedId = "outer-visible-00";
const homeX = -600;
const outerX = 1000;
const resourceTolerance = { geometries: 8, textures: 2, programs: 2 };
const report = {
  passed: false,
  runId,
  scope:
    "160 ready entities; six repeated outer-cluster travel and home reentry cycles",
  entities: entityCount,
  residentCap,
  cycleCount,
  selectedId,
  warmup: {},
  cycles: [],
  providerCalls: 0,
  externalRequests: [],
  pageErrors: [],
  consoleErrors: [],
  limitations: [
    "The fixture bundles production-mode shared renderer components and uses 160 small custom boxes with reduced motion.",
    "rAF measures browser callback cadence; input and update timings end in renderer callbacks and exclude GPU completion and display scanout.",
    "Input and transform samples run at the settled destination after travel. Transform timing starts after local validation and excludes provider, network and geometry decoding.",
    "CDP measures the tab's JS heap, with garbage collection requested only at the two settled endpoints. GPU and other process allocations are outside this measurement.",
    "Desktop hardware and the direct Canvas2D path provide fixture observations. Representative laptop and physical-phone checks are separate.",
  ],
  assumptions: [
    "The opt-in fixture appends 40 outer-cluster entities (30 visible and 10 nearby) to the unchanged 120-entity default scene.",
    "One warm traversal forms both home and outer residents before the six measured return checks.",
    "Settled WebGL resource growth tolerance over the warm home baseline is +8 geometries, +2 textures, and +2 programs.",
  ],
};

let server;
let browser;
let cdp;
const contexts = [];
const pages = [];

function trackPage(page) {
  pages.push(page);
  page.on("pageerror", (error) => report.pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error")
      report.consoleErrors.push(message.text().slice(0, 500));
  });
  return page;
}

async function browserContext(origin, options) {
  const context = await browser.newContext(options);
  contexts.push(context);
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin)
      return route.continue();
    report.externalRequests.push(new URL(route.request().url()).origin);
    return route.abort();
  });
  return context;
}

async function panWithMouse(page, plan) {
  await page.mouse.move(plan.start.x, plan.start.y);
  await page.mouse.down();
  await page.mouse.move(plan.end.x, plan.end.y, { steps: 5 });
  await page.mouse.up();
}

async function travelTo(page, targetX) {
  await page.getByRole("button", { name: "Frame content" }).click();
  const frame = await page.evaluate(() =>
    window.formationResidencyFixture.afterFrameContent(),
  );
  const plan = await page.evaluate(
    (target) => window.formationResidencyFixture.panPlanTo(target),
    targetX,
  );
  await panWithMouse(page, plan);
  const zoomSteps = await page.evaluate(() =>
    window.formationResidencyFixture.zoomInSteps(100),
  );
  const zoomButton = page.locator('button[aria-label^="Zoom in"]');
  for (let index = 0; index < zoomSteps; index++) await zoomButton.click();
  return { targetX, frameDistance: frame.distance, zoomSteps };
}

async function waitForFullResidents(page) {
  await page.waitForFunction(
    () =>
      window.formationResidencyFixture.renderer()?.fullFormationCount === 48,
    undefined,
    { timeout: 30000 },
  );
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(resolve)),
  );
  return page.evaluate(() => window.formationResidencyFixture.renderer());
}

async function waitForCompletedFormations(page) {
  try {
    await page.waitForFunction(
      () => {
        const sample = window.formationResidencyFixture.renderer();
        return (
          sample?.fullFormationCount === 48 &&
          sample.visibleFormationMeshCount === 48 &&
          sample.activeParticleTransitionCount === 0
        );
      },
      undefined,
      { timeout: 10000 },
    );
  } catch (error) {
    const sample = await page
      .evaluate(() => window.formationResidencyFixture.renderer())
      .catch(() => null);
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}; last WebGL state: ${JSON.stringify(sample)}`,
    );
  }
  return page.evaluate(() => window.formationResidencyFixture.renderer());
}

function summarizeWebGL(sample, selector) {
  return {
    projectEntityCount: sample.projectEntityCount,
    fullFormationCount: sample.fullFormationCount,
    proxyGroupCount: sample.proxyGroupCount,
    formationMeshCount: sample.formationMeshCount,
    visibleFormationMeshCount: sample.visibleFormationMeshCount,
    particleMeshCount: sample.particleMeshCount,
    sceneObjectCount: sample.sceneObjectCount,
    cameraTargetX: sample.cameraTargetX,
    activeParticleTransitionCount: sample.activeParticleTransitionCount,
    selectedId: sample.selectedId,
    selectedFullRingCount: sample.selectedFullRingCount,
    selectedIsFull: sample.selectedFullIds.includes(selectedId),
    resources: sample.resources,
    selector: {
      readyCount: selector.readyCount,
      residentCount: selector.residentCount,
      placeholderCount: selector.webglPlaceholderIds.length,
      selectedReason: selector.selectedReason,
      visibleMainCount: selector.visibleMainCount,
    },
  };
}

function assertSelector(selector, targetX) {
  assert.equal(selector.readyCount, entityCount);
  assert.equal(selector.residentCount, residentCap);
  assert.equal(selector.selectedReason, "resident-selected");
  assert.ok(selector.webglResidentIds.includes(selectedId));
  assert.ok(selector.softwareResidentIds.includes(selectedId));
  assert.ok(selector.visibleMainCount >= (targetX === outerX ? 30 : 48));
}

function assertWebGLState(sample, selector, { expectNoReplay = true } = {}) {
  assert.equal(sample.available, true);
  assert.equal(sample.projectEntityCount, entityCount);
  assert.equal(sample.fullFormationCount, residentCap);
  assert.equal(sample.proxyGroupCount, entityCount - residentCap);
  assert.equal(sample.formationMeshCount, residentCap);
  assert.equal(sample.visibleFormationMeshCount, residentCap);
  assert.equal(sample.selectedId, selectedId);
  assert.equal(sample.selectedFullRingCount, 1);
  assert.ok(sample.selectedFullIds.includes(selectedId));
  assert.ok(
    sample.cameraTargetX !== null &&
      Math.abs(sample.cameraTargetX - selector.targetX) < 5,
    `The rendered camera centers on ${sample.cameraTargetX}, expected ${selector.targetX} ± 5 m.`,
  );
  assertSelector(selector, selector.targetX);
  if (expectNoReplay) assert.equal(sample.activeParticleTransitionCount, 0);
}

function summarizeSoftware(review, selector, paint, targetX) {
  return {
    targetX,
    review: {
      fixtureReady: review?.fixtureReady,
      mounted: review?.mounted,
      transitionSettled: review?.transitionSettled,
      renderedRevision: review?.renderedRevision,
      errors: review?.errors,
    },
    paint: {
      frames: paint.frames,
      proxyArcCount: paint.proxyArcCount,
    },
    selector: {
      readyCount: selector.readyCount,
      residentCount: selector.residentCount,
      placeholderCount: selector.softwareProxyIds.length,
      selectedReason: selector.selectedReason,
      selectedIsResident: selector.softwareResidentIds.includes(selectedId),
      visibleMainCount: selector.visibleMainCount,
    },
  };
}

function assertSoftwareReady(review, selector, paint, targetX) {
  assert.equal(review?.fixtureReady, true);
  assert.equal(review?.mounted, true);
  assert.equal(review?.transitionSettled, true);
  assert.equal(review?.renderedRevision, 0);
  assert.deepEqual(review?.errors, []);
  assert.ok(paint.frames > 0);
  assertSelector(selector, targetX);
}

async function waitForSoftwareReview(page, targetX) {
  let consecutiveReadyFrames = 0;
  let lastSample;
  for (let attempt = 0; attempt < 120; attempt++) {
    lastSample = await page.evaluate(async (target) => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const fixture = window.formationResidencyFixture;
      const review = fixture.renderer();
      return {
        review: { ...review, fixtureReady: fixture.ready() },
        paint: fixture.paint(),
        navigation: fixture.navigation(),
        selector: fixture.expectedAt(target, "outer-visible-00"),
      };
    }, targetX);
    const ready =
      lastSample.review.fixtureReady &&
      lastSample.review.mounted &&
      lastSample.review.transitionSettled &&
      lastSample.review.renderedRevision === 0 &&
      lastSample.paint.frames > 0 &&
      Math.abs(lastSample.navigation.target[0] - targetX) < 0.1;
    consecutiveReadyFrames = ready ? consecutiveReadyFrames + 1 : 0;
    if (consecutiveReadyFrames >= 2) return lastSample;
  }
  throw new Error(
    `SoftwareWorld review did not stay ready at ${targetX}; last sample: ${JSON.stringify(lastSample)}`,
  );
}

function percentile(values, proportion) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const offset = (sorted.length - 1) * proportion;
  const lower = Math.floor(offset);
  const upper = Math.ceil(offset);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (offset - lower);
}

function summarizeTimings(values, unit) {
  return {
    unit,
    sampleCount: values.length,
    p50: percentile(values, 0.5),
    p95: percentile(values, 0.95),
    p99: percentile(values, 0.99),
    max: values.length ? Math.max(...values) : null,
  };
}

async function measureSettledLatency(page) {
  const inputSamples = [];
  const transformSamples = [];
  for (let index = 0; index < 12; index++) {
    const direction = index % 2 === 0 ? "Zoom in" : "Zoom out";
    const button = page.getByRole("button", {
      name: new RegExp(`^${direction}`),
    });
    const label = await button.getAttribute("aria-label");
    await page.evaluate(
      (name) => window.formationResidencyFixture.armNavigationInput(name),
      label,
    );
    await button.click();
    const input = await page.waitForFunction(
      () => {
        const value = window.formationResidencyFixture.navigationInputMs();
        return value === null ? false : { value };
      },
      undefined,
      { timeout: 10000 },
    );
    inputSamples.push({ direction, ms: (await input.jsonValue()).value });
    await input.dispose();

    const sequence = await page.evaluate(() =>
      window.formationResidencyFixture.applyTransformUpdate("home-visible-20"),
    );
    const update = await page.waitForFunction(
      (index) => {
        const sample =
          window.formationResidencyFixture.transformUpdateSample(index);
        return sample?.drawnAt == null ? false : sample;
      },
      sequence,
      { timeout: 10000 },
    );
    transformSamples.push(await update.jsonValue());
    await update.dispose();
  }
  return {
    input: {
      ...summarizeTimings(
        inputSamples.map(({ ms }) => ms),
        "milliseconds from trusted zoom click to a rendered camera movement",
      ),
      samples: inputSamples,
    },
    transform: {
      ...summarizeTimings(
        transformSamples.map(({ latencyMs }) => latencyMs),
        "milliseconds from validated transform acceptance to the changed entity's draw callback",
      ),
      samples: transformSamples,
    },
  };
}

/**
 * A minimal React DevTools hook: counts commits per renderer and which
 * components rendered in each commit (fibers that performed work or mounted),
 * only between start() and stop().
 */
function renderCounterScript() {
  return `(() => {
    const PERFORMED_WORK = 1;
    const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
    const renderers = new Map();
    const counter = { enabled: false, commits: {}, renders: {} };
    const nameOf = (fiber) => {
      const type = fiber.type;
      if (!type || typeof type === "string") return null;
      const name =
        type.displayName || type.name || type.render?.displayName ||
        type.render?.name || type.type?.displayName || type.type?.name;
      return name ? name.replace(/\\d+$/, "") : null;
    };
    const count = (fiber) => {
      if (!COMPONENT_TAGS.has(fiber.tag)) return;
      const name = nameOf(fiber);
      if (name) counter.renders[name] = (counter.renders[name] ?? 0) + 1;
    };
    const mounted = (fiber) => {
      count(fiber);
      for (let child = fiber.child; child; child = child.sibling) mounted(child);
    };
    const updated = (next, previous) => {
      if ((next.flags & PERFORMED_WORK) !== 0) count(next);
      if (next.child === previous.child) return;
      for (let child = next.child; child; child = child.sibling)
        if (child.alternate) updated(child, child.alternate);
        else mounted(child);
    };
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      renderers,
      supportsFiber: true,
      isDisabled: false,
      inject(internals) {
        const id = renderers.size + 1;
        renderers.set(id, internals);
        return id;
      },
      checkDCE() {},
      onScheduleFiberRoot() {},
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      setStrictMode() {},
      onCommitFiberRoot(id, root) {
        if (!counter.enabled) return;
        const name = renderers.get(id)?.rendererPackageName ?? String(id);
        counter.commits[name] = (counter.commits[name] ?? 0) + 1;
        const current = root.current;
        if (current.alternate) updated(current, current.alternate);
        else mounted(current);
      },
    };
    window.__growingWorldRenderCounter = {
      start() {
        counter.enabled = true;
        counter.commits = {};
        counter.renders = {};
      },
      stop() {
        counter.enabled = false;
        return { commits: { ...counter.commits }, renders: { ...counter.renders } };
      },
    };
  })();`;
}

/**
 * Pans continuously for about three seconds at the settled home view and
 * reports how often React committed and which components re-rendered. The
 * camera follows every pointer move outside React; navigation state reaches
 * React only through a throttled HUD and one commit after the gesture.
 */
async function measureNavigationCommits(page) {
  // Pan the whole-world view from open ground between the two clusters.
  await page.getByRole("button", { name: "Frame content" }).click();
  await page.waitForFunction(
    () =>
      document.querySelector("canvas")?.dataset.navigationSettled !== "false",
    undefined,
    { timeout: 10000 },
  );
  const box = await page.locator("canvas").boundingBox();
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  const radius = Math.min(box.width, box.height) * 0.12;
  const residents = await page.evaluate(
    () => window.formationResidencyFixture.renderer().fullFormationCount,
  );
  await page.evaluate(() => {
    window.__growingWorldPointerMoves = 0;
    window.addEventListener(
      "pointermove",
      () => window.__growingWorldPointerMoves++,
      { capture: true },
    );
    window.__growingWorldRenderCounter.start();
  });
  await page.mouse.move(centerX, centerY);
  await page.mouse.down();
  const targetX = () =>
    page.evaluate(
      () => window.formationResidencyFixture.renderer().cameraTargetX,
    );
  const startTargetX = await targetX();
  let farthestTargetMove = 0;
  const startedAt = await page.evaluate(() => performance.now());
  const gestureStart = Date.now();
  for (let step = 0; Date.now() - gestureStart < 3000; step++) {
    const angle = step * 0.09;
    await page.mouse.move(
      centerX + Math.sin(angle) * radius,
      centerY + (1 - Math.cos(angle)) * radius * 0.5,
    );
    await page.waitForTimeout(8);
    if (step % 20 === 10)
      farthestTargetMove = Math.max(
        farthestTargetMove,
        Math.abs((await targetX()) - startTargetX),
      );
  }
  await page.mouse.up();
  const releasedAt = await page.evaluate(() => performance.now());
  await page.waitForTimeout(600);
  const endedAt = await page.evaluate(() => performance.now());
  const counts = await page.evaluate(() => ({
    ...window.__growingWorldRenderCounter.stop(),
    pointerMoves: window.__growingWorldPointerMoves,
  }));
  const seconds = (endedAt - startedAt) / 1000;
  const domCommits = counts.commits["react-dom"] ?? 0;
  const sceneCommits = counts.commits["@react-three/fiber"] ?? 0;
  const renders = (name) => counts.renders[name] ?? 0;
  const result = {
    gestureMs: releasedAt - startedAt,
    windowMs: endedAt - startedAt,
    pointerMoves: counts.pointerMoves,
    farthestTargetMove,
    residentFormations: residents,
    commits: {
      reactDom: domCommits,
      reactDomPerSecond: domCommits / seconds,
      reactThreeFiber: sceneCommits,
      reactThreeFiberPerSecond: sceneCommits / seconds,
    },
    renders: {
      World: renders("World"),
      WorldNavigationControls: renders("WorldNavigationControls"),
      Scene: renders("Scene"),
      Formation: renders("Formation"),
      FormationProxy: renders("FormationProxy"),
    },
    perEventFormationRenders: counts.pointerMoves * residents,
    all: counts,
  };
  result.formationRenderReduction =
    1 - result.renders.Formation / Math.max(1, result.perEventFormationRenders);
  report.webgl.navigationCommits = result;
  assert.ok(
    counts.pointerMoves >= 60,
    `The pan produced only ${counts.pointerMoves} pointer moves.`,
  );
  assert.ok(
    farthestTargetMove > 1,
    `The pan moved the camera target only ${farthestTargetMove} m.`,
  );
  assert.ok(
    result.commits.reactDomPerSecond <= 10,
    `React committed ${result.commits.reactDomPerSecond.toFixed(1)} times per second during a pan.`,
  );
  assert.ok(
    result.renders.World <= Math.ceil(seconds),
    `World rendered ${result.renders.World} times during a ${seconds.toFixed(1)} s pan.`,
  );
  assert.ok(
    result.formationRenderReduction >= 0.9,
    `Formation rendered ${result.renders.Formation} times for ${counts.pointerMoves} pointer moves and ${residents} residents.`,
  );
  return result;
}

function frameProbeScript() {
  return `(() => {
    const probe = { running: false, last: null, intervals: [] };
    const tick = (time) => {
      if (!probe.running) return;
      if (probe.last !== null) probe.intervals.push(time - probe.last);
      probe.last = time;
      requestAnimationFrame(tick);
    };
    window.__growingWorldFrameProbe = {
      start() {
        probe.running = true;
        probe.last = null;
        probe.intervals = [];
        requestAnimationFrame(tick);
      },
      stop() {
        probe.running = false;
        return [...probe.intervals];
      },
    };
  })();`;
}

async function readCDPMetrics() {
  if (!cdp) return null;
  try {
    const { metrics } = await cdp.send("Performance.getMetrics");
    const values = Object.fromEntries(
      metrics.map(({ name, value }) => [name, value]),
    );
    return {
      jsHeapUsedBytes: values.JSHeapUsedSize ?? null,
      jsHeapTotalBytes: values.JSHeapTotalSize ?? null,
      taskDurationSeconds: values.TaskDuration ?? null,
    };
  } catch (error) {
    report.webgl.heap.supported = false;
    report.webgl.heap.error =
      error instanceof Error ? error.message : String(error);
    return null;
  }
}

async function verifyHeapSupport() {
  report.webgl.heap = { supported: false, samples: [] };
  try {
    cdp = await contexts[0].newCDPSession(pages[0]);
    await cdp.send("Performance.enable");
    const sample = await readCDPMetrics();
    report.webgl.heap.supported = Boolean(
      sample && sample.jsHeapUsedBytes !== null,
    );
    if (sample)
      report.webgl.heap.samples.push({ phase: "warm-baseline", ...sample });
  } catch (error) {
    report.webgl.heap.error =
      error instanceof Error ? error.message : String(error);
  }
}

async function sampleRetainedHeap(phase) {
  if (!report.webgl.heap.supported) return;
  try {
    await cdp.send("HeapProfiler.collectGarbage");
    const sample = await readCDPMetrics();
    if (sample) report.webgl.heap.retainedSamples.push({ phase, ...sample });
  } catch (error) {
    report.webgl.heap.retainedError =
      error instanceof Error ? error.message : String(error);
  }
}

function assertResourceBound(samples, baseline) {
  const maximum = Object.fromEntries(
    Object.keys(resourceTolerance).map((name) => [
      name,
      Math.max(...samples.map((sample) => sample.resources[name])),
    ]),
  );
  const growth = Object.fromEntries(
    Object.keys(resourceTolerance).map((name) => [
      name,
      maximum[name] - baseline[name],
    ]),
  );
  for (const [name, tolerance] of Object.entries(resourceTolerance))
    assert.ok(
      growth[name] <= tolerance,
      `WebGL ${name} grew ${growth[name]} beyond the warm baseline (tolerance ${tolerance}).`,
    );
  return {
    baseline,
    maximum,
    maximumGrowth: growth,
    tolerance: resourceTolerance,
  };
}

try {
  await mkdir(evidenceDirectory, { recursive: true });
  const fixtureBundle = join(temporaryDirectory, "fixture.js");
  await build({
    entryPoints: [
      join(repoRoot, "scripts/formation-residency-browser-fixture.tsx"),
    ],
    bundle: true,
    platform: "browser",
    format: "esm",
    jsx: "automatic",
    outfile: fixtureBundle,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const bundle = await readFile(fixtureBundle);
  server = createServer((request, response) => {
    if (request.url?.startsWith("/fixture.js")) {
      response.setHeader("Content-Type", "text/javascript");
      response.end(bundle);
    } else if (request.url?.startsWith("/")) {
      response.setHeader("Content-Type", "text/html");
      response.end(`<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Growing world runtime probe</title>
<style>
html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:#07100f}
canvas{display:block;width:100%;height:100%}
.world-navigation-controls{position:fixed;z-index:5;left:12px;top:12px;display:flex;gap:4px}
.software-fixture,.software-world{position:relative;width:100%;height:100%}
.software-world-status{display:none}
</style></head><body><div id="root"></div><script>${renderCounterScript()}</script><script>${frameProbeScript()}</script><script type="module" src="/fixture.js"></script></body></html>`);
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    headless: !nativeGpu,
    channel: process.env.PERF_BROWSER_CHANNEL,
    args: nativeGpu
      ? [
          "--no-sandbox",
          "--use-angle=vulkan",
          "--enable-features=Vulkan",
          "--ignore-gpu-blocklist",
        ]
      : [
          "--no-sandbox",
          "--use-gl=angle",
          "--use-angle=swiftshader",
          "--enable-unsafe-swiftshader",
        ],
  });

  const webglContext = await browserContext(origin, {
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  const webglPage = trackPage(await webglContext.newPage());
  await webglPage.goto(`${origin}/?renderer=webgl&entities=160`, {
    waitUntil: "domcontentloaded",
  });
  await webglPage.waitForFunction(
    () =>
      ["webgl", "software", "software-fallback"].includes(
        window.__formationResidencyRenderer,
      ),
    undefined,
    { timeout: 60000 },
  );
  report.runtime = {
    sourceCommit: process.env.ORBSIE_APP_SOURCE_COMMIT ?? "unrecorded",
    browser: {
      name: process.env.PERF_BROWSER_CHANNEL ?? "Chromium",
      version: browser.version(),
      mode: rendererMode,
      headless: !nativeGpu,
    },
    node: process.version,
    platform: `${platform()} ${release()}`,
    architecture: process.arch,
    hardware: {
      cpuModel: cpus()[0]?.model ?? "unavailable",
      logicalCpuCount: cpus().length,
      hostVisibleMemoryGiB: Number((totalmem() / 1024 ** 3).toFixed(2)),
    },
    browserPage: await webglPage.evaluate(() => ({
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemoryGiB: navigator.deviceMemory ?? null,
      viewport: { width: innerWidth, height: innerHeight },
      devicePixelRatio,
      renderer: window.__formationResidencyRenderer,
    })),
  };
  report.webgl = {
    renderer: report.runtime.browserPage.renderer,
    cycles: [],
    heap: { supported: false, samples: [] },
  };
  assert.equal(
    report.webgl.renderer,
    "webgl",
    "The shared WebGL World did not initialize.",
  );
  await webglPage.waitForFunction(
    () => window.formationResidencyFixture?.ready(),
    undefined,
    { timeout: 90000 },
  );
  await webglPage.evaluate(() =>
    window.formationResidencyFixture.select("outer-visible-00"),
  );

  const warmOuter = await travelTo(webglPage, outerX);
  const firstOuter = await waitForCompletedFormations(webglPage);
  const warmOuterSelector = await webglPage.evaluate(
    (target) =>
      window.formationResidencyFixture.expectedAt(target, "outer-visible-00"),
    outerX,
  );
  assertWebGLState(
    firstOuter,
    { ...warmOuterSelector, targetX: outerX },
    { expectNoReplay: false },
  );
  const warmHome = await travelTo(webglPage, homeX);
  const firstHome = await waitForCompletedFormations(webglPage);
  const warmHomeSelector = await webglPage.evaluate(
    (target) =>
      window.formationResidencyFixture.expectedAt(target, "outer-visible-00"),
    homeX,
  );
  assertWebGLState(firstHome, { ...warmHomeSelector, targetX: homeX });
  report.webgl.rendererDetails = {
    contextVersion: firstHome.contextVersion,
    debugRenderer: firstHome.debugRenderer,
  };
  if (nativeGpu) {
    assert.ok(
      firstHome.debugRenderer !== "unavailable" &&
        !/swiftshader|llvmpipe|softpipe|software/i.test(
          firstHome.debugRenderer,
        ),
      `Expected a native GPU renderer, saw ${firstHome.debugRenderer}.`,
    );
  } else {
    assert.match(firstHome.debugRenderer, /swiftshader/i);
  }
  report.warmup = {
    outer: {
      travel: warmOuter,
      renderer: summarizeWebGL(firstOuter, {
        ...warmOuterSelector,
        targetX: outerX,
      }),
    },
    home: {
      travel: warmHome,
      renderer: summarizeWebGL(firstHome, {
        ...warmHomeSelector,
        targetX: homeX,
      }),
    },
    explanation:
      "The outer cluster was visited once so its first formation completes before any measured return-to-home no-replay assertion.",
  };
  await webglPage.screenshot({
    path: join(evidenceDirectory, "webgl-warm-home.png"),
    animations: "disabled",
  });

  const baselineResources = firstHome.resources;
  await verifyHeapSupport();
  report.webgl.heap.retainedSamples = [];
  await sampleRetainedHeap("warm-home-before-travel");
  await webglPage.evaluate(() => window.__growingWorldFrameProbe.start());
  for (let cycle = 1; cycle <= cycleCount; cycle++) {
    const outboundTravel = await travelTo(webglPage, outerX);
    const outbound = await waitForCompletedFormations(webglPage);
    const outboundSelector = await webglPage.evaluate(
      (target) =>
        window.formationResidencyFixture.expectedAt(target, "outer-visible-00"),
      outerX,
    );
    assertWebGLState(outbound, { ...outboundSelector, targetX: outerX });
    const outboundHeap = await readCDPMetrics();

    const returnTravel = await travelTo(webglPage, homeX);
    const returned = await waitForFullResidents(webglPage);
    const returnSelector = await webglPage.evaluate(
      (target) =>
        window.formationResidencyFixture.expectedAt(target, "outer-visible-00"),
      homeX,
    );
    assertWebGLState(returned, { ...returnSelector, targetX: homeX });
    const returnHeap = await readCDPMetrics();
    const cycleResult = {
      cycle,
      outboundTravel,
      outer: summarizeWebGL(outbound, { ...outboundSelector, targetX: outerX }),
      outerHeap: outboundHeap?.jsHeapUsedBytes ?? null,
      returnTravel,
      homeReentry: summarizeWebGL(returned, {
        ...returnSelector,
        targetX: homeX,
      }),
      homeHeap: returnHeap?.jsHeapUsedBytes ?? null,
      noFormationReplayOnReturn: returned.activeParticleTransitionCount === 0,
    };
    report.cycles.push(cycleResult);
    report.webgl.cycles.push({
      cycle,
      outerResources: outbound.resources,
      homeResources: returned.resources,
    });
    for (const [phase, sample] of [
      ["outer", outboundHeap],
      ["home", returnHeap],
    ])
      if (sample) report.webgl.heap.samples.push({ cycle, phase, ...sample });
    if (cycle === cycleCount)
      await webglPage.screenshot({
        path: join(evidenceDirectory, "webgl-final-home-reentry.png"),
        animations: "disabled",
      });
  }
  const frameIntervals = await webglPage.evaluate(() =>
    window.__growingWorldFrameProbe.stop(),
  );
  report.webgl.frameIntervals = summarizeTimings(
    frameIntervals,
    "milliseconds between requestAnimationFrame callbacks",
  );
  await sampleRetainedHeap("final-home-after-travel");
  const allResourceSamples = [
    ...report.cycles.flatMap((cycle) => [cycle.outer, cycle.homeReentry]),
  ];
  report.webgl.resourceStability = assertResourceBound(
    allResourceSamples,
    baselineResources,
  );
  report.webgl.warmBaselineResources = baselineResources;
  assert.equal(report.cycles.length, cycleCount);
  assert.ok(report.cycles.every((cycle) => cycle.noFormationReplayOnReturn));
  assert.ok(report.webgl.frameIntervals.sampleCount > 100);
  report.webgl.settledLatency = await measureSettledLatency(webglPage);
  report.webgl.navigationCommits = await measureNavigationCommits(webglPage);

  const softwareContext = await browserContext(origin, {
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  const softwarePage = trackPage(await softwareContext.newPage());
  await softwarePage.goto(`${origin}/?renderer=software&entities=160`, {
    waitUntil: "domcontentloaded",
  });
  await softwarePage.waitForFunction(
    () => window.formationResidencyFixture?.ready(),
    undefined,
    { timeout: 90000 },
  );
  await softwarePage.evaluate(() =>
    window.formationResidencyFixture.resetPaint(),
  );
  await softwarePage.evaluate(
    ({ target, id }) => {
      window.formationResidencyFixture.select(id);
      window.formationResidencyFixture.focus(target);
    },
    { target: outerX, id: selectedId },
  );
  const softwareOuter = await waitForSoftwareReview(softwarePage, outerX);
  report.software = {
    renderer: "direct SoftwareWorld canvas path",
    entityCount: entityCount,
    outer: summarizeSoftware(
      softwareOuter.review,
      softwareOuter.selector,
      softwareOuter.paint,
      outerX,
    ),
  };
  assertSoftwareReady(
    softwareOuter.review,
    softwareOuter.selector,
    softwareOuter.paint,
    outerX,
  );
  await softwarePage.screenshot({
    path: join(evidenceDirectory, "software-outer-review-ready.png"),
    animations: "disabled",
  });

  await softwarePage.evaluate((target) => {
    window.formationResidencyFixture.resetPaint();
    window.formationResidencyFixture.focus(target);
  }, homeX);
  const softwareHome = await waitForSoftwareReview(softwarePage, homeX);
  report.software.homeReentry = summarizeSoftware(
    softwareHome.review,
    softwareHome.selector,
    softwareHome.paint,
    homeX,
  );
  assertSoftwareReady(
    softwareHome.review,
    softwareHome.selector,
    softwareHome.paint,
    homeX,
  );

  assert.deepEqual(report.externalRequests, []);
  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(report.consoleErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  report.stack = error instanceof Error ? error.stack : undefined;
  process.exitCode = 1;
} finally {
  for (const context of contexts.reverse())
    await context.close().catch(() => {});
  await cdp?.detach().catch(() => {});
  await browser?.close().catch(() => {});
  if (server) await new Promise((resolve) => server.close(resolve));
  await rm(temporaryDirectory, { recursive: true, force: true });
  report.evidenceDirectory = evidenceDirectory.replace(`${repoRoot}/`, "");
  await mkdir(evidenceDirectory, { recursive: true });
  await writeFile(
    join(evidenceDirectory, "report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  await writeFile(
    join(evidenceDirectory, "README.md"),
    `# Growing world runtime probe\n\n` +
      `Result: **${report.passed ? "passed" : "incomplete/failed"}**. This no-model-call fixture appended 40 entities to the existing 120-entity scene, then measured six outer-cluster travel and home reentry cycles in the shared WebGL World and checked the direct software canvas path.\n\n` +
      `Provider calls: 0. External requests: ${report.externalRequests.length}. Ready entities: ${report.entities}. Full formation cap: ${report.residentCap}.\n\n` +
      `The report records the active WebGL renderer, scene and resource counts, frame-interval percentiles, settled navigation and draw timing, and CDP JS heap samples when available. See [report.json](./report.json) and the screenshots.\n`,
  );
  console.log(
    JSON.stringify({
      passed: report.passed,
      evidence: report.evidenceDirectory,
      cycles: report.cycles.length,
      renderer: report.webgl?.renderer,
      frameIntervals: report.webgl?.frameIntervals ?? null,
      resourceStability: report.webgl?.resourceStability ?? null,
      navigationCommits: report.webgl?.navigationCommits
        ? {
            commits: report.webgl.navigationCommits.commits,
            renders: report.webgl.navigationCommits.renders,
            pointerMoves: report.webgl.navigationCommits.pointerMoves,
            formationRenderReduction:
              report.webgl.navigationCommits.formationRenderReduction,
          }
        : null,
      heapSupported: report.webgl?.heap?.supported ?? false,
      softwareReady:
        report.software?.homeReentry?.review?.transitionSettled ?? false,
      externalRequests: report.externalRequests.length,
      pageErrors: report.pageErrors.length,
      ...(report.error ? { error: report.error } : {}),
    }),
  );
}
