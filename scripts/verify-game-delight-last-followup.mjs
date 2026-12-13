// This harness is only for the remaining sponsored slot in the December 13 benchmark.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readFile,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
import {
  confirmedLiveConfig,
  creationCases,
  edits,
  liveConfig,
  maxRequests,
} from "./lib/game-delight-live-budget.mjs";

const runDirectory = "/tmp/orbsie-delight-live-20261213";
const ledgerPath = join(runDirectory, "ledger.jsonl");
const lockPath = `${ledgerPath}.lock`;
const output = join(runDirectory, "last-followup");
const originalId = "clockwork-theatre";
const archiveName = `${originalId}-world.zip`;
const prompt =
  "Change only the game's beat-on rule so its beatEnd countdown lasts 2.4 seconds instead of 1.2 seconds. Preserve every other rule, control, object, material and transform.";
const diagnosticKey = "orbsie-generation-diagnostics-v1";
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = (value) => createHash("sha256").update(value).digest("hex");

let app;
try {
  app = new URL(process.env.TEST_URL);
} catch {
  // The invocation gate below reports invalid origins.
}
if (
  process.env.ORBSIE_LIVE_E2E !== "1" ||
  process.argv.length !== 2 ||
  app?.protocol !== "https:" ||
  !app.hostname.endsWith(".vercel.app") ||
  app.href !== `${app.origin}/` ||
  app.username ||
  app.password
) {
  console.error(
    "Set ORBSIE_LIVE_E2E=1 and TEST_URL to the original isolated Vercel HTTPS origin. Run this script without arguments.",
  );
  process.exit(2);
}

const generateURL = new URL("/api/generate", app).href;
const report = {
  evidence: "direct-openai-live-gameplay-followup",
  harnessSource: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  appOrigin: app.origin,
  budget: liveConfig,
  prompt,
  plannedSlot: 8,
  stage: "ledger-preflight",
  blockedGenerationRequests: 0,
  status: "running",
};

class Halt extends Error {}
function requireCondition(condition, reason) {
  if (!condition) throw new Halt(reason);
}
const normalized = (value) => JSON.parse(JSON.stringify(value));
function sceneOf(project) {
  const { id, revision, messages, authoring, ...scene } = normalized(project);
  return scene;
}
function beatEndAction(project) {
  const rules = project?.game?.rules?.filter(({ id }) => id === "beat-on");
  if (rules?.length !== 1 || !Array.isArray(rules[0].actions)) return;
  const actions = rules[0].actions.filter(
    ({ type, name }) => type === "start_countdown" && name === "beatEnd",
  );
  return actions.length === 1 ? actions[0] : undefined;
}
function recordJSON(filename, payload) {
  const data = JSON.stringify(payload, null, 2) + "\n";
  requireCondition(
    !bypass || !data.includes(bypass),
    "automation-secret-in-evidence",
  );
  return writeFile(join(output, filename), data, { mode: 0o600 });
}

function validateOriginalRun(bytes, priorReport) {
  const expected = [...creationCases, edits.appearance];
  const lines = bytes.toString("utf8").split("\n");
  requireCondition(
    lines.pop() === "" && lines.length === 7 && maxRequests === 8,
    "ledger-must-have-seven-reservations",
  );
  const ledger = lines.map((line) => JSON.parse(line));
  requireCondition(
    ledger.every(
      ({ number, id, kind, startedAt }, index) =>
        number === index + 1 &&
        id === expected[index].id &&
        kind === expected[index].kind &&
        typeof startedAt === "string" &&
        Number.isFinite(Date.parse(startedAt)),
    ),
    "unexpected-original-ledger",
  );
  const requests = priorReport.reservedRequests;
  const skipped = priorReport.results?.find(
    ({ id }) => id === edits.gameplay.id,
  );
  requireCondition(
    priorReport.evidence === "direct-openai-live-browser" &&
      priorReport.stage === "finished" &&
      priorReport.status === "incomplete" &&
      priorReport.appOrigin === app.origin &&
      priorReport.configConfirmed === true &&
      priorReport.maxRequests === maxRequests &&
      priorReport.maxCreationRequests === 6 &&
      priorReport.maxFollowUpRequests === 2 &&
      priorReport.blockedRequests === 0 &&
      confirmedLiveConfig(priorReport.budget) &&
      skipped?.status === "skipped" &&
      skipped.failure === "no-eligible-creation" &&
      skipped.request === undefined &&
      Array.isArray(requests) &&
      requests.length === 7 &&
      priorReport.results.length === 8 &&
      priorReport.results.filter(({ request }) => request).length === 7 &&
      ledger.every(
        (entry, index) =>
          Object.entries(entry).every(
            ([key, value]) => requests[index][key] === value,
          ) &&
          uuid.test(requests[index].runId ?? "") &&
          uuid.test(requests[index].projectId ?? ""),
      ),
    "original-run-is-not-the-finished-seven-slot-run",
  );
  const original = priorReport.results.find(({ id }) => id === originalId);
  const receipt = requests.find(({ id }) => id === originalId);
  requireCondition(
    original?.status === "scene-captured" &&
      original.game === true &&
      original.request?.runId === receipt?.runId &&
      original.request?.projectId === receipt?.projectId &&
      original.export?.archive === archiveName &&
      /^[a-f0-9]{64}$/.test(original.export.sha256),
    "original-clockwork-export-unconfirmed",
  );
  return original;
}

