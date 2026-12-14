#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { strFromU8, unzipSync } from "fflate";
import sharp from "sharp";
import { Euler, Quaternion, Vector3 } from "three";

const [manifestPath, outputDirectory] = process.argv.slice(2);
if (!manifestPath || !outputDirectory)
  throw Error(
    "Pass the staged Mini Forest animation manifest-additions.json and a new evidence directory.",
  );

const root = process.cwd();
const directory = resolve(outputDirectory);
await mkdir(directory);
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const asset = manifest.assets.find(
  ({ id }) => id === "kenney.mini-forest.character-archer",
);
const source = manifest.source;
const archerSha =
  "5f6a75cbeb9360d98f1fdb785345b632ad767f45bebe8fdcdf28ee0349a5e4a2";
assert.equal(asset?.sha256, archerSha);
assert.equal(source?.sourceId, asset.sourceId);
assert(
  asset.runtimeProfile.nodes.some(
    ({ id, name }) => id === "node-6" && name === "arm-right",
  ),
);
const walk = asset.runtimeProfile.clips.find(({ name }) => name === "walk");
assert(walk);
const staged = dirname(resolve(manifestPath));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const model = await readFile(
  join(staged, "objects/catalog/v1/models/sha256", archerSha + ".glb"),
);
const exactLicense = await readFile(
  join(
    staged,
    "objects/catalog/v1/licenses/sha256",
    source.license.textSha256 + ".txt",
  ),
);
assert.equal(hash(model), archerSha);
assert.equal(hash(exactLicense), source.license.textSha256);
const scopedCatalog = {
  schemaVersion: "orbsie.asset-catalog/v1",
  catalogVersion: "storybook-pilot",
  assets: [asset],
  sources: [source],
};
const radius = 3;
const center = [0, 0, 0];

function surface(x, z, elevation = 0) {
  const up = new Vector3(
    x,
    Math.sqrt(radius ** 2 - x ** 2 - z ** 2),
    z,
  ).normalize();
  const rotation = new Euler().setFromQuaternion(
    new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), up),
  );
  return {
    position: up.multiplyScalar(radius + elevation).toArray(),
    rotation: [rotation.x, rotation.y, rotation.z],
  };
}

function parts(id, label, where, pieces, extras = {}) {
  return {
    id,
    label,
    stage: "ready",
    color: pieces[0].color,
    ...where,
    geometry: { kind: "custom", detail: "refined", parts: pieces },
    ...extras,
  };
}

