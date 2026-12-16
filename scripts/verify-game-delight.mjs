#!/usr/bin/env node
// Build the exact checkout with npm run build, then run:
// node scripts/verify-game-delight.mjs baseline|candidate NEW_EVIDENCE_DIR
// ORBSIE_DELIGHT_BUILD_ROOT can point to a separate optimized checkout.
// ORBSIE_DELIGHT_RECOVERY_ONLY=1 runs just the candidate recovery scenarios.
import assert from "node:assert/strict";
import { execFileSync, spawn as spawnProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { cpus, platform, release, tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, expect as playwrightExpect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { build as bundle } from "esbuild";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
import {
  barePrompt,
  baselineDetailRecords,
  beforeCore,
  closure,
  compactIds,
  compactPrompt,
  compactRecords,
  compactSpawn,
  detailIds,
  figureId,
  figurineEdit,
  figurineRecords,
  finishCore,
  ghostId,
  instructions,
  lossKey,
  modelPrompt,
  pellets,
  renamedFigure,
  selectionPrompt,
  spawn,
  detailRecords,
  truncatedDetail,
  winKeys,
} from "./fixtures/game-delight.mjs";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const build = resolve(process.env.ORBSIE_DELIGHT_BUILD_ROOT ?? root);
const [run, directory] = process.argv.slice(2);
assert(
  ["baseline", "candidate"].includes(run) &&
    directory &&
    process.argv.length === 4,
  "Pass baseline or candidate and a new evidence directory.",
);
const baseline = run === "baseline";
const recoveryOnly = process.env.ORBSIE_DELIGHT_RECOVERY_ONLY === "1";
assert(
  !baseline || !recoveryOnly,
  "The recovery subset requires a candidate build.",
);
const output = resolve(directory);
const origin = "http://127.0.0.1:3196";
const timeout = 25_000;
const hasDiagnosticTransport =
  !baseline &&
  existsSync(join(build, "src/app/api/generation-diagnostics/route.ts"));
const expect = playwrightExpect.configure({ timeout });
const git = (...args) =>
  execFileSync("git", ["-C", build, ...args], { encoding: "utf8" }).trim();
const source = git("rev-parse", "HEAD");
if (baseline) assert.equal(source, "6e5fdfb05f13d86a5bf8950051fbf361c9d92579");
git(
  "diff",
  "--quiet",
  "HEAD",
  "--",
  "src",
  "package.json",
  "package-lock.json",
  "next.config.ts",
);
const generated = [
  "public/modeling/game-verification-worker.js",
  "public/player/runtime.js",
  "public/player/source.json",
];
const rebuilt = git("diff", "--name-only", "HEAD", "--", "public")
  .split("\n")
  .filter(Boolean);
assert(
  rebuilt.every((name) => generated.includes(name)),
  `Untracked build provenance: ${rebuilt.join(", ")}`,
);
await mkdir(output);
const report = {
  evidence:
    "Optimized local Next app, synthetic NDJSON and Chromium browser input",
  run,
  recoveryOnly,
  capturedAt: new Date().toISOString(),
  source,
  buildId: (await readFile(join(build, ".next/BUILD_ID"), "utf8")).trim(),
  origin,
  host: { platform: platform(), release: release(), cpu: cpus()[0]?.model },
  prompts: { playable: barePrompt, model: modelPrompt },
  paidModelCalls: 0,
  modelCostUsd: 0,
  providerTokens: null,
  browserRequests: [],
  unexpectedLocalApiRequests: [],
  blockedExternalRequests: [],
  diagnosticReports: [],
  captureFailures: [],
  pageErrors: [],
  forcedCanvasFallbackErrors: 0,
};
const sha = (value) => createHash("sha256").update(value).digest("hex");
report.generatedFiles = Object.fromEntries(
  await Promise.all(
    generated.map(async (name) => [
      name,
      sha(await readFile(join(build, name))),
    ]),
  ),
);
const json = (value) => JSON.parse(JSON.stringify(value));
const ms = (start) => Math.round(performance.now() - start);
const pause = (duration) =>
  new Promise((resolve) => setTimeout(resolve, duration));
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const play = (page) => button(page, "Play");
const playCore = (page) =>
  button(page, baseline ? "Play" : "Play first section");
const status = (page) =>
  page.getByRole("status", { name: "Latest creation update" });
const stage = (page) => page.getByRole("region", { name: "Gameplay area" });
const read = (page) => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
const saved = async (page) => (await storageSnapshot(page)).project;
const checkpoint = (project) => project?.authoring?.progress;
const stop = (page) => button(page, "Stop");
const continued = (page) => button(page, "Continue building");
let details = baselineDetailRecords;
let compiledSystems, incidentSchema, incidentMaxBytes;
const deferred = () => Promise.withResolvers();
const scenarios = new Map();
let nextProcess, nextClosed, isolated, browser, files;

const mime = {
  css: "text/css",
  glb: "model/gltf-binary",
  html: "text/html",
  js: "text/javascript",
  json: "application/json",
  wasm: "application/wasm",
};

function recordStream(response, evidence) {
  return {
    write(records) {
      assert(!response.destroyed && !response.writableEnded);
      evidence.records.push(...records.map(({ type }) => type));
      const data = records
        .map((record) => JSON.stringify(record) + "\n")
        .join("");
      evidence.bytes += Buffer.byteLength(data);
      response.write(data);
    },
    truncate(fragment) {
      evidence.bytes += Buffer.byteLength(fragment);
      evidence.truncatedBytes = Buffer.byteLength(fragment);
      response.end(fragment);
    },
    close() {
      response.end();
    },
  };
}

const fixture = createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  if (url.pathname.startsWith("/player/") && request.method === "GET") {
    const path = url.pathname.slice("/player/".length) || "index.html";
    if (!files || !Object.hasOwn(files, path))
      return response.writeHead(404).end();
    response.setHeader(
      "Content-Type",
      mime[path.split(".").at(-1)] ?? "application/octet-stream",
    );
    response.end(files[path]);
    return;
  }
  const scenario = scenarios.get(url.searchParams.get("case"));
  if (url.pathname !== "/generate" || request.method !== "POST" || !scenario)
    return response.writeHead(404).end();
  const row = {
    case: scenario.name,
    requestId: randomUUID(),
    records: [],
    bytes: 0,
  };
  scenario.requests.push(row);
  report.browserRequests.push(row);
  response.on("close", () => {
    row.ended = response.writableFinished;
  });
  try {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    row.prompt = body.prompt;
    row.projectId = body.project.id;
    row.inputRevision = body.project.revision;
    row.selected = body.selected;
    row.inputEntities = body.project.entities.map(({ id }) => id);
    row.resume = body.authoringResume;
    assert.equal(body.provider, "free");
    if (scenario.requests.length === 1) {
      assert.equal(body.authoringPlan, true);
      assert.equal(body.authoringCheckpoints, true);
    }
    response.setHeader("X-Orbsie-Request-Id", row.requestId);
    if (scenario.mode === "denial" && scenario.requests.length === 2) {
      row.http = 429;
      row.admissionDenied = true;
      response.writeHead(429, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "Fixture allowance exhausted." }));
      return;
    }
    row.http = 200;
    response.writeHead(200, { "Content-Type": "application/x-ndjson" });
    const stream = recordStream(response, row);
    if (scenario.mode === "static") {
      assert.equal(body.prompt, barePrompt);
      stream.write(figurineRecords);
    } else if (scenario.mode === "model") {
      assert.equal(
        body.prompt,
        scenario.requests.length === 1 ? modelPrompt : selectionPrompt,
      );
      if (scenario.requests.length === 2) {
        assert.equal(body.selected, figureId);
        stream.write(figurineEdit);
      } else {
        stream.write(figurineRecords);
      }
    } else if (scenario.mode === "compact") {
      assert.equal(body.prompt, compactPrompt);
      stream.write(compiledSystems);
    } else if (scenario.requests.length === 1) {
      assert.equal(body.prompt, barePrompt);
      assert(!body.project.game);
      stream.write(beforeCore);
      await scenario.advanceCore.promise;
      if (response.destroyed) return;
      stream.write(finishCore);
      await scenario.advanceDetail.promise;
      if (response.destroyed) return;
      if (["truncated", "denial"].includes(scenario.mode)) {
        stream.truncate(truncatedDetail);
        return;
      }
      stream.write(details);
      await scenario.advanceClosure.promise;
      if (response.destroyed) return;
      stream.write([closure]);
    } else {
      assert.equal(scenario.requests.length, 2);
      assert.match(
        body.prompt,
        /Remaining plan steps: Add the canal landmarks/,
      );
      assert(body.project.game);
      assert.deepEqual(body.authoringResume?.completedStepIds, [
        "playable-core",
      ]);
      assert(body.project.entities.every(({ id }) => !detailIds.includes(id)));
      stream.write([...details, closure]);
    }
    stream.close();
  } catch (error) {
    row.fixtureError = String(error);
    response.end();
  }
});

