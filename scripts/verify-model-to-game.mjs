#!/usr/bin/env node
// Run against a local build: TEST_URL=http://127.0.0.1:3179 node scripts/verify-model-to-game.mjs OUTPUT_DIR
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
import {
  figureId,
  gameCommands,
  gamePrompt,
  ghostId,
  instructions,
  modelCommands,
  modelPrompt,
  outputLimitCopy,
  outputLimitRecord,
  partialConversion,
  pellets,
  spawn,
  wallId,
} from "./fixtures/model-to-game.mjs";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const editor = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3179");
assert(
  editor.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(editor.hostname),
  "TEST_URL must be a local HTTP build.",
);
const output = process.argv[2];
assert(output, "Pass an evidence directory.");
await mkdir(output, { recursive: true });
const report = {
  evidence: "deterministic provider fixture",
  harnessSource: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  renderer: "Canvas2D",
  modelCalls: 0,
  prompts: [modelPrompt, gamePrompt],
  requests: [],
  unexpectedRequests: [],
};
const timeout = 20_000;
const button = (page, name) => page.getByRole("button", { name, exact: true });
const status = (page) =>
  page.getByRole("status", { name: "Latest creation update" });
const saved = async (page) => (await storageSnapshot(page)).project;
const read = (page) => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
const clock = () => Math.round(performance.now());