const part = (shape, position, scale, color) => ({
  shape,
  position,
  scale,
  color,
});
const fixture = {
  version: 1,
  id: "afdeceb1-5c6c-4d12-8427-0d8df5417ccc",
  title: "Night on the lantern planet",
  seed: 42,
  revision: 0,
  entities: [
    parts("planet", "Blue stone world", { position: center }, [
      part("sphere", [0, 0, 0], [radius, radius, radius], "#285477"),
    ]),
    {
      id: "archer",
      label: "Forest stargazer",
      stage: "ready",
      color: "#ffffff",
      ...surface(-0.74, -0.53),
      scale: [1.65, 1.65, 1.65],
      geometry: {
        kind: "asset",
        assetId: asset.id,
        detail: "refined",
        animationClip: "clip-0",
      },
    },
    parts(
      "hand-lantern",
      "Hand lantern",
      { position: [-0.2903852, 0, 0.03044685] },
      [
        part("box", [0, -0.055, 0], [0.112, 0.114, 0.094], "#fb18d4"),
        part("box", [0, -0.124, 0], [0.128, 0.021, 0.108], "#714834"),
        part("box", [0, 0.012, 0], [0.128, 0.021, 0.108], "#714834"),
      ],
      {
        attachment: { parentEntityId: "archer", nodeId: "node-6" },
        light: { color: "#f16cbc", distance: 0.54, intensity: 0.25 },
      },
    ),
    parts("post", "Lantern post", surface(0.67, -0.48), [
      part("box", [0, 0.325, 0], [0.09, 0.65, 0.09], "#613e27"),
      part("box", [0, 0.69, 0.07], [0.28, 0.09, 0.26], "#594835"),
    ]),
    parts("post-lamp", "Warm lamp emitter", surface(0.75, -0.39, 0.57), [
      part("sphere", [0, 0, -0.075], [0.096, 0.093, 0.095], "#d8b378"),
    ]),
    parts("lamp-switch", "Turquoise lamp switch", surface(0.75, 0.43, 0.23), [
      part("box", [0, 0, 0], [0.25, 0.25, 0.15], "#09dddf"),
      part("box", [0, -0.155, 0], [0.1, 0.22, 0.1], "#514131"),
    ]),
    parts(
      "receiver",
      "Stone landing beside the lamp",
      surface(1.45, -0.27, 0.055),
      [
        part("box", [0, 0, 0], [0.57, 0.06, 0.48], "#8c8d91"),
        part("box", [0, 0.037, 0.17], [0.047, 0.018, 0.047], "#ff28f8"),
      ],
    ),
    parts(
      "reference",
      "Stone reference outside the lamp radius",
      surface(-1.39, 0.1, 0.054),
      [
        part("box", [0, 0, 0], [0.57, 0.06, 0.48], "#8c8d91"),
        part("box", [0, 0.037, 0.17], [0.047, 0.018, 0.047], "#47f342"),
      ],
    ),
    parts(
      "rose",
      "Rose on the first arc",
      surface(0, -2.12, 0.19),
      [
        part("box", [0, -0.12, 0], [0.045, 0.33, 0.045], "#388354"),
        part("sphere", [0, 0.055, 0], [0.14, 0.1, 0.14], "#ea5156"),
      ],
      { behavior: { type: "collect" } },
    ),
  ],
  environment: {
    sky: "#151a38",
    ground: "#e05029",
    water: "#4b74ad",
    artDirection: {
      lighting: { ambient: 0.6, keyIntensity: 0.7, keyColor: "#b8c7eb" },
    },
  },
  game: {
    controller: { type: "planet", center, radius },
    instructions:
      "Tap the turquoise switch, watch the stargazer and walk around the little planet.",
    variables: [],
    rules: [
      {
        id: "walk-cycle",
        trigger: { type: "start" },
        conditions: [],
        actions: [
          {
            type: "set_animation",
            entityId: "archer",
            clipId: walk.id,
            blendSeconds: 0.2,
          },
        ],
      },
      {
        id: "rose-score",
        trigger: { type: "collect", entityId: "rose" },
        conditions: [],
        actions: [{ type: "add_score", amount: 1 }],
      },
    ],
  },
  messages: [],
};
const prefab = {
  version: 1,
  id: "night",
  kind: "lamp",
  targetId: "post-lamp",
  triggerId: "lamp-switch",
  light: { color: "#ffc173", intensity: 17, distance: 1.8 },
};

const scratch = await mkdtemp(join(dirname(directory), ".storybook-pilot-"));
const run = promisify(execFile);
const report = {
  passed: false,
  title: fixture.title,
  source: "",
  asset: {
    id: asset.id,
    sha256: archerSha,
    bytes: model.length,
    clip: walk,
    nodeId: "node-6",
  },
  apiCalls: [],
  externalRequests: [],
  pageErrors: [],
  modes: [],
};
let activeContext;
let server;
let offlineServer;

const builder = {
  absWorkingDir: root,
  bundle: true,
  write: false,
  alias: { "@": "./src" },
  logLevel: "warning",
};
const pageHtml = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/editor.css"><style>nav.fixture {position:absolute;z-index:9;left:6px;top:6px}nav.fixture button {margin-right:3px}</style><div id="root"></div><script type="module" src="/editor.js"></script>`;
const contentType = (path) =>
  path.endsWith(".js")
    ? "text/javascript"
    : path.endsWith(".css")
      ? "text/css"
      : path.endsWith(".json")
        ? "application/json"
        : path.endsWith(".glb")
          ? "model/gltf-binary"
          : "text/html";
