#!/usr/bin/env node
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { build } from "esbuild";
import { playerStubPlugin } from "./player-stubs/player-build.mjs";
import { chromium, expect } from "@playwright/test";

const standalone = process.argv.includes("--standalone");
const measureOnly = process.argv.includes("--measure-only");
const defaultHeading = process.argv.includes("--default-heading");
const resetNorth = process.argv.includes("--reset-north");
// Standalone players start Play on their fixed 0.5 rad movement basis, like
// the editor's default heading, so screen-up and Up agree everywhere.
const cameraHeading = resetNorth
  ? 0
  : standalone || defaultHeading
    ? (0.5 * 180) / Math.PI
    : 180;

const fixture = `
import { createRoot } from "react-dom/client";
import { useState } from "react";
import World from "./src/components/world";
import { useOrb } from "./src/lib/store";
import { blankProject } from "./src/lib/protocol";
import { captureSceneReview } from "./src/lib/scene-review-capture";
import { WORLD_NAVIGATION_PLAY_MIN_DISTANCE } from "./src/lib/world-navigation";
import { beginPlayerPointerInput, endPlayerPointerInput } from "./src/lib/player-input";

const project = { ...blankProject(), id: "play-heading-fixture", revision: 1, entities: [{
  id: "marker", label: "Marker", position: [0, 1, 7], scale: [1, 1, 1],
  color: "#fa6201", stage: "ready", geometry: { kind: "platform", detail: "refined" },
}] };
useOrb.setState({ project, phase: "editing", playing: ${standalone}, readOnly: ${standalone}, building: false });
window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
window.readPlayCamera = async (renderer) => (await captureSceneReview({
  projectId: project.id, revision: project.revision, renderer, timeoutMs: 10000,
})).cameraView;
function Fixture() {
  const [cameraHost, setCameraHost] = useState(null);
  return <>
  <World initialNavigationDistance={${standalone} ? WORLD_NAVIGATION_PLAY_MIN_DISTANCE : undefined}
    cameraControlsHost={${standalone || resetNorth} ? undefined : cameraHost} />
  <div className="play-toolbar" ref={setCameraHost} />
  <div className="controls">
    <button onClick={() => useOrb.getState().set({ playing: true })}>Play</button>
    <button onClick={() => useOrb.getState().set({ playing: false })}>Edit</button>
    <button onPointerDown={(event) => beginPlayerPointerInput(event, "w")}
      onPointerUp={(event) => endPlayerPointerInput(event, "w")}
      onPointerCancel={(event) => endPlayerPointerInput(event, "w")}>Move up</button>
  </div>
  </>;
}
createRoot(document.getElementById("root")).render(<Fixture />);
`;

const {
  outputFiles: [bundle],
  metafile,
} = await build({
  stdin: {
    contents: fixture,
    resolveDir: process.cwd(),
    sourcefile: "play-heading-fixture.tsx",
    loader: "tsx",
  },
  bundle: true,
  platform: "browser",
  format: "esm",
  jsx: "automatic",
  define: {
    "process.env.NODE_ENV": '"production"',
    ...(standalone ? { ORBSIE_STANDALONE_PLAYER: "true" } : {}),
  },
  // The shipped standalone runtime replaces landing-art and editor-only
  // modules with stand-ins; exercise that same slimmed runtime here.
  ...(standalone ? { plugins: [playerStubPlugin], metafile: true } : {}),
  write: false,
});
if (standalone)
  assert.ok(
    metafile.inputs["scripts/player-stubs/landing-art.ts"],
    "The standalone fixture must bundle the slimmed player runtime.",
  );

