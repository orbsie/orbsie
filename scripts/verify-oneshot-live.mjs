// Real browser acceptance against an explicitly configured OpenRouter server.
// The served config must attest that provider continuations are disabled.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { chromium, expect } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const free = process.env.ORBSIE_LIVE_FREE === "1";
const createOnly = process.env.ORBSIE_LIVE_CREATE_ONLY === "1";
const app = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3190");
const output = process.argv[2];
const local =
  app.protocol === "http:" &&
  ["127.0.0.1", "localhost", "[::1]"].includes(app.hostname);
if (
  !output ||
  process.argv.length !== 3 ||
  process.env.ORBSIE_LIVE_E2E !== "1" ||
  app.href !== app.origin + "/" ||
  (free ? app.protocol !== "https:" : !local)
) {
  throw Error(
    "Set ORBSIE_LIVE_E2E=1 and pass a new evidence directory. The connected test requires a loopback HTTP app. Set ORBSIE_LIVE_FREE=1 for an HTTPS sponsored acceptance server.",
  );
}

const model = process.env.ORBSIE_LIVE_EXPECTED_MODEL;
assert(
  ["openai/gpt-6-astra", "deepseek/deepseek-v4.1-flash-1017"].includes(model),
  "Explicitly set ORBSIE_LIVE_EXPECTED_MODEL to the authorized model.",
);
const targetLabel = "Decorative Gear";
const targetColor = "#00bfa6";
const prompt = `Build Clockwork Courier, a polished tiny top-down grid puzzle. Use arrow keys/WASD, press mode, 1.6m cells, spawn [0,0.42,0]. Put a blue collectible key at [0,0,-1.6], a locked brass gate at [1.6,0,-1.6], and a purple delivery dock at [3.2,0,0]. Collecting the key opens the gate and gives 5 points; touching the dock with the key wins. The direct east cell [1.6,0,0] must be blocked by a low wall so the winning route is Up, Right, Right, Down. Keep a safe clear path at [3.2,0,-1.6]. No input alone may win. Include readable instructions and clean restart. Use simple original geometry, a small flat floor, and one separate decorative gear labeled ${targetLabel} off the route. Start the decorative gear bronze. Commit a fully playable game with a verification suite.`;
const editPrompt = `Paint this decorative gear teal (${targetColor}). Keep its shape and transforms unchanged. Leave every other object and all game rules unchanged.`;
const generateURL = new URL("/api/generate", app).href;
const report = {
  evidenceType: "live-provider-browser",
  harnessSource: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  mode: free ? "sponsored" : "local-connected",
  model,
  outputCap: 4096,
  maxGenerationRequests: createOnly ? 1 : 2,
  runScope: createOnly
    ? "creation-and-playback"
    : "creation-follow-up-and-playback",
  prompts: createOnly ? [prompt] : [prompt, editPrompt],
  requests: [],
  blockedGenerationRequests: 0,
  status: "running",
  stage: "credential-preflight",
  errors: [],
};

class Blocked extends Error {}

function recordsOf(body) {
  return body
    .trim()
    .split("\n")
    .flatMap((line) => {
      try {
        const value = JSON.parse(line);
        return value && typeof value === "object" ? [value] : [];
      } catch {
        return [];
      }
    });
}

function scene(project) {
  const { messages, revision, authoring, surfaceMaterialIndex, ...world } =
    project;
  return JSON.parse(JSON.stringify(world));
}

