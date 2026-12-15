#!/usr/bin/env node
// Browser checks for map-grade editor navigation in the full app: the camera
// follows construction, the descent lands on the unobscured canvas, Edit and
// Play never move (and stay on screen at 320 px), Frame flies, and typing in
// the composer does not re-render the world.
//
// Generation is deterministic and intercepted: no provider or model calls.
// Run against a local `next dev` server started with provider variables
// blanked (component render counts need unminified names), for example:
//   OPENAI_API_KEY= OPENROUTER_API_KEY= OPENROUTER_API_KEY_FREE= \
//   OPENROUTER_TEST_KEY= FREE_GENERATION_PROVIDER= \
//   BETTER_AUTH_URL=http://127.0.0.1:3661 npx next dev -p 3661
//   TEST_URL=http://127.0.0.1:3661 node scripts/verify-follow-construction-browser.mjs [OUT_DIR]
// ONLY=toolbar,follow,followup,flight,typing and VIEWPORTS=desktop,phone,small
// select lanes; GPU=1 uses the host GPU instead of SwiftShader.
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const appUrl = process.env.TEST_URL ?? "http://127.0.0.1:3661";
const appOrigin = new URL(appUrl).origin;
const outputDirectory = resolve(
  process.argv[2] ??
    join(tmpdir(), `orbsie-follow-construction-${Date.now()}`),
);
const only = (
  process.env.ONLY ?? "toolbar,follow,followup,flight,typing"
).split(",");
const viewportNames = (process.env.VIEWPORTS ?? "desktop,phone,small").split(
  ",",
);
await mkdir(outputDirectory, { recursive: true });

/** Acceptance bounds from the WP10 brief. */
const limits = {
  /** A new seed's projected bounds reach the safe rect within this time. */
  seedInSafeMs: 1000,
  /** Descent's final origin offset from the safe center (fraction of size). */
  descentCenterError: 0.05,
  /** Largest camera step at build completion, in spring steps. */
  completionSpringSteps: 1,
  /** Edit and Play may move this much (CSS px) between modes. */
  toolbarShiftPx: 0.5,
};
const springOmega = 16;
const flagshipPrompt =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.";

const blockedApi = [
  /^\/api\/generate\/review/,
  /^\/api\/generate\/campaign/,
  /^\/api\/chatgpt\//,
  /^\/api\/provider-session/,
  /^\/api\/publish/,
  /^\/api\/models/,
  /^\/api\/generation-diagnostics/,
  /^\/api\/waitlist/,
  /^\/api\/auth\/sign-/,
  /^\/api\/trial\/reset-recent/,
];
const blockedWrites = [
  /^\/api\/projects/,
  /^\/api\/generation-runs/,
  /^\/api\/generated-models/,
  /^\/api\/orb-session/,
];

const frameBundle =
  (
    await build({
      entryPoints: ["src/lib/editor-frame-viewport.ts"],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "__followFrame",
      platform: "browser",
    })
  ).outputFiles[0].text + "\nwindow.__followFrame = __followFrame;\n";

