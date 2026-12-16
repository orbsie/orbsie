#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const origin = new URL(process.env.TEST_URL ?? "http://localhost:3157").origin;
const screenshots = process.env.ORBSIE_GRID_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const prompt =
  "Build a grid puzzle where I step around a divider, collect two chips and reach a dock.";
const controller = {
  type: "grid",
  cellSize: 1.6,
  stepSeconds: 0.18,
  repeat: "press",
};

const piece = (id, label, position, geometry, behavior, scale = [1, 1, 1]) => [
  {
    type: "reserve_entity",
    entity: { id, label, position, scale, stage: "seed", color: "#6accaf" },
  },
  { type: "set_geometry", id, geometry: { detail: "refined", ...geometry } },
  { type: "set_behavior", id, behavior: { type: behavior } },
];

const jade = "chip-route-r1-c2";
const amber = "chip-route-r1-c3";
const dock = "chip-route-r2-c3";
const game = {
  controller,
  variables: [],
  rules: [
    ...[jade, amber].map((entityId) => ({
      id: `score-${entityId}`,
      trigger: { type: "collect", entityId },
      actions: [{ type: "add_score", amount: 5 }],
    })),
    {
      id: "finish",
      trigger: { type: "collision", entityId: dock },
      conditions: [{ operand: { type: "score" }, comparison: "eq", value: 10 }],
      actions: [{ type: "win" }],
    },
  ],
};
const commands = [
  {
    type: "build_grid_layout",
    id: "chip-route",
    label: "Workshop chip route",
    origin: [-1.6, 0, -3.2],
    cellSize: 1.6,
    rows: ["#####", "#.JA#", "#..D#", "#####"],
    tiles: [
      {
        key: "#",
        label: "Workshop wall",
        color: "#435c63",
        shape: "box",
        behavior: "solid",
        height: 1.2,
        merge: true,
      },
      ...[
        ["J", "Jade chip", "#6accaf"],
        ["A", "Amber chip", "#ffc36b"],
      ].map(([key, label, color]) => ({
        key,
        label,
        color,
        shape: "sphere",
        behavior: "collect",
        height: 0.34,
        elevation: 0.25,
        footprint: 0.26,
      })),
      {
        key: "D",
        label: "Terminal dock",
        color: "#8f99ef",
        shape: "cylinder",
        behavior: "portal",
        height: 0.34,
        elevation: 0.25,
        footprint: 0.45,
      },
    ],
  },
  ...piece(
    "thin-bar",
    "Thin glass barrier",
    [0.8, 0, 0],
    {
      kind: "custom",
      parts: [
        {
          shape: "box",
          position: [0, 0.6, 0],
          scale: [0.06, 1.2, 0.8],
          color: "#4479f5",
        },
      ],
    },
    "solid",
  ),
  { type: "set_label", id: dock, label: "Workshop exit dock" },
  { type: "set_game", game },
  { type: "set_grid_spawn", groupId: "chip-route", row: 2, column: 1 },
  {
    type: "commit_revision",
    message: "The chip route is built.",
    verification: {
      version: 1,
      cases: [
        {
          id: "route",
          gridRoute: { targets: [jade, amber, dock] },
          checks: [
            { type: "input-response" },
            { type: "collect-after-input", entityId: jade },
            { type: "collect-after-input", entityId: amber },
            { type: "score", comparison: "eq", value: 10 },
            { type: "outcome", outcome: "won" },
            { type: "restart" },
          ],
        },
      ],
    },
  },
];
const verifiedCopy =
  "Game saved. Verified controls, input-driven collection, score, win, and restart.";
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const errors = [];
let server;

