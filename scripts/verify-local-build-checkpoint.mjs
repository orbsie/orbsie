#!/usr/bin/env node
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";

const url = new URL(process.env.TEST_URL ?? "http://localhost:3147");
async function interceptGeneration(context, fixture) {
  if (url.protocol === "http:") {
    await context.route("**/api/generate", (route) =>
      route.continue({ url: fixture }),
    );
    return;
  }
  // Keep the production page on HTTPS and relay fixture chunks through Node.
  // A public origin cannot fetch the loopback server directly.
  const readers = new Map();
  await context.route("**/api/generate", (route) => route.abort());
  await context.exposeBinding(
    "__orbsieFixtureChunk",
    async (_, { id, body }) => {
      if (typeof body === "string") {
        const response = await fetch(fixture, { method: "POST", body });
        readers.set(id, response.body.getReader());
      }
      const reader = readers.get(id);
      if (!reader) throw Error("Missing fixture stream.");
      const { done, value } = await reader.read();
      if (done) readers.delete(id);
      return done ? null : Array.from(value);
    },
  );
  context.on("close", () => {
    for (const reader of readers.values())
      void reader.cancel().catch(() => undefined);
    readers.clear();
  });
  await context.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const target = new URL(
        input instanceof Request ? input.url : input,
        location.href,
      );
      if (
        target.origin !== location.origin ||
        target.pathname !== "/api/generate"
      )
        return nativeFetch(input, init);
      const id = crypto.randomUUID();
      const request = new Request(target, init);
      let body = await request.text();
      const stream = new ReadableStream({
        async pull(controller) {
          request.signal.throwIfAborted();
          const bytes = await window.__orbsieFixtureChunk({ id, body });
          body = undefined;
          if (bytes === null) controller.close();
          else controller.enqueue(Uint8Array.from(bytes));
        },
      });
      return new Response(stream, {
        headers: { "Content-Type": "application/x-ndjson" },
      });
    };
  });
}
const requests = [];
const part = (id, label, x) => ({
  type: "reserve_entity",
  entity: { id, label, position: [x, 0, 0], color: "#e4c79b", stage: "seed" },
});
const shape = (id) => ({
  type: "set_geometry",
  id,
  geometry: {
    kind: "custom",
    detail: "refined",
    parts: [
      { shape: "box", position: [0, 0, 0], scale: [1, 1, 1], color: "#e4c79b" },
    ],
  },
});
const plan = {
  type: "authoring_plan",
  version: 1,
  intent: "object",
  requirements: [
    { id: "case-ready", kind: "ready-entities", targets: ["case"] },
    { id: "handle-ready", kind: "ready-entities", targets: ["handle"] },
  ],
  steps: [
    {
      id: "case",
      summary: "Build the lantern case",
      targets: ["case"],
      dependsOn: [],
      requirements: ["case-ready"],
    },
    {
      id: "handle",
      summary: "Add the handle",
      targets: ["handle"],
      dependsOn: ["case"],
      requirements: ["handle-ready"],
    },
  ],
};
const checkScore = (value) => ({ type: "score", comparison: "eq", value });
const coreProof = {
  version: 1,
  cases: [
    {
      id: "finish",
      segments: [{ frames: 12, held: ["jump"] }],
      checks: [
        { type: "input-response" },
        checkScore(4),
        { type: "outcome", outcome: "won" },
        { type: "restart" },
      ],
    },
    {
      id: "idle",
      segments: [{ frames: 12, held: [] }],
      checks: [checkScore(0)],
    },
  ],
};
const gamePlan = {
  type: "authoring_plan",
  version: 1,
  intent: "game",
  requirements: [
    { id: "pad-ready", kind: "ready-entities", targets: ["pad"] },
    {
      id: "controls-ready",
      kind: "gameplay",
      summary: "Jump for four points and finish",
      verification: coreProof,
    },
    { id: "marker-ready", kind: "ready-entities", targets: ["marker"] },
  ],
  steps: [
    {
      id: "core",
      summary: "Make the game playable",
      targets: ["pad"],
      dependsOn: [],
      requirements: ["pad-ready", "controls-ready"],
    },
    {
      id: "marker",
      summary: "Build a signal marker",
      targets: ["marker"],
      dependsOn: ["core"],
      requirements: ["marker-ready"],
    },
  ],
};
const game = {
  type: "set_game",
  game: {
    variables: [],
    rules: [
      {
        id: "jump-to-finish",
        trigger: { type: "input", action: "jump" },
        conditions: [],
        actions: [{ type: "add_score", amount: 4 }, { type: "win" }],
      },
    ],
  },
};
let finishGame;
const gameGate = new Promise((resolve) => {
  finishGame = resolve;
});
let interrupt;
const interruptGate = new Promise((resolve) => {
  interrupt = resolve;
});
const server = createServer(async (request, response) => {
  let raw = "";
  for await (const chunk of request) raw += chunk;
  const body = JSON.parse(raw);
  requests.push({
    prompt: body.prompt,
    project: body.project,
    checkpoints: body.authoringCheckpoints,
    resume: body.authoringResume,
  });
  response.writeHead(200, {
    "Content-Type": "application/x-ndjson",
    "Access-Control-Allow-Origin": url.origin,
  });
  const send = (record) => response.write(JSON.stringify(record) + "\n");
  if (requests.length === 1) {
    send(plan);
    send(part("case", "Lantern case", 0));
    send(shape("case"));
    send({ type: "authoring_step", version: 1, stepId: "case" });
    send(part("handle", "Lantern handle", 1));
    await interruptGate;
    response.write('{"type":"set_geometry","id":"handle"');
  } else if (requests.length === 2) {
    send(part("handle", "Lantern handle", 1));
    send(shape("handle"));
    send({ type: "commit_revision", message: "Lantern complete." });
  } else if (requests.length === 3) {
    send(gamePlan);
    send(part("pad", "Launch pad", 0));
    send(shape("pad"));
    send(game);
    send({ type: "authoring_step", version: 1, stepId: "core" });
    await gameGate;
    send({ type: "commit_revision", message: "The game is complete." });
  } else if (requests.length === 4) {
    send(part("marker", "Signal marker", 3));
    send(shape("marker"));
    send({ type: "commit_revision", message: "The marker is ready." });
  } else if (requests.length === 5) {
    const failingPlan = structuredClone(gamePlan);
    failingPlan.requirements[1].verification.cases[0].checks[1] = checkScore(8);
    send(failingPlan);
    send(part("pad", "Launch pad", 0));
    send(shape("pad"));
    send(game);
    send({ type: "authoring_step", version: 1, stepId: "core" });
    send(part("marker", "Signal marker", 3));
    send(shape("marker"));
    send({
      type: "commit_revision",
      message: "The game is complete.",
      verification: coreProof,
    });
  }
  response.end();
});
let browser;
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const fixture = `http://127.0.0.1:${server.address().port}/api/generate`;
  browser = await chromium.launch({
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  const openPage = async () => {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    await context.addInitScript(() => {
      window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    });
    await context.route("**/*", async (route) => {
      const origin = new URL(route.request().url()).origin;
      if (origin === url.origin) await route.fallback();
      else await route.abort();
    });
    await context.route("**/api/config", (route) =>
      route.fulfill({
        json: {
          authoringPlan: true,
          authoringCheckpoints: true,
          groundedAuthoringProgress: true,
        },
      }),
    );
    await context.route("**/api/trial", (route) =>
      route.fulfill({
        json: { enabled: true, remaining: 10, limit: 10 },
      }),
    );
    await context.route("**/api/models", (route) =>
      route.fulfill({
        json: {
          models: [
            {
              id: "gpt-6-astra",
              name: "Astra",
              inputPrice: null,
              cachedInputPrice: null,
              outputPrice: null,
              qualityRank: 1,
            },
          ],
        },
      }),
    );
    await context.route("**/api/auth/get-session", (route) =>
      route.fulfill({ json: null }),
    );
    await interceptGeneration(context, fixture);
    const page = await context.newPage();
    page.setDefaultTimeout(25_000);
    await page.goto(url.href);
    return page;
  };
  const ready = async (page) => {
    await expect(
      page.locator('[data-renderer-availability="ready"]'),
    ).toBeVisible({
      timeout: 25000,
    });
    await page
      .getByRole("button", { name: "Connections", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("OpenAI API key", { exact: true })
      .fill("synthetic-fixture-key");
    await dialog
      .getByRole("button", { name: "Check API key", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "Continue with this connection" })
      .click();
    await expect(dialog).toBeHidden();
  };

  const page = await openPage();
  await ready(page);
  await page
    .getByPlaceholder("What experience to build?")
    .fill("Build a lantern with a handle");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect.poll(() => requests.length).toBe(1);
  assert.equal(requests[0].checkpoints, true);
  await expect
    .poll(async () =>
      (await storageSnapshot(page)).project?.entities.map(({ id, stage }) => [
        id,
        stage,
      ]),
    )
    .toEqual([["case", "ready"]]);
  const saved = await storageSnapshot(page);
  interrupt();
  const continueButton = page.getByRole("button", {
    name: "Continue building",
    exact: true,
  });
  await expect(continueButton).toBeVisible();
  await page.waitForURL((url) => url.searchParams.has("session"));
  const lanternUrl = page.url();
  await page.reload();
  assert.equal(requests.length, 1);
  assert.deepEqual((await storageSnapshot(page)).project, saved.project);
  await ready(page);
  await expect(page).toHaveURL(lanternUrl);
  await expect(continueButton).toBeVisible();
  await continueButton.click();
  await expect(
    page.getByText("Generation complete. Changes are applied.", {
      exact: true,
    }),
  ).toBeVisible();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].resume, { completedStepIds: ["case"] });
  assert.match(requests[1].prompt, /Remaining plan steps: Add the handle/);
  assert.deepEqual(
    requests[1].project.entities.map(({ id }) => id),
    ["case"],
  );
  const completed = await storageSnapshot(page);
  assert.deepEqual(
    completed.project.entities.map(({ id, stage }) => [id, stage]),
    [
      ["case", "ready"],
      ["handle", "ready"],
    ],
  );
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Build a lantern with a handle" }),
  ).toBeVisible();
  await expect(continueButton).toHaveCount(0);
  console.log(
    "Local checkpoint, rollback, reload and explicit continuation passed.",
  );
  await page.context().close();

  const gamePage = await openPage();
  await ready(gamePage);
  await gamePage
    .getByPlaceholder("What experience to build?")
    .fill(
      "Build a game where I jump for four points and win. Add a signal marker.",
    );
  await gamePage.getByRole("button", { name: "Create", exact: true }).click();
  await expect.poll(() => requests.length).toBe(3);
  // The conversation keeps the step; the status region may also speak it.
  await expect(
    gamePage
      .getByRole("log", { name: "Conversation" })
      .getByText("Saving your progress so far…", { exact: true }),
  ).toBeVisible();
  const core = (await storageSnapshot(gamePage)).project;
  assert.ok(core?.game);
  assert.deepEqual(
    core.entities.map(({ id }) => id),
    ["pad"],
  );
  const playCore = gamePage.getByRole("button", {
    name: "Play first section",
    exact: true,
  });
  await playCore.click();
  await gamePage.waitForFunction(
    () => window.__ORBSIE_GAMEPLAY_READ__?.()?.status === "playing",
  );
  await gamePage.keyboard.down("Space");
  await expect(
    gamePage.getByText("Final score: 4", { exact: true }),
  ).toBeVisible();
  await gamePage.keyboard.up("Space");
  assert.equal(requests.length, 3);
  finishGame();
  const continueGame = gamePage.getByRole("button", {
    name: "Continue building",
    exact: true,
  });
  await expect(continueGame).toBeVisible();
  await expect(
    gamePage.getByRole("status", { name: "Latest creation update" }),
  ).toContainText("Build a signal marker");
  const partial = (await storageSnapshot(gamePage)).project;
  assert.ok(partial.revision > core.revision);
  await expect(
    gamePage.getByText("Final score: 4", { exact: true }),
  ).toBeVisible();
  await gamePage.getByRole("button", { name: "Play newer version" }).click();
  await gamePage.waitForFunction(
    () => window.__ORBSIE_GAMEPLAY_READ__?.()?.status === "playing",
  );
  await gamePage.waitForURL((url) => url.searchParams.has("session"));
  const gameUrl = gamePage.url();
  await gamePage.reload();
  await ready(gamePage);
  await expect(gamePage).toHaveURL(gameUrl);
  await expect(continueGame).toBeVisible();
  await playCore.click();
  await expect(
    gamePage.getByRole("region", { name: "Gameplay area" }),
  ).toBeFocused();
  await gamePage.waitForFunction(
    () => window.__ORBSIE_GAMEPLAY_READ__?.()?.status === "playing",
  );
  await gamePage.keyboard.down("Space");
  await expect(
    gamePage.getByText("Final score: 4", { exact: true }),
  ).toBeVisible();
  await gamePage.keyboard.up("Space");
  await gamePage.getByRole("button", { name: "One more adventure" }).click();
  await gamePage.waitForFunction(
    () => window.__ORBSIE_GAMEPLAY_READ__?.()?.status === "playing",
  );
  await gamePage.getByRole("button", { name: "Edit", exact: true }).click();
  assert.equal(requests.length, 3);
  await continueGame.click();
  await expect(gamePage.locator(".authoring-activity-latest")).toContainText(
    "Game saved. Verified controls, score, win, and restart.",
  );
  await expect(continueGame).toHaveCount(0);
  assert.equal(requests.length, 4);
  assert.match(requests[3].prompt, /planned entity IDs.*marker/);
  assert.deepEqual(
    requests[3].project.entities.map(({ id }) => id),
    ["pad"],
  );
  const finished = (await storageSnapshot(gamePage)).project;
  assert.deepEqual(
    finished.entities.map(({ id }) => id),
    ["pad", "marker"],
  );
  assert.deepEqual(finished.game, core.game);
  await gamePage.context().close();

  const broken = await openPage();
  await ready(broken);
  await broken
    .getByPlaceholder("What experience to build?")
    .fill(
      "Build a game with a planned eight-point requirement and a signal marker.",
    );
  await broken.getByRole("button", { name: "Create", exact: true }).click();
  await expect.poll(() => requests.length).toBe(5);
  await expect(
    broken.getByRole("status", { name: "Latest creation update" }),
  ).toContainText("Still to verify score");
  // Neither while building nor as a finished step.
  await expect(
    broken.getByText(/^Sav(?:ing|ed) your progress so far/),
  ).toHaveCount(0);
  console.log(
    "Playable core, partial final save, explicit reload continuation, and preservation of a failing planned check passed with synthetic streams.",
  );
} finally {
  interrupt();
  finishGame();
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