// Runs in the page before the app: counts React renders by component name
// (a minimal DevTools hook), captures the R3F store, and samples the camera,
// the safe rect, watched boxes and the toolbar on every animation frame.
const pageProbe = () => {
  window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
  window.__orbsieFormationVisibilityProbe = {};
  const PERFORMED_WORK = 1;
  const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
  const renderers = new Map();
  const counter = {
    enabled: false,
    commits: {},
    renders: {},
    seen: {},
    // Per react-dom commit: did it render Orbsie (a keystroke) and World?
    shellCommits: 0,
    worldInShellCommits: 0,
    commitNames: null,
  };
  const nameOf = (fiber) => {
    const type = fiber.type;
    if (!type || typeof type === "string") return null;
    const name =
      type.displayName ||
      type.name ||
      type.render?.displayName ||
      type.render?.name ||
      type.type?.displayName ||
      type.type?.name;
    return name ? name.replace(/\d+$/, "") : null;
  };
  const count = (fiber) => {
    if (!COMPONENT_TAGS.has(fiber.tag)) return;
    const name = nameOf(fiber);
    if (!name) return;
    counter.seen[name] = true;
    counter.commitNames?.add(name);
    if (counter.enabled)
      counter.renders[name] = (counter.renders[name] ?? 0) + 1;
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
  const noop = () => {};
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers,
    supportsFiber: true,
    isDisabled: false,
    inject(internals) {
      const id = renderers.size + 1;
      renderers.set(id, internals);
      return id;
    },
    checkDCE: noop,
    onScheduleFiberRoot: noop,
    onCommitFiberUnmount: noop,
    onPostCommitFiberRoot: noop,
    setStrictMode: noop,
    on: noop,
    off: noop,
    emit: noop,
    sub: () => noop,
    getFiberRoots: () => new Set(),
    onCommitFiberRoot(id, root) {
      const name = renderers.get(id)?.rendererPackageName ?? String(id);
      if (name === "@react-three/fiber" && root.containerInfo?.getState)
        window.__followStore = root.containerInfo;
      if (counter.enabled)
        counter.commits[name] = (counter.commits[name] ?? 0) + 1;
      const current = root.current;
      counter.commitNames = new Set();
      if (current.alternate) updated(current, current.alternate);
      else mounted(current);
      if (counter.enabled && counter.commitNames.has("Orbsie")) {
        counter.shellCommits++;
        if (counter.commitNames.has("World")) counter.worldInShellCommits++;
      }
      counter.commitNames = null;
    },
  };
  window.__followCounter = {
    start() {
      counter.enabled = true;
      counter.commits = {};
      counter.renders = {};
      counter.shellCommits = 0;
      counter.worldInShellCommits = 0;
    },
    stop() {
      counter.enabled = false;
      return {
        commits: { ...counter.commits },
        renders: { ...counter.renders },
        shellCommits: counter.shellCommits,
        worldInShellCommits: counter.worldInShellCommits,
      };
    },
    seen: () => ({ ...counter.seen }),
  };
  const samples = [];
  window.__followSamples = samples;
  window.__followWatch = { boxes: window.__followBoxes ?? [], recording: false };
  const frameObject = (scene) => {
    let found;
    scene.traverse((object) => {
      if (!found && object.userData?.orbsieNavigationHit === true)
        found = object.parent?.parent;
    });
    return found;
  };
  const toolbarButton = (pattern) => {
    const button = [...document.querySelectorAll(".play-toolbar > button")].find(
      (candidate) => pattern.test(candidate.textContent.trim()),
    );
    if (!button) return null;
    const box = button.getBoundingClientRect();
    return [box.left, box.right, box.top, box.bottom];
  };
  const sample = () => {
    const watch = window.__followWatch;
    if (!watch.recording) return;
    const state = window.__followStore?.getState?.();
    if (!state) return;
    const { camera, scene } = state;
    camera.updateMatrixWorld();
    const frame = frameObject(scene);
    frame?.updateMatrixWorld();
    const Vector = camera.position.constructor;
    const origin = frame
      ? new Vector().setFromMatrixPosition(frame.matrixWorld)
      : new Vector();
    const project = (point) => {
      const vector = new Vector(point[0], point[1], point[2]);
      if (frame) vector.applyMatrix4(frame.matrixWorld);
      return vector.project(camera);
    };
    const host = document.querySelector(".orb-daybreak")?.parentElement;
    const safe = host
      ? window.__followFrame.measureEditorFrameViewport(host)
      : null;
    const boxes = watch.boxes.map(({ id, min, max }) => {
      const xs = [];
      const ys = [];
      let behind = false;
      for (const x of [min[0], max[0]])
        for (const y of [min[1], max[1]])
          for (const z of [min[2], max[2]]) {
            const point = project([x, y, z]);
            if (point.z > 1) behind = true;
            xs.push(point.x);
            ys.push(point.y);
          }
      return {
        id,
        left: Math.min(...xs),
        right: Math.max(...xs),
        bottom: Math.min(...ys),
        top: Math.max(...ys),
        behind,
      };
    });
    const originNdc = project([0, 0, 0]);
    const canvas = document.querySelector(".scene canvas");
    samples.push({
      t: performance.now(),
      clock: state.clock?.elapsedTime ?? null,
      camera: [
        camera.position.x - origin.x,
        camera.position.y - origin.y,
        camera.position.z - origin.z,
      ],
      safe: safe?.frameViewport ?? null,
      boxes,
      origin: [originNdc.x, originNdc.y],
      entities: Object.keys(window.__orbsieFormationVisibilityProbe ?? {}),
      building: !!document.querySelector(
        ".authoring-activity-message .pulse-orb",
      ),
      descentComplete: canvas?.dataset.descentComplete === "true",
      settled: canvas?.dataset.navigationSettled ?? null,
      edit: toolbarButton(/^Edit/),
      play: toolbarButton(/^Play/),
    });
  };
  const tick = () => {
    requestAnimationFrame(tick);
    try {
      sample();
    } catch (error) {
      window.__followTickError = String(error?.stack ?? error);
    }
  };
  requestAnimationFrame(tick);
};