async function compileFixtures() {
  if (baseline) return;
  const modulePath = join(isolated, "fixture-compilers.mjs");
  await bundle({
    stdin: {
      contents: `
        export { compileModelKit } from "./src/lib/model-kit";
        export { compileGameSystemRecipe } from "./src/lib/game-system-recipes";
        ${
          hasDiagnosticTransport
            ? 'export { generationIncidentSchema, GENERATION_INCIDENT_MAX_BYTES } from "./src/lib/generation-incident";'
            : ""
        }
      `,
      resolveDir: build,
    },
    tsconfig: join(build, "tsconfig.json"),
    outfile: modulePath,
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
  });
  const compilers = await import(pathToFileURL(modulePath));
  incidentSchema = compilers.generationIncidentSchema;
  incidentMaxBytes = compilers.GENERATION_INCIDENT_MAX_BYTES;
  const [{ kit }, ...later] = detailRecords;
  const { commands, costs } = compilers.compileModelKit(kit);
  details = [...commands, ...later];
  compiledSystems = compactRecords.map((record) =>
    record.type === "build_game_system"
      ? {
          type: "set_game",
          game: compilers.compileGameSystemRecipe(
            record.recipe,
            Object.values(compactIds),
          ),
        }
      : record,
  );
  report.compilerFixtures = {
    kit: {
      source: "src/lib/model-kit.ts",
      inputSha256: sha(JSON.stringify(kit)),
      costs,
    },
    system: {
      source: "src/lib/game-system-recipes.ts",
      outputSha256: sha(JSON.stringify(compiledSystems[2])),
    },
    transport:
      "Canonical compiler commands delivered by the local synthetic browser stream",
  };
}

