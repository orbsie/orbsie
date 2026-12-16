#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import sharp from "sharp";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const directory = resolve(process.argv[2] ?? "/tmp/orbsie-planet-browser");
await mkdir(directory, { recursive: true });

// Both entry points load the same serialized world. Give the flat workspace
// and planet different colors so their pixels can be distinguished.
const center = [2, 1, -3];
const radius = 3;
const pickupAngle = Math.PI / 4;
const project = {
  version: 1,
  id: "b5d22219-dbe4-4af3-a407-c312daa42b1a",
  title: "Spherical world browser fixture",
  seed: 42,
  revision: 0,
  entities: [
    {
      id: "sphere",
      label: "Blue planet",
      stage: "ready",
      position: center,
      scale: [1, 1, 1],
      color: "#288bd0",
      geometry: {
        kind: "custom",
        detail: "refined",
        parts: [
          {
            shape: "sphere",
            position: [0, 0, 0],
            scale: [radius, radius, radius],
            color: "#288bd0",
          },
        ],
      },
    },
    {
      id: "rose",
      label: "Rose",
      stage: "ready",
      position: [
        center[0],
        center[1] + (radius + 0.25) * Math.cos(pickupAngle),
        center[2] - (radius + 0.25) * Math.sin(pickupAngle),
      ],
      rotation: [-pickupAngle, 0, 0],
      scale: [0.45, 0.45, 0.45],
      color: "#fb4389",
      behavior: { type: "collect" },
      geometry: { kind: "crystal", detail: "refined" },
    },
  ],
  environment: { sky: "#172040", ground: "#e04419", water: "#4b74ad" },
  game: {
    controller: { type: "planet", center, radius },
    instructions: "Walk around the planet and collect the rose.",
    variables: [],
    rules: [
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

const options = {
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
    ...options,
    outfile: "editor.js",
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
import { createRoot } from "react-dom/client";
import World from "./src/components/world";
import { useOrb } from "./src/lib/store";
import "./src/player/player.css";
const project = ${JSON.stringify(project)};
const root = createRoot(document.getElementById("root"));
await useOrb.getState().load(project);
window.fixturePlaying = () => useOrb.getState().playing;
root.render(
  <main>
    <button id="play" onClick={() => useOrb.getState().set({ playing: true })}>Play</button>
    <button id="stop" onClick={() => useOrb.getState().set({ playing: false })}>Stop</button>
    <button id="restart" onClick={() => {
      const s = useOrb.getState();
      s.set({ reset: s.reset + 1, score: [], gameScore: 0, won: false, lost: false });
    }}>Restart</button>
    <div className="canvas">
      <World initialNavigationDistance={12}
        onRendererReady={() => { document.querySelector("main").dataset.ready = "true"; }}
      />
    </div>
  </main>
);
`,
    },
  }),
  build({
    ...options,
    entryPoints: ["src/player/main.tsx"],
    outfile: "runtime.js",
    define: {
      ...options.define,
      ORBSIE_SCOPED_PLAYBACK: "true",
      ORBSIE_STANDALONE_PLAYER: "true",
    },
  }),
]);

const html = (script) =>
  `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="./${script}.css"><style>button { position:relative; z-index:2; }</style><div id="root"></div><script type="module" src="./${script}.js"></script>`;
const resources = new Map([
  ["/", ["text/html", html("editor")]],
  ["/offline/", ["text/html", html("runtime")]],
  ["/offline/project.json", ["application/json", JSON.stringify(project)]],
]);
for (const output of [...editor.outputFiles, ...player.outputFiles]) {
  const name = output.path.split("/").at(-1);
  const prefix = name.startsWith("runtime") ? "/offline/" : "/";
  resources.set(`${prefix}${name}`, [
    name.endsWith(".js") ? "text/javascript" : "text/css",
    output.contents,
  ]);
}

const server = createServer((request, response) => {
  const resource = resources.get(request.url);
  if (!resource) return response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": resource[0] }).end(resource[1]);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

async function readPixels(page, path) {
  const screenshot = await page.locator("canvas").first().screenshot({ path });
  const { data, info } = await sharp(screenshot)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let planet = 0;
  let avatar = 0;
  let flatGround = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b] = data.subarray(i, i + 3);
    const pixel = i / info.channels;
    const x = pixel % info.width;
    const y = Math.floor(pixel / info.width);
    if (b > r * 1.7 && g > r * 1.2 && b > 85) planet++;
    if (r > 80 && r > g * 1.65 && g > b * 1.3) flatGround++;
    if (
      x > info.width * 0.38 &&
      x < info.width * 0.62 &&
      y > info.height * 0.37 &&
      y < info.height * 0.67 &&
      r > 100 &&
      r > g + 9 &&
      g > b + 18
    )
      avatar++;
  }
  return { planet, avatar, flatGround };
}

async function waitForState(page, predicate, argument) {
  return await (
    await page.waitForFunction(predicate, argument, { timeout: 25_000 })
  ).jsonValue();
}

const report = {
  passed: false,
  externalRequests: [],
  pageErrors: [],
  passes: [],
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
  for (const [mode, path, renderer] of [
    ["editor-webgl", "/", "webgl"],
    ["standalone-software", "/offline/", "software"],
  ]) {
    const context = await browser.newContext({
      viewport: { width: 800, height: 600 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    try {
      page.on("pageerror", (error) => report.pageErrors.push(error.message));
      await page.route("**/*", (route) => {
        if (new URL(route.request().url()).origin === origin)
          return route.continue();
        report.externalRequests.push(route.request().url());
        return route.abort();
      });
      await page.addInitScript((renderer) => {
        window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
        if (renderer === "software") {
          const getParameter = WebGL2RenderingContext.prototype.getParameter;
          WebGL2RenderingContext.prototype.getParameter = function (name) {
            if (name === 0x9246)
              return "Android Emulator OpenGL ES Translator (Google SwiftShader)";
            return getParameter.call(this, name);
          };
        }
      }, renderer);
      await page.goto(origin + path);
      // The standalone player opens on its start card; Play starts the game.
      if (mode === "standalone-software") await startStandalonePlay(page);
      if (mode === "editor-webgl") {
        await page
          .locator('main[data-ready="true"]')
          .waitFor({ timeout: 20_000 });
        const editing = await readPixels(
          page,
          resolve(directory, "editor-ground.png"),
        );
        assert(
          editing.flatGround > 100,
          "editor flat terrain should be visible before Play",
        );
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await page.evaluate(() => document.activeElement?.blur());
      }
      const start = await waitForState(page, () => {
        const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
        return frame?.playing && frame.player.planet?.grounded && frame;
      });
      assert.equal(start.renderer, renderer);
      assert(
        Math.hypot(
          start.player.planet.up[0],
          start.player.planet.up[1] - 1,
          start.player.planet.up[2],
        ) < 1e-8,
      );
      const poses = [];
      for (const [key, expectedY, expectedZ] of [
        ["first-equator", 0, -1],
        ["south", -1, 0],
        ["second-equator", 0, 1],
        ["north", 1, 0],
      ]) {
        await page.keyboard.down("w");
        const frame = await waitForState(
          page,
          ([y, z]) => {
            const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
            const up = frame?.player.planet?.up;
            return up && up[1] * y + up[2] * z > 0.997 && frame;
          },
          [expectedY, expectedZ],
        );
        await page.keyboard.up("w");
        const pixels = await readPixels(
          page,
          resolve(directory, `${mode}-${key}.png`),
        );
        assert(
          pixels.planet > 1000,
          `${mode}/${key} should show the blue planet`,
        );
        assert(
          pixels.avatar > 4,
          `${mode}/${key} should show the amber avatar crest`,
        );
        assert(
          pixels.flatGround < 50,
          `${mode}/${key} drew flat workspace terrain`,
        );
        assert(frame.player.planet.grounded);
        assert.equal(
          frame.gameScore,
          1,
          `${mode} should collect the rose once`,
        );
        assert(
          Math.abs(
            Math.hypot(...frame.player.position.map((n, i) => n - center[i])) -
              (radius + 0.42),
          ) < 0.00001,
        );
        poses.push({ key, player: frame.player, pixels });

        if (key === "south") {
          await page.keyboard.down("Space");
          const rising = await waitForState(page, () => {
            const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
            return frame?.player.planet?.radialVelocity > 2 && frame;
          });
          await page.keyboard.up("Space");
          const apex = await waitForState(
            page,
            ([centerY, surfaceRadius]) => {
              const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
              return (
                frame?.player.position[1] < centerY - surfaceRadius - 0.7 &&
                frame
              );
            },
            [center[1], radius + 0.42],
          );
          const landed = await waitForState(page, () => {
            const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
            return frame?.player.planet?.grounded && frame;
          });
          assert(rising.player.position[1] < frame.player.position[1]);
          poses.push({
            key: "south-jump",
            rising: rising.player,
            apex: apex.player,
            landed: landed.player,
          });
        }
      }

      // Restart from away from the spawn so the result cannot come from idling.
      await page.keyboard.down("d");
      await waitForState(page, () => {
        const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
        return frame?.player.planet?.up[0] > 0.35;
      });
      await page.keyboard.up("d");
      await page
        .getByRole("button", { name: /Restart/ })
        .first()
        .click();
      const restarted = await waitForState(
        page,
        (previousGeneration) => {
          const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
          return (
            frame?.sessionGeneration > previousGeneration &&
            frame.player.planet &&
            frame
          );
        },
        start.sessionGeneration,
      );
      assert(
        Math.hypot(
          ...restarted.player.planet.up.map(
            (n, i) => n - start.player.planet.up[i],
          ),
        ) < 1e-8,
      );
      assert(
        Math.hypot(
          ...restarted.player.position.map(
            (n, i) => n - start.player.position[i],
          ),
        ) < 1e-8,
      );
      assert.equal(restarted.gameScore, 0);
      assert.deepEqual(restarted.scoreIds, []);
      if (mode === "editor-webgl") {
        await page.getByRole("button", { name: "Stop", exact: true }).click();
        await page.waitForFunction(() => !window.fixturePlaying());
        const pixels = await readPixels(
          page,
          resolve(directory, "editor-ground-restored.png"),
        );
        assert(
          pixels.flatGround > 100,
          "editor terrain should return after Stop",
        );
      }
      report.passes.push({
        mode,
        renderer,
        poses,
        restarted: restarted.player,
      });
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(report.externalRequests, []);
  report.passed = true;
  console.log(
    JSON.stringify({
      passed: true,
      modes: report.passes.map(({ mode }) => mode),
      directory,
    }),
  );
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  await writeFile(
    resolve(directory, "report.json"),
    JSON.stringify(report, null, 2),
  );
}
