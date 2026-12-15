#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";

const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3162").origin;
const button = (action) => ({ type: "input", action });
const timer = (name) => ({ type: "countdown", name });
const start = (name, seconds) => ({ type: "start_countdown", name, seconds });
const count = (name, value) => ({
  type: "countdown-expirations",
  name,
  count: value,
});
const score = (value) => ({ type: "score", comparison: "eq", value });
const phase = (value) => ({
  operand: { type: "variable", name: "phase" },
  comparison: "eq",
  value,
});
const setPhase = (value) => ({ type: "set_variable", name: "phase", value });
const lamp = (color) => ({ type: "set_color", entityId: "lamp", color });
const add = (amount) => ({ type: "add_score", amount });
const segment = (frames, ...held) => ({ frames, held });
const game = {
  spawn: [0, 0.42, 3],
  controller: { type: "grid", cellSize: 1, stepSeconds: 0.2, repeat: "press" },
  variables: [{ name: "phase", initial: 0 }],
  rules: [
    {
      id: "open-valve",
      trigger: button("jump"),
      conditions: [phase(0)],
      actions: [setPhase(1), lamp("#e79045"), add(1), start("leak", 1.8)],
    },
    {
      id: "repair-valve",
      trigger: button("right"),
      conditions: [phase(1)],
      actions: [
        setPhase(2),
        lamp("#83cae1"),
        { type: "cancel_countdown", name: "leak" },
        start("stabilize", 2.1),
      ],
    },
    {
      id: "lose-water",
      trigger: timer("leak"),
      actions: [lamp("#c15a4d"), { type: "lose" }],
    },
    {
      id: "stabilized",
      trigger: timer("stabilize"),
      actions: [lamp("#73b76b"), add(3), { type: "win" }],
    },
  ],
};
const commands = [
  {
    type: "reserve_entity",
    entity: {
      id: "lamp",
      label: "Valve status lamp",
      position: [0, 0.8, 0],
      color: "#fae099",
      stage: "seed",
    },
  },
  {
    type: "set_geometry",
    id: "lamp",
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [
        {
          shape: "box",
          position: [0, -0.45, 0],
          scale: [0.75, 0.4, 0.75],
          color: "#519271",
        },
        {
          shape: "sphere",
          position: [0, 0.18, 0],
          scale: [0.5, 0.58, 0.5],
          color: "#fae099",
        },
      ],
    },
  },
  { type: "set_game", game },
  {
    type: "commit_revision",
    message: "The greenhouse valve and its warning lamp are ready.",
    verification: {
      version: 1,
      cases: [
        {
          id: "repair",
          segments: [segment(10, "jump"), segment(145, "right")],
          checks: [
            { type: "input-response" },
            count("leak", 0),
            count("stabilize", 1),
            score(4),
            { type: "outcome", outcome: "won" },
            { type: "restart" },
          ],
        },
        {
          id: "fail",
          segments: [segment(130, "jump")],
          checks: [
            count("leak", 1),
            score(1),
            { type: "outcome", outcome: "lost" },
          ],
        },
      ],
    },
  },
];
const body =
  commands.map((command) => JSON.stringify(command)).join("\n") + "\n";
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
let server;
const pageErrors = [];

async function contextFor(software = false) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.addInitScript((forceSoftware) => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    if (forceSoftware) {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        if (["webgl", "webgl2", "experimental-webgl"].includes(kind))
          return null;
        return getContext.call(this, kind, ...args);
      };
    }
  }, software);
  context.on("page", (page) =>
    page.on("pageerror", (error) => {
      if (
        software &&
        error.message === "THREE.WebGLRenderer: Error creating WebGL context."
      )
        return;
      pageErrors.push(error.message);
    }),
  );
  return context;
}