const viewports = {
  desktop: { viewport: { width: 1280, height: 800 } },
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
  small: {
    viewport: { width: 320, height: 568 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
};

const report = {
  status: "failed",
  appUrl,
  limits,
  providerCalls: 0,
  lanes: {},
  failures: [],
};
const check = (lane, name, passed, detail) => {
  report.lanes[lane] ??= { checks: [] };
  report.lanes[lane].checks.push({ name, passed, detail });
  if (!passed) report.failures.push(`${lane}: ${name} (${JSON.stringify(detail)})`);
  console.log(`${passed ? "pass" : "FAIL"} ${lane}: ${name}`, JSON.stringify(detail));
};

const browser = await chromium.launch({
  headless: true,
  args:
    process.env.GPU === "1"
      ? ["--use-gl=angle", "--use-angle=vulkan", "--enable-gpu", "--ignore-gpu-blocklist"]
      : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});

async function setup(contextOptions, { stream, boxes = [] } = {}) {
  const run = { external: [], blocked: [], pageErrors: [], consoleErrors: [] };
  const context = await browser.newContext({
    serviceWorkers: "block",
    ...contextOptions,
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== appOrigin && !["127.0.0.1", "localhost"].includes(url.hostname)) {
      if (url.protocol === "http:" || url.protocol === "https:") {
        run.external.push(`${request.method()} ${url.origin}`);
        return route.abort();
      }
      return route.fallback();
    }
    const write = request.method() !== "GET" && request.method() !== "HEAD";
    if (
      url.pathname.startsWith("/api/") &&
      (blockedApi.some((pattern) => pattern.test(url.pathname)) ||
        (write && blockedWrites.some((pattern) => pattern.test(url.pathname))))
    ) {
      run.blocked.push(`${request.method()} ${url.pathname}`);
      return route.abort();
    }
    return route.fallback();
  });
  await installFixtureGeneration(context);
  // Registered later, so it takes precedence over the default fixture.
  if (stream)
    await context.route("**/api/generate", (route) =>
      route.continue({ url: stream }),
    );
  await context.addInitScript(frameBundle);
  await context.addInitScript((value) => (window.__followBoxes = value), boxes);
  await context.addInitScript(pageProbe);
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (error) => run.pageErrors.push(error.message.slice(0, 300)));
  page.on("console", (message) => {
    if (message.type() === "error") run.consoleErrors.push(message.text().slice(0, 300));
  });
  return { context, page, run };
}

async function createWorld(page, prompt, touch) {
  await page.goto(appUrl, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 180_000 });
  await page.waitForTimeout(1200);
  const input = page.locator("#prompt");
  await input.click();
  await input.fill(prompt);
  await page.evaluate(() => {
    window.__followSamples.length = 0;
    window.__followWatch.recording = true;
  });
  const create = page.getByRole("button", { name: "Create", exact: true });
  const at = await page.evaluate(() => performance.now());
  if (touch) await create.tap();
  else await create.click();
  return at;
}

async function waitBuilt(page) {
  await page.waitForFunction(
    () =>
      !document.querySelector(".authoring-activity-message .pulse-orb") &&
      !!document.querySelector(".play-toolbar") &&
      document.querySelector(".scene canvas")?.dataset.descentComplete === "true",
    undefined,
    { timeout: 180_000 },
  );
}

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

