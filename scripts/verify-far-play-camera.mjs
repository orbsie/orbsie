#!/usr/bin/env node
// Deterministic browser fixture verifying editor Play camera entry, edit-camera
// preservation on return, user camera play semantics, and parity with standalone
// player scale for a world spanning nearby props to a far spawn at [1600, 0.42, -15].
// No live provider calls.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { build } from "esbuild";
import sharp from "sharp";
import { chromium, expect } from "@playwright/test";

const measureOnly = process.argv.includes("--measure-only");
const spawn = [1600, 0.42, -15];
const mastColor = "#e52b70";

const fixture = `
import { createRoot } from "react-dom/client";
import World from "./src/components/world";
import { useOrb } from "./src/lib/store";
import { blankProject, type Project } from "./src/lib/protocol";
import { WORLD_NAVIGATION_PLAY_MIN_DISTANCE } from "./src/lib/world-navigation";
import { captureSceneReview } from "./src/lib/scene-review-capture";
import { parcelTransitionController } from "./src/lib/parcel-transition";
import { _roots } from "@react-three/fiber";

const farWorldProject: Project = {
  ...blankProject(),
  id: "far-play-camera-fixture",
  title: "Far Harbor Play Camera Fixture",
  revision: 1,
  environment: {
    sky: "#8bc2d8",
    ground: "#8db87c",
    water: "#4c96b8",
  },
  entities: [
    {
      id: "near-cairn",
      label: "Near origin cairn",
      position: [0, 0, 0],
      scale: [1.5, 1.5, 1.5],
      color: "#8e968c",
      stage: "ready",
      behavior: { type: "static" },
      geometry: { kind: "rock", detail: "refined" },
    },
    {
      id: "near-post",
      label: "Near origin post",
      position: [-8, 0, 6],
      scale: [1.2, 2.2, 1.2],
      color: "#8f7a62",
      stage: "ready",
      behavior: { type: "static" },
      geometry: { kind: "platform", detail: "refined" },
    },
    {
      id: "far-deck",
      label: "Far harbor deck",
      position: [1600, 0, -15],
      scale: [6, 0.4, 6],
      color: "#7f694e",
      stage: "ready",
      behavior: { type: "static" },
      geometry: { kind: "platform", detail: "refined" },
    },
    {
      id: "far-mast",
      label: "Far signal mast",
      position: [1600, 0.2, -17.5],
      scale: [0.6, 4.2, 0.6],
      color: ${JSON.stringify(mastColor)},
      stage: "ready",
      behavior: { type: "static" },
      geometry: { kind: "platform", detail: "refined" },
    },
    {
      id: "far-beacon",
      label: "Far signal crystal",
      position: [1603.2, 0.9, -15],
      scale: [0.8, 0.8, 0.8],
      color: "#52f0c8",
      stage: "ready",
      behavior: { type: "collect" },
      geometry: { kind: "crystal", detail: "refined" },
    },
  ],
  game: {
    version: 1,
    spawn: [1600, 0.42, -15],
    instructions: "Reach the far harbor signal.",
    variables: [],
    rules: [],
  },
};

const mode = new URLSearchParams(window.location.search).get("mode") ?? "editor";
if (mode === "standalone") {
  useOrb.setState({
    project: farWorldProject,
    phase: "editing",
    playing: true,
    readOnly: true,
    building: false,
    error: "",
    generationRecovery: undefined,
  });
} else {
  useOrb.setState({
    project: blankProject(),
    phase: "landing",
    playing: false,
    readOnly: false,
    building: false,
    error: "",
    generationRecovery: undefined,
  });
}

createRoot(document.getElementById("root")!).render(
  mode === "standalone" ? (
    <World initialNavigationDistance={WORLD_NAVIGATION_PLAY_MIN_DISTANCE} />
  ) : (
    <World />
  ),
);

(window as any).farPlayFixture = {
  ready: () => {
    const canvas = document.querySelector("canvas");
    return Boolean(canvas && _roots.get(canvas)?.store.getState().camera);
  },
  async openFarWorld() {
    useOrb.getState().load(farWorldProject, false);
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    return useOrb.getState().project.id;
  },
  setPlaying(playing: boolean) {
    useOrb.getState().set({ playing, selected: undefined });
    return useOrb.getState().playing;
  },
  async readCamera() {
    const label = document.querySelector('[aria-label^="Zoom in, currently"]');
    const compass = document.querySelector('[aria-label^="Reset north"]');
    const state = useOrb.getState();
    const capture = await captureSceneReview({
      projectId: state.project.id,
      revision: state.project.revision,
      renderer: "webgl",
      timeoutMs: 5000,
    });
    const position = capture.cameraView?.position ?? null;
    const distanceToSpawn = position
      ? Math.hypot(
          position[0] - ${spawn[0]},
          position[1] - ${spawn[1]},
          position[2] - ${spawn[2]},
        )
      : null;
    return {
      playing: state.playing,
      zoomLabel: label?.getAttribute("aria-label") ?? null,
      compassLabel: compass?.getAttribute("aria-label") ?? null,
      position,
      forward: capture.cameraView?.forward ?? null,
      distanceToSpawn,
      settled: parcelTransitionController.snapshot.settled,
    };
  },
};
`;

