// Opt-in live browser evidence for a separate, capped Vercel deployment.
import { isDeepStrictEqual } from "node:util";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
import {
  confirmedLiveConfig,
  creationCases,
  edits,
  liveConfig,
  maxRequests,
  openLiveLedger,
  requestMatchesCase,
} from "./lib/game-delight-live-budget.mjs";

const output = process.argv[2];
const ledgerPath = process.env.ORBSIE_DELIGHT_LEDGER;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const diagnosticKey = "orbsie-generation-diagnostics-v1";
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
let app;
try {
  app = new URL(process.env.TEST_URL);
} catch {
  // The invocation gate below handles missing or malformed origins.
}
if (
  process.env.ORBSIE_LIVE_E2E !== "1" ||
  process.argv.length !== 3 ||
  !output ||
  !ledgerPath ||
  !isAbsolute(ledgerPath) ||
  app?.protocol !== "https:" ||
  !app.hostname.endsWith(".vercel.app") ||
  app.href !== app.origin + "/"
) {
  console.error(
    "Set ORBSIE_LIVE_E2E=1, TEST_URL to the isolated Vercel HTTPS origin, and ORBSIE_DELIGHT_LEDGER to a new absolute ledger path. Pass a new evidence directory.",
  );
  process.exit(2);
}

const generateURL = new URL("/api/generate", app).href;
const report = {
  evidence: "direct-openai-live-browser",
  harnessSource: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  appOrigin: app.origin,
  maxRequests,
  maxCreationRequests: creationCases.length,
  maxFollowUpRequests: Object.keys(edits).length,
  budget: liveConfig,
  prompts: [...creationCases, ...Object.values(edits)],
  results: [],
  reservedRequests: [],
  blockedRequests: 0,
  status: "running",
  stage: "initialize",
};
let ledger,
  browser,
  expected,
  runBlocked = false;
await mkdir(output, { mode: 0o700 });
const save = () =>
  writeFile(
    join(output, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
    { mode: 0o600 },
  );
const writeJSON = (file, value) =>
  writeFile(join(output, file), JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
  });
const digest = (value) => createHash("sha256").update(value).digest("hex");
const readProject = async (page) => (await storageSnapshot(page)).project;
const scopeScene = ({
  revision,
  messages,
  authoring,
  surfaceMaterialIndex,
  ...scene
}) => JSON.parse(JSON.stringify(scene));

class Halt extends Error {}

