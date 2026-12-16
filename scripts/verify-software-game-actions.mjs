import { chromium, expect } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { unzipSync, strFromU8 } from "fflate";
import sharp from "sharp";
import { startStandalonePlay } from "./lib/play-start-card.mjs";
const dir =
  process.env.ORBSIE_GAME_ACTIONS_EVIDENCE_DIRECTORY ??
  "docs/evidence/game-actions";
const focusOnly = process.env.ORBSIE_GAME_ACTIONS_FOCUS_ONLY === "1";
await mkdir(dir, { recursive: true });
const variable = (name, value) => ({
  operand: { type: "variable", name },
  comparison: "eq",
  value,
});
const rule = (id, trigger, actions, conditions = []) => ({
  id,
  trigger,
  actions,
  conditions,
});
const input = (action) => ({ type: "input", action });
const game = {
  variables: [
    { name: "armed", initial: 0 },
    { name: "jumps", initial: 0 },
  ],
  rules: [
    rule("arm", input("jump"), [
      { type: "set_variable", name: "armed", value: 1 },
      { type: "add_variable", name: "jumps", amount: 1 },
    ]),
    rule(
      "gated",
      input("up"),
      [{ type: "add_score", amount: 7 }],
      [variable("armed", 1), variable("jumps", 1)],
    ),
    rule("click", { type: "click", entityId: "target" }, [
      { type: "add_score", amount: 3 },
      { type: "set_color", entityId: "target", color: "#0000ff" },
    ]),
    rule("hide", input("left"), [
      { type: "set_visibility", entityId: "target", visible: false },
    ]),
    rule("show", input("down"), [
      { type: "set_visibility", entityId: "target", visible: true },
      { type: "set_position", entityId: "target", position: [2.8, 0, 0] },
    ]),
    rule("path", input("right"), [
      {
        type: "move_path",
        entityId: "target",
        points: [
          [2.8, 0, 0],
          [4.8, 0, 0],
        ],
        duration: 1,
        loop: false,
      },
    ]),
  ],
};
const focusFixtureGame = {
  variables: [],
  rules: [
    rule("reach-target-to-win", { type: "collision", entityId: "target" }, [
      { type: "win" },
    ]),
  ],
};
const fixtureGame = focusOnly ? focusFixtureGame : game;
const commands = [
  {
    type: "reserve_entity",
    entity: {
      id: "target",
      label: "Clickable cube",
      // Keep the object clear of the editor conversation card so the same
      // pixel evidence works for both the editor and standalone player.
      position: focusOnly ? [0, 0, 3.4] : [3.5, 0, 0],
      color: "#ff00ff",
      stage: "seed",
    },
  },
  {
    type: "set_geometry",
    id: "target",
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [
        {
          shape: "box",
          position: [0, 0.65, 0],
          scale: [1.3, 1.3, 1.3],
          color: "#ff00ff",
        },
      ],
    },
  },
  { type: "set_game", game: fixtureGame },
  { type: "commit_revision", message: "Action game ready." },
];
const report = {
  passed: false,
  realProviderCalls: 0,
  editor: {},
  standalone: {},
  pageErrors: [],
  expectedFailureErrors: [],
  externalStandaloneRequests: [],
};
const browser = await chromium.launch({
  args: [
    "--no-sandbox",
    "--disable-webgl",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const browserContext = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  reducedMotion: "reduce",
});
await browserContext.addInitScript(() => {
  window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
});
await browserContext.addInitScript(() => {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, attributes) {
    if (kind === "webgl2" || kind === "webgl" || kind === "experimental-webgl")
      return null;
    return getContext.call(this, kind, attributes);
  };
});
let page, player, server;
// Locate the actual rendered colored object. No store, React internals or test hooks.
async function canvasPixels(page) {
  const canvas = page.locator(".software-world canvas");
  const box = await canvas.boundingBox();
  if (!box) return undefined;
  const dataUrl = await canvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) return "";
    return element.toDataURL("image/png");
  });
  const encoded = dataUrl.split(",")[1];
  if (!encoded) return undefined;
  const { data, info } = await sharp(Buffer.from(encoded, "base64"))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, info, box };
}
async function coloredCenter(page, color) {
  const pixels = await canvasPixels(page);
  if (!pixels) return null;
  const { data, info, box } = pixels;
  let count = 0,
    xsum = 0,
    ysum = 0;
  for (let y = 180; y < info.height - 130; y++)
    for (let x = 0; x < info.width; x++) {
      const offset = (y * info.width + x) * 4;
      const [r, g, b] = data.subarray(offset, offset + 3);
      const matches =
        color === "pink"
          ? r > 160 && b > 130 && g < 130
          : b > 145 && r < 115 && g < 145;
      if (matches) {
        count++;
        xsum += x;
        ysum += y;
      }
    }
  return count > 50
    ? {
        x: box.x + (xsum / count) * (box.width / info.width),
        y: box.y + (ysum / count) * (box.height / info.height),
        pixels: count,
      }
    : null;
}
async function center(page, color) {
  let found;
  await expect
    .poll(
      async () => {
        found = await coloredCenter(page, color);
        return !!found;
      },
      { timeout: 20000 },
    )
    .toBe(true);
  return found;
}
async function settledCenter(page, color) {
  let previous;
  await expect
    .poll(
      async () => {
        const next = await coloredCenter(page, color);
        const stable =
          next &&
          previous &&
          Math.hypot(next.x - previous.x, next.y - previous.y) < 1;
        previous = next;
        return Boolean(stable);
      },
      { timeout: 15000, intervals: [200] },
    )
    .toBe(true);
  return previous;
}

