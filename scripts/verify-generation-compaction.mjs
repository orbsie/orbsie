#!/usr/bin/env node
// Build the integrated source with npm run build, then pass a new evidence
// directory. ORBSIE_COMPACTION_BUILD_ROOT can point to a separate built checkout.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
import { cases, credential, model } from "./fixtures/compaction-provider.mjs";
import {
  figureId,
  gameCommands,
  ghostId,
  instructions,
  modelCommands,
  modelPrompt,
  pellets,
  spawn as playerSpawn,
  wallId,
} from "./fixtures/model-to-game.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const buildRoot = resolve(process.env.ORBSIE_COMPACTION_BUILD_ROOT ?? root);
const checkoutSource = execFileSync(
  "git",
  ["-C", buildRoot, "rev-parse", "HEAD"],
  {
    encoding: "utf8",
  },
).trim();
const buildSource =
  process.env.ORBSIE_COMPACTION_EXPECT_SOURCE ?? checkoutSource;
assert(
  process.argv.length === 3,
  "Pass a new directory for the fixture evidence.",
);
const output = resolve(process.argv[2]);
await mkdir(output, { mode: 0o700 });
const origin = "http://127.0.0.1:3193";
const timeout = 35_000;
const logPath = join(output, "provider.ndjson");
const report = {
  evidence:
    "browser against the real local generation route with a synthetic OpenRouter SSE provider",
  source: buildSource,
  checkoutSource,
  origin,
  model,
  maxTokens: 32768,
  paidProviderCalls: 0,
  cases: [],
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const credentialDigest = sha(credential);
const ndjson = (records) =>
  records.map((record) => JSON.stringify(record)).join("\n") + "\n";
const status = (page) =>
  page.getByRole("status", { name: "Latest creation update" });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));
const saved = async (page) => {
  const snapshot = await storageSnapshot(page, credentialDigest);
  assert.equal(snapshot.sensitive, false);
  return snapshot.project;
};

