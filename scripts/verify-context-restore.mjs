/**
 * Browser acceptance for WebGL context loss during play.
 *
 * On a fixture world (no provider calls) at desktop and 390x844 touch sizes:
 * - loseContext() then restoreContext() while playing rebuilds the WebGL
 *   renderer within 3 s with no user action, with the avatar where it was
 *   (within 0.01 m) and the score unchanged;
 * - a context the browser never restores is rebuilt after the page has been
 *   visible for 1.5 s;
 * - losses after a restore that worked (more than 10 s on a visible page) and
 *   losses while the page is hidden (backgrounding) always restore, however
 *   many arrive within a minute;
 * - only two failed restores within 60 s (the rebuilt context lost again
 *   within 10 s while visible) end in the software renderer, with
 *   interruption copy that is honest and retryable.
 * The page never claims that WebGL "could not initialize".
 *
 * TEST_URL defaults to http://127.0.0.1:3035. Evidence goes to
 * ORBSIE_CONTEXT_RESTORE_EVIDENCE_DIR.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const TEST_URL = process.env.TEST_URL ?? "http://127.0.0.1:3035";
const origin = new URL(TEST_URL).origin;
const EVIDENCE_DIR =
  process.env.ORBSIE_CONTEXT_RESTORE_EVIDENCE_DIR ??
  `docs/evidence/context-restore-${Date.now()}`;
const GPU = process.env.ORBSIE_CONTEXT_RESTORE_GPU === "1";
const PROMPT =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal.";
const BLOCKED = [
  /^\/api\/generate\/review/,
  /^\/api\/generate\/campaign/,
  /^\/api\/chatgpt\//,
  /^\/api\/publish/,
  /^\/api\/provider-session/,
  /^\/api\/models/,
  /^\/api\/generation-diagnostics/,
  /^\/api\/auth\/sign-/,
];
const BLOCKED_WRITES = [
  /^\/api\/projects/,
  /^\/api\/generation-runs/,
  /^\/api\/generated-models/,
  /^\/api\/orb-session/,
];
const report = {
  passed: false,
  url: TEST_URL,
  scope:
    "Fixture generation only; zero provider calls. Context loss is forced with WEBGL_lose_context on the live renderer canvas.",
  externalRequests: [],
  blockedRequests: [],
  pageErrors: [],
  runs: {},
};

await mkdir(EVIDENCE_DIR, { recursive: true });

const browser = await chromium.launch({
  args: GPU
    ? [
        "--use-gl=angle",
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
      ]
    : [
        "--no-sandbox",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
});

async function openPlayingWorld(label, options) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    ...options,
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      if (url.protocol === "http:" || url.protocol === "https:") {
        report.externalRequests.push(url.href);
        return route.abort();
      }
      return route.fallback();
    }
    if (
      BLOCKED.some((pattern) => pattern.test(url.pathname)) ||
      (!["GET", "HEAD"].includes(request.method()) &&
        BLOCKED_WRITES.some((pattern) => pattern.test(url.pathname)))
    ) {
      report.blockedRequests.push(`${request.method()} ${url.pathname}`);
      return route.abort();
    }
    return route.fallback();
  });
  await installFixtureGeneration(context);
  await context.addInitScript(() => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    // Record every visible status line so a transient false claim is caught.
    window.__contextRestoreText = [];
    const watch = () => {
      const text = document.body?.innerText ?? "";
      if (/could not initialize/i.test(text))
        window.__contextRestoreText.push(text.slice(0, 400));
    };
    const attach = () => {
      if (!document.documentElement) return;
      new MutationObserver(watch).observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    };
    attach();
    document.addEventListener("DOMContentLoaded", attach, { once: true });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) =>
    report.pageErrors.push(`${label}: ${error.message.slice(0, 300)}`),
  );
  await page.goto(TEST_URL, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 90_000 });
  await page.locator("#prompt").fill(PROMPT);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page
    .getByText("Your island is alive!", { exact: false })
    .first()
    .waitFor({ timeout: 90_000 });
  await page
    .locator(".authoring-activity-message .pulse-orb")
    .first()
    .waitFor({ state: "detached", timeout: 30_000 })
    .catch(() => {});
  await page.waitForTimeout(800);
  const play = page.locator(".play-toolbar button", { hasText: /^Play/ });
  if (options.hasTouch) await play.tap();
  else await play.click();
  await page.waitForFunction(
    () => window.__ORBSIE_GAMEPLAY_READ__?.().playing === true,
  );
  return { context, page };
}

const observe = (page) =>
  page.evaluate(() => {
    const value = window.__ORBSIE_GAMEPLAY_READ__?.();
    return value
      ? {
          renderer: value.renderer,
          playing: value.playing,
          position: value.player.position,
          velocityY: value.player.velocityY,
          scoreIds: value.scoreIds,
          gameScore: value.gameScore,
          sessionGeneration: value.sessionGeneration,
          atMs: value.atMs,
        }
      : null;
  });

/**
 * Steer the avatar onto the nearest collectible so the score is non-zero,
 * then let it settle away from its spawn.
 */