async function verifyStandaloneRestartFocus(page, result) {
  result.renderer = "software-forced";
  result.restartStage = "before-click";
  const region = page.getByRole("region", {
    name: "Gameplay area",
    exact: true,
  });
  const restart = page.getByRole("button", { name: /Restart/ });
  const readObservation = () =>
    page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.() ?? null);
  await restart.click();
  result.restartStage = "clicked";
  await expect(region).toBeFocused();
  result.restartFocus = true;
  result.restartStage = "focused";
  let baseline;
  let stableFrames = 0;
  let lastAtMs = -Infinity;
  result.restartGroundedSamples = [];
  await expect
    .poll(
      async () => {
        const observation = await readObservation();
        result.restartLastObservation = observation
          ? {
              atMs: observation.atMs,
              reset: observation.reset,
              projectId: observation.projectId,
              position: [...observation.player.position],
              velocityY: observation.player.velocityY,
            }
          : null;
        if (!observation || observation.atMs <= lastAtMs) return false;
        lastAtMs = observation.atMs;
        if (
          Math.abs(observation.player.position[1] - 0.42) < 0.08 &&
          Math.abs(observation.player.velocityY) < 0.02
        ) {
          stableFrames += 1;
          baseline = observation;
          result.restartGroundedSamples.push({
            atMs: observation.atMs,
            position: [...observation.player.position],
            velocityY: observation.player.velocityY,
          });
          return stableFrames >= 3;
        }
        stableFrames = 0;
        return false;
      },
      { timeout: 5000 },
    )
    .toBe(true);
  result.restartStage = "grounded";
  let jumped;
  let spaceHeld = false;
  await page.evaluate(() => {
    const events = [];
    window.__ORBSIE_GAMEPLAY_FOCUS_EVENTS__ = events;
    window.addEventListener(
      "keydown",
      (event) => {
        events.push({
          key: event.key,
          target: event.target instanceof Element ? event.target.tagName : null,
          active: document.activeElement?.className ?? null,
        });
      },
      { capture: true },
    );
  });
  try {
    await page.keyboard.down(" ");
    spaceHeld = true;
    try {
      await expect
        .poll(
          async () => {
            const observation = await readObservation();
            result.restartLastObservation = observation
              ? {
                  atMs: observation.atMs,
                  reset: observation.reset,
                  projectId: observation.projectId,
                  playing: observation.playing,
                  position: [...observation.player.position],
                  velocityY: observation.player.velocityY,
                }
              : null;
            if (!observation || observation.atMs <= lastAtMs) return false;
            lastAtMs = observation.atMs;
            if (
              observation.player.velocityY > 0 &&
              observation.player.position[1] >
                baseline.player.position[1] + 0.02
            ) {
              jumped = observation;
              return true;
            }
            return false;
          },
          { timeout: 5000 },
        )
        .toBe(true);
    } catch (error) {
      result.restartJumpDebug = await page.evaluate(() => ({
        events: window.__ORBSIE_GAMEPLAY_FOCUS_EVENTS__ ?? [],
        activeElement: document.activeElement
          ? {
              tag: document.activeElement.tagName,
              className: document.activeElement.className,
            }
          : null,
        observation: window.__ORBSIE_GAMEPLAY_READ__?.() ?? null,
      }));
      throw error;
    }
  } finally {
    if (spaceHeld) await page.keyboard.up(" ").catch(() => undefined);
  }
  result.restartFocus = true;
  result.restartStage = "jumped";
  result.restartJump = {
    before: {
      atMs: baseline.atMs,
      position: [...baseline.player.position],
      velocityY: baseline.player.velocityY,
    },
    after: {
      atMs: jumped.atMs,
      position: [...jumped.player.position],
      velocityY: jumped.player.velocityY,
    },
  };
}

