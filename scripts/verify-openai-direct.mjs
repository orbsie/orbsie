#!/usr/bin/env node
// Compile the integrated app with npm run build, then pass a new directory.
// ORBSIE_OPENAI_BUILD_ROOT can point to a separate optimized checkout.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
import {
  desktopModel,
  desktopModels,
  fixtureKeys,
  generationCap,
  origin,
  phoneModel,
  phoneModels,
} from "./fixtures/openai-provider.mjs";
import {
  figureId,
  gameCommands,
  gamePrompt,
  ghostId,
  instructions,
  modelCommands,
  modelPrompt,
  pellets,
  spawn as playerSpawn,
  wallId,
} from "./fixtures/model-to-game.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const buildRoot = resolve(process.env.ORBSIE_OPENAI_BUILD_ROOT ?? root);
const checkoutSource = execFileSync(
  "git",
  ["-C", buildRoot, "rev-parse", "HEAD"],
  { encoding: "utf8" },
).trim();
const source = process.env.ORBSIE_OPENAI_EXPECT_SOURCE ?? checkoutSource;
assert.match(source, /^[a-f0-9]{40}$/);
if (source !== checkoutSource)
  execFileSync("git", [
    "-C",
    buildRoot,
    "diff",
    "--quiet",
    source,
    checkoutSource,
    "--",
    "src",
    "next.config.ts",
    "package.json",
    "package-lock.json",
  ]);
assert(
  process.argv.length === 3,
  "Pass a new directory for the fixture evidence.",
);
const output = resolve(process.argv[2]);
await mkdir(output, { mode: 0o700 });
const providerLog = join(output, "provider.ndjson");
const nextLog = join(output, "next.log");
const timeout = 35_000;
const secrets = Object.values(fixtureKeys);
const report = {
  evidence: "real local OpenAI connector routes with a synthetic provider",
  source,
  checkoutSource,
  origin,
  paidProviderCalls: 0,
  maxCompletionTokens: generationCap,
  openRouterRequests: 0,
  unexpectedBrowserRequests: 0,
  realGenerationRequests: 0,
  fixtureBaselines: 0,
  pageErrors: 0,
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const status = (page) =>
  page.getByRole("status", { name: "Latest creation update" });
const stored = async (page) => (await storageSnapshot(page)).project;
const modelRecords =
  modelCommands.map((record) => JSON.stringify(record)).join("\n") + "\n";
const delay = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));
let server, serverStopped, isolatedRoot, browser;

