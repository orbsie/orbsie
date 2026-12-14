import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import manifest from "../assets/catalog/manifest.json" with { type: "json" };
import { packCatalogAssets } from "../src/lib/catalog-provenance.ts";

import { catalogPlanarPanelGlb } from "../tests/fixtures/catalog-planar-panel.ts";

const assetId = process.argv[3] ?? "kenney.nature.tree-default";
const asset = manifest.assets.find(({ id }) => id === assetId);
assert.ok(asset);
const panelBytes = catalogPlanarPanelGlb();
const panelHash = createHash("sha256").update(panelBytes).digest("hex");
const panel = {
  id: "fixture.catalog-planar-panel",
  path: `/models/catalog/${panelHash}.glb`,
  sizeBytes: panelBytes.length,
  sha256: panelHash,
  bounds: { min: [-1, -1, 0], max: [1, 1, 0] },
  tags: [],
};
const bytes = await readFile(`${process.argv[2] ?? "public"}${asset.path}`);
const packed = await packCatalogAssets(
  { ...manifest, assets: [asset, panel], sources: [] },
  async (path) => (path === panel.path.slice(1) ? panelBytes : bytes),
);
assert.deepEqual(packed[asset.path.slice(1)], bytes);
assert.deepEqual(packed[panel.path.slice(1)], panelBytes);