async function launchNext() {
  await assert.rejects(
    () =>
      fetch(origin + "/api/config", {
        signal: AbortSignal.timeout(1000),
      }),
    (error) => error.cause?.code === "ECONNREFUSED",
  );
  isolated = await mkdtemp(join(tmpdir(), "orbsie-delight-runtime-"));
  for (const name of [
    "node_modules",
    "public",
    "package.json",
    "next.config.ts",
  ])
    await symlink(join(build, name), join(isolated, name));
  await mkdir(join(isolated, ".next"));
  for (const name of await readdir(join(build, ".next")))
    if (!["cache", "dev", "lock"].includes(name))
      await symlink(join(build, ".next", name), join(isolated, ".next", name));
  nextProcess = spawnProcess(
    process.execPath,
    [
      join(build, "node_modules/next/dist/bin/next"),
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3196",
    ],
    {
      cwd: isolated,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        FREE_GENERATION_PROVIDER: "disabled",
        BETTER_AUTH_URL: origin,
      },
    },
  );
  let log = "";
  for (const pipe of [nextProcess.stdout, nextProcess.stderr])
    pipe.on("data", (chunk) => {
      log += chunk;
    });
  nextClosed = new Promise((done) =>
    nextProcess.once("close", async () => {
      await writeFile(join(output, "next.log"), log);
      done();
    }),
  );
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    if (nextProcess.exitCode !== null)
      throw Error("Loopback Next process exited.");
    const response = await fetch(origin + "/api/config", {
      signal: AbortSignal.timeout(1000),
    }).catch(() => undefined);
    if (response?.ok) {
      const config = await response.json();
      assert.equal(config.accounts, false);
      assert.equal(config.freeGenerationModel, null);
      return;
    }
    await pause(80);
  }
  throw Error("Loopback Next process did not become ready.");
}

function tabOptions(phone) {
  return {
    viewport: phone
      ? { width: 390, height: 844 }
      : { width: 1200, height: 820 },
    hasTouch: phone,
    isMobile: phone,
    reducedMotion: "reduce",
    serviceWorkers: "block",
    acceptDownloads: true,
  };
}

async function capture(page, name) {
  const path = join(output, `${name}.png`);
  try {
    await page.screenshot({ path, animations: "disabled", timeout: 8000 });
  } catch {
    try {
      await page.screenshot({ path, animations: "disabled", timeout: 8000 });
    } catch (error) {
      report.captureFailures.push({ name, reason: error.name });
    }
  }
}

async function contextFor(
  name,
  { phone = false, standalone = false, webgl = false } = {},
) {
  const context = await browser.newContext(tabOptions(phone));
  await context.addInitScript(
    ({ webgl }) => {
      window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
      window.__orbsieFixtureVisualCues = [];
      window.__orbsieFixtureInputAt = undefined;
      for (const type of ["keydown", "pointerdown"])
        addEventListener(
          type,
          (event) => {
            if (event.isTrusted) {
              window.__orbsieFixtureInputAt = performance.now();
              window.__orbsieFixtureInputType = event.pointerType ?? event.type;
            }
          },
          true,
        );
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (this.hasAttribute("data-gameplay-feedback"))
          window.__orbsieFixtureVisualCues.push({ duration: options.duration });
        return animate.call(this, frames, options);
      };
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: undefined,
      });
      if (webgl) return;
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        if (["webgl", "webgl2", "experimental-webgl"].includes(kind))
          return null;
        return getContext.call(this, kind, ...args);
      };
    },
    { webgl },
  );
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  page.on("pageerror", ({ message }) => {
    if (
      !webgl &&
      message === "THREE.WebGLRenderer: Error creating WebGL context."
    )
      report.forcedCanvasFallbackErrors++;
    else report.pageErrors.push({ case: name, message });
  });
  const fixtureOrigin = `http://127.0.0.1:${fixture.address().port}`;
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "data:" || url.protocol === "blob:")
      return route.continue();
    if (
      standalone &&
      url.origin === fixtureOrigin &&
      url.pathname.startsWith("/player/")
    )
      return route.continue();
    if (standalone || url.origin !== origin) {
      report.blockedExternalRequests.push({ case: name, origin: url.origin });
      return route.abort();
    }
    if (url.pathname === "/api/config")
      return route.fulfill({
        json: {
          authoringCheckpoints: true,
          authoringPlan: true,
          groundedAuthoringProgress: true,
          authoringReview: false,
          accounts: false,
        },
      });
    if (url.pathname === "/api/trial")
      return route.fulfill({
        json: { enabled: true, limit: 10, remaining: 10 },
      });
    if (url.pathname === "/api/generation-diagnostics") {
      const row = { case: name, sanitized: false };
      report.diagnosticReports.push(row);
      try {
        const request = route.request();
        assert.equal(request.method(), "POST");
        const headers = await request.allHeaders();
        assert.match(headers["content-type"], /^application\/json\b/i);
        assert.equal(headers.authorization, undefined);
        const payload = request.postData();
        assert(payload && Buffer.byteLength(payload) <= incidentMaxBytes);
        for (const prompt of [
          barePrompt,
          modelPrompt,
          selectionPrompt,
          compactPrompt,
        ])
          assert(!payload.includes(prompt));
        const body = incidentSchema.parse(JSON.parse(payload));
        row.sanitized = true;
        row.bytes = Buffer.byteLength(payload);
        row.version = body.version;
        row.reason = body.terminal.reason;
        row.failureCode = body.terminal.failureCode;
        row.httpStatus = body.terminal.httpStatus;
        row.requestId = body.requestId;
        row.topLevelFields = Object.keys(body).sort();
        return route.fulfill({ status: 202 });
      } catch {
        return route.fulfill({ status: 422 });
      }
    }
    if (url.pathname === "/api/generate")
      return route.continue({ url: `${fixtureOrigin}/generate?case=${name}` });
    if (
      /^\/api\/(?:generate|chatgpt|models|publish)(?:\/|$)/.test(url.pathname)
    ) {
      report.unexpectedLocalApiRequests.push({
        case: name,
        path: url.pathname,
      });
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(standalone ? fixtureOrigin + "/player/" : origin);
  return page;
}

