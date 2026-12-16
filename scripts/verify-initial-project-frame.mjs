import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";

// Usage: node scripts/verify-initial-project-frame.mjs [EVIDENCE_DIRECTORY]
// Without a directory it rewrites the committed evidence set below; give a
// new directory for routine runs so the checkout stays clean.
const output = resolve(
  process.argv[2] ?? "docs/evidence/initial-project-framing-failure-20260924",
);
const reviewFailure =
  "Scene saved, but review could not finish. Your world is safe.";
const reviewTreeColor = "#d43f6f";
const fixture = `
import { createRoot } from "react-dom/client";
import World from "./src/components/world";
import { useOrb } from "./src/lib/store";
import { blankProject } from "./src/lib/protocol";
import { parcelTransitionController } from "./src/lib/parcel-transition";
import { _roots } from "@react-three/fiber";

const savedProject = {
  ...blankProject(),
  id: "saved-small-project",
  title: "Saved small subject",
  revision: 1,
  entities: [{
    id: "tiny-subject",
    label: "Tiny subject",
    position: [0, 0, 0],
    scale: [0.1, 0.1, 0.1],
    color: "#f0ac52",
    stage: "ready",
    geometry: { kind: "rock", detail: "coarse" },
  }],
};
// The editor starts empty, at the default camera. (A world that is already
// open when the editor mounts is framed at once; see mountOpenSaved.)
useOrb.setState({
  project: { ...blankProject(), id: "empty-before-open" },
  phase: "editing",
  playing: false,
  building: false,
  error: "",
  generationRecovery: undefined,
});
let root = createRoot(document.getElementById("root")!);
root.render(<World />);

(window as any).initialProjectFrameFixture = {
  ready: () => {
    const canvas = document.querySelector("canvas");
    return Boolean(canvas && _roots.get(canvas)?.store.getState().camera);
  },
  state() {
    const state = useOrb.getState();
    return {
      projectId: state.project.id,
      revision: state.project.revision,
      entityCount: state.project.entities.length,
      entityStages: state.project.entities.map((entity) => entity.stage),
      entityGeometryKinds: state.project.entities.map(
        (entity) => entity.geometry?.kind ?? null,
      ),
      entityScales: state.project.entities.map((entity) => entity.scale),
      entityColors: state.project.entities.map((entity) => entity.color),
      phase: state.phase,
      building: state.building,
      playing: state.playing,
      error: state.error,
      generationRecoveryProjectId: state.generationRecovery?.projectId ?? null,
    };
  },
  async openSaved() {
    useOrb.setState({
      project: blankProject(),
      phase: "landing",
      playing: false,
      building: false,
      error: "",
      generationRecovery: undefined,
    });
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    return useOrb.getState().load(savedProject);
  },
  mountOpenSaved() {
    // As on a reload: the saved world is open before the editor mounts.
    root.unmount();
    useOrb.setState({
      project: savedProject,
      phase: "editing",
      playing: false,
      building: false,
      error: "",
      generationRecovery: undefined,
    });
    root = createRoot(document.getElementById("root")!);
    root.render(<World />);
  },
  enterLanding() {
    const project = blankProject();
    useOrb.getState().set({
      project,
      phase: "landing",
      playing: false,
      building: false,
      error: "",
      generationErrorCode: undefined,
      generationRecovery: undefined,
    });
    return this.state();
  },
  startEmptyBuild() {
    const previous = useOrb.getState().project;
    const project = {
      ...blankProject(),
      title: "A tiny orange rock",
      messages: [{ role: "user" as const, text: "Create a tiny orange rock." }],
    };
    useOrb.setState({
      project,
      phase: "descending",
      playing: false,
      building: true,
      error: "",
      generationErrorCode: undefined,
      generationRecovery: undefined,
    });
    return { previousProjectId: previous.id, ...this.state() };
  },
  commitProceduralTreeForReview() {
    const current = useOrb.getState().project;
    const project = {
      ...current,
      revision: 1,
      entities: [{
        id: "review-tree",
        label: "Review fixture tree",
        position: [0, 0, 0] as [number, number, number],
        scale: [0.65, 0.65, 0.65] as [number, number, number],
        color: ${JSON.stringify(reviewTreeColor)},
        stage: "ready" as const,
        geometry: { kind: "tree" as const, detail: "refined" as const },
      }],
    };
    useOrb.setState({ project });
    return this.state();
  },
  settleReviewFailure() {
    useOrb.getState().set({
      phase: "editing",
      building: false,
      error: ${JSON.stringify(reviewFailure)},
      generationErrorCode: undefined,
      generationRecovery: undefined,
    });
    return this.state();
  },
  camera() {
    const label = document.querySelector('[aria-label^="Zoom in, currently"]');
    const canvas = document.querySelector("canvas");
    const state = canvas ? _roots.get(canvas)?.store.getState() : undefined;
    return {
      zoomLabel: label?.getAttribute("aria-label") ?? null,
      position: state?.camera.position.toArray() ?? null,
    };
  },
  transition() {
    const { progress, settled, target } = parcelTransitionController.snapshot;
    return { progress, settled, target };
  },
};
`;

