#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import sharp from "sharp";
import { unzipSync, zipSync } from "fflate";
import { inspectCatalogGlb } from "./lib/catalog-glb-inspection.mjs";
import { catalogSurfaceFixture } from "../tests/fixtures/catalog-material-surface.ts";
import { CATALOG_SURFACE_PROFILE } from "../src/lib/catalog-material-profile.mjs";
import {
  packCatalogAssets,
  USED_CATALOG_PATH,
} from "../src/lib/catalog-provenance.ts";

const [output = "/tmp/orbsie-catalog-material-browser", fernPath] =
  process.argv.slice(2);
const directory = resolve(output);
await mkdir(directory, { recursive: true });

const models = [
  { id: "fixture.cutout-emitter", bytes: await catalogSurfaceFixture() },
  ...(fernPath
    ? [{ id: "fixture.fern-02-cutout", bytes: await readFile(fernPath) }]
    : []),
];
const fernProvenance = fernPath
  ? JSON.parse(
      await readFile(resolve(dirname(fernPath), "report.json"), "utf8"),
    )
  : undefined;
const fernLicense = fernPath
  ? await readFile(resolve(dirname(fernPath), "LICENSE.txt"))
  : undefined;
const licensePath = "assets/catalog/licenses/poly-haven-fern-02-LICENSE.txt";
const assets = [];
for (const { id, bytes } of models) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const inspected = await inspectCatalogGlb(bytes, {
    materialProfile: CATALOG_SURFACE_PROFILE,
  });
  assets.push({
    id,
    path: `/models/catalog/${sha256}.glb`,
    sizeBytes: bytes.length,
    sha256,
    tags: [],
    ...(id === "fixture.fern-02-cutout" && { sourceId: "poly-haven-fern-02" }),
    ...inspected,
  });
}

const project = {
  version: 1,
  id: "dc0aa711-8f31-493f-a6b0-dd6cd399bf99",
  title: "Night materials",
  seed: 42,
  revision: 0,
  environment: { sky: "#172040", ground: "#26342f", water: "#426788" },
  entities: [
    {
      id: "material-card",
      label: "Masked panel with amber emission",
      stage: "ready",
      position: [1.8, 0.65, 3.6],
      rotation: [0, 0.5, 0],
      scale: [1, 1, 1],
      color: "#ffffff",
      geometry: { kind: "asset", assetId: models[0].id },
    },
    {
      id: "behind-cutout",
      label: "Magenta target behind the cutout",
      stage: "ready",
      position: [1.72, 1.65, 3.44],
      rotation: [0, 0.5, 0],
      scale: [1, 1, 1],
      color: "#fa0df2",
      geometry: {
        kind: "custom",
        detail: "refined",
        parts: [
          {
            shape: "box",
            scale: [1, 1, 0.04],
            position: [0, 0, 0],
            color: "#fa0df2",
          },
        ],
      },
    },
    ...(fernPath
      ? [
          {
            id: "fern",
            label: "Poly Haven Fern 02 cutout rosette",
            stage: "ready",
            position: [-1.7, 0, 4.1],
            scale: [1.5, 1.5, 1.5],
            color: "#ffffff",
            geometry: { kind: "asset", assetId: models[1].id },
          },
        ]
      : []),
  ],
  messages: [],
};
const manifest = {
  schemaVersion: "orbsie.asset-catalog/v1",
  catalogVersion: "material-fixture",
  assets,
  sources: fernProvenance
    ? [
        {
          sourceId: "poly-haven-fern-02",
          title: fernProvenance.source.name,
          publisher: "Poly Haven",
          authorAttribution: fernProvenance.source.attribution,
          sourcePageUrl: fernProvenance.source.sourcePageUrl,
          license: {
            spdx: "CC0-1.0",
            textFile: licensePath,
            textSha256: fernProvenance.source.licenseSha256,
          },
        },
      ]
    : [],
};
const packed = await packCatalogAssets(manifest, async (path) => {
  if (path === licensePath && fernLicense) return fernLicense;
  const asset = assets.find(
    ({ path: localPath }) => localPath.slice(1) === path,
  );
  return models.find(({ id }) => id === asset?.id).bytes;
});