async function withEditor(name, mode, journey) {
  const scenario = {
    name,
    mode,
    requests: [],
    advanceCore: deferred(),
    advanceDetail: deferred(),
    advanceClosure: deferred(),
  };
  scenarios.set(name, scenario);
  const page = await contextFor(name);
  console.error(`Checking ${name}`);
  try {
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible();
    await journey(page, scenario);
    assert(
      scenario.requests.every((row) => !row.fixtureError),
      JSON.stringify(scenario.requests),
    );
  } catch (error) {
    report.failedStage = {
      case: name,
      ui: await status(page)
        .textContent({ timeout: 750 })
        .catch(() => undefined),
      renderer: await page
        .locator("[data-renderer-availability]")
        .first()
        .getAttribute("data-renderer-availability", { timeout: 750 })
        .catch(() => undefined),
      toast: await page
        .locator(".toast-copy")
        .first()
        .textContent({ timeout: 750 })
        .catch(() => undefined),
      dialog: await page
        .getByRole("dialog")
        .isVisible()
        .catch(() => false),
      frame: await read(page).catch(() => undefined),
    };
    await page
      .screenshot({ path: join(output, name + "-failure.png"), timeout: 2000 })
      .catch(() => undefined);
    throw error;
  } finally {
    await page.context().close();
    scenario.advanceCore.resolve();
    scenario.advanceDetail.resolve();
    scenario.advanceClosure.resolve();
  }
}

async function submit(page, prompt, name = "Create") {
  await page.locator("#prompt").fill(prompt);
  await button(page, name).click();
}

async function staticIntent(page, scenario) {
  const started = performance.now();
  await submit(page, barePrompt);
  await expect.poll(() => scenario.requests[0]?.ended, { timeout }).toBe(true);
  await expect(stop(page)).toBeHidden();
  // The status adds the run's reply after its outcome.
  await expect(status(page)).toHaveText(
    baseline
      ? /^Generation complete\. Changes are applied\./
      : /still needs gameplay rules/i,
  );
  const project = await saved(page);
  const completion = await status(page).innerText();
  report.staticBare = {
    requestId: scenario.requests[0].requestId,
    expected: "A static response cannot satisfy the playable interpretation.",
    completion,
    elapsedMs: ms(started),
    savedIntent: project?.authoring?.plan.intent ?? null,
    entities: project?.entities.length ?? 0,
    playable: Boolean(project?.game),
    falseStaticCompletion: completion.includes("Generation complete"),
  };
  assert(!project?.game);
  if (baseline) {
    assert.equal(project.authoring.plan.intent, "object");
    assert(report.staticBare.falseStaticCompletion);
  } else {
    assert(!report.staticBare.falseStaticCompletion);
    assert.match(completion, /gameplay|playable/i);
  }
  await capture(page, "bare-static-response");
}

function sceneCounts(project) {
  return {
    entities: project.entities.length,
    readyEntities: project.entities.filter(({ stage }) => stage === "ready")
      .length,
    groups: project.groups?.length ?? 0,
    solid: project.entities.filter(({ behavior }) => behavior?.type === "solid")
      .length,
    modeledParts: project.entities.reduce(
      (count, entity) => count + (entity.geometry?.parts?.length ?? 0),
      0,
    ),
  };
}

async function explicitModel(page) {
  await submit(page, modelPrompt);
  await expect(status(page)).toHaveText(
    /^Generation complete\. Changes are applied\./,
  );
  const project = await saved(page);
  assert.equal(project.authoring.plan.intent, "object");
  assert.equal(project.game, undefined);
  const original = project.entities.find(({ id }) => id === figureId);
  assert.equal(original.label, "Lantern Runner Figurine");
  assert(original.geometry.parts.length > 1);
  await capture(page, "editable-figurine");
  await button(page, "Show objects").click();
  await page.getByText(original.label, { exact: true }).click();
  await expect(button(page, "Clear selected object")).toBeVisible();
  await submit(page, selectionPrompt, /^(?:Change this|Send)$/);
  await expect(stop(page)).toBeHidden({ timeout });
  await expect
    .poll(
      async () =>
        (await saved(page))?.entities.find(({ id }) => id === figureId)?.label,
    )
    .toBe(renamedFigure);
  const edited = await saved(page);
  assert.deepEqual(
    edited.entities.find(({ id }) => id === figureId),
    { ...original, label: renamedFigure },
  );
  assert.deepEqual(
    edited.entities.filter(({ id }) => id !== figureId),
    project.entities.filter(({ id }) => id !== figureId),
  );
  await button(page, "Undo last change").click();
  await expect
    .poll(async () => (await saved(page))?.entities)
    .toEqual(project.entities);
  await button(page, "Redo last change").click();
  await expect
    .poll(async () => (await saved(page))?.entities)
    .toEqual(edited.entities);
  await page.reload();
  await expect
    .poll(async () => (await saved(page))?.entities)
    .toEqual(edited.entities);
  report.model = {
    projectId: project.id,
    intent: project.authoring.plan.intent,
    sourceRevision: project.revision,
    counts: sceneCounts(project),
    targetId: figureId,
    labelEdit: renamedFigure,
    retainedGeometrySha256: sha(JSON.stringify(original.geometry)),
    unchangedOtherEntities: true,
    undoRedoReload: true,
  };
}

const roundedPosition = (state) =>
  state.player.position.map((value) => Math.round(value * 100) / 100);
const roundState = async (page) => {
  const state = await read(page);
  if (!state) return undefined;
  return {
    playing: state.playing,
    status: state.status,
    position: roundedPosition(state),
    score: state.gameScore,
    collected: state.collected,
  };
};
const atSpawn = {
  playing: true,
  status: "playing",
  position: spawn,
  score: 0,
  collected: [],
};

