import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import { unzipSync } from "fflate";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3171").origin;
const spawn = [0, 0.42, 0];
const inputRule = (action, actions) => ({
  id: action,
  trigger: { type: "input", action },
  actions,
});
const score = (amount) => ({ type: "add_score", amount });
const commands = (grid) => [
  {
    type: "reserve_entity",
    entity: { id: "marker", label: "Marker", position: [4, 0, -4] },
  },
  {
    type: "set_geometry",
    id: "marker",
    geometry: { kind: "platform", detail: "refined" },
  },
  {
    type: "set_game",
    game: {
      spawn,
      ...(grid && {
        controller: {
          type: "grid",
          cellSize: 1,
          stepSeconds: 0.16,
          repeat: "press",
        },
      }),
      rules: [
        inputRule("right", [score(3)]),
        inputRule("left", [score(5)]),
        inputRule("jump", [score(11)]),
        inputRule("up", [{ type: "reset" }]),
        inputRule("down", [score(7), { type: "win" }]),
      ],
    },
  },
  { type: "commit_revision", message: "Restart input fixture ready." },
];

const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const failures = [];
const cases = [];
let server;

async function contextFor(software) {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 790 },
    reducedMotion: "reduce",
    hasTouch: true,
    serviceWorkers: "block",
  });
  await context.addInitScript((forceSoftware) => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    if (!forceSoftware) return;
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      if (["webgl", "webgl2", "experimental-webgl"].includes(kind)) return null;
      return getContext.call(this, kind, ...args);
    };
  }, software);
  context.on("page", (page) =>
    page.on("pageerror", (error) => {
      if (
        !software ||
        error.message !== "THREE.WebGLRenderer: Error creating WebGL context."
      )
        failures.push(error);
    }),
  );
  return context;
}

const read = (page) => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
const waitFor = (page, name, predicate) =>
  expect
    .poll(async () => predicate(await read(page)), { message: name })
    .toBe(true);

const pointerInput = (page, key, down, pointerId) =>
  page.evaluate(
    (detail) =>
      window.dispatchEvent(new CustomEvent("orbsie-input", { detail })),
    { key, down, pointerId },
  );

async function exercise(page, { name, grid, editor, renderer, runtime }) {
  const restart = page.getByRole("button", {
    name: editor ? "Restart game" : /Restart/,
    exact: editor,
  });
  await expect(restart).toBeVisible();
  await waitFor(
    page,
    name + " is playing",
    (state) => state?.renderer === renderer && state.status === "playing",
  );
  const before = await read(page);
  await page.keyboard.down("d");
  // Keep the pointer held across reset. The desktop editor's D-pad is hidden,
  // so send its window event directly there.
  if (editor) await pointerInput(page, " ", true, 42);
  else {
    await page
      .getByRole("button", { name: grid ? "Action" : "Jump", exact: true })
      .hover();
    await page.mouse.down();
  }
  await waitFor(
    page,
    name + " accepts keyboard and pointer input",
    (state) => state.gameScore === 14 && state.player.position[0] > spawn[0],
  );

  await restart.evaluate((button, triggerRuntimeReset) => {
    const gameplay = document.querySelector('[aria-label="Gameplay area"]');
    const key = (event, value) =>
      gameplay.dispatchEvent(
        new KeyboardEvent(event, { key: value, bubbles: true }),
      );
    const tap = (value) => {
      key("keydown", value);
      key("keyup", value);
    };
    if (triggerRuntimeReset) tap("w");
    // Queue a pointer tap after the reset-triggering key or before the restart
    // click. Its win action and its grid direction both belong to the old round.
    for (const down of [true, false]) {
      window.dispatchEvent(
        new CustomEvent("orbsie-input", {
          detail: { key: "s", down, pointerId: 43 },
        }),
      );
    }
    if (!triggerRuntimeReset) button.click();
  }, runtime);
  await waitFor(
    page,
    name + " advances the session",
    (state) => state.sessionGeneration === before.sessionGeneration + 1,
  );
  const first = await read(page);
  assert.deepEqual(first.player.position, spawn, name + " initial spawn");
  assert.equal(first.player.velocityY, 0, name + " initial vertical speed");
  // A second Playwright keydown while still held emits an OS-style repeat.
  await page.keyboard.down("d");
  const repeatedAt = (await read(page)).atMs;
  await waitFor(
    page,
    name + " simulates after the repeat",
    (state) => state.atMs >= repeatedAt + 80,
  );
  const restarted = await read(page);
  assert.deepEqual(restarted.player.position, spawn, name + " spawn");
  assert.equal(restarted.player.velocityY, 0, name + " vertical speed");
  assert.equal(restarted.gameScore, 0, name + " score");
  assert.equal(restarted.status, "playing", name + " outcome");
  assert.equal(restarted.won, false, name + " win flag");
  assert.equal(restarted.lost, false, name + " loss flag");
  assert.equal(
    restarted.reset,
    before.reset + Number(!runtime),
    name + " reset source",
  );
  await page.keyboard.up("d");
  if (editor) await pointerInput(page, " ", false, 42);
  else await page.mouse.up();

  if (runtime) await page.keyboard.down("a");
  else {
    // A press in the same browser task as the restart click is already fresh.
    await restart.evaluate((button, useKeyboard) => {
      button.click();
      if (useKeyboard)
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", { key: "a", bubbles: true }),
        );
      else
        window.dispatchEvent(
          new CustomEvent("orbsie-input", {
            detail: { key: "a", down: true, pointerId: 44 },
          }),
        );
    }, grid);
  }
  await waitFor(
    page,
    name + " accepts fresh input",
    (state) =>
      state.sessionGeneration ===
        restarted.sessionGeneration + Number(!runtime) &&
      state.gameScore === 5 &&
      state.player.position[0] < spawn[0],
  );
  await page.keyboard.up("a");
  await pointerInput(page, "a", false, 44);
  if (grid) assert.equal((await read(page)).player.position[0], -1);
  await page.keyboard.press("s");
  await expect(
    page.getByText("Final score: 12", { exact: true }),
  ).toBeVisible();
  cases.push(name);
}

