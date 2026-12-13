#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3163").origin;
const screenshots = process.env.ORBSIE_QUEUE_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const opening = "Build a lantern with a separate handle.";
const active = "Give the lantern a new copper finish.";
const queued = "Make this part turquoise.";
const queuedByName = "Make the Lantern body turquoise.";
const unfinished = "A separate draft I am still typing";
const stopped = "Make this part slightly darker.";
const failing = "Polish this part’s edges.";
const removeQueued = "Keep the current lantern design.";
const removeBody = "Remove the lantern body.";
const interruptedByReload = "Polish this part while keeping its silhouette.";
const box = (id, label, x) => [
  {
    type: "reserve_entity",
    entity: {
      id,
      label,
      position: [x, 0.5, 0],
      stage: "seed",
      color: "#bda277",
    },
  },
  {
    type: "set_geometry",
    id,
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [
        {
          shape: "box",
          position: [0, 0, 0],
          scale: [0.8, 0.8, 0.8],
          color: "#bda277",
        },
      ],
    },
  },
];
const commit = (message) => ({ type: "commit_revision", message });
const copper = "#b97c62";
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const errors = [];
const cases = [];

async function withEditor(mobile, action) {
  const context = await browser.newContext({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1280, height: 820 },
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: "reduce",
  });
  const requests = [];
  const responses = new Map();
  responses.set(opening, [
    ...box("body", "Lantern body", -0.7),
    ...box("handle", "Lantern handle", 0.7),
    commit("The lantern is ready."),
  ]);
  responses.set(queued, [
    { type: "set_material", id: "body", color: "#49a5a2" },
    commit("The selected part is turquoise."),
  ]);
  responses.set(queuedByName, responses.get(queued));
  const held = new Map();
  function hold(prompt, commands) {
    let release;
    const ready = new Promise((resolve) => {
      release = resolve;
    });
    held.set(prompt, { ready, release });
    responses.set(prompt, commands);
    return release;
  }
  try {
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
      if (url.pathname.startsWith("/api/generate")) {
        const request = route.request().postDataJSON();
        requests.push(request);
        assert.equal(request.provider, "free");
        const commands = responses.get(request.prompt);
        assert.ok(
          commands,
          `Unexpected provider request for ${request.prompt}`,
        );
        await held.get(request.prompt)?.ready;
        return route
          .fulfill({
            contentType: "application/x-ndjson",
            body:
              commands.map((entry) => JSON.stringify(entry)).join("\n") + "\n",
          })
          .catch((error) => {
            if (
              request.prompt !== stopped &&
              request.prompt !== interruptedByReload
            )
              throw error;
          });
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin);
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible({ timeout: 25_000 });
    const prompt = page.locator("#prompt");
    await prompt.fill(opening);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(
      page.getByText("The lantern is ready.", { exact: true }),
    ).toBeVisible();
    const select = async (label) => {
      await page
        .getByRole("button", { name: "Show objects", exact: true })
        .click();
      await page
        .getByRole("button", { name: new RegExp(label + ".*ready") })
        .click();
    };
    const busy = page.getByRole("button", { name: "Stop", exact: true });
    const queue = page.getByRole("button", {
      name: "Queue follow-up",
      exact: true,
    });
    const card = page.locator(".prompt-follow-up");
    const send = async (text) => {
      await prompt.fill(text);
      await page
        .getByRole("button", { name: "Change this", exact: true })
        .click();
      await expect(busy).toBeVisible();
    };
    const editPaused = async () => {
      await expect(card).toContainText("Follow-up paused");
      await page
        .getByRole("button", { name: "Edit paused follow-up", exact: true })
        .click();
      await expect(prompt).toHaveValue(queued);
      await expect(prompt).toBeFocused();
      await expect(card).toHaveCount(0);
    };
    await action({
      page,
      prompt,
      requests,
      select,
      busy,
      queue,
      card,
      send,
      hold,
      editPaused,
    });
  } finally {
    for (const { release } of held.values()) release();
    await context.close();
  }
}