async function verifyNeutral(page) {
  await expect.poll(() => roundState(page)).toEqual(atSpawn);
  const first = await read(page);
  const initialWatcherZ = first.entities.find(({ id }) => id === ghostId)
    ?.position[2];
  assert.equal(typeof initialWatcherZ, "number");
  await page.waitForFunction(
    ({ id, initial }) => {
      const watcher = window
        .__ORBSIE_GAMEPLAY_READ__?.()
        ?.entities.find((entity) => entity.id === id);
      return (
        watcher !== undefined && Math.abs(watcher.position[2] - initial) > 0.05
      );
    },
    { id: ghostId, initial: initialWatcherZ },
  );
  await page.waitForFunction(
    (start) => window.__ORBSIE_GAMEPLAY_READ__?.()?.atMs - start >= 1000,
    first.atMs,
  );
  assert.deepEqual(await roundState(page), atSpawn);
  const last = await read(page);
  return Math.round(last.atMs - first.atMs);
}

async function keyMove(page, key) {
  await page.keyboard.press(key, { delay: 85 });
}
async function touchMove(page, name) {
  const target = button(page, name);
  await expect(target).toBeInViewport();
  await target.tap();
}

async function playRoute(page, { phone = false, skip = 0 } = {}) {
  const touch = ["Forward", "Right", "Right"];
  const collected = pellets.slice(0, skip).map(({ id }) => id);
  for (let index = skip; index < winKeys.length; index++) {
    if (phone) await touchMove(page, touch[index]);
    else await keyMove(page, winKeys[index]);
    collected.push(pellets[index].id);
    await expect
      .poll(() => roundState(page), { timeout })
      .toEqual({
        ...atSpawn,
        position: pellets[index].position,
        score: index + 1,
        status: index === 2 ? "won" : "playing",
        collected: [...collected],
      });
  }
  await expect(page.getByText("Final score: 3", { exact: true })).toBeVisible();
}

async function restart(page, name) {
  const previous = await read(page);
  await button(page, name).click();
  await expect.poll(() => roundState(page)).toEqual(atSpawn);
  const fresh = await read(page);
  assert(
    fresh.reset > previous.reset ||
      fresh.sessionGeneration > previous.sessionGeneration,
  );
}

async function startCore(page, scenario, submitTime) {
  await expect
    .poll(() => scenario.requests[0]?.records.includes("reserve_entity"))
    .toBe(true);
  await expect(play(page)).toBeVisible();
  await expect(stop(page)).toBeVisible();
  await expect(status(page)).toContainText(/appeared|preview|updated|wall/i);
  const firstPlacementReportedMs = ms(submitTime);
  if (!baseline) {
    await expect(play(page)).toBeDisabled();
    await expect(playCore(page)).toBeHidden();
  }
  const preCoreEnabled = await play(page).isEnabled();
  scenario.advanceCore.resolve();
  await expect
    .poll(
      async () => {
        const project = await saved(page);
        return Boolean(
          project?.game &&
          checkpoint(project)?.results.some(
            ({ requirementId, status }) =>
              requirementId === "maze-chase" && status === "verified",
          ),
        );
      },
      { timeout },
    )
    .toBe(true);
  const project = await saved(page);
  assert.equal(project.authoring.plan.intent, "game");
  assert(!project.entities.some(({ id }) => detailIds.includes(id)));
  await playCore(page).click();
  await expect(stage(page)).toBeFocused();
  await expect.poll(() => roundState(page)).toEqual(atSpawn);
  const firstControllableMs = ms(submitTime);
  if (!baseline && !recoveryOnly)
    await expect(
      page.getByText("Still building: Add the canal landmarks", {
        exact: true,
      }),
    ).toBeVisible();
  assert.equal(scenario.requests[0].ended, undefined);
  return {
    project,
    firstControllableMs,
    firstPlacementReportedMs,
    preCoreEnabled,
  };
}

async function inputLatency(page, input) {
  await page.evaluate(() => {
    const start = window.__ORBSIE_GAMEPLAY_READ__().player.position;
    window.__orbsieFixtureInputAt = undefined;
    window.__orbsieFixtureLatency = undefined;
    const deadline = performance.now() + 2000;
    function watch() {
      const frame = window.__ORBSIE_GAMEPLAY_READ__();
      const inputAt = window.__orbsieFixtureInputAt;
      if (
        inputAt !== undefined &&
        frame.player.position.some(
          (coordinate, index) => Math.abs(coordinate - start[index]) > 0.025,
        )
      ) {
        window.__orbsieFixtureLatency = frame.atMs - inputAt;
      } else if (performance.now() < deadline) {
        requestAnimationFrame(watch);
      }
    }
    requestAnimationFrame(watch);
  });
  await input();
  await page.waitForFunction(() => window.__orbsieFixtureLatency >= 0);
  return page.evaluate(() => Math.round(window.__orbsieFixtureLatency));
}

async function frameTiming(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const frames = [];
        let last;
        function record(now) {
          if (last !== undefined) frames.push(now - last);
          last = now;
          if (frames.length < 90) requestAnimationFrame(record);
          else {
            frames.sort((a, b) => a - b);
            resolve({
              samples: frames.length,
              medianMs: frames[Math.floor(frames.length * 0.5)],
              p95Ms: frames[Math.floor(frames.length * 0.95)],
              method:
                "requestAnimationFrame intervals before any screenshots or video",
            });
          }
        }
        requestAnimationFrame(record);
      }),
  );
}