async function observedContext(software = false) {
  const context = await browser.newContext({
    acceptDownloads: true,
    reducedMotion: "reduce",
    serviceWorkers: "block",
    viewport: software
      ? { width: 420, height: 844 }
      : { width: 1280, height: 840 },
    hasTouch: software,
    isMobile: software,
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
  return context;
}

async function playRoute(page, { editor, software = false }) {
  const read = () => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
  await expect
    .poll(async () => (await read())?.renderer)
    .toBe(software ? "software" : "webgl");
  const cell = async (position, expectedScore, state = "playing") => {
    await expect
      .poll(async () => {
        const snapshot = await read();
        return (
          snapshot && {
            position: snapshot.player.position.map((coordinate) =>
              Number(coordinate.toFixed(7)),
            ),
            score: snapshot.gameScore,
            state: snapshot.status,
          }
        );
      })
      .toEqual({ position, score: expectedScore, state });
  };
  const tap = async (key, letter) => {
    if (software)
      await page
        .getByRole("button", { name: `Move ${letter}`, exact: true })
        .tap();
    else await page.keyboard.press(key, { delay: 50 });
  };
  await expect(
    page.getByRole("button", { name: "Jump", exact: true }),
  ).toHaveCount(0);
  await cell([0, 0.42, 0], 0);
  await tap("ArrowRight", "d");
  // Allow the press to reach the simulation before checking the blocked move.
  await page.waitForTimeout(240);
  await cell([0, 0.42, 0], 0);
  if (software) await tap("ArrowUp", "w");
  else {
    await page.keyboard.down("ArrowUp");
    await cell([0, 0.42, -1.6], 0);
    await page.waitForTimeout(420);
    await page.keyboard.up("ArrowUp");
  }
  await cell([0, 0.42, -1.6], 0);
  await tap("ArrowRight", "d");
  await cell([1.6, 0.42, -1.6], 5);
  await tap("ArrowRight", "d");
  await cell([3.2, 0.42, -1.6], 10);
  // Both HUDs count toward the goal of ten chips.
  await expect(page.locator(editor ? ".game-hud strong" : ".score")).toHaveText(
    editor ? "10 / 10" : "◆ 10 / 10 Chips",
  );
  await tap("ArrowDown", "s");
  await cell([3.2, 0.42, 0], 10, "won");
  // Both result cards report the collect goal.
  await expect(
    page.locator(editor ? "#play-result-detail" : "#player-result-detail"),
  ).toHaveText("You collected all 10 chips.");
  if (screenshots) {
    const stage = editor
      ? software
        ? "editor-canvas2d"
        : "editor-webgl"
      : "zip";
    await page.screenshot({ path: join(screenshots, `maze-${stage}-won.png`) });
  }
  await page
    .getByRole("button", {
      name: "Play again",
      exact: true,
    })
    .click();
  await cell([0, 0.42, 0], 0);
}

async function editAndPlay(software) {
  const context = await observedContext(software);
  let intercepted = 0;
  await context.route("**/*", async (route) => {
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
      intercepted++;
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
  page.on("pageerror", (error) => {
    // The injected WebGL failure exercises the normal Canvas2D fallback.
    if (
      software &&
      error.message === "THREE.WebGLRenderer: Error creating WebGL context."
    )
      return;
    errors.push(error.message);
  });
  await page.goto(origin);
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout: 20_000,
  });
  await page.locator("#prompt").fill(prompt);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText(verifiedCopy, { exact: true })).toBeVisible({
    timeout: 25_000,
  });
  await page.waitForURL((url) => url.searchParams.has("session"));
  const sessionId = new URL(page.url()).searchParams.get("session");
  await page.reload();
  // Reopen the saved project and prove the route using the live player.
  await expect(
    page.getByText("The chip route is built.", { exact: true }),
  ).toBeAttached();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await playRoute(page, { editor: true, software });
  assert.equal(intercepted, 1);
  let files;
  if (!software) {
    await page.getByRole("button", { name: "Share Orb", exact: true }).click();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download your world/ }).click();
    const download = await pending;
    assert.equal(await download.failure(), null);
    files = unzipSync(await readFile(await download.path()));
    const project = JSON.parse(strFromU8(files["project.json"]));
    assert.deepEqual(project.game.controller, controller);
    assert.deepEqual(project.game.spawn, [0, 0.42, 0]);
    assert.equal(
      project.groups.find(({ id }) => id === "chip-route")?.label,
      "Workshop chip route",
    );
    assert.equal(
      project.entities.filter(({ parentId }) => parentId === "chip-route")
        .length,
      7,
    );
    assert.equal(
      project.entities.find(({ id }) => id === dock)?.label,
      "Workshop exit dock",
    );
  }
  await context.close();
  return { files, sessionId };
}

try {
  const { files, sessionId: webglSession } = await editAndPlay(false);
  const { sessionId: canvasSession } = await editAndPlay(true);
  server = createServer((request, response) => {
    const path =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    const bytes = files[path];
    if (!bytes) {
      response.writeHead(404).end();
      return;
    }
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
  const standalone = `http://127.0.0.1:${server.address().port}`;
  const context = await observedContext();
  const external = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === standalone || url.protocol === "data:")
      return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(standalone);
  await expect(page.locator("main[data-ready=true]")).toBeVisible({
    timeout: 20_000,
  });
  // The export opens on its start card; Play starts the game.
  await startStandalonePlay(page);
  await expect(page.locator("footer")).toContainText("Arrow keys to step");
  await playRoute(page, { editor: false });
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    JSON.stringify(
      {
        origin,
        prompt,
        webglSession,
        canvasSession,
        editorWebGL: "keyboard",
        editorCanvas2D: "touch",
        archive: "offline WebGL keyboard",
        simulatedVerification: "passed",
        liveProviderCalls: 0,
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