const server = createServer((request, response) => {
  if (request.url === "/fixture.js") {
    response.setHeader("Content-Type", "text/javascript");
    return response.end(bundle.contents);
  }
  if (request.url === "/") {
    response.setHeader("Content-Type", "text/html");
    return response.end(
      '<!doctype html><title>Play heading fixture</title><style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden}canvas{display:block;width:100%;height:100%}.controls,.world-navigation-controls,.play-toolbar{position:fixed;z-index:2}.controls{left:8px;bottom:8px;touch-action:none}.world-navigation-controls,.play-toolbar{right:8px;top:8px}.editor-camera-controls{display:flex}.software-world{position:absolute;inset:0}</style><div id="root"></div><script type="module" src="/fixture.js"></script>',
    );
  }
  response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
function headingFromCamera({ forward }) {
  return (Math.atan2(-forward[0], -forward[2]) * 180) / Math.PI;
}

let browser;
try {
  browser = await chromium.launch({
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  const samples = [];
  for (const renderer of ["webgl", "software"]) {
    const context = await browser.newContext({
      viewport: { width: 900, height: 630 },
      hasTouch: true,
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort(),
    );
    if (renderer === "software")
      await context.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
          return kind.startsWith("webgl")
            ? null
            : getContext.call(this, kind, ...args);
        };
      });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin);
    const readCamera = () =>
      page.evaluate((mode) => window.readPlayCamera(mode), renderer);
    let editCamera;
    if (!standalone) {
      const compass = page.getByRole("button", { name: /^Reset north/ });
      const zoomIn = page.getByRole("button", { name: /^Zoom in/ });
      await expect(zoomIn).toBeEnabled({ timeout: 15000 });
      if (resetNorth) {
        // Exercise the same explicit command through the player overlay.
        await compass.click();
        await expect(compass).toHaveAccessibleName(
          "Reset north. Current heading 0 degrees.",
        );
      } else if (!defaultHeading) {
        const box = await page.locator("canvas").first().boundingBox();
        assert(box);
        await page.mouse.move(box.x + box.width / 8, box.y + box.height / 4);
        await page.mouse.down({ button: "right" });
        await page.mouse.move(
          box.x + (box.width * 5) / 8,
          box.y + box.height / 4,
        );
        await page.mouse.up({ button: "right" });
      }
      const editHeading = defaultHeading || resetNorth ? 0 : 180;
      await expect
        .poll(async () => headingFromCamera(await readCamera()))
        .toBeCloseTo(editHeading, 7);
      editCamera = await readCamera();
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await expect(zoomIn).toHaveCount(0);
    }
    const read = () => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
    await expect
      .poll(async () => (await read())?.renderer, { timeout: 15000 })
      .toBe(renderer);
    await expect
      .poll(async () => headingFromCamera(await readCamera()))
      .toBeCloseTo(cameraHeading, 7);
    const camera = await readCamera();
    const flatLength = Math.hypot(camera.forward[0], camera.forward[2]);
    const forward = [
      camera.forward[0] / flatLength,
      camera.forward[2] / flatLength,
    ];
    const right = [-forward[1], forward[0]];
    async function measure(input, down, up) {
      const {
        player: { position: start },
      } = await read();
      await down();
      try {
        await expect
          .poll(
            async () => {
              const {
                player: { position: end },
              } = await read();
              return Math.hypot(end[0] - start[0], end[2] - start[2]);
            },
            { timeout: 10000 },
          )
          .toBeGreaterThan(0.62);
      } finally {
        await up();
      }
      const {
        player: { position: end },
      } = await read();
      const dx = end[0] - start[0];
      const dz = end[2] - start[2];
      const worldDistance = Math.hypot(dx, dz);
      samples.push({
        renderer,
        input,
        cameraHeading,
        cameraForward: camera.forward,
        worldDelta: [dx, dz],
        rightAlignment: (right[0] * dx + right[1] * dz) / worldDistance,
        forwardAlignment: (forward[0] * dx + forward[1] * dz) / worldDistance,
      });
    }
    await measure(
      "keyboard ArrowRight",
      () => page.keyboard.down("ArrowRight"),
      () => page.keyboard.up("ArrowRight"),
    );
    const button = await page
      .getByRole("button", { name: "Move up" })
      .boundingBox();
    assert(button);
    const cdp = await context.newCDPSession(page);
    await measure(
      "touch Move up",
      () =>
        cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [
            { x: button.x + button.width / 2, y: button.y + button.height / 2 },
          ],
        }),
      () =>
        cdp.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        }),
    );
    if (editCamera) {
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await expect.poll(readCamera).toEqual(editCamera);
    }
    assert.deepEqual(
      errors.filter(
        (error) =>
          renderer !== "software" ||
          error !== "THREE.WebGLRenderer: Error creating WebGL context.",
      ),
      [],
    );
    await context.close();
  }
  console.log(JSON.stringify({ standalone, samples }, null, 2));
  if (!measureOnly) {
    for (const sample of samples) {
      const keyboard = sample.input.startsWith("keyboard");
      const alignment = keyboard
        ? sample.rightAlignment
        : sample.forwardAlignment;
      const drift = keyboard ? sample.forwardAlignment : sample.rightAlignment;
      // Every renderer and runtime moves exactly along the camera's axes.
      assert(Math.abs(alignment - 1) < 1e-5, JSON.stringify(sample));
      assert(Math.abs(drift) < 1e-5, JSON.stringify(sample));
    }
  }
} finally {
  await browser?.close();
  server.close();
}
