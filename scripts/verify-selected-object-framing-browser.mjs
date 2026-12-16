#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";

const evidenceDir = process.env.ORBSIE_CAMERA_EVIDENCE_DIR;
if (evidenceDir) await mkdir(evidenceDir, { recursive: true });

const { outputFiles } = await build({
  stdin: {
    contents: `
      import { createRoot } from "react-dom/client";
      import { PerspectiveCamera, Vector3 } from "three";
      import Orbsie from "./src/components/orbsie";
      import { blankProject, projectSchema } from "./src/lib/protocol";
      import { sceneReviewCaptureBridge } from "./src/lib/scene-review-capture";
      import { useOrb } from "./src/lib/store";

      const box = (id, label, position, scale, parentId, color) => ({
        id, label, position, scale, parentId, color, stage: "ready",
        geometry: {
          kind: "custom", detail: "refined",
          parts: [{ shape: "box", position: [0, 0, 0], scale: [1, 1, 1], color }],
        },
      });
      const project = projectSchema.parse({
        ...blankProject(), id: "outpost-frame", title: "Distant outpost", revision: 3,
        groups: [
          { id: "outpost", label: "Outpost", position: [1600, 2, -70],
            scale: [2, 1, 1.5], rotation: [0, Math.PI / 2, 0] },
          { id: "mount", label: "Mount", parentId: "outpost", position: [0, 0, 0],
            rotation: [0, 0, Math.PI / 2] },
        ],
        entities: [
          box("origin", "Origin marker", [0, 1, 0], [4, 2, 4], null, "#be327b"),
          box("beacon", "Weather beacon", [0, 0, 0], [.6, .8, .6], "mount", "#f5bf31"),
          box("neighbor", "Toolbox", [0, 0, .48], [.25, .4, .25], "outpost", "#2bc28c"),
          box("tower", "Signal tower", [12, 6, 8], [6, 8, 8], "outpost", "#368ade"),
          { ...box("coarse", "Pending shell", [20, 4, 0], [1, 1, 1], "outpost", "#814bac"),
            stage: "coarse" },
        ],
      });
      // Independent world coordinates of the boxes above, after both group transforms.
      const subjects = {
        beacon: [[1600, 2, -70], [.45, .3, .8]],
        neighbor: [[1600.72, 2, -70], [.1875, .2, .25]],
        tower: [[1612, 8, -94], [6, 4, 6]],
      };
      let source;
      const register = sceneReviewCaptureBridge.register.bind(sceneReviewCaptureBridge);
      sceneReviewCaptureBridge.register = (next) => {
        source = next;
        return register(next);
      };
      window.frameFixture = {
        open: () => useOrb.setState({ project, phase: "editing" }),
        // An authored overview composition opens turned 10 degrees from north.
        openOverview: () => useOrb.setState({
          project: { ...project, id: "overview-frame", environment: {
            ...project.environment, artDirection: { camera: "overview" },
          } },
          phase: "editing",
        }),
        view: () => {
          const { position, forward } = source.getCameraView();
          return { position: [...position], forward: [...forward] };
        },
        select: (selected) => useOrb.setState({ selected }),
        state: () => {
          const { project, selected, history, future } = useOrb.getState();
          return { project, selected, history, future };
        },
        replaceDuringClick: (kind) => {
          const button = document.querySelector('.editor-camera-controls button[aria-label="Frame selected object"]');
          button.addEventListener("click", () => {
            if (kind === "selection") useOrb.setState({ selected: "tower" });
            if (kind === "revision") useOrb.setState({
              project: { ...project, revision: 4, entities: project.entities.map(
                (entity) => entity.id === "beacon"
                  ? { ...entity, position: [50, 0, 0] } : entity
              ) },
            });
            if (kind === "project") useOrb.setState({
              project: { ...project, id: "replacement", revision: 1, groups: [],
                entities: [
                  box("origin", "New marker", [0, 1, 0], [3, 2, 3], null, "#be327b"),
                  box("beacon", "New beacon", [0, 1, 80], [.6, .8, .6], null, "#f5bf31"),
                ],
              },
            });
          }, { once: true });
          button.click();
        },
        measure: (id) => {
          const canvas = document.querySelector(".scene canvas");
          const { left, top, width, height } = canvas.getBoundingClientRect();
          const view = source.getCameraView();
          const camera = new PerspectiveCamera(43, width / height);
          camera.position.set(...view.position);
          camera.lookAt(camera.position.clone().add(new Vector3(...view.forward)));
          camera.updateMatrixWorld();
          const projectPoint = (p) => {
            p.project(camera);
            return [left + (1 + p.x) * width / 2, top + (1 - p.y) * height / 2];
          };
          const [center, half] = subjects[id];
          const corners = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) =>
            [-1, 1].map((z) => projectPoint(new Vector3(
              center[0] + x * half[0], center[1] + y * half[1], center[2] + z * half[2]
            )))
          ));
          const xs = corners.map(([x]) => x);
          // Both renderers pick at the visible mesh center (Canvas2D since
          // "Center Canvas2D object picking on the visible mesh").
          const pick = new Vector3(...center);
          const [x, y] = projectPoint(pick);
          return {
            renderer: source.renderer, position: view.position, forward: view.forward,
            width: Math.max(...xs) - Math.min(...xs),
            x, y,
            overCanvas: document.elementFromPoint(x, y) === canvas,
          };
        },
      };
      createRoot(document.getElementById("root")).render(<Orbsie />);
    `,
    resolveDir: process.cwd(),
    sourcefile: "selected-object-framing-fixture.tsx",
    loader: "tsx",
  },
  bundle: true,
  platform: "browser",
  format: "esm",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  outfile: "fixture.js",
  write: false,
});

