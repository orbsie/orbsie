/**
 * Cancel during the Create departure, on fixture generation only.
 *
 * Usage: TEST_URL=http://127.0.0.1:3000 node scripts/verify-departure-cancel.mjs
 *
 * Pressing Create on the planet first turns the composer into the chat panel
 * with the prompt (the departure) and starts the run one frame later. A
 * Cancel in that gap must give the exact prompt back to the landing
 * composer, return its motion to rest, and start no generation request.
 * Each viewport (1440x900 and 390x844) is checked twice:
 * - commit: Cancel is clicked as soon as the departure is in the DOM, in the
 *   task that committed it;
 * - frame: Cancel is clicked in the next animation frame, while the
 *   departure is on screen and before the run would start.
 * Then Create is pressed again, to show the restored composer still builds.
 * Requests to model, publication, account, cloud-write and non-loopback
 * endpoints are aborted, so the check makes no inference or cloud writes.
 */
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const base = process.env.TEST_URL ?? "http://127.0.0.1:3000";
const PROMPT =
  "Make a sunny little island game where I collect five glowing crystals.";
const blocked = [
  /^\/api\/generate\/(review|campaign)/,
  /^\/api\/chatgpt\//,
  /^\/api\/provider-session/,
  /^\/api\/publish/,
  /^\/api\/models/,
  /^\/api\/generation-diagnostics/,
  /^\/api\/auth\/sign-/,
];
const blockedWrites = [
  /^\/api\/projects/,
  /^\/api\/generation-runs/,
  /^\/api\/generated-models/,
  /^\/api\/orb-session/,
];
const viewports = {
  desktop: { viewport: { width: 1440, height: 900 } },
  mobile: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
};
const modes = ["commit", "frame"];

/** Installed before any page script: clicks Cancel during the departure. */
function cancelDuringDeparture() {
  const state = (window.__departureCancel = {
    armed: null,
    seen: false,
    clicked: false,
    landingAtClick: null,
    bubbleAtClick: null,
  });
  const departure = () => {
    const app = document.querySelector("main.app");
    const shell = document.querySelector(".composer-shell");
    return Boolean(
      app?.classList.contains("is-landing") &&
      shell?.classList.contains("chat-panel") &&
      shell.querySelector(".chat-messages [data-testid=pending-prompt]"),
    );
  };
  const click = () => {
    if (state.clicked) return;
    const cancel = [
      ...document.querySelectorAll(".composer-shell .stop-build-button"),
    ].find((button) => button.textContent.trim() === "Cancel");
    if (!cancel) return;
    state.clicked = true;
    state.landingAtClick = Boolean(
      document.querySelector("main.app.is-landing"),
    );
    state.bubbleAtClick = departure();
    cancel.click();
  };
  const observer = new MutationObserver(() => {
    if (!state.armed || state.seen || !departure()) return;
    state.seen = true;
    if (state.armed === "commit") click();
    else requestAnimationFrame(click);
  });
  const attach = () =>
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
    });
  if (document.documentElement) attach();
  else document.addEventListener("readystatechange", attach, { once: true });
}

async function check(browser, label, mode) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    ...viewports[label],
  });
  const generate = [];
  const unexpected = [];
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
      if (/^(https?|wss?):$/.test(url.protocol)) {
        unexpected.push(url.origin);
        return route.abort();
      }
      return route.fallback();
    }
    if (
      blocked.some((pattern) => pattern.test(url.pathname)) ||
      (request.method() !== "GET" &&
        blockedWrites.some((pattern) => pattern.test(url.pathname)))
    )
      return route.abort();
    return route.fallback();
  });
  // The fixture route answers /api/generate before the route above sees it,
  // so generation requests are counted as the page makes them.
  await installFixtureGeneration(context);
  context.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/generate")
      generate.push(request.method());
  });
  await context.addInitScript(cancelDuringDeparture);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page
      .locator("main.app[data-renderer-availability=ready]")
      .waitFor({ timeout: 90_000 });
    const prompt = page.locator("#prompt");
    await prompt.fill(PROMPT);
    await page.evaluate((mode) => {
      window.__departureCancel.armed = mode;
    }, mode);
    const create = page.getByRole("button", { name: "Create", exact: true });
    await create.click();
    await page.waitForFunction(() => window.__departureCancel.clicked, null, {
      timeout: 10_000,
    });
    // Back at rest: the landing composer, with no motion left on it.
    await page
      .locator(".composer-shell.landing-composer:not([data-parcel-moving])")
      .waitFor({ timeout: 10_000 });
    await page.waitForTimeout(500);
    const after = await page.evaluate(() => {
      const shell = document.querySelector(".composer-shell");
      return {
        ...window.__departureCancel,
        landing: Boolean(document.querySelector("main.app.is-landing")),
        workspace: Boolean(document.querySelector("main.app.is-workspace")),
        landingComposer: shell?.classList.contains("landing-composer"),
        departureBubble: Boolean(
          shell?.querySelector("[data-testid=pending-prompt]"),
        ),
        cancelShown: [
          ...document.querySelectorAll(".composer-shell .stop-build-button"),
        ].some((button) => button.textContent.trim() === "Cancel"),
        prompt: document.querySelector("#prompt")?.value ?? null,
        motion: ["width", "height", "translate", "min-height"].filter(
          (property) => shell?.style.getPropertyValue(property),
        ),
      };
    });
    const requestsAfterCancel = generate.length;
    // The restored composer still builds.
    await page.evaluate(() => {
      window.__departureCancel.armed = null;
    });
    await create.click();
    await page.locator("main.app.is-workspace").waitFor({ timeout: 15_000 });
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".chat-messages .message.user")].some(
          (message) => message.textContent.includes("five glowing crystals"),
        ),
      null,
      { timeout: 15_000 },
    );
    const result = {
      ...after,
      requestsAfterCancel,
      requestsAfterRetry: generate.length,
      unexpected,
      errors,
    };
    assert.equal(after.seen, true, `${label} ${mode}: no departure seen`);
    assert.equal(after.landingAtClick, true, `${label} ${mode}: not landing`);
    assert.equal(
      after.bubbleAtClick,
      true,
      `${label} ${mode}: no departure prompt at Cancel`,
    );
    assert.equal(after.landing, true, `${label} ${mode}: left the planet`);
    assert.equal(after.workspace, false, `${label} ${mode}: workspace shown`);
    assert.equal(after.landingComposer, true, `${label} ${mode}: composer`);
    assert.equal(after.departureBubble, false, `${label} ${mode}: bubble`);
    assert.equal(after.cancelShown, false, `${label} ${mode}: Cancel left`);
    assert.equal(after.prompt, PROMPT, `${label} ${mode}: prompt not restored`);
    assert.deepEqual(after.motion, [], `${label} ${mode}: motion left`);
    assert.equal(requestsAfterCancel, 0, `${label} ${mode}: generation ran`);
    assert.equal(result.requestsAfterRetry, 1, `${label} ${mode}: no retry`);
    assert.deepEqual(unexpected, [], `${label} ${mode}: external requests`);
    assert.deepEqual(errors, [], `${label} ${mode}: page errors`);
    return result;
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({
  headless: true,
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const report = {};
try {
  for (const label of Object.keys(viewports))
    for (const mode of modes)
      report[`${label}-${mode}`] = await check(browser, label, mode);
} finally {
  await browser.close();
}
console.log(JSON.stringify({ status: "passed", base, report }, null, 2));