async function signals() {
  return (await readFile(providerLog, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(JSON.parse);
}

async function startServer() {
  // Keep both the process environment and Next's dotenv/cache lookup away
  // from the user's checkout. Only the built runtime and modules are linked.
  await assert.rejects(
    () =>
      fetch(origin + "/api/config", {
        redirect: "error",
        signal: AbortSignal.timeout(1000),
      }),
    (error) => error.cause?.code === "ECONNREFUSED",
  );
  const sourceBuild = join(buildRoot, ".next");
  report.buildId = (
    await readFile(join(sourceBuild, "BUILD_ID"), "utf8")
  ).trim();
  isolatedRoot = await mkdtemp(join(tmpdir(), "orbsie-openai-next-"));
  for (const file of [
    "node_modules",
    "public",
    "package.json",
    "next.config.ts",
  ])
    await symlink(join(buildRoot, file), join(isolatedRoot, file));
  const isolatedBuild = join(isolatedRoot, ".next");
  await mkdir(isolatedBuild);
  for (const file of await readdir(sourceBuild)) {
    if (!["cache", "dev", "lock"].includes(file))
      await symlink(join(sourceBuild, file), join(isolatedBuild, file));
  }
  const log = createWriteStream(nextLog, { mode: 0o600 });
  server = spawn(
    process.execPath,
    [
      "--import",
      fileURLToPath(new URL("./fixtures/openai-provider.mjs", import.meta.url)),
      join(buildRoot, "node_modules/next/dist/bin/next"),
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      new URL(origin).port,
    ],
    {
      cwd: isolatedRoot,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        BETTER_AUTH_URL: origin,
        DATABASE_URL: "",
        BETTER_AUTH_SECRET: "",
        OPENROUTER_API_KEY_FREE: "",
        FREE_GENERATION_PROVIDER: "disabled",
        ORBSIE_AUTHORING_REVIEW: "0",
        ORBSIE_GENERATION_MAX_TOKENS: "",
        ORBSIE_GENERATION_CONTINUATIONS: "1",
        ORBSIE_AUTHORING_PLAN: "1",
        ORBSIE_AUTHORING_CHECKPOINTS: "1",
        ORBSIE_GROUNDED_AUTHORING_PROGRESS: "1",
        ORBSIE_OPENAI_FIXTURE_LOG: providerLog,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  server.stdout.pipe(log, { end: false });
  server.stderr.pipe(log, { end: false });
  serverStopped = new Promise((resolve) => {
    server.once("close", () => log.end(resolve));
  });
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (server.exitCode !== null)
      throw Error("Isolated Next.js exited before readiness.");
    const response = await fetch(origin + "/api/config", {
      redirect: "error",
      signal: AbortSignal.timeout(1000),
    }).catch(() => undefined);
    if (response?.ok) {
      assert((await signals()).some(({ type }) => type === "preload-ready"));
      const config = await response.json();
      assert.equal(config.accounts, false);
      assert.equal(config.authoringReview, false);
      assert.equal(config.freeGenerationModel, null);
      assert.equal(config.generationMaxTokens, generationCap);
      assert.equal(config.generationContinuations, true);
      assert.equal(config.authoringPlan, true);
      return;
    }
    await delay(100);
  }
  throw Error("The isolated Next.js instance did not become ready.");
}

async function stopServer() {
  if (server?.exitCode === null && server.signalCode === null) {
    server.kill();
    const force = setTimeout(() => server.kill("SIGKILL"), 4000);
    await serverStopped;
    clearTimeout(force);
  }
  await serverStopped;
  if (isolatedRoot) await rm(isolatedRoot, { recursive: true, force: true });
}

async function newContext(phone) {
  const context = await browser.newContext({
    viewport: phone
      ? { width: 390, height: 844 }
      : { width: 1200, height: 820 },
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.addInitScript(() => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    window.orbsieDirectStreams = [];
    const browserFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await browserFetch(input, init);
      if (new URL(response.url, location.href).pathname === "/api/generate") {
        const stream = {
          id: response.headers.get("X-Orbsie-Request-Id"),
          done: false,
        };
        window.orbsieDirectStreams.push(stream);
        void response
          .clone()
          .text()
          .then(
            (value) => {
              stream.text = value;
              stream.done = true;
            },
            () => {
              stream.done = true;
            },
          );
      }
      return response;
    };
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      if (["webgl", "webgl2", "experimental-webgl"].includes(kind)) return null;
      return getContext.call(this, kind, ...args);
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  page.on("pageerror", ({ message }) => {
    if (message !== "THREE.WebGLRenderer: Error creating WebGL context.")
      report.pageErrors++;
  });
  let baseline;
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === "openrouter.ai") report.openRouterRequests++;
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/trial")
      return route.fulfill({
        json: { enabled: false, remaining: 0, limit: 0 },
      });
    if (url.pathname === "/api/auth/get-session")
      return route.fulfill({ json: null });
    if (url.pathname === "/api/models") {
      if (url.searchParams.get("provider") === "openrouter")
        report.openRouterRequests++;
      const input =
        request.method() === "POST" ? request.postDataJSON() : undefined;
      const expectedKeys = phone
        ? [fixtureKeys.phone]
        : [fixtureKeys.desktop, fixtureKeys.rejected];
      if (input?.provider === "openai" && expectedKeys.includes(input.key))
        return route.continue();
      report.unexpectedBrowserRequests++;
      return route.abort();
    }
    if (
      url.pathname === "/api/generate" &&
      request.method() === "POST" &&
      !phone
    ) {
      const input = request.postDataJSON();
      if (
        input.provider === "openai" &&
        input.model === desktopModel &&
        input.key === fixtureKeys.desktop &&
        input.authoringReview === false &&
        input.authoringPlan === true
      ) {
        if (input.prompt === modelPrompt && !report.fixtureBaselines) {
          report.fixtureBaselines++;
          return route.fulfill({
            contentType: "application/x-ndjson",
            body: modelRecords,
          });
        }
        if (
          input.prompt === gamePrompt &&
          !report.realGenerationRequests &&
          baseline &&
          input.project.id === baseline.id &&
          input.project.revision === baseline.revision
        ) {
          report.realGenerationRequests++;
          return route.continue();
        }
      }
      report.unexpectedBrowserRequests++;
      return route.abort();
    }
    if (
      /^\/api\/(?:generate|chatgpt|generation-runs|provider-session)(?:\/|$)/.test(
        url.pathname,
      )
    ) {
      report.unexpectedBrowserRequests++;
      return route.abort();
    }
    return route.continue();
  });
  return {
    context,
    page,
    setBaseline: (project) => {
      baseline = project;
    },
  };
}

async function observeStorage(page) {
  const hasKey = await page.evaluate(async (keys) => {
    const contains = (value) =>
      keys.some((key) => (JSON.stringify(value) ?? "").includes(key));
    const entries = (storage) =>
      Object.keys(storage).map((key) => [key, storage.getItem(key)]);
    if (
      contains(entries(localStorage)) ||
      contains(entries(sessionStorage)) ||
      contains(document.cookie)
    )
      return true;
    const result = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    for (const { name } of await indexedDB.databases()) {
      const db = await result(indexedDB.open(name));
      try {
        for (const storeName of db.objectStoreNames) {
          const store = db
            .transaction(storeName, "readonly")
            .objectStore(storeName);
          const [ids, records] = await Promise.all([
            result(store.getAllKeys()),
            result(store.getAll()),
          ]);
          if (contains(ids) || contains(records)) return true;
        }
      } finally {
        db.close();
      }
    }
    return false;
  }, secrets);
  assert.equal(hasKey, false, "A fixture API key appeared in browser storage.");
}

async function validateKey(page, dialog, key, phone = false) {
  await dialog.getByLabel("OpenAI API key", { exact: true }).fill(key);
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        candidate.url() === origin + "/api/models" &&
        candidate.request().method() === "POST",
      { timeout },
    ),
    phone
      ? button(dialog, "Check API key").tap()
      : button(dialog, "Check API key").click(),
  ]);
  return response;
}