const { outputFiles } = await build({
  stdin: {
    contents: fixture,
    resolveDir: process.cwd(),
    sourcefile: "initial-project-frame-fixture.tsx",
    loader: "tsx",
  },
  bundle: true,
  platform: "browser",
  format: "esm",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  write: false,
});
const bundle = outputFiles[0].contents;
const landingArt = resolve("public/landing-art");
const server = createServer(async (request, response) => {
  const path = new URL(request.url ?? "/", "http://fixture.test").pathname;
  const art = path.startsWith("/landing-art/")
    ? resolve("public", `.${decodeURIComponent(path)}`)
    : undefined;
  if (art?.startsWith(`${landingArt}${sep}`) && art.endsWith(".webp")) {
    // The randomly chosen landing orb theme may load its compact art.
    try {
      const body = await readFile(art);
      response.setHeader("Content-Type", "image/webp");
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end();
    }
  } else if (request.url === "/fixture.js") {
    response.setHeader("Content-Type", "text/javascript");
    response.end(bundle);
  } else if (request.url === "/") {
    response.setHeader("Content-Type", "text/html");
    response.end(
      '<!doctype html><title>Saved project framing fixture</title><style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:#07100f}canvas{display:block;width:100%;height:100%}</style><div id="root"></div><script type="module" src="/fixture.js"></script>',
    );
  } else {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});

const origin = `http://127.0.0.1:${server.address().port}`;
const errors = [];
const externalRequests = [];
const networkFailures = [];
const httpErrors = [];
const apiRequests = [];
let browser;
try {
  await mkdir(output, { recursive: true });
  browser = await chromium.launch({
    args: [
      "--no-sandbox",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: "block",
  });
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin)
      return route.continue();
    externalRequests.push(route.request().url());
    return route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname.startsWith("/api/"))
      apiRequests.push(`${request.method()} ${url.pathname}`);
  });
  page.on("requestfailed", (request) => {
    networkFailures.push({
      url: request.url(),
      error: request.failure()?.errorText ?? "unknown",
    });
  });
  page.on("response", (response) => {
    if (response.status() >= 400)
      httpErrors.push({ url: response.url(), status: response.status() });
  });
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text().slice(0, 500));
  });
  await page.goto(origin);
  await expect
    .poll(() => page.evaluate(() => window.initialProjectFrameFixture?.ready()))
    .toBe(true);
  await expect
    .poll(() =>
      page
        .locator('[aria-label^="Zoom in, currently"]')
        .getAttribute("aria-label"),
    )
    .toBe("Zoom in, currently 100%");
  const savedBefore = await page.evaluate(() =>
    window.initialProjectFrameFixture.camera(),
  );
  await page.screenshot({
    path: resolve(output, "saved-project-before-open.png"),
  });

  assert.equal(
    await page.evaluate(() => window.initialProjectFrameFixture.openSaved()),
    true,
  );
  await expect
    .poll(() =>
      page
        .locator('[aria-label^="Zoom in, currently"]')
        .getAttribute("aria-label"),
    )
    .not.toBe("Zoom in, currently 100%");
  await page.waitForTimeout(700);
  const savedAfter = await page.evaluate(() =>
    window.initialProjectFrameFixture.camera(),
  );
  const savedState = await page.evaluate(() =>
    window.initialProjectFrameFixture.state(),
  );
  await page.screenshot({
    path: resolve(output, "saved-project-after-open.png"),
  });

  assert.notEqual(savedAfter.zoomLabel, savedBefore.zoomLabel);
  assert.ok(savedBefore.position && savedAfter.position);
  assert.equal(savedState.phase, "editing");
  assert.equal(savedState.entityCount, 1);
  assert.deepEqual(savedState.entityGeometryKinds, ["rock"]);
  assert.deepEqual(savedState.entityScales, [[0.1, 0.1, 0.1]]);
  assert.deepEqual(savedState.entityColors, ["#f0ac52"]);

  // A reload mounts the editor on the saved world that is already open. It
  // frames that world exactly as opening it from the planet does.
  await page.evaluate(() => window.initialProjectFrameFixture.mountOpenSaved());
  await expect
    .poll(() => page.evaluate(() => window.initialProjectFrameFixture?.ready()))
    .toBe(true);
  await expect
    .poll(() =>
      page
        .locator('[aria-label^="Zoom in, currently"]')
        .getAttribute("aria-label"),
    )
    .toBe(savedAfter.zoomLabel);
  await expect(
    page.locator('canvas[data-navigation-settled="true"]'),
  ).toHaveCount(1);
  const mountedOpen = await page.evaluate(() =>
    window.initialProjectFrameFixture.camera(),
  );
  await page.screenshot({
    path: resolve(output, "saved-project-mounted-open.png"),
  });
  assert.ok(mountedOpen.position);
  const mountedOffset = Math.hypot(
    ...mountedOpen.position.map(
      (value, index) => value - savedAfter.position[index],
    ),
  );
  assert.ok(
    mountedOffset < 0.01,
    `the reloaded world should frame like the opened one (${mountedOffset})`,
  );

  const landing = await page.evaluate(() =>
    window.initialProjectFrameFixture.enterLanding(),
  );
  assert.equal(landing.phase, "landing");
  assert.equal(landing.building, false);
  assert.equal(landing.entityCount, 0);
  await page.waitForTimeout(250);
  await page.screenshot({ path: resolve(output, "lifecycle-landing.png") });

  const build = await page.evaluate(() =>
    window.initialProjectFrameFixture.startEmptyBuild(),
  );
  assert.notEqual(build.projectId, landing.projectId);
  assert.equal(build.phase, "descending");
  assert.equal(build.building, true);
  assert.equal(build.entityCount, 0);
  await page.waitForTimeout(250);
  await page.screenshot({ path: resolve(output, "lifecycle-building.png") });

  const committed = await page.evaluate(() =>
    window.initialProjectFrameFixture.commitProceduralTreeForReview(),
  );
  assert.equal(committed.projectId, build.projectId);
  assert.equal(committed.revision, 1);
  assert.deepEqual(committed.entityStages, ["ready"]);
  assert.deepEqual(committed.entityGeometryKinds, ["tree"]);
  assert.deepEqual(committed.entityScales, [[0.65, 0.65, 0.65]]);
  assert.deepEqual(committed.entityColors, [reviewTreeColor]);
  assert.equal(committed.phase, "descending");
  assert.equal(committed.building, true);
  await page.waitForTimeout(250);
  await page.screenshot({
    path: resolve(output, "lifecycle-committed-under-review.png"),
  });

  const reviewFailureState = await page.evaluate(() =>
    window.initialProjectFrameFixture.settleReviewFailure(),
  );
  assert.equal(reviewFailureState.projectId, build.projectId);
  assert.equal(reviewFailureState.phase, "editing");
  assert.equal(reviewFailureState.building, false);
  assert.equal(reviewFailureState.playing, false);
  assert.equal(reviewFailureState.error, reviewFailure);
  assert.equal(reviewFailureState.generationRecoveryProjectId, null);
  assert.deepEqual(reviewFailureState.entityStages, ["ready"]);
  assert.deepEqual(reviewFailureState.entityGeometryKinds, ["tree"]);
  assert.deepEqual(reviewFailureState.entityScales, [[0.65, 0.65, 0.65]]);
  assert.deepEqual(reviewFailureState.entityColors, [reviewTreeColor]);
  await expect
    .poll(() =>
      page
        .locator('[aria-label^="Zoom in, currently"]')
        .getAttribute("aria-label"),
    )
    .not.toBe("Zoom in, currently 100%");
  await expect
    .poll(
      () =>
        page.evaluate(
          () => window.initialProjectFrameFixture.transition().settled,
        ),
      { timeout: 10000 },
    )
    .toBe(true);
  // The end-of-build frame eases in; sample the camera once it arrives.
  await expect(
    page.locator('canvas[data-navigation-settled="true"]'),
  ).toHaveCount(1);
  await page.evaluate(
    () =>
      new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))),
  );
  const reviewFailureCamera = await page.evaluate(() =>
    window.initialProjectFrameFixture.camera(),
  );
  const reviewFailureTransition = await page.evaluate(() =>
    window.initialProjectFrameFixture.transition(),
  );
  await page.screenshot({
    path: resolve(output, "lifecycle-review-error.png"),
  });

  const cameraDistance = (from, to) =>
    Math.hypot(...from.map((value, index) => value - to[index]));
  assert.ok(savedBefore.position && reviewFailureCamera.position);
  assert.notEqual(reviewFailureCamera.zoomLabel, savedBefore.zoomLabel);
  assert.ok(
    cameraDistance(savedBefore.position, reviewFailureCamera.position) > 0.5,
    "settled failed review should move the default camera to the committed object",
  );
  assert.ok(
    Number.parseInt(
      reviewFailureCamera.zoomLabel?.match(/(\d+)%/)?.[1] ?? "0",
      10,
    ) > 100,
    "the committed small object should be legible at a zoom greater than the default",
  );

  assert.deepEqual(errors, []);
  assert.deepEqual(networkFailures, []);
  assert.deepEqual(httpErrors, []);
  assert.deepEqual(apiRequests, []);
  assert.deepEqual(externalRequests, []);
  await writeFile(
    resolve(output, "report.json"),
    `${JSON.stringify(
      {
        status: "passed",
        sourceCommit: "0fa9b2c",
        scope:
          "World renderer keeps the saved tiny-rock framing baseline and exercises a deterministic initial-build lifecycle through a committed roughly 2 m procedural tree and settled review failure",
        fixture: {
          kind: "deterministic lifecycle state fixture",
          liveProviderResponse: false,
          simulatedHttp502: false,
          reviewFailureUiState: reviewFailure,
        },
        visualEvidence: {
          object: "procedural tree",
          approximateHeightMeters: 2,
          scale: [0.65, 0.65, 0.65],
          color: reviewTreeColor,
          claim:
            "The settled screenshot shows this fixture tree clearly after the saved-but-review-failed state. This result does not establish legibility for arbitrary generated scenes.",
        },
        providerCalls: 0,
        apiRequests,
        externalRequests,
        networkFailures,
        httpErrors,
        errors,
        scenarios: {
          savedProjectOpen: {
            phase: savedState.phase,
            entityCount: savedState.entityCount,
            entityGeometryKinds: savedState.entityGeometryKinds,
            entityScales: savedState.entityScales,
            entityColors: savedState.entityColors,
            zoomChanged: savedAfter.zoomLabel !== savedBefore.zoomLabel,
            before: savedBefore,
            after: savedAfter,
          },
          savedProjectMountedOpen: {
            camera: mountedOpen,
            framedLikeOpen: mountedOffset < 0.01,
          },
          initialBuildReviewFailure: {
            landing: {
              phase: landing.phase,
              building: landing.building,
              entityCount: landing.entityCount,
            },
            build: {
              newProjectId: build.projectId !== landing.projectId,
              phase: build.phase,
              building: build.building,
              entityCount: build.entityCount,
            },
            committedUnderReview: {
              sameProjectId: committed.projectId === build.projectId,
              revision: committed.revision,
              entityStages: committed.entityStages,
              entityGeometryKinds: committed.entityGeometryKinds,
              entityScales: committed.entityScales,
              entityColors: committed.entityColors,
              phase: committed.phase,
              building: committed.building,
            },
            settledReviewFailure: {
              sameProjectId: reviewFailureState.projectId === build.projectId,
              phase: reviewFailureState.phase,
              building: reviewFailureState.building,
              playing: reviewFailureState.playing,
              error: reviewFailureState.error,
              generationRecoveryPresent:
                reviewFailureState.generationRecoveryProjectId !== null,
              entityStages: reviewFailureState.entityStages,
              entityGeometryKinds: reviewFailureState.entityGeometryKinds,
              entityScales: reviewFailureState.entityScales,
              entityColors: reviewFailureState.entityColors,
              transition: reviewFailureTransition,
              camera: reviewFailureCamera,
              movedFromDefaultCamera:
                cameraDistance(
                  savedBefore.position,
                  reviewFailureCamera.position,
                ) > 0.5,
              zoomedPastDefault:
                Number.parseInt(
                  reviewFailureCamera.zoomLabel?.match(/(\d+)%/)?.[1] ?? "0",
                  10,
                ) > 100,
            },
          },
        },
        screenshots: [
          "saved-project-before-open.png",
          "saved-project-after-open.png",
          "saved-project-mounted-open.png",
          "lifecycle-landing.png",
          "lifecycle-building.png",
          "lifecycle-committed-under-review.png",
          "lifecycle-review-error.png",
        ],
      },
      null,
      2,
    )}\n`,
  );
  console.log("Initial-build review-failure camera framing fixture passed.");
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
