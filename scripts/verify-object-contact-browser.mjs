#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const origin = new URL(process.env.TEST_URL ?? "http://localhost:3159").origin;
const pair = { type: "object-contact", firstId: "cart", secondId: "sensor" };
const enter = { ...pair, phase: "enter" };
const exit = { ...pair, firstId: "sensor", secondId: "cart", phase: "exit" };
const box = (id, label, position, scale, color) => [
  {
    type: "reserve_entity",
    entity: { id, label, position, color, stage: "seed" },
  },
  {
    type: "set_geometry",
    id,
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [{ shape: "box", position: [0, 0, 0], scale, color }],
    },
  },
];
const game = {
  spawn: [0, 0.42, 4],
  controller: { type: "grid", cellSize: 1, stepSeconds: 0.2, repeat: "press" },
  rules: [
    {
      id: "drive",
      trigger: { type: "input", action: "jump" },
      actions: [
        {
          type: "move_path",
          entityId: "cart",
          points: [
            [-2, 0.45, 0],
            [2, 0.45, 0],
          ],
          duration: 1.2,
        },
      ],
    },
    {
      id: "reposition",
      trigger: { type: "input", action: "left" },
      actions: [
        { type: "set_position", entityId: "cart", position: [2, 0.45, 0] },
      ],
    },
    {
      id: "enter",
      trigger: enter,
      actions: [{ type: "add_score", amount: 4 }],
    },
    {
      id: "exit",
      trigger: exit,
      actions: [{ type: "add_score", amount: 6 }, { type: "win" }],
    },
  ],
};
const score = (value) => ({ type: "score", comparison: "eq", value });
const commands = [
  ...box("cart", "Amber cart", [-2, 0.45, 0], [0.35, 0.45, 0.4], "#f49750"),
  ...box("sensor", "Blue sensor", [0, 0.45, 0], [0.65, 0.35, 0.4], "#6288ed"),
  { type: "set_game", game },
  {
    type: "commit_revision",
    message: "The cart and sensor are wired together.",
    verification: {
      version: 1,
      cases: [
        {
          id: "drive",
          segments: [{ frames: 90, held: ["jump"] }],
          checks: [
            { type: "input-response" },
            enter,
            exit,
            score(10),
            { type: "outcome", outcome: "won" },
            { type: "restart" },
          ],
        },
        {
          id: "reposition",
          segments: [{ frames: 24, held: ["left"] }],
          checks: [score(0)],
        },
      ],
    },
  },
];
const verified =
  "Game saved. Verified controls, object contact, object separation, score, win, and restart.";
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
let server;
const errors = [];
const externalRequests = [];

async function makeContext(software = false) {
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
  await expect.poll(async () => (await read())?.status).toBe("playing");
  const hud = page.locator(editor ? ".game-hud strong" : ".score");
  await expect(hud).toHaveText(editor ? "0" : "Score: 0");
  const scoreObserver = await hud.evaluateHandle((element) => {
    const values = [];
    const observer = new MutationObserver(() =>
      values.push(element.textContent),
    );
    observer.observe(element, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return { values, observer };
  });
  await page.keyboard.press("Space", { delay: 50 });
  await expect(
    page.getByRole("heading", { name: "Adventure complete" }),
  ).toBeVisible();
  await expect(
    page.getByText("Final score: 10", { exact: true }),
  ).toBeVisible();
  const displayedScores = await scoreObserver.evaluate(
    ({ values, observer }) => {
      observer.disconnect();
      return values;
    },
  );
  assert(displayedScores.includes(editor ? "4" : "Score: 4"));
  await scoreObserver.dispose();
  const completed = await read();
  assert.deepEqual(completed.player.position, [0, 0.42, 4]);
  // Since wave 7 the editor result card also offers "Play again".
  await page
    .getByRole("button", {
      name: "Play again",
      exact: true,
    })
    .click();
  await expect
    .poll(async () => {
      const snapshot = await read();
      return (
        snapshot?.status === "playing" &&
        snapshot.sessionGeneration > completed.sessionGeneration
      );
    })
    .toBe(true);
  await expect(hud).toHaveText(editor ? "0" : "Score: 0");
  await page.keyboard.press("ArrowLeft", { delay: 60 });
  await expect
    .poll(
      async () =>
        (await read())?.entities.find(({ id }) => id === "cart")?.position[0],
    )
    .toBe(2);
  await page.waitForTimeout(300);
  assert.equal((await read()).status, "playing");
  await expect(hud).toHaveText(editor ? "0" : "Score: 0");
}

async function editorFixture(software) {
  const context = await makeContext(software);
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
      "Build a game where Space drives a cart across a sensor and the two contact phases score ten points. Repositioning the cart should leave the score alone.",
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
    const archive = JSON.parse(strFromU8(files["project.json"]));
    assert.deepEqual(
      archive.game.rules.slice(2).map(({ trigger }) => trigger),
      [enter, exit],
    );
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
  const context = await makeContext();
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === offline || url.protocol === "data:")
      return route.continue();
    externalRequests.push(url.origin);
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
  assert.deepEqual(externalRequests, []);
  console.log(
    JSON.stringify(
      {
        origin,
        tested: ["WebGL editor", "Canvas2D editor", "Offline exported player"],
        contactScore: 4,
        separationFinalScore: 10,
        afterTeleport: 0,
        playerMovedDuringDrive: false,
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