async function terminalFor(page, runId) {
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

let lock,
  ledger,
  initialLedger,
  ledgerStat,
  browser,
  page,
  before,
  expectedRequest,
  outputCreated;
let gateClosed = false;
const reserved = Promise.withResolvers();

async function appendReservation(runId, projectId) {
  const stat = await lstat(ledgerPath);
  const bytes = Buffer.alloc(initialLedger.length);
  const { bytesRead } = await ledger.read(bytes, 0, bytes.length, 0);
  requireCondition(
    stat.dev === ledgerStat.dev &&
      stat.ino === ledgerStat.ino &&
      stat.size === initialLedger.length &&
      bytesRead === initialLedger.length &&
      bytes.equals(initialLedger),
    "ledger-changed-before-reservation",
  );
  const entry = {
    number: 8,
    id: "clockwork-beat-timing",
    kind: "gameplay",
    startedAt: new Date().toISOString(),
    runId,
    projectId,
  };
  await ledger.appendFile(JSON.stringify(entry) + "\n");
  await ledger.sync();
  report.request = entry;
  await recordJSON("report.json", report);
}

async function authorizeRequest(route) {
  const request = route.request();
  const url = new URL(request.url());
  const method = request.method();
  const generationPath =
    /^\/api\/(?:generate|chatgpt\/(?:generate|review)|review)(?:\/|$)/i.test(
      url.pathname,
    );
  if (!generationPath) {
    if (url.origin !== app.origin || (method !== "GET" && method !== "HEAD"))
      return route.abort();
    if (
      bypass &&
      method === "GET" &&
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
  const headers = request.headers();
  const runId = headers["x-orbsie-client-run-id"];
  if (
    gateClosed ||
    !expectedRequest ||
    request.url() !== generateURL ||
    method !== "POST" ||
    request.resourceType() !== "fetch" ||
    request.redirectedFrom() ||
    request.frame() !== page.mainFrame() ||
    !uuid.test(runId ?? "") ||
    headers.authorization ||
    headers["x-orbsie-authoring-profile"] ||
    body?.provider !== "free" ||
    (body.model !== "" && body.model !== undefined) ||
    (body.key !== "" && body.key !== undefined) ||
    body.prompt !== prompt ||
    body.selected !== undefined ||
    body.authoringReview !== false ||
    body.authoringResume !== undefined ||
    body.generationFeedback !== undefined ||
    !isDeepStrictEqual(body.project, expectedRequest)
  ) {
    report.blockedGenerationRequests++;
    gateClosed = true;
    reserved.resolve(false);
    return route.abort();
  }

  // Close the gate synchronously, before the sole persistent allocation can yield.
  gateClosed = true;
  try {
    await appendReservation(runId, body.project.id);
    await route.continue(
      bypass
        ? { headers: { ...headers, "x-vercel-protection-bypass": bypass } }
        : undefined,
    );
    reserved.resolve(true);
  } catch {
    reserved.resolve(false);
    await route.abort().catch(() => {});
  }
}

try {
  lock = await open(lockPath, "wx", 0o600);
  ledger = await open(
    ledgerPath,
    constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW,
  );
  ledgerStat = await ledger.stat();
  requireCondition(
    ledgerStat.isFile() && ledgerStat.size <= 16_384,
    "invalid-ledger-file",
  );
  initialLedger = await ledger.readFile();
  const priorReport = JSON.parse(
    await readFile(join(runDirectory, "evidence", "report.json"), "utf8"),
  );
  const original = validateOriginalRun(initialLedger, priorReport);
  const archive = await readFile(join(runDirectory, "evidence", archiveName));
  requireCondition(
    digest(archive) === original.export.sha256,
    "original-clockwork-archive-hash-mismatch",
  );
  const source = JSON.parse(
    strFromU8(
      unzipSync(archive, { filter: ({ name }) => name === "project.json" })[
        "project.json"
      ],
    ),
  );
  requireCondition(
    source.id === original.request.projectId &&
      source.revision === original.revision &&
      !source.entities.some(
        ({ geometrySourceId }) => geometrySourceId !== undefined,
      ) &&
      beatEndAction(source)?.seconds === 1.2,
    "wrong-clockwork-archive-scene",
  );
  report.source = {
    archive: archiveName,
    sha256: original.export.sha256,
    projectId: source.id,
    revision: source.revision,
  };
  await mkdir(output, { mode: 0o700 });
  outputCreated = true;
  report.stage = "browser-preflight";
  browser = await chromium.launch({
    args: [
      "--no-sandbox",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  const context = await browser.newContext({
    serviceWorkers: "block",
    reducedMotion: "reduce",
    viewport: { width: 1280, height: 840 },
  });
  const requestOptions = { maxRedirects: 0, maxRetries: 0, timeout: 10_000 };
  const configURL = new URL("/api/config", app).href;
  if (bypass) {
    await context.request.get(configURL, {
      ...requestOptions,
      headers: {
        "x-vercel-protection-bypass": bypass,
        "x-vercel-set-bypass-cookie": "true",
      },
    });
  }
  const configResponse = await context.request.get(configURL, requestOptions);
  requireCondition(
    configResponse.ok() && confirmedLiveConfig(await configResponse.json()),
    "staging-config-mismatch",
  );
  const trialResponse = await context.request.get(
    new URL("/api/trial", app).href,
    requestOptions,
  );
  const trial = trialResponse.ok() ? await trialResponse.json() : null;
  requireCondition(
    trial?.enabled === true &&
      Number.isSafeInteger(trial.remaining) &&
      trial.remaining >= 1,
    "sponsored-capacity-unavailable",
  );
  report.configConfirmed = true;
  report.sponsoredRemainingBefore = trial.remaining;

  await context.addInitScript((generateURL) => {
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
  }, generateURL);
  await context.route("**/*", authorizeRequest);
  page = await context.newPage();
  await page.goto(app.href, { timeout: 30_000 });
  requireCondition(
    new URL(page.url()).origin === app.origin,
    "wrong-editor-origin",
  );
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout: 35_000,
  });

  report.stage = "import-clockwork-theatre";
  await page.getByRole("button", { name: "Your worlds", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /^Import an Orb/ }),
  ).toBeVisible();
  await page
    .locator('input[type="file"]')
    .setInputFiles({
      name: archiveName,
      mimeType: "application/zip",
      buffer: archive,
    });
  await expect(
    page.getByRole("heading", { name: source.title, exact: true }),
  ).toBeVisible({ timeout: 25_000 });
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout: 35_000,
  });
  await expect
    .poll(() => new URL(page.url()).searchParams.get("session"), {
      timeout: 10_000,
    })
    .toMatch(/^[a-z]+-[a-z]+-u[a-z0-9]+$/);
  before = normalized((await storageSnapshot(page)).project);
  requireCondition(
    before &&
      uuid.test(before.id) &&
      before.id !== source.id &&
      before.revision === 0 &&
      isDeepStrictEqual(before.messages, []) &&
      isDeepStrictEqual(sceneOf(before), sceneOf(source)),
    "imported-scene-differs-from-original-archive",
  );
  report.importedProject = {
    id: before.id,
    revision: before.revision,
    sessionId: new URL(page.url()).searchParams.get("session"),
  };
  await recordJSON("before-scene.json", before);

  report.stage = "submit-clockwork-beat-timing";
  requireCondition(!gateClosed, "generation-gate-already-closed");
  await page.locator("#prompt").fill(prompt);
  expectedRequest = { ...before, messages: [{ role: "user", text: prompt }] };
  const started = performance.now();
  const [response] = await Promise.all([
    Promise.race([
      page.waitForResponse(
        (response) =>
          response.url() === generateURL &&
          response.request().method() === "POST",
        { timeout: 305_000 },
      ),
      reserved.promise.then((forwarded) => {
        if (!forwarded) throw new Halt("generation-not-forwarded");
        return new Promise(() => {});
      }),
    ]),
    page.getByRole("button", { name: "Change this", exact: true }).click(),
  ]);
  requireCondition(report.request, "missing-generation-reservation");
  report.httpStatus = response.status();
  report.headersMs = Math.round(performance.now() - started);
  const requestId = response.headers()["x-orbsie-request-id"];
  if (uuid.test(requestId ?? "")) report.request.requestId = requestId;
  report.stage = "observe-terminal";
  await recordJSON("report.json", report);
  let diagnostic;
  await expect
    .poll(
      async () => {
        diagnostic = await terminalFor(page, report.request.runId);
        return diagnostic?.terminal.reason;
      },
      {
        timeout: response.ok() ? 310_000 : 20_000,
        intervals: [250, 500, 1000],
      },
    )
    .toBeTruthy();
  await recordJSON("diagnostic.json", diagnostic);
  report.elapsedMs = Math.round(performance.now() - started);
  report.transportTerminal = diagnostic.terminal.reason;
  report.stage = "compare-scope";
  const committed = response.ok() && report.transportTerminal === "completed";
  if (committed)
    await expect
      .poll(async () => (await storageSnapshot(page)).revision, {
        timeout: 25_000,
      })
      .toBeGreaterThan(before.revision);
  const after = normalized((await storageSnapshot(page)).project);
  await recordJSON("after-scene.json", after);
  const expected = structuredClone(before);
  beatEndAction(expected).seconds = 2.4;
  const { game: originalGame, ...originalWorld } = sceneOf(before);
  const { game: _savedGame, ...savedWorld } = sceneOf(after);
  const savedSeconds = beatEndAction(after)?.seconds ?? null;
  const unconditionalGame = structuredClone(after);
  const comparableAction = beatEndAction(unconditionalGame);
  if (comparableAction)
    comparableAction.seconds = beatEndAction(before).seconds;
  report.comparison = {
    sameProject: after.id === before.id,
    beforeRevision: before.revision,
    afterRevision: after.revision,
    target: "beat-on / beatEnd / seconds",
    previousSeconds: beatEndAction(before).seconds,
    savedSeconds,
    entitiesMaterialsTransformsAndWorldPreserved: isDeepStrictEqual(
      originalWorld,
      savedWorld,
    ),
    otherRulesAndControlsPreserved: isDeepStrictEqual(
      originalGame,
      unconditionalGame.game,
    ),
    onlyRequestedChange: isDeepStrictEqual(sceneOf(expected), sceneOf(after)),
  };
  await recordJSON("scope-comparison.json", report.comparison);
  await page
    .screenshot({ path: join(output, "editor.png"), timeout: 8000 })
    .catch(() => {});
  report.stage = "finished";
  report.status =
    committed &&
    report.comparison.sameProject &&
    after.revision > before.revision &&
    report.comparison.onlyRequestedChange &&
    report.blockedGenerationRequests === 0
      ? "captured"
      : "incomplete";
  if (report.status !== "captured") process.exitCode = 1;
} catch (error) {
  report.status = "halted";
  report.failure =
    error instanceof Halt ? error.message : `${report.stage}-failed`;
  process.exitCode = 2;
  if (outputCreated && page && before) {
    const saved = await storageSnapshot(page).catch(() => null);
    if (saved?.project)
      await recordJSON("after-scene.json", saved.project).catch(() => {});
    if (report.request) {
      const diagnostic = await terminalFor(page, report.request.runId).catch(
        () => null,
      );
      if (diagnostic)
        await recordJSON("diagnostic.json", diagnostic).catch(() => {});
    }
    await page
      .screenshot({ path: join(output, "editor.png"), timeout: 8000 })
      .catch(() => {});
  }
} finally {
  await browser?.close().catch(() => {});
  await ledger?.close().catch(() => {});
  if (lock) {
    await lock.close();
    await unlink(lockPath);
  }
  if (outputCreated) await recordJSON("report.json", report);
  console.log(
    JSON.stringify({
      status: report.status,
      reservation: report.request?.number,
      blockedRequests: report.blockedGenerationRequests,
      failure: report.failure,
    }),
  );
}