async function openContext() {
  const context = await browser.newContext({
    serviceWorkers: "block",
    acceptDownloads: true,
    reducedMotion: "reduce",
    viewport: { width: 1280, height: 840 },
  });
  if (bypass) {
    await context.request.get(new URL("/api/config", app).href, {
      headers: {
        "x-vercel-protection-bypass": bypass,
        "x-vercel-set-bypass-cookie": "true",
      },
      maxRedirects: 0,
      maxRetries: 0,
      timeout: 10_000,
    });
  }
  const configResponse = await context.request.get(
    new URL("/api/config", app).href,
    {
      maxRedirects: 0,
      maxRetries: 0,
      timeout: 10_000,
    },
  );
  const config = configResponse.ok() ? await configResponse.json() : null;
  if (!confirmedLiveConfig(config)) throw new Halt("staging-config-mismatch");
  report.configConfirmed = true;
  report.authoringSupport = {
    plan: config.authoringPlan === true,
    checkpoints: config.authoringCheckpoints === true,
  };
  const trialResponse = await context.request.get(
    new URL("/api/trial", app).href,
    {
      maxRedirects: 0,
      maxRetries: 0,
      timeout: 10_000,
    },
  );
  if (!trialResponse.ok()) throw new Halt("sponsored-preflight-failed");
  const trial = await trialResponse.json();
  const minimum = report.results.length === 0 ? maxRequests : 1;
  if (
    trial.enabled !== true ||
    !Number.isSafeInteger(trial.remaining) ||
    trial.remaining < minimum
  )
    throw new Halt("sponsored-capacity-unavailable");
  report.sponsoredRemainingBefore ??= trial.remaining;

  await context.addInitScript(
    ({ generateURL }) => {
      window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
      const requestFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input),
          location.href,
        );
        return requestFetch(
          input,
          url.href === generateURL ? { ...init, redirect: "error" } : init,
        );
      };
    },
    { generateURL },
  );
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const generationPath =
      /^\/api\/(?:generate|chatgpt\/(?:generate|review)|review)(?:\/|$)/i.test(
        url.pathname,
      );
    if (!generationPath) {
      if (url.origin !== app.origin) return route.abort();
      // These asset loaders may omit the cookie. Send the automation header
      // to this origin only and refuse redirects before releasing the response.
      if (
        bypass &&
        request.method() === "GET" &&
        /^\/(?:assets|models|materials|player|modeling|api\/generated-models)(?:\/|$)/.test(
          url.pathname,
        )
      ) {
        try {
          const response = await route.fetch({
            headers: {
              ...request.headers(),
              "x-vercel-protection-bypass": bypass,
            },
            maxRedirects: 0,
            maxRetries: 0,
            timeout: 15_000,
          });
          try {
            if (response.status() >= 300 && response.status() < 400)
              return await route.abort();
            return await route.fulfill({ response });
          } finally {
            await response.dispose();
          }
        } catch {
          return route.abort().catch(() => {});
        }
      }
      return route.continue();
    }
    let body;
    try {
      body = request.postDataJSON();
    } catch {}
    const armed = expected;
    const runId = request.headers()["x-orbsie-client-run-id"];
    if (
      request.url() !== generateURL ||
      request.method() !== "POST" ||
      !armed ||
      armed.context !== context ||
      runBlocked ||
      !uuid.test(runId ?? "") ||
      !requestMatchesCase(body, armed.planned, armed)
    ) {
      report.blockedRequests++;
      runBlocked = true;
      armed?.reject(new Halt("unapproved-generation-request"));
      return route.abort();
    }

    expected = undefined;
    try {
      const reservation = await ledger.reserve(armed.planned);
      const entry = { ...reservation, runId, projectId: body.project.id };
      armed.result.request = entry;
      report.reservedRequests.push(entry);
      // The permitted browser fetch explicitly rejects redirects.
      return await route.continue(
        bypass
          ? {
              headers: {
                ...request.headers(),
                "x-vercel-protection-bypass": bypass,
              },
            }
          : undefined,
      );
    } catch {
      runBlocked = true;
      armed.reject(new Halt("generation-admission-interrupted"));
      await route.abort().catch(() => {});
    }
  });
  return context;
}

function terminalFor(page, runId) {
  return page.evaluate(
    ({ diagnosticKey, runId }) => {
      try {
        const entries = JSON.parse(
          localStorage.getItem(diagnosticKey) ?? "{}",
        ).entries;
        return (
          entries?.find(
            (entry) =>
              entry.kind === "generation" &&
              entry.runId === runId &&
              entry.terminal,
          ) ?? null
        );
      } catch {
        return null;
      }
    },
    { diagnosticKey, runId },
  );
}

function authoringEvidence(project) {
  const contract = project.authoring;
  if (!contract) return { status: "no-saved-plan" };
  const { plan, progress } = contract;
  const current =
    progress?.projectId === project.id &&
    progress.revision === project.revision;
  const statuses = new Map(
    current
      ? progress.results.map(({ requirementId, status }) => [
          requirementId,
          status,
        ])
      : [],
  );
  return {
    intent: plan.intent,
    status: current ? progress.status : "no-proof-at-saved-revision",
    proofRevision: progress?.revision,
    outstandingRequirementIds: plan.requirements.flatMap(({ id, optional }) =>
      !optional && statuses.get(id) !== "verified" ? [id] : [],
    ),
    gameplay: plan.requirements.flatMap(({ id, kind }) =>
      kind === "gameplay"
        ? [{ id, status: statuses.get(id) ?? "unverified" }]
        : [],
    ),
  };
}

async function capture(page, result, project) {
  if (project?.entities.length) {
    if (bypass && JSON.stringify(project).includes(bypass))
      throw new Halt("automation-secret-in-scene");
    result.sceneFile = `${result.id}-scene.json`;
    result.revision = project.revision;
    result.entityCount = project.entities.length;
    result.editableRecipes = project.entities.filter(
      (entity) => entity.geometry?.job?.recipe,
    ).length;
    result.game = Boolean(project.game);
    result.authoring = authoringEvidence(project);
    await writeJSON(result.sceneFile, project);
  }
  result.sessionId = new URL(page.url()).searchParams.get("session");
  result.screenshot = `${result.id}-editor.png`;
  await page
    .screenshot({ path: join(output, result.screenshot), timeout: 8000 })
    .catch(() => {
      delete result.screenshot;
    });
}