async function verifyStandaloneReplayFocus(page, result) {
  const region = page.getByRole("region", {
    name: "Gameplay area",
    exact: true,
  });
  const readObservation = () =>
    page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.() ?? null);
  let lastAtMs = -Infinity;
  let grounded;
  let stableFrames = 0;
  await expect
    .poll(
      async () => {
        const observation = await readObservation();
        if (!observation || observation.atMs <= lastAtMs) return false;
        lastAtMs = observation.atMs;
        if (
          !observation.won &&
          Math.abs(observation.player.position[1] - 0.42) < 0.08 &&
          Math.abs(observation.player.velocityY) < 0.02
        ) {
          stableFrames += 1;
          grounded = observation;
          return stableFrames >= 2;
        }
        stableFrames = 0;
        return false;
      },
      { timeout: 5000 },
    )
    .toBe(true);
  let won;
  let forwardHeld = false;
  try {
    await page.keyboard.down("w");
    forwardHeld = true;
    await expect
      .poll(
        async () => {
          const observation = await readObservation();
          if (!observation || observation.atMs <= lastAtMs) return false;
          lastAtMs = observation.atMs;
          if (observation.won) {
            won = observation;
            return true;
          }
          return false;
        },
        { timeout: 5000 },
      )
      .toBe(true);
  } finally {
    if (forwardHeld) await page.keyboard.up("w").catch(() => undefined);
  }
  result.replayWin = {
    before: {
      atMs: grounded.atMs,
      position: [...grounded.player.position],
    },
    after: {
      atMs: won.atMs,
      position: [...won.player.position],
      won: won.won,
    },
  };
  const replay = page.getByRole("button", { name: "Play again", exact: true });
  await expect(replay).toBeVisible();
  await replay.click();
  await expect(region).toBeFocused();
  result.replayFocus = true;
  let replayReset;
  await expect
    .poll(
      async () => {
        const observation = await readObservation();
        if (!observation || observation.atMs <= lastAtMs) return false;
        lastAtMs = observation.atMs;
        if (
          observation.reset > won.reset &&
          observation.won === false &&
          observation.playing === true
        ) {
          replayReset = observation;
          return true;
        }
        return false;
      },
      { timeout: 5000 },
    )
    .toBe(true);
  result.replayReset = {
    atMs: replayReset.atMs,
    reset: replayReset.reset,
    position: [...replayReset.player.position],
  };
}