async function connect(page, phone, draft) {
  const activate = (control) => (phone ? control.tap() : control.click());
  await page.goto(origin);
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout,
  });
  await page.locator("#prompt").fill(draft);
  await activate(button(page, "Connections"));
  const dialog = page.getByRole("dialog");
  await expect(button(dialog, "OpenAI API")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const continueButton = button(dialog, "Continue with this connection");
  if (!phone) {
    const rejected = await validateKey(page, dialog, fixtureKeys.rejected);
    assert.equal(rejected.ok(), false);
    assert.match(rejected.headers()["cache-control"], /no-store/i);
    await expect(
      dialog.getByText(
        "Could not verify the OpenAI API key. Check your key and API access, then try again.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(continueButton).toBeDisabled();
    await expect(
      dialog.getByText("OpenAI API connected", { exact: true }),
    ).toHaveCount(0);
    await observeStorage(page);
    report.rejectedKey = { status: rejected.status(), connected: false };
  }

  const verified = await validateKey(
    page,
    dialog,
    phone ? fixtureKeys.phone : fixtureKeys.desktop,
    phone,
  );
  assert.equal(verified.status(), 200);
  assert.match(verified.headers()["cache-control"], /no-store/i);
  const details = dialog.locator("details.advanced-models");
  if ((await details.getAttribute("open")) === null)
    await activate(details.locator("summary"));
  const expected = phone ? phoneModels : desktopModels;
  const rows = details.locator("[data-model-id]");
  await expect
    .poll(async () =>
      (
        await rows.evaluateAll((options) =>
          options.map((row) => row.dataset.modelId),
        )
      ).sort(),
    )
    .toEqual([...expected].sort());
  const model = phone ? phoneModel : desktopModel;
  await activate(details.locator(`[data-model-id="${model}"]`));
  await expect(details.locator(`[data-model-id="${model}"]`)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(continueButton).toBeEnabled();
  if (phone) {
    const bounds = await dialog.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        viewport: innerWidth,
        withinViewport: rect.left >= 0 && rect.right <= innerWidth,
      };
    });
    assert.deepEqual(bounds, { viewport: 390, withinViewport: true });
  }
  await activate(continueButton);
  await expect(dialog).toBeHidden();
  await expect(page.locator("#prompt")).toHaveValue(draft);
  await observeStorage(page);
  return { model, offeredModels: expected, draftRetained: true };
}

