/**
 * Play camera acceptance on the detail bench worlds (W8-PLAYCAM).
 *
 * For each pinned bench world on desktop (1440x900) and phone (390x844):
 * press Play, step the frozen scene clock like the bench does, and measure
 * at play start
 * - the avatar's height in CSS px as drawn (its rendered mask, which the
 *   size check uses), and the bench's avatarCssHeight (the player group's
 *   visible mesh boxes through the camera), which reads taller than the
 *   drawn avatar as the camera looks down more steeply;
 * - where it reads: on desktop its offset from the centre of the visible
 *   scene (the canvas's data-play-frame, chat panel and HUD excluded) as a
 *   share of that width; on a phone how far down the screen it stands;
 * - how much of it is in sight: the posed avatar drawn alone versus drawn
 *   behind the world's depth (the see-through silhouette left out);
 * - on a phone, whether the current objective (the nearest collectible or
 *   portal within 25 m) projects on screen and clear of the chrome, and
 *   whether the avatar stays out from under the stick pad and Jump button.
 * Then on flagship-openrouter it walks the avatar behind "Friendly Tree 1"
 * in 1/60 s steps and records the longest run of frames with less than
 * half of it in sight, with and without the silhouette counted.
 *
 * Usage: TEST_URL=http://127.0.0.1:4021 node scripts/verify-play-camera.mjs OUT_DIR
 * Env: WORLDS (comma list, default all), VIEWS (desktop,phone).
 * No model calls: the bench's request guard aborts provider traffic.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { GPU_ARGS, loadWorld, openBenchPage } from "./detail-bench/render.mjs";
import { benchThreeSource } from "./detail-bench/page.mjs";
import { createRouteLog, guardSummary } from "./detail-bench/guard.mjs";
import { loadPinnedCorpus } from "./detail-bench/corpus.mjs";

const ORIGIN = process.env.TEST_URL ?? "http://127.0.0.1:4021";
const OUT = process.argv[2] ?? "/dev/shm/verify-play-camera";
const VIEWS = (process.env.VIEWS ?? "desktop,phone").split(",");
const MIN_PX = { desktop: 55, phone: 40 };

/** In-page: mask counts of the posed avatar alone and behind the world. */
function avatarSightInPage() {
  const T = window.__benchTHREE;
  const { scene, camera, gl } = window.__orbsieLookProbe.webgl.three();
  let anchor;
  scene.traverse((o) => {
    if (!anchor && o.isMesh && o.geometry?.type === "CapsuleGeometry")
      anchor = o;
  });
  if (!anchor) return { error: "no player anchor" };
  const group = anchor.parent;
  const avatar = group.getObjectByName("player-avatar");
  const silhouette = group.getObjectByName("player-avatar-silhouette");
  const w = Math.max(1, Math.floor(gl.domElement.width / 2));
  const h = Math.max(1, Math.floor(gl.domElement.height / 2));
  const target = new T.WebGLRenderTarget(w, h, { depthBuffer: true });
  const depthOnly = new Map();
  const occluder = (side) => {
    let m = depthOnly.get(side);
    if (!m)
      depthOnly.set(
        side,
        (m = new T.MeshBasicMaterial({ side, colorWrite: false })),
      );
    return m;
  };
  const restore = [];
  const hide = (o) => {
    restore.push([o, "visible", o.visible]);
    o.visible = false;
  };
  // Rows the last count drew in, for the drawn avatar's height.
  let rows = [h, -1];
  const count = () => {
    gl.setRenderTarget(target);
    gl.setClearColor(0x000000, 0);
    gl.clear(true, true, true);
    gl.render(scene, camera);
    const pixels = new Uint8Array(w * h * 4);
    gl.readRenderTargetPixels(target, 0, 0, w, h, pixels);
    let n = 0;
    rows = [h, -1];
    for (let i = 3; i < pixels.length; i += 4)
      if (pixels[i]) {
        n++;
        const row = Math.floor((i - 3) / 4 / w);
        if (row < rows[0]) rows[0] = row;
        if (row > rows[1]) rows[1] = row;
      }
    return n;
  };
  const previousTarget = gl.getRenderTarget();
  const clearAlpha = gl.getClearAlpha();
  const clearColor = gl.getClearColor(new T.Color());
  const shadowAuto = gl.shadowMap.autoUpdate;
  const background = scene.background;
  const fog = scene.fog;
  scene.background = null;
  scene.fog = null;
  gl.shadowMap.autoUpdate = false;
  try {
    // Everything but the avatar: depth only, transparent surfaces hidden.
    scene.traverse((o) => {
      if (o === avatar || o === silhouette || o === anchor) return;
      if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite)) return;
      if (!o.isMesh) return hide(o);
      const list = Array.isArray(o.material) ? o.material : [o.material];
      if (!list.some((m) => m && m.visible !== false)) return;
      if (
        list.every(
          (m) =>
            m && (m.transparent || m.opacity < 1 || m.depthWrite === false),
        )
      )
        return hide(o);
      restore.push([o, "material", o.material]);
      o.material = Array.isArray(o.material)
        ? o.material.map(() => occluder(list[0]?.side ?? 0))
        : occluder(list[0]?.side ?? 0);
    });
    if (silhouette) hide(silhouette);
    const behind = count();
    let withSilhouette = behind;
    if (silhouette) {
      silhouette.visible = true;
      withSilhouette = count();
      silhouette.visible = false;
    }
    // The avatar alone.
    const occluders = restore
      .filter(([o, key]) => key === "material")
      .map(([o]) => o);
    for (const o of occluders) {
      restore.push([o, "visible", o.visible]);
      o.visible = false;
    }
    const alone = count();
    // The avatar alone, as drawn: its mask's height in CSS px (the target
    // is half the drawing buffer).
    const drawnCssHeight =
      rows[1] >= rows[0]
        ? ((rows[1] - rows[0] + 1) * gl.domElement.clientHeight) / h
        : 0;
    return {
      alone,
      drawnCssHeight,
      behind,
      withSilhouette,
      visible: alone ? behind / alone : null,
      visibleWithSilhouette: alone ? withSilhouette / alone : null,
    };
  } finally {
    gl.setRenderTarget(previousTarget);
    gl.setClearColor(clearColor, clearAlpha);
    gl.shadowMap.autoUpdate = shadowAuto;
    scene.background = background;
    scene.fog = fog;
    for (let i = restore.length - 1; i >= 0; i--) {
      const [o, key, value] = restore[i];
      o[key] = value;
    }
    target.dispose();
    for (const m of depthOnly.values()) m.dispose();
  }
}

