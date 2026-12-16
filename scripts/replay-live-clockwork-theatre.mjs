// Replay the exact theatre archive from the live benchmark over loopback only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const [scenePath, archivePath, output] = process.argv.slice(2);
if (!scenePath || !archivePath || !output || process.argv.length !== 5)
  throw Error(
    "Usage: node scripts/replay-live-clockwork-theatre.mjs <scene.json> <world.zip> <new evidence directory>",
  );

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const scene = JSON.parse(await readFile(scenePath, "utf8"));
const archive = await readFile(archivePath);
const archiveSha256 = sha256(archive);
assert.equal(
  archiveSha256,
  "b805d6922da9646b93eadbd90d6d34f1b40837cf0c07c64b5cfc6a1571b7f127",
);
const files = unzipSync(archive);
const originalRuntimeSha256 = sha256(files["runtime.js"]);
const replacementRuntime = process.env.ORBSIE_CLOCKWORK_RUNTIME_FILE;
if (replacementRuntime)
  files["runtime.js"] = await readFile(replacementRuntime);
const project = JSON.parse(strFromU8(files["project.json"]));
const { messages, ...editorScene } = scene;
const { messages: archiveMessages, ...exportedScene } = project;
assert.deepEqual(exportedScene, editorScene);
assert.deepEqual(archiveMessages, []);
assert.equal(project.revision, 19);
const bakedModels = project.entities.map(({ geometry }) => {
  const key = geometry.model.sha256;
  const bytes = files[`models/generated/${key}.glb`];
  assert.equal(bytes.byteLength, geometry.model.bytes);
  assert.equal(sha256(bytes), key);
  return key;
});

await mkdir(output, { mode: 0o700 });
const pixels = {
  cage: [673, 209],
  cue: [687, 191],
  switch: [862, 313],
  curtain: [835, 244],
  wash: [801, 318],
};
const viewport = { width: 1280, height: 840 };
const report = {
  status: "running",
  kind: replacementRuntime
    ? "live-archive-with-rebuilt-runtime-loopback-replay"
    : "unmodified-live-archive-loopback-replay",
  archiveSha256,
  originalRuntimeSha256,
  runtimeSha256: sha256(files["runtime.js"]),
  sceneId: project.id,
  revision: project.revision,
  sameSceneAndGame: true,
  omittedEditorMessages: messages.length,
  verifiedBundledGlbs: bakedModels.length,
  viewport,
  pixels,
  interactions: [],
  externalRequests: 0,
  failedArchiveReads: [],
  pageErrors: 0,
};

const contentType = {
  css: "text/css",
  glb: "model/gltf-binary",
  html: "text/html",
  js: "text/javascript",
  json: "application/json",
  wasm: "application/wasm",
};
const server = createServer((request, response) => {
  const path =
    new URL(request.url, "http://127.0.0.1").pathname.slice(1) || "index.html";
  if (request.method !== "GET" || !Object.hasOwn(files, path)) {
    report.failedArchiveReads.push(path);
    return response.writeHead(404).end();
  }
  response.setHeader(
    "Content-Type",
    contentType[path.split(".").at(-1)] ?? "application/octet-stream",
  );
  return response.end(files[path]);
});

let browser, page, started;
const frame = () =>
  page.evaluate(() => {
    const gameplay = window.__ORBSIE_GAMEPLAY_READ__?.();
    return (
      gameplay && {
        projectId: gameplay.projectId,
        revision: gameplay.revision,
        renderer: gameplay.renderer,
        status: gameplay.status,
        score: gameplay.gameScore,
        reset: gameplay.reset,
        cageVisible: gameplay.entities.some(({ id }) => id === "cage"),
        curtain: gameplay.entities.find(({ id }) => id === "curtain")?.position,
      }
    );
  });
const screenshot = (name) =>
  page.screenshot({ path: join(output, `${name}.png`), timeout: 15000 });