async function verifyPlay(page, renderer, editor) {
  const read = () => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
  const currentStatus = async () => (await read())?.status;
  const timeoutReason = page.getByText("Leak expired.", { exact: true });
  await expect.poll(async () => (await read())?.renderer).toBe(renderer);
  await expect.poll(currentStatus).toBe("playing");
  await page.keyboard.press("Space", { delay: 55 });
  await expect.poll(async () => (await read())?.gameScore).toBe(1);
  await page.keyboard.press("ArrowRight", { delay: 55 });
  await expect(page.getByText("Final score: 4", { exact: true })).toBeVisible();
  await expect(timeoutReason).toHaveCount(0);
  assert.equal(await currentStatus(), "won");

  const restart = page.getByRole("button", { name: "Play again", exact: true });
  await restart.click();
  await expect.poll(currentStatus).toBe("playing");
  await expect.poll(async () => (await read())?.gameScore).toBe(0);
  await page.keyboard.press("ArrowRight", { delay: 55 });
  assert.equal(await currentStatus(), "playing");
  await page.keyboard.press("Space", { delay: 55 });
  await expect(page.getByText("Final score: 1", { exact: true })).toBeVisible();
  await expect(timeoutReason).toBeVisible();
  assert.equal(await currentStatus(), "lost");
  await restart.click();
  await expect.poll(currentStatus).toBe("playing");
  await expect.poll(async () => (await read())?.gameScore).toBe(0);
  await expect(timeoutReason).toHaveCount(0);
}

async function editor(software) {
  const context = await contextFor(software);
  let generated = 0;
  try {
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/config")
        return route.fulfill({
          json: { accounts: false, groundedAuthoringProgress: true },
        });
      if (url.pathname === "/api/trial")
        return route.fulfill({
          json: { enabled: true, remaining: 25, limit: 25 },
        });
      if (url.pathname === "/api/generate") {
        generated++;
        assert.equal(route.request().postDataJSON().provider, "free");
        return route.fulfill({ contentType: "application/x-ndjson", body });
      }
      return route.continue();
    });
    const page = await context.newPage();
    await page.goto(origin);
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible({ timeout: 20_000 });
    await page
      .locator("#prompt")
      .fill(
        "Build a timed greenhouse repair game. Space opens the valve and starts a leak. Right repairs it if there is still time. Win when pressure stabilizes. Lose if the leak runs too long.",
      );
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(
      page.getByRole("status", { name: "Latest creation update" }),
    ).toContainText(
      "Game saved. Verified controls, countdown timing, score, win, restart, and loss.",
      { timeout: 25_000 },
    );
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await verifyPlay(page, software ? "software" : "webgl", true);
    assert.equal(generated, 1);
    if (software) return;
    await page.getByRole("button", { name: "Share Orb", exact: true }).click();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download your world/ }).click();
    const files = unzipSync(await readFile(await (await pending).path()));
    const archive = JSON.parse(strFromU8(files["project.json"]));
    assert.deepEqual(
      archive.game.rules.slice(2).map(({ trigger }) => trigger),
      [timer("leak"), timer("stabilize")],
    );
    return files;
  } finally {
    await context.close();
  }
}

try {
  const files = await editor(false);
  await editor(true);
  server = createServer((request, response) => {
    const path =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    const bytes = files[path];
    if (!bytes) return response.writeHead(404).end();
    const mime = {
      js: "text/javascript",
      css: "text/css",
      json: "application/json",
      html: "text/html",
    };
    response.setHeader(
      "Content-Type",
      mime[path.split(".").at(-1)] ?? "application/octet-stream",
    );
    response.end(bytes);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const offline = `http://127.0.0.1:${server.address().port}`;
  const context = await contextFor();
  const outsideRequests = [];
  await context.route("**/*", (route) => {
    const target = new URL(route.request().url());
    if (target.origin === offline || target.protocol === "data:")
      return route.continue();
    outsideRequests.push(target.origin);
    return route.abort();
  });
  const page = await context.newPage();
  // A shared game waits on its title card until the visitor presses Play.
  await page.goto(offline);
  const startCard = page.locator("[data-play-card=start]");
  await expect(startCard).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  await expect(page.locator(".gameplay-region[data-playing]")).toHaveCount(0);
  await startCard.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("main[data-ready=true]")).toBeVisible({
    timeout: 20_000,
  });
  await verifyPlay(page, "webgl", false);
  assert.deepEqual(outsideRequests, []);
  assert.deepEqual(pageErrors, []);
  console.log(
    JSON.stringify(
      {
        origin,
        tested: ["WebGL editor", "Canvas2D editor", "Offline exported player"],
        stabilizedScore: 4,
        leakScore: 1,
        restartScore: 0,
        providerCalls: 0,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