async function runChecks(page, options) {
  for (const runtime of [true, false]) {
    const name = `${options.name} ${runtime ? "runtime reset" : "manual restart"}`;
    try {
      await exercise(page, { ...options, name, runtime });
    } catch (error) {
      failures.push(error);
    }
    await page.keyboard.up("d");
    await page.keyboard.up("a");
    await pointerInput(page, "a", false, 44);
    if (options.editor) await pointerInput(page, " ", false, 42);
    else await page.mouse.up();
    // Each case starts from the same active, clean round.
    const previous = await read(page);
    await page
      .getByRole("button", {
        name: options.editor ? "Restart game" : /Restart/,
        exact: options.editor,
      })
      .evaluate((button) => button.click());
    await waitFor(
      page,
      name + " restores the round",
      (state) =>
        state.sessionGeneration > previous.sessionGeneration &&
        state.status === "playing" &&
        state.gameScore === 0,
    );
  }
}

async function editor(renderer, grid) {
  const context = await contextFor(renderer === "software");
  let fixtureRequests = 0;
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
        fixtureRequests++;
        return route.fulfill({
          contentType: "application/x-ndjson",
          body:
            commands(grid)
              .map((command) => JSON.stringify(command))
              .join("\n") + "\n",
        });
      }
      return url.pathname.startsWith("/api/")
        ? route.abort()
        : route.continue();
    });
    const page = await context.newPage();
    await page.goto(origin);
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible({ timeout: 25_000 });
    await page
      .locator("#prompt")
      .fill("Create a simple game with movement, score, win, and reset.");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    const play = page.getByRole("button", { name: "Play", exact: true });
    await expect(play).toBeEnabled({ timeout: 25_000 });
    await play.click();
    await runChecks(page, {
      name: `editor ${renderer} ${grid ? "grid" : "free"}`,
      grid,
      editor: true,
      renderer,
    });
    await page.getByRole("button", { name: "Share Orb", exact: true }).click();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download your world/ }).click();
    const files = unzipSync(await readFile(await (await pending).path()));
    assert.equal(fixtureRequests, 1);
    return files;
  } finally {
    await context.close();
  }
}

async function player(files, renderer, grid) {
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
  const context = await contextFor(renderer === "software");
  try {
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === offline
        ? route.continue()
        : route.abort(),
    );
    const page = await context.newPage();
    await page.goto(offline);
    await expect(page.locator("main[data-ready=true]")).toBeVisible({
      timeout: 25_000,
    });
    // The export opens on its start card; Play starts the game.
    await startStandalonePlay(page);
    await runChecks(page, {
      name: `independent ${renderer} ${grid ? "grid" : "free"}`,
      grid,
      editor: false,
      renderer,
    });
  } finally {
    await context.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

try {
  const grid = await editor("webgl", true);
  const free = await editor("software", false);
  await player(free, "webgl", false);
  await player(grid, "software", true);
  console.log(JSON.stringify({ cases, providerCalls: 0 }, null, 2));
  if (failures.length)
    throw new AggregateError(failures, "Gameplay restart checks failed");
} finally {
  await browser.close();
}
