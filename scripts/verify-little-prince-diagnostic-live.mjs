import { createHash } from "node:crypto";
import { lstat, mkdir, open, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import {
  confirmedLiveConfig,
  creationCases,
  edits,
  liveConfig,
} from "./lib/game-delight-live-budget.mjs";

const privateRoot = "/tmp/orbsie-delight-live-20261213";
const originalLedger = join(privateRoot, "ledger.jsonl");
const diagnosticLedger = join(privateRoot, "prince-diagnostic-ledger.jsonl");
const output = join(privateRoot, "prince-diagnostic");
const planned = creationCases.find(({ id }) => id === "little-prince");
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const prefixLimit = 1024 * 1024;
const prefixChunkSize = 32 * 1024;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
let app;
try {
  app = new URL(process.env.TEST_URL);
} catch {
  // The invocation gate handles missing origins.
}
if (
  process.env.ORBSIE_EXTRA_PRINCE_APPROVED !== "1" ||
  process.argv.length !== 2 ||
  app?.protocol !== "https:" ||
  !app.hostname.endsWith(".vercel.app") ||
  app.href !== `${app.origin}/` ||
  !planned
) {
  console.error(
    "A separate approval is required. Set ORBSIE_EXTRA_PRINCE_APPROVED=1 and TEST_URL to the protected benchmark origin only after receiving approval.",
  );
  process.exit(2);
}

const generateURL = new URL("/api/generate", app).href;
const report = {
  evidence: "one-shot-little-prince-diagnostic",
  appOrigin: app.origin,
  stage: "ledger-preflight",
  status: "running",
  budget: liveConfig,
  promptSha256: sha256(planned.prompt),
  blockedGenerationRequests: 0,
};
const fragments = new Map();
let bufferedBytes = 0;
let originalLedgerBytes, browser, page, outputCreated, armed;
let gateClosed = false;
const forwarded = Promise.withResolvers();

class Halt extends Error {}
function requireCondition(condition, reason) {
  if (!condition) throw new Halt(reason);
}
function writeMetadata(name, value) {
  const data = JSON.stringify(value, null, 2) + "\n";
  requireCondition(
    !bypass || !data.includes(bypass),
    "automation-secret-in-metadata",
  );
  return writeFile(join(output, name), data, { mode: 0o600 });
}

async function checkOriginalBudget() {
  const root = await lstat(privateRoot);
  requireCondition(
    root.isDirectory() && (root.mode & 0o077) === 0,
    "private-evidence-directory-required",
  );
  const [bytes, prior, last] = await Promise.all([
    readFile(originalLedger),
    readFile(join(privateRoot, "evidence", "report.json"), "utf8").then(
      JSON.parse,
    ),
    readFile(join(privateRoot, "last-followup", "report.json"), "utf8").then(
      JSON.parse,
    ),
  ]);
  const rows = bytes.toString("utf8").split("\n");
  requireCondition(
    rows.pop() === "" && rows.length === 8,
    "original-eight-slot-ledger-required",
  );
  const entries = rows.map((line) => JSON.parse(line));
  const expected = [
    ...creationCases,
    edits.appearance,
    { id: "clockwork-beat-timing", kind: "gameplay" },
  ];
  requireCondition(
    entries.every(
      ({ number, id, kind }, index) =>
        number === index + 1 &&
        id === expected[index].id &&
        kind === expected[index].kind,
    ),
    "unexpected-original-ledger-history",
  );
  const prince = prior.results?.find(({ id }) => id === planned.id);
  requireCondition(
    prior.evidence === "direct-openai-live-browser" &&
      prior.status === "incomplete" &&
      prior.stage === "finished" &&
      prior.appOrigin === app.origin &&
      prior.configConfirmed === true &&
      confirmedLiveConfig(prior.budget) &&
      prior.reservedRequests?.length === 7 &&
      entries
        .slice(0, 7)
        .every((entry, index) =>
          Object.entries(entry).every(
            ([key, value]) => prior.reservedRequests[index]?.[key] === value,
          ),
        ) &&
      prince?.status === "failed" &&
      uuid.test(prince.request?.requestId ?? "") &&
      last.evidence === "direct-openai-live-gameplay-followup" &&
      last.appOrigin === app.origin &&
      last.stage === "finished" &&
      last.status === "captured" &&
      last.configConfirmed === true &&
      last.plannedSlot === 8 &&
      confirmedLiveConfig(last.budget) &&
      Object.entries(entries[7]).every(
        ([key, value]) => last.request?.[key] === value,
      ) &&
      uuid.test(last.request?.requestId ?? ""),
    "original-eight-slot-reports-unconfirmed",
  );
  const previousExtra = await lstat(diagnosticLedger).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  requireCondition(!previousExtra, "diagnostic-slot-already-reserved");
  report.priorPrinceRequestId = prince.request.requestId;
  return bytes;
}

async function reserve(runId, projectId) {
  requireCondition(
    (await readFile(originalLedger)).equals(originalLedgerBytes),
    "original-ledger-changed-before-reservation",
  );
  const reservation = {
    number: 9,
    id: "little-prince-diagnostic",
    runId,
    projectId,
    startedAt: new Date().toISOString(),
  };
  const receipt = await open(diagnosticLedger, "wx", 0o600);
  try {
    await receipt.writeFile(JSON.stringify(reservation) + "\n");
    await receipt.sync();
  } finally {
    await receipt.close();
  }
  const parent = await open(privateRoot, "r");
  try {
    await parent.sync();
  } finally {
    await parent.close();
  }
  report.request = reservation;
  await writeMetadata("report.json", report);
}

async function routeRequest(route) {
  const request = route.request();
  const url = new URL(request.url());
  const method = request.method();
  const generation =
    /^\/api\/(?:generate|chatgpt\/(?:generate|review)|review)(?:\/|$)/i.test(
      url.pathname,
    );
  if (!generation) {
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
        const asset = await route.fetch({
          headers: {
            ...request.headers(),
            "x-vercel-protection-bypass": bypass,
          },
          maxRedirects: 0,
          maxRetries: 0,
          timeout: 15_000,
        });
        try {
          if (asset.status() >= 300 && asset.status() < 400)
            return await route.abort();
          return await route.fulfill({ response: asset });
        } finally {
          await asset.dispose();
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
    !armed ||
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
    body.prompt !== planned.prompt ||
    body.authoringReview !== false ||
    body.authoringResume !== undefined ||
    body.generationFeedback !== undefined ||
    body.selected !== undefined ||
    !uuid.test(body.project?.id ?? "") ||
    body.project.revision !== 0 ||
    !Array.isArray(body.project.entities) ||
    body.project.entities.length !== 0 ||
    !Array.isArray(body.project.messages) ||
    body.project.messages.length !== 1 ||
    body.project.messages[0]?.role !== "user" ||
    body.project.messages[0]?.text !== planned.prompt
  ) {
    report.blockedGenerationRequests++;
    gateClosed = true;
    forwarded.resolve(false);
    return route.abort();
  }
  gateClosed = true;
  try {
    await reserve(runId, body.project.id);
    await route.continue(
      bypass
        ? { headers: { ...headers, "x-vercel-protection-bypass": bypass } }
        : undefined,
    );
    forwarded.resolve(true);
  } catch {
    forwarded.resolve(false);
    await route.abort().catch(() => {});
  }
}

async function installPrefixCapture(context) {
  await context.exposeBinding(
    "__orbsiePrincePrefix",
    ({ frame }, runId, offset, bytes) => {
      if (
        !page ||
        frame !== page.mainFrame() ||
        runId !== report.request?.runId ||
        !Number.isInteger(offset) ||
        offset < 0 ||
        fragments.has(offset) ||
        !Array.isArray(bytes) ||
        !bytes.length ||
        bytes.length > prefixChunkSize ||
        offset + bytes.length > prefixLimit ||
        bufferedBytes + bytes.length > prefixLimit ||
        bytes.some(
          (value) => !Number.isInteger(value) || value < 0 || value > 255,
        )
      )
        return;
      fragments.set(offset, Buffer.from(bytes));
      bufferedBytes += bytes.length;
    },
  );
  await context.addInitScript(
    ({ generateURL, prefixLimit, prefixChunkSize }) => {
      const nativeFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const isRequest = input instanceof Request;
        const url = new URL(
          isRequest ? input.url : String(input),
          location.href,
        );
        if (url.href !== generateURL) return nativeFetch(input, init);
        const response = await nativeFetch(input, {
          ...init,
          redirect: "error",
        });
        const runId = new Headers(
          init?.headers ?? (isRequest ? input.headers : undefined),
        ).get("x-orbsie-client-run-id");
        const stream = response.body;
        if (!runId || !stream) return response;
        let offset = 0;
        const getReader = stream.getReader.bind(stream);
        // Observe the reads the app makes. A second consumer could keep an aborted response alive.
        try {
          stream.getReader = (...args) => {
            const reader = getReader(...args);
            const read = reader.read.bind(reader);
            reader.read = (...readArgs) => {
              const result = read(...readArgs);
              void result
                .then(({ value }) => {
                  if (
                    !(value instanceof Uint8Array) ||
                    !window.__orbsiePrincePrefix
                  )
                    return;
                  const count = Math.min(
                    value.byteLength,
                    prefixLimit - offset,
                  );
                  for (let start = 0; start < count; start += prefixChunkSize) {
                    const chunk = value.subarray(
                      start,
                      Math.min(start + prefixChunkSize, count),
                    );
                    void window
                      .__orbsiePrincePrefix(runId, offset, Array.from(chunk))
                      .catch(() => {});
                    offset += chunk.byteLength;
                  }
                })
                .catch(() => {});
              return result;
            };
            return reader;
          };
        } catch {
          // Capturing a prefix is best effort. The app still receives its response.
        }
        return response;
      };
    },
    { generateURL, prefixLimit, prefixChunkSize },
  );
}

async function readDiagnostic() {
  if (!page || !report.request) return null;
  const entry = await page.evaluate((runId) => {
    try {
      return (
        JSON.parse(
          localStorage.getItem("orbsie-generation-diagnostics-v1") ?? "{}",
        ).entries?.find(
          (entry) => entry.kind === "generation" && entry.runId === runId,
        ) ?? null
      );
    } catch {
      return null;
    }
  }, report.request.runId);
  if (!entry) return null;
  const code = (value) =>
    typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value)
      ? value
      : undefined;
  const count = (value) =>
    Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  const failure = entry.terminal?.sceneFailure;
  return {
    runId: report.request.runId,
    requestId: uuid.test(entry.requestId ?? "") ? entry.requestId : undefined,
    schemaVersion: count(entry.schemaVersion),
    buildId: code(entry.buildId),
    renderer: code(entry.renderer),
    inputBytes: count(entry.inputBytes),
    outputBytes: count(entry.outputBytes),
    durationMs: count(entry.durationMs),
    commandCount: count(entry.commandCount),
    lastCommittedRevision: count(entry.lastCommittedRevision),
    terminal: entry.terminal
      ? {
          reason: code(entry.terminal.reason),
          failureCode: code(entry.terminal.failureCode),
          httpStatus: count(entry.terminal.httpStatus),
          abortSource: code(entry.terminal.abortSource),
          finishReason: code(entry.terminal.finishReason),
          sceneFailure: failure
            ? {
                code: code(failure.code),
                commandType: code(failure.commandType),
                operation: count(failure.operation),
                protocolSubreason: code(failure.protocolSubreason),
                issueCount: count(failure.issues?.length),
                modelingFailure: failure.modelingFailure
                  ? {
                      stage: code(failure.modelingFailure.stage),
                      code: code(failure.modelingFailure.code),
                    }
                  : undefined,
              }
            : undefined,
        }
      : undefined,
  };
}