async function browserTab() {
  const browser = await chromium.launch({ args: ["--disable-gpu"] });
  try {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 820 },
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await context.addInitScript(() => {
      window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        if (["webgl", "webgl2", "experimental-webgl"].includes(kind))
          return null;
        return getContext.call(this, kind, ...args);
      };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    const errors = [];
    page.on("pageerror", ({ message }) => {
      if (message !== "THREE.WebGLRenderer: Error creating WebGL context.")
        errors.push(message);
    });
    return { browser, context, page, errors };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

async function playRounds(page, restart) {
  const positionAndScore = async () => {
    const state = await read(page);
    return (
      state && {
        renderer: state.renderer,
        position: state.player.position.map(
          (coordinate) => Math.round(100 * coordinate) / 100,
        ),
        score: state.gameScore,
        status: state.status,
        collected: state.collected,
      }
    );
  };
  const playing = {
    renderer: "software",
    position: spawn,
    score: 0,
    status: "playing",
    collected: [],
  };
  await expect.poll(positionAndScore, { timeout }).toEqual(playing);
  const ghostZ = async () =>
    (await read(page))?.entities.find(({ id }) => id === ghostId)?.position[2];
  const initialGhostZ = await ghostZ();
  assert.equal(typeof initialGhostZ, "number");
  await expect
    .poll(async () => Math.abs((await ghostZ()) - initialGhostZ))
    .toBeGreaterThan(0.05);
  await page.keyboard.press("ArrowRight", { delay: 70 });
  assert.deepEqual(await positionAndScore(), playing);

  async function win() {
    const collected = [];
    for (const [index, key] of [
      "ArrowUp",
      "ArrowRight",
      "ArrowRight",
    ].entries()) {
      const pellet = pellets[index];
      collected.push(pellet.id);
      await page.keyboard.press(key, { delay: 70 });
      await expect.poll(positionAndScore, { timeout }).toEqual({
        ...playing,
        position: pellet.position,
        score: index + 1,
        status: index === 2 ? "won" : "playing",
        collected: [...collected],
      });
    }
    await expect(
      page.getByText("Final score: 3", { exact: true }),
    ).toBeVisible();
    await button(page, restart).click();
    await expect.poll(positionAndScore, { timeout }).toEqual(playing);
  }

  await win();
  await win();
  await page.keyboard.press("ArrowLeft", { delay: 70 });
  await expect
    .poll(async () => (await read(page))?.status, { timeout })
    .toBe("lost");
  assert.equal((await read(page)).gameScore, 0);
  await button(page, restart).click();
  await expect.poll(positionAndScore, { timeout }).toEqual(playing);
  return {
    keyboardRoute: ["ArrowUp", "ArrowRight", "ArrowRight"],
    blockedDirectEast: true,
    wins: 2,
    replayedAfterRestart: true,
    winScore: 3,
    loss: "west passage watcher collision",
    restartScore: 0,
  };
}

function verifyConverted(before, after) {
  assert.equal(after.id, before.id);
  assert.equal(after.seed, before.seed);
  assert(after.revision > before.revision);
  assert.equal(after.authoring.plan.intent, "game");
  assert.equal(after.authoring.progress.status, "verified");
  assert.equal(after.authoring.progress.revision, after.revision);
  assert(
    after.authoring.progress.results.some(
      ({ requirementId, status }) =>
        requirementId === "maze-chase" && status === "verified",
    ),
  );
  assert.equal(after.game.instructions, instructions);
  assert.equal(after.game.controller.repeat, "press");
  assert(after.entities.every(({ stage }) => stage === "ready"));
  const association = (project) =>
    new Map(project.entities.map((entity) => [entity.id, entity]));
  const initial = association(before);
  const converted = association(after);
  assert.deepEqual(converted.get(figureId), initial.get(figureId));
  for (const { id, position } of pellets) {
    const light = converted.get(id);
    assert.equal(light.behavior.type, "collect");
    assert.deepEqual(light.position, position);
    assert.deepEqual(light.geometry, initial.get(id).geometry);
  }
  assert.equal(converted.get(wallId).behavior.type, "solid");
  assert(converted.get(ghostId).geometry);
}

async function runEditor(failedConversion) {
  const { browser, context, page, errors } = await browserTab();
  const journey = failedConversion
    ? "output-limit-recovery"
    : "successful-conversion";
  let modelSnapshot;
  let requests = 0;
  try {
    await context.route("**/*", (route) => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin !== editor.origin) return route.abort();
      if (pathname === "/api/config")
        return route.fulfill({
          json: {
            accounts: false,
            authoringReview: false,
            authoringPlan: true,
            authoringCheckpoints: true,
            groundedAuthoringProgress: true,
          },
        });
      if (pathname === "/api/trial")
        return route.fulfill({
          json: { enabled: true, limit: 3, remaining: 3 },
        });
      if (pathname === "/api/generate") {
        const request = route.request().postDataJSON();
        const stage = requests++;
        const expected = stage === 0 ? modelPrompt : gamePrompt;
        if (stage > 1 || request.prompt !== expected) {
          report.unexpectedRequests.push({ journey, pathname, stage });
          return route.abort();
        }
        assert.equal(request.provider, "free");
        assert.equal(request.authoringPlan, true);
        assert.equal(request.selected, undefined);
        if (stage === 1) {
          assert.equal(request.project.id, modelSnapshot.id);
          assert.equal(request.project.revision, modelSnapshot.revision);
          assert.equal(request.project.game, undefined);
          assert.deepEqual(
            request.project.entities.map(({ id }) => id),
            modelSnapshot.entities.map(({ id }) => id),
          );
        }
        const commands =
          stage === 0
            ? modelCommands
            : failedConversion
              ? [...partialConversion, outputLimitRecord]
              : gameCommands;
        report.requests.push({
          journey,
          stage,
          prompt: expected,
          projectId: request.project.id,
          inputRevision: request.project.revision,
          commands: commands.map(({ type, failure }) => type ?? failure),
        });
        return route.fulfill({
          contentType: "application/x-ndjson",
          body:
            commands.map((command) => JSON.stringify(command)).join("\n") +
            "\n",
        });
      }
      if (
        /^\/api\/(?:generate|chatgpt|campaign|review)(?:\/|$)/.test(pathname)
      ) {
        report.unexpectedRequests.push({ journey, pathname });
        return route.abort();
      }
      return route.continue();
    });

    await page.goto(editor.origin);
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible({ timeout });
    const start = clock();
    await page.locator("#prompt").fill(modelPrompt);
    await button(page, "Create").click();
    await expect(status(page)).toHaveText(
      // The status adds the run's reply after its outcome.
      /^Generation complete\. Changes are applied\./,
      { timeout },
    );
    await expect(button(page, "Stop")).toBeHidden();
    modelSnapshot = await saved(page);
    assert.equal(modelSnapshot.entities.length, 4);
    assert.equal(modelSnapshot.game, undefined);
    assert.equal(modelSnapshot.authoring.plan.intent, "object");
    assert.equal(modelSnapshot.authoring.progress.status, "verified");
    report.requests.at(-1).elapsedMs = clock() - start;
    report.requests.at(-1).savedRevision = modelSnapshot.revision;
    await page.screenshot({
      path: join(output, `${journey}-initial-model.png`),
    });

    const followUpStarted = clock();
    await page.locator("#prompt").fill(gamePrompt);
    await button(page, /^(?:Change this|Send)$/).click();
    if (failedConversion) {
      // The status adds any reply of the run after its outcome.
      await expect(status(page)).toContainText(outputLimitCopy, { timeout });
      await expect(button(page, "Stop")).toBeHidden();
      await expect.poll(() => saved(page), { timeout }).toEqual(modelSnapshot);
      await page.screenshot({
        path: join(output, "output-limit-recovery.png"),
      });
      await page.reload();
      await expect(button(page, "Show objects")).toBeVisible({ timeout });
      await expect.poll(() => saved(page), { timeout }).toEqual(modelSnapshot);
      assert.equal(requests, 2);
      assert.deepEqual(errors, []);
      report.failureRecovery = {
        visibleStatus: outputLimitCopy,
        preservedRevision: modelSnapshot.revision,
        retainedEntityIds: modelSnapshot.entities.map(({ id }) => id),
        elapsedMs: clock() - followUpStarted,
      };
      return;
    }

    await expect(status(page)).toContainText("Game saved. Verified", {
      timeout,
    });
    await expect(button(page, "Stop")).toBeHidden();
    let conversion;
    await expect
      .poll(
        async () => {
          conversion = await saved(page);
          return (
            conversion?.authoring?.progress?.status === "verified" &&
            conversion?.authoring?.plan?.intent === "game"
          );
        },
        { timeout },
      )
      .toBe(true);
    verifyConverted(modelSnapshot, conversion);
    assert.equal(
      conversion.authoring.plan.design.purpose,
      "Convert the display into a short original maze chase.",
    );
    assert.deepEqual(conversion.authoring.plan.design.controls, [
      "Arrow keys or WASD move one tile",
    ]);
    assert.equal(
      conversion.authoring.plan.design.objective,
      "Collect all three ceramic lights and avoid the watcher.",
    );
    report.requests.at(-1).elapsedMs = clock() - followUpStarted;
    report.requests.at(-1).savedRevision = conversion.revision;
    report.success = {
      projectId: conversion.id,
      seed: conversion.seed,
      revision: conversion.revision,
      intent: conversion.authoring.plan.intent,
      savedDesign: conversion.authoring.plan.design,
      retainedEntityIds: modelSnapshot.entities.map(({ id }) => id),
      completion: await status(page).innerText(),
    };

    await page.reload();
    await expect(button(page, "Play")).toBeVisible({ timeout });
    await expect.poll(() => saved(page), { timeout }).toEqual(conversion);
    await button(page, "Play").click();
    const objectives = page.getByText("Objectives", { exact: true });
    await objectives.click();
    await expect(page.getByText(instructions, { exact: true })).toBeVisible();
    await objectives.click();
    await page.getByRole("region", { name: "Gameplay area" }).focus();
    report.success.editor = await playRounds(page, "One more adventure");
    await page.screenshot({
      path: join(output, "converted-editor-restarted.png"),
    });

    await button(page, "Share Orb").click();
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout }),
      page.getByRole("button", { name: /^Download your world/ }).click(),
    ]);
    const bytes = await readFile(await download.path());
    const files = unzipSync(bytes);
    const { surfaceMaterialIndex, ...zipProject } = JSON.parse(
      strFromU8(files["project.json"]),
    );
    assert.deepEqual(
      zipProject,
      JSON.parse(JSON.stringify({ ...conversion, messages: [] })),
    );
    await writeFile(join(output, "world.zip"), bytes);
    report.success.zipSha256 = createHash("sha256").update(bytes).digest("hex");
    assert.equal(requests, 2);
    assert.deepEqual(errors, []);
    return files;
  } catch (error) {
    report.failedEditorStatus = await status(page)
      .textContent({ timeout: 1000 })
      .catch(() => undefined);
    await page
      .screenshot({
        path: join(output, `${journey}-failure.png`),
        timeout: 2000,
      })
      .catch(() => undefined);
    throw error;
  } finally {
    await browser.close();
  }
}