async function sample(name) {
  const rgb = await page.evaluate(
    ([x, y]) => window.__THEATRE_SAMPLE__(x, y),
    pixels[name],
  );
  return rgb ?? [0, 0, 0];
}

const red = ([r, g, b]) => r > g + 38 && r > b + 38;
const green = ([r, g, b]) => g > r + 16 && b > r + 8;
const blue = ([r, g, b]) => b > g + 12 && g > r + 12;
const gold = ([r, g, b]) => r > g + 8 && g > b + 22;
const brass = ([r, g, b]) => r > 95 && g > 70 && g > b + 30;

async function waitForColor(name, predicate, timeout = 8000) {
  let rgb;
  await expect
    .poll(
      async () => {
        rgb = await sample(name);
        return predicate(rgb);
      },
      { timeout, intervals: [30, 45, 60, 80] },
    )
    .toBe(true);
  return rgb;
}

async function click(name, witness) {
  const [x, y] = pixels[name];
  const before = await frame();
  await page.mouse.click(x, y);
  const elapsedMs = Math.round(performance.now() - started);
  await expect
    .poll(() => page.evaluate(() => window.__THEATRE_LAST_CLICK__), {
      timeout: 2000,
    })
    .toMatchObject({ x, y, trusted: true, onCanvas: true });
  report.interactions.push({ name, witness, x, y, elapsedMs, before });
}

async function expectRound(score, status = "playing") {
  await expect
    .poll(frame, { timeout: 5000, intervals: [30, 45, 75] })
    .toMatchObject({
      revision: 19,
      projectId: project.id,
      renderer: "webgl",
      status,
      score,
    });
  return frame();
}

