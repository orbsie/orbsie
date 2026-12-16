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
const anchor = (id, label, position, geometry, behavior, scale = [1, 1, 1]) => [
  {
    type: "reserve_entity",
    entity: { id, label, position, scale, color: "#5cbdb3", stage: "seed" },
  },
  {
    type: "set_geometry",
    id,
    geometry: { kind: geometry, detail: "refined" },
  },
  { type: "set_behavior", id, behavior: { type: behavior } },
];
const mazeScenery = [
  ...anchor(
    "first",
    "Mint shard",
    [1.55, 0.42, -0.85],
    "crystal",
    "collect",
    [0.45, 0.45, 0.45],
  ),
  ...anchor(
    "second",
    "Ice shard",
    [0.99, 0.42, -3.22],
    "crystal",
    "collect",
    [0.45, 0.45, 0.45],
  ),
  ...anchor(
    "exit",
    "Maze arch",
    [0.34, 0.42, -4.42],
    "arch",
    "portal",
    [0.8, 0.8, 0.8],
  ),
  ...anchor(
    "hazard",
    "Frost ward",
    [-1.55, 0.42, 0.85],
    "crystal",
    "static",
    [0.45, 0.45, 0.45],
  ),
  ...anchor(
    "divider",
    "Maze divider",
    [0.35, 0.5, -2.17],
    "platform",
    "solid",
    [1.2, 1, 0.15],
  ),
];
const rule = (id, trigger, actions, conditions = []) => ({
  id,
  trigger,
  actions,
  conditions,
});
const mazeGame = {
  type: "set_game",
  game: {
    spawn: [0, 0.42, 0],
    variables: [{ name: "shards", initial: 0 }],
    rules: [
      ...["first", "second"].map((entityId) =>
        rule(`pickup-${entityId}`, { type: "collect", entityId }, [
          { type: "add_variable", name: "shards", amount: 1 },
          { type: "add_score", amount: 5 },
        ]),
      ),
      rule(
        "open-exit",
        { type: "collision", entityId: "exit" },
        [{ type: "win" }],
        [
          {
            operand: { type: "variable", name: "shards" },
            comparison: "gte",
            value: 2,
          },
        ],
      ),
      rule("wrong-turn", { type: "collision", entityId: "hazard" }, [
        { type: "lose" },
      ]),
    ],
  },
};
const outcome = (result) => ({ type: "outcome", outcome: result });
const controls = { type: "input-response" };
const restart = { type: "restart" };
const score = (value) => ({ type: "score", comparison: "eq", value });
const trace = (id, segments, checks) => ({ id, segments, checks });
const move = (frames, ...held) => ({ frames, held });
const suite = (...cases) => ({ version: 1, cases });
const cases = [
  {
    id: "maze",
    prompt:
      "Build a maze game where I turn a corner to collect two shards, get ten points, and reach an arch to win. A wrong turn into the frost ward loses.",
    scenery: mazeScenery,
    game: mazeGame,
    verification: suite(
      trace(
        "maze-win",
        [move(36, "right"), move(66, "up")],
        [
          controls,
          { type: "collect", entityId: "first" },
          { type: "collect", entityId: "second" },
          { type: "variable", name: "shards", comparison: "eq", value: 2 },
          score(10),
          outcome("won"),
          restart,
        ],
      ),
      trace(
        "maze-loss",
        [move(45, "left")],
        [outcome("lost"), score(0), restart],
      ),
    ),
    status: "completed",
    copy: "Game saved. Verified controls, collection, game progress, score, win, restart, and loss.",
  },
  {
    id: "timed-click",
    prompt:
      "Build a timed game where tapping the signal extinguishes it and arms a short timer. Completing the timer awards four points and wins.",
    scenery: anchor(
      "signal",
      "Signal lantern",
      [0, 0.8, 0],
      "crystal",
      "static",
    ),
    game: {
      type: "set_game",
      game: {
        variables: [{ name: "armed", initial: 0 }],
        rules: [
          rule("arm", { type: "click", entityId: "signal" }, [
            { type: "set_variable", name: "armed", value: 1 },
            { type: "set_visibility", entityId: "signal", visible: false },
          ]),
          rule(
            "finish",
            { type: "timer", seconds: 0.15 },
            [{ type: "add_score", amount: 4 }, { type: "win" }],
            [
              {
                operand: { type: "variable", name: "armed" },
                comparison: "eq",
                value: 1,
              },
            ],
          ),
        ],
      },
    },
    verification: suite(
      trace(
        "signal",
        [{ ...move(20), click: "signal" }],
        [
          controls,
          { type: "variable", name: "armed", comparison: "eq", value: 1 },
          score(4),
          outcome("won"),
          restart,
        ],
      ),
    ),
    status: "completed",
    copy: "Game saved. Verified controls, game progress, score, win, and restart.",
  },
  {
    id: "missing-score-coverage",
    game,
    verification: suite(
      trace("win", [move(12, "jump")], [controls, outcome("won"), restart]),
    ),
    status: "failed",
    copy: "Game scene saved. Still to verify score.",
  },
  {
    id: "automatic-win",
    game: {
      type: "set_game",
      game: {
        rules: [
          rule("automatic", { type: "start" }, [
            { type: "add_score", amount: 4 },
            { type: "win" },
          ]),
        ],
      },
    },
    verification: suite(
      trace(
        "win",
        [move(12, "jump")],
        [controls, outcome("won"), score(4), restart],
      ),
    ),
    status: "failed",
    copy: "Game scene saved. Still to verify controls.",
  },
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
            ...(fixture.scenery ?? scenery),
            ...(fixture.game ? [fixture.game] : []),
            {
              type: "commit_revision",
              message: "The platform is built.",
              playtest: fixture.playtest,
              verification: fixture.verification,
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
      const prompt =
        fixture.prompt ??
        "Build a game where one jump completes the challenge.";
      await page.getByPlaceholder("What experience to build?").fill(prompt);
      await page.getByRole("button", { name: "Create", exact: true }).click();
      const status = page.locator(".authoring-activity-latest");
      await expect(status).toHaveClass(
        new RegExp(`\\bis-${fixture.status}\\b`),
      );
      await expect(status).toContainText(fixture.copy);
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
      if (fixture.id === "maze") {
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect(
          page.getByRole("region", { name: "Gameplay area" }),
        ).toBeFocused();
        const read = () =>
          page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
        await expect.poll(async () => (await read())?.status).toBe("playing");
        await page.keyboard.down("d");
        await page.waitForFunction(
          () => window.__ORBSIE_GAMEPLAY_READ__?.()?.player.position[0] >= 2.1,
        );
        await page.keyboard.up("d");
        await expect
          .poll(async () => (await read())?.collected)
          .toEqual(["first"]);
        // The HUD counts toward the collect goal (two shards).
        await expect(page.locator(".game-hud strong")).toHaveText("1 / 2");
        await page.keyboard.down("w");
        await expect
          .poll(async () => (await read())?.status, { timeout: 15_000 })
          .toBe("won");
        await page.keyboard.up("w");
        // The win's card waits for its burst to play around the avatar.
        await expect(
          page.getByRole("heading", { name: "Adventure complete" }),
        ).toBeVisible({ timeout: 10_000 });
        await expect(page.locator("#play-result-detail")).toHaveText(
          "You collected all 2 shards.",
        );
        await page.getByRole("button", { name: "Play again" }).click();
        await expect.poll(async () => (await read())?.status).toBe("playing");
        await expect(page.locator(".game-hud strong")).toHaveText("0 / 2");
        await page.keyboard.down("a");
        await expect(
          page.getByRole("heading", { name: "So close! Try again?" }),
        ).toBeVisible();
        await page.keyboard.up("a");
        await page.getByRole("button", { name: "Play again" }).click();
        await expect.poll(async () => (await read())?.status).toBe("playing");
      }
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
        await expect(page.locator("#play-result-detail")).toHaveText(
          "Final score: 4",
        );
        await page.getByRole("button", { name: "Play again" }).click();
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
