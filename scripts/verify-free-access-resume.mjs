import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import {
  figureId,
  modelCommands,
  modelCommit,
} from "./fixtures/model-to-game.mjs";

const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3196");
assert(
  (origin.hostname === "127.0.0.1" && origin.protocol === "http:") ||
    (process.env.ORBSIE_HOSTED_FIXTURE === "1" &&
      origin.protocol === "https:" &&
      (origin.hostname === "orbsie.com" ||
        /^orbsie-[a-z0-9]+-grappeggias-projects\.vercel\.app$/.test(
          origin.hostname,
        ))),
  "Use loopback or explicitly select the Orbsie hosted fixture target",
);
const browser = await chromium.launch({
  args:
    process.env.ORBSIE_LANDING_GPU === "native"
      ? [
          "--use-gl=angle",
          "--use-angle=vulkan",
          "--enable-features=Vulkan",
          "--ignore-gpu-blocklist",
        ]
      : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const objectPrompt = "Create a teal ceramic figurine with three loose lights.";
const campaignPrompt = "Build a campaign with three playable levels.";
const editPrompt = "Make this taller";
const editCommit = "The figurine is taller.";
const editOutput = [
  { type: "set_transform", id: figureId, scale: [1, 1.25, 1] },
  { type: "commit_revision", message: editCommit },
]
  .map((record) => JSON.stringify(record))
  .join("\n");
const output = modelCommands
  .filter(({ type }) => type !== "authoring_plan")
  .map((record) => JSON.stringify(record))
  .join("\n");
const report = [];

async function fixture(label, test) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    extraHTTPHeaders: process.env.VERCEL_AUTOMATION_BYPASS_SECRET
      ? {
          "x-vercel-protection-bypass":
            process.env.VERCEL_AUTOMATION_BYPASS_SECRET,
        }
      : undefined,
  });
  const generation = [];
  const unexpected = [];
  const errors = [];
  let remaining = 7;
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin.origin) return route.abort();
    if (!url.pathname.startsWith("/api/"))
      return ["GET", "HEAD"].includes(route.request().method())
        ? route.continue()
        : route.abort();
    if (url.pathname === "/api/config")
      return route.fulfill({ json: { accounts: true, authoringReview: true } });
    if (url.pathname === "/api/auth/get-session")
      return route.fulfill({ json: null });
    if (url.pathname === "/api/trial")
      return route.fulfill({ json: { enabled: true, remaining, limit: 10 } });
    if (url.pathname === "/api/generate") {
      const body = route.request().postDataJSON();
      generation.push(body);
      return route.fulfill({
        contentType: "application/x-ndjson",
        body: (body.prompt === editPrompt ? editOutput : output) + "\n",
      });
    }
    unexpected.push(url.pathname);
    return route.fulfill({
      status: 401,
      json: { error: "Unexpected request" },
    });
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(origin.href);
    await expect(page.locator("main.app")).toHaveAttribute(
      "data-renderer-availability",
      "ready",
      { timeout: 25_000 },
    );
    await test({
      page,
      generation,
      setRemaining: (value) => {
        remaining = value;
      },
      dialog: page.locator("dialog.modal"),
      composer: page.locator("#prompt"),
    });
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    report.push({ label, requests: generation.length });
  } finally {
    await context.close();
  }
}

async function chooseUnverifiedOpenAI(page, dialog) {
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: /Use free access/ }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "OpenAI API", exact: true }).click();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
}

try {
  await fixture(
    "submitted prompt resumes once with the guest allowance",
    async ({ page, generation, dialog, composer }) => {
      await chooseUnverifiedOpenAI(page, dialog);
      await composer.fill(objectPrompt);
      await page.getByRole("button", { name: "Create", exact: true }).click();
      await expect(dialog).toBeVisible();
      await expect(composer).toHaveValue(objectPrompt);
      assert.equal(generation.length, 0);
      await dialog.getByRole("button", { name: /Use free access/ }).click();
      await expect.poll(() => generation.length).toBe(1);
      assert.deepEqual(
        generation.map(({ provider, key, model, prompt }) => ({
          provider,
          key,
          model,
          prompt,
        })),
        [{ provider: "free", key: "", model: "", prompt: objectPrompt }],
      );
      await expect(page.getByText(modelCommit, { exact: true })).toBeVisible();
      assert.equal(generation.length, 1);
    },
  );

  await fixture(
    "selected follow-up retains the original object ID",
    async ({ page, generation, dialog, composer }) => {
      await composer.fill(objectPrompt);
      await page.getByRole("button", { name: "Create", exact: true }).click();
      await expect(
        page.getByText("Saved on this device", { exact: true }),
      ).toBeVisible();
      await chooseUnverifiedOpenAI(page, dialog);
      await page
        .getByRole("button", { name: "Show objects", exact: true })
        .click();
      await page
        .locator("#object-finder")
        .getByRole("button", { name: /Lantern Runner Figurine/ })
        .click();
      await composer.fill(editPrompt);
      await page
        .getByRole("button", { name: "Change this", exact: true })
        .click();
      await expect(composer).toHaveValue(editPrompt);
      assert.equal(generation.length, 1);
      await dialog.getByRole("button", { name: /Use free access/ }).click();
      await expect.poll(() => generation.length).toBe(2);
      assert.equal(generation[1].provider, "free");
      assert.equal(generation[1].selected, figureId);
      assert.equal(generation[1].prompt, editPrompt);
      assert.equal(generation[1].project.id, generation[0].project.id);
      await expect(page.getByText(editCommit, { exact: true })).toBeVisible();
      assert.equal(generation.length, 2);
    },
  );

  await fixture(
    "dismissed submission keeps its draft and does not start from general settings",
    async ({ page, generation, dialog, composer }) => {
      await chooseUnverifiedOpenAI(page, dialog);
      await composer.fill(objectPrompt);
      await page.getByRole("button", { name: "Create", exact: true }).click();
      await dialog.getByRole("button", { name: "Close dialog" }).click();
      await page
        .getByRole("button", { name: "Connections", exact: true })
        .click();
      await dialog.getByRole("button", { name: /Use free access/ }).click();
      await expect(dialog).not.toBeVisible();
      await expect(composer).toHaveValue(objectPrompt);
      assert.equal(generation.length, 0);
    },
  );

  await fixture(
    "free access rechecks allowance before sending a request",
    async ({ page, generation, setRemaining, dialog, composer }) => {
      await chooseUnverifiedOpenAI(page, dialog);
      await composer.fill(objectPrompt);
      await page.getByRole("button", { name: "Create", exact: true }).click();
      await expect(dialog).toBeVisible();
      setRemaining(0);
      await dialog.getByRole("button", { name: /Use free access/ }).click();
      await expect(dialog).toContainText(/No free prompts are available/);
      await expect(
        dialog.getByRole("button", { name: /Use free access/ }),
      ).toHaveCount(0);
      await expect(composer).toHaveValue(objectPrompt);
      assert.equal(generation.length, 0);
    },
  );

  await fixture(
    "campaign shows supported connections and keeps its draft",
    async ({ page, generation, dialog, composer }) => {
      await composer.fill(campaignPrompt);
      await page.getByRole("button", { name: "Create", exact: true }).click();
      await expect(dialog).toContainText(/Connect the OpenAI API or DeepSeek/);
      await expect(
        dialog.getByRole("button", { name: /Use free access/ }),
      ).toHaveCount(0);
      await expect(composer).toHaveValue(campaignPrompt);
      assert.equal(generation.length, 0);
    },
  );

  console.log(JSON.stringify({ modelCalls: 0, cases: report }, null, 2));
} finally {
  await browser.close();
}
