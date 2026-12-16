#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3165").origin;
const useKeyframes = process.argv.includes("--keyframes");
const screenshots = process.env.ORBSIE_TRAVERSAL_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const prompt =
  "Build a game where the player rides the ferry, jumps onto the spring, bounces to the beacon, and wins three points on contact.";
const platform = (id, label, position, scale, color) => [
  {
    type: "reserve_entity",
    entity: { id, label, position, scale, color, stage: "seed" },
  },
  {
    type: "set_geometry",
    id,
    geometry: { kind: "platform", detail: "refined" },
  },
];
const route = {
  type: "traverse",
  waypoints: [
    { type: "land", entityId: "lift" },
    { type: "ride", entityId: "lift", minMeters: 0.65 },
    { type: "bounce", entityId: "spring" },
    { type: "touch", entityId: "beacon" },
  ],
};
const plan = {
  version: 1,
  cases: [
    {
      id: "ride-and-reach",
      segments: [
        { frames: 120, held: [] },
        { frames: 28, held: ["right", "jump"] },
        { frames: 75, held: [] },
      ],
      checks: [
        { type: "input-response" },
        { type: "jump" },
        route,
        { type: "score", comparison: "eq", value: 3 },
        { type: "outcome", outcome: "won" },
        { type: "restart" },
      ],
    },
  ],
};
const scenery = [
  ...platform(
    "lift",
    "Ferry platform",
    [0, 0.15, 0],
    [1.8, 0.5, 1.4],
    "#64b9ab",
  ),
  ...platform(
    "spring",
    "Spring deck",
    [3.39, 0.1, -0.94],
    [1.25, 0.5, 1.25],
    "#f1a35d",
  ),
  { type: "set_behavior", id: "spring", behavior: { type: "bounce" } },
  {
    type: "reserve_entity",
    entity: {
      id: "beacon",
      label: "Beacon",
      position: [3.55, 2.65, -1.02],
      color: "#8e77d7",
      stage: "seed",
    },
  },
  {
    type: "set_geometry",
    id: "beacon",
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [
        {
          shape: "sphere",
          position: [0, 0, 0],
          scale: [0.4, 0.23, 0.4],
          color: "#8e77d7",
        },
      ],
    },
  },
];
const ferryMotion = useKeyframes
  ? [
      ["position", [0, 0.15, 0], [2, 0.15, 0]],
      ["rotation", [0, 0, 0], [0, 0.28, 0]],
      ["scale", [1.8, 0.5, 1.4], [2, 0.5, 1.4]],
    ].map(([channel, start, finish]) => ({
      type: "animate_transform",
      entityId: "lift",
      channel,
      keyframes: [
        { seconds: 0, value: start },
        { seconds: 1.8, value: finish },
      ],
    }))
  : [
      {
        type: "move_path",
        entityId: "lift",
        points: [
          [0, 0.15, 0],
          [2, 0.15, 0],
        ],
        duration: 1.8,
      },
    ];
const game = (teleport) => ({
  spawn: [0, 1.5, 0],
  rules: [
    {
      id: "ferry",
      trigger: teleport ? { type: "timer", seconds: 0.45 } : { type: "start" },
      actions: teleport
        ? [{ type: "set_position", entityId: "lift", position: [2, 0.15, 0] }]
        : ferryMotion,
    },
    {
      id: "reach-beacon",
      trigger: { type: "collision", entityId: "beacon" },
      actions: [{ type: "add_score", amount: 3 }, { type: "win" }],
    },
  ],
});
const commands = (teleport) => [
  ...scenery,
  { type: "set_game", game: game(teleport) },
  {
    type: "commit_revision",
    message: "The ferry and spring route is ready.",
    verification: plan,
  },
];
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const errors = [];
const cases = [];
const sessions = {};
let server;

async function contextFor(software = false) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    reducedMotion: "reduce",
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
        software &&
        error.message === "THREE.WebGLRenderer: Error creating WebGL context."
      )
        return;
      errors.push(error.message);
    }),
  );
  return context;
}

async function playRoute(page, editor, renderer) {
  const read = () => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
  await expect.poll(async () => (await read())?.renderer).toBe(renderer);
  await page.waitForFunction(() => {
    const snapshot = window.__ORBSIE_GAMEPLAY_READ__?.();
    return (
      snapshot?.status === "playing" &&
      snapshot.player.groundedOn === "lift" &&
      snapshot.entities.some(
        ({ id, position }) => id === "lift" && position[0] >= 1.97,
      )
    );
  });
  const aboard = await read();
  assert(aboard.player.position[0] > 1);
  assert(aboard.platformContactCounts.lift > 0);
  if (useKeyframes)
    assert(aboard.entities.find(({ id }) => id === "lift").scale[0] >= 1.99);
  await page.keyboard.down("Space");
  await page.keyboard.down("ArrowRight");
  await page.waitForFunction(
    () => window.__ORBSIE_GAMEPLAY_READ__?.()?.player.position[0] >= 3.35,
  );
  await page.keyboard.up("ArrowRight");
  await page.keyboard.up("Space");
  await expect(page.getByText("Final score: 3", { exact: true })).toBeVisible();
  const finished = await read();
  assert(finished.bounceContactCounts.spring > 0);
  if (screenshots) {
    const stage = editor ? `editor-${renderer}` : "zip";
    await page.screenshot({
      path: join(screenshots, `platformer-${stage}-won.png`),
    });
  }
  // Since wave 7 the editor result card also offers "Play again".
  await page
    .getByRole("button", {
      name: "Play again",
      exact: true,
    })
    .click();
  await expect
    .poll(async () => {
      const restarted = await read();
      return (
        restarted?.status === "playing" &&
        restarted.sessionGeneration > finished.sessionGeneration &&
        restarted.gameScore === 0
      );
    })
    .toBe(true);
}