const origins = {};
function originServer(handle) {
  const instance = createServer(handle);
  return new Promise((done, reject) => {
    instance.once("error", reject);
    instance.listen(0, "127.0.0.1", () => done(instance));
  });
}
function respond(response, path, bytes) {
  if (!bytes) return response.writeHead(404).end();
  response
    .writeHead(200, {
      "Content-Type": contentType(path),
      "Cache-Control": "no-store",
    })
    .end(bytes);
}

function centroid(raster, test, name, minimum = 5) {
  const { data, info } = raster;
  let pixels = 0;
  let x = 0;
  let y = 0;
  for (let index = 0; index < data.length; index += info.channels) {
    const [r, g, b] = data.subarray(index, index + 3);
    const position = index / info.channels;
    const px = position % info.width;
    const py = Math.floor(position / info.width);
    if (!test(r, g, b, px / info.width, py / info.height)) continue;
    x += px;
    y += py;
    pixels++;
  }
  assert(pixels >= minimum, `Insufficient ${name} pixels (${pixels})`);
  return { x: x / pixels, y: y / pixels, pixels };
}
function meanArea(raster, area) {
  const { data, info } = raster;
  const results = [0, 0, 0];
  let pixels = 0;
  for (let y = area.y; y < area.y + area.height; y++)
    for (let x = area.x; x < area.x + area.width; x++) {
      assert(x >= 0 && x < info.width && y >= 0 && y < info.height);
      const index = (y * info.width + x) * info.channels;
      for (let i = 0; i < 3; i++) results[i] += data[index + i];
      pixels++;
    }
  return results.map((sum) => sum / pixels);
}
const rgba = (r, g, b) =>
  r < 115 && g > 105 && b > 115 && g > r + 42 && b > r + 52;
const pink = (r, g, b) => r > 70 && r > g + 31 && b > g + 30;
const lanternPixels = (r, g, b, x) => x < 0.5 && pink(r, g, b);
const separation = (first, second) =>
  Math.hypot(...first.map((n, i) => n - second[i]));
const frame = async (page, name) => {
  const bytes = await page
    .locator("canvas")
    .first()
    .screenshot(name ? { path: join(directory, name + ".png") } : {});
  return sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
};
const observed = (page, predicate, argument) =>
  page
    .waitForFunction(predicate, argument, { timeout: 20_000 })
    .then((handle) => handle.jsonValue());
const state = (page) =>
  observed(page, () => {
    const current = window.__ORBSIE_GAMEPLAY_READ__?.();
    return current?.playing && current.player.planet?.grounded && current;
  });

