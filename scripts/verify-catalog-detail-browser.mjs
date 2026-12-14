#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import sharp from "sharp";
import { unzipSync, zipSync } from "fflate";
import {
  packCatalogAssets,
  USED_CATALOG_PATH,
} from "../src/lib/catalog-provenance.ts";
import { expandCatalogDetailAssets } from "../src/lib/catalog-detail-family.mjs";

const [candidate, out] = process.argv.slice(2);
assert(
  candidate && out,
  "Pass the staged Moon Rock detail family and a new evidence folder.",
);
const directory = resolve(out);
await mkdir(directory, { recursive: true });
const { asset, source, variants } = JSON.parse(
  await readFile(resolve(candidate, "report.json"), "utf8"),
);
const physical = expandCatalogDetailAssets(asset);
const byFile = new Map(
  physical.map((variant) => [variant.path.slice(1), variant]),
);
const manifest = {
  schemaVersion: "orbsie.asset-catalog/v1",
  catalogVersion: "detail-fixture",
  assets: [asset],
  sources: [source],
};
const project = {
  version: 1,
  id: "495e31ad-0d12-46b3-af54-631c868cc6c7",
  title: "Moon Rock 01 detail tiers",
  seed: 42,
  revision: 0,
  environment: { sky: "#b5c4dc", ground: "#475164", water: "#426788" },
  entities: [
    {
      id: "rock",
      label: asset.label,
      stage: "ready",
      position: [0, -asset.bounds.min[1] * 10, 0],
      scale: [10, 10, 10],
      color: "#ffffff",
      geometry: { kind: "asset", assetId: asset.id },
    },
  ],
  messages: [],
};
const packed = await packCatalogAssets(manifest, async (path) => {
  if (path === source.license.textFile)
    return readFile(
      resolve(
        candidate,
        "objects/catalog/v1/licenses/sha256",
        source.license.textSha256 + ".txt",
      ),
    );
  const variant = byFile.get(path);
  assert(variant, "requested file must belong to the exact family");
  return readFile(
    resolve(
      candidate,
      "objects/catalog/v1/models/sha256",
      variant.sha256 + ".glb",
    ),
  );
});