function withoutAppearance(entity) {
  const { color, materialRole, geometry, ...rest } = entity;
  if (!geometry) return rest;
  const { tint, ...shape } = geometry;
  return { ...rest, geometry: shape };
}

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
let key, keyDigest, browser, page, server, expectedRequest;
let automationCookies = [];
let safeToCapture = false;
await mkdir(output, { mode: 0o700 });
const saveReport = () =>
  writeFile(
    join(output, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
    {
      mode: 0o600,
    },
  );

const snapshot = async () => {
  const saved = await storageSnapshot(page, keyDigest);
  assert(
    !saved.sensitive,
    "A connection credential reached persistent storage.",
  );
  return saved.project;
};

async function waitForScene(expected) {
  await expect
    .poll(
      async () => {
        const saved = await snapshot();
        return saved && scene(saved);
      },
      { timeout: 30_000 },
    )
    .toEqual(scene(expected));
  return snapshot();
}

async function submit(label, text, button, selected, afterRevision = -1) {
  report.stage = label;
  await page.locator("#prompt").fill(text);
  const rejected = Promise.withResolvers();
  expectedRequest = { label, text, selected, reject: rejected.reject };
  const started = performance.now();
  const [response] = await Promise.all([
    Promise.race([
      rejected.promise,
      page.waitForResponse(
        (candidate) =>
          candidate.url() === generateURL &&
          candidate.request().method() === "POST",
        { timeout: 305_000 },
      ),
    ]),
    page.getByRole("button", { name: button, exact: true }).click(),
  ]);
  const entry = report.requests.at(-1);
  assert.equal(entry?.label, label);
  entry.httpStatus = response.status();
  const requestId = response.headers()["x-orbsie-request-id"];
  if (/^[a-f\d-]{36}$/i.test(requestId ?? "")) entry.requestId = requestId;
  // Chromium can release the NDJSON body after the editor consumes the commit.
  let records = await response
    .text()
    .then(recordsOf)
    .catch(() => undefined);
  if (!records) {
    const captured = await page.evaluate(
      (index) => window.__ORBSIE_ACCEPTANCE_STREAMS__?.[index]?.text,
      report.requests.length - 1,
    );
    if (captured && (!key || !captured.includes(key))) {
      records = recordsOf(captured);
      entry.responseBodyRecovered = true;
    }
  }
  if (records && (!key || !JSON.stringify(records).includes(key)))
    await writeFile(
      join(output, `${label}-commands.json`),
      JSON.stringify(records, null, 2) + "\n",
      { mode: 0o600 },
    );
  const diagnostic = records?.findLast(
    ({ code }) => typeof code === "string",
  )?.code;
  if (
    /^[A-Z][A-Z_0-9]{0,63}$/.test(diagnostic ?? "") &&
    (!key || !diagnostic.includes(key))
  )
    entry.code = diagnostic;
  if (!response.ok()) {
    if (free && [401, 402, 403, 429, 503].includes(entry.httpStatus))
      throw new Blocked("sponsored-provider-unavailable");
    if (!free && [401, 402, 403, 429].includes(entry.httpStatus))
      throw new Blocked("authorized-credential-rejected");
    throw Error("Generation request failed.");
  }
  const commit = records?.findLast(({ type }) => type === "commit_revision");
  if (records) {
    entry.commandTypes = records.flatMap(({ type }) =>
      /^[a-z][a-z_]{0,50}$/.test(type ?? "") && (!key || !type.includes(key))
        ? [type]
        : [],
    );
    assert(
      typeof commit?.message === "string" &&
        (!key || !commit.message.includes(key)),
      "No usable scene commit.",
    );
  } else {
    entry.responseBodyUnavailable = true;
  }
  await expect(
    page.getByRole("status", { name: "Latest creation update" }),
  ).toHaveText(
    /^(?:Game(?: scene)? saved\.|Scene saved\.|Generation complete\. Changes are applied\.)/,
    { timeout: 90_000 },
  );
  await expect(
    page.getByRole("button", { name: "Stop", exact: true }),
  ).toBeHidden();
  let saved;
  await expect
    .poll(
      async () => {
        saved = await snapshot();
        const promptIndex =
          saved?.messages.findLastIndex(
            ({ role, text: value }) => role === "user" && value === text,
          ) ?? -1;
        return Boolean(
          saved?.revision > afterRevision &&
          saved.entities.length > 0 &&
          saved.entities.every(({ stage }) => stage === "ready") &&
          promptIndex >= 0 &&
          saved.messages
            .slice(promptIndex + 1)
            .some(
              ({ role, text }) =>
                role === "assistant" && (!commit || text === commit.message),
            ),
        );
      },
      { timeout: 45_000 },
    )
    .toBe(true);
  entry.completionStatus = await page
    .getByRole("status", { name: "Latest creation update" })
    .innerText();
  entry.projectId = saved.id;
  entry.revision = saved.revision;
  entry.elapsedMs = Math.round(performance.now() - started);
  return saved;
}

async function playAndRestart(tab, name, restart) {
  const read = () => tab.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
  const positionAndScore = async () => {
    const frame = await read();
    return (
      frame && {
        x: Math.round(frame.player.position[0] * 100),
        z: Math.round(frame.player.position[2] * 100),
        score: frame.gameScore,
        status: frame.status,
      }
    );
  };
  const start = { x: 0, z: 0, score: 0, status: "playing" };
  await expect.poll(positionAndScore).toEqual(start);
  await tab.waitForTimeout(350);
  assert.deepEqual(await positionAndScore(), start);
  await tab.keyboard.press("ArrowRight", { delay: 70 });
  await tab.waitForTimeout(300);
  assert.deepEqual(await positionAndScore(), start);
  for (const [input, x, z, status] of [
    ["ArrowUp", 0, -160, "playing"],
    ["ArrowRight", 160, -160, "playing"],
    ["ArrowRight", 320, -160, "playing"],
    ["ArrowDown", 320, 0, "won"],
  ]) {
    await tab.keyboard.press(input, { delay: 80 });
    await expect
      .poll(positionAndScore, { timeout: 10_000 })
      .toEqual({ x, z, score: 5, status });
  }
  await tab.screenshot({ path: join(output, `${name}-win.png`) });
  await tab.getByRole("button", { name: restart }).click();
  await expect.poll(positionAndScore).toEqual(start);
  return { win: true, score: 5, restartScore: 0, directEastBlocked: true };
}

try {
  if (!free) {
    try {
      key = parseEnv(
        await readFile(process.env.ORBSIE_LIVE_ENV_FILE, "utf8"),
      ).OPENROUTER_API_KEY_FREE?.trim();
    } catch {
      throw new Blocked("authorized-credential-unavailable");
    }
    if (!key || key.length < 10 || /redacted|^\*+$/i.test(key))
      throw new Blocked("authorized-credential-unavailable");
    keyDigest = digest(key);
  }

  report.stage = "server-preflight";
  if (process.env.ORBSIE_LIVE_AUTOMATION_COOKIES) {
    automationCookies = JSON.parse(
      await readFile(process.env.ORBSIE_LIVE_AUTOMATION_COOKIES, "utf8"),
    );
    assert(
      free &&
        Array.isArray(automationCookies) &&
        automationCookies.length === 1 &&
        automationCookies.every(
          (cookie) =>
            cookie.name === "_vercel_jwt" &&
            cookie.domain === app.hostname &&
            cookie.path === "/" &&
            cookie.secure === true &&
            /^[A-Za-z0-9_.-]+$/.test(cookie.value),
        ),
      "Automation access must be the Vercel cookie for this exact acceptance origin.",
    );
    report.protectedAccess = "vercel-automation-cookie";
  }
  let config;
  try {
    const response = await fetch(new URL("/api/config", app), {
      redirect: "error",
      ...(automationCookies.length
        ? {
            headers: {
              Cookie: automationCookies
                .map(({ name, value }) => `${name}=${value}`)
                .join("; "),
            },
          }
        : {}),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) config = await response.json();
  } catch {
    throw new Blocked("acceptance-configuration-unavailable");
  }
  if (
    config?.generationMaxTokens !== 4096 ||
    config.authoringReview !== false ||
    config.generationContinuations !== false ||
    (free &&
      (config.freeGenerationModel !== model ||
        config.freeGenerationReasoningEffort !== "low"))
  )
    throw new Blocked("acceptance-server-budget-not-confirmed");
  report.serverBudget = {
    outputCap: 4096,
    authoringReview: false,
    generationContinuations: false,
    reasoningEffort: config.freeGenerationReasoningEffort,
  };

  report.stage = "launch";
  browser = await chromium.launch({
    args: [
      "--no-sandbox",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  const context = await browser.newContext({
    acceptDownloads: true,
    reducedMotion: "reduce",
    serviceWorkers: "block",
    viewport: { width: 1280, height: 840 },
  });
  if (automationCookies.length) await context.addCookies(automationCookies);
  if (free) {
    report.stage = "sponsored-preflight";
    let trial;
    try {
      const response = await context.request.get(
        new URL("/api/trial", app).href,
        {
          maxRedirects: 0,
          maxRetries: 0,
          timeout: 10_000,
        },
      );
      if (response.ok()) trial = await response.json();
    } catch {
      throw new Blocked("sponsored-provider-unavailable");
    }
    if (
      trial?.enabled !== true ||
      !Number.isSafeInteger(trial.remaining) ||
      trial.remaining < report.maxGenerationRequests
    )
      throw new Blocked("sponsored-provider-or-allowance-unavailable");
    if (trial.model !== undefined && trial.model !== model)
      throw new Blocked("sponsored-provider-model-mismatch");
    report.sponsored = {
      model: config.freeGenerationModel,
      remainingBefore: trial.remaining,
    };
  }

  const enableObservation = () => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
  };
  await context.addInitScript(enableObservation);
  await context.addInitScript(
    ({ generateURL }) => {
      window.__ORBSIE_ACCEPTANCE_STREAMS__ = [];
      const original = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await original(input, init);
        const url = new URL(
          typeof input === "string" || input instanceof URL
            ? String(input)
            : input.url,
          location.href,
        ).href;
        if (
          url === generateURL &&
          (init?.method ??
            (input instanceof Request ? input.method : "GET")) === "POST"
        ) {
          const captured = { text: "", done: false, interrupted: false };
          window.__ORBSIE_ACCEPTANCE_STREAMS__.push(captured);
          const reader = response.clone().body?.getReader();
          void (async () => {
            let bytes = 0;
            const decoder = new TextDecoder();
            try {
              while (reader) {
                const next = await reader.read();
                if (next.done) break;
                bytes += next.value.byteLength;
                if (bytes > 1024 * 1024) {
                  await reader.cancel();
                  break;
                }
                captured.text += decoder.decode(next.value, { stream: true });
              }
              captured.text += decoder.decode();
            } catch {
              captured.interrupted = true;
            } finally {
              captured.done = true;
            }
          })();
        }
        return response;
      };
    },
    { generateURL },
  );
  await context.route("**/api/generate**", async (route) => {
    const request = route.request();
    let body;
    try {
      body = request.postDataJSON();
    } catch {
      // Invalid input gets the same closed admission decision below.
    }
    if (
      request.url() !== generateURL ||
      request.method() !== "POST" ||
      !expectedRequest ||
      report.requests.length >= report.maxGenerationRequests ||
      !body ||
      body.prompt !== expectedRequest.text ||
      (body.selected ?? undefined) !== expectedRequest.selected ||
      body.authoringReview !== false ||
      (free
        ? body.provider !== "free" || body.model !== "" || body.key !== ""
        : body.provider !== "openrouter" ||
          body.model !== model ||
          body.key !== key)
    ) {
      report.blockedGenerationRequests++;
      expectedRequest?.reject(
        Error("A generation request failed harness admission."),
      );
      expectedRequest = undefined;
      return route.abort();
    }
    const { label, selected } = expectedRequest;
    expectedRequest = undefined;
    report.requests.push({
      number: report.requests.length + 1,
      label,
      selected,
      startedAt: new Date().toISOString(),
    });
    await saveReport();
    return route.continue();
  });
  page = await context.newPage();
  page.on("pageerror", () => report.errors.push("editor-runtime-error"));
  await page.goto(app.href);
  assert.equal(new URL(page.url()).origin, app.origin);
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout: 30_000,
  });

  if (!free) {
    report.stage = "connection-catalog";
    await page
      .getByRole("button", { name: "Connections", exact: true })
      .click();
    await page.locator("details.advanced-models summary").click();
    await page.getByPlaceholder("Search models").fill(model);
    await page.locator(`[data-model-id="${model}"]`).click();
    report.stage = "connection-credential";
    const input = page.getByLabel("API key", { exact: true });
    await input.fill(key);
    await page
      .getByRole("button", { name: "Continue with this connection" })
      .click();
    await expect(input).toBeHidden();
  }
  safeToCapture = true;

  const created = await submit("create", prompt, "Create");
  const [gear, ...duplicates] = created.entities.filter(
    ({ label }) => label.trim().toLowerCase() === targetLabel.toLowerCase(),
  );
  assert(
    created.game && gear?.geometry && !duplicates.length,
    "Expected a playable scene with one named gear.",
  );
  assert.notEqual(gear.color.toLowerCase(), targetColor);
  report.gearId = gear.id;
  await page.screenshot({ path: join(output, "editor-created.png") });

  report.stage = "baseline-play";
  await page.getByRole("button", { name: "Play", exact: true }).click();
  report.baselinePlay = await playAndRestart(
    page,
    "editor-baseline",
    /^Restart game$/,
  );
  await page.getByRole("button", { name: "Edit", exact: true }).click();

  let edited = created;
  if (!createOnly) {
    report.stage = "select-gear";
    await page
      .getByRole("button", { name: "Show objects", exact: true })
      .click();
    await page
      .locator("#object-finder")
      .getByRole("button", { name: /^Decorative Gear\b/i })
      .click();
    await expect(page.locator(".selection-chip")).toContainText(targetLabel, {
      ignoreCase: true,
    });
    edited = await submit(
      "recolor",
      editPrompt,
      "Change this",
      gear.id,
      created.revision,
    );
    const updated = edited.entities.find(({ id }) => id === gear.id);
    assert.equal(updated?.color.toLowerCase(), targetColor);
    assert.equal(updated.geometry?.tint?.toLowerCase(), targetColor);
    assert.deepEqual(withoutAppearance(updated), withoutAppearance(gear));
    const untouched = (project) => ({
      ...scene(project),
      entities: scene(project).entities.filter(({ id }) => id !== gear.id),
    });
    assert.deepEqual(untouched(edited), untouched(created));
    report.scopedMaterialOnly = true;
    report.gameSha256 = digest(JSON.stringify(created.game));
    await page.screenshot({ path: join(output, "editor-recolored.png") });

    report.stage = "history";
    await page
      .getByRole("button", { name: "Undo last change", exact: true })
      .click();
    await waitForScene(created);
    await page
      .getByRole("button", { name: "Redo last change", exact: true })
      .click();
    await waitForScene(edited);
    report.undoRedo = true;
  } else report.followUp = "not-run-creation-only-budget";

  report.stage = "reload";
  const session = new URL(page.url()).searchParams.get("session");
  assert(session);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Show objects", exact: true }),
  ).toBeVisible();
  assert.equal(new URL(page.url()).searchParams.get("session"), session);
  const reopened = await waitForScene(edited);
  report.reload = true;
  await page.screenshot({ path: join(output, "editor-reloaded.png") });
  report.stage = "edited-play";
  await page.getByRole("button", { name: "Play", exact: true }).click();
  report.editedPlay = await playAndRestart(
    page,
    "editor-edited",
    /^Restart game$/,
  );

  report.stage = "export";
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /^Download your world/ }).click(),
  ]);
  const bytes = await readFile(await download.path());
  const files = unzipSync(bytes);
  if (key)
    assert(
      Object.values(files).every((value) => !Buffer.from(value).includes(key)),
    );
  const project = JSON.parse(strFromU8(files["project.json"]));
  assert.deepEqual(scene(project), scene(reopened));
  assert.equal(project.revision, reopened.revision);
  await writeFile(join(output, "world.zip"), bytes, { mode: 0o600 });
  report.export = {
    projectId: project.id,
    revision: project.revision,
    entities: project.entities.length,
    sha256: digest(bytes),
  };

  server = createServer((request, response) => {
    const filename =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    const file = Object.hasOwn(files, filename) ? files[filename] : undefined;
    if (!file) return response.writeHead(404).end();
    response.setHeader(
      "Content-Type",
      {
        js: "text/javascript",
        css: "text/css",
        html: "text/html",
        json: "application/json",
        wasm: "application/wasm",
        glb: "model/gltf-binary",
        png: "image/png",
      }[filename.split(".").pop()] ?? "application/octet-stream",
    );
    response.end(file);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  report.stage = "independent-player";
  const playerOrigin = `http://127.0.0.1:${server.address().port}`;
  const standalone = await browser.newContext({
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  await standalone.addInitScript(enableObservation);
  let external = 0;
  await standalone.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === playerOrigin)
      return route.continue();
    external++;
    return route.abort();
  });
  const player = await standalone.newPage();
  player.on("pageerror", () => report.errors.push("standalone-runtime-error"));
  await player.goto(playerOrigin);
  await expect(player.locator("main[data-ready=true]")).toBeVisible({
    timeout: 30_000,
  });
  // Players since wave 7 open on a start card; Play starts the game.
  await startStandalonePlay(player, { card: "auto" });
  report.standalonePlay = await playAndRestart(
    player,
    "standalone",
    /Restart$/,
  );
  assert.equal(external, 0);
  assert.deepEqual(report.errors, []);
  assert.equal(report.requests.length, report.maxGenerationRequests);
  assert.equal(report.blockedGenerationRequests, 0);
  report.status = "passed";
  report.stage = "complete";
} catch (error) {
  report.status = error instanceof Blocked ? "blocked" : "failed";
  report.failure =
    error instanceof Blocked ? error.message : `${report.stage}-failed`;
  if (safeToCapture && page && report.status === "failed")
    await page
      .screenshot({ path: join(output, "failure.png") })
      .catch(() => {});
  process.exitCode = error instanceof Blocked ? 2 : 1;
} finally {
  try {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
  } finally {
    await saveReport();
    console.log(
      JSON.stringify({
        status: report.status,
        stage: report.stage,
        requests: report.requests.length,
        failure: report.failure,
      }),
    );
  }
}
