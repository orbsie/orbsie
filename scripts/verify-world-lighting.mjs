#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { pressPlayStartCard } from "./lib/play-start-card.mjs";

const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3147").origin;
const out = process.argv[2];
const baseline = process.env.ORBSIE_LIGHTING_BASELINE === "1";
const native = process.env.ORBSIE_LANDING_GPU === "native";
if (!out)
  throw Error(
    "Usage: node scripts/verify-world-lighting.mjs NEW_EVIDENCE_DIRECTORY",
  );
await mkdir(out);

const bundle = await build({
  stdin: {
    contents: `
      import { blankProject } from "./src/lib/protocol";
      import { fixtureEntities } from "./src/lib/fixtures";
      import { encodeWorld } from "./src/lib/export";
      const box = (id, label, position, scale, color) => ({
        id, label, position, scale: [1, 1, 1], color, stage: "ready",
        geometry: { kind: "custom", detail: "refined", parts: [{ shape: "box", position: [0, 0, 0], scale, color }] },
      });
      const base = blankProject();
      const game = {
        spawn: [0, 0.62, 7], variables: [],
        rules: [{ id: "right-scores", trigger: { type: "input", action: "right" },
          conditions: [], actions: [{ type: "add_score", amount: 7 }] }],
      };
      const islands = { ...base, title: "Island platformer", revision: 1, entities: fixtureEntities(), game };
      const interior = { ...base, title: "Indoor workshop", revision: 1, entities: [
        box("floor", "Limestone floor", [0, 0.05, 0], [9, 0.15, 9], "#eed6af"),
        box("wall", "Blue wall", [0, 1.55, -3.9], [9, 3.1, 0.22], "#79aabb"),
        box("bench", "Warm oak bench", [0, 0.61, -2.25], [3.7, 1.1, 1], "#d39965"),
        box("cabinet", "Sage cabinet", [-3.09, 1.2, -1.4], [1.32, 2.4, 1.25], "#94b390"),
        box("hazard", "Red crate", [2.1, 0.51, -0.7], [1.03, 1.0, 1.03], "#bb5855"),
      ], game, environment: { sky: "#d8e7eb", ground: "#ead6b9", water: "#8bbec1" }};
      const dark = { ...base, title: "Midnight beacon", revision: 1, entities: [
        box("leftwall", "Slate wall", [-2.8, 0.78, -0.6], [0.55, 1.55, 7.2], "#435870"),
        box("rightwall", "Slate wall", [2.8, 0.78, -0.6], [0.55, 1.55, 7.2], "#435870"),
        box("hazard", "Copper barrier", [-1.8, 0.62, 2.2], [0.97, 1.23, 0.73], "#db7338"),
        { id: "star", label: "Cyan beacon", position: [0.2, 0.96, -1.42], scale: [1.4, 1.4, 1.4],
          color: "#63e9de", stage: "ready", geometry: { kind: "crystal", detail: "refined", tint: "#63e9de" } },
      ], game, environment: { sky: "#101b35", ground: "#2c394b", water: "#284561" }};
      const worlds = [["island", islands], ["interior", interior], ["night", dark]];
      export const fixtures = worlds.map(([id, project]) => [id, encodeWorld(project)]);
    `,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  platform: "node",
  format: "esm",
  bundle: true,
  write: false,
});
const { fixtures } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`
);
const browser = await chromium.launch({
  headless: !native,
  args: native
    ? [
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
      ]
    : [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
});
const report = {
  origin,
  baseline,
  checkedAt: new Date().toISOString(),
  games: [],
  inferenceRequests: 0,
};
try {
  for (const software of [false, true]) {
    const context = await browser.newContext({
      viewport: software
        ? { width: 390, height: 844 }
        : { width: 1080, height: 760 },
      reducedMotion: software ? "reduce" : "no-preference",
    });
    if (software)
      await context.addInitScript(() => {
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
          if (
            type === "webgl" ||
            type === "webgl2" ||
            type === "experimental-webgl"
          )
            return null;
          return original.call(this, type, ...args);
        };
      });
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/api/generate")) {
        report.inferenceRequests++;
        return route.abort();
      }
      if (url.pathname === "/api/config")
        return route.fulfill({ json: { accounts: false } });
      if (url.pathname === "/api/trial")
        return route.fulfill({
          json: { enabled: true, remaining: 25, limit: 25 },
        });
      return route.continue();
    });
    for (const [id, share] of fixtures) {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => {
        if (!software || !/Error creating WebGL context/.test(error.message))
          errors.push(error.message);
      });
      await page.goto(`${origin}/#orb=${share}`);
      await expect(
        page.locator("[data-renderer-availability=ready]"),
      ).toBeVisible({ timeout: 20000 });
      // A play link opens on its start card; Play starts the game.
      await pressPlayStartCard(page);
      await expect(
        page.getByRole("button", { name: "Restart game" }),
      ).toBeVisible();
      if (software)
        await expect(page.locator(".software-world canvas")).toBeVisible();
      if (!baseline)
        await expect(page.locator("[data-world-lighting]")).toHaveAttribute(
          "data-world-lighting",
          id === "night" ? "night" : "daylight",
        );
      const intervals = await page.evaluate(async () => {
        const frame = () =>
          new Promise((resolve) => requestAnimationFrame(resolve));
        for (let i = 0; i < 40; i++) await frame();
        const intervals = [];
        let last = await frame();
        for (let i = 0; i < 90; i++) {
          const now = await frame();
          intervals.push(now - last);
          last = now;
        }
        return intervals.toSorted((a, b) => a - b);
      });
      const renderer = software ? "software" : "webgl";
      await page.screenshot({ path: join(out, `${renderer}-${id}.png`) });
      await page.getByRole("region", { name: "Gameplay area" }).focus();
      await page.keyboard.down("ArrowRight");
      await expect(
        page.locator(".game-hud").getByText("7", { exact: true }),
      ).toBeVisible({ timeout: 9000 });
      await page.keyboard.up("ArrowRight");
      assert.deepEqual(errors, []);
      report.games.push({
        id,
        renderer,
        repeats: intervals.length,
        medianMs: intervals[44],
        p95Ms: intervals[85],
        scoreReachedWithKeyboard: 7,
      });
      await page.close();
    }
    await context.close();
  }
  assert.equal(report.inferenceRequests, 0);
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = error.message;
  throw error;
} finally {
  await writeFile(
    join(out, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  await browser.close();
}