const config = {
  absWorkingDir: process.cwd(),
  bundle: true,
  format: "esm",
  jsx: "automatic",
  alias: { "@": "./src" },
  write: false,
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
import { DataTexture } from "three";
import World from "./src/components/world";
import { useOrb } from "./src/lib/store";
import { installWorldPlaybackAssets } from "./src/lib/asset-playback-catalog";
import "./src/player/player.css";
const root = createRoot(document.getElementById("root"));
installWorldPlaybackAssets(${JSON.stringify(manifest)}, ${JSON.stringify(models.map(({ id }) => id))});
const disposed = new Set();
const dispose = DataTexture.prototype.dispose;
DataTexture.prototype.dispose = function () {
  if (this.image.width === 24 && this.image.height === 24) disposed.add(this.id);
  return dispose.call(this);
};
window.materialFixture = { disposed: () => disposed.size, unmount: () => root.unmount(), error: () => useOrb.getState().error };
await useOrb.getState().load(${JSON.stringify(project)}, true);
root.render(<main><div className="canvas"><World initialNavigationDistance={10.5}
  onReady={() => { document.querySelector("main").dataset.ready = "true"; }}
/></div></main>);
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
if (fernProvenance)
  assert.equal(
    createHash("sha256").update(offline[licensePath]).digest("hex"),
    fernProvenance.source.licenseSha256,
  );
for (const record of assets) {
  const path = record.path.slice(1);
  const bytes = offline[path];
  assert.equal(createHash("sha256").update(bytes).digest("hex"), record.sha256);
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
  const resource = resources.get(request.url);
  if (!resource) return response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": resource[0] }).end(resource[1]);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

async function sample(page, path) {
  const screenshot = await page.locator("canvas").first().screenshot({ path });
  const { data, info } = await sharp(screenshot)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = { amber: 0, magenta: 0, fern: 0 };
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b] = data.subarray(i, i + 3);
    const x = (i / info.channels) % info.width;
    if (r > 125 && r > g * 1.35 && g > b * 1.45) pixels.amber++;
    if (r > 105 && b > 105 && r > g * 1.7 && b > g * 1.7) pixels.magenta++;
    if (x < info.width / 2 && g > r * 1.1 && g > b * 1.35 && g > 18)
      pixels.fern++;
  }
  return pixels;
}

const report = {
  passed: false,
  externalRequests: [],
  pageErrors: [],
  modes: [],
  assets,
};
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
  for (const [mode, path] of [
    ["editor-webgl", "/"],
    ["standalone-software", "/offline/"],
  ]) {
    const context = await browser.newContext({
      viewport: { width: 800, height: 600 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const requests = new Set();
    try {
      page.on("pageerror", (error) => report.pageErrors.push(error.message));
      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin === origin) {
          requests.add(url.pathname);
          return route.continue();
        }
        report.externalRequests.push(url.href);
        return route.abort();
      });
      if (mode === "standalone-software")
        await page.addInitScript(() => {
          const getParameter = WebGL2RenderingContext.prototype.getParameter;
          WebGL2RenderingContext.prototype.getParameter = function (name) {
            if (name === 0x9246)
              return "Android Emulator OpenGL ES Translator (Google SwiftShader)";
            return getParameter.call(this, name);
          };
        });
      await page.goto(origin + path);
      await page
        .locator('main[data-ready="true"]')
        .waitFor({ timeout: 20_000 });
      await expect
        .poll(
          async () => {
            const pixels = await sample(page);
            return (
              pixels.amber > 40 &&
              pixels.magenta > 40 &&
              (!fernPath || pixels.fern > 40)
            );
          },
          {
            message: `${mode} should draw the surface textures and fern`,
            timeout: 20_000,
          },
        )
        .toBe(true)
        .catch(async (error) => {
          const pixels = await sample(page, resolve(directory, mode + ".png"));
          const assetError = await page
            .evaluate(() => window.materialFixture?.error())
            .catch(() => "");
          throw new Error(
            `${error.message} ${JSON.stringify({ pixels, assetError })}`,
          );
        });
      const pixels = await sample(page, resolve(directory, mode + ".png"));
      assert(
        pixels.amber > 40,
        `${mode} did not draw the emissive region: ${JSON.stringify(pixels)}`,
      );
      assert(
        pixels.magenta > 40,
        `${mode} did not draw the target through the alpha hole: ${JSON.stringify(pixels)}`,
      );
      if (fernPath)
        assert(
          pixels.fern > 40,
          `${mode} did not draw the fern: ${JSON.stringify(pixels)}`,
        );
      let disposedTextures;
      if (mode === "editor-webgl") {
        assert.equal(
          await page.evaluate(() => window.materialFixture.error()),
          "",
        );
        assert(requests.has("/player/asset-standalone-worker.js"));
        const before = await page.evaluate(() =>
          window.materialFixture.disposed(),
        );
        await page.evaluate(() => window.materialFixture.unmount());
        await page.waitForFunction(
          (before) => window.materialFixture.disposed() >= before + 2,
          before,
        );
        disposedTextures =
          (await page.evaluate(() => window.materialFixture.disposed())) -
          before;
      } else {
        assert(await page.locator(".software-world").count());
        assert(requests.has("/offline/" + USED_CATALOG_PATH));
        assert(requests.has("/offline/asset-geometry-worker.js"));
        for (const asset of assets)
          assert(requests.has("/offline" + asset.path));
      }
      report.modes.push({ mode, pixels, disposedTextures });
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(report.externalRequests, []);
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
  console.log(JSON.stringify({ passed: true, modes: report.modes, directory }));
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
