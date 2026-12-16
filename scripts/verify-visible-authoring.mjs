#!/usr/bin/env node
// Deterministic visible-authoring fixture: real editor, worker, and IndexedDB.
// The generation stream is local and synthetic; no provider or model call is made.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";

const base = process.env.TEST_URL ?? "http://localhost:3047";
const origin = new URL(base).origin;
const grounded = process.env.ORBSIE_VERIFY_GROUNDED_PROGRESS === "1";
const forceSoftware = process.env.ORBSIE_VERIFY_SOFTWARE === "1";
const planPilot = process.env.ORBSIE_VERIFY_AUTHORING_PLAN === "1";
const reducedMotion =
  process.env.ORBSIE_VERIFY_REDUCED_MOTION === "1" ? "reduce" : "no-preference";
const output = process.argv[2];
if (!output || process.argv.length !== 3)
  throw Error(
    "Usage: node scripts/verify-visible-authoring.mjs NEW_EVIDENCE_DIRECTORY",
  );
await mkdir(output, { recursive: false });

const report = {
  passed: false,
  scope:
    "deterministic local authoring stream with real editor and geometry worker",
  liveModelCalls: 0,
  grounded,
  forceSoftware,
  planPilot,
  reducedMotion,
  streamDelaysMs: [160, 160, 160],
  postUpdateHoldMs: 4_250,
  // Keep the preparation stage observable through the two-second activity throttle.
  workerDelayMs: 2_200,
  requests: [],
  checks: {},
  pageErrors: [],
  consoleErrors: [],
  requestFailures: [],
  unexpectedRequests: [],
};

const source = {
  version: 1,
  language: "quickjs",
  seed: 73,
  code: '({version:1,revision:0,output:"case",nodes:[{id:"body",kind:"box",size:[1.3,1,1.3]},{id:"opening",kind:"box",size:[0.7,0.7,1.8]},{id:"case",kind:"boolean",operation:"subtract",operands:["body","opening"]}]})',
};
// Keep the response open until the browser confirms each visual stage.
// These promises control only the synthetic transport, not renderer state.
let sendGeometry;
let sendCommit;
let sendReservation;
let sendFirstUpdate;
let firstUpdateWrittenAt;
let releaseCancellation;
const firstUpdateGate = new Promise((resolve) => {
  sendFirstUpdate = resolve;
});
const reservationGate = new Promise((resolve) => {
  sendReservation = resolve;
});
const geometryGate = new Promise((resolve) => {
  sendGeometry = resolve;
});
const commitGate = new Promise((resolve) => {
  sendCommit = resolve;
});
const cancellationGate = new Promise((resolve) => {
  releaseCancellation = resolve;
});
const streamFor = (body) => {
  if (body.project?.entities?.length) {
    const id = body.project.entities[0].id;
    return [
      { type: "set_material", id, color: "#e4c79b" },
      { type: "commit_revision", message: "Applied." },
    ];
  }
  return [
    ...(planPilot
      ? [
          {
            type: "authoring_plan",
            version: 1,
            intent: "object",
            requirements: [
              {
                id: "lantern-shape",
                kind: "ready-entities",
                targets: ["lantern"],
              },
            ],
            steps: [
              {
                id: "lantern-case",
                summary: "Shape the lantern case",
                targets: ["lantern"],
                dependsOn: [],
                requirements: ["lantern-shape"],
              },
            ],
          },
        ]
      : []),
    {
      type: "reserve_entity",
      entity: {
        id: "lantern",
        label: "Lantern",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#e4c79b",
        stage: "seed",
      },
    },
    {
      type: "set_geometry",
      id: "lantern",
      geometry: {
        kind: "generated",
        detail: "refined",
        collision: "none",
        job: { backend: "browser-procedural", source },
      },
    },
    { type: "commit_revision", message: "Applied." },
  ];
};

