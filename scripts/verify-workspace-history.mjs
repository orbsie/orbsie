/**
 * Browser Back/Forward in the editor, on fixture generation only.
 *
 * Usage: TEST_URL=http://127.0.0.1:3000 node scripts/verify-workspace-history.mjs
 *
 * Runs the journey twice by default (HISTORY_NAVIGATION=browser,page):
 * - browser: Back and Forward go through Chromium's own navigation
 *   controller (an unpacked extension calling chrome.tabs.goBack), like the
 *   toolbar button or the Android Back gesture. That path skips entries the
 *   history-manipulation intervention marked skippable, so it catches entries
 *   pushed without user activation.
 * - page: Playwright page.goBack() and page.goForward().
 * Headless Chromium does not reliably reproduce that intervention, so every
 * run also records pushState calls made after a Back or Forward with no
 * trusted input since, and fails if there are any. Such an entry has no user
 * activation, and real Chromium lets the next browser Back skip the planet.
 * Requests to model, publication, account, cloud-write and non-loopback
 * endpoints are aborted, so the check makes no inference or cloud writes.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const base = process.env.TEST_URL ?? "http://127.0.0.1:3000";
const modes = (process.env.HISTORY_NAVIGATION ?? "browser,page")
  .split(",")
  .map((mode) => mode.trim())
  .filter(Boolean);
for (const mode of modes)
  assert(["browser", "page"].includes(mode), `Unknown mode ${mode}`);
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
const browserArgs = [
  "--no-sandbox",
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
];
// Stands in for whatever site the user came from.
const outside = "data:text/html,<title>Outside Orbsie</title>";
const report = { modes: {} };

async function openContext(mode, scratch) {
  const options = {
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  };
  if (mode === "page") {
    const browser = await chromium.launch({ headless: true, args: browserArgs });
    const context = await browser.newContext(options);
    return {
      context,
      close: () => browser.close(),
      back: (page) => page.goBack(),
      forward: (page) => page.goForward(),
    };
  }
  const extension = join(scratch, "extension");
  await mkdir(extension, { recursive: true });
  await writeFile(
    join(extension, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "Orbsie history check",
      version: "1",
      permissions: ["tabs"],
      background: { service_worker: "worker.js" },
    }),
  );
  await writeFile(
    join(extension, "worker.js"),
    `self.navigate = async (origin, step) => {
      const [tab] = (await chrome.tabs.query({})).filter((tab) =>
        tab.url?.startsWith(origin),
      );
      if (!tab) throw Error("No Orbsie tab");
      await (step < 0 ? chrome.tabs.goBack(tab.id) : chrome.tabs.goForward(tab.id));
    };`,
  );
  // Extensions need full Chromium (new headless), not the headless shell.
  const context = await chromium.launchPersistentContext(
    join(scratch, "profile"),
    {
      ...options,
      channel: "chromium",
      headless: true,
      args: [
        ...browserArgs,
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
      ],
    },
  );
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const origin = new URL(base).origin;
  const navigate = (step) =>
    worker.evaluate(([origin, step]) => self.navigate(origin, step), [
      origin,
      step,
    ]);
  return {
    context,
    close: () => context.close(),
    back: () => navigate(-1),
    forward: () => navigate(1),
  };
}

async function runJourney(mode) {
  const result = { external: [], blocked: [], pageErrors: [], steps: {} };
  const scratch = await mkdtemp(join(tmpdir(), "orbsie-history-"));
  const session = await openContext(mode, scratch);
  try {
    const { context } = session;
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
        if (["http:", "https:"].includes(url.protocol)) {
          result.external.push(url.origin);
          return route.abort();
        }
        return route.fallback();
      }
      const write = !["GET", "HEAD"].includes(request.method());
      if (
        url.pathname.startsWith("/api/") &&
        (blocked.some((pattern) => pattern.test(url.pathname)) ||
          (write &&
            blockedWrites.some((pattern) => pattern.test(url.pathname))))
      ) {
        result.blocked.push(`${request.method()} ${url.pathname}`);
        return route.abort();
      }
      return route.fallback();
    });
    await installFixtureGeneration(context);
    await context.addInitScript(() => {
      const record = { popstate: -1, input: -1, pushes: [] };
      window.__orbsieHistoryPushesAfterBack = record.pushes;
      addEventListener(
        "popstate",
        () => (record.popstate = performance.now()),
        true,
      );
      for (const type of ["pointerdown", "mousedown", "keydown", "touchend"])
        addEventListener(
          type,
          (event) => {
            if (event.isTrusted) record.input = performance.now();
          },
          true,
        );
      const pushState = History.prototype.pushState;
      History.prototype.pushState = function (...args) {
        if (record.popstate > record.input) record.pushes.push(String(args[2]));
        return pushState.apply(this, args);
      };
    });
    const page = context.pages()[0] ?? (await context.newPage());
    page.setDefaultTimeout(30_000);
    page.on("pageerror", (error) => result.pageErrors.push(error.message));
    const back = () => session.back(page);
    const forward = () => session.forward(page);
    const state = async () => {
      assert(
        page.url().startsWith(base),
        `Left Orbsie for ${page.url().slice(0, 60)}`,
      );
      return page.evaluate(() => ({
        url: location.pathname + location.search,
        entry: history.state?.orbsie
          ? { orbsie: history.state.orbsie, projectId: history.state.projectId }
          : null,
        length: history.length,
        workspace: document.querySelector(".workspace-heading h2")?.textContent,
        resume: Boolean(document.querySelector(".resume-pill")),
        leaveChoice: Boolean(document.querySelector(".leave-build-choice")),
      }));
    };
    const prompt = page.getByPlaceholder("What experience to build?");
    const create = async (text) => {
      await prompt.fill(text);
      await page.getByRole("button", { name: "Create", exact: true }).click();
    };
    // The planet itself, on Orbsie: the heading is gone and the composer is
    // back. A Back that left Orbsie fails the origin check in state().
    const onPlanet = async () => {
      await page.locator(".workspace-heading").waitFor({ state: "detached" });
      await state();
      await prompt.waitFor();
      return state();
    };

    await page.goto(outside);
    await page.goto(base);
    await prompt.waitFor();
    const start = await state();
    await create(
      "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal.",
    );
    await page
      .getByText(/Your island is alive!|Your little garden is ready\./)
      .first()
      .waitFor({ timeout: 90_000 });
    await page.waitForFunction(
      () => !document.querySelector(".authoring-activity-message .pulse-orb"),
      null,
      { timeout: 60_000 },
    );
    const built = await state();
    assert.equal(built.entry?.orbsie, "workspace");
    assert.equal(
      built.length,
      start.length + 1,
      "Opening a world adds one entry.",
    );
    assert.match(built.url, /session=/);
    result.steps.built = built;

    await back();
    await page.locator(".resume-pill").waitFor();
    const backed = await onPlanet();
    assert.doesNotMatch(backed.url, /session=/);
    result.steps.back = backed;

    await forward();
    await page.locator(".workspace-heading h2").waitFor();
    const forwarded = await state();
    assert.equal(
      forwarded.workspace,
      built.workspace,
      "Forward reopens the world.",
    );
    assert.equal(forwarded.entry?.projectId, built.entry.projectId);
    result.steps.forward = forwarded;

    // Reopening clears the Resume pill until the next save, so wait for the
    // planet itself here.
    await page.getByRole("button", { name: "Back to planet" }).click();
    const planet = await onPlanet();
    assert.equal(planet.entry, null, "Back to planet pops the pushed entry.");
    result.steps.backToPlanet = planet;

    const choice = page.getByRole("alertdialog", {
      name: "Your world is still building",
    });
    const startBuild = async (text) => {
      await create(text);
      await page.locator(".workspace-heading h2").waitFor();
      return state();
    };
    const askOnBack = async (building) => {
      await back();
      await choice.waitFor();
      await page.waitForFunction(() => history.state?.orbsie === "workspace");
      const asked = await state();
      assert.equal(asked.entry?.orbsie, "workspace", "Back mid-build stays.");
      assert.equal(asked.length, building.length, "Asking adds no entry.");
      assert.match(asked.url, /session=/);
      return asked;
    };

    // Back, then Back again with no other input: the user's activation is
    // long spent, which is when an entry pushed by the page would be skipped.
    const building = await startBuild(
      "Make a tiny meadow where I collect three glowing berries and reach a portal.",
    );
    result.steps.askedWhileBuilding = await askOnBack(building);
    await back();
    const stopped = await onPlanet();
    assert.doesNotMatch(stopped.url, /session=/);
    result.steps.secondBack = stopped;

    const rebuilding = await startBuild(
      "Make a tiny meadow where I collect three glowing berries and reach a portal.",
    );
    await askOnBack(rebuilding);
    await choice.getByRole("button", { name: "Keep building" }).click();
    await choice.waitFor({ state: "detached" });
    const kept = await state();
    assert.equal(kept.entry?.orbsie, "workspace");
    assert.equal(kept.length, rebuilding.length, "Keep building adds no entry.");
    result.steps.keptBuilding = kept;
    // Back to planet during a build asks through the same choice first.
    await page.getByRole("button", { name: "Back to planet" }).click();
    if (await choice.isVisible().catch(() => false)) {
      result.steps.backButtonAskedWhileBuilding = true;
      await choice.getByRole("button", { name: "Stop and go back" }).click();
    }
    result.steps.backToPlanetAfterKeep = await onPlanet();

    result.pushesWithoutInputAfterBack = await page.evaluate(
      () => window.__orbsieHistoryPushesAfterBack,
    );
    // The planet entry stays an ordinary entry: one more Back leaves Orbsie
    // for the page the user came from, not past it.
    await back();
    await page.waitForURL((url) => url.protocol === "data:");
    result.steps.leftOrbsie = page.url().slice(0, 40);

    assert.deepEqual(result.external, []);
    assert.deepEqual(result.pageErrors, []);
    assert.deepEqual(
      result.pushesWithoutInputAfterBack,
      [],
      "Orbsie added a history entry after Back without user input.",
    );
    result.status = "passed";
  } catch (error) {
    result.status = "failed";
    result.error = error instanceof Error ? error.message : String(error);
  } finally {
    await session.close();
    await rm(scratch, { recursive: true, force: true });
  }
  return result;
}

for (const mode of modes) {
  report.modes[mode] = await runJourney(mode);
  if (report.modes[mode].status !== "passed") process.exitCode = 1;
}
report.status = process.exitCode ? "failed" : "passed";
console.log(JSON.stringify(report, null, 2));
