import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { strFromU8, unzipSync } from "fflate";
import { PerspectiveCamera, Vector3 } from "three";
import sharp from "sharp";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const [archivePath, output] = process.argv.slice(2);
if (!archivePath || !output || process.argv.length !== 4)
  throw Error(
    "Usage: node scripts/measure-live-courier-framing.mjs <courier-model-world.zip> <new evidence directory>",
  );

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const archive = await readFile(archivePath);
const archiveSha256 = sha256(archive);
assert.equal(
  archiveSha256,
  "3dac74ba82c9139587a3def42cf762f01d89b64c2f8581b649b80d3be4cb090f",
);
const files = unzipSync(archive);
const archiveRuntimeSha256 = sha256(files["runtime.js"]);
const candidateDirectory = process.env.ORBSIE_COURIER_CANDIDATE_PLAYER;
if (candidateDirectory) {
  for (const name of ["runtime.js", "runtime.css"])
    files[name] = await readFile(join(candidateDirectory, name));
}
const project = JSON.parse(strFromU8(files["project.json"]));
assert.equal(project.revision, 11);
const boxCorners = project.entities.map((entity) => {
  const { geometry, position, scale } = entity;
  assert.equal(entity.parentId, undefined);
  assert.equal(entity.rotation, undefined);
  assert.equal(
    sha256(files[`models/generated/${geometry.model.sha256}.glb`]),
    geometry.model.sha256,
  );
  const { min, max } = geometry.model.bounds;
  const points = [min[0], max[0]].flatMap((x) =>
    [min[1], max[1]].flatMap((y) =>
      [min[2], max[2]].map((z) =>
        [x, y, z].map((point, axis) => position[axis] + point * scale[axis]),
      ),
    ),
  );
  return { id: entity.id, points };
});

const allPoints = boxCorners.flatMap(({ points }) => points);
const min = [0, 1, 2].map((i) =>
  Math.min(...allPoints.map((point) => point[i])),
);
const max = [0, 1, 2].map((i) =>
  Math.max(...allPoints.map((point) => point[i])),
);
const center = min.map((point, i) => (point + max[i]) / 2);
const viewport = { width: 1280, height: 840 };
const report = {
  status: "running",
  archiveSha256,
  archiveRuntimeSha256,
  measuredRuntimeSha256: sha256(files["runtime.js"]),
  projectId: project.id,
  revision: project.revision,
  authoredCamera: project.environment.artDirection.camera,
  savedIntent: project.authoring.plan.intent,
  savedProgress: project.authoring.progress.status,
  viewport,
  motionPreference: "reduce",
  worldBounds: { min, max },
  bundledGlbsVerified: boxCorners.length,
  externalRequests: 0,
  pageErrors: 0,
  samples: [],
};

const editor = await build({
  stdin: {
    sourcefile: "courier-framing-fixture.tsx",
    resolveDir: process.cwd(),
    loader: "tsx",
    contents: `
      import { createRoot } from "react-dom/client";
      import { set } from "idb-keyval";
      import World from "./src/components/world";
      import { generatedModelStorageKey, readGeneratedModel } from "./src/lib/generated-models";
      import { useOrb } from "./src/lib/store";

      createRoot(document.getElementById("root")).render(<World />);
      window.openExactCourier = async () => {
        const project = await (await fetch("/project.json")).json();
        await Promise.all(project.entities.map(async ({ geometry }) => {
          const metadata = geometry.model;
          const response = await fetch("/models/generated/" + metadata.sha256 + ".glb");
          const glb = new Uint8Array(await response.arrayBuffer());
          await set(generatedModelStorageKey(metadata.sha256), { metadata, glb });
          await readGeneratedModel(metadata.sha256);
        }));
        return useOrb.getState().load(project, false);
      };
    `,
  },
  bundle: true,
  platform: "browser",
  format: "esm",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  outfile: "editor-fixture.js",
  write: false,
});
const fixtureHtml =
  '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/editor-fixture.css"><style>html,body,#root{width:100%;height:100%;margin:0;position:relative;overflow:hidden}</style><div id="root"></div><script type="module" src="/editor-fixture.js"></script>';
