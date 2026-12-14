import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import sharp from "sharp";
import { inspectCatalogGlb } from "./lib/catalog-glb-inspection.mjs";
import { catalogArticulationFixture } from "../tests/fixtures/catalog-articulation.ts";
import {
  packCatalogAssets,
  USED_CATALOG_PATH,
} from "../src/lib/catalog-provenance.ts";

const sourcePath = process.argv[2];
const editedParts = process.argv[3] === "--parts";
const nodeIndex =
  editedParts || process.argv[3] === undefined
    ? undefined
    : Number(process.argv[3]);
if (!sourcePath && (nodeIndex !== undefined || editedParts))
  throw new Error(
    "The admitted source GLB path is required for the attachment or parts witness.",
  );
const bytes = sourcePath
  ? new Uint8Array(await readFile(sourcePath))
  : catalogArticulationFixture();
const sha256 = createHash("sha256").update(bytes).digest("hex");
const id = "fixture.articulation-ribbon";
const record = {
  id,
  path: `/models/catalog/${sha256}.glb`,
  sizeBytes: bytes.byteLength,
  sha256,
  tags: [],
  ...(await inspectCatalogGlb(bytes, {
    runtimeProfile: "orbsie.catalog-articulation/v1",
    ...(nodeIndex !== undefined ? { nodeIndices: [nodeIndex] } : {}),
    ...(editedParts ? { editableNodeIndices: [3, 4] } : {}),
  })),
};
const clip = sourcePath
  ? record.runtimeProfile.clips.find(({ name }) => /walk|run/i.test(name))
  : undefined;
const scale = 5 / Math.max(...record.bounds.size);
const attachment = record.runtimeProfile.nodes?.[0];
const actionClip = clip?.id;
if (attachment && sourcePath) {
  assert.equal(attachment.id, "node-6");
  assert.equal(attachment.name, "arm-right");
}
const attachedLantern = attachment
  ? {
      id: "lantern",
      label: "Attached lantern",
      stage: "ready",
      color: "#ffdd00",
      geometry: { kind: "crystal", detail: "refined", tint: "#ffdd00" },
      light: { color: "#ffd965", intensity: 0, distance: 4 },
      position: [-0.2903852, 0, 0.03044685],
      scale: [0.12, 0.12, 0.12],
      attachment: { parentEntityId: "ribbon", nodeId: attachment.id },
    }
  : undefined;
if (editedParts) {
  assert.deepEqual(record.runtimeProfile.parts, [
    { id: "node-3", name: "tail" },
    { id: "node-4", name: "leg-back-left" },
  ]);
}
const tailEdit = {
  partId: "node-3",
  tint: "#fa12ad",
  offset: [0, 0.18, 0],
  scale: [1.3, 1.25, 1.3],
};
const project = {
  version: 1,
  id: "b727008a-4309-48a9-b348-5897d5d38fb6",
  title: "Catalog articulation browser fixture",
  seed: 42,
  revision: 0,
  entities: [
    {
      id: "ribbon",
      label: "Skinned ribbon",
      stage: "ready",
      position: [
        (-(record.bounds.min[0] + record.bounds.max[0]) / 2) * scale,
        -record.bounds.min[1] * scale,
        (-(record.bounds.min[2] + record.bounds.max[2]) / 2) * scale,
      ],
      scale: [scale, scale, scale],
      color: "#ff00ab",
      geometry: {
        kind: "asset",
        assetId: id,
        ...(sourcePath
          ? {
              animationClip: attachment ? undefined : clip?.id,
              tint: editedParts ? "#09cdf0" : "#fa12ad",
              ...(editedParts ? { partEdits: [tailEdit] } : {}),
            }
          : {}),
      },
    },
    ...(attachedLantern ? [attachedLantern] : []),
  ],
  ...(attachedLantern && actionClip
    ? {
        game: {
          rules: [
            {
              id: "switch-motion",
              trigger: { type: "input", action: "jump" },
              actions: [
                {
                  type: "set_animation",
                  entityId: "ribbon",
                  clipId: actionClip,
                  blendSeconds: 0.2,
                },
                { type: "set_light", entityId: "lantern", intensity: 2 },
              ],
            },
          ],
        },
      }
    : {}),
  environment: { sky: "#acc9e2", ground: "#344b45", water: "#70aabb" },
  messages: [],
};
const editorProject =
  editedParts || (attachedLantern && sourcePath)
    ? {
        ...project,
        entities: project.entities.map((entity) =>
          entity.id === "ribbon"
            ? {
                ...entity,
                geometry: {
                  ...entity.geometry,
                  animationClip: actionClip,
                  ...(editedParts ? { partEdits: undefined } : {}),
                },
              }
            : entity,
        ),
      }
    : project;
const packed = await packCatalogAssets(
  {
    schemaVersion: "orbsie.asset-catalog/v1",
    catalogVersion: "fixture",
    assets: [record],
    sources: [],
  },
  async () => bytes,
);
assert.deepEqual(packed[record.path.slice(1)], bytes);