async function writePrefix() {
  const consecutive = [];
  let offset = 0;
  while (fragments.has(offset)) {
    const chunk = fragments.get(offset);
    consecutive.push(chunk);
    offset += chunk.byteLength;
  }
  if (!offset) return { status: "not-observed" };
  let prefix = Buffer.concat(consecutive);
  if (bypass && prefix.includes(bypass))
    prefix = Buffer.from(
      prefix.toString("utf8").replaceAll(bypass, "[redacted]"),
    );
  const filename = "editor-response-prefix.private.ndjson";
  await writeFile(join(output, filename), prefix, { mode: 0o600 });
  return {
    filename,
    bytes: prefix.byteLength,
    sha256: sha256(prefix),
    limitReached: offset === prefixLimit,
  };
}

async function finalDiagnostic() {
  let timeout;
  try {
    return await Promise.race([
      readDiagnostic().catch(() => null),
      new Promise((resolve) => {
        timeout = setTimeout(() => resolve(null), 5000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

try {
  originalLedgerBytes = await checkOriginalBudget();
  await mkdir(output, { mode: 0o700 });
  outputCreated = true;
  report.stage = "protected-stage-preflight";
  browser = await chromium.launch({
    args: [
      "--no-sandbox",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 840 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const options = { maxRedirects: 0, maxRetries: 0, timeout: 10_000 };
  const configURL = new URL("/api/config", app).href;
  if (bypass)
    await context.request.get(configURL, {
      ...options,
      headers: {
        "x-vercel-protection-bypass": bypass,
        "x-vercel-set-bypass-cookie": "true",
      },
    });
  const config = await context.request.get(configURL, options);
  requireCondition(
    config.ok() && confirmedLiveConfig(await config.json()),
    "staging-config-mismatch",
  );
  const trial = await context.request.get(
    new URL("/api/trial", app).href,
    options,
  );
  const allowance = trial.ok() ? await trial.json() : null;
  requireCondition(
    allowance?.enabled === true &&
      Number.isSafeInteger(allowance.remaining) &&
      allowance.remaining >= 1,
    "no-sponsored-allowance",
  );
  report.configConfirmed = true;

  await installPrefixCapture(context);
  await context.route("**/*", routeRequest);
  page = await context.newPage();
  await page.goto(app.href, { timeout: 30_000 });
  requireCondition(
    new URL(page.url()).origin === app.origin,
    "wrong-editor-origin",
  );
  await expect(
    page.locator('[data-renderer-availability="ready"]'),
  ).toBeVisible({ timeout: 35_000 });
  await page.locator("#prompt").fill(planned.prompt);
  requireCondition(!gateClosed, "generation-gate-closed-in-preflight");
  armed = true;
  report.stage = "submit-diagnostic";
  const [response] = await Promise.all([
    Promise.race([
      page.waitForResponse(
        (response) =>
          response.url() === generateURL &&
          response.request().method() === "POST",
        { timeout: 305_000 },
      ),
      forwarded.promise.then((allowed) => {
        if (!allowed) throw new Halt("generation-not-forwarded");
        return new Promise(() => {});
      }),
    ]),
    page.getByRole("button", { name: "Create", exact: true }).click(),
  ]);
  requireCondition(report.request, "missing-diagnostic-reservation");
  report.httpStatus = response.status();
  const requestId = response.headers()["x-orbsie-request-id"];
  if (uuid.test(requestId ?? "")) report.request.requestId = requestId;
  report.stage = "observe-diagnostic";
  await expect
    .poll(async () => (await readDiagnostic())?.terminal?.reason, {
      timeout: response.ok() ? 310_000 : 20_000,
      intervals: [250, 500, 1000],
    })
    .toBeTruthy();
  report.status = report.blockedGenerationRequests ? "incomplete" : "captured";
  report.stage = "finished";
  if (report.status === "incomplete") process.exitCode = 1;
} catch (error) {
  report.status = report.request ? "incomplete" : "halted";
  report.failure =
    error instanceof Halt ? error.message : `${report.stage}-failed`;
  process.exitCode = report.request ? 1 : 2;
} finally {
  if (outputCreated) {
    report.rawPrefix = await writePrefix();
    const diagnostic = await finalDiagnostic();
    if (diagnostic) {
      report.terminal = diagnostic.terminal;
      await writeMetadata("diagnostic.json", diagnostic);
    }
    if (page)
      await page
        .screenshot({ path: join(output, "editor.png"), timeout: 8000 })
        .catch(() => {});
  }
  await browser?.close().catch(() => {});
  if (outputCreated) {
    report.rawPrefix = await writePrefix();
    await writeMetadata("report.json", report);
  }
  console.log(
    JSON.stringify({
      status: report.status,
      reservation: report.request?.number,
      requestId: report.request?.requestId,
      failure: report.failure,
    }),
  );
}