async function readProviderLog() {
  return (await readFile(logPath, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(JSON.parse);
}

let server;
let isolatedRoot;
async function startServer() {
  // Refuse to run against an existing service. Request routing becomes safe
  // only after our separate Next process has installed its fixture preload.
  await assert.rejects(
    () =>
      fetch(origin + "/api/config", {
        redirect: "error",
        signal: AbortSignal.timeout(1000),
      }),
    (error) => error.cause?.code === "ECONNREFUSED",
  );
  await access(join(buildRoot, ".next/BUILD_ID"));
  report.buildId = (
    await readFile(join(buildRoot, ".next/BUILD_ID"), "utf8")
  ).trim();
  assert.match(buildSource, /^[a-f0-9]{40}$/);
  if (buildSource !== checkoutSource)
    execFileSync("git", [
      "-C",
      buildRoot,
      "diff",
      "--quiet",
      buildSource,
      checkoutSource,
      "--",
      "src",
      "next.config.ts",
      "package.json",
      "package-lock.json",
    ]);
  isolatedRoot = await mkdtemp(join(tmpdir(), "orbsie-compaction-next-"));
  for (const name of [
    "node_modules",
    "public",
    "package.json",
    "next.config.ts",
  ])
    await symlink(join(buildRoot, name), join(isolatedRoot, name));
  // Keep Next's runtime fetch cache in the isolated directory as well.
  const sourceBuild = join(buildRoot, ".next");
  const isolatedBuild = join(isolatedRoot, ".next");
  await mkdir(isolatedBuild);
  for (const name of await readdir(sourceBuild)) {
    if (["cache", "dev", "lock"].includes(name)) continue;
    await symlink(join(sourceBuild, name), join(isolatedBuild, name));
  }
  const preload = fileURLToPath(
    new URL("./fixtures/compaction-provider.mjs", import.meta.url),
  );
  assert(isAbsolute(preload));
  const log = createWriteStream(join(output, "next.log"), { mode: 0o600 });
  server = spawn(
    process.execPath,
    [
      "--import",
      preload,
      join(buildRoot, "node_modules/next/dist/bin/next"),
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3193",
    ],
    {
      cwd: isolatedRoot,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        DATABASE_URL: "",
        BETTER_AUTH_SECRET: "",
        BETTER_AUTH_URL: origin,
        OPENROUTER_API_KEY_FREE: "",
        FREE_GENERATION_PROVIDER: "disabled",
        ORBSIE_AUTHORING_REVIEW: "0",
        ORBSIE_GENERATION_MAX_TOKENS: "32768",
        ORBSIE_GENERATION_CONTINUATIONS: "1",
        ORBSIE_AUTHORING_PLAN: "1",
        ORBSIE_AUTHORING_CHECKPOINTS: "1",
        ORBSIE_GROUNDED_AUTHORING_PROGRESS: "1",
        ORBSIE_COMPACTION_PROVIDER_LOG: logPath,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  server.stdout.pipe(log, { end: false });
  server.stderr.pipe(log, { end: false });
  server.once("close", () => log.end());
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (server.exitCode !== null)
      throw Error("The isolated Next.js process exited during startup.");
    const response = await fetch(origin + "/api/config", {
      redirect: "error",
      signal: AbortSignal.timeout(1000),
    }).catch(() => undefined);
    if (response?.ok) {
      const events = await readProviderLog();
      assert(events.some(({ type }) => type === "preload-ready"));
      const config = await response.json();
      assert.equal(config.accounts, false);
      assert.equal(config.authoringReview, false);
      assert.equal(config.freeGenerationModel, null);
      assert.equal(config.generationMaxTokens, 32768);
      assert.equal(config.generationContinuations, true);
      assert.equal(config.authoringPlan, true);
      assert.equal(config.authoringCheckpoints, true);
      const catalog = await fetch(origin + "/api/models?provider=openrouter", {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(catalog.status, 200);
      assert.deepEqual(
        (await catalog.json()).models.map(({ id }) => id),
        [model],
        "The isolated server must see only the synthetic provider catalog.",
      );
      return config;
    }
    await sleep(100);
  }
  throw Error("The isolated Next.js server did not become ready.");
}

async function stopServer() {
  if (server?.exitCode === null && server.signalCode === null) {
    const exited = new Promise((resolve) => server.once("exit", resolve));
    server.kill();
    const force = setTimeout(() => server.kill("SIGKILL"), 4000);
    await exited;
    clearTimeout(force);
  }
  if (isolatedRoot) await rm(isolatedRoot, { recursive: true, force: true });
}

async function browserFor(config, test, evidence) {
  const browser = await chromium.launch({ args: ["--disable-gpu"] });
  try {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 820 },
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await context.addInitScript(() => {
      window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
      window.orbsieCompactionStatuses = [];
      window.orbsieCompactionStreams = [];
      const fetchDocument = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await fetchDocument(input, init);
        if (new URL(response.url, location.href).pathname === "/api/generate") {
          const stream = {
            requestId: response.headers.get("X-Orbsie-Request-Id"),
            text: "",
            done: false,
          };
          window.orbsieCompactionStreams.push(stream);
          void response
            .clone()
            .text()
            .then((text) => {
              stream.text = text;
              stream.done = true;
            });
        }
        return response;
      };
      const last = () => window.orbsieCompactionStatuses.at(-1);
      new MutationObserver(() => {
        const node = document.querySelector(
          '[aria-label="Latest creation update"]',
        );
        const text = node?.textContent?.trim();
        if (
          text &&
          text !== last() &&
          window.orbsieCompactionStatuses.length < 100
        )
          window.orbsieCompactionStatuses.push(text);
      }).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        if (["webgl", "webgl2", "experimental-webgl"].includes(kind))
          return null;
        return getContext.call(this, kind, ...args);
      };
    });
    let baseline;
    await context.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/config")
        return route.fulfill({ json: config });
      if (url.pathname === "/api/trial")
        return route.fulfill({
          json: { enabled: false, remaining: 0, limit: 0 },
        });
      if (url.pathname === "/api/auth/get-session")
        return route.fulfill({ json: null });
      if (url.pathname === "/api/generate" && request.method() === "POST") {
        const input = request.postDataJSON();
        if (
          input.provider !== "openrouter" ||
          input.model !== model ||
          input.key !== credential ||
          input.authoringReview !== false ||
          input.authoringPlan !== true
        ) {
          evidence.blocked++;
          return route.abort();
        }
        if (input.prompt === modelPrompt && evidence.baselines === 0) {
          evidence.baselines++;
          return route.fulfill({
            contentType: "application/x-ndjson",
            body: ndjson(modelCommands),
          });
        }
        if (
          input.prompt === test.prompt &&
          baseline &&
          input.project.id === baseline.id &&
          input.project.revision === baseline.revision &&
          evidence.requests === 0
        ) {
          evidence.requests++;
          return route.continue();
        }
        evidence.blocked++;
        return route.abort();
      }
      if (
        /^\/api\/(?:generate|chatgpt|generation-runs|provider-session)(?:\/|$)/.test(
          url.pathname,
        )
      ) {
        evidence.blocked++;
        return route.abort();
      }
      return route.continue();
    });

    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    page.on("pageerror", ({ message }) => {
      if (message !== "THREE.WebGLRenderer: Error creating WebGL context.")
        evidence.pageErrors++;
    });
    return {
      browser,
      page,
      setBaseline: (value) => {
        baseline = value;
      },
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

async function connect(page) {
  await page.goto(origin);
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout,
  });
  await button(page, "Connections").click();
  await page.locator("details.advanced-models summary").click();
  await page.getByPlaceholder("Search models").fill(model);
  await page.locator(`[data-model-id="${model}"]`).click();
  const keyInput = page.getByLabel("API key", { exact: true });
  await keyInput.fill(credential);
  await button(page, "Continue with this connection").click();
  await expect(keyInput).toBeHidden();
}

async function playExport(page, project) {
  await page.reload();
  await expect(button(page, "Play")).toBeVisible({ timeout });
  await expect.poll(() => saved(page)).toEqual(project);
  await button(page, "Play").click();
  const objectives = page.getByText("Objectives", { exact: true });
  await objectives.click();
  await expect(page.getByText(instructions, { exact: true })).toBeVisible();
  await objectives.click();
  await page.getByRole("region", { name: "Gameplay area" }).focus();
  const frame = () => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
  await expect.poll(async () => (await frame())?.status).toBe("playing");
  for (const [index, key] of [
    "ArrowUp",
    "ArrowRight",
    "ArrowRight",
  ].entries()) {
    await page.keyboard.press(key, { delay: 70 });
    await expect.poll(async () => (await frame())?.gameScore).toBe(index + 1);
    assert((await frame()).collected.includes(pellets[index].id));
  }
  const won = await frame();
  assert.equal(won.status, "won");
  await button(page, "One more adventure").click();
  await expect
    .poll(async () => {
      const frameNow = await frame();
      return [
        frameNow?.status,
        frameNow?.gameScore,
        frameNow?.collected,
        frameNow?.player.position,
      ];
    })
    .toEqual(["playing", 0, [], playerSpawn]);
  await button(page, "Share Orb").click();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout }),
    page.getByRole("button", { name: /^Download your world/ }).click(),
  ]);
  const bytes = await readFile(await download.path());
  const archive = JSON.parse(strFromU8(unzipSync(bytes)["project.json"]));
  const { surfaceMaterialIndex, ...exported } = archive;
  assert.deepEqual(
    exported,
    JSON.parse(JSON.stringify({ ...project, messages: [] })),
  );
  await writeFile(join(output, "world.zip"), bytes, { mode: 0o600 });
  return {
    reloaded: true,
    winScore: won.gameScore,
    restartScore: 0,
    exportedSha256: sha(bytes),
  };
}

