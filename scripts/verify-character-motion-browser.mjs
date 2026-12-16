#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const origin = new URL(process.env.TEST_URL ?? "http://localhost:3158").origin;
const sentinel = "sentinel";
const scout = "scout";
const beacon = "beacon";
const box = (id, label, position, size, color, wall = false) => [
  {
    type: "reserve_entity",
    entity: { id, label, position, stage: "seed", color },
  },
  {
    type: "set_geometry",
    id,
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [{ shape: "box", position: [0, 0, 0], scale: size, color }],
    },
  },
  ...(wall ? [{ type: "set_behavior", id, behavior: { type: "solid" } }] : []),
];
const seek = (entityId, target, overrides = {}) => ({
  type: "steer_entity",
  entityId,
  target,
  mode: "follow",
  speed: 2.6,
  radius: 0.22,
  range: 12,
  stopDistance: 0.05,
  ...overrides,
});
const player = { type: "player" };
const game = {
  spawn: [0, 0.42, 0],
  controller: { type: "grid", cellSize: 1, stepSeconds: 0.2, repeat: "press" },
  rules: [
    {
      id: "awake",
      trigger: { type: "start" },
      actions: [
        seek(sentinel, player),
        seek(
          scout,
          { type: "entity", entityId: beacon },
          {
            speed: 1.7,
            radius: 0.15,
            stopDistance: 0.4,
          },
        ),
      ],
    },
    {
      id: "signal",
      trigger: { type: "input", action: "jump" },
      actions: [
        seek(sentinel, player, { mode: "flee", range: 4 }),
        { type: "stop_motion", entityId: scout },
      ],
    },
    {
      id: "caught",
      trigger: { type: "collision", entityId: sentinel },
      actions: [{ type: "add_score", amount: 3 }, { type: "lose" }],
    },
  ],
};
const moved = (entityId, minMeters) => ({
  type: "entity-moved",
  entityId,
  minMeters,
});
const score = (value) => ({ type: "score", comparison: "eq", value });
const commands = [
  ...box(
    sentinel,
    "Signal sentinel",
    [-3, 0.45, 0],
    [0.42, 0.64, 0.42],
    "#da6345",
  ),
  ...box(
    "divider",
    "Glass divider",
    [-1.5, 0.6, 0],
    [0.22, 1.2, 2],
    "#7f9fde",
    true,
  ),
  ...box(scout, "Green scout", [0.7, 0.42, 2.4], [0.32, 0.45, 0.32], "#5ca36c"),
  ...box(
    beacon,
    "Signal beacon",
    [3, 0.42, 2.6],
    [0.27, 0.48, 0.27],
    "#ebc354",
  ),
  { type: "set_game", game },
  {
    type: "commit_revision",
    message: "The sentinel and scout are ready.",
    verification: {
      version: 1,
      cases: [
        {
          id: "capture",
          segments: [{ frames: 155, held: [] }],
          checks: [
            moved(sentinel, 2),
            moved(scout, 1),
            { type: "outcome", outcome: "lost" },
            score(3),
            { type: "restart" },
          ],
        },
        {
          id: "signal",
          segments: [{ frames: 50, held: ["jump"] }],
          checks: [{ type: "input-response" }, moved(sentinel, 0.8), score(0)],
        },
      ],
    },
  },
];
const verified =
  "Game saved. Verified character movement, loss, score, restart, and controls.";
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
let server;
const errors = [];
const external = [];

async function contextFor(software) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    reducedMotion: "reduce",
    acceptDownloads: true,
    serviceWorkers: "block",
  });
  await context.addInitScript((forceSoftware) => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    if (forceSoftware) {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...parameters) {
        if (["webgl", "webgl2", "experimental-webgl"].includes(kind))
          return null;
        return getContext.call(this, kind, ...parameters);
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
      errors.push(error.message);
    }),
  );
  return context;
}

async function play(page, editor, renderer) {
  const read = () => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
  await expect.poll(async () => (await read())?.renderer).toBe(renderer);
  await page.waitForFunction(() => {
    const state = window.__ORBSIE_GAMEPLAY_READ__?.();
    const mover = state?.entities.find(({ id }) => id === "sentinel");
    return mover && Math.abs(mover.position[2]) > 1.2;
  });
  await expect(
    page.getByRole("heading", { name: "Try another adventure" }),
  ).toBeVisible({ timeout: 12_000 });
  await expect(page.getByText("Final score: 3", { exact: true })).toBeVisible();
  const first = await read();
  const guide = first.entities.find(({ id }) => id === scout);
  assert(
    guide.position[0] > 1.6,
    "The scout did not approach its entity target",
  );
  await page
    .getByRole("button", {
      name: editor ? "One more adventure" : "Play again",
      exact: true,
    })
    .click();
  await expect.poll(async () => (await read())?.status).toBe("playing");
  await page.keyboard.press("Space", { delay: 55 });
  await page.waitForFunction(() => {
    const actor = window
      .__ORBSIE_GAMEPLAY_READ__?.()
      ?.entities.find(({ id }) => id === "sentinel");
    return actor && actor.position[0] < -3.6;
  });
  const second = await read();
  assert.equal(second.status, "playing");
  assert.equal(second.gameScore, 0);
  assert(
    second.entities.find(({ id }) => id === scout).position[0] < 1.3,
    "The rally action failed to stop the scout",
  );
}

async function editorFixture(software) {
  const context = await contextFor(software);
  let generated = 0;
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
      return route.fulfill({
        contentType: "application/x-ndjson",
        body:
          commands.map((command) => JSON.stringify(command)).join("\n") + "\n",
      });
    }
    return route.continue();
  });
  const page = await context.newPage();
  await page.goto(origin);
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout: 20_000,
  });
  await page
    .locator("#prompt")
    .fill(
      "Build a game where a sentinel goes around a wall to catch the player. Space sends it away and stops a scout that follows a beacon.",
    );
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText(verified, { exact: true })).toBeVisible({
    timeout: 25_000,
  });
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await play(page, true, software ? "software" : "webgl");
  assert.equal(generated, 1);
  let files;
  if (!software) {
    await page.getByRole("button", { name: "Share Orb", exact: true }).click();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download your world/ }).click();
    const download = await pending;
    assert.equal(await download.failure(), null);
    files = unzipSync(await readFile(await download.path()));
    const archived = JSON.parse(strFromU8(files["project.json"]));
    assert.deepEqual(archived.game.rules[0].actions, game.rules[0].actions);
  }
  await context.close();
  return files;
}

try {
  const files = await editorFixture(false);
  await editorFixture(true);
  server = createServer((request, response) => {
    const path =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    const bytes = files[path];
    if (!bytes) return response.writeHead(404).end();
    const types = {
      js: "text/javascript",
      css: "text/css",
      json: "application/json",
      html: "text/html",
    };
    response.setHeader(
      "Content-Type",
      types[path.split(".").at(-1)] ?? "application/octet-stream",
    );
    response.end(bytes);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const offline = `http://127.0.0.1:${server.address().port}`;
  const context = await contextFor(false);
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === offline || url.protocol === "data:")
      return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  const page = await context.newPage();
  await page.goto(offline);
  await expect(page.locator("main[data-ready=true]")).toBeVisible({
    timeout: 20_000,
  });
  // The export opens on its start card; Play starts the game.
  await startStandalonePlay(page);
  await play(page, false, "webgl");
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    JSON.stringify(
      {
        origin,
        tested: ["WebGL editor", "Canvas2D editor", "Offline exported player"],
        behavior: [
          "wall detour",
          "contact and score",
          "entity following",
          "player-triggered retreat",
          "stop motion",
          "restart",
        ],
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