async function compactCompiler(page) {
  await submit(page, compactPrompt);
  await expect(status(page)).toContainText("Game saved. Verified", { timeout });
  const project = await saved(page);
  assert.equal(checkpoint(project).status, "verified");
  assert(project.game.rules.some(({ id }) => id === "gs_ferry_open_gate_pass"));
  await play(page).click();
  await expect(stage(page)).toBeFocused();
  const position = async () => roundedPosition(await read(page));
  await expect.poll(position).toEqual(compactSpawn);
  await page.waitForTimeout(500);
  assert.equal((await read(page)).status, "playing");
  assert.equal((await read(page)).gameScore, 0);
  const mute = button(page, "Mute game sounds");
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  await stage(page).focus();
  const cue = page.locator("[data-gameplay-cue]");
  await expect(cue).toBeHidden();
  const walk = async (key, expected) => {
    await keyMove(page, key);
    await expect.poll(position).toEqual(expected);
  };
  const proveClosedGate = async () => {
    for (const x of [2, 3]) await walk("ArrowRight", [x, 0.42, 2]);
    await keyMove(page, "ArrowRight");
    await page.waitForTimeout(220);
    assert.deepEqual(await position(), [3, 0.42, 2]);
  };
  await proveClosedGate();
  assert.equal((await read(page)).status, "playing");
  await walk("ArrowUp", [3, 0.42, 1]);
  await expect
    .poll(async () => (await read(page))?.collected)
    .toEqual([compactIds.pass]);
  await expect(cue).toHaveText("Gate opened");
  await walk("ArrowDown", [3, 0.42, 2]);
  for (const x of [4, 5, 6, 7]) await walk("ArrowRight", [x, 0.42, 2]);
  await expect(page.getByText("Final score: 1", { exact: true })).toBeVisible();
  await capture(page, "compiled-gate-win");
  await button(page, "One more adventure").click();
  await expect.poll(position).toEqual(compactSpawn);
  assert.equal((await read(page)).gameScore, 0);
  await expect(cue).toBeHidden();
  await proveClosedGate();
  report.compactCompiler = {
    revision: project.revision,
    case: compactPrompt,
    counts: sceneCounts(project),
    compiledRules: project.game.rules.length,
    collected: compactIds.pass,
    closedGateBlocksBeforeThePass: true,
    sameGateTraversableAfterThePass: true,
    neutralAndShortcutIncomplete: true,
    winScore: 1,
    restartRestoresGate: true,
    mutedReducedMotionGateCue: true,
  };
}

async function completed(page, scenario) {
  const submitted = performance.now();
  await submit(page, barePrompt);
  const core = await startCore(page, scenario, submitted);
  const neutralMs = await verifyNeutral(page);
  await keyMove(page, "ArrowRight");
  assert.deepEqual(await roundState(page), atSpawn);
  await keyMove(page, lossKey);
  await expect.poll(async () => (await read(page))?.status).toBe("lost");
  await restart(page, "One more adventure");
  await playRoute(page);
  const coreWinMs = ms(submitted);
  assert.equal(scenario.requests[0].ended, undefined);
  assert(!scenario.requests[0].records.includes("commit_revision"));
  await capture(page, "core-win-stream-open");
  await restart(page, "One more adventure");
  const sampledMoveMs = await inputLatency(page, () =>
    keyMove(page, "ArrowUp"),
  );
  await expect.poll(async () => (await read(page))?.gameScore).toBe(1);
  const beforeDetail = await read(page);
  assert.equal(beforeDetail.revision, core.project.revision);
  scenario.advanceDetail.resolve();
  await expect
    .poll(
      async () =>
        (await saved(page))?.entities.filter(({ id }) => detailIds.includes(id))
          .length,
      { timeout },
    )
    .toBe(detailIds.length);
  const detail = await saved(page);
  const duringDetail = await read(page);
  assert.equal(scenario.requests[0].ended, undefined);
  if (!baseline) {
    assert.equal(duringDetail.revision, beforeDetail.revision);
    assert.equal(
      duringDetail.sessionGeneration,
      beforeDetail.sessionGeneration,
    );
    assert.equal(duringDetail.gameScore, 1);
    await expect(button(page, "Play newer version")).toBeVisible();
    await playRoute(page, { skip: 1 });
  }
  scenario.advanceClosure.resolve();
  await expect(status(page)).toContainText("Game saved. Verified", { timeout });
  await expect(stop(page)).toBeHidden();
  const project = await saved(page);
  assert(project.revision > core.project.revision);
  assert.equal(checkpoint(project).status, "verified");
  assert.equal(checkpoint(project).revision, project.revision);
  assert.deepEqual(project.game, core.project.game);
  assert.deepEqual(
    project.entities.filter(({ id }) => !detailIds.includes(id)),
    core.project.entities,
  );
  const ids = project.entities.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  if (!baseline) {
    await button(page, "Play newer version").click();
    await expect
      .poll(async () => (await read(page))?.revision)
      .toBe(project.revision);
    await expect.poll(() => roundState(page)).toEqual(atSpawn);
  }
  report.playable = {
    projectId: project.id,
    coreRevision: core.project.revision,
    detailRevision: detail.revision,
    finalRevision: project.revision,
    coreCounts: sceneCounts(core.project),
    finalCounts: sceneCounts(project),
    firstControllableMs: core.firstControllableMs,
    firstPlacementReportedMs: core.firstPlacementReportedMs,
    firstKeyToObservedFrameMs: sampledMoveMs,
    activeRoundBeforeDetail: beforeDetail.revision,
    activeRoundAfterDetail: duringDetail.revision,
    scoreAfterDetail: duringDetail.gameScore,
    coreWinMs,
    completedMs: ms(submitted),
    elapsedIncludesHarnessGateAndPlay: true,
    preCorePlayEnabled: core.preCoreEnabled,
    coreWinBeforeDetail: true,
    repeatedWinAcrossDetail: !baseline,
    neutralMs,
    neutralUnmovedAndIncomplete: true,
    blockedEast: true,
    loss: "Amber Watcher collision in the west passage",
  };
  await page.reload();
  await expect(play(page)).toBeVisible();
  await expect.poll(() => saved(page)).toEqual(project);
  await play(page).click();
  await expect(stage(page)).toBeFocused();
  await expect.poll(() => roundState(page)).toEqual(atSpawn);
  await playRoute(page);
  await restart(page, "One more adventure");
  report.playable.reloaded = true;
  report.playable.reloadedWinAndReset = true;
  await capture(page, "final-desktop-restarted");
  await button(page, "Share Orb").click();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout }),
    page.getByRole("button", { name: /^Download your world/ }).click(),
  ]);
  const bytes = await readFile(await download.path());
  files = unzipSync(bytes);
  const { surfaceMaterialIndex, ...archived } = JSON.parse(
    strFromU8(files["project.json"]),
  );
  assert.deepEqual(archived, json({ ...project, messages: [] }));
  const generatedAssets = project.entities
    .filter(({ geometry }) => geometry?.kind === "generated")
    .map(({ id, geometry, surfaceSlots }) => {
      const model = geometry.model;
      assert(model);
      const archivedBytes = files[`models/generated/${model.sha256}.glb`];
      assert.equal(sha(archivedBytes), model.sha256);
      assert.equal(archivedBytes.byteLength, model.bytes);
      assert.equal(geometry.collision, "none");
      assert(Math.abs(model.bounds.min[1]) < 0.005);
      return {
        id,
        sha256: model.sha256,
        bytes: model.bytes,
        surfaceSlots: Object.keys(surfaceSlots ?? {}).length,
      };
    });
  if (!baseline)
    assert.deepEqual(
      generatedAssets.map(({ id }) => id).sort(),
      [...detailIds].sort(),
    );
  report.archive = {
    generatedAssets,
    materialPackages: Object.keys(files).filter((name) => name.endsWith(".pbr"))
      .length,
    sameSavedProjectWithoutConversation: true,
    zipBytes: bytes.length,
    sha256: sha(bytes),
    files: Object.keys(files).length,
  };
}