const origin = "https://orbsie-fixture.test";
const files = {
  "/": {
    contentType: "text/html",
    body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/editor.css"><div id="root"></div><script type="module" src="/fixture.js"></script>',
  },
  "/editor.css": {
    contentType: "text/css",
    body: Buffer.concat([
      await readFile("src/app/globals.css"),
      Buffer.from(
        outputFiles.find((file) => file.path.endsWith(".css")).contents,
      ),
    ]),
  },
  "/fixture.js": {
    contentType: "text/javascript",
    body: Buffer.from(
      outputFiles.find((file) => file.path.endsWith(".js")).contents,
    ),
  },
};

const browser = await chromium.launch({
  executablePath: process.env.ORBSIE_TEST_BROWSER_EXECUTABLE,
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});

try {
  for (const renderer of ["webgl", "software"]) {
    for (const touch of [false, true]) {
      const context = await browser.newContext({
        viewport: touch
          ? { width: 320, height: 568 }
          : { width: 1280, height: 800 },
        isMobile: touch,
        hasTouch: touch,
        reducedMotion: "reduce",
        serviceWorkers: "block",
      });
      await context.addInitScript(() => {
        window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
        window.sawCameraOverlay = false;
        new MutationObserver((records) => {
          window.sawCameraOverlay ||= records.some((record) =>
            Array.from(record.addedNodes).some(
              (node) =>
                node instanceof Element &&
                (node.matches(".world-navigation-controls") ||
                  node.querySelector(".world-navigation-controls")),
            ),
          );
        }).observe(document, { childList: true, subtree: true });
      });
      if (renderer === "software") {
        await context.addInitScript(() => {
          const getContext = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
            return kind.startsWith("webgl")
              ? null
              : getContext.call(this, kind, ...options);
          };
        });
      }
      await context.route("**/*", (route) => {
        const url = new URL(route.request().url());
        const file = url.origin === origin && files[url.pathname];
        return route.fulfill(file || { status: 404 });
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => {
        if (
          renderer !== "software" ||
          !/Error creating WebGL context/.test(error.message)
        )
          errors.push(error.message);
      });
      const button = (name) => page.getByRole("button", { name, exact: true });
      const frame = button("Frame content");
      const frameSelected = button("Frame selected object");
      const zoom = page.getByRole("button", { name: /^Zoom out, currently/ });
      const controls = page.locator(".play-toolbar .editor-camera-controls");
      const compass = page.getByRole("button", { name: /^Reset north/ });
      const readHeading = () => controls.getAttribute("data-heading");
      const capture = (name) =>
        evidenceDir &&
        page.screenshot({ path: join(evidenceDir, `${renderer}-${name}.png`) });
      const select = (id) =>
        page.evaluate((id) => window.frameFixture.select(id), id);
      const measure = (id = "beacon") =>
        page.evaluate((id) => window.frameFixture.measure(id), id);
      const readState = () => page.evaluate(() => window.frameFixture.state());
      const assertCanvasTargets = async (points) =>
        assert.equal(
          await page.evaluate(
            (points) =>
              points.every(
                ({ x, y }) =>
                  document.elementFromPoint(x, y) ===
                  document.querySelector(".scene canvas"),
              ),
            points,
          ),
          true,
          "All gesture points reach the canvas",
        );
      const settleCamera = () =>
        page.evaluate(async () => {
          for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        });
      const gesture = async (button, x, y, toX, toY) => {
        await page.mouse.move(x, y);
        await page.mouse.down({ button });
        await page.mouse.move(toX, toY, { steps: 6 });
        await page.mouse.up({ button });
      };

      await page.goto(origin);
      await page.evaluate(() => window.frameFixture.open());
      await expect(frame).toBeEnabled();
      await expect(frameSelected).toHaveCount(0);
      // Zoom in, zoom out and frame, plus Rotate left and right (WCAG 2.5.7)
      // where the toolbar has a row of its own: wider than 900px and not a
      // short touch landscape (globals.css .editor-camera-turn).
      const viewport = page.viewportSize();
      const turnButtons =
        viewport.width > 900 &&
        !(touch && viewport.width > viewport.height && viewport.height <= 600)
          ? 2
          : 0;
      await expect(controls.getByRole("button")).toHaveCount(3 + turnButtons);
      await expect(controls).toHaveText("");
      // Facing north, the compass keeps its slot but is hidden and inert.
      await expect(compass).toHaveCount(0);
      await expect(controls.locator(".editor-camera-compass")).toBeHidden();
      assert.deepEqual(
        await controls
          .locator("button:not(.editor-camera-compass) > svg")
          .evaluateAll((icons) =>
            icons.map((svg) =>
              [...svg.classList].find((name) => name.startsWith("lucide-")),
            ),
          ),
        [
          "lucide-plus",
          "lucide-minus",
          "lucide-scan",
          "lucide-rotate-ccw",
          "lucide-rotate-cw",
        ],
      );
      for (const control of await controls.getByRole("button").all())
        assert.ok(await control.getAttribute("title"));
      if (renderer === "software") {
        const dismiss = button("Dismiss graphics advice");
        if (await dismiss.isVisible()) await dismiss.click();
      }
      const initialState = await readState();
      if (!touch) {
        const x = 460;
        const y = 220;
        await assertCanvasTargets([
          { x, y },
          { x: x + 35, y },
        ]);
        await select("origin");
        await expect(frameSelected).toBeEnabled();
        await page.mouse.click(x, y, { button: "right" });
        assert.equal(
          (await readState()).selected,
          "origin",
          `${renderer} right click keeps selection`,
        );

        await page.mouse.move(x, y);
        await page.mouse.down({ button: "right" });
        assert.equal(
          (await readState()).selected,
          "origin",
          `${renderer} keeps selection before rotation starts`,
        );
        await page.mouse.move(x + 35, y, { steps: 6 });
        await page.mouse.up({ button: "right" });
        await expect(controls).not.toHaveAttribute("data-heading", "0");
        await expect(compass).toHaveAccessibleName(
          `Reset north. Current heading ${await readHeading()} degrees.`,
        );
        assert.equal(
          (await readState()).selected,
          "origin",
          `${renderer} secondary rotation keeps selection`,
        );

        await page.mouse.click(x, y);
        assert.equal(
          (await readState()).selected,
          renderer === "webgl" ? undefined : "origin",
          `${renderer} keeps its primary background click behavior`,
        );
        await select(undefined);
      }
      if (touch) await frame.tap();
      else await frame.click();
      await expect.poll(async () => (await measure()).width).toBeLessThan(3);
      const whole = await measure();
      assert.equal(whole.renderer, renderer);
      if (touch) await select("beacon");
      else {
        await button("Show objects").click();
        await button("Weather beacon, in Outpost, Mount, ready").click();
      }
      await expect(frameSelected).toBeEnabled();
      const heading = await readHeading();
      await expect(frame).toHaveCount(0);
      // A turned view adds the compass after the camera buttons.
      await expect(controls.getByRole("button")).toHaveCount(
        (heading === "0" ? 3 : 4) + turnButtons,
      );

      if (touch) await frameSelected.tap();
      else {
        await zoom.focus();
        await page.keyboard.press("Tab");
        await expect(frameSelected).toBeFocused();
        assert.equal(
          await frameSelected.evaluate(
            (button) => getComputedStyle(button).outlineWidth,
          ),
          "3px",
        );
        await page.keyboard.press("Enter");
      }
      await expect
        .poll(async () => (await measure()).width)
        .toBeGreaterThan(45);
      const fitted = await measure();
      assert.ok(fitted.position[0] > 1550);
      assert.equal(fitted.overCanvas, true);
      await expect(controls).toHaveAttribute("data-heading", heading);
      assert.deepEqual(await readState(), {
        ...initialState,
        selected: "beacon",
      });

      if (touch) {
        const x = 160;
        const y = 220;
        const cdp = await context.newCDPSession(page);
        const dispatchTouch = (type, touchPoints) =>
          cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
        const pinchPoints = (offset) => [
          { id: 1, x: x - offset, y },
          { id: 2, x: x + offset, y },
        ];
        const oldZoom = await zoom.getAttribute("aria-label");
        await assertCanvasTargets([...pinchPoints(38), ...pinchPoints(60)]);
        await dispatchTouch("touchStart", pinchPoints(38));
        await dispatchTouch("touchMove", pinchPoints(48));
        await dispatchTouch("touchMove", pinchPoints(60));
        await dispatchTouch("touchEnd", []);
        await expect(zoom).not.toHaveAccessibleName(oldZoom);
        assert.equal(
          (await readState()).selected,
          "beacon",
          `${renderer} pinch keeps selection`,
        );

        await settleCamera();
        const beforePan = await measure();
        const panPoints = [48, 68, 84].map((x) => ({ id: 3, x, y }));
        await assertCanvasTargets(panPoints);
        await dispatchTouch("touchStart", [panPoints[0]]);
        for (const point of panPoints.slice(1))
          await dispatchTouch("touchMove", [point]);
        await dispatchTouch("touchEnd", []);
        await expect
          .poll(async () => (await measure()).position)
          .not.toEqual(beforePan.position);
        assert.equal(
          (await readState()).selected,
          "beacon",
          `${renderer} touch pan keeps selection`,
        );
        await cdp.detach();

        await frameSelected.tap();
        await expect
          .poll(async () => (await measure()).width)
          .toBeCloseTo(fitted.width, 0);
        await settleCamera();
        const tapTarget = await measure("neighbor");
        await select(undefined);
        await assertCanvasTargets([tapTarget]);
        await page.touchscreen.tap(tapTarget.x, tapTarget.y);
        await expect
          .poll(async () => (await readState()).selected)
          .toBe("neighbor");
        await select("beacon");

        const assertHitTargets = async () => {
          for (const control of await controls.getByRole("button").all()) {
            const rect = await control.boundingBox();
            const hit = await control.evaluate((element) => {
              const r = element.getBoundingClientRect();
              return element.contains(
                document.elementFromPoint(
                  r.x + r.width / 2,
                  r.y + r.height / 2,
                ),
              );
            });
            assert.ok(
              rect.width >= 44 &&
                rect.height >= 44 &&
                rect.x >= 0 &&
                rect.y >= 0,
            );
            const viewport = page.viewportSize();
            assert.ok(
              rect.x + rect.width <= viewport.width &&
                rect.y + rect.height <= viewport.height,
            );
            assert.ok(hit);
          }
        };
        await assertHitTargets();
        const zoomLabel = await zoom.getAttribute("aria-label");
        await zoom.tap();
        await expect(zoom).not.toHaveAccessibleName(zoomLabel);
        const zoomIn = controls.getByRole("button", {
          name: /^Zoom in, currently/,
        });
        await zoomIn.tap();
        await expect(zoom).toHaveAccessibleName(zoomLabel);
        await frameSelected.tap();
        await capture("320x568");
        await page.setViewportSize({ width: 568, height: 320 });
        await assertHitTargets();
        await expect
          .poll(async () => (await measure()).position)
          .not.toEqual(fitted.position);
        await expect.poll(async () => (await measure()).overCanvas).toBe(true);
        await frameSelected.tap();
        await expect
          .poll(async () => (await measure()).width)
          .toBeGreaterThan(45);
        await expect.poll(async () => (await measure()).overCanvas).toBe(true);
        await capture("568x320");
      } else {
        await capture("desktop");
        const neighbor = await measure("neighbor");
        assert.equal(neighbor.overCanvas, true, JSON.stringify(neighbor));
        await page.mouse.click(neighbor.x, neighbor.y);
        await expect
          .poll(async () => (await readState()).selected)
          .toBe("neighbor");
        await select("beacon");
        await frameSelected.click();
        await expect
          .poll(async () => (await measure()).width)
          .toBeGreaterThan(45);
        const framePose = (await measure()).position;
        const oldZoom = await zoom.getAttribute("aria-label");
        await zoom.click();
        await expect(zoom).not.toHaveAccessibleName(oldZoom);
        await expect
          .poll(async () => (await measure()).position)
          .not.toEqual(framePose);
        const zoomed = (await measure()).position;
        await gesture("left", 420, 500, 460, 515);
        await expect
          .poll(async () => (await measure()).position)
          .not.toEqual(zoomed);

        await settleCamera();
        const stalePose = (await measure()).position;
        await page.evaluate(() =>
          window.frameFixture.replaceDuringClick("selection"),
        );
        await expect
          .poll(async () => (await readState()).selected)
          .toBe("tower");
        await settleCamera();
        assert.deepEqual((await measure()).position, stalePose);
        await select("beacon");
        await page.evaluate(() =>
          window.frameFixture.replaceDuringClick("revision"),
        );
        await expect
          .poll(async () => (await readState()).project.revision)
          .toBe(4);
        await settleCamera();
        assert.deepEqual((await measure()).position, stalePose);
        await select("tower");
        await frameSelected.click();
        await expect
          .poll(async () => (await measure("tower")).overCanvas)
          .toBe(true);
        await expect
          .poll(async () => (await measure("tower")).width)
          .toBeGreaterThan(65);
        await expect(controls).toHaveAttribute("data-heading", heading);

        await button("Play").click();
        await expect(frameSelected).toHaveCount(0);
        await button("Edit").click();
        await expect(frame).toBeEnabled();
        for (const id of ["coarse", "deleted", "outpost", undefined]) {
          await select(id);
          await expect(frameSelected).toHaveCount(0);
        }
        await select("beacon");
        await expect(frameSelected).toBeEnabled();
        await page.evaluate(() =>
          window.frameFixture.replaceDuringClick("project"),
        );
        await expect
          .poll(async () => (await readState()).project.id)
          .toBe("replacement");
        await expect
          .poll(async () => (await measure()).position[0])
          .toBeLessThan(100);
        await expect(controls).toHaveAttribute("data-heading", "0");
      }
      await select(undefined);
      await expect(frame).toBeEnabled();
      if (touch) {
        await frame.tap();
        await expect.poll(async () => (await measure()).width).toBeLessThan(3);
        await button("Play").tap();
        // Playing keeps the controls' slot so Edit and Play stay in place.
        await expect(controls).toHaveAttribute("data-inactive", "");
        await expect(controls.getByRole("button")).toHaveCount(0);
        await button("Edit").tap();
        await expect(frame).toBeEnabled();
      }
      assert.equal(await page.evaluate(() => window.sawCameraOverlay), false);
      assert.deepEqual(errors, []);
      console.log(
        `${renderer} / ${touch ? "touch" : "desktop"}: beacon ${whole.width.toFixed(2)} px whole world → ${fitted.width.toFixed(1)} px selected`,
      );
      await context.close();
    }
  }

  // The compass and toolbar at the reference desktop and phone viewports.
  const closestTargets = (before, after) => {
    const [p1, f1, p2, f2] = [
      before.position,
      before.forward,
      after.position,
      after.forward,
    ];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const w = p1.map((value, index) => value - p2[index]);
    const [a, b, c, d, e] = [
      dot(f1, f1),
      dot(f1, f2),
      dot(f2, f2),
      dot(f1, w),
      dot(f2, w),
    ];
    const denominator = a * c - b * b;
    const t = (b * e - c * d) / denominator;
    const u = (a * e - b * d) / denominator;
    const q1 = p1.map((value, index) => value + f1[index] * t);
    const q2 = p2.map((value, index) => value + f2[index] * u);
    return {
      gap: Math.hypot(...q1.map((value, index) => value - q2[index])),
      distances: [t, u],
    };
  };
  for (const renderer of ["webgl", "software"]) {
    for (const touch of [false, true]) {
      const context = await browser.newContext({
        viewport: touch
          ? { width: 390, height: 844 }
          : { width: 1280, height: 800 },
        isMobile: touch,
        hasTouch: touch,
        reducedMotion: "reduce",
        serviceWorkers: "block",
      });
      await context.addInitScript(() => {
        window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
      });
      if (renderer === "software") {
        await context.addInitScript(() => {
          const getContext = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
            return kind.startsWith("webgl")
              ? null
              : getContext.call(this, kind, ...options);
          };
        });
      }
      await context.route("**/*", (route) => {
        const url = new URL(route.request().url());
        const file = url.origin === origin && files[url.pathname];
        return route.fulfill(file || { status: 404 });
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => {
        if (
          renderer !== "software" ||
          !/Error creating WebGL context/.test(error.message)
        )
          errors.push(error.message);
      });
      const label = `${renderer} ${touch ? "390x844" : "1280x800"}`;
      const button = (name) => page.getByRole("button", { name, exact: true });
      const press = (locator) => (touch ? locator.tap() : locator.click());
      const controls = page.locator(".play-toolbar .editor-camera-controls");
      const compass = page.getByRole("button", { name: /^Reset north/ });
      const zoom = page.getByRole("button", { name: /^Zoom out, currently/ });
      const view = () => page.evaluate(() => window.frameFixture.view());
      const readHeading = () => controls.getAttribute("data-heading");
      const assertNorthReset = async (before, zoomLabel) => {
        await expect(controls).toHaveAttribute("data-heading", "0");
        await expect(compass).toHaveCount(0);
        await expect(zoom).toHaveAccessibleName(zoomLabel);
        await expect
          .poll(async () => closestTargets(before, await view()).gap)
          .toBeLessThan(0.05);
        const [from, to] = closestTargets(before, await view()).distances;
        assert.ok(
          Math.abs(from - to) / from < 0.005,
          `${label} north reset keeps the distance (${from} → ${to})`,
        );
      };

      await page.goto(origin);
      await page.evaluate(() => window.frameFixture.openOverview());
      await expect(button("Frame content")).toBeEnabled();
      if (renderer === "software") {
        const dismiss = button("Dismiss graphics advice");
        if (await dismiss.isVisible()) await press(dismiss);
      }
      // An authored overview opens turned, so the compass shows at once.
      await expect(compass).toBeVisible();
      await expect(compass).toHaveAccessibleName(
        "Reset north. Current heading 10 degrees.",
      );
      const compassBox = await compass.boundingBox();
      if (touch)
        assert.ok(
          compassBox.width >= 44 && compassBox.height >= 44,
          `${label} compass is a 44 px target`,
        );
      let zoomLabel = await zoom.getAttribute("aria-label");
      let before = await view();
      await press(compass);
      await assertNorthReset(before, zoomLabel);

      const canvas = await page.locator(".scene canvas").boundingBox();
      const x = canvas.x + canvas.width / 2;
      const y = canvas.y + Math.min(canvas.height * 0.35, 300);
      if (touch) {
        const cdp = await context.newCDPSession(page);
        const pair = (degrees) => {
          const angle = (degrees * Math.PI) / 180;
          const dx = Math.cos(angle) * 70;
          const dy = Math.sin(angle) * 70;
          return [
            { id: 1, x: x - dx, y: y - dy },
            { id: 2, x: x + dx, y: y + dy },
          ];
        };
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: pair(0),
        });
        for (let degrees = 5; degrees <= 40; degrees += 5)
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: pair(degrees),
          });
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
        await cdp.detach();
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down({ button: "right" });
        await page.mouse.move(x + 60, y, { steps: 6 });
        await page.mouse.up({ button: "right" });
      }
      await expect(controls).not.toHaveAttribute("data-heading", "0");
      await expect(compass).toBeVisible();
      await expect(compass).toHaveAccessibleName(
        `Reset north. Current heading ${await readHeading()} degrees.`,
      );
      zoomLabel = await zoom.getAttribute("aria-label");
      before = await view();
      if (touch) await press(compass);
      else {
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.press("n");
      }
      await assertNorthReset(before, zoomLabel);

      // Edit and Play keep their place when the camera controls go idle.
      const boxes = async () => ({
        edit: await button("Edit").boundingBox(),
        play: await button("Play").boundingBox(),
      });
      const editing = await boxes();
      await press(button("Play"));
      await expect(controls).toHaveAttribute("data-inactive", "");
      const playing = await boxes();
      await press(button("Edit"));
      await expect(controls).not.toHaveAttribute("data-inactive", "");
      const edited = await boxes();
      // Phone Play folds the chrome into one compact corner bar (globals.css,
      // "Phone Play"): there Edit sits right beside the pressed Play. Edit
      // mode always returns both buttons to their places.
      const viewport = page.viewportSize();
      const compactPlay =
        viewport.width <= 650 &&
        (viewport.height > viewport.width || !touch);
      if (compactPlay) {
        const gap = playing.play.x - (playing.edit.x + playing.edit.width);
        assert.ok(
          Math.abs(gap) <= 16,
          `${label} compact Play bar keeps Edit beside Play (gap ${gap})`,
        );
        assert.ok(
          playing.play.x + playing.play.width >= viewport.width - 64,
          `${label} compact Play bar sits in the top-right corner`,
        );
      }
      for (const [mode, sample] of compactPlay
        ? [["edit again", edited]]
        : [
            ["play", playing],
            ["edit again", edited],
          ])
        for (const name of ["edit", "play"])
          assert.equal(
            sample[name].x,
            editing[name].x,
            `${label} ${name} button x in ${mode} mode`,
          );
      assert.deepEqual(errors, []);
      console.log(
        `${label}: overview compass 10° → north; Play x ${editing.play.x} in edit and play`,
      );
      await context.close();
    }
  }
} finally {
  await browser.close();
}