function signature({ type, id, entity }) {
  return [type, id ?? entity?.id];
}

async function playAndExport(page, project) {
  await page.reload();
  await expect(button(page, "Play")).toBeVisible({ timeout });
  await expect.poll(() => stored(page)).toEqual(project);
  await observeStorage(page);
  await button(page, "Connections").click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByLabel("OpenAI API key", { exact: true }),
  ).toHaveValue("");
  await expect(button(dialog, "Continue with this connection")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await button(page, "Play").click();
  const objectives = page.getByText("Objectives", { exact: true });
  await objectives.click();
  await expect(page.getByText(instructions, { exact: true })).toBeVisible();
  await objectives.click();
  await page.getByRole("region", { name: "Gameplay area" }).focus();
  const frame = () => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
  await expect.poll(async () => (await frame())?.status).toBe("playing");
  await page.keyboard.press("ArrowRight", { delay: 70 });
  assert.deepEqual((await frame()).player.position, playerSpawn);
  for (const [index, key] of [
    "ArrowUp",
    "ArrowRight",
    "ArrowRight",
  ].entries()) {
    await page.keyboard.press(key, { delay: 70 });
    await expect.poll(async () => (await frame())?.gameScore).toBe(index + 1);
    assert((await frame()).collected.includes(pellets[index].id));
  }
  await expect.poll(async () => (await frame())?.status).toBe("won");
  await button(page, "One more adventure").click();
  await expect
    .poll(async () => {
      const state = await frame();
      return [
        state?.status,
        state?.gameScore,
        state?.collected,
        state?.player.position,
      ];
    })
    .toEqual(["playing", 0, [], playerSpawn]);

  await button(page, "Share Orb").click();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout }),
    page.getByRole("button", { name: /^Download your world/ }).click(),
  ]);
  const bytes = await readFile(await download.path());
  const files = unzipSync(bytes);
  assert(
    Object.values(files).every((file) =>
      secrets.every((key) => !Buffer.from(file).includes(key)),
    ),
  );
  const { surfaceMaterialIndex, ...archived } = JSON.parse(
    strFromU8(files["project.json"]),
  );
  assert.deepEqual(
    archived,
    JSON.parse(JSON.stringify({ ...project, messages: [] })),
  );
  await writeFile(join(output, "world.zip"), bytes, { mode: 0o600 });
  return {
    reloaded: true,
    connectionKeyClearedOnReload: true,
    blockedEast: true,
    winScore: 3,
    restartScore: 0,
    zipSha256: sha(bytes),
  };
}

