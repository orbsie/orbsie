#!/usr/bin/env node
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";

const url = new URL(process.env.TEST_URL ?? "http://localhost:3147");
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
    send({ error: "Fixture interrupted", failure: "stream-error" });
  } else {
    send(part("handle", "Lantern handle", 1));
    send(shape("handle"));
    send({ type: "commit_revision", message: "Lantern complete." });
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
  const context = await browser.newContext();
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
      json: { models: [{ id: "openai/gpt-6-luna", name: "Luna" }] },
    }),
  );
  await context.route("**/api/generate", (route) =>
    route.continue({ url: fixture }),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(25_000);
  const connect = async (button) => {
    await button.click();
    await page
      .getByRole("group", { name: "Creation quality" })
      .getByRole("button", { name: "Balanced" })
      .click();
    await page
      .getByPlaceholder("Kept in memory for this tab only")
      .fill("synthetic-fixture-key");
    await page
      .getByRole("button", { name: "Continue with this connection" })
      .click();
  };

  await page.goto(url.href);
  await connect(
    page.getByRole("button", { name: "10 free prompts", exact: true }),
  );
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
  await page.reload();
  assert.equal(requests.length, 1);
  assert.deepEqual((await storageSnapshot(page)).project, saved.project);
  await connect(
    page.getByRole("button", { name: "10 free prompts", exact: true }),
  );
  await page.getByRole("button", { name: "Continue your saved world" }).click();
  await expect(continueButton).toBeVisible();
  await continueButton.click();
  await expect(
    page.getByText("Generation complete. Changes are applied.", {
      exact: true,
    }),
  ).toBeVisible();
  assert.equal(requests.length, 2);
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
  await page.getByRole("button", { name: "Continue your saved world" }).click();
  await expect(
    page.getByRole("heading", { name: "Build a lantern with a handle" }),
  ).toBeVisible();
  await expect(continueButton).toHaveCount(0);
  console.log(
    "Local checkpoint, rollback, reload and explicit continuation passed.",
  );
} finally {
  interrupt();
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