const safeCenter = (rect) => [
  (rect.left + rect.right) / 2,
  (rect.top + rect.bottom) / 2,
];
const originError = (sample) => {
  if (!sample?.safe) return null;
  const [x, y] = safeCenter(sample.safe);
  return [
    (sample.origin[0] - x) / (sample.safe.right - sample.safe.left),
    (sample.origin[1] - y) / (sample.safe.top - sample.safe.bottom),
  ].map((value) => +value.toFixed(4));
};
const insideSafe = (box, rect) =>
  rect &&
  box &&
  !box.behind &&
  box.right > rect.left &&
  box.left < rect.right &&
  box.top > rect.bottom &&
  box.bottom < rect.top;

// A slow build: a seed in front of the parcel, then one 30 m east and one
// 30 m west, over about ten seconds. A follow-up request adds one far away.
function seedStreamServer() {
  const entity = (id, position) => ({
    id,
    label: id,
    position,
    scale: [1.4, 1.4, 1.4],
    color: "#8fb866",
    behavior: { type: "static" },
    stage: "seed",
  });
  const initial = [
    [400, { type: "reserve_entity", entity: entity("seed-near", [0, 0, 8]) }],
    [800, { type: "set_geometry", id: "seed-near", geometry: { kind: "rock", detail: "coarse" } }],
    [900, { type: "set_geometry", id: "seed-near", geometry: { kind: "rock", detail: "refined" } }],
    [3000, { type: "reserve_entity", entity: entity("seed-east", [30, 0, 0]) }],
    [800, { type: "set_geometry", id: "seed-east", geometry: { kind: "tree", detail: "coarse" } }],
    [900, { type: "set_geometry", id: "seed-east", geometry: { kind: "tree", detail: "refined" } }],
    [1000, { type: "reserve_entity", entity: entity("seed-west", [-30, 0, 0]) }],
    [800, { type: "set_geometry", id: "seed-west", geometry: { kind: "tree", detail: "coarse" } }],
    [900, { type: "set_geometry", id: "seed-west", geometry: { kind: "tree", detail: "refined" } }],
    [600, { type: "commit_revision", message: "Your three seeds are planted." }],
  ];
  const followUp = [
    [300, { type: "reserve_entity", entity: entity("seed-far", [90, 0, -70]) }],
    [700, { type: "set_geometry", id: "seed-far", geometry: { kind: "rock", detail: "refined" } }],
    [900, { type: "commit_revision", message: "Added a far rock." }],
  ];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    let existing = 0;
    try {
      existing = JSON.parse(body).project?.entities?.length ?? 0;
    } catch {}
    response.writeHead(200, {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store",
    });
    for (const [delay, command] of existing ? followUp : initial) {
      await new Promise((settle) => setTimeout(settle, delay));
      if (response.destroyed) break;
      response.write(JSON.stringify(command) + "\n");
    }
    response.end();
  });
  return new Promise((settle) =>
    server.listen(0, "127.0.0.1", () => {
      server.unref();
      settle(`http://127.0.0.1:${server.address().port}/api/generate`);
    }),
  );
}