const config = {
  absWorkingDir: process.cwd(),
  bundle: true,
  format: "esm",
  jsx: "automatic",
  write: false,
  alias: { "@": "./src" },
  define: { "process.env.NODE_ENV": '"production"' },
};
const [editor, player, worker] = await Promise.all([
  build({
    ...config,
    outfile: "editor.js",
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
import { createRoot } from "react-dom/client";
import { Scene, DataTexture } from "three";
import World from "./src/components/world";
import { useOrb } from "./src/lib/store";
import { installWorldPlaybackAssets } from "./src/lib/asset-playback-catalog";
import "./src/player/player.css";
const root = createRoot(document.getElementById("root"));
installWorldPlaybackAssets(${JSON.stringify(manifest)}, [${JSON.stringify(asset.id)}]);
const project = ${JSON.stringify(project)};
let rendered;
const observed = [];
const disposals = [];
const oldDispose = DataTexture.prototype.dispose;
DataTexture.prototype.dispose = function () {
  if (this.image.width >= 512) disposals.push(this.image.width);
  return oldDispose.call(this);
};
const oldSceneRender = Scene.prototype.onBeforeRender;
Scene.prototype.onBeforeRender = function (renderer, scene, camera, target) {
  oldSceneRender.call(this, renderer, scene, camera, target);
  this.traverse((node) => {
    if (!node.isMesh || !node.visible || node.geometry.userData.orbsieAssetId !== project.entities[0].geometry.assetId) return;
    const width = node.material?.map?.image?.width;
    if (!width) return;
    rendered = {
      width,
      geometry: node.geometry.uuid,
      matrix: node.matrixWorld.toArray(),
      camera: camera.position.toArray(),
      gpuTextures: renderer.info.memory.textures,
      radius: node.geometry.boundingSphere?.radius,
    };
    if (observed.at(-1) !== width) observed.push(width);
  });
};
await useOrb.getState().load(project, false);
window.detailFixture = {
  state: () => ({ rendered, observed, disposals, error: useOrb.getState().error }),
  unmount: () => root.unmount(),
};
const distance = new URLSearchParams(location.search).has("close") ? 4.1 : 20;
root.render(<main><div className="canvas"><World initialNavigationDistance={distance} /></div></main>);
`,
    },
  }),
  build({
    ...config,
    entryPoints: ["src/player/main.tsx"],
    outfile: "runtime.js",
    define: {
      ...config.define,
      ORBSIE_SCOPED_PLAYBACK: "true",
      ORBSIE_STANDALONE_PLAYER: "true",
      ORBSIE_STANDALONE_ASSET_WORKER: JSON.stringify(
        "./asset-geometry-worker.js",
      ),
    },
  }),
  build({
    ...config,
    entryPoints: ["src/lib/asset-geometry-worker.ts"],
    outfile: "asset-geometry-worker.js",
    define: { ...config.define, ORBSIE_SCOPED_PLAYBACK: "true" },
  }),
]);
const html = (script) =>
  `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="./${script}.css"><div id="root"></div><script type="module" src="./${script}.js"></script>`;
const resources = new Map([["/", ["text/html", html("editor")]]]);
const archive = {
  ...packed,
  "project.json": Buffer.from(JSON.stringify(project)),
  "index.html": Buffer.from(html("runtime")),
};
for (const output of editor.outputFiles) {
  const name = output.path.split("/").at(-1);
  resources.set(`/${name}`, [
    name.endsWith(".css") ? "text/css" : "text/javascript",
    output.contents,
  ]);
}
for (const output of [...player.outputFiles, ...worker.outputFiles])
  archive[output.path.split("/").at(-1)] = output.contents;
const zipped = zipSync(archive, { level: 1 });
await writeFile(resolve(directory, "standalone.zip"), zipped);
const offline = unzipSync(zipped);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
assert.equal(hash(offline[source.license.textFile]), source.license.textSha256);
for (const record of physical) {
  const path = record.path.slice(1);
  const bytes = offline[path];
  assert.equal(hash(bytes), record.sha256);
  resources.set(record.path, ["model/gltf-binary", bytes]);
}
const mime = (path) =>
  path.endsWith(".js")
    ? "text/javascript"
    : path.endsWith(".css")
      ? "text/css"
      : path.endsWith(".json")
        ? "application/json"
        : path.endsWith(".glb")
          ? "model/gltf-binary"
          : "text/html";
for (const [path, bytes] of Object.entries(offline))
  resources.set(`/offline/${path === "index.html" ? "" : path}`, [
    mime(path),
    bytes,
  ]);
resources.set("/player/asset-standalone-worker.js", [
  "text/javascript",
  archive["asset-geometry-worker.js"],
]);

const server = createServer((request, response) => {
  const resource = resources.get(
    new URL(request.url, "http://localhost").pathname,
  );
  if (!resource) return response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": resource[0] }).end(resource[1]);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const report = {
  passed: false,
  variants,
  modes: [],
  externalRequests: [],
  pageErrors: [],
};

let browser;
async function open(mode, options, task) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const requests = [];
  try {
    page.on("pageerror", (error) => report.pageErrors.push(error.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (url.pathname.endsWith(".glb")) requests.push(url.pathname);
        return route.continue();
      }
      report.externalRequests.push(url.href);
      return route.abort();
    });
    await page.addInitScript(({ memory, software }) => {
      Object.defineProperty(navigator, "deviceMemory", { value: memory });
      Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 });
      if (software) {
        const getParameter = WebGL2RenderingContext.prototype.getParameter;
        WebGL2RenderingContext.prototype.getParameter = function (name) {
          if (name === 0x9246)
            return "Android Emulator OpenGL ES Translator (Google SwiftShader)";
          return getParameter.call(this, name);
        };
      }
    }, options);
    await page.goto(origin + options.path);
    const evidence = await task(page, requests);
    report.modes.push({ mode, requests, ...evidence });
  } catch (error) {
    const fixture = await page
      .evaluate(() => window.detailFixture?.state())
      .catch(() => undefined);
    throw new Error(
      `${mode}: ${error.message} ${JSON.stringify({ fixture, requests })}`,
    );
  } finally {
    await context.close();
  }
}

async function tier(page, edge) {
  const result = await page.waitForFunction(
    (edge) => {
      const state = window.detailFixture?.state();
      return state?.rendered?.width === edge && state;
    },
    edge,
    { timeout: 25_000 },
  );
  const state = await result.jsonValue();
  await result.dispose();
  return state;
}
const shot = (page, label) =>
  page
    .locator("canvas")
    .first()
    .screenshot({ path: resolve(directory, label + ".png") });

try {
  browser = await chromium.launch({
    args: [
      "--no-sandbox",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });

  await open(
    "editor-upgrade-and-release",
    { path: "/", memory: 8 },
    async (page, requests) => {
      const compact = await tier(page, 512);
      assert.equal(requests[0], physical[0].path);
      await page.mouse.move(640, 450);
      await page.mouse.wheel(0, -620);
      const standard = await tier(page, 1024);
      await page.mouse.wheel(0, -900);
      const hero = await tier(page, 2048);
      await page.mouse.wheel(0, 1520);
      const downgraded = await tier(page, 512);
      assert.deepEqual(downgraded.observed, [512, 1024, 2048, 512]);
      for (const pose of [standard, hero, downgraded]) {
        assert.equal(pose.rendered.geometry, compact.rendered.geometry);
        assert.deepEqual(pose.rendered.matrix, compact.rendered.matrix);
      }
      assert(standard.disposals.length <= hero.disposals.length);
      assert(downgraded.disposals.includes(1024));
      assert(downgraded.disposals.includes(2048));
      return { compact, standard, hero, downgraded };
    },
  );

  const closeFrames = [];
  for (const [name, memory, edge] of [
    ["mobile", 4, 512],
    ["standard", 6, 1024],
    ["hero", 8, 2048],
  ]) {
    await open(
      `close-${name}`,
      { path: "/?close", memory },
      async (page, requests) => {
        const result = await tier(page, edge);
        assert.equal(requests[0], physical[0].path);
        if (name === "mobile") assert.equal(requests.length, 1);
        await shot(page, `moon-rock-close-${name}`);
        closeFrames.push(result.rendered);
        let unmountDisposedHero;
        if (name === "hero") {
          await page.evaluate(() => window.detailFixture.unmount());
          await page.waitForFunction(() =>
            window.detailFixture.state().disposals.includes(2048),
          );
          unmountDisposedHero = true;
        }
        return { displayed: result.rendered, unmountDisposedHero };
      },
    );
  }
  for (const frame of closeFrames.slice(1)) {
    assert.deepEqual(frame.camera, closeFrames[0].camera);
    assert.deepEqual(frame.matrix, closeFrames[0].matrix);
  }

  const change = async (left, right) => {
    const read = (name) =>
      sharp(resolve(directory, `moon-rock-close-${name}.png`))
        .extract({ left: 380, top: 180, width: 520, height: 450 })
        .removeAlpha()
        .raw()
        .toBuffer();
    const [a, b] = await Promise.all([read(left), read(right)]);
    let changedPixels = 0;
    let channelDelta = 0;
    for (let offset = 0; offset < a.length; offset += 3) {
      const pixelDelta =
        Math.abs(a[offset] - b[offset]) +
        Math.abs(a[offset + 1] - b[offset + 1]) +
        Math.abs(a[offset + 2] - b[offset + 2]);
      channelDelta += pixelDelta;
      if (pixelDelta > 9) changedPixels++;
    }
    return {
      left,
      right,
      changedPixels,
      meanAbsoluteChannelDelta: channelDelta / a.length,
    };
  };
  report.sameCameraTextureDifferences = await Promise.all([
    change("mobile", "standard"),
    change("standard", "hero"),
  ]);
  for (const comparison of report.sameCameraTextureDifferences)
    assert(
      comparison.changedPixels > 40,
      `Expected visible map change: ${JSON.stringify(comparison)}`,
    );

  await open(
    "offline-compact-software",
    { path: "/offline/", memory: 8, software: true },
    async (page, requests) => {
      await page
        .locator('main[data-ready="true"]')
        .waitFor({ timeout: 25_000 });
      await page.locator(".software-world canvas").waitFor({ timeout: 25_000 });
      await shot(page, "offline-compact-software");
      assert.deepEqual(requests, ["/offline" + physical[0].path]);
      return {
        fullFamilyInZip: physical.every(({ path }) => path.slice(1) in offline),
        catalogInZip: USED_CATALOG_PATH in offline,
      };
    },
  );
  assert.deepEqual(report.externalRequests, []);
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
  console.log(
    JSON.stringify({
      passed: true,
      modes: report.modes.map(({ mode }) => mode),
      directory,
    }),
  );
} catch (error) {
  report.failure = error.message;
  throw error;
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  await writeFile(
    resolve(directory, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
}