async function submit(sample, planned, { selectedId } = {}) {
  if (runBlocked) throw new Halt("generation-disabled-after-violation");
  const { page, context } = sample;
  const previous = sample.project;
  const result = { id: planned.id, kind: planned.kind, status: "pending" };
  report.results.push(result);
  report.stage = planned.id;
  const start = performance.now();
  let committed = false;
  try {
    await page.locator("#prompt").fill(planned.prompt);
    const interrupted = Promise.withResolvers();
    expected = {
      context,
      result,
      planned,
      selectedId,
      projectId: previous?.id,
      reject: interrupted.reject,
    };
    const [response] = await Promise.all([
      Promise.race([
        interrupted.promise,
        page.waitForResponse(
          (response) =>
            response.url() === generateURL &&
            response.request().method() === "POST",
          { timeout: 305_000 },
        ),
      ]),
      page
        .getByRole("button", {
          name: previous ? /^(?:Change this|Send)$/ : "Create",
          exact: true,
        })
        .click(),
    ]);
    if (!result.request) throw new Halt("missing-generation-reservation");
    result.httpStatus = response.status();
    result.headersMs = Math.round(performance.now() - start);
    const requestId = response.headers()["x-orbsie-request-id"];
    if (uuid.test(requestId ?? "")) result.request.requestId = requestId;
    let terminal;
    await expect
      .poll(
        async () => {
          terminal = await terminalFor(page, result.request.runId);
          return terminal?.terminal?.reason;
        },
        {
          timeout: response.ok() ? 310_000 : 20_000,
          intervals: [250, 500, 1000],
        },
      )
      .toBeTruthy();
    result.diagnostic = terminal;
    result.transportTerminal = terminal.terminal.reason;
    committed = response.ok() && result.transportTerminal === "completed";
    result.status = committed ? "scene-captured" : "failed";
    result.elapsedMs = Math.round(performance.now() - start);
    if (committed) {
      await expect
        .poll(async () => (await readProject(page))?.revision ?? -1, {
          timeout: 25_000,
        })
        .toBeGreaterThan(previous?.revision ?? 0);
    }
  } catch (error) {
    if (error instanceof Halt) throw error;
    result.status = "failed";
    result.failure = result.request
      ? "terminal-or-save-missing"
      : "submission-not-observed";
  } finally {
    expected = undefined;
    result.elapsedMs ??= Math.round(performance.now() - start);
    if (result.request && !result.diagnostic)
      result.diagnostic = await terminalFor(page, result.request.runId).catch(
        () => null,
      );
    const saved = await readProject(page).catch(() => null);
    if (
      committed &&
      result.status === "scene-captured" &&
      saved?.revision > (previous?.revision ?? 0)
    )
      sample.project = saved;
    await capture(page, result, saved);
    await save();
  }
  return result;
}

const gameplayFrame = (page) =>
  page.evaluate(() => {
    const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
    return (
      frame && {
        renderer: frame.renderer,
        playing: frame.playing,
        revision: frame.revision,
        player: frame.player,
        contacts: frame.contacts,
        platformContactCounts: frame.platformContactCounts,
        bounceContactCounts: frame.bounceContactCounts,
        collected: frame.collected,
        score: frame.gameScore,
        modules: frame.modules,
        status: frame.status,
        reset: frame.reset,
      }
    );
  });

const keyFor = {
  up: "ArrowUp",
  right: "ArrowRight",
  down: "ArrowDown",
  left: "ArrowLeft",
  jump: "Space",
};