async function createGame() {
  const { context, page, setBaseline } = await newContext(false);
  try {
    report.desktop = await connect(page, false, modelPrompt);
    await button(page, "Create").click();
    await expect(status(page)).toHaveText(
      // The status adds the run's reply after its outcome.
      /^Generation complete\. Changes are applied\./,
      { timeout },
    );
    const baseline = await stored(page);
    assert.equal(baseline.authoring.plan.intent, "object");
    assert.equal(baseline.game, undefined);
    setBaseline(baseline);
    await page.locator("#prompt").fill(gamePrompt);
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
    const requestId = response.headers()["x-orbsie-request-id"];
    assert(requestId);
    const capture = () =>
      page.evaluate(
        (id) => window.orbsieDirectStreams.find((stream) => stream.id === id),
        requestId,
      );
    await expect
      .poll(async () => (await capture())?.done, { timeout })
      .toBe(true);
    const records = (await capture()).text
      .trim()
      .split("\n")
      .filter((line) => line.trim())
      .map(JSON.parse);
    const notices = records.filter(
      ({ type }) => type === "generation_compaction",
    );
    assert.deepEqual(
      notices.map(({ attempt }) => attempt),
      [1, 2],
    );
    assert(!records.some(({ error }) => error));
    const scene = records.filter(({ type }) =>
      gameCommands.some((command) => command.type === type),
    );
    assert.deepEqual(scene.map(signature), gameCommands.map(signature));
    await expect(status(page)).toContainText("Game saved. Verified", {
      timeout,
    });
    const project = await stored(page);
    assert.equal(project.id, baseline.id);
    assert.equal(project.authoring.plan.intent, "game");
    assert.equal(project.authoring.progress.status, "verified");
    assert(project.revision > baseline.revision);
    assert.deepEqual(
      project.entities.find(({ id }) => id === figureId),
      baseline.entities.find(({ id }) => id === figureId),
    );
    assert.equal(project.entities.filter(({ id }) => id === ghostId).length, 1);
    assert.equal(project.entities.filter(({ id }) => id === wallId).length, 1);
    await observeStorage(page);
    report.generation = {
      requestId,
      projectId: project.id,
      revision: project.revision,
      compactionAttempts: [1, 2],
      verification: await status(page).innerText(),
    };
    report.playback = await playAndExport(page, project);
    await page.screenshot({ path: join(output, "desktop-exported.png") });
  } catch (error) {
    await page
      .screenshot({ path: join(output, "desktop-failure.png"), timeout: 2000 })
      .catch(() => undefined);
    throw error;
  } finally {
    await context.close();
  }
}

async function connectPhone() {
  const { context, page } = await newContext(true);
  try {
    report.phone = {
      width: 390,
      ...(await connect(page, true, "A small lantern garden.")),
    };
    await page.screenshot({ path: join(output, "phone-connected.png") });
  } catch (error) {
    await page
      .screenshot({ path: join(output, "phone-failure.png"), timeout: 2000 })
      .catch(() => undefined);
    throw error;
  } finally {
    await context.close();
  }
}

try {
  await startServer();
  browser = await chromium.launch({ args: ["--disable-gpu"] });
  await createGame();
  await connectPhone();
  assert.equal(report.realGenerationRequests, 1);
  assert.equal(report.fixtureBaselines, 1);
  assert.equal(report.unexpectedBrowserRequests, 0);
  assert.equal(report.openRouterRequests, 0);
  assert.equal(report.pageErrors, 0);
  const events = await signals();
  assert(
    events.every(({ type }) =>
      ["catalog", "completion", "preload-ready"].includes(type),
    ),
  );
  const requests = events.filter(({ type }) => type === "completion");
  assert.deepEqual(
    requests.map(({ round, valid }) => [round, valid]),
    [
      [1, true],
      [2, true],
      [3, true],
    ],
  );
  const catalogs = events.filter(({ type }) => type === "catalog");
  assert.deepEqual(
    new Set(catalogs.map(({ account }) => account)),
    new Set(["desktop", "phone", "rejected"]),
  );
  assert.equal(
    catalogs.filter(({ account }) => account === "rejected").length,
    1,
  );
  report.providerFixtureCalls = requests.length;
  report.catalogRequests = catalogs;
  await stopServer();
  for (const file of [providerLog, nextLog]) {
    const log = await readFile(file, "utf8");
    assert(
      secrets.every((key) => !log.includes(key)),
      "A fixture API key appeared in server logs.",
    );
  }
  report.credentialsAbsentFromStorageExportAndLogs = true;
  report.passed = true;
} catch (error) {
  report.passed = false;
  const redact = (value) =>
    secrets.reduce(
      (message, key) => message.replaceAll(key, "[fixture-key]"),
      value,
    );
  report.error = redact(String(error));
  const failure = Error(report.error);
  if (error instanceof Error && error.stack)
    failure.stack = redact(error.stack);
  throw failure;
} finally {
  if (browser) await browser.close();
  await stopServer();
  const json = JSON.stringify(report, null, 2) + "\n";
  await writeFile(join(output, "report.json"), json, { mode: 0o600 });
  console.log(json);
}
