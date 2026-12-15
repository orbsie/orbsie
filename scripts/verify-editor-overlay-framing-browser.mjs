#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect, firefox } from "@playwright/test";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    contents: `
      import { createRoot } from "react-dom/client";
      import { PerspectiveCamera, Vector3 } from "three";
      import Orbsie from "./src/components/orbsie";
      import { useOrb } from "./src/lib/store";
      import { blankProject } from "./src/lib/protocol";
      import { sceneReviewCaptureBridge } from "./src/lib/scene-review-capture";
      import { committedWorldNavigationBounds } from "./src/lib/world-navigation-bounds";

      // Read the camera from the renderer's existing scene review source.
      const register = sceneReviewCaptureBridge.register.bind(sceneReviewCaptureBridge);
      let renderer;
      sceneReviewCaptureBridge.register = (source) => {
        renderer = source;
        return register(source);
      };
      window.overlayFrameFixture = {
        enterEditor() {
          useOrb.setState({ phase: "editing" });
        },
        openSaved() {
          useOrb.setState({
            project: {
              ...blankProject(),
              id: "overlay-framing-fixture",
              title: "Overlay framing fixture",
              revision: 1,
              entities: [{
                id: "marker",
                label: "Framing marker",
                position: [0, 0, 0],
                scale: [2, 2, 2],
                color: "#f0ac52",
                stage: "ready",
                geometry: { kind: "rock", detail: "coarse" },
              }],
            },
            phase: "editing",
          });
        },
        measure() {
          const canvas = document.querySelector(".scene canvas");
          const { x, y, width, height } = canvas.getBoundingClientRect();
          const sheet = document.querySelector(".chat-panel").getBoundingClientRect();
          const view = renderer.getCameraView();
          const camera = new PerspectiveCamera(43, width / height);
          camera.position.set(...view.position);
          camera.lookAt(camera.position.clone().add(new Vector3(...view.forward)));
          camera.updateMatrixWorld();
          const [bound] = committedWorldNavigationBounds(useOrb.getState().project);
          const { min, max } = bound;
          const projectY = (point) => y + (1 - point.project(camera).y) * height / 2;
          const center = new Vector3(...min).lerp(new Vector3(...max), 0.5);
          let subjectBottom = -Infinity;
          for (const x of [min[0], max[0]])
            for (const y of [min[1], max[1]])
              for (const z of [min[2], max[2]])
                subjectBottom = Math.max(subjectBottom, projectY(new Vector3(x, y, z)));
          return {
            canvas: [x, y, width, height],
            sheetTop: sheet.top,
            sheetHeight: sheet.height,
            subjectY: projectY(center),
            subjectBottom,
            pose: [...view.position, ...view.forward],
            renderer: renderer.renderer,
          };
        },
      };
      createRoot(document.getElementById("root")).render(<Orbsie />);
    `,
    resolveDir: process.cwd(),
    sourcefile: "editor-overlay-framing-fixture.tsx",
    loader: "tsx",
  },
  bundle: true,
  platform: "browser",
  format: "esm",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  // Editor components import CSS modules; an output path lets esbuild emit
  // their stylesheet next to the bundle.
  outfile: "fixture.js",
  write: false,
});

const css = Buffer.concat([
  await readFile("src/app/globals.css"),
  Buffer.from(outputFiles.find((file) => file.path.endsWith(".css")).contents),
]);
const origin = "https://orbsie-fixture.test";
const files = {
  "/": {
    contentType: "text/html",
    body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/editor.css"><div id="root"></div><script type="module" src="/fixture.js"></script>',
  },
  "/editor.css": { contentType: "text/css", body: css },
  "/fixture.js": {
    contentType: "text/javascript",
    body: Buffer.from(
      outputFiles.find((file) => file.path.endsWith(".js")).contents,
    ),
  },
};

const useFirefox = process.argv.includes("--firefox");
const browser = await (useFirefox ? firefox : chromium).launch({
  executablePath: process.env.ORBSIE_TEST_BROWSER_EXECUTABLE,
  args: useFirefox
    ? []
    : [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
});
try {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: !useFirefox,
      hasTouch: true,
      reducedMotion,
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      const file = url.origin === origin && files[url.pathname];
      return route.fulfill(file || { status: 404 });
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => {
      if (!/Error creating WebGL context/.test(error.message))
        pageErrors.push(error.message);
    });
    await page.goto(origin);
    await expect(page.locator(".scene canvas")).toBeVisible();
    await page.evaluate(() => window.overlayFrameFixture.enterEditor());
    const frame = page.getByRole("button", { name: "Frame content" });
    await expect(frame).toBeEnabled();
    const zoom = page.getByRole("button", { name: /^Zoom in, currently/ });
    const handle = page.locator(".sheet-handle");
    const measure = () =>
      page.evaluate(() => window.overlayFrameFixture.measure());
    // With motion allowed the editor flies the camera to a refit over a few
    // hundred milliseconds after the sheet settles, so read the view only
    // once the camera has stayed still for several consecutive reads.
    const settledMeasure = async () => {
      const deadline = Date.now() + 5000;
      let previous = await measure();
      for (let still = 0; still < 3;) {
        assert.ok(Date.now() < deadline, "the camera comes to rest");
        await page.waitForTimeout(100);
        const current = await measure();
        still = current.pose.every(
          (value, index) => Math.abs(value - previous.pose[index]) < 1e-6,
        )
          ? still + 1
          : 0;
        previous = current;
      }
      return previous;
    };
    const sheet = page.locator(".chat-panel");
    const settleSheet = () =>
      sheet.evaluate(async (sheet) => {
        await Promise.all(
          sheet.getAnimations().map((animation) => animation.finished),
        );
        // Let the editor consume the settled geometry and its renderer draw.
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      });
    const waitForSheet = async (expanded) => {
      await expect(handle).toHaveAttribute("aria-expanded", String(expanded));
      await settleSheet();
    };
    const toggle = async (expanded) => {
      await handle.tap();
      await waitForSheet(expanded);
      return settledMeasure();
    };

    await waitForSheet(true);
    await handle.tap();
    await waitForSheet(false);
    await expect(zoom).toHaveAccessibleName("Zoom in, currently 100%");
    await page.evaluate(() => window.overlayFrameFixture.openSaved());
    await expect(zoom).not.toHaveAccessibleName("Zoom in, currently 100%");
    await waitForSheet(false);
    const closed = await settledMeasure();
    const opened = await toggle(true);
    assert.deepEqual(opened.canvas, closed.canvas);
    assert.equal(opened.sheetHeight, closed.sheetHeight);
    assert.ok(closed.sheetTop - opened.sheetTop > 250);
    console.log(
      `${reducedMotion} / ${opened.renderer}: canvas ${opened.canvas.slice(2).join("x")}, sheet top ${closed.sheetTop.toFixed(1)} → ${opened.sheetTop.toFixed(1)}, subject bottom ${closed.subjectBottom.toFixed(1)} → ${opened.subjectBottom.toFixed(1)}`,
    );
    assert.ok(
      closed.subjectBottom > opened.sheetTop,
      "the closed-sheet fit would be covered by the opened sheet",
    );
    assert.ok(
      opened.subjectBottom < opened.sheetTop,
      "the subject refits above the opened sheet",
    );

    const reclosed = await toggle(false);
    assert.ok(Math.abs(reclosed.subjectY - closed.subjectY) < 0.5);
    await toggle(true);

    const priorZoom = await zoom.getAttribute("aria-label");
    await zoom.tap();
    await expect(zoom).not.toHaveAccessibleName(priorZoom);
    await waitForSheet(true);
    const manual = await settledMeasure();
    assert.notDeepEqual(manual.pose, opened.pose);
    assert.deepEqual((await toggle(false)).pose, manual.pose);
    assert.deepEqual((await toggle(true)).pose, manual.pose);

    await frame.tap();
    await settleSheet();
    const framedAgain = await settledMeasure();
    assert.ok(Math.abs(framedAgain.subjectY - opened.subjectY) < 0.5);

    await page.mouse.move(5, 410);
    await page.mouse.down();
    await sheet.evaluate((sheet) => {
      sheet.style.height = "calc(43dvh + 60px)";
    });
    await settleSheet();
    const held = await settledMeasure();
    assert.deepEqual(held.canvas, framedAgain.canvas);
    assert.ok(held.sheetHeight > framedAgain.sheetHeight + 50);
    assert.deepEqual(held.pose, framedAgain.pose);
    await page.mouse.up();
    await expect
      .poll(async () => (await measure()).subjectY)
      .toBeLessThan(framedAgain.subjectY - 20);

    const taller = await settledMeasure();
    await sheet.evaluate((sheet) => {
      sheet.style.visibility = "hidden";
    });
    await expect
      .poll(async () => (await measure()).subjectY)
      .toBeGreaterThan(taller.subjectY + 100);
    await sheet.evaluate((sheet) => {
      sheet.style.visibility = "";
    });
    await expect
      .poll(async () => (await measure()).subjectY)
      .toBeCloseTo(taller.subjectY, 0);
    assert.deepEqual(pageErrors, []);
    await context.close();
  }
  console.log(
    "Phone sheet opening, closing, height, visibility, and navigation guards passed.",
  );
} finally {
  await browser.close();
}