async function witnessPlay(page, project, result) {
  const play = page.getByRole("button", {
    name: /^Play(?: first section| newer version)?$/,
  });
  await play.click({ timeout: 9000 });
  try {
    await expect
      .poll(async () => (await gameplayFrame(page))?.playing, { timeout: 9000 })
      .toBe(true);
    const initial = await gameplayFrame(page);
    await page.waitForTimeout(250);
    const neutral = await gameplayFrame(page);
    const gameplayRequirements =
      project.authoring?.plan.requirements.filter(
        ({ kind }) => kind === "gameplay",
      ) ?? [];
    const candidates = gameplayRequirements.flatMap(
      ({ verification, playtest }) => [
        ...(verification?.cases ?? []).flatMap(({ segments, checks }) =>
          segments &&
          checks.some(
            ({ type, outcome }) => type === "outcome" && outcome === "won",
          )
            ? [segments]
            : [],
        ),
        ...(playtest?.expected === "won" ? [playtest.segments] : []),
      ],
    );
    const segments = candidates.find(
      (sequence) =>
        sequence.length > 0 && sequence.every(({ click }) => !click),
    );
    const probe = segments ?? [
      { held: ["up"], frames: 24 },
      { held: ["right"], frames: 24 },
      { held: ["down"], frames: 24 },
      { held: ["left"], frames: 24 },
      { held: ["jump"], frames: 16 },
    ];
    const input = [];
    for (const { held, frames } of probe.slice(0, 36)) {
      const keys = held.map((action) => keyFor[action]).filter(Boolean);
      for (const key of keys) await page.keyboard.down(key);
      try {
        await page.waitForTimeout(Math.round((frames * 1000) / 60));
      } finally {
        for (const key of keys) await page.keyboard.up(key);
      }
      const frame = await gameplayFrame(page);
      input.push({ keys, frames, frame });
      if (frame?.status === "won" || frame?.status === "lost") break;
    }
    const restart = page.getByRole("button", {
      name: "Restart game",
      exact: true,
    });
    const beforeRestart = await gameplayFrame(page);
    await page.screenshot({
      path: join(output, `${result.id}-play.png`),
      timeout: 8000,
    });
    await restart.click({ timeout: 5000 });
    await expect
      .poll(async () => (await gameplayFrame(page))?.reset)
      .toBeGreaterThan(beforeRestart.reset);
    result.playback = {
      source: segments
        ? "authored-keyboard-sequence"
        : "independent-movement-probe",
      initial,
      neutral,
      input,
      beforeRestart,
      outcomeFromKeyboard:
        neutral.status === "playing" &&
        ["won", "lost"].includes(beforeRestart.status)
          ? beforeRestart.status
          : undefined,
      restarted: await gameplayFrame(page),
      movementObserved: input.some(({ frame }) =>
        frame?.player.position.some(
          (coordinate, i) =>
            Math.abs(coordinate - neutral.player.position[i]) > 0.05,
        ),
      ),
    };
  } finally {
    await page
      .getByRole("button", { name: "Edit", exact: true })
      .click({ timeout: 5000 })
      .catch(() => {});
  }
}

async function witnessExport(page, project, result) {
  await page
    .getByRole("button", { name: "Share Orb", exact: true })
    .click({ timeout: 8000 });
  try {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30_000 }),
      page
        .getByRole("button", { name: /^Download your world/ })
        .click({ timeout: 8000 }),
    ]);
    const zip = await readFile(await download.path());
    const files = unzipSync(zip);
    const exported = JSON.parse(strFromU8(files["project.json"]));
    if (
      bypass &&
      Object.values(files).some((file) => Buffer.from(file).includes(bypass))
    )
      throw new Halt("automation-secret-in-export");
    const matches =
      exported.revision === project.revision &&
      isDeepStrictEqual(scopeScene(exported), scopeScene(project));
    const archive = `${result.id}-world.zip`;
    await writeFile(join(output, archive), zip, { mode: 0o600 });
    result.export = {
      archive,
      matches,
      sha256: digest(zip),
      standaloneIncluded: Boolean(files["index.html"] && files["runtime.js"]),
    };
  } finally {
    await page
      .getByRole("button", { name: "Close dialog", exact: true })
      .click({ timeout: 4000 })
      .catch(() => {});
  }
}

async function witness(sample, result, { reload = true } = {}) {
  const { page, project } = sample;
  if (!project || result.status !== "scene-captured") return;
  if (reload && result.sessionId) {
    try {
      await page.reload({ timeout: 20_000 });
      await expect(
        page.getByRole("button", { name: "Show objects", exact: true }),
      ).toBeVisible({ timeout: 20_000 });
      const reopened = await readProject(page);
      result.reload = Boolean(
        reopened &&
        reopened.revision === project.revision &&
        isDeepStrictEqual(scopeScene(reopened), scopeScene(project)),
      );
    } catch {
      result.reload = false;
    }
  }
  if (project.game) {
    try {
      await witnessPlay(page, project, result);
    } catch {
      result.playback ??= { status: "probe-incomplete" };
    }
  }
  try {
    await witnessExport(page, project, result);
  } catch (error) {
    if (error instanceof Halt) throw error;
    result.export = { status: "export-incomplete" };
  }
  await save();
}

function withoutAppearance(entity) {
  const { color, materialRole, surface, surfaceDecal, geometry, ...rest } =
    entity;
  if (!geometry) return rest;
  const { tint, material, materialSlots, surfaceOverrides, ...shape } =
    geometry;
  return { ...rest, geometry: shape };
}

