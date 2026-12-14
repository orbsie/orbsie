import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import sharp from "sharp";
import { PerspectiveCamera, Vector3 } from "three";

const [snapshotPath, evidence] = process.argv.slice(2);
if (!snapshotPath || !evidence)
  throw Error("Provide the staged snapshot and a new evidence directory.");
const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
const staging = dirname(resolve(snapshotPath));
const files = await readdir(staging);
const modelPaths = Object.assign(
  {},
  ...(await Promise.all(
    files
      .filter((name) => /^(?:browser-.+|hero-.+)-paths\.json$/.test(name))
      .map(async (name) =>
        JSON.parse(await readFile(join(staging, name), "utf8")),
      ),
  )),
);
const scratch = await mkdtemp(join(tmpdir(), "orbsie-kit-player-"));
await mkdir(evidence);
const hash = (data) => createHash("sha256").update(data).digest("hex");
const resources = new Map();
const scenes = [];
const builder = {
  bundle: true,
  write: false,
  logLevel: "warning",
  alias: { "@": "./src" },
};
const report = {
  snapshot: snapshot.version,
  rendered: [],
  external: [],
  failures: [],
  providerRequests: 0,
};
let server;
let browser;

async function assetBytes(asset) {
  const candidatePaths = [
    modelPaths[asset.path],
    ...files
      .filter((name) => name.startsWith("review-approved"))
      .map((name) =>
        join(
          staging,
          name,
          asset.sourceId,
          "objects/catalog/v1/models/sha256",
          `${asset.sha256}.glb`,
        ),
      ),
  ].filter(Boolean);
  for (const path of candidatePaths) {
    try {
      const bytes = await readFile(path);
      if (bytes.length === asset.sizeBytes && hash(bytes) === asset.sha256)
        return bytes;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  throw Error(`No locally verified bytes for ${asset.id} (${asset.sha256}).`);
}

function add(path, mime, body) {
  resources.set(path, { mime, body });
}

async function storeOutput(outputs) {
  for (const { path, contents } of outputs)
    add(
      "/" + basename(path),
      path.endsWith(".css") ? "text/css" : "text/javascript",
      contents,
    );
}

const renderedHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Orbsie scene kit</title><link rel="stylesheet" href="/runtime.css"></head><body><div id="root"></div><script type="module" src="/runtime.js"></script></body></html>`;

async function frame(page) {
  return page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
}

async function observed(page, predicate, arg) {
  const handle = await page.waitForFunction(predicate, arg, {
    timeout: 20_000,
  });
  return handle.jsonValue();
}

async function captureCamera(page, project) {
  const captured = await page.evaluate(
    ({ projectId, revision }) =>
      window.__orbsieSceneReviewFixture.webgl.capture({
        projectId,
        revision,
        renderer: "webgl",
      }),
    { projectId: project.id, revision: project.revision },
  );
  assert.deepEqual(captured.readiness.pendingAssetIds, []);
  assert.deepEqual(captured.readiness.failedAssetIds, []);
  assert.equal(
    captured.readiness.readyAssetIds.length,
    project.entities.length,
  );
  return captured.cameraView;
}

async function screenPoint(page, project, position) {
  const view = await captureCamera(page, project);
  const bounds = await page.locator("canvas").first().boundingBox();
  assert(bounds && view);
  const camera = new PerspectiveCamera(
    43,
    bounds.width / bounds.height,
    0.1,
    1000,
  );
  camera.position.set(...view.position);
  camera.lookAt(
    new Vector3(...view.position).add(new Vector3(...view.forward)),
  );
  camera.updateMatrixWorld();
  const point = new Vector3(...position).project(camera);
  return {
    x: bounds.x + ((point.x + 1) * bounds.width) / 2,
    y: bounds.y + ((1 - point.y) * bounds.height) / 2,
  };
}

async function clickTrigger(page, project, id) {
  const { position } = project.entities.find((entity) => entity.id === id);
  const point = await screenPoint(page, project, [
    position[0],
    position[1] + 0.68,
    position[2],
  ]);
  await page.mouse.click(point.x, point.y);
  return point;
}

async function recordDoor(page, project, trigger, door, open) {
  const source = project.entities.find(({ id }) => id === door).position;
  const position = (id, expected) =>
    observed(
      page,
      ([target, pose]) => {
        const p = window
          .__ORBSIE_GAMEPLAY_READ__?.()
          ?.entities.find(({ id }) => id === target)?.position;
        return (
          p &&
          Math.hypot(p[0] - pose[0], p[1] - pose[1], p[2] - pose[2]) < 0.08 &&
          p
        );
      },
      [id, expected],
    );
  const click = await clickTrigger(page, project, trigger);
  const opened = await position(door, open);
  await page.screenshot({ path: join(evidence, `${project.id}-open.png`) });
  await page.getByRole("region", { name: "Gameplay area" }).focus();
  await page.keyboard.down("ArrowUp");
  let passedThrough;
  try {
    passedThrough = await observed(
      page,
      () => {
        const p = window.__ORBSIE_GAMEPLAY_READ__?.()?.player?.position;
        return p && p[2] < -1.2 && p;
      },
      null,
    );
  } finally {
    await page.keyboard.up("ArrowUp");
  }
  await clickTrigger(page, project, trigger);
  const closed = await position(door, source);
  const generation = (await frame(page)).sessionGeneration;
  await clickTrigger(page, project, trigger);
  await position(door, open);
  await page.getByRole("button", { name: /Restart/ }).click();
  await observed(
    page,
    (before) => window.__ORBSIE_GAMEPLAY_READ__?.()?.sessionGeneration > before,
    generation,
  );
  return {
    kind: "browser-door",
    trigger,
    click,
    opened,
    passedThrough,
    closed,
    restarted: await position(door, source),
  };
}

async function recordLamp(page, project, trigger, floor) {
  const { x, y } = await screenPoint(page, project, floor);
  const area = {
    left: Math.round(x) - 26,
    top: Math.round(y) - 24,
    width: 52,
    height: 48,
  };
  const read = async () => {
    const screenshot = await page.screenshot();
    const { data } = await sharp(screenshot)
      .extract(area)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return data.reduce((sum, value) => sum + value, 0) / data.length;
  };
  const off = await read();
  const click = await clickTrigger(page, project, trigger);
  await expect.poll(read, { timeout: 8_000 }).toBeGreaterThan(off + 2);
  const on = await read();
  await page.screenshot({ path: join(evidence, `${project.id}-lit.png`) });
  await clickTrigger(page, project, trigger);
  await expect.poll(read, { timeout: 8_000 }).toBeLessThan(off + 1.5);
  const toggledOff = await read();
  const generation = (await frame(page)).sessionGeneration;
  await clickTrigger(page, project, trigger);
  await expect.poll(read, { timeout: 8_000 }).toBeGreaterThan(off + 2);
  await page.getByRole("button", { name: /Restart/ }).click();
  await observed(
    page,
    (before) => window.__ORBSIE_GAMEPLAY_READ__?.()?.sessionGeneration > before,
    generation,
  );
  await expect.poll(read, { timeout: 8_000 }).toBeLessThan(off + 1.5);
  return {
    kind: "browser-light",
    trigger,
    click,
    area,
    off,
    on,
    toggledOff,
    restarted: await read(),
  };
}

async function recordPatrol(page, targetId, minimum) {
  const initial = await observed(
    page,
    (id) => {
      const f = window.__ORBSIE_GAMEPLAY_READ__?.();
      const target = f?.entities.find((entity) => entity.id === id);
      return (
        target && { position: target.position, generation: f.sessionGeneration }
      );
    },
    targetId,
  );
  const moved = await observed(
    page,
    ({ id, start, min }) => {
      const f = window.__ORBSIE_GAMEPLAY_READ__?.();
      const p = f?.entities.find((entity) => entity.id === id)?.position;
      return (
        p &&
        Math.hypot(p[0] - start[0], p[1] - start[1], p[2] - start[2]) >= min &&
        p
      );
    },
    { id: targetId, start: initial.position, min: minimum },
  );
  await page.getByRole("button", { name: /Restart/ }).click();
  const restarted = await observed(
    page,
    ({ id, generation, start }) => {
      const f = window.__ORBSIE_GAMEPLAY_READ__?.();
      const p = f?.entities.find((entity) => entity.id === id)?.position;
      return (
        f?.sessionGeneration > generation &&
        p &&
        Math.hypot(p[0] - start[0], p[1] - start[1], p[2] - start[2]) < 1.4 &&
        p
      );
    },
    { id: targetId, generation: initial.generation, start: initial.position },
  );
  return {
    kind: "browser-patrol",
    targetId,
    initial: initial.position,
    moved,
    restarted,
  };
}

async function recordMaze(page) {
  await page.getByRole("region", { name: "Gameplay area" }).focus();
  const gridStep = async (key, x, z) => {
    await page.keyboard.down(key);
    try {
      await observed(
        page,
        ([ex, ez]) => {
          const p = window.__ORBSIE_GAMEPLAY_READ__?.()?.player.position;
          return p && Math.abs(p[0] - ex) < 0.2 && Math.abs(p[2] - ez) < 0.2;
        },
        [x, z],
      );
    } finally {
      await page.keyboard.up(key);
    }
  };
  for (const z of [3, 2, 1]) await gridStep("ArrowUp", 0, z);
  const shortcutStart = await frame(page);
  await page.keyboard.down("ArrowUp");
  let blockedShortcut;
  try {
    blockedShortcut = await observed(
      page,
      (atMs) => {
        const f = window.__ORBSIE_GAMEPLAY_READ__?.();
        return f?.atMs > atMs + 500 && f.player.position;
      },
      shortcutStart.atMs,
    );
  } finally {
    await page.keyboard.up("ArrowUp");
  }
  assert(
    Math.abs(blockedShortcut[0]) < 0.2 &&
      Math.abs(blockedShortcut[2] - 1) < 0.2,
  );
  await page.getByRole("button", { name: /Restart/ }).click();
  await observed(
    page,
    (generation) => {
      const f = window.__ORBSIE_GAMEPLAY_READ__?.();
      return f?.sessionGeneration > generation && f.player.position[2] === 4;
    },
    shortcutStart.sessionGeneration,
  );
  await page.getByRole("region", { name: "Gameplay area" }).focus();
  await gridStep("ArrowLeft", -1, 4);
  for (const z of [3, 2, 1, 0]) await gridStep("ArrowUp", -1, z);
  await gridStep("ArrowLeft", -2, 0);
  for (const z of [-1, -2, -3]) await gridStep("ArrowUp", -2, z);
  const collected = await observed(page, () => {
    const f = window.__ORBSIE_GAMEPLAY_READ__?.();
    return f?.gameScore === 1 && f.collected.includes("star") && f;
  });
  await page.getByRole("button", { name: /Restart/ }).click();
  const restarted = await observed(
    page,
    (generation) => {
      const f = window.__ORBSIE_GAMEPLAY_READ__?.();
      return (
        f?.sessionGeneration > generation &&
        f.gameScore === 0 &&
        f.collected.length === 0 &&
        f
      );
    },
    collected.sessionGeneration,
  );
  return {
    kind: "browser-collectible",
    blockedShortcut,
    score: collected.gameScore,
    player: collected.player.position,
    restartedScore: restarted.gameScore,
  };
}

try {
  const [nodeRuntime, player, assetWorker] = await Promise.all([
    build({
      ...builder,
      platform: "node",
      format: "cjs",
      stdin: {
        resolveDir: process.cwd(),
        contents: `
        export { createCatalogSceneKitStarter, catalogSceneKitStarterIds } from "./src/lib/catalog-scene-kit-starters";
        export { catalogSceneKits } from "./src/lib/catalog-scene-kits";
        export { addEditorPlaybackAssets, parsePlaybackAsset } from "./src/lib/asset-playback-catalog";
        export { runGameVerification } from "./src/lib/authoring-playtest";
      `,
      },
    }),
    build({
      ...builder,
      format: "esm",
      jsx: "automatic",
      entryPoints: ["src/player/main.tsx"],
      outfile: "runtime.js",
      define: {
        "process.env.NODE_ENV": '"production"',
        ORBSIE_SCOPED_PLAYBACK: "true",
        ORBSIE_STANDALONE_PLAYER: "true",
        ORBSIE_STANDALONE_ASSET_WORKER: JSON.stringify(
          "/asset-geometry-worker.js",
        ),
      },
    }),
    build({
      ...builder,
      format: "esm",
      entryPoints: ["src/lib/asset-geometry-worker.ts"],
      outfile: "asset-geometry-worker.js",
      define: { ORBSIE_SCOPED_PLAYBACK: "true" },
    }),
  ]);
  await storeOutput(player.outputFiles);
  await storeOutput(assetWorker.outputFiles);
  const runtimePath = join(scratch, "starter-runtime.cjs");
  await writeFile(runtimePath, nodeRuntime.outputFiles[0].contents);
  const runtime = (await import(pathToFileURL(runtimePath).href)).default;
  const ids = new Set(
    runtime.catalogSceneKits.flatMap(({ roles }) =>
      roles.flatMap((role) =>
        role.source === "catalog" ? [role.asset.id] : [],
      ),
    ),
  );
  const assets = new Map(
    snapshot.assets
      .filter(({ id }) => ids.has(id))
      .map((asset) => [asset.id, asset]),
  );
  runtime.addEditorPlaybackAssets(
    { schemaVersion: "orbsie.asset-catalog/v1", assets: [...assets.values()] },
    [...assets.keys()],
  );
  await Promise.all(
    [...assets.values()].map(async (asset) =>
      add(asset.path, "model/gltf-binary", await assetBytes(asset)),
    ),
  );
  for (const id of runtime.catalogSceneKitStarterIds) {
    const starter = runtime.createCatalogSceneKitStarter(id, (assetId) =>
      assets.get(assetId),
    );
    const playback = starter.assetPins.map(({ id }) =>
      runtime.parsePlaybackAsset(assets.get(id)),
    );
    const suites = [];
    for (const plan of starter.verification)
      suites.push(
        await runtime.runGameVerification(
          starter.project,
          plan,
          AbortSignal.timeout(8_000),
        ),
      );
    add(`/${id}/`, "text/html", renderedHtml);
    add(
      `/${id}/project.json`,
      "application/json",
      JSON.stringify(starter.project),
    );
    add(
      `/${id}/assets/catalog/used-assets.json`,
      "application/json",
      JSON.stringify({
        schemaVersion: "orbsie.asset-catalog/v1",
        assets: playback,
      }),
    );
    scenes.push({ id, starter, playback, suites });
  }

  server = createServer((request, response) => {
    const key = new URL(request.url, "http://fixture").pathname;
    const entry =
      resources.get(key) ?? resources.get(key.slice(key.indexOf("/", 1)));
    if (!entry) return response.writeHead(404).end();
    response.writeHead(200, { "Content-Type": entry.mime }).end(entry.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    executablePath: process.env.TEST_CHROMIUM,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 1100, height: 800 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.addInitScript(() => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    window.__orbsieSceneReviewFixture = {};
  });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith("/api/"))
      return route.continue();
    report.external.push(url.origin + url.pathname);
    return route.abort();
  });
  const page = await context.newPage();
  let current;
  let media = new Set();
  page.on("pageerror", (error) =>
    report.failures.push({ id: current, error: error.message }),
  );
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (response.ok() && path.endsWith(".glb"))
      media.add(path.slice(path.indexOf("/models/")));
    if (!response.ok() && path !== "/favicon.ico")
      report.failures.push({ id: current, path, status: response.status() });
  });
  const thumbnails = [];
  const only = process.env.TEST_KITS?.split(",").filter(Boolean);
  for (const { id, starter, playback, suites } of scenes) {
    if (only && !only.includes(id)) continue;
    current = id;
    media = new Set();
    try {
      await page.goto(`${origin}/${id}/`, { waitUntil: "domcontentloaded" });
      await expect(page.locator("main[data-ready=true]")).toBeVisible({
        timeout: 45_000,
      });
      await expect
        .poll(() => playback.every(({ path }) => media.has(path)), {
          timeout: 30_000,
        })
        .toBe(true);
      const initial = await observed(
        page,
        (projectId) => {
          const f = window.__ORBSIE_GAMEPLAY_READ__?.();
          return f?.playing && f.projectId === projectId && f;
        },
        starter.project.id,
      );
      await captureCamera(page, starter.project);
      const screenshot = await page.screenshot({
        path: join(evidence, `${id}.png`),
      });
      const image = await sharp(screenshot).resize(340, 247).png().toBuffer();
      thumbnails.push(image);
      const witnesses = [];
      if (id === "factory-workshop")
        witnesses.push(
          await recordLamp(page, starter.project, "panel", [1.52, 0.04, -0.32]),
        );
      if (id === "harbor-lantern")
        witnesses.push(
          await recordLamp(page, starter.project, "switch", [1.45, 0.5, -2.02]),
        );
      if (id === "cave-expedition")
        witnesses.push(
          await recordDoor(
            page,
            starter.project,
            "control",
            "shutter",
            [0, 4, 0],
          ),
        );
      if (id === "city-rail")
        witnesses.push(await recordPatrol(page, "train", 2));
      if (id === "underwater-garden")
        witnesses.push(await recordPatrol(page, "fish", 1.5));
      if (id === "arcade-maze") witnesses.push(await recordMaze(page));
      report.rendered.push({
        id,
        renderer: initial.renderer,
        entities: starter.project.entities.length,
        assets: starter.assetPins,
        spawn: initial.player.position,
        witnesses,
        independentSuites: suites,
      });
    } catch (error) {
      report.failures.push({ id, error: error.message });
    }
  }
  if (thumbnails.length)
    await sharp({
      create: {
        width: 1020,
        height: Math.ceil(thumbnails.length / 3) * 247,
        channels: 3,
        background: "#273846",
      },
    })
      .composite(
        thumbnails.map((input, index) => ({
          input,
          left: (index % 3) * 340,
          top: Math.floor(index / 3) * 247,
        })),
      )
      .png()
      .toFile(join(evidence, "contact-sheet.png"));
  await context.close();
  assert.deepEqual(report.external, []);
  assert.deepEqual(report.failures, []);
  assert.equal(report.rendered.length, only?.length ?? 12);
  assert(
    report.rendered.every(({ independentSuites }) =>
      independentSuites.every(({ status }) => status === "passed"),
    ),
  );
} finally {
  await writeFile(
    join(evidence, "report.json"),
    JSON.stringify(report, null, 2),
  );
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await rm(scratch, { recursive: true, force: true });
}