const buildOptions = {
  absWorkingDir: process.cwd(),
  bundle: true,
  jsx: "automatic",
  format: "esm",
  alias: { "@": "./src" },
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
};
const [editor, player] = await Promise.all([
  build({
    ...buildOptions,
    outfile: "editor.js",
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
import { createRoot } from "react-dom/client";
import World from "./src/components/world";
import { useOrb } from "./src/lib/store";
import { applyOperation } from "./src/lib/protocol";
import { installWorldPlaybackAssets } from "./src/lib/asset-playback-catalog";
import "./src/player/player.css";
const root = createRoot(document.getElementById("root"));
installWorldPlaybackAssets(${JSON.stringify({ schemaVersion: "orbsie.asset-catalog/v1", assets: [record] })}, [${JSON.stringify(id)}]);
await useOrb.getState().load(${JSON.stringify(editorProject)});
Object.assign(window, {
  fixtureError: () => useOrb.getState().error,
  fixtureApplyTailEdit: () => {
    const state = useOrb.getState();
    const { project } = applyOperation(state.project, {
      version: 1, projectId: state.project.id, runId: "parts-witness",
      operationId: "edit-tail", sequence: 1, baseRevision: state.project.revision,
      command: { type: "set_catalog_part", id: "ribbon", partId: ${JSON.stringify(tailEdit.partId)},
        edit: ${JSON.stringify({ tint: tailEdit.tint, offset: tailEdit.offset, scale: tailEdit.scale })} },
    }, { runId: "parts-witness", sequence: 0, seen: new Set() });
    state.set({ project });
  },
  fixturePause: () => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  },
  fixtureResume: () => {
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  },
});
root.render(
  <main>
    <div className="canvas">
      <World initialNavigationDistance={12} onRendererReady={renderer => {window.fixtureRenderer = renderer; document.querySelector("main").dataset.ready = "true"}} />
    </div>
  </main>
);
`,
    },
  }),
  build({
    ...buildOptions,
    entryPoints: ["src/player/main.tsx"],
    outfile: "runtime.js",
    define: {
      ...buildOptions.define,
      ORBSIE_SCOPED_PLAYBACK: "true",
      ORBSIE_STANDALONE_PLAYER: "true",
      ORBSIE_STANDALONE_ASSET_WORKER: JSON.stringify(
        "./asset-geometry-worker.js",
      ),
    },
  }),
]);

const html = (script) =>
  `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="./${script}.css"><div id="root"></div><script type="module" src="./${script}.js"></script>`;
const resources = new Map([
  ["/", ["text/html", html("editor")]],
  ["/offline/", ["text/html", html("runtime")]],
  ["/offline/project.json", ["application/json", JSON.stringify(project)]],
  [
    `/offline/${USED_CATALOG_PATH}`,
    ["application/json", packed[USED_CATALOG_PATH]],
  ],
  [record.path, ["model/gltf-binary", bytes]],
  [
    `/offline${record.path}`,
    ["model/gltf-binary", packed[record.path.slice(1)]],
  ],
]);
for (const output of [...editor.outputFiles, ...player.outputFiles]) {
  const name = output.path.split("/").at(-1);
  const prefix = name.startsWith("runtime") ? "/offline/" : "/";
  resources.set(`${prefix}${name}`, [
    name.endsWith(".js") ? "text/javascript" : "text/css",
    output.contents,
  ]);
}

const requested = new Set();
const server = createServer((request, response) => {
  requested.add(request.url);
  const resource = resources.get(request.url);
  if (!resource) return response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": resource[0] }).end(resource[1]);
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
  const report = [];
  for (const [path, mode] of [
    ["/", "editor-webgl"],
    ["/offline/", "offline-software"],
  ]) {
    const context = await browser.newContext({
      viewport: { width: 800, height: 600 },
    });
    const page = await context.newPage();
    try {
      const pageErrors = [];
      const externalRequests = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await page.route("**/*", (route) => {
        if (route.request().url().startsWith(origin)) return route.continue();
        externalRequests.push(route.request().url());
        return route.abort();
      });
      if (mode === "offline-software") {
        await page.addInitScript(() => {
          const getParameter = WebGL2RenderingContext.prototype.getParameter;
          WebGL2RenderingContext.prototype.getParameter = function (name) {
            if (name === 0x9246)
              return "Android Emulator OpenGL ES Translator (Google SwiftShader)";
            return getParameter.call(this, name);
          };
        });
      }
      await page.goto(origin + path);
      try {
        await page
          .locator('main[data-ready="true"]')
          .waitFor({ timeout: 20_000 });
      } catch (error) {
        throw new Error(
          `${mode} never became ready: ${await page.locator("body").innerText()} ${pageErrors.join("; ")}`,
          { cause: error },
        );
      }
      // Wait for background colors and the shared formation transition to settle.
      await page.waitForTimeout(1200);
      const silhouette = async (verify = true) => {
        const { data, info } = await sharp(
          await page.locator("canvas").first().screenshot(),
        )
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        let pixels = 0;
        let cyanPixels = 0;
        let xSum = 0;
        let amberPixels = 0;
        let amberXSum = 0;
        let amberYSum = 0;
        for (let i = 0; i < data.length; i += info.channels) {
          const [r, g, b] = data.subarray(i, i + 3);
          if (g > 55 && g > r * 1.6 && b > r * 1.6) cyanPixels++;
          if (r > 55 && r > g * 1.55 && b > g * 1.25) {
            pixels++;
            xSum += (i / info.channels) % info.width;
          }
          if (
            attachedLantern &&
            r > 90 &&
            g > 65 &&
            r > g * 0.9 &&
            g > b * 2.5
          ) {
            amberPixels++;
            amberXSum += (i / info.channels) % info.width;
            amberYSum += Math.floor(i / (info.channels * info.width));
          }
        }
        if (verify)
          assert(
            pixels > 40,
            `${mode} rig must draw more than 40 magenta pixels, got ${pixels}`,
          );
        if (attachedLantern)
          assert(
            amberPixels > 20,
            `${mode} lantern needs a visible amber mesh, got ${amberPixels}px`,
          );
        return {
          pixels,
          cyanPixels,
          x: xSum / pixels,
          ...(attachedLantern
            ? {
                lantern: {
                  x: amberXSum / amberPixels,
                  y: amberYSum / amberPixels,
                  pixels: amberPixels,
                },
              }
            : {}),
        };
      };
      if (editedParts) {
        let baseline;
        if (mode === "editor-webgl") {
          baseline = await silhouette(false);
          assert(
            baseline.cyanPixels > 200 && baseline.pixels < 10,
            "The unedited fox should be cyan.",
          );
          await page.evaluate(() => window.fixtureApplyTailEdit());
          await page.waitForTimeout(1200);
        } else {
          assert(requested.has(`/offline${record.path}`));
          assert((await page.locator(".software-world canvas").count()) > 0);
        }
        const edit = await silhouette();
        assert(
          edit.cyanPixels > 200 && edit.cyanPixels > edit.pixels * 1.5,
          "The edited fox must retain a distinct cyan body and magenta tail.",
        );
        if (baseline)
          assert(
            edit.cyanPixels > baseline.cyanPixels * 0.65,
            "Editing the selected tail must preserve the unrelated body.",
          );
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(externalRequests, []);
        report.push({
          mode,
          sourcePart: "node-3",
          bodyPixels: edit.cyanPixels,
          tailPixels: edit.pixels,
          ...(baseline ? { baselineBodyPixels: baseline.cyanPixels } : {}),
        });
        continue;
      }
      const beforeInput = await silhouette();
      if (mode === "offline-software" && attachedLantern) {
        await page.getByRole("region", { name: "Gameplay area" }).focus();
        await page.keyboard.press("Space");
      }
      const poses = [beforeInput];
      for (let sample = 0; sample < 7; sample++) poses.push(await silhouette());
      const x = poses.map((pose) => pose.x);
      const motionPixels = Math.max(...x) - Math.min(...x);
      assert(
        motionPixels > (sourcePath ? 1 : 6),
        `${mode} skin must move on canvas, got ${motionPixels}px`,
      );
      let attachmentMotionPixels;
      if (attachedLantern) {
        attachmentMotionPixels = Math.max(
          ...poses.map(({ lantern }) =>
            Math.hypot(
              lantern.x - poses[0].lantern.x,
              lantern.y - poses[0].lantern.y,
            ),
          ),
        );
        assert(
          attachmentMotionPixels > 2,
          `${mode} attachment must visibly follow its rig`,
        );
      }
      let pausedPixels;
      if (mode === "editor-webgl") {
        assert.equal(
          await page.evaluate(() => window.fixtureRenderer),
          "webgl",
        );
        await page.evaluate(() => window.fixturePause());
        const paused = await silhouette();
        pausedPixels = Math.abs((await silhouette()).x - paused.x);
        assert(pausedPixels < 2, `paused editor skin moved ${pausedPixels}px`);
        await page.evaluate(() => window.fixtureResume());
        assert.equal(await page.evaluate(() => window.fixtureError()), "");
      } else {
        assert(requested.has(`/offline${record.path}`));
        assert((await page.locator(".software-world canvas").count()) > 0);
        await page
          .getByRole("button", { name: "Restart", exact: false })
          .first()
          .click();
        await silhouette();
      }
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(externalRequests, []);
      report.push({
        mode,
        motionPixels,
        pausedPixels,
        attachmentMotionPixels,
        visiblePixels: poses[0].pixels,
      });
    } finally {
      await context.close();
    }
  }
  console.log(
    JSON.stringify(
      { assetId: id, sha256, bytes: bytes.length, report },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  server.close();
}