function editEvidence(before, after, target) {
  if (!after || before.revision >= after.revision)
    return { scopePreserved: false };
  if (target) {
    const targetBefore = before.entities.find(({ id }) => id === target);
    const targetAfter = after.entities.find(({ id }) => id === target);
    const unrelated = (project) => ({
      ...scopeScene(project),
      entities: project.entities.filter(({ id }) => id !== target),
    });
    return {
      target,
      targetShapePreserved: Boolean(
        targetAfter &&
        isDeepStrictEqual(
          withoutAppearance(targetBefore),
          withoutAppearance(targetAfter),
        ),
      ),
      targetHasTeal: Boolean(
        targetAfter &&
        JSON.stringify(targetAfter).toLowerCase().includes("#00bfa6"),
      ),
      scopePreserved: isDeepStrictEqual(unrelated(before), unrelated(after)),
    };
  }
  const withoutStep = (project) => {
    const { stepSeconds, ...controller } = project.game?.controller ?? {};
    return { ...scopeScene(project), game: { ...project.game, controller } };
  };
  return {
    beforeStepSeconds: before.game.controller.stepSeconds,
    afterStepSeconds: after.game?.controller?.stepSeconds,
    scopePreserved: isDeepStrictEqual(withoutStep(before), withoutStep(after)),
  };
}

try {
  ledger = await openLiveLedger(ledgerPath);
  report.stage = "browser-preflight";
  browser = await chromium.launch({
    args: [
      "--no-sandbox",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  let modelSample, gameSample;
  for (const planned of creationCases) {
    const context = await openContext();
    const page = await context.newPage();
    const sample = { context, page };
    await page.goto(app.href, { timeout: 30_000 });
    if (new URL(page.url()).origin !== app.origin)
      throw new Halt("wrong-editor-origin");
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible({ timeout: 35_000 });
    const result = await submit(sample, planned);
    await witness(sample, result);
    if (result.status === "scene-captured" && sample.project) {
      if (
        planned.kind === "model" &&
        !sample.project.game &&
        sample.project.entities.some(
          ({ label, geometry }) =>
            /lantern|lamp|glass/i.test(label) && geometry,
        )
      ) {
        modelSample = sample;
      } else if (
        !gameSample &&
        planned.kind === "game" &&
        sample.project.game?.controller?.type === "grid" &&
        sample.project.game.controller.stepSeconds !== 0.22
      ) {
        gameSample = sample;
      }
    }
    if (sample !== modelSample && sample !== gameSample) await context.close();
  }

  for (const [planned, sample] of [
    [edits.appearance, modelSample],
    [edits.gameplay, gameSample],
  ]) {
    if (!sample) {
      report.results.push({
        id: planned.id,
        kind: planned.kind,
        status: "skipped",
        failure: "no-eligible-creation",
      });
      continue;
    }
    const before = sample.project;
    let selectedId;
    if (planned.kind === "appearance") {
      const target = before.entities.find(
        ({ label, geometry }) => /lantern|lamp|glass/i.test(label) && geometry,
      );
      await sample.page
        .getByRole("button", { name: "Show objects", exact: true })
        .click();
      const item = sample.page.locator("#object-finder").getByRole("button", {
        name: new RegExp(
          `^${target.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:[\\s,]|$)`,
          "i",
        ),
      });
      if ((await item.count()) !== 1) {
        report.results.push({
          id: planned.id,
          kind: planned.kind,
          status: "skipped",
          failure: "ambiguous-lantern-selection",
        });
        continue;
      }
      await item.click();
      selectedId = target.id;
    }
    const result = await submit(sample, planned, { selectedId });
    result.edit = editEvidence(before, sample.project, selectedId);
    await witness(sample, result);
  }
  if (runBlocked) throw new Halt("unapproved-generation-request");
  report.status = report.results.every(
    ({ status }) => status === "scene-captured",
  )
    ? "captured"
    : "incomplete";
  report.stage = "finished";
  if (report.status === "incomplete") process.exitCode = 1;
} catch (error) {
  report.status = "halted";
  report.failure =
    error instanceof Halt ? error.message : `${report.stage}-failed`;
  process.exitCode = 2;
} finally {
  await browser?.close().catch(() => {});
  await ledger?.close().catch(() => {});
  await save();
  console.log(
    JSON.stringify({
      status: report.status,
      requests: report.reservedRequests.length,
      blockedRequests: report.blockedRequests,
      failure: report.failure,
    }),
  );
}