try {
  if (only.includes("toolbar"))
    for (const name of viewportNames) {
      const lane = `toolbar-${name}`;
      const touch = Boolean(viewports[name].hasTouch);
      const { width } = viewports[name].viewport;
      const { context, page, run } = await setup(viewports[name]);
      await createWorld(page, flagshipPrompt, touch);
      await waitBuilt(page);
      await page.waitForTimeout(1000);
      const press = (locator) => (touch ? locator.tap() : locator.click());
      const mark = (label) =>
        page.evaluate((label) => window.__followSamples.push({ mark: label }), label);
      await mark("edit");
      await page.waitForTimeout(600);
      await mark("play");
      await press(page.locator(".play-toolbar > button", { hasText: /^Play/ }));
      await page.waitForTimeout(1500);
      await mark("edit-again");
      await press(page.locator(".play-toolbar > button", { hasText: /^Edit/ }));
      await page.waitForTimeout(1000);
      const samples = await page.evaluate(() => window.__followSamples);
      const phases = {};
      let phase = "descent+build";
      for (const sample of samples) {
        if (sample.mark) {
          phase = sample.mark;
          continue;
        }
        if (!sample.play || !sample.edit) continue;
        phases[phase] ??= { play: new Set(), edit: new Set(), offscreen: 0, frames: 0 };
        const entry = phases[phase];
        entry.frames++;
        entry.play.add(sample.play[0].toFixed(1));
        entry.edit.add(sample.edit[0].toFixed(1));
        if (
          sample.edit[0] < 0 ||
          sample.play[0] < 0 ||
          sample.edit[1] > width ||
          sample.play[1] > width
        )
          entry.offscreen++;
      }
      const summary = Object.fromEntries(
        Object.entries(phases).map(([key, value]) => [
          key,
          { play: [...value.play], edit: [...value.edit], offscreenFrames: value.offscreen, frames: value.frames },
        ]),
      );
      const allPlay = [...new Set(Object.values(summary).flatMap((value) => value.play))].map(Number);
      const allEdit = [...new Set(Object.values(summary).flatMap((value) => value.edit))].map(Number);
      check(lane, "Edit and Play were sampled in descent, edit and play", ["descent+build", "edit", "play", "edit-again"].every((key) => summary[key]?.frames > 0), summary);
      check(lane, "Play x is identical in every mode", Math.max(...allPlay) - Math.min(...allPlay) <= limits.toolbarShiftPx, allPlay);
      check(lane, "Edit x is identical in every mode", Math.max(...allEdit) - Math.min(...allEdit) <= limits.toolbarShiftPx, allEdit);
      check(lane, "Edit and Play stay fully on screen", Object.values(summary).every((value) => value.offscreenFrames === 0), Object.fromEntries(Object.entries(summary).map(([key, value]) => [key, value.offscreenFrames])));
      if (touch) {
        const sizes = await page.evaluate(() =>
          [...document.querySelectorAll(".play-toolbar > button, .editor-camera-controls > button, .workspace-heading .back-button")].map((button) => {
            const box = button.getBoundingClientRect();
            return [button.getAttribute("aria-label") ?? button.textContent.trim(), Math.round(box.width), Math.round(box.height)];
          }),
        );
        check(lane, "touch targets are at least 44 px", sizes.every(([, w, h]) => w >= 44 && h >= 44), sizes);
      }
      const layout = await page.evaluate(() => {
        const rect = (element) => {
          if (!element) return null;
          const box = element.getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
        };
        const heading = document.querySelector(".workspace-heading");
        return {
          camera: rect(document.querySelector(".editor-camera-controls")),
          // The compass is laid out while hidden, so its resting box is known.
          compass: rect(document.querySelector(".editor-camera-compass")),
          toolbar: rect(document.querySelector(".play-toolbar")),
          heading: [...(heading?.children ?? [])].map(rect),
          title: heading?.querySelector("h2")?.textContent ?? "",
        };
      });
      const overlaps = (a, b) =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const inside = (a, b) =>
        a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
      const { camera, compass, toolbar } = layout;
      check(lane, "camera controls are on screen in edit mode", Boolean(camera) && camera.left >= 0 && camera.right <= width, camera);
      check(
        lane,
        "camera controls, compass, heading and toolbar do not overlap",
        Boolean(camera && compass && toolbar) &&
          compass.top >= toolbar.bottom &&
          compass.left >= 0 &&
          compass.right <= width &&
          (inside(camera, toolbar) || !overlaps(camera, toolbar)) &&
          layout.heading.every((box) => box && !overlaps(box, camera) && !overlaps(box, toolbar)),
        layout,
      );
      await page.screenshot({ path: join(outputDirectory, `${lane}.png`) });
      check(lane, "no page errors or external requests", !run.pageErrors.length && !run.external.length, { pageErrors: run.pageErrors, external: run.external });
      report.lanes[lane].summary = summary;
      await context.close();
    }

  for (const name of viewportNames.filter((value) => value !== "small")) {
    if (!only.includes("follow") && !only.includes("followup")) break;
    const lane = `follow-${name}`;
    const touch = Boolean(viewports[name].hasTouch);
    const stream = await seedStreamServer();
    const { context, page, run } = await setup(viewports[name], {
      stream,
      boxes: [
        { id: "seed-near", min: [-0.7, 0, 7.3], max: [0.7, 1.4, 8.7] },
        { id: "seed-east", min: [29.3, 0, -0.7], max: [30.7, 1.4, 0.7] },
        { id: "seed-west", min: [-30.7, 0, -0.7], max: [-29.3, 1.4, 0.7] },
      ],
    });
    const submitAt = await createWorld(page, "Plant three seeds for a camera follow test", touch);
    await waitBuilt(page);
    await page.waitForTimeout(2500);
    const samples = (await page.evaluate(() => window.__followSamples)).filter((sample) => !sample.mark);
    const relative = (sample) => sample.t - submitAt;
    if (only.includes("follow")) {
      const seeds = {};
      for (const id of ["seed-near", "seed-east", "seed-west"]) {
        const appear = samples.find((sample) => sample.entities.includes(id));
        const seen = appear && samples.find((sample) => sample.t >= appear.t && insideSafe(sample.boxes.find((box) => box.id === id), sample.safe));
        seeds[id] = {
          appearMs: appear ? Math.round(relative(appear)) : null,
          inSafeAfterMs: appear && seen ? Math.round(seen.t - appear.t) : null,
        };
      }
      check(lane, `each seed enters the safe rect within ${limits.seedInSafeMs} ms`, Object.values(seeds).every((seed) => seed.inSafeAfterMs !== null && seed.inSafeAfterMs <= limits.seedInSafeMs), seeds);
      // The descent's final frame: the first sample once its progress is 1.
      const descentEnd = samples.find((sample) => sample.descentComplete);
      const descentError = originError(descentEnd);
      check(lane, `descent's final origin is within ${limits.descentCenterError * 100}% of the safe center`, Boolean(descentError) && descentError.every((value) => Math.abs(value) <= limits.descentCenterError), { tMs: descentEnd && Math.round(relative(descentEnd)), originError: descentError, safe: descentEnd?.safe });
      // No slide after landing: until the next seed arrives, the camera keeps
      // the descent's final pose (or only zooms out for the near seed).
      const timeline = [];
      for (let second = 0; second <= 14; second++) {
        const sample = samples.find((value) => relative(value) >= second * 1000);
        if (sample) timeline.push([second, originError(sample), +Math.hypot(...sample.camera).toFixed(1)]);
      }
      const completeIndex = samples.findIndex((sample, index) => index > 0 && samples[index - 1].building && !sample.building);
      const around = completeIndex >= 0 ? samples.slice(Math.max(1, completeIndex - 10), completeIndex + 150) : [];
      const totalMove = around.length ? distance(around[0].camera, around.at(-1).camera) : 0;
      // A critically damped spring's fastest step over dt is omega/e·dt of
      // the move; a jump at completion would exceed it.
      const stepRatio = Math.max(
        0,
        ...around.slice(1).map((sample, index) => {
          const previous = around[index];
          const dt = sample.clock !== null && previous.clock !== null ? sample.clock - previous.clock : (sample.t - previous.t) / 1000;
          if (dt <= 0 || totalMove <= 1e-3) return 0;
          return distance(sample.camera, previous.camera) / ((springOmega / Math.E) * dt * totalMove);
        }),
      );
      check(lane, "no camera step at build completion exceeds one spring step", completeIndex >= 0 && stepRatio <= limits.completionSpringSteps, { totalMove: +totalMove.toFixed(2), maxStepOverSpringStep: +stepRatio.toFixed(2) });
      report.lanes[lane].timeline = timeline;
      report.lanes[lane].finalOriginError = originError(samples.at(-1));
      await page.screenshot({ path: join(outputDirectory, `${lane}.png`) });
    }
    if (only.includes("followup")) {
      // The user takes the view, then asks for an addition far away: a
      // follow-up build must not move the camera.
      const zoomIn = page.locator('.editor-camera-controls button[aria-label^="Zoom in"]');
      if (touch) await zoomIn.tap();
      else await zoomIn.click();
      await page.waitForFunction(() => document.querySelector(".scene canvas")?.dataset.navigationSettled === "true");
      await page.waitForTimeout(400);
      await page.evaluate(() => (window.__followSamples.length = 0));
      await page.waitForTimeout(200);
      const input = page.locator("#prompt");
      await input.fill("Add a rock far away to the north east");
      await input.evaluate((element) => element.form.requestSubmit());
      await page.waitForFunction(() => !!document.querySelector(".authoring-activity-message .pulse-orb"), undefined, { timeout: 30_000 }).catch(() => {});
      await page.waitForFunction(() => !document.querySelector(".authoring-activity-message .pulse-orb"), undefined, { timeout: 60_000 });
      await page.waitForTimeout(1500);
      const followUp = (await page.evaluate(() => window.__followSamples)).filter((sample) => !sample.mark);
      const first = followUp[0];
      const largest = Math.max(0, ...followUp.map((sample) => distance(sample.camera, first.camera)));
      check(`followup-${name}`, "a follow-up build keeps the user's view", followUp.length > 10 && largest < 1e-3 && followUp.some((sample) => sample.building), { frames: followUp.length, largestMove: +largest.toFixed(4), sawBuilding: followUp.some((sample) => sample.building) });
    }
    check(lane, "no page errors or external requests", !run.pageErrors.length && !run.external.length, { pageErrors: run.pageErrors, external: run.external });
    await context.close();
  }

  if (only.includes("flight"))
    for (const reduced of [false, true]) {
      const lane = `flight-${reduced ? "reduced" : "normal"}`;
      const entity = (id, label, position) => ({ id, label, position, scale: [2, 2, 2], color: "#a1f0d7", behavior: { type: "static" }, stage: "seed" });
      const commands = [
        { type: "reserve_entity", entity: entity("home-marker", "Home marker", [0, 1, 0]) },
        { type: "set_geometry", id: "home-marker", geometry: { kind: "platform", detail: "refined" } },
        { type: "reserve_entity", entity: entity("far-marker", "Far marker", [12000, 1, 0]) },
        { type: "set_geometry", id: "far-marker", geometry: { kind: "platform", detail: "refined" } },
        { type: "commit_revision", message: "Placed two markers 12 km apart." },
      ];
      const server = createServer(async (request, response) => {
        for await (const _ of request);
        response.writeHead(200, { "Content-Type": "application/x-ndjson" });
        for (const command of commands) {
          await new Promise((settle) => setTimeout(settle, 150));
          response.write(JSON.stringify(command) + "\n");
        }
        response.end();
      });
      await new Promise((settle) => server.listen(0, "127.0.0.1", settle));
      server.unref();
      const { context, page, run } = await setup(
        { ...viewports.desktop, reducedMotion: reduced ? "reduce" : "no-preference" },
        { stream: `http://127.0.0.1:${server.address().port}/api/generate` },
      );
      await createWorld(page, "Two markers twelve kilometres apart", false);
      await waitBuilt(page);
      await page.waitForTimeout(2000);
      const select = async (label) => {
        const finder = page.getByRole("button", { name: "Show objects", exact: true });
        if (await finder.isVisible()) await finder.click();
        await page.getByRole("button", { name: new RegExp(`^${label}`) }).first().click();
        await page.waitForTimeout(300);
      };
      await select("Home marker");
      await page.getByRole("button", { name: "Frame selected object" }).click();
      await page.waitForFunction(() => document.querySelector(".scene canvas")?.dataset.navigationSettled === "true", undefined, { timeout: 20_000 });
      await page.waitForTimeout(500);
      await select("Far marker");
      await page.evaluate(() => (window.__followSamples.length = 0));
      const clickAt = await page.evaluate(() => performance.now());
      await page.getByRole("button", { name: "Frame selected object" }).click();
      await page.waitForTimeout(reduced ? 800 : 2500);
      const samples = (await page.evaluate(() => window.__followSamples)).filter((sample) => !sample.mark && sample.t >= clickAt);
      const end = samples.at(-1);
      const firstChange = samples.findIndex((sample, index) => index > 0 && distance(sample.camera, samples[index - 1].camera) > 1e-3);
      const settledIndex = samples.findIndex((sample, index) => index >= firstChange && distance(sample.camera, end.camera) < 1e-2);
      const fiveSampled = [0.1, 0.3, 0.5, 0.7, 0.9].map((fraction) => {
        const index = Math.min(samples.length - 1, Math.round(firstChange + fraction * Math.max(0, settledIndex - firstChange)));
        return samples[index].camera.map((value) => +value.toFixed(1));
      });
      const detail = {
        frames: samples.length,
        framesFromFirstChangeToFinal: settledIndex - firstChange,
        travelled: +distance(samples[0].camera, end.camera).toFixed(1),
        fiveSampled,
        peakHeight: Math.round(Math.max(...samples.map((sample) => sample.camera[1]))),
      };
      check(lane, "the frame command moved the camera", firstChange >= 0 && detail.travelled > 1000, detail);
      if (reduced)
        check(lane, "reduced motion reaches the destination in one frame", settledIndex === firstChange, detail);
      else
        check(lane, "5 sampled frames show distinct intermediate poses", new Set(fiveSampled.map((pose) => pose.join(","))).size === 5, detail);
      check(lane, "no page errors or external requests", !run.pageErrors.length && !run.external.length, { pageErrors: run.pageErrors, external: run.external });
      await context.close();
    }

  if (only.includes("typing"))
    for (const name of viewportNames.filter((value) => value !== "small")) {
      const lane = `typing-${name}`;
      const touch = Boolean(viewports[name].hasTouch);
      const { context, page, run } = await setup(viewports[name]);
      await createWorld(page, flagshipPrompt, touch);
      await waitBuilt(page);
      await page.waitForTimeout(1500);
      const seen = await page.evaluate(() => window.__followCounter.seen());
      if (!seen.Scene || !seen.World) {
        check(lane, "component names are available (run against next dev)", false, Object.keys(seen).slice(0, 20));
        await context.close();
        continue;
      }
      const input = page.locator("#prompt");
      if (touch) await input.tap();
      else await input.click();
      // Measure typing, not the build settling: wait until World and Scene
      // have not rendered for 1.5 s (formations finishing, the end-of-build
      // frame and its visibility refresh all render the scene on their own).
      let quietAfterMs = null;
      for (let attempt = 0; attempt < 12; attempt++) {
        await page.evaluate(() => window.__followCounter.start());
        await page.waitForTimeout(1500);
        const { renders } = await page.evaluate(() => window.__followCounter.stop());
        if (!renders.World && !renders.Scene) {
          quietAfterMs = attempt * 1500;
          break;
        }
      }
      check(lane, "the world is quiet before typing", quietAfterMs !== null, { quietAfterMs });
      const readDpr = () =>
        page.evaluate(() => window.__followStore?.getState?.().viewport.dpr ?? null);
      const dprBefore = await readDpr();
      const typingStart = Date.now();
      await page.evaluate(() => window.__followCounter.start());
      await input.pressSequentially("make the pond bigger", { delay: 40 });
      await page.waitForTimeout(400);
      const typing = await page.evaluate(() => window.__followCounter.stop());
      const dprAfter = await readDpr();
      // An equal window right after typing shows renders that would have
      // happened anyway (for example adaptive resolution on a slow host).
      await page.evaluate(() => window.__followCounter.start());
      await page.waitForTimeout(Date.now() - typingStart);
      const ambient = await page.evaluate(() => window.__followCounter.stop());
      const typed = (await input.inputValue()).length;
      const detail = {
        typed,
        keystrokeCommits: typing.shellCommits,
        worldInKeystrokeCommits: typing.worldInShellCommits,
        World: typing.renders.World ?? 0,
        Scene: typing.renders.Scene ?? 0,
        Formation: typing.renders.Formation ?? 0,
        ambientWorld: ambient.renders.World ?? 0,
        ambientScene: ambient.renders.Scene ?? 0,
        dpr: [dprBefore, dprAfter],
      };
      // Keystrokes reach the scene only through World (its sole parent), so
      // World must never render in a keystroke's commit. Scene renders during
      // typing must have another cause: renders in the equal window after
      // typing, or adaptive resolution changing the render DPR (a slow host
      // reacting to frame time).
      check(
        lane,
        "typing 20 characters re-renders neither World nor Scene",
        typed === 20 &&
          detail.keystrokeCommits > 0 &&
          detail.worldInKeystrokeCommits === 0 &&
          (detail.Scene === 0 ||
            detail.ambientScene + detail.ambientWorld > 0 ||
            dprBefore !== dprAfter),
        detail,
      );
      check(lane, "no page errors or external requests", !run.pageErrors.length && !run.external.length, { pageErrors: run.pageErrors, external: run.external });
      await context.close();
    }
  report.status = report.failures.length ? "failed" : "passed";
} catch (error) {
  report.fatal = String(error?.stack ?? error);
  report.failures.push(report.fatal);
  console.error(error);
} finally {
  await writeFile(join(outputDirectory, "report.json"), JSON.stringify(report, null, 2));
  await browser.close();
  console.log(`${report.status}: ${report.failures.length} failure(s); report in ${outputDirectory}`);
  process.exitCode = report.failures.length ? 1 : 0;
}