const { outputFiles } = await build({
  stdin: {
    contents: fixture,
    resolveDir: process.cwd(),
    sourcefile: "far-play-camera-fixture.tsx",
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

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/fixture.js") {
    response.setHeader("Content-Type", "text/javascript");
    response.end(bundle);
  } else if (url.pathname === "/") {
    response.setHeader("Content-Type", "text/html");
    response.end(
      '<!doctype html><title>Far play camera fixture</title><style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:#07100f}canvas{display:block;width:100%;height:100%}.world-navigation-controls{position:fixed;top:12px;right:12px;z-index:10;display:flex;gap:6px}.bar{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);width:640px;height:120px;pointer-events:none}</style><div id="root"></div><div class="bar" aria-hidden="true"></div><script type="module" src="/fixture.js"></script>',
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

async function countMastPixels(page) {
  const bytes = await page.locator("canvas").first().screenshot();
  const { data, info } = await sharp(bytes)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let count = 0;
  for (let index = 0; index < data.length; index += info.channels) {
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    // High-saturation magenta/crimson mast (#e52b70) well separated from blue sky and green ground.
    if (r > 130 && r - g > 60 && b > 50 && r > b) count++;
  }
  return count;
}

async function waitFrames(page, count = 6) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let remaining = n;
        const step = () => {
          if (--remaining <= 0) resolve(undefined);
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

const origin = `http://127.0.0.1:${server.address().port}`;
const errors = [];
let browser;
try {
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
    return route.abort();
  });

  // 1. Standalone ZIP baseline (initialNavigationDistance = WORLD_NAVIGATION_PLAY_MIN_DISTANCE)
  const standalonePage = await context.newPage();
  standalonePage.on("pageerror", (error) => errors.push(error.message));
  await standalonePage.goto(`${origin}/?mode=standalone`);
  await expect
    .poll(() => standalonePage.evaluate(() => window.farPlayFixture?.ready()))
    .toBe(true);
  await waitFrames(standalonePage, 10);
  const standalonePlay = await standalonePage.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );
  const standaloneMastPixels = await countMastPixels(standalonePage);
  await standalonePage.close();

  // 2. Editor journey: open world -> 0.8% overview -> Play -> Return to edit -> user camera semantics
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/?mode=editor`);
  await expect
    .poll(() => page.evaluate(() => window.farPlayFixture?.ready()))
    .toBe(true);
  await page.evaluate(() => window.farPlayFixture.openFarWorld());
  await expect
    .poll(() =>
      page
        .locator('[aria-label^="Zoom in, currently"]')
        .getAttribute("aria-label"),
    )
    .toMatch(/0\.\d%|1\.\d%/);
  await waitFrames(page, 10);
  const editorOverview = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );

  // Enter Play directly from the automatic overview
  await page.evaluate(() => window.farPlayFixture.setPlaying(true));
  await waitFrames(page, 10);
  const editorPlayFromOverview = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );
  const editorPlayMastPixels = await countMastPixels(page);

  // Return to Edit and check edit camera preservation
  await page.evaluate(() => window.farPlayFixture.setPlaying(false));
  await waitFrames(page, 10);
  const editorAfterReturn = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );

  // Rotate camera in Edit mode without zooming, then enter Play
  const canvas = page.locator("canvas").first();
  const box = await canvas.boundingBox();
  assert(box, "canvas bounding box exists");
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.5, {
    steps: 6,
  });
  await page.mouse.up({ button: "right" });
  await waitFrames(page, 6);
  const editorRotatedOverview = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );
  await page.evaluate(() => window.farPlayFixture.setPlaying(true));
  await waitFrames(page, 10);
  const editorPlayAfterRotate = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );
  await page.evaluate(() => window.farPlayFixture.setPlaying(false));
  await waitFrames(page, 6);
  const editorReturnAfterRotate = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );

  // Manually zoom in Edit mode (explicit user zoom), then enter Play and return
  await page.getByRole("button", { name: /^Zoom in, currently/ }).click();
  await waitFrames(page, 6);
  const editorUserZoomed = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );
  await page.evaluate(() => window.farPlayFixture.setPlaying(true));
  await waitFrames(page, 10);
  const editorPlayAfterUserZoom = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );
  await page.evaluate(() => window.farPlayFixture.setPlaying(false));
  await waitFrames(page, 6);
  const editorReturnAfterUserZoom = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );

  // Click Frame button again (overview), then enter Play and return
  await page.getByRole("button", { name: "Frame content" }).click();
  await waitFrames(page, 6);
  const editorManualFrame = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );
  await page.evaluate(() => window.farPlayFixture.setPlaying(true));
  await waitFrames(page, 10);
  const editorPlayAfterManualFrame = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );
  const editorPlayManualFrameMastPixels = await countMastPixels(page);
  await page.evaluate(() => window.farPlayFixture.setPlaying(false));
  await waitFrames(page, 6);
  const editorReturnAfterManualFrame = await page.evaluate(() =>
    window.farPlayFixture.readCamera(),
  );

  const report = {
    measureOnly,
    standalone: {
      distanceToSpawn: standalonePlay.distanceToSpawn,
      mastPixels: standaloneMastPixels,
      position: standalonePlay.position,
    },
    editorOverview: {
      zoomLabel: editorOverview.zoomLabel,
      position: editorOverview.position,
      distanceToSpawn: editorOverview.distanceToSpawn,
    },
    editorPlayFromOverview: {
      distanceToSpawn: editorPlayFromOverview.distanceToSpawn,
      mastPixels: editorPlayMastPixels,
      position: editorPlayFromOverview.position,
    },
    editorAfterReturn: {
      zoomLabel: editorAfterReturn.zoomLabel,
      position: editorAfterReturn.position,
    },
    editorRotatedOverview: {
      zoomLabel: editorRotatedOverview.zoomLabel,
      compassLabel: editorRotatedOverview.compassLabel,
      forward: editorRotatedOverview.forward,
    },
    editorPlayAfterRotate: {
      distanceToSpawn: editorPlayAfterRotate.distanceToSpawn,
      forward: editorPlayAfterRotate.forward,
    },
    editorReturnAfterRotate: {
      zoomLabel: editorReturnAfterRotate.zoomLabel,
      compassLabel: editorReturnAfterRotate.compassLabel,
    },
    editorUserZoomed: {
      zoomLabel: editorUserZoomed.zoomLabel,
      position: editorUserZoomed.position,
    },
    editorPlayAfterUserZoom: {
      distanceToSpawn: editorPlayAfterUserZoom.distanceToSpawn,
    },
    editorReturnAfterUserZoom: {
      zoomLabel: editorReturnAfterUserZoom.zoomLabel,
      position: editorReturnAfterUserZoom.position,
    },
    editorManualFrame: {
      zoomLabel: editorManualFrame.zoomLabel,
    },
    editorPlayAfterManualFrame: {
      distanceToSpawn: editorPlayAfterManualFrame.distanceToSpawn,
      mastPixels: editorPlayManualFrameMastPixels,
    },
    editorReturnAfterManualFrame: {
      zoomLabel: editorReturnAfterManualFrame.zoomLabel,
    },
    errors,
  };

  console.log(JSON.stringify(report, null, 2));

  if (!measureOnly) {
    assert.deepEqual(errors, []);
    // Standalone baseline is at ~12m with clearly visible mast.
    assert.ok(
      Math.abs(standalonePlay.distanceToSpawn - 12) < 0.25,
      `Expected standalone play distance ~12m, got ${standalonePlay.distanceToSpawn}`,
    );
    assert.ok(
      standaloneMastPixels >= 200,
      `Expected standalone mast pixels >= 200, got ${standaloneMastPixels}`,
    );

    // Editor opens at kilometer-scale overview (~0.8% - 1.0%).
    assert.ok(
      editorOverview.distanceToSpawn > 1000,
      `Expected editor overview > 1000m from spawn, got ${editorOverview.distanceToSpawn}`,
    );

    // Editor Play from overview matches standalone play scale and clearly renders the mast.
    assert.ok(
      Math.abs(
        editorPlayFromOverview.distanceToSpawn - standalonePlay.distanceToSpawn,
      ) < 0.25,
      `Expected editor Play distance (${editorPlayFromOverview.distanceToSpawn}) to match standalone (${standalonePlay.distanceToSpawn})`,
    );
    assert.ok(
      editorPlayMastPixels >= 200,
      `Expected editor Play mast pixels >= 200, got ${editorPlayMastPixels}`,
    );

    // Returning to Edit preserves the exact edit overview camera.
    assert.equal(editorAfterReturn.zoomLabel, editorOverview.zoomLabel);
    for (let i = 0; i < 3; i++) {
      assert.ok(
        Math.abs(editorAfterReturn.position[i] - editorOverview.position[i]) <
          0.01,
        `Expected edit camera axis ${i} preserved on return`,
      );
    }

    // Rotating in overview without zooming still enters Play at useful scale with the rotated heading.
    assert.notEqual(
      editorRotatedOverview.compassLabel,
      editorOverview.compassLabel,
    );
    assert.ok(
      Math.abs(editorPlayAfterRotate.distanceToSpawn - 12) < 0.25,
      `Expected rotated overview Play distance ~12m, got ${editorPlayAfterRotate.distanceToSpawn}`,
    );
    for (let i = 0; i < 3; i++) {
      assert.ok(
        Math.abs(
          editorPlayAfterRotate.forward[i] - editorRotatedOverview.forward[i],
        ) < 0.05,
        `Expected rotated heading preserved in Play on axis ${i}`,
      );
    }
    assert.equal(
      editorReturnAfterRotate.zoomLabel,
      editorRotatedOverview.zoomLabel,
    );
    assert.equal(
      editorReturnAfterRotate.compassLabel,
      editorRotatedOverview.compassLabel,
    );

    // Explicit user zoom in Edit mode is retained in Play and preserved on return.
    assert.notEqual(
      editorUserZoomed.zoomLabel,
      editorRotatedOverview.zoomLabel,
    );
    assert.ok(
      editorPlayAfterUserZoom.distanceToSpawn > 500,
      `Expected user-zoomed edit distance to be retained in Play, got ${editorPlayAfterUserZoom.distanceToSpawn}`,
    );
    assert.equal(
      editorReturnAfterUserZoom.zoomLabel,
      editorUserZoomed.zoomLabel,
    );

    // Clicking Frame returns to overview; entering Play again uses play scale and restores overview.
    assert.equal(editorManualFrame.zoomLabel, editorOverview.zoomLabel);
    assert.ok(
      Math.abs(editorPlayAfterManualFrame.distanceToSpawn - 12) < 0.25,
      `Expected Play after manual Frame distance ~12m, got ${editorPlayAfterManualFrame.distanceToSpawn}`,
    );
    assert.ok(
      editorPlayManualFrameMastPixels >= 200,
      `Expected mast pixels >= 200 after manual Frame -> Play, got ${editorPlayManualFrameMastPixels}`,
    );
    assert.equal(
      editorReturnAfterManualFrame.zoomLabel,
      editorManualFrame.zoomLabel,
    );
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
