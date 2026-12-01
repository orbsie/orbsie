#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3151").origin;
const output = process.argv[2];
if (!output)
  throw Error(
    "Usage: node scripts/verify-gameplay-verification.mjs NEW_EVIDENCE_DIRECTORY",
  );
await mkdir(output);

const scenery = [
  {
    type: "reserve_entity",
    entity: {
      id: "launch-pad",
      label: "Jump platform",
      position: [0, 0, 0],
      scale: [1, 1, 1],
      color: "#a2d3b1",
      stage: "seed",
    },
  },
  {
    type: "set_geometry",
    id: "launch-pad",
    geometry: { kind: "platform", detail: "refined" },
  },
];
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
const cases = [
  {
    id: "verified",
    game,
    playtest: { expected: "won", segments: [{ frames: 12, held: ["jump"] }] },
    status: "completed",
    copy: "Game saved. The playtest reached the expected win and verified restart.",
  },
  {
    id: "unreached",
    game,
    playtest: { expected: "won", segments: [{ frames: 12, held: ["left"] }] },
    status: "failed",
    copy: "Game scene saved. The playtest could not verify the objective and restart.",
  },
  {
    id: "static",
    status: "failed",
    copy: "Scene saved. This draft still needs gameplay rules.",
  },
];
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const report = { origin, cases: [], liveInferenceRequests: 0, passed: false };
try {
  for (const fixture of cases) {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    try {
      let requests = 0;
      await context.addInitScript(() => {
        window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
      });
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
          assert.equal(
            url.pathname,
            "/api/generate",
            "Unexpected second-generation route",
          );
          requests++;
          assert.equal(route.request().postDataJSON().provider, "free");
          const commands = [
            ...scenery,
            ...(fixture.game ? [fixture.game] : []),
            {
              type: "commit_revision",
              message: "The platform is built.",
              playtest: fixture.playtest,
            },
          ];
          return route.fulfill({
            contentType: "application/x-ndjson",
            body: commands
              .map((command) => JSON.stringify(command) + "\n")
              .join(""),
          });
        }
        return route.continue();
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(origin);
      await expect(
        page.locator("[data-renderer-availability=ready]"),
      ).toBeVisible();
      const prompt = "Build a game where one jump completes the challenge.";
      await page.getByPlaceholder("What experience to build?").fill(prompt);
      await page.getByRole("button", { name: "Create", exact: true }).click();
      const status = page.locator(".authoring-activity-latest");
      await expect(status).toHaveClass(
        new RegExp(`\\bis-${fixture.status}\\b`),
      );
      await expect(status).toHaveText(
        new RegExp(fixture.copy.replaceAll(".", "\\.")),
      );
      await expect(page.getByText(fixture.copy, { exact: true })).toHaveCount(
        1,
      );
      await page.waitForURL((url) => url.searchParams.has("session"));
      await page.getByText(fixture.copy, { exact: true }).waitFor();
      await page.screenshot({ path: join(output, `${fixture.id}.png`) });
      const session = page.url();
      await page.reload();
      await expect(page.getByText(fixture.copy, { exact: true })).toBeVisible();
      assert.equal(page.url(), session);
      if (fixture.id === "verified") {
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect(
          page.getByRole("region", { name: "Gameplay area" }),
        ).toBeFocused();
        await expect(
          page.getByRole("button", { name: "Restart game" }),
        ).toBeVisible();
        await page.waitForFunction(
          () => window.__ORBSIE_GAMEPLAY_READ__?.()?.status === "playing",
        );
        await page.keyboard.down("Space");
        await expect(
          page.getByRole("heading", { name: "Adventure complete" }),
        ).toBeVisible();
        await page.keyboard.up("Space");
        await expect(
          page.getByText("Final score: 4", { exact: true }),
        ).toBeVisible();
        await page.getByRole("button", { name: "One more adventure" }).click();
        await expect(
          page.getByRole("heading", { name: "Adventure complete" }),
        ).toHaveCount(0);
      }
      assert.equal(requests, 1);
      assert.deepEqual(errors, []);
      report.cases.push({
        id: fixture.id,
        requests,
        persisted: true,
        status: fixture.status,
      });
    } finally {
      await context.close();
    }
  }
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