/** In-page: avatar box, projections, overlays and the current objective. */
function playStateInPage() {
  const T = window.__benchTHREE;
  const probe = window.__orbsieLookProbe.webgl;
  const { scene, camera, gl } = probe.three();
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  let anchor;
  scene.traverse((o) => {
    if (!anchor && o.isMesh && o.geometry?.type === "CapsuleGeometry")
      anchor = o;
  });
  if (!anchor) return { error: "no player anchor" };
  const group = anchor.parent;
  const box = new T.Box3();
  group.traverse((child) => {
    if (!child.isMesh || !child.visible || !child.geometry) return;
    child.geometry.computeBoundingBox?.();
    if (child.geometry.boundingBox)
      box.union(
        child.geometry.boundingBox.clone().applyMatrix4(child.matrixWorld),
      );
  });
  const canvas = gl.domElement;
  const rect = canvas.getBoundingClientRect();
  const project = (p) => {
    const v = new T.Vector3(...p).project(camera);
    return {
      x: rect.left + ((v.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - v.y) / 2) * rect.height,
      z: v.z,
      ndc: [v.x, v.y],
    };
  };
  const ys = [];
  const xs = [];
  for (let i = 0; i < 8; i++) {
    const p = project([
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    ]);
    ys.push(p.y);
    xs.push(p.x);
  }
  const position = group.getWorldPosition(new T.Vector3()).toArray();
  const centre = project(box.getCenter(new T.Vector3()).toArray());
  // The 0.96 m feet-to-head segment the play framing sizes the avatar by.
  const feet = project([position[0], position[1] - 0.4, position[2]]);
  const head = project([position[0], position[1] + 0.56, position[2]]);
  const avatar = group.getObjectByName("player-avatar");
  const frame = canvas.dataset.playFrame?.split(" ").map(Number);
  const measuredControls = canvas.dataset.playControls || "";
  const overlays = [
    ...document.querySelectorAll(
      ".chat-panel, .workspace-heading, .play-toolbar, .topbar > *, .game-hud-stack, .editor-camera-slot",
    ),
  ]
    .filter((e) => {
      const s = getComputedStyle(e);
      return (
        s.visibility === "visible" &&
        Number(s.opacity) > 0 &&
        s.display !== "none"
      );
    })
    .map((e) => {
      const r = e.getBoundingClientRect();
      return {
        cls: e.className.toString().slice(0, 40),
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      };
    })
    .filter((r) => r.right > r.left && r.bottom > r.top);
  // Measured at play start, before anything is collected.
  const scored = new Set();
  const entities = probe.project().entities;
  let objective;
  for (const portal of [false, true]) {
    for (const e of entities) {
      const type = e.behavior?.type;
      if ((portal ? type !== "portal" : type !== "collect") || scored.has(e.id))
        continue;
      const point = [
        e.position[0],
        e.position[1] + (portal ? 1.2 * e.scale[1] : 0),
        e.position[2],
      ];
      const d = Math.hypot(
        point[0] - position[0],
        point[1] - position[1],
        point[2] - position[2],
      );
      if (d <= 25 && (!objective || d < objective.distance))
        objective = { id: e.id, point, distance: d };
    }
    if (
      objective ||
      entities.some((e) => e.behavior?.type === "collect" && !scored.has(e.id))
    )
      break;
  }
  if (objective) {
    const p = project(objective.point);
    objective.screen = [p.x, p.y];
    objective.onScreen =
      p.z < 1 &&
      p.x >= rect.left &&
      p.x <= rect.right &&
      p.y >= rect.top &&
      p.y <= rect.bottom;
    objective.underChrome = overlays
      .filter(
        (o) =>
          p.x >= o.left && p.x <= o.right && p.y >= o.top && p.y <= o.bottom,
      )
      .map((o) => o.cls);
  }
  return {
    viewport: { width: innerWidth, height: innerHeight },
    canvas: {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    },
    position,
    avatarCssHeight: Math.max(...ys) - Math.min(...ys),
    segmentCssHeight: feet.y - head.y,
    // What the play camera was given (NDC left right bottom top each).
    measuredControls,
    avatarScale: avatar?.scale.toArray(),
    avatarCentre: [centre.x, centre.y],
    avatarSpan: [Math.min(...xs), Math.max(...xs)],
    avatarRows: [Math.min(...ys), Math.max(...ys)],
    // The stick pad and Jump button (laid out, hidden or not).
    controls: [...document.querySelectorAll("[data-touch-controller] > *")]
      .map((e) => e.getBoundingClientRect())
      .filter((r) => r.right > r.left && r.bottom > r.top)
      .map((r) => ({
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      })),
    playFrame: frame,
    overlays,
    objective,
    cameraPosition: camera.position.toArray(),
    pitchDeg:
      (Math.asin(-camera.getWorldDirection(new T.Vector3()).y) * 180) / Math.PI,
  };
}