async function nearbyPixels(page, color, point) {
  const pixels = await canvasPixels(page);
  if (!pixels) return 0;
  const { data, info, box } = pixels;
  const scaleX = info.width / box.width;
  const scaleY = info.height / box.height;
  const localX = (point.x - box.x) * scaleX;
  const localY = (point.y - box.y) * scaleY;
  const radiusX = 90 * scaleX;
  const radiusY = 90 * scaleY;
  const left = Math.max(0, Math.floor(localX - radiusX));
  const right = Math.min(info.width, Math.ceil(localX + radiusX));
  const top = Math.max(0, Math.floor(localY - radiusY));
  const bottom = Math.min(info.height, Math.ceil(localY + radiusY));
  let count = 0;
  for (let y = top; y < bottom; y++)
    for (let x = left; x < right; x++) {
      const offset = (y * info.width + x) * 4;
      const [r, g, b] = data.subarray(offset, offset + 3);
      if (
        color === "blue"
          ? b > 145 && r < 115 && g < 145
          : r > 160 && b > 130 && g < 130
      )
        count++;
    }
  return count;
}
async function exercise(page, editor, result) {
  const score = page.locator(editor ? ".game-hud strong" : ".score");
  const expected = (value) => (editor ? String(value) : `Score: ${value}`);
  const tap = (key) => page.keyboard.press(key, { delay: 100 });
  await expect(score).toHaveText(expected(0));
  await center(page, "pink");
  // A focused button owns Space activation. Click the ground to give gameplay
  // keyboard focus before exercising the jump-triggered variable rule.
  await page.mouse.click(1080, 650);
  await tap("w");
  await expect(score).toHaveText(expected(0));
  await tap(" ");
  await tap("w");
  await expect(score).toHaveText(expected(7));
  result.variableConditions = true;
  const initial = await settledCenter(page, "pink");
  await page.mouse.click(initial.x, initial.y);
  await expect(score).toHaveText(expected(10));
  const blue = await center(page, "blue");
  console.log(`blue center: ${JSON.stringify(blue)}`);
  result.clickAndColor = true;
  await tap("a");
  await expect
    .poll(() => nearbyPixels(page, "blue", blue), { timeout: 20000 })
    .toBeLessThan(50);
  await page.mouse.click(blue.x, blue.y);
  await expect(score).toHaveText(expected(10));
  result.hiddenNotClickable = true;
  const targetPosition = () =>
    page.evaluate(
      () =>
        window
          .__ORBSIE_GAMEPLAY_READ__?.()
          .entities.find(({ id }) => id === "target")?.position[0],
    );
  await tap("s");
  await expect.poll(targetPosition).toBeCloseTo(2.8, 3);
  const moved = await settledCenter(page, "blue");
  console.log(`moved center: ${JSON.stringify(moved)}`);
  await page.mouse.click(moved.x, moved.y);
  await expect(score).toHaveText(expected(13));
  result.setPositionVisible = true;
  await tap("d");
  await expect.poll(targetPosition, { timeout: 15000 }).toBeCloseTo(4.8, 3);
  const end = await settledCenter(page, "blue");
  await page.mouse.click(end.x, end.y);
  await expect(score).toHaveText(expected(16));
  result.pathMovesVisibleObject = true;
  await tap(" ");
  await tap("w");
  await expect(score).toHaveText(expected(16));
  result.changedVariableClosesGate = true;
  await page.screenshot({
    path: `${dir}/${editor ? "editor" : "standalone"}-actions.png`,
  });
  await page
    .getByRole("button", {
      name: editor ? "Restart game" : /Restart/,
      exact: editor,
    })
    .click();
  await expect(score).toHaveText(expected(0));
  await center(page, "pink");
  await tap("w");
  await expect(score).toHaveText(expected(0));
  result.restartRestoresColorAndVariables = true;
}
try {
  page = await browserContext.newPage();
  page.on("pageerror", (error) => {
    if (error.message.includes("Error creating WebGL context"))
      report.expectedFailureErrors.push(error.message);
    else report.pageErrors.push(error.message);
  });
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/config")
      return route.fulfill({ json: { accounts: false } });
    if (path === "/api/trial")
      return route.fulfill({ json: { enabled: true, remaining: 3 } });
    if (path === "/api/generate")
      return route.fulfill({
        contentType: "application/x-ndjson",
        body: commands.map((c) => JSON.stringify(c)).join("\n") + "\n",
      });
    return route.fulfill({ json: { models: [] } });
  });
  await page.goto(process.env.TEST_URL ?? "http://127.0.0.1:3024");
  await page
    .locator("#prompt")
    .fill(
      "Create an interactive cube with variable gates, color and movement actions.",
    );
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(
    page.getByText("Action game ready.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  if (!focusOnly) await exercise(page, true, report.editor);
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Download your world/ }).click();
  await (await download).saveAs(dir + "/world.zip");
  const files = unzipSync(await readFile(dir + "/world.zip"));
  expect(JSON.parse(strFromU8(files["project.json"])).game).toEqual(
    fixtureGame,
  );
  if (focusOnly) await page.close();
  server = createServer((req, res) => {
    const path =
      new URL(req.url, "http://localhost").pathname.slice(1) || "index.html";
    const bytes = files[path];
    if (!bytes) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader(
      "Content-Type",
      {
        js: "text/javascript",
        css: "text/css",
        html: "text/html",
        json: "application/json",
      }[path.split(".").pop()] ?? "application/octet-stream",
    );
    res.end(bytes);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  player = await browserContext.newPage();
  player.on("pageerror", (error) => {
    if (error.message.includes("Error creating WebGL context"))
      report.expectedFailureErrors.push(error.message);
    else report.pageErrors.push(error.message);
  });
  player.on("request", (request) => {
    if (!request.url().startsWith(origin) && !request.url().startsWith("data:"))
      report.externalStandaloneRequests.push(request.url());
  });
  await player.goto(origin);
  await expect(player.locator("main[data-ready=true]")).toBeVisible();
  // The export opens on its start card; Play starts the game.
  await startStandalonePlay(player);
  await expect(player.locator(".software-world canvas")).toBeVisible();
  await expect(player.locator(".score")).toBeVisible();
  await expect(player.locator(".message")).not.toContainText(
    "Graphics are unavailable",
  );
  await expect(player.locator(".message")).not.toContainText("Opening");
  if (focusOnly) {
    await player.bringToFront();
    report.standalone.foregroundBefore = await player.evaluate(() => ({
      visibilityState: document.visibilityState,
      hasFocus: document.hasFocus(),
      readyState: document.readyState,
      performanceNow: performance.now(),
      activeElement: document.activeElement?.className ?? null,
    }));
    await verifyStandaloneRestartFocus(player, report.standalone);
    await verifyStandaloneReplayFocus(player, report.standalone);
  } else await exercise(player, false, report.standalone);
  expect(report.pageErrors).toEqual([]);
  expect(report.expectedFailureErrors).toHaveLength(2);
  expect(report.externalStandaloneRequests).toEqual([]);
  report.passed = true;
} catch (error) {
  report.error = String(error);
  await (player ?? page)
    ?.screenshot({ path: dir + "/failure.png" })
    .catch(() => undefined);
  process.exitCode = 1;
} finally {
  await browserContext.close();
  await browser.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await writeFile(dir + "/report.json", JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
}