async function interrupted(page, scenario) {
  const started = performance.now();
  await submit(page, barePrompt);
  const core = (await startCore(page, scenario, started)).project;
  await button(page, "Edit").click();
  if (scenario.mode === "stopped") await stop(page).click();
  else scenario.advanceDetail.resolve();
  await expect(continued(page)).toBeVisible();
  if (hasDiagnosticTransport && scenario.mode !== "stopped")
    await expect
      .poll(() =>
        report.diagnosticReports.some(
          ({ case: name, reason, sanitized }) =>
            name === scenario.name && reason === "parser-failure" && sanitized,
        ),
      )
      .toBe(true);
  await expect.poll(() => saved(page)).toEqual(core);
  assert.equal(scenario.requests.length, 1);
  assert(
    !core.entities.some(
      ({ id }) => id === "partial-prop" || detailIds.includes(id),
    ),
  );
  await page.reload();
  await expect(
    page.locator("[data-renderer-availability=ready]"),
  ).toBeVisible();
  await expect(continued(page)).toBeVisible();
  await expect.poll(() => saved(page)).toEqual(core);
  const result = {
    coreRevision: core.revision,
    exactAfterReload: true,
    priorRequests: scenario.requests.length,
    elapsedToReadyMs: ms(started),
    interruption: scenario.mode,
  };
  report[scenario.mode] = result;
  await continued(page).click();
  await expect.poll(() => scenario.requests.length).toBe(2);
  if (scenario.mode === "denial") {
    await expect(stop(page)).toBeHidden();
    await page.waitForTimeout(500);
    assert.equal(scenario.requests.length, 2);
    assert.equal(scenario.requests[1].http, 429);
    if (hasDiagnosticTransport)
      await expect
        .poll(() =>
          report.diagnosticReports.some(
            ({ case: name, httpStatus, failureCode, sanitized }) =>
              name === scenario.name &&
              httpStatus === 429 &&
              failureCode === "quota" &&
              sanitized,
          ),
        )
        .toBe(true);
    await expect.poll(() => saved(page)).toEqual(core);
    result.deniedRequests = 1;
    result.additionalAttempts = scenario.requests.length - 2;
    result.retryObservationMs = 500;
    return;
  }
  await expect(status(page)).toContainText("Game saved. Verified", { timeout });
  await expect(continued(page)).toBeHidden();
  const final = await saved(page);
  assert(final.revision > core.revision);
  assert.deepEqual(final.game, core.game);
  assert.deepEqual(
    final.entities.filter(({ id }) => !detailIds.includes(id)),
    core.entities,
  );
  assert.deepEqual(
    final.entities
      .filter(({ id }) => detailIds.includes(id))
      .map(({ id }) => id)
      .sort(),
    [...detailIds].sort(),
  );
  assert.equal(
    final.entities.length,
    new Set(final.entities.map(({ id }) => id)).size,
  );
  result.resumeRevision = final.revision;
  result.resumedFrom = scenario.requests[1].resume.completedStepIds;
  result.totalRequests = scenario.requests.length;
}

function rebuildArchive() {
  return mkdtemp(join(tmpdir(), "orbsie-delight-source-")).then(
    async (target) => {
      try {
        for (const [name, data] of Object.entries(files)) {
          const path = resolve(target, name);
          assert(path.startsWith(target + sep));
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, data);
        }
        await symlink(
          join(build, "node_modules"),
          join(target, "node_modules"),
        );
        execFileSync(process.execPath, ["build-source.mjs"], {
          cwd: target,
          stdio: "pipe",
          env: { PATH: process.env.PATH },
        });
        const names = [
          "runtime.js",
          "runtime.css",
          "generated-geometry-worker.js",
          "asset-geometry-worker.js",
        ];
        if (Object.hasOwn(files, "rigid-body.js")) names.push("rigid-body.js");
        const rebuilt = Object.fromEntries(
          await Promise.all(
            names.map(async (name) => [
              name,
              new Uint8Array(await readFile(join(target, name))),
            ]),
          ),
        );
        report.archive.sourceRebuild = Object.fromEntries(
          Object.entries(rebuilt).map(([name, bytes]) => [
            name,
            {
              archive: sha(files[name]),
              rebuilt: sha(bytes),
              sameBytes: sha(files[name]) === sha(bytes),
            },
          ]),
        );
        report.archive.networkInstalls = 0;
        return rebuilt;
      } finally {
        await rm(target, { recursive: true, force: true });
      }
    },
  );
}