async function collectAndSettle(page) {
  const spawn = await observe(page);
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => {
      const value = window.__ORBSIE_GAMEPLAY_READ__?.();
      if (!value) return null;
      const [x, , z] = value.player.position;
      const target = value.entities
        .filter(
          (entity) =>
            entity.behavior === "collect" &&
            !value.scoreIds.includes(entity.id),
        )
        .map((entity) => ({
          dx: entity.position[0] - x,
          dz: entity.position[2] - z,
        }))
        .sort((a, b) => Math.hypot(a.dx, a.dz) - Math.hypot(b.dx, b.dz))[0];
      return { collected: value.scoreIds.length, target };
    });
    if (!state || state.collected > 0 || !state.target) break;
    const keys = [];
    if (Math.abs(state.target.dx) > 0.15)
      keys.push(state.target.dx < 0 ? "ArrowLeft" : "ArrowRight");
    if (Math.abs(state.target.dz) > 0.15)
      keys.push(state.target.dz < 0 ? "ArrowUp" : "ArrowDown");
    if (!keys.length) keys.push("ArrowUp");
    for (const key of keys) await page.keyboard.down(key);
    await page.waitForTimeout(90);
    for (const key of keys) await page.keyboard.up(key);
  }
  await page.waitForFunction(() => {
    const value = window.__ORBSIE_GAMEPLAY_READ__?.();
    return value && value.player.velocityY === 0;
  });
  await page.waitForTimeout(500);
  return spawn;
}

/** The renderer canvas the app is drawing with right now. */
function loseContext(page, restore) {
  return page.evaluate((restoreAfter) => {
    const canvas = document.querySelector(".gameplay-region canvas");
    const gl = canvas?.getContext("webgl2");
    const extension = gl?.getExtension("WEBGL_lose_context");
    if (!canvas || !extension) return { ok: false };
    canvas.dataset.contextRestoreLost = "true";
    extension.loseContext();
    if (restoreAfter !== null)
      setTimeout(() => extension.restoreContext(), restoreAfter);
    return { ok: true, at: performance.now() };
  }, restore);
}

async function waitForRebuiltWebGL(page, sinceMs) {
  const handle = await page.waitForFunction(
    (since) => {
      const canvas = document.querySelector(".gameplay-region canvas");
      const value = window.__ORBSIE_GAMEPLAY_READ__?.();
      if (
        !canvas ||
        canvas.dataset.contextRestoreLost ||
        document.querySelector(".software-world") ||
        document.querySelector("[data-webgl-restoring]") ||
        !value ||
        value.renderer !== "webgl" ||
        value.atMs <= since + 50
      )
        return null;
      return performance.now() - since;
    },
    sinceMs,
    { timeout: 10_000, polling: 50 },
  );
  return handle.jsonValue();
}

/** Simulates backgrounding: the app reads document.visibilityState. */
function setPageVisibility(page, visible) {
  return page.evaluate((show) => {
    if (show) {
      delete document.visibilityState;
      delete document.hidden;
    } else {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => true,
      });
    }
    document.dispatchEvent(new Event("visibilitychange"));
    return performance.now();
  }, visible);
}

/** Play continues as it was before the first loss: same place, same score. */
async function assertPlayKept(page, before, label) {
  const after = await observe(page);
  assert.equal(after.renderer, "webgl", `${label}: WebGL is back`);
  assert.equal(after.playing, true, `${label}: still playing`);
  assert.ok(
    distance(before.position, after.position) <= 0.01,
    `${label}: the avatar stays where it was`,
  );
  assert.deepEqual(after.scoreIds, before.scoreIds, `${label}: score kept`);
  return after;
}

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

