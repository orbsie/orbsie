#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3245").origin;
const rendererNames = ["webgl", "software"];
const center = [7.547, -4.123];
const hall = {
  id: "hall",
  label: "Signal Hall",
  center: [0, 0],
  size: [5.5, 5.5],
  endpoints: [{ id: "spawn", role: "spawn" }],
};
const vault = {
  id: "vault",
  label: "Signal Vault",
  center,
  size: [5.5, 5.5],
  elevation: 0.34,
  endpoints: [{ id: "goal", role: "goal" }],
};
const build = {
  type: "build_level_layout",
  id: "signal",
  label: "Signal Halls",
  zones: [hall, vault],
  connectors: [
    {
      id: "steps",
      kind: "stairs",
      traversal: "walk",
      from: { zoneId: "hall" },
      to: { zoneId: "vault" },
      width: 2.2,
    },
  ],
  routes: [
    {
      id: "route",
      from: "spawn",
      to: "goal",
      mode: "walk",
      requireReturn: true,
    },
  ],
};
const revision = {
  type: "revise_level_zone",
  levelId: "signal",
  zoneId: "vault",
  zone: { ...vault, floor: { kind: "flat", color: "#3d8782" } },
};
const objective = "signal-crystal";
const verification = {
  version: 1,
  cases: [
    {
      id: "reach-signal",
      segments: [{ frames: 210, held: ["right"] }],
      checks: [
        { type: "input-response" },
        {
          type: "traverse",
          waypoints: [
            { type: "land", entityId: "signal--z-vault--floor" },
            { type: "touch", entityId: objective },
          ],
        },
        { type: "outcome", outcome: "won" },
        { type: "restart" },
      ],
    },
  ],
};
const built = [
  build,
  {
    type: "reserve_entity",
    entity: {
      id: objective,
      label: "Signal Crystal",
      position: [center[0] + 0.65, 0.7, center[1] - 0.35],
      scale: [0.8, 0.8, 0.8],
      color: "#f2ac66",
      stage: "seed",
      behavior: { type: "collect" },
    },
  },
  {
    type: "set_geometry",
    id: objective,
    geometry: { kind: "crystal", detail: "refined" },
  },
  {
    type: "set_game",
    game: {
      spawn: [0, 0.45, 0],
      rules: [
        {
          id: "finish",
          trigger: { type: "collect", entityId: objective },
          actions: [{ type: "add_score", amount: 7 }, { type: "win" }],
        },
      ],
    },
  },
  {
    type: "commit_revision",
    message: "The linked halls are ready.",
    verification,
  },
];
const revised = [
  revision,
  {
    type: "commit_revision",
    message: "The vault floor is now teal.",
    verification,
  },
];
const browser = await chromium.launch({
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const results = [];
let server;
const requests = { external: 0, fixtures: 0 };

async function contextFor(renderer, host, editor) {
  const context = await browser.newContext({
    viewport: { width: 1150, height: 760 },
    reducedMotion: "reduce",
  });
  await context.addInitScript((software) => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    if (!software) return;
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return /webgl/i.test(type) ? null : getContext.call(this, type, ...args);
    };
  }, renderer === "software");
  let calls = 0;
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== host) {
      requests.external++;
      return route.abort();
    }
    if (!editor) {
      assert.ok(!url.pathname.startsWith("/api/"));
      return route.continue();
    }
    if (url.pathname === "/api/config")
      return route.fulfill({
        json: { accounts: false, groundedAuthoringProgress: true },
      });
    if (url.pathname === "/api/trial")
      return route.fulfill({
        json: { enabled: true, remaining: 25, limit: 25 },
      });
    if (url.pathname === "/api/generate") {
      requests.fixtures++;
      return route.fulfill({
        contentType: "application/x-ndjson",
        body:
          (++calls === 1 ? built : revised)
            .map((record) => JSON.stringify(record))
            .join("\n") + "\n",
      });
    }
    return route.continue();
  });
  return context;
}

async function play(page, renderer, editor) {
  const state = () => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
  await expect.poll(async () => (await state())?.renderer).toBe(renderer);
  await page.getByRole("region", { name: "Gameplay area" }).focus();
  await page.keyboard.down("ArrowRight");
  try {
    await expect(page.getByText("Final score: 7", { exact: true })).toBeVisible(
      { timeout: 15_000 },
    );
  } finally {
    await page.keyboard.up("ArrowRight");
  }
  const finish = await state();
  assert(finish.player.position[0] > 7);
  assert(finish.player.position[1] > 0.6);
  assert(
    Object.keys(finish.platformContactCounts).some((id) =>
      id.startsWith("signal--c-steps--"),
    ),
  );
  // Since wave 7 the editor result card also offers "Play again".
  await page
    .getByRole("button", {
      name: "Play again",
      exact: true,
    })
    .click();
  await expect.poll(async () => (await state())?.gameScore).toBe(0);
  results.push({
    renderer,
    editor,
    end: finish.player.position,
    restart: true,
  });
}

try {
  let archive;
  for (const renderer of rendererNames) {
    const context = await contextFor(renderer, origin, true);
    const page = await context.newPage();
    await page.goto(origin);
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible({ timeout: 25_000 });
    await page
      .locator("#prompt")
      .fill(
        "Build two linked halls and let me walk up stairs to collect the signal crystal and win.",
      );
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(
      page.getByText("The linked halls are ready.", { exact: true }),
    ).toBeVisible({ timeout: 25_000 });
    await page
      .locator("#prompt")
      .fill(
        "Recolor only the vault floor to teal. Keep the stairs and the signal crystal.",
      );
    await page.getByRole("button", { name: /^(?:Change this|Send)$/ }).click();
    await expect(
      page.getByText("The vault floor is now teal.", { exact: true }),
    ).toBeVisible({ timeout: 25_000 });
    await page.reload();
    const continueButton = page.getByRole("button", {
      name: "Continue your saved world",
    });
    const playButton = page.getByRole("button", { name: "Play", exact: true });
    await expect(continueButton.or(playButton).first()).toBeVisible({
      timeout: 25_000,
    });
    if (await continueButton.isVisible()) await continueButton.click();
    await playButton.click();
    await play(page, renderer, true);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("button", { name: "Share Orb", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download your world/ }).click();
    archive = unzipSync(await readFile(await (await download).path()));
    const project = JSON.parse(strFromU8(archive["project.json"]));
    assert.equal(project.levelLayouts[0].zones[1].floor.color, "#3d8782");
    assert.equal(project.levelLayouts[0].routes[0].requireReturn, true);
    await context.close();
  }
  server = createServer((request, response) => {
    const path =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    const file = archive[path];
    if (!file) return response.writeHead(404).end();
    const mime = {
      html: "text/html",
      js: "text/javascript",
      json: "application/json",
      css: "text/css",
    };
    response.setHeader(
      "Content-Type",
      mime[path.split(".").at(-1)] ?? "application/octet-stream",
    );
    response.end(file);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const offline = `http://127.0.0.1:${server.address().port}`;
  for (const renderer of rendererNames) {
    const context = await contextFor(renderer, offline, false);
    const page = await context.newPage();
    await page.goto(offline);
    await expect(page.locator("main[data-ready=true]")).toBeVisible({
      timeout: 25_000,
    });
    // The export opens on its start card; Play starts the game.
    await startStandalonePlay(page);
    await play(page, renderer, false);
    await context.close();
  }
  assert.deepEqual(requests, { external: 0, fixtures: 4 });
  console.log(JSON.stringify({ passed: true, results, requests }));
} finally {
  await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