try {
  report.source = (
    await run("git", ["rev-parse", "HEAD"], { cwd: root })
  ).stdout.trim();
  await Promise.all(
    [
      "src",
      "scripts",
      "assets",
      "LICENSE",
      "tsconfig.json",
      "package.json",
    ].map((path) =>
      cp(join(root, path), join(scratch, path), { recursive: true }),
    ),
  );
  await symlink(
    join(root, "node_modules"),
    join(scratch, "node_modules"),
    "dir",
  );

  const nodeProject = await build({
    ...builder,
    platform: "node",
    format: "cjs",
    stdin: {
      resolveDir: root,
      loader: "ts",
      contents: `
import { addEditorPlaybackAssets } from "./src/lib/asset-playback-catalog";
import { applyOperation, projectSchema } from "./src/lib/protocol";
import { compileInteractionPrefab } from "./src/lib/interaction-prefabs";
addEditorPlaybackAssets(${JSON.stringify(scopedCatalog)}, [${JSON.stringify(asset.id)}]);
let project = projectSchema.parse(${JSON.stringify(fixture)});
const compiled = compileInteractionPrefab(${JSON.stringify(prefab)}, project);
let cursor = {runId:"storybook-pilot", sequence:0, seen:new Set()};
for (const command of compiled.commands) {
  const sequence = cursor.sequence + 1;
  ({project,cursor} = applyOperation(project, {
    version:1, projectId:project.id, runId:cursor.runId,
    sequence, operationId:"storybook-command-"+sequence,
    baseRevision:project.revision, command
  },cursor));
}
export default projectSchema.parse(JSON.parse(JSON.stringify(project)));
`,
    },
  });
  const projectFile = join(scratch, "pilot-project.cjs");
  await writeFile(projectFile, nodeProject.outputFiles[0].contents);
  const project = (await import(pathToFileURL(projectFile).href)).default
    .default;
  assert.equal(project.interactionPrefabs[0].spec.id, prefab.id);
  await writeFile(
    join(directory, "fixture-project.json"),
    JSON.stringify(project, null, 2),
  );

  const [editor] = await Promise.all([
    build({
      ...builder,
      jsx: "automatic",
      format: "esm",
      outfile: "editor.js",
      define: { "process.env.NODE_ENV": '"production"' },
      stdin: {
        resolveDir: root,
        loader: "tsx",
        contents: `
import { createRoot } from "react-dom/client";
import World from "./src/components/world";
import { useOrb } from "./src/lib/store";
import { addEditorPlaybackAssets } from "./src/lib/asset-playback-catalog";
import { exportWorld } from "./src/lib/export";
import "./src/player/player.css";
const seed = ${JSON.stringify(project)};
addEditorPlaybackAssets(${JSON.stringify(scopedCatalog)}, [${JSON.stringify(asset.id)}]);
await useOrb.getState().loadDrafts();
const saved = useOrb.getState().drafts.find(({id}) => id === seed.id);
await useOrb.getState().load(saved ?? seed);
window.fixture = {
  restored: Boolean(saved),
  getProject: () => useOrb.getState().project,
  saved: () => useOrb.getState().saved,
};
const markError = (error) => {document.body.dataset.failure = error.message;};
const root = createRoot(document.getElementById("root"));
root.render(<main>
  <nav className="fixture">
    <button onClick={() => useOrb.getState().set({ playing: true })}>Play</button>
    <button onClick={() => useOrb.getState().save().catch(markError)}>Save draft</button>
    <button onClick={() => {
      const s = useOrb.getState();
      s.set({ reset: s.reset + 1, score: [], gameScore: 0, won: false, lost: false });
    }}>Restart</button>
    <button onClick={() => exportWorld(useOrb.getState().project).catch(markError)}>Download world</button>
  </nav>
  <div className="canvas">
    <World initialNavigationDistance={12} onRendererReady={(renderer) => {
      document.querySelector("main").dataset.renderer = renderer;
    }} />
  </div>
</main>);
`,
      },
    }),
    run(process.execPath, ["scripts/build-player.mjs"], {
      cwd: scratch,
      timeout: 110_000,
    }),
  ]);
  const resources = new Map(
    editor.outputFiles.map((file) => [
      "/" + file.path.split("/").at(-1),
      file.contents,
    ]),
  );
  resources.set("/", pageHtml);
  resources.set(asset.path, model);
  for (const filename of [
    "runtime.js",
    "runtime.css",
    "source.json",
    "generated-geometry-worker.js",
    "asset-geometry-worker.js",
    "asset-standalone-worker.js",
  ]) {
    resources.set(
      "/player/" + filename,
      await readFile(join(scratch, "public/player", filename)),
    );
  }
  server = await originServer((request, response) => {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path !== "/api/catalog/provenance")
      return respond(response, path, resources.get(path));
    report.apiCalls.push(path);
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      try {
        const input = JSON.parse(body);
        assert.deepEqual(input.assetIds, [asset.id]);
        assert.equal(input.includeLicenses, true);
        assert.equal(input.licenseKey, "sha256");
        respond(
          response,
          "provenance.json",
          JSON.stringify({
            ...scopedCatalog,
            licenseKey: "sha256",
            licenseBytes: {
              [source.license.textSha256]: exactLicense.toString("base64"),
            },
          }),
        );
      } catch {
        response.writeHead(400).end();
      }
    });
  });
  origins.editor = `http://127.0.0.1:${server.address().port}`;

  async function open(
    mode,
    origin,
    viewport,
    mobile = false,
    software = false,
  ) {
    const context = await chromium.launchPersistentContext(
      join(scratch, "chrome-" + mode),
      {
        executablePath: process.env.TEST_CHROMIUM,
        args: [
          "--no-sandbox",
          "--use-gl=angle",
          "--use-angle=swiftshader-webgl",
          "--enable-unsafe-swiftshader",
          "--disable-vulkan-surface",
        ],
        downloadsPath: join(scratch, "browser-downloads"),
        viewport,
        isMobile: mobile,
        hasTouch: mobile,
        reducedMotion: "reduce",
        acceptDownloads: true,
        serviceWorkers: "block",
      },
    );
    activeContext = context;
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        report.externalRequests.push({ mode, url: url.origin + url.pathname });
        return route.abort();
      }
      if (
        url.pathname.startsWith("/api/") &&
        (mode !== "editor" || url.pathname !== "/api/catalog/provenance")
      ) {
        report.apiCalls.push(url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    const page = context.pages()[0] ?? (await context.newPage());
    page.on("pageerror", (error) =>
      report.pageErrors.push({ mode, message: error.message }),
    );
    await page.addInitScript((software) => {
      window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
      if (software) {
        const get = WebGL2RenderingContext.prototype.getParameter;
        WebGL2RenderingContext.prototype.getParameter = function (name) {
          return name === 0x9246
            ? "Android Emulator OpenGL ES Translator (Google SwiftShader)"
            : get.call(this, name);
        };
      }
    }, software);
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    return { context, page };
  }

  async function measureLamp(page, mode, mobile) {
    const initial = await state(page);
    const off = await frame(page, mode + "-lamp-off");
    const marker = centroid(off, rgba, "turquoise switch");
    const receiver = centroid(
      off,
      (r, g, b, x) => x > 0.5 && pink(r, g, b),
      "receiver marker",
      2,
    );
    const reference = centroid(
      off,
      (r, g, b, x, y) =>
        x < 0.5 && y > 0.62 && g > 65 && g > r + 26 && g > b + 26,
      "distant reference marker",
      2,
    );
    const { height } = off.info;
    const size = Math.max(4, Math.round(height * 0.011));
    // Fix the regions from the untouched frame, using the authored tile markers.
    const square = (x, y) => ({
      x: Math.round(x - size / 2),
      y: Math.round(y - size / 2),
      width: size,
      height: size,
    });
    const receiverArea = square(
      receiver.x - height * 0.017,
      receiver.y - height * 0.011,
    );
    const referenceArea = square(
      reference.x + height * 0.01,
      reference.y - height * 0.013,
    );
    const neutral = await frame(page, mode + "-lamp-no-input");
    const canvas = await page.locator("canvas").first().boundingBox();
    const x = canvas.x + (marker.x * canvas.width) / off.info.width;
    const y = canvas.y + (marker.y * canvas.height) / off.info.height;
    const tap = () =>
      mobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
    await tap();
    const on = await frame(page, mode + "-lamp-on");
    await tap();
    const back = await frame(page, mode + "-lamp-off-again");

    const samples = (area) => ({
      area,
      before: meanArea(off, area),
      neutral: meanArea(neutral, area),
      lit: meanArea(on, area),
      after: meanArea(back, area),
    });
    const witness = samples(receiverArea);
    const control = samples(referenceArea);
    assert(
      witness.lit[0] - witness.before[0] > 12,
      `${mode} light failed to reach receiver region: ${JSON.stringify({ marker, witness })}`,
    );
    assert(
      separation(witness.neutral, witness.before) < 4,
      `${mode} receiver changed without input`,
    );
    assert(
      separation(witness.after, witness.before) < 4,
      `${mode} no visual return to off state`,
    );
    assert(
      separation(control.lit, control.before) < 5,
      `${mode} distant control unexpectedly brightened: ${JSON.stringify(control)}`,
    );
    const stationary = await state(page);
    assert(
      separation(stationary.player.position, initial.player.position) < 1e-8,
    );
    return { switch: { ...marker, clientX: x, clientY: y }, witness, control };
  }

  function lanternPosition(value) {
    const found = value.entities.find(({ id }) => id === "hand-lantern");
    assert(found, "attached lantern missing from runtime");
    return found.position;
  }
  async function attachmentAndPause(page, mode) {
    const poses = [];
    for (let i = 0; i < 8; i++) {
      const raster = await frame(
        page,
        i === 0
          ? mode + "-attachment-initial"
          : i === 7
            ? mode + "-attachment-moving"
            : undefined,
      );
      const pixel = centroid(raster, lanternPixels, "hand-lantern");
      poses.push({ pixel, position: lanternPosition(await state(page)) });
    }
    const start = poses[0];
    const motion = Math.max(
      ...poses.map((pose) => separation(pose.position, start.position)),
    );
    const pixelMotion = Math.max(
      ...poses.map(({ pixel }) =>
        separation([pixel.x, pixel.y], [start.pixel.x, start.pixel.y]),
      ),
    );
    assert(
      motion > 0.025 && pixelMotion > 1,
      `${mode} attached lantern failed to move: ${motion} and ${pixelMotion}px`,
    );
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: true,
      });
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const first = centroid(
      await frame(page, mode + "-attachment-paused"),
      lanternPixels,
      "paused lantern",
    );
    const last = centroid(await frame(page), lanternPixels, "paused lantern");
    const pausedMotion = separation([last.x, last.y], [first.x, first.y]);
    assert(
      pausedMotion < 1,
      `${mode} attached lantern moved ${pausedMotion}px while hidden`,
    );
    const paused = lanternPosition(await state(page));
    await page.evaluate(() => {
      Reflect.deleteProperty(document, "hidden");
      Reflect.deleteProperty(document, "visibilityState");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await observed(
      page,
      (position) => {
        const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
        const child = frame?.entities.find(({ id }) => id === "hand-lantern");
        return (
          child &&
          Math.hypot(...child.position.map((n, i) => n - position[i])) >
            0.025 &&
          frame
        );
      },
      paused,
    );
    return { poses, motion, pixelMotion, pausedMotion };
  }

  async function restart(page, previousGeneration) {
    await page
      .getByRole("button", { name: /Restart/ })
      .first()
      .click();
    return observed(
      page,
      (previous) => {
        const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
        return frame?.sessionGeneration > previous && frame;
      },
      previousGeneration,
    );
  }

  async function walkAndRestart(page, mode, lamp, mobile) {
    const start = await state(page);
    const phases = [];
    for (const [name, y, z] of [
      ["first-equator", 0, -1],
      ["south", -1, 0],
      ["second-equator", 0, 1],
      ["north", 1, 0],
    ]) {
      await page.keyboard.down("w");
      try {
        const next = await observed(
          page,
          ([y, z]) => {
            const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
            const up = frame?.player.planet?.up;
            return up && up[1] * y + up[2] * z > 0.997 && frame;
          },
          [y, z],
        );
        assert(next.player.planet.grounded);
        assert(
          Math.abs(Math.hypot(...next.player.position) - (radius + 0.42)) <
            1e-5,
        );
        assert.equal(next.gameScore, 1);
        phases.push({ name, player: next.player });
      } finally {
        await page.keyboard.up("w");
      }
      if (name === "south") await frame(page, mode + "-south");
    }
    const restarted = await restart(page, start.sessionGeneration);
    assert.equal(restarted.gameScore, 0);
    assert(separation(restarted.player.position, start.player.position) < 1e-8);
    const { clientX, clientY } = lamp.switch;
    if (mobile) await page.touchscreen.tap(clientX, clientY);
    else await page.mouse.click(clientX, clientY);
    const litBeforeRestart = meanArea(
      await frame(page, mode + "-restart-from-lit"),
      lamp.witness.area,
    );
    assert(
      litBeforeRestart[0] - lamp.witness.before[0] > 12,
      `${mode} lamp was dim before the reset probe`,
    );
    const reset = await restart(page, restarted.sessionGeneration);
    const offAfterRestart = meanArea(
      await frame(page, mode + "-restart-light-off"),
      lamp.witness.area,
    );
    assert(
      separation(offAfterRestart, lamp.witness.before) < 4,
      `${mode} Restart retained the lit lamp: ${JSON.stringify(offAfterRestart)}`,
    );
    assert(separation(reset.player.position, start.player.position) < 1e-8);
    assert.equal(reset.gameScore, 0);
    return {
      phases,
      restarted: restarted.player,
      litBeforeRestart,
      offAfterRestart,
    };
  }

  const editorTab = await open("editor", origins.editor, {
    width: 960,
    height: 720,
  });
  let exported;
  try {
    const page = editorTab.page;
    await page
      .locator('main[data-renderer="webgl"]')
      .waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Save draft" }).click();
    await observed(page, () => window.fixture?.saved());
    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .locator('main[data-renderer="webgl"]')
      .waitFor({ timeout: 30_000 });
    assert.equal(await page.evaluate(() => window.fixture.restored), true);
    assert.deepEqual(
      await page.evaluate(() => window.fixture.getProject().interactionPrefabs),
      project.interactionPrefabs,
    );
    assert.deepEqual(
      await page.evaluate(
        () =>
          window.fixture
            .getProject()
            .entities.find(({ id }) => id === "hand-lantern").attachment,
      ),
      fixture.entities[2].attachment,
    );
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.evaluate(() => document.activeElement?.blur());
    await state(page);
    const lamp = await measureLamp(page, "editor", false);
    const attachment = await attachmentAndPause(page, "editor");
    const walk = await walkAndRestart(page, "editor", lamp, false);
    const download = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByRole("button", { name: "Download world" }).click();
    const zipPath = join(directory, "storybook-pilot.zip");
    await (await download).saveAs(zipPath);
    const zip = await readFile(zipPath);
    exported = unzipSync(zip);
    assert.equal(hash(exported[asset.path.slice(1)]), archerSha);
    assert.equal(
      hash(exported[source.license.textFile]),
      source.license.textSha256,
    );
    const saved = JSON.parse(strFromU8(exported["project.json"]));
    assert.deepEqual(saved.interactionPrefabs, project.interactionPrefabs);
    assert.deepEqual(saved.entities, project.entities);
    assert.deepEqual(saved.game, project.game);
    const provenance = JSON.parse(
      strFromU8(exported["assets/catalog/used-assets.json"]),
    );
    assert.deepEqual(provenance, scopedCatalog);
    report.export = {
      zipSha256: hash(zip),
      glbSha256: hash(exported[asset.path.slice(1)]),
      licenseSha256: hash(exported[source.license.textFile]),
    };
    report.modes.push({
      mode: "editor",
      renderer: "webgl",
      viewport: page.viewportSize(),
      savedDraftRestored: true,
      lamp,
      attachment,
      walk,
    });
  } finally {
    await editorTab.context.close();
  }
  offlineServer = await originServer((request, response) => {
    const path = new URL(request.url, "http://localhost").pathname;
    const key = path === "/" ? "index.html" : path.slice(1);
    respond(response, key, exported[key]);
  });
  origins.offline = `http://127.0.0.1:${offlineServer.address().port}`;
  for (const [mode, viewport, software] of [
    ["offline-touch", { width: 844, height: 540 }, false],
    ["offline-software", { width: 800, height: 600 }, true],
  ]) {
    const tab = await open(mode, origins.offline, viewport, true, software);
    try {
      const initial = await state(tab.page);
      assert.equal(initial.renderer, software ? "software" : "webgl");
      const lamp = await measureLamp(tab.page, mode, true);
      const attachment = await attachmentAndPause(tab.page, mode);
      const walk = await walkAndRestart(tab.page, mode, lamp, true);
      report.modes.push({
        mode,
        renderer: initial.renderer,
        viewport,
        lamp,
        attachment,
        walk,
      });
    } finally {
      await tab.context.close();
    }
  }
  assert.deepEqual(report.apiCalls, ["/api/catalog/provenance"]);
  assert.deepEqual(report.externalRequests, []);
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
  console.log(
    JSON.stringify({
      passed: true,
      directory,
      modes: report.modes.map(({ mode }) => mode),
      export: report.export,
    }),
  );
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  await activeContext?.close();
  for (const instance of [server, offlineServer])
    if (instance) await new Promise((done) => instance.close(done));
  await rm(scratch, { recursive: true, force: true });
  await writeFile(
    join(directory, "report.json"),
    JSON.stringify(report, null, 2),
  );
}