try {
  await withEditor(
    false,
    async ({
      page,
      prompt,
      requests,
      select,
      busy,
      card,
      send,
      hold,
      editPaused,
    }) => {
      const release = hold(active, [
        { type: "set_material", id: "body", color: copper },
        commit("The copper finish is applied."),
      ]);
      await select("Lantern body");
      await send(active);
      await expect.poll(() => requests.length).toBe(2);
      await prompt.fill(queued);
      await prompt.press("Enter");
      await expect(card).toContainText("Queued follow-up");
      await expect(card).toContainText(`Lantern body · ${queued}`);
      await expect(prompt).toBeFocused();
      if (screenshots)
        await page.screenshot({ path: join(screenshots, "desktop.png") });
      await select("Lantern handle");
      await prompt.fill(unfinished);
      await prompt.press("Enter");
      assert.equal(requests.length, 2);
      await expect(prompt).toHaveValue(unfinished);
      release();
      await expect.poll(() => requests.length).toBe(3);
      assert.equal(requests[2].selected, "body");
      assert.equal(requests[2].project.id, requests[1].project.id);
      assert.equal(
        requests[2].project.revision,
        requests[1].project.revision + 2,
      );
      assert.equal(
        requests[2].project.entities.find(({ id }) => id === "body").color,
        copper,
      );
      await expect(
        page.getByText("The selected part is turquoise.", { exact: true }),
      ).toBeVisible();
      await expect(busy).toHaveCount(0);
      await expect(prompt).toHaveValue(unfinished);
      await expect(page.locator(".selection-chip")).toContainText(
        "Lantern handle",
      );
      await expect(card).toHaveCount(0);
      cases.push("single slot, stable target, saved revision, composer draft");

      const stopRelease = hold(stopped, [
        commit("This response should be interrupted."),
      ]);
      await send(stopped);
      await expect.poll(() => requests.length).toBe(4);
      await prompt.fill(queued);
      await prompt.press("Enter");
      await expect(card).toContainText("Queued follow-up");
      await busy.click();
      stopRelease();
      await editPaused();
      assert.equal(requests.length, 4);
      cases.push("stop pauses the queued request");

      const badRelease = hold(failing, [
        { error: "Fixture response interrupted", failure: "stream-error" },
      ]);
      await send(failing);
      await expect.poll(() => requests.length).toBe(5);
      await prompt.fill(queued);
      await prompt.press("Enter");
      await expect(card).toContainText("Queued follow-up");
      badRelease();
      await editPaused();
      assert.equal(requests.length, 5);
      cases.push("failed response pauses without discarding text");

      const releaseRemoved = hold(removeQueued, [
        commit("The current design is saved."),
      ]);
      await send(removeQueued);
      await expect.poll(() => requests.length).toBe(6);
      await prompt.fill(queued);
      await prompt.press("Enter");
      await expect(card).toContainText("Queued follow-up");
      await page
        .getByRole("button", { name: "Remove follow-up", exact: true })
        .click();
      await expect(card).toHaveCount(0);
      releaseRemoved();
      await expect(
        page.getByText("The current design is saved.", { exact: true }),
      ).toBeVisible();
      await expect(busy).toHaveCount(0);
      assert.equal(requests.length, 6);
      cases.push("removing a queued follow-up prevents its dispatch");
    },
  );

  await withEditor(
    true,
    async ({
      page,
      prompt,
      requests,
      select,
      queue,
      card,
      send,
      hold,
      editPaused,
    }) => {
      const release = hold(removeBody, [
        { type: "remove_entity", id: "body" },
        commit("The lantern body was removed."),
      ]);
      await select("Lantern body");
      await send(removeBody);
      await expect.poll(() => requests.length).toBe(2);
      await prompt.fill(queued);
      await expect(queue).toBeVisible();
      if (screenshots)
        await page.screenshot({ path: join(screenshots, "mobile-action.png") });
      await queue.click();
      await expect(card).toContainText("Queued follow-up");
      if (screenshots)
        await page.screenshot({ path: join(screenshots, "mobile-queued.png") });
      release();
      await editPaused();
      await expect(
        page.getByText(
          "Choose a new object or apply this follow-up to the world.",
        ),
      ).toBeVisible();
      assert.equal(requests.length, 2);
      cases.push("mobile queue and deleted target");
    },
  );
  await withEditor(
    false,
    async ({ page, prompt, requests, select, card, send, hold }) => {
      const release = hold(interruptedByReload, [
        commit("The interrupted edit is complete."),
      ]);
      await select("Lantern body");
      await send(interruptedByReload);
      await expect.poll(() => requests.length).toBe(2);
      await select("Lantern handle");
      await prompt.fill(queuedByName);
      await prompt.press("Enter");
      await expect(card).toContainText(`Lantern body · ${queuedByName}`);
      const session = new URL(page.url()).searchParams.get("session");
      assert(session);
      await page.reload();
      release();
      await expect(
        page.getByText("The lantern is ready.", { exact: true }),
      ).toBeVisible();
      await expect(card).toContainText("Follow-up paused");
      await expect(card).toContainText(`Lantern body · ${queuedByName}`);
      assert.equal(new URL(page.url()).searchParams.get("session"), session);
      assert.equal(requests.length, 2);
      if (screenshots)
        await page.screenshot({ path: join(screenshots, "after-reload.png") });
      await select("Lantern handle");
      await expect(page.locator(".selection-chip")).toContainText(
        "Lantern handle",
      );
      await page
        .getByRole("button", { name: "Apply paused follow-up", exact: true })
        .click();
      await expect.poll(() => requests.length).toBe(3);
      assert.equal(requests[2].selected, "body");
      assert.equal(requests[2].project.revision, requests[1].project.revision);
      await expect(
        page.getByText("The selected part is turquoise.", { exact: true }),
      ).toBeVisible();
      await expect(page.locator(".selection-chip")).toContainText(
        "Lantern handle",
      );
      await page.reload();
      await expect(
        page.getByText("The selected part is turquoise.", { exact: true }),
      ).toBeVisible();
      await expect(card).toHaveCount(0);
      assert.equal(requests.length, 3);
      cases.push(
        "reload restores the named scope and explicit Apply sends it once with a different selection",
      );
    },
  );
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ origin, cases, providerCalls: 0 }, null, 2));
} finally {
  await browser.close();
}
