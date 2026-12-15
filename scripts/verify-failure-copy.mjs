#!/usr/bin/env node
// Browser check that refused, unreachable and stalled builds explain what
// happened and offer the right next step. /api/generate is answered locally
// (fixed responses or a local NDJSON stream); no provider is ever called.
//
//   TEST_URL=http://127.0.0.1:3851/ node scripts/verify-failure-copy.mjs EVIDENCE_DIR
//
// ONLY=name,name limits the run to some cases; SIZES=desktop or SIZES=phone
// limits the viewports.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";

const app = process.env.TEST_URL && new URL(process.env.TEST_URL);
assert(
  app?.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(app.hostname) &&
    app.href === app.origin + "/" &&
    process.argv.length === 3,
  "Set TEST_URL to a running loopback Orbsie build and pass a fresh evidence directory.",
);
const output = resolve(process.argv[2]);
await mkdir(output);
const only = process.env.ONLY?.split(",").filter(Boolean);
const sizes = [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "phone", viewport: { width: 390, height: 844 }, isMobile: true },
].filter(({ name }) => !process.env.SIZES || process.env.SIZES === name);

const bundled = await build({
  entryPoints: ["src/lib/fixtures.ts"],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const { fixtureCommands } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`
);
const island = [...fixtureCommands(false)];
const islandDone = island.at(-1).message;
// Three finished objects (two trees and the pond) arrive before a stall.
const STALL_AFTER = 9;
const KEEPALIVE_MS = 10_000;

const opening = "Make a sunny little island with trees and a pond.";
const edit = "Add a lighthouse by the pond.";
const generic500 = {
  error: "The request could not be completed. Your saved world is safe.",
};
const freeUnavailable = {
  error:
    "The free AI provider is busy and didn't start your build. Your prompt wasn't counted; try again in a moment or connect a provider.",
  code: "FREE_PROVIDER_UNAVAILABLE",
};
const freeLimit = {
  error:
    "You've used your free prompts. Connect a provider to keep creating. Your draft is saved on this device.",
  code: "FREE_LIMIT_REACHED",
};

// Local NDJSON stream: a whole build, or one that goes quiet after a few
// objects, with keepalives (still working) or with nothing at all (stalled).
const stream = { lastRecordAt: 0, closedAt: 0 };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const server = createServer(async (request, response) => {
  for await (const chunk of request) void chunk;
  const mode = new URL(request.url, "http://fixture").searchParams.get("mode");
  response.writeHead(200, {
    "Content-Type": "application/x-ndjson",
    "Cache-Control": "no-store",
  });
  let closed = false;
  response.on("close", () => {
    closed = true;
    stream.closedAt = Date.now();
  });
  const write = (command) => {
    if (closed) return;
    response.write(JSON.stringify(command) + "\n");
    stream.lastRecordAt = Date.now();
  };
  const send = async (commands) => {
    for (const command of commands) {
      await sleep(command.type === "reserve_entity" ? 170 : 240);
      write(command);
    }
  };
  if (mode !== "keepalive" && mode !== "silent") {
    await send(island);
    response.end();
    return;
  }
  await send(island.slice(0, STALL_AFTER));
  if (mode === "silent") return; // Holds the connection open with no bytes.
  for (let beat = 0; beat < 2 && !closed; beat++) {
    await sleep(KEEPALIVE_MS);
    if (!closed) response.write("\n");
  }
  await send(island.slice(STALL_AFTER));
  response.end();
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const transport = `http://127.0.0.1:${server.address().port}/api/generate`;

const report = {
  origin: app.origin,
  evidence: "local browser fixtures",
  liveModelCalls: 0,
  cases: [],
};
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});