function commandSignature(record) {
  return [record.type, record.entity?.id ?? record.id];
}

async function exercise(config, test) {
  const evidence = {
    id: test.id,
    baselines: 0,
    requests: 0,
    blocked: 0,
    pageErrors: 0,
  };
  report.cases.push(evidence);
  const { browser, page, setBaseline } = await browserFor(
    config,
    test,
    evidence,
  );
  try {
    await connect(page);
    await page.locator("#prompt").fill(modelPrompt);
    await button(page, "Create").click();
    await expect(status(page)).toHaveText(
      // The status adds the run's reply after its outcome.
      /^Generation complete\. Changes are applied\./,
      { timeout },
    );
    const initial = await saved(page);
    assert.equal(initial.game, undefined);
    assert.equal(initial.authoring.plan.intent, "object");
    setBaseline(initial);
    evidence.projectId = initial.id;
    evidence.initialRevision = initial.revision;
    await page.evaluate(() => {
      window.orbsieCompactionStatuses.length = 0;
    });
    await page.locator("#prompt").fill(test.prompt);
    const started = performance.now();
    const [response] = await Promise.all([
      page.waitForResponse(
        (candidate) =>
          candidate.url() === origin + "/api/generate" &&
          candidate.request().method() === "POST",
        { timeout },
      ),
      button(page, /^(?:Change this|Send)$/).click(),
    ]);
    assert.equal(response.status(), 200);
    evidence.requestId = response.headers()["x-orbsie-request-id"];
    assert(evidence.requestId);
    const captured = () =>
      page.evaluate(
        (requestId) =>
          window.orbsieCompactionStreams.find(
            (stream) => stream.requestId === requestId,
          ),
        evidence.requestId,
      );
    await expect
      .poll(async () => (await captured())?.done, { timeout })
      .toBe(true);
    const records = (await captured()).text
      .split("\n")
      .filter((line) => line.trim())
      .map(JSON.parse);
    const notices = records.filter(
      ({ type }) => type === "generation_compaction",
    );
    evidence.compactionAttempts = notices.map(({ attempt }) => attempt);
    assert.deepEqual(evidence.compactionAttempts, [1, 2]);
    const scene = records.filter(({ type }) =>
      gameCommands.some((command) => command.type === type),
    );
    const expected =
      test.id === "complete" ? gameCommands : gameCommands.slice(0, -1);
    assert.deepEqual(
      scene.map(commandSignature),
      expected.map(commandSignature),
    );
    assert.equal(
      records.some(({ entity }) => entity?.id.startsWith("fixture-truncated-")),
      false,
    );
    if (test.id === "complete") {
      assert(!records.some(({ error }) => error));
      await expect(status(page)).toContainText("Game saved. Verified", {
        timeout,
      });
      evidence.visibleUpdates = await page.evaluate(
        () => window.orbsieCompactionStatuses,
      );
      const complete = await saved(page);
      assert.equal(complete.id, initial.id);
      assert.equal(complete.seed, initial.seed);
      assert.equal(complete.authoring.plan.intent, "game");
      assert.equal(complete.authoring.progress.status, "verified");
      const byId = new Map(
        complete.entities.map((entity) => [entity.id, entity]),
      );
      assert.equal(byId.size, complete.entities.length);
      assert.deepEqual(
        byId.get(figureId),
        initial.entities.find(({ id }) => id === figureId),
      );
      assert(byId.has(wallId));
      assert(byId.has(ghostId));
      assert.deepEqual(byId.get(pellets[0].id).position, pellets[0].position);
      assert.equal(byId.get(pellets[0].id).behavior.type, "collect");
      evidence.savedRevision = complete.revision;
      evidence.playback = await playExport(page, complete);
    } else {
      const pauses = records.filter(
        ({ type }) => type === "generation_continuation_paused",
      );
      assert.deepEqual(
        pauses.map(({ attempts }) => attempts),
        [2],
      );
      assert.equal(records.at(-1)?.failure, "output-limit");
      await expect(status(page)).toHaveText(
        // The status adds any reply of the run after its outcome.
        /^Build paused at the output limit\. Continue building when you’re ready\./,
        { timeout },
      );
      await expect(button(page, "Stop")).toBeHidden();
      await expect(button(page, "Continue building")).toBeVisible();
      await expect.poll(() => saved(page)).toEqual(initial);
      evidence.savedRevision = initial.revision;
      evidence.pause = await status(page).innerText();
      evidence.previousScenePreserved = true;
      evidence.visibleUpdates = await page.evaluate(
        () => window.orbsieCompactionStatuses,
      );
      await page.reload();
      await expect(button(page, "Show objects")).toBeVisible({ timeout });
      await expect.poll(() => saved(page)).toEqual(initial);
    }
    evidence.elapsedMs = Math.round(performance.now() - started);
    assert(
      evidence.visibleUpdates.some(
        (line) => line === "Continuing the build from its current state…",
      ),
    );
    if (test.id === "complete") {
      assert(
        evidence.visibleUpdates.every(
          (line) => !/could not|output limit before finishing/i.test(line),
        ),
      );
    }
    assert.equal(evidence.requests, 1);
    assert.equal(evidence.baselines, 1);
    assert.equal(evidence.blocked, 0);
    assert.equal(evidence.pageErrors, 0);
    await page.screenshot({ path: join(output, `${test.id}.png`) });
  } catch (error) {
    evidence.visibleUpdates ??= await page
      .evaluate(() => window.orbsieCompactionStatuses)
      .catch(() => []);
    await page
      .screenshot({
        path: join(output, `${test.id}-failure.png`),
        timeout: 2000,
      })
      .catch(() => undefined);
    throw error;
  } finally {
    await browser.close();
  }
}

try {
  const config = await startServer();
  for (const scenario of cases) await exercise(config, scenario);
  const events = await readProviderLog();
  assert(events.some(({ type }) => type === "catalog"));
  assert(
    events.every(({ type }) =>
      ["catalog", "completion", "preload-ready"].includes(type),
    ),
  );
  const calls = events.filter(({ type }) => type === "completion");
  assert.deepEqual(
    calls.map(({ scenario, round, maxTokens }) => [scenario, round, maxTokens]),
    cases.flatMap(({ id }) => [1, 2, 3].map((round) => [id, round, 32768])),
  );
  report.providerCalls = calls.length;
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = String(error);
  throw error;
} finally {
  await stopServer();
  const json = JSON.stringify(report, null, 2) + "\n";
  await writeFile(join(output, "report.json"), json, { mode: 0o600 });
  console.log(json);
}