let fixtureServer;
let browser;
try {
  fixtureServer = createServer(async (request, response) => {
    if (request.method !== "POST" || request.url !== "/api/generate") {
      response.writeHead(404).end();
      return;
    }
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    report.requests.push({
      projectId: body.project?.id,
      revision: body.project?.revision,
      prompt: body.prompt,
      provider: body.provider,
      planRequested: body.authoringPlan === true,
    });
    const commands = streamFor(body);
    response.writeHead(200, {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    });
    response.flushHeaders();
    // Headers and whitespace alone carry no activity.
    response.write("\n");
    const followUp = !!body.project?.entities?.length;
    await (followUp ? cancellationGate : firstUpdateGate);
    for (const [index, command] of commands.entries()) {
      if (!followUp) {
        if (planPilot && command.type === "reserve_entity")
          await reservationGate;
        if (grounded && command.type === "set_geometry") await geometryGate;
        if (grounded && command.type === "commit_revision") await commitGate;
      }
      await new Promise((resolve) =>
        setTimeout(resolve, report.streamDelaysMs[index] ?? 160),
      );
      if (response.destroyed) return;
      if (!followUp && index === 0) firstUpdateWrittenAt = performance.now();
      response.write(`${JSON.stringify(command)}\n`);
    }
    response.end();
  });
  await new Promise((resolve) => fixtureServer.listen(0, "127.0.0.1", resolve));
  fixtureServer.unref();
  const fixtureUrl = `http://127.0.0.1:${fixtureServer.address().port}/api/generate`;

  browser = await chromium.launch({
    args: [
      "--no-sandbox",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion,
  });
  if (forceSoftware)
    await context.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...options) {
        if (["webgl", "webgl2", "experimental-webgl"].includes(type))
          return null;
        return original.call(this, type, ...options);
      };
    });
  await context.addInitScript((delay) => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      postMessage(...args) {
        setTimeout(() => super.postMessage(...args), delay);
      }
    };
  }, report.workerDelayMs);
  await context.route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (
      (requestUrl.protocol === "http:" || requestUrl.protocol === "https:") &&
      requestUrl.origin !== origin &&
      requestUrl.origin !== new URL(fixtureUrl).origin
    ) {
      report.unexpectedRequests.push(requestUrl.href);
      await route.abort();
      return;
    }
    await route.fallback();
  });
  await context.route("**/api/config", (route) =>
    route.fulfill({
      json: {
        accounts: false,
        publishing: false,
        google: false,
        chatgptHosted: false,
        chatgptGeneration: false,
        groundedAuthoringProgress: grounded,
        authoringPlan: planPilot,
      },
    }),
  );
  await context.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } }),
  );
  await context.route(
    (url) => url.origin === origin && url.pathname === "/api/models",
    (route) =>
      route.fulfill({
        json: {
          models: planPilot
            ? [
                {
                  id: "openai/gpt-6-luna",
                  name: "Luna",
                  qualityRank: null,
                  inputPrice: null,
                  cachedInputPrice: null,
                  outputPrice: null,
                },
              ]
            : [],
        },
      }),
  );
  await context.route("**/api/projects", (route) =>
    route.fulfill({ json: { projects: [] } }),
  );
  await context.route("**/api/generate", (route) =>
    route.continue({ url: fixtureUrl }),
  );

  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => report.pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") report.consoleErrors.push(message.text());
  });
  page.on("requestfailed", (request) =>
    report.requestFailures.push({
      url: request.url(),
      failure: request.failure()?.errorText ?? "unknown",
    }),
  );
  await page.goto(base);
  await expect(page.locator("canvas")).toBeVisible();
  await expect(
    page.locator("[data-renderer-availability=ready]"),
  ).toBeVisible();
  if (forceSoftware)
    await expect(page.locator(".software-world canvas")).toBeVisible();
  if (planPilot) {
    await page
      .getByRole("button", { name: "Free · 100% left", exact: true })
      .click();
    await page
      .getByRole("group", { name: "Creation quality" })
      .getByRole("button", { name: "Balanced" })
      .click();
    await page
      .getByPlaceholder("Kept in memory for this tab only")
      .fill("synthetic-fixture-key");
    await page
      .getByRole("button", { name: "Continue with this connection" })
      .click();
  }
  await page
    .getByPlaceholder("What experience to build?")
    .fill("Build a lantern");
  const desktopStartedAt = performance.now();
  await page.getByRole("button", { name: "Create", exact: true }).click();

  const latest = page.locator(".authoring-activity-latest");
  const latestText = latest.locator("p");
  const status = page.getByRole("status", { name: "Latest creation update" });
  // The first build's wait reads as planning; the status announces the build.
  await expect(latestText).toHaveText("Planning your world…");
  report.checks.waitingBeforeEntity = true;
  const firstRunId = await latest.getAttribute("data-run-id");
  const waitTime = page.locator(".authoring-wait-time");
  await expect(waitTime).toHaveCount(0);
  const earlyStatus = await status.ariaSnapshot();
  await expect(waitTime).toHaveText(/^[4-7]s elapsed$/, {
    timeout: 7000,
  });
  const firstWait = {
    label: await waitTime.textContent(),
    observedMs: Math.round(performance.now() - desktopStartedAt),
  };
  await expect(waitTime).toHaveText(/^(8|9|10)s elapsed$/, {
    timeout: 7000,
  });
  report.checks.desktopFirstWait = {
    firstRunId,
    firstWait,
    secondWait: {
      label: await waitTime.textContent(),
      observedMs: Math.round(performance.now() - desktopStartedAt),
    },
  };
  assert.match(earlyStatus, /Building your world…/);
  assert.equal(await status.ariaSnapshot(), earlyStatus);
  assert.equal(await status.locator(".authoring-wait-time").count(), 0);
  report.checks.waitChangesOutsideLiveRegion = true;
  await expect(page.locator(".authoring-activity-message")).toHaveCount(1);
  report.checks.quietStreamUpdatesWithoutExtraMessages = true;
  await page.screenshot({ path: `${output}/desktop-first-wait.png` });
  sendFirstUpdate();
  await expect(waitTime).toHaveCount(0);
  assert(Number.isFinite(firstUpdateWrittenAt));
  report.checks.waitClearedAfterRecordMs = Math.round(
    performance.now() - firstUpdateWrittenAt,
  );
  if (planPilot) {
    await expect(latestText).toHaveText(
      "First on the plan: Shape the lantern case",
      { timeout: 15000 },
    );
    assert.equal(report.requests.length, 1);
    assert.equal(report.requests[0].provider, "openrouter");
    assert.equal(report.requests[0].planRequested, true);
    report.checks.connectedPlanBeforeAnyEntityCommand = true;
    sendReservation();
  }
  // Progress names the object in plain words, as a summary; per-object
  // steps (a seed, a glow, a drawn shape) stay in diagnostics.
  const constructionMessage = "Planting a lantern…";
  const shapingMessage = "Shaping a lantern…";
  await expect(
    page
      .locator(".authoring-activity-message")
      .filter({ hasText: constructionMessage }),
  ).toHaveCount(1, { timeout: 25000 });
  report.checks.namedConstruction = true;
  if (grounded) {
    // Hold the actual next record past the old timer's restart threshold.
    await page.waitForTimeout(report.postUpdateHoldMs);
    await expect(waitTime).toHaveCount(0);
    report.checks.noWaitAfterConcreteActivity = true;
    sendGeometry();
  }
  await expect(latestText).toHaveText(shapingMessage, {
    timeout: 15000,
  });
  report.checks.geometryPreparation = true;
  if (grounded) {
    // The applied and drawn shape is a later update of the same lantern: a
    // new line replaces the preparation line that read the same. The commit
    // waits one throttle window more, so a drawn-shape update is published.
    const preparation = await latest.elementHandle();
    await expect
      .poll(
        () =>
          latest.evaluate((node, previous) => node !== previous, preparation),
        { timeout: 25000 },
      )
      .toBe(true);
    await expect(latestText).toHaveText(shapingMessage);
    await page.waitForTimeout(2_200);
    report.checks.shapeUpdatedBeforeCommit = true;
    sendCommit();
  }
  await expect(latestText).toHaveText(
    "Generation complete. Changes are applied.",
  );
  await expect(page.locator(".authoring-wait-time")).toHaveCount(0);
  report.checks.waitEndsAtCompletion = true;
  const saved = await storageSnapshot(page);
  assert.equal(saved.project.entities[0].id, "lantern");
  assert.equal(saved.project.entities[0].stage, "ready");
  report.checks.completed = true;
  report.checks.activityHistory = await page
    .locator(".authoring-activity-message")
    .allTextContents();
  assert.equal(await page.locator(".authoring-activity").count(), 0);
  report.checks.flatSiblingMessages = true;
  // One persistent status region speaks for the whole build; the lines in
  // the conversation carry no live regions of their own.
  assert.equal(
    await page
      .locator(
        '.authoring-activity-message :is([aria-live], [role="status"]), .authoring-activity-message[role="status"]',
      )
      .count(),
    0,
  );
  assert.equal(
    await page
      .locator('[role="status"][aria-label="Latest creation update"]')
      .count(),
    1,
  );
  await expect(status).toContainText("Generation complete.");
  report.checks.singleLatestLiveAnnouncement = true;
  // The planning line gives way once the build names its first object, and
  // older progress leaves the chat once three later lines exist. The awaits
  // above saw each line arrive in turn; what stays keeps that order.
  const activityHistory = report.checks.activityHistory;
  assert(
    !activityHistory.some((text) =>
      /Planning your world…|Waiting for a response…/.test(text),
    ),
  );
  assert(activityHistory.length <= 4);
  assert(activityHistory.at(-1).includes("Generation complete."));
  // No line claims what the preview shows or names a technical step.
  assert(
    !activityHistory.some((text) =>
      /appeared|in the preview|began to glow|Previewing|Preparing|geometry/.test(
        text,
      ),
    ),
  );
  // Once the build is done its steps read as finished, without the
  // ellipsis of work in progress.
  assert(!activityHistory.some((text) => text.trim().endsWith("…")));
  const kept = ["Planted a lantern", "Shaped a lantern", "Generation complete."]
    .map((message) =>
      activityHistory.findIndex((text) => text.includes(message)),
    )
    .filter((index) => index >= 0);
  assert.deepEqual(
    kept,
    [...kept].sort((a, b) => a - b),
  );
  report.checks.activityChronology = true;
  const conversationHistory = await page
    .locator(".chat-messages .message")
    .allTextContents();
  const requestMessageIndex = conversationHistory.findIndex((text) =>
    text.includes("Build a lantern"),
  );
  const firstActivityIndex = conversationHistory.indexOf(activityHistory[0]);
  const appliedMessageIndex = conversationHistory.findLastIndex((text) =>
    text.includes("Applied."),
  );
  assert(
    requestMessageIndex >= 0 &&
      firstActivityIndex > requestMessageIndex &&
      appliedMessageIndex > firstActivityIndex,
  );
  report.checks.parentThreadChronology = true;
  await page.screenshot({ path: `${output}/desktop-complete.png` });

  await expect
    .poll(
      () =>
        page.locator(".chat-panel").evaluate((element) => ({
          translate: element.style.translate,
          width: element.style.width,
        })),
      { timeout: 5000 },
    )
    .toEqual({ translate: "", width: "" });
  report.checks.workspaceTransitionSettled = true;
  await page.setViewportSize({ width: 390, height: 844 });
  const activityMessages = page.locator(".authoring-activity-message");
  await expect(activityMessages.first()).toBeVisible();
  await expect
    .poll(
      async () => {
        const boxes = await activityMessages.evaluateAll((elements) =>
          elements.map((element) => {
            const box = element.getBoundingClientRect();
            return { x: box.x, width: box.width };
          }),
        );
        report.checks.narrowActivityBounds = boxes;
        return boxes.every((box) => box.x >= 0 && box.x + box.width <= 390);
      },
      { timeout: 5000 },
    )
    .toBe(true);
  const bounds = await activityMessages.evaluateAll((elements) =>
    elements.map((element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    }),
  );
  assert(bounds.every((box) => box.x >= 0 && box.x + box.width <= 390));
  assert.equal(
    await page
      .locator(".chat-messages")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
    true,
  );
  const readLatestVisibility = () =>
    page.locator(".chat-messages").evaluate((element) => {
      const latest = element.querySelector(".authoring-activity-latest");
      if (!latest) return { visible: false };
      const container = element.getBoundingClientRect();
      const box = latest.getBoundingClientRect();
      return {
        visible: box.top >= container.top && box.bottom <= container.bottom,
        top: box.top,
        bottom: box.bottom,
        containerTop: container.top,
        containerBottom: container.bottom,
      };
    });
  await expect
    .poll(
      async () => {
        const visibility = await readLatestVisibility();
        report.checks.latestPhoneVisibility = visibility;
        return visibility.visible;
      },
      { timeout: 3000, intervals: [50, 100, 250] },
    )
    .toBe(true);
  const latestVisibility = report.checks.latestPhoneVisibility;
  report.checks.narrowPhone = {
    bounds,
    latestVisibility,
    noHorizontalOverflow: true,
  };
  await page.screenshot({ path: `${output}/narrow-phone-complete.png` });

  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator("#prompt").fill("Warm the lantern");
  const narrowStartedAt = performance.now();
  await page.getByRole("button", { name: /^(?:Change this|Send)$/ }).click();
  await expect(latestText).toHaveText("Planning your change…");
  await expect(waitTime).toHaveCount(0);
  const secondRunId = await latest.getAttribute("data-run-id");
  assert.notEqual(secondRunId, firstRunId);
  await expect(waitTime).toHaveText(/^[4-7]s elapsed$/, { timeout: 7_000 });
  const narrowWait = await waitTime.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const chat = element.closest(".chat-messages");
    const clip = chat.getBoundingClientRect();
    return {
      label: element.textContent,
      inChat:
        rect.left >= clip.left &&
        rect.right <= clip.right &&
        rect.top >= clip.top &&
        rect.bottom <= clip.bottom,
      noHorizontalOverflow: chat.scrollWidth <= chat.clientWidth,
    };
  });
  assert.equal(narrowWait.inChat, true);
  assert.equal(narrowWait.noHorizontalOverflow, true);
  report.checks.narrowFirstWait = {
    secondRunId,
    ...narrowWait,
    observedMs: Math.round(performance.now() - narrowStartedAt),
  };
  await page.screenshot({ path: `${output}/narrow-phone-first-wait.png` });
  await expect(
    page.getByRole("button", { name: "Stop", exact: true }),
  ).toBeVisible();
  const stoppedAt = performance.now();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(latestText).toHaveText("Stopped before anything was finished.");
  await expect(waitTime).toHaveCount(0);
  report.checks.waitClearedOnStopMs = Math.round(performance.now() - stoppedAt);
  releaseCancellation();
  report.checks.cancelled = true;
  report.passed = true;
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  await mkdir(output, { recursive: true }).catch(() => undefined);
  await writeFile(
    `${output}/report.json`,
    JSON.stringify(report, null, 2),
  ).catch(() => undefined);
  throw error;
} finally {
  sendFirstUpdate();
  sendReservation();
  sendGeometry();
  sendCommit();
  releaseCancellation();
  await browser?.close().catch(() => undefined);
  await new Promise((resolve) =>
    fixtureServer?.close(() => resolve(undefined)),
  );
}