async function openContext(size) {
  const state = {
    generate: undefined,
    trial: { enabled: true, remaining: 3, limit: 3 },
    requests: [],
    unexpected: [],
    pageErrors: [],
  };
  const context = await browser.newContext({
    viewport: size.viewport,
    isMobile: Boolean(size.isMobile),
    hasTouch: Boolean(size.isMobile),
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.addInitScript(() => {
    // Every error toast, dialog and "Still working" line the page ever shows.
    const seen = { toasts: [], dialogs: 0, stillWorking: [] };
    window.__failureCopy = seen;
    const observe = () => {
      const toast = document.querySelector(".toast.error .toast-copy");
      const text = toast?.textContent?.trim();
      if (text && seen.toasts.at(-1) !== text) seen.toasts.push(text);
      if (document.querySelector("dialog[open]")) seen.dialogs += 1;
      for (const line of document.querySelectorAll(
        ".authoring-activity-message",
      ))
        if (/Still working/.test(line.textContent ?? ""))
          seen.stillWorking.push(line.textContent.trim());
    };
    new MutationObserver(observe).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["open"],
    });
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== app.origin) {
      state.unexpected.push(url.origin + url.pathname);
      return route.abort();
    }
    if (url.pathname === "/api/config")
      return route.fulfill({
        json: { accounts: false, groundedAuthoringProgress: true },
      });
    if (url.pathname === "/api/trial")
      return route.fulfill({ json: state.trial });
    if (url.pathname === "/api/models")
      return route.fulfill({
        json: {
          models: [
            {
              id: "gpt-6-astra",
              name: "Astra",
              inputPrice: null,
              cachedInputPrice: null,
              outputPrice: null,
              qualityRank: 1,
            },
          ],
        },
      });
    if (url.pathname === "/api/generate" && request.method() === "POST") {
      const body = request.postDataJSON();
      state.requests.push({
        prompt: body.prompt,
        provider: body.provider,
        entities: body.project?.entities?.length ?? 0,
        at: Date.now(),
      });
      const handler = state.generate;
      if (!handler) {
        state.unexpected.push(`unplanned generate: ${body.prompt}`);
        return route.abort();
      }
      return handler(route, state.requests.length);
    }
    if (url.pathname === "/api/generation-diagnostics")
      return route.fulfill({ status: 202, body: "" });
    if (url.pathname.startsWith("/api/")) {
      state.unexpected.push(url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => state.pageErrors.push(error.message));
  await page.goto(app.origin);
  await expect(
    page.locator("main[data-renderer-availability=ready]"),
  ).toBeVisible({ timeout: 60_000 });
  return { context, page, state };
}

const fulfill =
  (status, json, headers = {}) =>
  (route) =>
    route.fulfill({ status, json, headers });
const streamed = (mode) => (route) =>
  route.continue({ url: `${transport}?mode=${mode}` });

const toast = (page) => page.locator(".toast.error");
const toastButton = (page, name) =>
  page.locator(".toast .toast-action", { hasText: name });
const seen = (page) => page.evaluate(() => window.__failureCopy);
const landing = (page) => page.locator("main.app.is-landing");

async function send(page, prompt, name = /^(?:Create|Send|Change this)$/) {
  await page.locator("#prompt").fill(prompt);
  await page.getByRole("button", { name }).first().click();
}

async function buildIsland(page, state) {
  state.generate = streamed("normal");
  await send(page, opening, "Create");
  await expect(page.getByText(islandDone, { exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.locator("main.app.is-workspace")).toBeVisible();
}

async function connectOpenAI(page) {
  await page.getByRole("button", { name: "Connections" }).first().click();
  await page.getByRole("button", { name: "OpenAI API" }).click();
  await page.getByLabel("OpenAI API key").fill("sk-fixture-network-check");
  await page.getByRole("button", { name: "Check API key" }).click();
  await expect(page.getByText("OpenAI API key verified.")).toBeVisible();
  await page
    .getByRole("button", { name: "Continue with this connection" })
    .click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
}

const cases = {
  async "server-error-landing"(page, state) {
    state.generate = fulfill(500, generic500);
    await send(page, opening, "Create");
    await expect(toast(page)).toBeVisible();
    const copy = await toast(page).locator(".toast-copy").innerText();
    assert.match(copy, /on our side/);
    assert.doesNotMatch(copy, /AI provider/i);
    await expect(landing(page)).toBeVisible();
    await expect(page.locator("#prompt")).toHaveValue(opening);
    await expect(toastButton(page, "Try again")).toBeEnabled();
    await expect(toastButton(page, "Use last working")).toHaveCount(0);
    return { copy };
  },
  async "server-error-world"(page, state) {
    await buildIsland(page, state);
    state.generate = fulfill(500, generic500);
    await send(page, edit);
    await expect(toast(page)).toBeVisible();
    const copy = await toast(page).locator(".toast-copy").innerText();
    assert.equal(
      copy,
      "Orbsie hit a snag on our side. Your last working scene is safe.",
    );
    // With a saved world, going back to it is still offered.
    await expect(toastButton(page, "Use last working")).toBeVisible();
    await expect(toastButton(page, "Try again")).toBeEnabled();
    return { copy };
  },
  async "free-provider-unavailable"(page, state) {
    state.generate = fulfill(503, freeUnavailable);
    await send(page, opening, "Create");
    await expect(toast(page)).toBeVisible();
    await page.waitForTimeout(1_000);
    const copy = await toast(page).locator(".toast-copy").innerText();
    assert.match(copy, /wasn't counted/);
    assert.doesNotMatch(copy, /your (?:ai )?provider/i);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    assert.equal((await seen(page)).dialogs, 0);
    await expect(toastButton(page, "Try again")).toBeEnabled();
    await expect(toastButton(page, "Use last working")).toHaveCount(0);
    await expect(toastButton(page, "Connect provider")).toBeVisible();
    await expect(landing(page)).toBeVisible();
    // Try again sends the same prompt and can finish the build.
    state.generate = streamed("normal");
    await toastButton(page, "Try again").click();
    await expect(page.getByText(islandDone, { exact: true })).toBeVisible({
      timeout: 60_000,
    });
    assert.deepEqual(
      state.requests.map(({ prompt }) => prompt),
      [opening, opening],
    );
    return { copy, retried: true };
  },
  async "free-provider-payment"(page, state) {
    // The free pool's own provider could not take payment: trying again
    // may keep failing, so the toast also offers a connection.
    state.generate = fulfill(402, {
      error:
        "Free generation is temporarily unavailable. Connect your provider to continue.",
      code: "FREE_PROVIDER_UNAVAILABLE",
    });
    await send(page, opening, "Create");
    await expect(toast(page)).toBeVisible();
    await page.waitForTimeout(1_000);
    const copy = await toast(page).locator(".toast-copy").innerText();
    // The server's own words: an instruction to connect, never blame.
    assert.match(copy, /^Free generation is temporarily unavailable\./);
    assert.doesNotMatch(copy, /AI provider/i);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    assert.equal((await seen(page)).dialogs, 0);
    await expect(toastButton(page, "Try again")).toBeEnabled();
    await toastButton(page, "Connect provider").click();
    await expect(page.locator("dialog[open]")).toHaveCount(1);
    return { copy, connectOpensDialog: true };
  },
  async "free-limit-reached"(page, state) {
    state.generate = async (route) => {
      state.trial = { enabled: true, remaining: 0, limit: 3 };
      return fulfill(429, freeLimit, { "X-Orbsie-Trial-Remaining": "0" })(
        route,
      );
    };
    await send(page, opening, "Create");
    await expect(page.locator("dialog[open]")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "A little creative power" }),
    ).toBeVisible();
    await page.waitForTimeout(1_000);
    const observed = await seen(page);
    assert.deepEqual(observed.toasts, []);
    await expect(toast(page)).toHaveCount(0);
    await expect(page.locator("#prompt")).toHaveValue(opening);
    return { errorToasts: observed.toasts.length, dialog: true };
  },
  async "free-limit-reached-world"(page, state) {
    // A spent allowance on an existing world: the dialog explains it, the
    // chat says the prompt didn't start, and no chat line is empty.
    await buildIsland(page, state);
    state.generate = async (route) => {
      state.trial = { enabled: true, remaining: 0, limit: 3 };
      return fulfill(429, freeLimit, { "X-Orbsie-Trial-Remaining": "0" })(
        route,
      );
    };
    await send(page, edit);
    await expect(page.locator("dialog[open]")).toBeVisible();
    await page.waitForTimeout(1_000);
    assert.deepEqual((await seen(page)).toasts, []);
    const failed = page.locator(".authoring-activity-message.is-failed");
    await expect(failed.last()).toContainText(
      "No free prompts are available right now, so this prompt didn’t start.",
    );
    const lines = await page
      .locator(".authoring-activity-message")
      .allInnerTexts();
    assert.deepEqual(
      lines.filter((line) => !line.trim()),
      [],
    );
    return { dialog: true, failedLine: await failed.last().innerText() };
  },
  async "free-allowance-empty"(page, state) {
    // Known before sending: the dialog opens without a request or a toast,
    // and on the planet it does not mention a draft or a chat.
    state.trial = { enabled: true, remaining: 0, limit: 3 };
    await page.reload();
    await expect(
      page.locator("main[data-renderer-availability=ready]"),
    ).toBeVisible({ timeout: 60_000 });
    await send(page, opening, "Create");
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();
    const text = await dialog.innerText();
    assert.match(text, /No free prompts are available right now/);
    assert.doesNotMatch(text, /draft is saved|back in the chat/i);
    assert.equal(state.requests.length, 0);
    assert.deepEqual((await seen(page)).toasts, []);
    await expect(page.locator("#prompt")).toHaveValue(opening);
    return { dialog: true, requests: 0 };
  },
  async "retry-after"(page, state) {
    state.generate = fulfill(
      429,
      { error: "Too many requests." },
      { "Retry-After": "20" },
    );
    await send(page, opening, "Create");
    await expect(toast(page)).toBeVisible();
    const answeredAt = state.requests.at(-1).at;
    const copy = await toast(page).locator(".toast-copy").innerText();
    assert.match(copy, /^Orbsie is busy right now\./);
    assert.doesNotMatch(copy, /AI provider/i);
    const retry = toastButton(page, /Try again/);
    await expect(retry).toBeDisabled();
    await expect(retry).toHaveText(/Try again in 0:(?:1\d|20)/);
    const countdown = await retry.innerText();
    await page.screenshot({
      path: join(output, `${page.__size}-retry-after.png`),
    });
    await expect(retry).toHaveText("Try again", { timeout: 22_000 });
    await expect(retry).toBeEnabled();
    const enabledAfterMs = Date.now() - answeredAt;
    assert(enabledAfterMs <= 21_000, `enabled after ${enabledAfterMs} ms`);
    await expect(toastButton(page, "Use last working")).toHaveCount(0);
    return { copy, countdown, enabledAfterMs };
  },
  async "network-online"(page, state) {
    await connectOpenAI(page);
    state.generate = (route) => route.abort("internetdisconnected");
    await send(page, opening, "Create");
    await expect(toast(page)).toBeVisible();
    const copy = await toast(page).locator(".toast-copy").innerText();
    assert.match(copy, /couldn't be reached/);
    await expect(landing(page)).toBeVisible();
    await expect(page.locator("#prompt")).toHaveValue(opening);
    await expect(toastButton(page, "Use last working")).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(toastButton(page, "Try again")).toBeEnabled();
    assert.equal(state.requests.at(-1).provider, "openai");
    return { copy };
  },
  async "network-offline"(page, state, context) {
    await connectOpenAI(page);
    state.generate = (route) => route.abort("internetdisconnected");
    await context.setOffline(true);
    await send(page, opening, "Create");
    await expect(toast(page)).toBeVisible();
    const copy = await toast(page).locator(".toast-copy").innerText();
    assert.match(copy, /offline/i);
    await expect(landing(page)).toBeVisible();
    await expect(page.locator("#prompt")).toHaveValue(opening);
    await expect(toastButton(page, "Try again")).toBeDisabled();
    await page.screenshot({ path: join(output, `${page.__size}-offline.png`) });
    // Reconnecting fires the window "online" event.
    await context.setOffline(false);
    await expect(toastButton(page, "Try again")).toBeEnabled();
    return { copy, disabledWhileOffline: true };
  },
  async "stall-still-working"(page, state) {
    state.generate = streamed("keepalive");
    await send(page, opening, "Create");
    const cue = page
      .locator(".authoring-activity-latest")
      .filter({ hasText: "Still working" });
    await expect(cue).toBeVisible({ timeout: 30_000 });
    const shownAfterMs = Date.now() - stream.lastRecordAt;
    assert(shownAfterMs <= 15_000, `shown ${shownAfterMs} ms after a record`);
    await expect(cue).toContainText(/\d+s elapsed/);
    const line = await cue.innerText();
    await page.screenshot({
      path: join(output, `${page.__size}-still-working.png`),
    });
    // Records resume and the build finishes normally.
    await expect(page.getByText(islandDone, { exact: true })).toBeVisible({
      timeout: 60_000,
    });
    await expect(toast(page)).toHaveCount(0);
    return { shownAfterMs, line };
  },
  async "stall-silent"(page, state) {
    state.generate = streamed("silent");
    await send(page, opening, "Create");
    await expect(toastButton(page, "Continue building")).toBeVisible({
      timeout: 45_000,
    });
    const recoveredAfterMs = Date.now() - stream.lastRecordAt;
    assert(
      recoveredAfterMs <= 40_000,
      `recovery ${recoveredAfterMs} ms after the last byte`,
    );
    const copy = await page.locator(".toast .toast-copy").innerText();
    await expect(toastButton(page, "Undo")).toBeVisible();
    await page.screenshot({
      path: join(output, `${page.__size}-stall-recovery.png`),
    });
    // The stalled request was closed, not left open.
    await expect.poll(() => stream.closedAt >= stream.lastRecordAt).toBe(true);
    return { recoveredAfterMs, copy };
  },
  async "normal-build"(page, state) {
    await buildIsland(page, state);
    const observed = await seen(page);
    assert.deepEqual(observed.stillWorking, []);
    assert.deepEqual(observed.toasts, []);
    return { stillWorking: 0 };
  },
};

try {
  for (const size of sizes)
    for (const [name, run] of Object.entries(cases)) {
      if (only && !only.includes(name)) continue;
      const { context, page, state } = await openContext(size);
      page.__size = size.name;
      const started = performance.now();
      try {
        const proof = await run(page, state, context);
        assert.deepEqual(state.unexpected, []);
        assert.deepEqual(state.pageErrors, []);
        report.cases.push({
          size: size.name,
          name,
          passed: true,
          elapsedMs: Math.round(performance.now() - started),
          requests: state.requests.length,
          ...proof,
        });
      } catch (error) {
        await page
          .screenshot({ path: join(output, `${size.name}-${name}-failed.png`) })
          .catch(() => undefined);
        report.cases.push({
          size: size.name,
          name,
          passed: false,
          elapsedMs: Math.round(performance.now() - started),
          error: error.message.split("\n").slice(0, 6).join("\n"),
          unexpected: state.unexpected,
          pageErrors: state.pageErrors,
          seen: await seen(page).catch(() => undefined),
        });
      } finally {
        await context.close();
      }
    }
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}
report.passed =
  report.cases.length > 0 && report.cases.every(({ passed }) => passed);
await writeFile(
  join(output, "report.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report, null, 2));
if (!report.passed) process.exitCode = 1;