async function scenario(label, options) {
  const run = { label };
  report.runs[label] = run;
  const { context, page } = await openPlayingWorld(label, options);
  try {
    const spawn = await collectAndSettle(page);
    const before = await observe(page);
    run.spawn = spawn.position;
    run.before = before;
    assert.equal(before.renderer, "webgl");
    assert.ok(
      distance(spawn.position, before.position) > 0.5,
      "the avatar must leave its spawn before the loss",
    );
    assert.ok(before.scoreIds.length > 0, "a collectible was collected");

    // 1. The browser restores the context.
    const lost = await loseContext(page, 250);
    assert.ok(lost.ok, "WEBGL_lose_context is available");
    await page
      .locator("[data-webgl-restoring]")
      .waitFor({ state: "attached", timeout: 2000 });
    run.restoringStatus = await page
      .locator("[data-webgl-restoring]")
      .innerText();
    run.restoredAfterMs = Math.round(await waitForRebuiltWebGL(page, lost.at));
    const after = await observe(page);
    run.after = after;
    run.positionDeltaM = distance(before.position, after.position);
    await page.screenshot({ path: `${EVIDENCE_DIR}/${label}-restored.png` });
    assert.ok(run.restoredAfterMs <= 3000, "WebGL returns within 3 s");
    assert.ok(run.positionDeltaM <= 0.01, "the avatar stays where it was");
    assert.deepEqual(after.scoreIds, before.scoreIds);
    assert.equal(after.gameScore, before.gameScore);
    assert.equal(after.playing, true);

    // 2. That restore worked: once it has run visibly for more than 10 s, a
    // new loss the browser never restores is rebuilt again, after 1.5 s.
    await page.waitForTimeout(10_500);
    const stuck = await loseContext(page, null);
    assert.ok(stuck.ok);
    run.unrestoredRebuiltAfterMs = Math.round(
      await waitForRebuiltWebGL(page, stuck.at),
    );
    run.afterUnrestored = await assertPlayKept(page, before, "unrestored");

    // 3. Backgrounding soon after: the loss arrives while hidden. Nothing is
    // rebuilt until the page is shown, and it is not a failed restore,
    // although this is the third loss within a minute.
    await page.waitForTimeout(2_000);
    await setPageVisibility(page, false);
    const background = await loseContext(page, null);
    assert.ok(background.ok);
    await page.waitForTimeout(2_500);
    assert.equal(
      await page.locator("[data-webgl-restoring]").count(),
      1,
      "a hidden page waits to rebuild",
    );
    const shownAt = await setPageVisibility(page, true);
    run.backgroundRebuiltAfterShownMs = Math.round(
      await waitForRebuiltWebGL(page, shownAt),
    );
    run.afterBackground = await assertPlayKept(page, before, "background");
    run.interruptionsWithinAMinuteThatRestored = 3;

    // 4. Two failed restores: the rebuilt context is lost again within
    // seconds on a visible page, twice. The first still restores.
    const firstFailed = await loseContext(page, 100);
    assert.ok(firstFailed.ok);
    run.firstFailedRestoreRebuiltAfterMs = Math.round(
      await waitForRebuiltWebGL(page, firstFailed.at),
    );
    await assertPlayKept(page, before, "first failed restore");
    const secondFailed = await loseContext(page, 100);
    assert.ok(secondFailed.ok);
    await page.locator(".software-world").waitFor({ timeout: 10_000 });
    const summary = page.locator(".graphics-guidance details summary");
    if (await summary.count()) await summary.first().click();
    run.fallbackText = (
      await page.locator(".graphics-guidance").first().innerText()
    ).slice(0, 500);
    await page.screenshot({ path: `${EVIDENCE_DIR}/${label}-fallback.png` });
    assert.match(run.fallbackText, /interrupted/i);
    assert.match(run.fallbackText, /Check again/);

    run.falseInitializationClaims = await page.evaluate(
      () => window.__contextRestoreText,
    );
    assert.deepEqual(run.falseInitializationClaims, []);
    run.passed = true;
  } catch (error) {
    run.error = String(error).slice(0, 800);
    await page
      .screenshot({ path: `${EVIDENCE_DIR}/${label}-failure.png` })
      .catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

try {
  await scenario("desktop", { viewport: { width: 1280, height: 800 } });
  await scenario("mobile", {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  assert.deepEqual(report.externalRequests, []);
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error).slice(0, 800);
  process.exitCode = 1;
} finally {
  await browser.close();
  await writeFile(
    `${EVIDENCE_DIR}/report.json`,
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report, null, 2));
}