const options = {
  bundle: true,
  jsx: "automatic",
  format: "esm",
  alias: { "@": "./src" },
  write: false,
  define: {
    "process.env.NODE_ENV": '"production"',
    ORBSIE_SCOPED_PLAYBACK: "true",
  },
};
const [editor, worker] = await Promise.all([
  build({
    ...options,
    outfile: "fixture.js",
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
import { createRoot } from "react-dom/client";
import { PerspectiveCamera, Vector3 } from "three";
import World from "./src/components/world";
import { blankProject, projectSchema } from "./src/lib/protocol";
import { sceneReviewCaptureBridge } from "./src/lib/scene-review-capture";
import { useOrb } from "./src/lib/store";
import { installWorldPlaybackAssets } from "./src/lib/asset-playback-catalog";
import "./src/player/player.css";
const asset = ${JSON.stringify(asset)};
const panel = ${JSON.stringify(panel)};
installWorldPlaybackAssets({ schemaVersion: "orbsie.asset-catalog/v1", assets: [asset, panel] }, [asset.id, panel.id]);
const scale = 1.7 / Math.max(...asset.bounds.size);
const project = projectSchema.parse({
  ...blankProject(),
  id: "catalog-instancing-fixture",
  title: "Repeated catalog decorations",
  entities: [...[-2.7, -.9, .9, 2.7].map((x, index) => ({
    id: "tree-" + index, label: "Tree " + index, color: "#ffffff",
    geometry: { kind: "asset", assetId: asset.id },
    position: [x, -asset.bounds.min[1] * scale, 0], scale: [scale, scale, scale], stage: "ready",
  })), {
    id: "panel", label: "Planar panel", color: "#ffffff",
    stage: "ready", position: [0, 1.12, -2.9], scale: [.43, .43, .43],
    geometry: { kind: "asset", assetId: panel.id },
  }],
});
let source;
const register = sceneReviewCaptureBridge.register.bind(sceneReviewCaptureBridge);
sceneReviewCaptureBridge.register = (next) => {
  source = next;
  return register(next);
};
window.fixture = {
  error: () => useOrb.getState().error,
  readiness: () => source.getState(),
  selected: () => useOrb.getState().selected,
  clear: () => useOrb.setState({ selected: undefined }),
  showOrdinary: () => useOrb.setState({
    project: {
      ...project,
      entities: project.entities.map(entity => ({ ...entity, behavior: { type: "solid" } })),
    },
  }),
  restore: () => useOrb.setState({ project }),
  selectPanel: () => useOrb.setState({ selected: "panel" }),
  removeLead: () => useOrb.setState({
    project: { ...project, revision: 1, entities: project.entities.slice(1) },
  }),
  point: (index) => {
    const { left, top, width, height } = document.querySelector("canvas").getBoundingClientRect();
    const view = source.getCameraView();
    const camera = new PerspectiveCamera(43, width / height);
    camera.position.set(...view.position);
    camera.lookAt(camera.position.clone().add(new Vector3(...view.forward)));
    camera.updateMatrixWorld();
    const entity = project.entities[index];
    const [x, y] = new Vector3(
      entity.position[0] + (asset.bounds.min[0] + asset.bounds.max[0]) * scale / 2,
      asset.bounds.size[1] * scale * .65,
      (asset.bounds.min[2] + asset.bounds.max[2]) * scale / 2,
    )
      .project(camera).toArray();
    return [left + (1 + x) * width / 2, top + (1 - y) * height / 2];
  },
};
await useOrb.getState().load(project);
createRoot(document.getElementById("root")).render(
  <main><div className="canvas"><World initialNavigationDistance={10}
    onRendererReady={renderer => { document.querySelector("main").dataset.renderer = renderer; }} />
  </div></main>
);
`,
    },
  }),
  build({
    ...options,
    entryPoints: ["src/lib/asset-geometry-worker.ts"],
    outfile: "asset-geometry-worker.js",
  }),
]);
const files = new Map([
  [
    "/",
    [
      "text/html",
      '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>',
    ],
  ],
  [asset.path, ["model/gltf-binary", bytes]],
  [panel.path, ["model/gltf-binary", panelBytes]],
]);
for (const output of [...editor.outputFiles, ...worker.outputFiles]) {
  const name = output.path.split("/").at(-1);
  files.set(
    name.startsWith("asset-geometry-worker") ? `/player/${name}` : `/${name}`,
    [name.endsWith(".css") ? "text/css" : "text/javascript", output.contents],
  );
}
files.set(
  "/player/asset-standalone-worker.js",
  files.get("/player/asset-geometry-worker.js"),
);
const server = createServer((request, response) => {
  const file = files.get(request.url);
  if (!file) return response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": file[0] }).end(file[1]);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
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
  const report = {};
  for (const renderer of ["webgl", "software"]) {
    const page = await browser.newPage({
      viewport: { width: 900, height: 650 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) =>
      route.request().url().startsWith(origin)
        ? route.continue()
        : route.abort(),
    );
    await page.addInitScript(
      ({ renderer, corners }) => {
        const prototype = WebGL2RenderingContext.prototype;
        const calls = {
          single: 0,
          instanced: 0,
          copies: 0,
          panelDetail: 0,
          panelExact: 0,
        };
        window.fixtureDraws = () =>
          new Promise((resolve) => {
            requestAnimationFrame(() => {
              calls.single =
                calls.instanced =
                calls.copies =
                calls.panelDetail =
                calls.panelExact =
                  0;
              requestAnimationFrame(() => resolve({ ...calls }));
            });
          });
        const drawArrays = prototype.drawArrays;
        prototype.drawArrays = function (mode, first, count) {
          if (mode === this.TRIANGLES && count === corners) calls.single++;
          if (mode === this.TRIANGLES && count === 432) calls.panelExact++;
          return drawArrays.call(this, mode, first, count);
        };
        const drawElements = prototype.drawElements;
        prototype.drawElements = function (mode, count, type, offset) {
          if (mode === this.TRIANGLES && count === 336) calls.panelDetail++;
          return drawElements.call(this, mode, count, type, offset);
        };
        const drawArraysInstanced = prototype.drawArraysInstanced;
        prototype.drawArraysInstanced = function (
          mode,
          first,
          count,
          instances,
        ) {
          if (mode === this.TRIANGLES && count === corners) {
            calls.instanced++;
            calls.copies = instances;
          }
          return drawArraysInstanced.call(this, mode, first, count, instances);
        };
        if (renderer === "software") {
          const getParameter = prototype.getParameter;
          prototype.getParameter = function (name) {
            if (name === 0x9246)
              return "Android Emulator OpenGL ES Translator (Google SwiftShader)";
            return getParameter.call(this, name);
          };
        }
      },
      { renderer, corners: asset.gltf.triangles * 3 },
    );
    await page.goto(origin);
    await page
      .locator(`main[data-renderer="${renderer}"]`)
      .waitFor({ timeout: 20_000 });
    const draws = () => page.evaluate(() => window.fixtureDraws());
    if (renderer === "webgl") {
      try {
        await expect
          .poll(async () => (await draws()).copies, { timeout: 15_000 })
          .toBe(4);
      } catch (error) {
        const readiness = await page.evaluate(() => window.fixture.readiness());
        throw new Error(
          JSON.stringify({ readiness, errors, draws: await draws() }),
          { cause: error },
        );
      }
      const batch = await draws();
      assert.ok(batch.panelDetail > 0);
      assert.equal(batch.panelExact, 0);
      await page.evaluate(() => window.fixture.selectPanel());
      await expect
        .poll(async () => (await draws()).panelExact)
        .toBeGreaterThan(0);
      const selectedPanel = await draws();
      assert.equal(selectedPanel.panelDetail, 0);
      await page.evaluate(() => window.fixture.clear());
      await page.evaluate(() => window.fixture.showOrdinary());
      await expect
        .poll(async () => (await draws()).single)
        .toBeGreaterThanOrEqual(4);
      const ordinary = await draws();
      assert.equal(ordinary.instanced, 0);
      assert.equal(batch.single, 0);
      assert.ok(ordinary.single > batch.instanced);
      await page.evaluate(() => window.fixture.restore());
      await expect.poll(async () => (await draws()).copies).toBe(4);
      const [x, y] = await page.evaluate(() => window.fixture.point(1));
      await page.mouse.click(x, y);
      await expect
        .poll(() => page.evaluate(() => window.fixture.selected()))
        .toBe("tree-1");
      await expect.poll(async () => (await draws()).copies).toBe(3);
      const selected = await draws();
      assert.ok(selected.single > 0);
      await page.evaluate(() => window.fixture.clear());
      await expect.poll(async () => (await draws()).copies).toBe(4);
      await page.evaluate(() => window.fixture.removeLead());
      await expect.poll(async () => (await draws()).copies).toBe(3);
      report.webgl = {
        ordinary,
        batch,
        selected,
        selectedPanel,
        leadRemoved: await draws(),
      };
    } else {
      await page.waitForTimeout(1200);
      const [x, y] = await page.evaluate(() => window.fixture.point(1));
      await page.mouse.click(x, y);
      await expect
        .poll(() => page.evaluate(() => window.fixture.selected()))
        .toBe("tree-1");
      report.software = await draws();
      assert.equal(report.software.instanced, 0);
    }
    assert.equal((await page.evaluate(() => window.fixture.error())) ?? "", "");
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(
    JSON.stringify({
      ...report,
      originalBytes: bytes.byteLength + panelBytes.byteLength,
    }),
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