async function editor(software = false, teleport = false) {
  const context = await contextFor(software);
  let generated = 0;
  try {
    await context.route("**/*", (requestRoute) => {
      const url = new URL(requestRoute.request().url());
      if (url.origin !== origin) return requestRoute.abort();
      if (url.pathname === "/api/config")
        return requestRoute.fulfill({
          json: { accounts: false, groundedAuthoringProgress: true },
        });
      if (url.pathname === "/api/trial")
        return requestRoute.fulfill({
          json: { enabled: true, remaining: 25, limit: 25 },
        });
      if (url.pathname === "/api/generate") {
        generated++;
        assert.equal(requestRoute.request().postDataJSON().provider, "free");
        return requestRoute.fulfill({
          contentType: "application/x-ndjson",
          body:
            commands(teleport)
              .map((entry) => JSON.stringify(entry))
              .join("\n") + "\n",
        });
      }
      return requestRoute.continue();
    });
    const page = await context.newPage();
    await page.goto(origin);
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible({ timeout: 25_000 });
    await page.locator("#prompt").fill(prompt);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    const latest = page.getByRole("status", { name: "Latest creation update" });
    if (teleport) {
      await expect(latest).toContainText(
        "Game scene saved. Still to verify riding Ferry platform.",
        { timeout: 25_000 },
      );
      cases.push("teleport rejected as ride even when score and win pass");
      assert.equal(generated, 1);
      if (screenshots)
        await page.screenshot({
          path: join(screenshots, "platformer-teleport-rejected.png"),
        });
      return;
    }
    await expect(latest).toContainText(
      "Game saved. Verified controls, jumping, traversal, score, win, and restart.",
      { timeout: 25_000 },
    );
    await page.waitForURL((url) => url.searchParams.has("session"));
    sessions[software ? "canvas2d" : "webgl"] = new URL(
      page.url(),
    ).searchParams.get("session");
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await playRoute(page, true, software ? "software" : "webgl");
    cases.push(software ? "Canvas2D editor" : "WebGL editor");
    assert.equal(generated, 1);
    if (software) return;
    await page.getByRole("button", { name: "Share Orb", exact: true }).click();
    if (useKeyframes) {
      const pendingAnimation = page.waitForEvent("download");
      await page
        .getByRole("button", { name: /^Download animated 3D model/ })
        .click();
      const download = await pendingAnimation;
      assert.match(download.suggestedFilename(), /-animated\.glb$/);
      const bytes = await readFile(await download.path());
      assert.equal(bytes.toString("ascii", 0, 4), "glTF");
      assert.equal(bytes.readUInt32LE(4), 2);
      assert.equal(bytes.readUInt32LE(8), bytes.length);
      assert.equal(bytes.toString("ascii", 16, 20), "JSON");
      const gltf = JSON.parse(
        bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)),
      );
      const channels = gltf.animations.flatMap(({ channels }) => channels);
      assert.deepEqual(
        [...new Set(channels.map(({ target }) => target.path))].sort(),
        ["rotation", "scale", "translation"],
      );
      assert.ok(
        channels.every(({ target }) =>
          /^Ferry platform\b/i.test(gltf.nodes[target.node]?.name ?? ""),
        ),
      );
      cases.push("animated GLB transform clips");
    }
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download your world/ }).click();
    const files = unzipSync(await readFile(await (await pending).path()));
    const exported = JSON.parse(strFromU8(files["project.json"]));
    assert.deepEqual(
      exported.entities.map(({ id }) => id),
      ["lift", "spring", "beacon"],
    );
    if (useKeyframes) {
      const tracks = exported.game.rules[0].actions;
      assert.deepEqual(
        tracks.map(({ channel }) => channel),
        ["position", "rotation", "scale"],
      );
      for (const [index, track] of tracks.entries())
        assert.deepEqual(
          track.keyframes[1].value,
          ferryMotion[index].keyframes[1].value,
        );
    }
    return files;
  } finally {
    await context.close();
  }
}

try {
  const files = await editor();
  await editor(true);
  await editor(false, true);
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
  const external = [];
  await context.route("**/*", (requestRoute) => {
    const url = new URL(requestRoute.request().url());
    if (url.origin === offline || url.protocol === "data:")
      return requestRoute.continue();
    external.push(url.origin);
    return requestRoute.abort();
  });
  const page = await context.newPage();
  await page.goto(offline);
  await expect(page.locator("main[data-ready=true]")).toBeVisible({
    timeout: 25_000,
  });
  // The export opens on its start card; Play starts the game.
  await startStandalonePlay(page);
  await playRoute(page, false, "webgl");
  cases.push("offline ZIP player");
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    JSON.stringify(
      {
        origin,
        prompt,
        sessions,
        motion: useKeyframes ? "keyframes" : "path",
        cases,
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