const globals = await readFile("src/app/globals.css");
const fixtureAssets = {
  "editor-fixture": fixtureHtml,
  "editor-fixture.js": editor.outputFiles.find(({ path }) =>
    path.endsWith(".js"),
  ).contents,
  "editor-fixture.css": Buffer.concat([
    globals,
    ...editor.outputFiles
      .filter(({ path }) => path.endsWith(".css"))
      .map(({ contents }) => contents),
  ]),
  "player/generated-geometry-worker.js": files["generated-geometry-worker.js"],
};
const types = {
  css: "text/css",
  glb: "model/gltf-binary",
  html: "text/html",
  js: "text/javascript",
  json: "application/json",
  wasm: "application/wasm",
};
const server = createServer((request, response) => {
  const path =
    new URL(request.url, "http://127.0.0.1").pathname.slice(1) || "index.html";
  const source = Object.hasOwn(fixtureAssets, path) ? fixtureAssets : files;
  if (request.method !== "GET" || !Object.hasOwn(source, path))
    return response.writeHead(404).end();
  response.setHeader(
    "Content-Type",
    path === "editor-fixture"
      ? "text/html"
      : (types[path.split(".").at(-1)] ?? "application/octet-stream"),
  );
  return response.end(source[path]);
});

function projectBounds(cameraView, canvas, points) {
  const camera = new PerspectiveCamera(43, canvas.width / canvas.height);
  camera.position.set(...cameraView.position);
  camera.lookAt(
    camera.position.clone().add(new Vector3(...cameraView.forward)),
  );
  camera.updateMatrixWorld();
  const projections = points.map((point) => {
    const p = new Vector3(...point).project(camera);
    return [
      canvas.x + ((1 + p.x) * canvas.width) / 2,
      canvas.y + ((1 - p.y) * canvas.height) / 2,
    ];
  });
  const [left, top] = [0, 1].map((i) =>
    Math.round(Math.min(...projections.map((point) => point[i]))),
  );
  const [right, bottom] = [0, 1].map((i) =>
    Math.round(Math.max(...projections.map((point) => point[i]))),
  );
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

async function visibleColorBounds(image, bounds) {
  const { left, top, width, height } = bounds;
  const pixels = await sharp(image)
    .extract({ left, top, width, height })
    .removeAlpha()
    .raw()
    .toBuffer();
  let minX = width,
    minY = height,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 3;
      const [r, g, b] = [
        pixels[offset],
        pixels[offset + 1],
        pixels[offset + 2],
      ];
      // Gold courier and purple plinth, excluding the blue-gray ground/shadow.
      if (!((b > g + 30 && r > g + 10) || (r > b + 28 && g > b + 14))) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  assert.ok(
    maxX >= minX && maxY >= minY,
    "The screenshot has no courier or plinth color samples.",
  );
  return {
    left: left + minX,
    top: top + minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

async function measure(page, name) {
  await page.waitForFunction(
    ({ projectId, revision, total }) => {
      const data = window.__orbsieSceneReviewFixture?.webgl?.read();
      return (
        data?.projectId === projectId &&
        data.renderedRevision === revision &&
        data.transitionSettled &&
        data.readyAssetIds.length === total
      );
    },
    {
      projectId: project.id,
      revision: project.revision,
      total: boxCorners.length,
    },
    { timeout: 25_000 },
  );
  const data = await page.evaluate(async () => {
    const source = window.__orbsieSceneReviewFixture.webgl;
    const state = source.read();
    const capture = await source.capture({
      projectId: state.projectId,
      revision: state.revision,
      renderer: "webgl",
      timeoutMs: 6000,
    });
    const canvas = document
      .querySelector("canvas")
      .getBoundingClientRect()
      .toJSON();
    return {
      canvas,
      state,
      camera: capture.cameraView,
      player: window.__ORBSIE_GAMEPLAY_READ__?.()?.player.position,
    };
  });
  const distanceToSubjectPlane = data.camera.forward.reduce(
    (sum, value, i) => sum + value * (center[i] - data.camera.position[i]),
    0,
  );
  const sample = {
    name,
    camera: data.camera,
    subjectDepthMeters: Number(distanceToSubjectPlane.toFixed(3)),
    followDistanceMeters: data.player
      ? Number(
          Math.hypot(
            ...data.player.map((point, i) => point - data.camera.position[i]),
          ).toFixed(3),
        )
      : undefined,
    canvas: { width: data.canvas.width, height: data.canvas.height },
    assetState: data.state,
    displayBoundsPx: projectBounds(data.camera, data.canvas, allPoints),
    entityBoundsPx: Object.fromEntries(
      boxCorners.map(({ id, points }) => [
        id,
        projectBounds(data.camera, data.canvas, points),
      ]),
    ),
  };
  const image = await page.screenshot({
    path: join(output, `${name}.png`),
    timeout: 15_000,
  });
  sample.visibleColorBoundsPx = await visibleColorBounds(
    image,
    sample.displayBoundsPx,
  );
  report.samples.push(sample);
  return sample;
}

async function navigateCamera(page, name) {
  const zoom = page.getByRole("button", { name: /^Zoom in,/ });
  const before = await zoom.getAttribute("aria-label");
  await page.getByRole("button", { name }).click();
  await expect(zoom).not.toHaveAttribute("aria-label", before);
  // The button label commits before the GPU uses the updated camera pose.
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
}

async function checkInspection(page, initial, naming) {
  assert.equal(initial.subjectDepthMeters, 4);
  assert.ok(initial.visibleColorBoundsPx.width >= 300);
  await navigateCamera(page, /^Zoom out,/);
  const zoomedOut = await measure(page, naming.zoom);
  assert.ok(zoomedOut.subjectDepthMeters > initial.subjectDepthMeters);
  assert.ok(
    zoomedOut.visibleColorBoundsPx.width < initial.visibleColorBoundsPx.width,
  );
  await page.waitForTimeout(600);
  await expect(
    page.getByRole("button", { name: "Zoom in, currently 480%" }),
  ).toBeVisible();
  await navigateCamera(page, "Frame content");
  const framed = await measure(page, naming.frame);
  assert.deepEqual(framed.visibleColorBoundsPx, initial.visibleColorBoundsPx);
  assert.equal(framed.subjectDepthMeters, initial.subjectDepthMeters);
  assert.deepEqual(framed.camera.forward, initial.camera.forward);
}

await mkdir(output, { mode: 0o700 });
let browser;
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  report.chromium = browser.version();
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin)
      return route.continue();
    report.externalRequests++;
    return route.abort();
  });
  await context.addInitScript(() => {
    window.__orbsieSceneReviewFixture = {};
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
  });
  const player = await context.newPage();
  player.on("pageerror", () => {
    report.pageErrors++;
  });
  await player.goto(origin);
  await expect(player.locator("main[data-ready=true]")).toBeVisible({
    timeout: 25_000,
  });
  // Players since wave 7 open on a start card; Play starts the game.
  await startStandalonePlay(player, { card: "auto" });
  const initial = await measure(player, "01-standalone-rendered");
  await player.waitForTimeout(3000);
  const settled = await measure(player, "02-standalone-after-wait");
  report.standaloneFrameControls = await player
    .getByRole("button", { name: /Frame content|Frame selected|Fit world/i })
    .count();
  if (candidateDirectory) {
    assert.equal(report.standaloneFrameControls, 1);
    assert.equal(initial.followDistanceMeters, undefined);
    await expect(
      player.getByRole("region", { name: "Model view" }),
    ).toBeVisible();
    await expect(player.getByRole("button", { name: /Restart/ })).toHaveCount(
      0,
    );
    await checkInspection(player, settled, {
      zoom: "03-standalone-zoomed-out",
      frame: "04-standalone-reframed",
    });
  } else {
    await player.mouse.move(638, 410);
    await player.mouse.wheel(0, -500);
    await player.waitForTimeout(500);
    const afterWheel = await measure(player, "03-standalone-after-wheel");
    report.standaloneStable = [settled, afterWheel].every(
      ({ displayBoundsPx }) =>
        Math.abs(displayBoundsPx.width - initial.displayBoundsPx.width) <= 2,
    );
    assert.equal(report.standaloneFrameControls, 0);
    assert.equal(report.standaloneStable, true);
  }
  await player.close();

  const editorPage = await context.newPage();
  editorPage.on("pageerror", () => {
    report.pageErrors++;
  });
  await editorPage.goto(`${origin}/editor-fixture`);
  await editorPage.waitForFunction(
    () => typeof window.openExactCourier === "function",
  );
  assert.equal(
    await editorPage.evaluate(() => window.openExactCourier()),
    true,
  );
  const editorInitial = await measure(editorPage, "04-editor-initial");
  if (candidateDirectory) {
    await checkInspection(editorPage, editorInitial, {
      zoom: "05-editor-zoomed-out",
      frame: "06-editor-reframed",
    });
  } else {
    await navigateCamera(editorPage, "Frame content");
    const editorFramed = await measure(editorPage, "05-editor-frame-content");
    report.editorFrameWidthRatio = Number(
      (
        editorFramed.displayBoundsPx.width / editorInitial.displayBoundsPx.width
      ).toFixed(2),
    );
    assert.ok(report.editorFrameWidthRatio > 3);
  }
  assert.equal(report.pageErrors, 0);
  assert.equal(report.externalRequests, 0);
  report.status = "measured";
} catch (error) {
  report.status = "failed";
  report.error = error.message;
  process.exitCode = 1;
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  await writeFile(
    join(output, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      status: report.status,
      samples: report.samples.map(
        ({ name, subjectDepthMeters, displayBoundsPx, entityBoundsPx }) => ({
          name,
          subjectDepthMeters,
          display: displayBoundsPx.width,
          courier: entityBoundsPx.courier.width,
        }),
      ),
      editorFrameWidthRatio: report.editorFrameWidthRatio,
      error: report.error,
    }),
  );
}