try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  report.chromium = browser.version();
  const context = await browser.newContext({
    serviceWorkers: "block",
    reducedMotion: "reduce",
    viewport,
    deviceScaleFactor: 1,
  });
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin)
      return route.continue();
    report.externalRequests++;
    return route.abort();
  });
  await context.addInitScript(() => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    const graphics = new WeakMap();
    const nativeContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...options) {
      if (!["webgl", "webgl2", "experimental-webgl"].includes(type))
        return nativeContext.call(this, type, ...options);
      // Preserve the presented framebuffer for read-only color sampling.
      const context = nativeContext.call(this, type, {
        ...options[0],
        preserveDrawingBuffer: true,
      });
      if (context) graphics.set(this, context);
      return context;
    };
    window.__THEATRE_SAMPLE__ = (x, y) => {
      const canvas = document.querySelector(".gameplay-region canvas");
      const context = graphics.get(canvas);
      if (
        !context ||
        context.getParameter(context.FRAMEBUFFER_BINDING) !== null
      )
        return null;
      const { left, top, width, height } = canvas.getBoundingClientRect();
      const ix = Math.floor(((x - left) * context.drawingBufferWidth) / width);
      const iy = Math.floor(
        (1 - (y - top) / height) * context.drawingBufferHeight,
      );
      const colors = new Uint8Array(36);
      context.readPixels(
        ix - 1,
        iy - 1,
        3,
        3,
        context.RGBA,
        context.UNSIGNED_BYTE,
        colors,
      );
      const totals = [0, 0, 0];
      for (let i = 0; i < colors.length; i += 4)
        for (let c = 0; c < totals.length; c++) totals[c] += colors[i + c];
      return totals.map((value) => Math.round(value / 9));
    };
    window.addEventListener(
      "click",
      (event) => {
        window.__THEATRE_LAST_CLICK__ = {
          x: event.clientX,
          y: event.clientY,
          trusted: event.isTrusted,
          onCanvas: event.target instanceof HTMLCanvasElement,
        };
      },
      { capture: true },
    );
  });
  page = await context.newPage();
  page.on("pageerror", () => {
    report.pageErrors++;
  });
  await page.goto(origin);
  await expect(page.locator("main[data-ready=true]")).toBeVisible({
    timeout: 25_000,
  });
  // Players since wave 7 open on a start card; Play starts the game.
  await startStandalonePlay(page, { card: "auto" });
  await expectRound(0);
  await waitForColor("cage", brass);
  const sound = page.getByRole("button", { name: "Mute game sounds" });
  await sound.click();
  await expect(sound).toHaveAttribute("aria-pressed", "true");
  report.muted = true;
  started = performance.now();

  report.initial = {
    frame: await frame(),
    cue: await waitForColor("cue", red),
    wash: await waitForColor("wash", blue),
  };
  await screenshot("01-muted-initial");
  await click("curtain", "too-early-before-rescue");
  await click("switch", "too-early-before-rescue");
  await page.waitForTimeout(2400);
  report.neutral = {
    frame: await expectRound(0),
    cue: await waitForColor("cue", red),
  };
  assert.equal(report.neutral.frame.cageVisible, true);

  await click("cage", "rescue");
  const rescued = await expectRound(1);
  assert.equal(rescued.cageVisible, false);
  const beforeBeat = await waitForColor("cue", red);
  await click("switch", "wrong-timing-red-cue");
  // Allow the real input to be processed before asserting it had no effect.
  await page.waitForTimeout(200);
  report.wrongTiming = {
    cue: beforeBeat,
    frame: await expectRound(1),
    wash: await waitForColor("wash", blue),
  };

  const greenCue = await waitForColor("cue", green);
  await click("switch", "green-cue");
  report.timedSwitch = { cue: greenCue, frame: await expectRound(2) };
  await click("curtain", "too-early-before-gold");
  await page.waitForTimeout(170);
  report.earlyCurtain = await expectRound(2);

  const goldWash = await waitForColor("wash", gold);
  await screenshot("02-gold-lit-stage");
  await click("curtain", "golden-wash");
  report.win = { wash: goldWash, frame: await expectRound(3, "won") };
  await expect(
    page.getByRole("heading", { name: "Adventure complete" }),
  ).toBeVisible();
  await expect(page.getByText("Final score: 3", { exact: true })).toBeVisible();
  const initialHeight = report.initial.frame.curtain[1];
  const winningHeight = report.win.frame.curtain[1];
  assert.ok(
    winningHeight - initialHeight > 0.35,
    "The curtain did not visibly open.",
  );
  const lastPosition = project.game.rules
    .find(({ id }) => id === "curtain-call")
    .actions.find(
      ({ type, channel }) =>
        type === "animate_transform" && channel === "position",
    )
    .keyframes.at(-1).value;
  await page.waitForTimeout(350);
  report.curtainMotion = {
    authoredEndY: lastPosition[1],
    initialY: initialHeight,
    winningY: winningHeight,
    afterWinY: (await frame()).curtain[1],
    completedAtWin: Math.abs(winningHeight - lastPosition[1]) <= 0.05,
  };
  if (replacementRuntime)
    assert.ok(
      report.curtainMotion.completedAtWin,
      "Curtain must finish before winning.",
    );
  await screenshot("03-curtain-call-win");

  await page.getByRole("button", { name: "Play again" }).click();
  await expect
    .poll(async () => (await frame())?.reset)
    .toBeGreaterThan(report.win.frame.reset);
  report.restart = {
    frame: await expectRound(0),
    cue: await waitForColor("cue", red),
    wash: await waitForColor("wash", blue),
  };
  assert.equal(report.restart.frame.cageVisible, true);
  assert.deepEqual(report.restart.frame.curtain, report.initial.frame.curtain);
  await screenshot("04-restarted");
  assert.equal(report.externalRequests, 0);
  assert.equal(report.pageErrors, 0);
  assert.deepEqual(report.failedArchiveReads, []);
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error = error.message;
  if (page) await screenshot("failure").catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  await writeFile(
    join(output, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      status: report.status,
      clicks: report.interactions.length,
      failedArchiveReads: report.failedArchiveReads,
      error: report.error,
    }),
  );
}