async function offlinePlayback(name, { phone = false, webgl = false } = {}) {
  const page = await contextFor(name, { phone, standalone: true, webgl });
  try {
    await expect(page.locator("main[data-ready=true]")).toBeVisible({
      timeout,
    });
    // The export opens on its start card; Play starts the game.
    await startStandalonePlay(page);
    await expect(page.getByText(instructions, { exact: true })).toBeVisible();
    await expect.poll(() => roundState(page)).toEqual(atSpawn);
    const initial = await read(page);
    assert.equal(initial.renderer, webgl ? "webgl" : "software");
    assert.equal(initial.revision, report.playable.finalRevision);
    if (!baseline) {
      const mute = button(page, "Mute game sounds");
      if (phone) await mute.tap();
      else await mute.click();
      await expect(mute).toHaveAttribute("aria-pressed", "true");
    }
    if (!phone) await stage(page).focus();
    const timing = await frameTiming(page);
    await capture(page, name + "-start");
    const firstKeyToObservedFrameMs = await inputLatency(page, () =>
      phone ? touchMove(page, "Forward") : keyMove(page, winKeys[0]),
    );
    await expect.poll(async () => (await read(page))?.gameScore).toBe(1);
    await playRoute(page, { phone, skip: 1 });
    const deviceEvidence = await page.evaluate((webgl) => {
      const canvas = document.querySelector("canvas");
      const gl = webgl ? canvas?.getContext("webgl2") : undefined;
      const debug = gl?.getExtension("WEBGL_debug_renderer_info");
      return {
        inputType: window.__orbsieFixtureInputType,
        viewport: [innerWidth, innerHeight],
        maxTouchPoints: navigator.maxTouchPoints,
        rendererDetail: debug
          ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
          : undefined,
      };
    }, webgl);
    if (phone) {
      assert.equal(deviceEvidence.inputType, "touch");
      assert.deepEqual(deviceEvidence.viewport, [390, 844]);
    }
    await expect
      .poll(() => page.evaluate(() => window.__orbsieFixtureVisualCues.length))
      .toBe(baseline ? 3 : 0);
    if (!baseline)
      await expect(page.locator("[data-gameplay-cue]")).toHaveText("Game won");
    await capture(page, name + "-win");
    await restart(page, "Play again");
    if (!baseline)
      await expect(page.locator("[data-gameplay-cue]")).toBeHidden();
    const cueEvidence = await page.evaluate(() => ({
      audioContextUnavailable: typeof AudioContext === "undefined",
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      durationsMs: window.__orbsieFixtureVisualCues.map(
        ({ duration }) => duration,
      ),
    }));
    assert.deepEqual(cueEvidence, {
      audioContextUnavailable: true,
      reducedMotion: true,
      durationsMs: baseline ? [180, 180, 180] : [],
    });
    report[name] = {
      renderer: initial.renderer,
      ...deviceEvidence,
      device: phone
        ? "Chromium mobile touch emulation, 390 × 844"
        : "Desktop headless Chromium",
      input: phone
        ? "Playwright touchscreen taps"
        : "Playwright keyboard events",
      exactRevision: initial.revision,
      timing,
      firstKeyToObservedFrameMs,
      winScore: 3,
      restartScore: 0,
      mutedInUi: !baseline,
      ...cueEvidence,
    };
  } catch (error) {
    await page
      .screenshot({ path: join(output, name + "-failure.png"), timeout: 2000 })
      .catch(() => undefined);
    throw error;
  } finally {
    await page.context().close();
  }
}

try {
  await launchNext();
  await compileFixtures();
  await new Promise((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  browser = await chromium.launch({
    args: [
      "--disable-background-networking",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  report.chromium = browser.version();
  if (!recoveryOnly) {
    await withEditor("bare-static", "static", staticIntent);
    await withEditor("explicit-model", "model", explicitModel);
    await withEditor("two-stage", "complete", completed);
    const rebuilt = await rebuildArchive();
    await offlinePlayback("offline-keyboard");
    if (!baseline) {
      await offlinePlayback("offline-touch", { phone: true });
      await offlinePlayback("offline-webgl", { webgl: true });
      files = { ...files, ...rebuilt };
      await offlinePlayback("rebuilt-keyboard");
      await withEditor("compact-game", "compact", compactCompiler);
    }
  }
  if (!baseline)
    for (const mode of ["stopped", "truncated", "denial"])
      await withEditor(mode, mode, interrupted);
  assert.deepEqual(report.unexpectedLocalApiRequests, []);
  assert.deepEqual(report.blockedExternalRequests, []);
  assert.deepEqual(report.pageErrors, []);
  assert(report.diagnosticReports.every(({ sanitized }) => sanitized));
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = String(error);
  throw error;
} finally {
  await browser?.close();
  fixture.closeAllConnections();
  if (fixture.listening) await new Promise((resolve) => fixture.close(resolve));
  if (nextProcess?.exitCode === null && nextProcess?.signalCode === null) {
    nextProcess.kill();
    const force = setTimeout(() => nextProcess.kill("SIGKILL"), 3000);
    await nextClosed;
    clearTimeout(force);
  }
  await nextClosed;
  if (isolated) await rm(isolated, { recursive: true, force: true });
  const evidence = JSON.stringify(report, null, 2) + "\n";
  await writeFile(join(output, "report.json"), evidence);
  console.log(evidence);
}