const round = (v, d = 3) =>
  typeof v === "number" && Number.isFinite(v) ? +v.toFixed(d) : v;

async function stepFrames(page, n) {
  await page.evaluate((count) => window.__bench.step(count), n);
}

async function measureWorld(
  browser,
  world,
  viewportName,
  threeSource,
  routeLog,
) {
  const touch = viewportName === "phone";
  const { context, page, errors } = await openBenchPage(browser, {
    origin: ORIGIN,
    viewportName,
    routeLog,
    threeSource,
  });
  try {
    await loadWorld(page, world, { touch });
    const play = page
      .locator(".play-toolbar button", { hasText: /^Play/ })
      .first();
    if (!(await play.isVisible().catch(() => false)))
      return {
        world: world.name,
        viewport: viewportName,
        skipped: "Play is not available",
      };
    if (touch) await play.tap();
    else await play.click();
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.__bench.freeze(11));
    await stepFrames(page, 150);
    for (const name of ["Dismiss message", "Dismiss hint", "Close"]) {
      const button = page.getByRole("button", { name, exact: true });
      if (
        await button
          .first()
          .isVisible()
          .catch(() => false)
      )
        await button
          .first()
          .click({ timeout: 2000 })
          .catch(() => {});
    }
    await stepFrames(page, 6);
    await page.waitForTimeout(600);
    await stepFrames(page, 2);
    const state = await page.evaluate(playStateInPage);
    const sight = await page.evaluate(avatarSightInPage);
    await page.screenshot({
      path: join(OUT, `${world.name}-${viewportName}-play-start.png`),
    });
    const result = {
      world: world.name,
      ...state,
      viewport: viewportName,
      viewportSize: state.viewport,
      sight,
      errors: errors.slice(0, 5),
    };
    const vh = state.viewport.height;
    if (state.playFrame?.length === 4) {
      const [l, r] = state.playFrame;
      const left = state.canvas.left + ((l + 1) / 2) * state.canvas.width;
      const right = state.canvas.left + ((r + 1) / 2) * state.canvas.width;
      result.visibleCentreX = (left + right) / 2;
      result.centreOffsetShare =
        Math.abs(state.avatarCentre[0] - result.visibleCentreX) /
        (right - left);
    }
    result.downScreen = state.avatarCentre[1] / vh;
    result.drawnCssHeight = sight.drawnCssHeight;
    result.checks = {
      size: (sight.drawnCssHeight ?? 0) >= MIN_PX[viewportName],
      visible: (sight.visible ?? 0) >= 0.5,
      placement:
        viewportName === "desktop"
          ? (result.centreOffsetShare ?? 1) <= 0.08
          : result.downScreen >= 0.55,
      controlsClear: state.controls.length
        ? !state.controls.some(
            (c) =>
              state.avatarSpan[0] < c.right &&
              state.avatarSpan[1] > c.left &&
              state.avatarRows[0] < c.bottom &&
              state.avatarRows[1] > c.top,
          )
        : null,
      objective:
        viewportName === "phone" && state.objective
          ? state.objective.onScreen && state.objective.underChrome.length === 0
          : null,
    };
    return result;
  } catch (error) {
    return {
      world: world.name,
      viewport: viewportName,
      failed: String(error?.message ?? error).split("\n")[0],
    };
  } finally {
    await context.close().catch(() => {});
  }
}