async function runOffline(files) {
  const { browser, context, page, errors } = await browserTab();
  const server = createServer((request, response) => {
    const path =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    if (!Object.hasOwn(files, path)) return response.writeHead(404).end();
    const mime = {
      html: "text/html",
      js: "text/javascript",
      css: "text/css",
      json: "application/json",
    };
    response.setHeader(
      "Content-Type",
      mime[path.split(".").at(-1)] ?? "application/octet-stream",
    );
    response.end(files[path]);
  });
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const external = [];
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin || url.protocol === "data:")
        return route.continue();
      external.push(url.origin);
      return route.abort();
    });
    await page.goto(origin);
    await expect(page.locator("main[data-ready=true]")).toBeVisible({
      timeout,
    });
    // The export opens on its start card; Play starts the game.
    await startStandalonePlay(page);
    await expect(page.getByText(instructions, { exact: true })).toBeVisible();
    const standalone = await playRounds(page, "Play again");
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    return standalone;
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

try {
  report.stage = "conversion";
  const files = await runEditor(false);
  report.stage = "exported-player";
  report.success.offline = await runOffline(files);
  assert.deepEqual(report.success.offline, report.success.editor);
  report.stage = "output-limit-recovery";
  await runEditor(true);
  assert.deepEqual(report.unexpectedRequests, []);
  assert.equal(report.requests.length, 4);
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = String(error);
  throw error;
} finally {
  const result = JSON.stringify(report, null, 2) + "\n";
  await writeFile(join(output, "report.json"), result);
  console.log(result);
}