/** Walk behind flagship-openrouter's Friendly Tree 1 and time the hidden runs. */
async function behindTree(browser, world, viewportName, threeSource, routeLog) {
  const touch = viewportName === "phone";
  const { context, page } = await openBenchPage(browser, {
    origin: ORIGIN,
    viewportName,
    routeLog,
    threeSource,
  });
  const samples = [];
  try {
    await loadWorld(page, world, { touch });
    const play = page
      .locator(".play-toolbar button", { hasText: /^Play/ })
      .first();
    if (touch) await play.tap();
    else await play.click();
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.__bench.freeze(11));
    await stepFrames(page, 60);
    const heading = await page.evaluate(() => {
      const { camera } = window.__orbsieLookProbe.webgl.three();
      const d = camera.getWorldDirection(new window.__benchTHREE.Vector3());
      return Math.atan2(-d.x, -d.z);
    });
    const tree = await page.evaluate(
      () =>
        window.__orbsieLookProbe.webgl
          .project()
          .entities.find((e) => e.id === "tree-1")?.position,
    );
    if (!tree) return { skipped: "no tree-1" };
    // Up the screen is the camera's ground direction; stand 1.6 m behind
    // the tree's centre along it, then walk across behind it.
    const forward = [-Math.sin(heading), -Math.cos(heading)];
    const right = [Math.cos(heading), -Math.sin(heading)];
    const waypoints = [
      [
        tree[0] + forward[0] * 1.6 - right[0] * 3,
        tree[2] + forward[1] * 1.6 - right[1] * 3,
      ],
      [
        tree[0] + forward[0] * 1.6 + right[0] * 3,
        tree[2] + forward[1] * 1.6 + right[1] * 3,
      ],
    ];
    const keyFor = (dx, dz) => {
      // Screen-relative: W up (forward), D right.
      const up = dx * forward[0] + dz * forward[1];
      const side = dx * right[0] + dz * right[1];
      const keys = [];
      if (Math.abs(up) > 0.15) keys.push(up > 0 ? "w" : "s");
      if (Math.abs(side) > 0.15) keys.push(side > 0 ? "d" : "a");
      return keys;
    };
    const position = () =>
      page.evaluate(() => {
        let anchor;
        window.__orbsieLookProbe.webgl.three().scene.traverse((o) => {
          if (!anchor && o.isMesh && o.geometry?.type === "CapsuleGeometry")
            anchor = o;
        });
        return anchor.parent
          .getWorldPosition(new window.__benchTHREE.Vector3())
          .toArray();
      });
    let held = [];
    const hold = async (keys) => {
      for (const k of held) if (!keys.includes(k)) await page.keyboard.up(k);
      for (const k of keys) if (!held.includes(k)) await page.keyboard.down(k);
      held = keys;
    };
    for (const [index, waypoint] of waypoints.entries()) {
      for (let step = 0; step < 90; step++) {
        const p = await position();
        const dx = waypoint[0] - p[0];
        const dz = waypoint[1] - p[2];
        if (Math.hypot(dx, dz) < 0.3) break;
        await hold(keyFor(dx, dz));
        await stepFrames(page, 3);
        if (index === 1) {
          const sight = await page.evaluate(avatarSightInPage);
          samples.push({
            t: samples.length * 0.05,
            position: p.map((v) => round(v, 2)),
            visible: round(sight.visible),
            withSilhouette: round(sight.visibleWithSilhouette),
          });
        }
      }
      await hold([]);
      if (index === 0) await stepFrames(page, 30);
    }
    await page.screenshot({
      path: join(OUT, `behind-tree-${viewportName}.png`),
    });
    const longest = (key) => {
      let run = 0;
      let max = 0;
      for (const s of samples) {
        run = (s[key] ?? 0) < 0.5 ? run + 0.05 : 0;
        max = Math.max(max, run);
      }
      return round(max, 2);
    };
    return {
      viewport: viewportName,
      heading: round(heading),
      samples: samples.length,
      longestHiddenS: longest("visible"),
      longestHiddenWithSilhouetteS: longest("withSilhouette"),
      trace: samples,
    };
  } catch (error) {
    return {
      viewport: viewportName,
      failed: String(error?.message ?? error).split("\n")[0],
    };
  } finally {
    await context.close().catch(() => {});
  }
}

await mkdir(OUT, { recursive: true });
const corpus = await loadPinnedCorpus();
const names = process.env.WORLDS?.split(",");
const worlds = names ? corpus.filter((w) => names.includes(w.name)) : corpus;
const browser = await chromium.launch({ args: GPU_ARGS });
const threeSource = await benchThreeSource(
  join(process.cwd(), "node_modules/three"),
);
const routeLog = createRouteLog();
const results = [];
try {
  for (const world of worlds)
    for (const viewportName of VIEWS) {
      const result = await measureWorld(
        browser,
        world,
        viewportName,
        threeSource,
        routeLog,
      );
      results.push(result);
      const c = result.checks ?? {};
      console.log(
        [
          world.name.padEnd(20),
          viewportName.padEnd(8),
          `drawn=${round(result.drawnCssHeight, 1)}`,
          `box=${round(result.avatarCssHeight, 1)}`,
          `segment=${round(result.segmentCssHeight, 1)}`,
          `scale=${result.avatarScale?.map((v) => round(v, 2)).join("/")}`,
          `pitch=${round(result.pitchDeg, 1)}`,
          `visible=${round(result.sight?.visible, 2)}`,
          viewportName === "desktop"
            ? `centreOff=${round(result.centreOffsetShare, 3)}`
            : `down=${round(result.downScreen, 2)}`,
          result.objective
            ? `objective=${result.objective.id}:${result.objective.onScreen ? "on" : "off"}${result.objective.underChrome?.length ? "+chrome" : ""}`
            : "",
          result.failed ?? result.skipped ?? "",
          JSON.stringify(c),
        ].join(" "),
      );
    }
  const flagship = corpus.find((w) => w.name === "flagship-openrouter");
  const tree = [];
  if (!process.env.SKIP_TREE && flagship)
    for (const viewportName of VIEWS) {
      const r = await behindTree(
        browser,
        flagship,
        viewportName,
        threeSource,
        routeLog,
      );
      tree.push(r);
      console.log(
        `behind-tree ${viewportName}: samples=${r.samples} longestHidden=${r.longestHiddenS}s withSilhouette=${r.longestHiddenWithSilhouetteS}s ${r.failed ?? r.skipped ?? ""}`,
      );
    }
  const guard = guardSummary(routeLog);
  await writeFile(
    join(OUT, "play-camera.json"),
    JSON.stringify({ origin: ORIGIN, results, tree, guard }, null, 1),
  );
  const failures = results.filter(
    (r) =>
      r.failed ||
      (r.checks && Object.values(r.checks).some((v) => v === false)),
  );
  console.log(
    `guard violations: ${guard?.violations ?? "?"}; worlds with a failed check: ${failures.length}/${results.length}`,
  );
  process.exitCode = guard?.violations ? 2 : 0;
} finally {
  await browser.close();
}
