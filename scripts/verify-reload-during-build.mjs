/**
 * A reload, a crashed tab or a closed and reopened page during the first
 * build keeps the world and the request (RB1); Undo and Redo after a kept
 * partial failure keep the toast honest (RB7); undoing the first build
 * leaves the parcel with a hint (RB10). Fixture generation only.
 *
 * Usage: TEST_URL=http://127.0.0.1:3000 node scripts/verify-reload-during-build.mjs [OUT]
 *
 * For each viewport (1440x900 and 390x844):
 * - interrupt: Create starts a paced first build. Once 3+ objects are
 *   finished the page is reloaded (desktop also crashes the renderer with
 *   CDP Page.crash; the phone also closes the page and opens the session
 *   link in a new one). The finished objects must be back within 2 s of the
 *   load event with "Continue building" and the original prompt in the
 *   composer, never "This Orb is unavailable here". Continue building
 *   finishes the full world, the in-flight record is cleared, and a reload
 *   after that offers nothing. During the build the in-flight writes are
 *   timed at 4x CPU throttling: none may take 50 ms.
 * - undo: a build whose stream is cut after ten objects keeps them with a
 *   red toast. The view is zoomed in, then Undo clears the toast and empties
 *   the world with the parcel back at a new world's framing (100% zoom), the
 *   hint and "Undo the first build" before it; Redo brings Continue building
 *   back.
 * - other tabs (desktop): while the first tab builds, a second tab on the
 *   planet and a duplicated tab on the session link leave the build, its
 *   record, lease and the composer alone; the first tab finishes the world.
 * Requests to model, publication, account, cloud-write and non-loopback
 * endpoints are aborted, so the check makes no inference or cloud writes.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const base = process.env.TEST_URL ?? "http://127.0.0.1:3000";
const output = resolve(
  process.argv[2] ??
    `docs/evidence/reload-during-build/${new Date().toISOString().replace(/[:.]/g, "-")}`,
);
const PROMPT =
  "Make a sunny little island game where I collect five glowing crystals.";
const PACE = Number(process.env.RELOAD_FIXTURE_PACE ?? 3);
const RESTORE_BUDGET_MS = Number(process.env.RELOAD_RESTORE_BUDGET_MS ?? 2000);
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
  desktop: {
    options: { viewport: { width: 1440, height: 900 } },
    interruptions: ["reload", "crash"],
    otherTabs: true,
  },
  phone: {
    options: {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    },
    interruptions: ["reload", "close-reopen"],
  },
};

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
const islandIds = [
  ...new Set(
    island.flatMap((command) =>
      command.type === "reserve_entity" ? [command.entity.id] : [],
    ),
  ),
];
const islandDone = island.at(-1).message;

/** Installed before any page script: when the restored world showed. */
function watchRestore() {
  const state = (window.__reloadCheck = {
    restoredAt: null,
    unavailable: false,
    loadAt: null,
  });
  window.__orbsieInFlightProbe = [];
  // Long tasks, to tell whether any in-flight write was one of them.
  window.__reloadLongTasks = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        window.__reloadLongTasks.push({
          start: entry.startTime,
          end: entry.startTime + entry.duration,
        });
    }).observe({ type: "longtask", buffered: true });
  } catch {
    /* Long tasks are not observable here. */
  }
  window.addEventListener("load", () => {
    state.loadAt = performance.now();
  });
  const check = () => {
    const text = document.querySelector(".toast")?.textContent ?? "";
    if (text.includes("unavailable here")) state.unavailable = true;
    if (
      state.restoredAt === null &&
      text.includes("Your build was interrupted. Kept")
    )
      state.restoredAt = performance.now();
  };
  const observer = new MutationObserver(check);
  const attach = () =>
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  if (document.documentElement) attach();
  else document.addEventListener("readystatechange", attach, { once: true });
}

/** Read IndexedDB and localStorage the way the app wrote them. */
function readLocal(projectId) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("keyval-store");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains("keyval")) {
        db.close();
        resolve({ record: null, library: null, index: null });
        return;
      }
      const store = db.transaction("keyval").objectStore("keyval");
      const record = store.get(`orbsie-in-flight:${projectId}`);
      const library = store.get("orbsie-library");
      store.transaction.oncomplete = () => {
        db.close();
        resolve({
          record: record.result ?? null,
          library: library.result?.[projectId] ?? null,
          index: localStorage.getItem("orbsie-in-flight"),
        });
      };
    };
  });
}

async function openContext(browser, viewport) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    ...viewport.options,
  });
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
  await context.addInitScript(watchRestore);
  return { context, unexpected };
}

function watchPage(page, errors) {
  page.on("pageerror", (error) => errors.push(error.message));
  return page;
}

async function create(page) {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 120_000 });
  await page.locator("#prompt").fill(PROMPT);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.locator("main.app.is-workspace").waitFor({ timeout: 30_000 });
  await page.waitForFunction(
    () => new URL(location.href).searchParams.has("session"),
    null,
    { timeout: 30_000 },
  );
  return page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("orbsie-in-flight") ?? "[]")[0]
        ?.projectId,
  );
}

const toastButton = (page, name) =>
  page.locator(".toast .toast-action", { hasText: name });

async function readyObjects(page) {
  const toggle = page.getByRole("button", { name: "Show objects" });
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
  const rows = page.locator("#object-finder .object-list button");
  const stages = await rows
    .locator(".object-finder-stage")
    .allInnerTexts()
    .catch(() => []);
  await toggle.click();
  return stages.filter((stage) => stage.trim() === "ready").length;
}

async function interrupt(browser, name, viewport, how) {
  const { context, unexpected } = await openContext(browser, viewport);
  const stream = { create: island, edits: [] };
  await installFixtureGeneration(context, { stream, pace: PACE });
  const errors = [];
  let page = watchPage(await context.newPage(), errors);
  try {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const projectId = await create(page);
    assert.ok(projectId, `${name} ${how}: no in-flight record at submit`);
    const atSubmit = await page.evaluate(readLocal, projectId);
    assert.equal(atSubmit.record?.request, PROMPT);
    await expect
      .poll(
        async () =>
          (await page.evaluate(readLocal, projectId)).record?.finished,
        { timeout: 90_000 },
      )
      .toBeGreaterThanOrEqual(3);
    const { probe, longWrites } = await page.evaluate(() => {
      const probe = window.__orbsieInFlightProbe;
      // A write that ran inside a task of 50 ms or more.
      const longWrites = probe.filter(({ at }) =>
        window.__reloadLongTasks.some(
          ({ start, end }) => start <= at && at <= end,
        ),
      ).length;
      return { probe, longWrites };
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const beforeReload = await page.evaluate(readLocal, projectId);
    const sessionUrl = page.url();
    await page.screenshot({ path: join(output, `${name}-${how}-before.png`) });

    if (how === "reload") await page.reload({ waitUntil: "domcontentloaded" });
    else {
      // A crashed renderer fires no pagehide and keeps its writer lease; a
      // closed page is gone too. Either way the session link opens again in
      // a new page (Playwright cannot navigate a crashed one).
      if (how === "crash") {
        const crashed = page.waitForEvent("crash", { timeout: 10_000 });
        void cdp.send("Page.crash").catch(() => undefined);
        await crashed;
      } else await page.close();
      page = watchPage(await context.newPage(), errors);
      await page.goto(sessionUrl, { waitUntil: "domcontentloaded" });
    }
    await expect(toastButton(page, "Continue building")).toBeVisible({
      timeout: 60_000,
    });
    const timing = await page.evaluate(() => {
      const mark = (step) =>
        performance.getEntriesByName(`orbsie-in-flight-restore-${step}`)[0]
          ?.startTime ?? null;
      return {
        ...window.__reloadCheck,
        start: mark("start"),
        world: mark("world"),
        offer: mark("offer"),
      };
    });
    const loadAt = timing.loadAt ?? timing.restoredAt;
    // The finished objects are back when the restore installs the world.
    const sinceLoad = (timing.world ?? timing.restoredAt) - loadAt;
    const restored = await page.evaluate(readLocal, projectId);
    const toastText = await page.locator(".toast .toast-copy").innerText();
    // The request is back in the composer with the offer.
    await expect(page.locator("#prompt")).toHaveValue(PROMPT, {
      timeout: 2_000,
    });
    const composer = await page.locator("#prompt").inputValue();
    const visibleReady = await readyObjects(page);
    await page.screenshot({
      path: join(output, `${name}-${how}-restored.png`),
    });
    assert.equal(timing.unavailable, false, `${name} ${how}: unavailable`);
    assert.ok(
      sinceLoad <= RESTORE_BUDGET_MS,
      `${name} ${how}: restored ${Math.round(sinceLoad)} ms after load`,
    );
    assert.equal(composer, PROMPT, `${name} ${how}: prompt not refilled`);
    assert.match(toastText, /Kept \d+ finished objects?\./);
    assert.ok(restored.library, `${name} ${how}: kept world not saved`);
    const keptIds = restored.library.entities.map(({ id }) => id);
    assert.ok(keptIds.length >= 3, `${name} ${how}: ${keptIds.length} kept`);
    assert.equal(visibleReady, keptIds.length);
    assert.equal(restored.record?.finished, keptIds.length);

    // Continue building streams what the interrupted build had left.
    stream.edits.push([
      ...island.filter(
        (command) =>
          command.type !== "commit_revision" &&
          !keptIds.includes(command.entity?.id ?? command.id),
      ),
      island.at(-1),
    ]);
    await toastButton(page, "Continue building").click();
    await expect(page.getByText(islandDone, { exact: true })).toBeVisible({
      timeout: 120_000,
    });
    await expect
      .poll(async () => (await page.evaluate(readLocal, projectId)).record, {
        timeout: 10_000,
      })
      .toBeNull();
    const finished = await page.evaluate(readLocal, projectId);
    assert.deepEqual(
      finished.library.entities.map(({ id }) => id).sort(),
      [...islandIds].sort(),
      `${name} ${how}: world incomplete`,
    );
    assert.ok(!finished.index || finished.index === "[]");

    // A reload after the completed build offers nothing.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator("main.app.is-workspace").waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    assert.equal(await toastButton(page, "Continue building").count(), 0);
    assert.equal(await readyObjects(page), islandIds.length);
    await page.screenshot({
      path: join(output, `${name}-${how}-complete.png`),
    });
    assert.deepEqual(unexpected, [], `${name} ${how}: external requests`);
    assert.deepEqual(
      errors.filter((message) => !/Target crashed|crash/i.test(message)),
      [],
      `${name} ${how}: page errors`,
    );
    return {
      kept: keptIds.length,
      recordBeforeReload: beforeReload.record?.finished,
      worldBackMsAfterLoad: Math.round(sinceLoad),
      offerShownMsAfterLoad: Math.round(timing.restoredAt - loadAt),
      restoreStartMsAfterLoad: Math.round(timing.start - loadAt),
      worldBackMsAfterNavigation: Math.round(timing.world ?? timing.restoredAt),
      toast: toastText,
      inFlightWrites4x: {
        count: probe.length,
        inLongTasks: longWrites,
        // Keeping the finished part; the IndexedDB copy that follows in the
        // same task is covered by inLongTasks.
        maxKeepMs:
          Math.round(Math.max(0, ...probe.map(({ ms }) => ms)) * 10) / 10,
      },
    };
  } finally {
    await context.close();
  }
}

/**
 * While the first tab still builds, a second tab on the planet and a
 * duplicated tab (same sessionStorage) on the session link leave the build,
 * its record, its lease and the composer alone, and the first tab finishes.
 */
async function otherTabs(browser, name, viewport) {
  const { context, unexpected } = await openContext(browser, viewport);
  const stream = { create: island, edits: [] };
  // Slow enough that the build outlasts both other tabs.
  await installFixtureGeneration(context, { stream, pace: 12 });
  const errors = [];
  const page = watchPage(await context.newPage(), errors);
  const owner = (id) =>
    JSON.parse(localStorage.getItem(`orbsie-writer:${id}`) ?? "null")?.owner;
  try {
    const projectId = await create(page);
    await expect
      .poll(
        async () =>
          (await page.evaluate(readLocal, projectId)).record?.finished,
        { timeout: 90_000 },
      )
      .toBeGreaterThanOrEqual(2);
    const writer = await page.evaluate(owner, projectId);
    assert.ok(writer, `${name} other tabs: no writer lease`);

    // The home page in a second tab.
    const planet = watchPage(await context.newPage(), errors);
    await planet.goto(base, { waitUntil: "domcontentloaded" });
    await planet
      .locator("main.app[data-renderer-availability=ready]")
      .waitFor({ timeout: 120_000 });
    await planet.waitForTimeout(3000);
    const second = {
      composer: await planet.locator("#prompt").inputValue(),
      toasts: await planet.locator(".toast").allInnerTexts(),
      resume: await planet.getByRole("button", { name: /Resume/ }).count(),
    };
    await planet.screenshot({ path: join(output, `${name}-second-tab.png`) });
    await planet.close();
    const afterPlanet = await page.evaluate(readLocal, projectId);
    assert.equal(second.composer, "", `${name} second tab: prompt copied`);
    assert.equal(second.resume, 0, `${name} second tab: Resume offered`);
    assert.ok(
      !second.toasts.some((text) => /interrupted/.test(text)),
      `${name} second tab: ${second.toasts.join(" | ")}`,
    );
    assert.equal(afterPlanet.library, null, `${name} second tab: library`);
    assert.equal(afterPlanet.record?.request, PROMPT);

    // Chrome's Duplicate tab copies sessionStorage and opens the session link.
    const tabSession = await page.evaluate(() =>
      sessionStorage.getItem("orbsie-tab-session"),
    );
    const duplicate = watchPage(await context.newPage(), errors);
    await duplicate.addInitScript((id) => {
      if (!sessionStorage.getItem("orbsie-tab-session"))
        sessionStorage.setItem("orbsie-tab-session", id);
    }, tabSession);
    await duplicate.goto(page.url(), { waitUntil: "domcontentloaded" });
    await expect(duplicate.locator(".toast")).toContainText(
      "This build is still open in another tab.",
      { timeout: 60_000 },
    );
    const copy = {
      composer: await duplicate.locator("#prompt").inputValue(),
      continueBuilding: await toastButton(
        duplicate,
        "Continue building",
      ).count(),
    };
    await duplicate.screenshot({ path: join(output, `${name}-duplicate.png`) });
    await duplicate.close();
    assert.equal(copy.composer, "", `${name} duplicate: prompt copied`);
    assert.equal(copy.continueBuilding, 0);
    assert.equal(await page.evaluate(owner, projectId), writer);
    assert.equal((await page.evaluate(readLocal, projectId)).library, null);

    // The first tab never noticed, and finishes the whole world.
    await expect(page.getByText(islandDone, { exact: true })).toBeVisible({
      timeout: 180_000,
    });
    assert.equal(
      await page
        .locator(".toast", { hasText: /Another tab|read-only/ })
        .count(),
      0,
    );
    await expect
      .poll(async () => (await page.evaluate(readLocal, projectId)).record, {
        timeout: 10_000,
      })
      .toBeNull();
    const finished = await page.evaluate(readLocal, projectId);
    assert.deepEqual(
      finished.library.entities.map(({ id }) => id).sort(),
      [...islandIds].sort(),
      `${name} other tabs: world incomplete`,
    );
    await page.screenshot({
      path: join(output, `${name}-other-tabs-complete.png`),
    });
    assert.deepEqual(unexpected, [], `${name} other tabs: external requests`);
    assert.deepEqual(errors, [], `${name} other tabs: page errors`);
    return { second, duplicate: copy };
  } finally {
    await context.close();
  }
}

async function undoAfterKeptFailure(browser, name, viewport) {
  const { context, unexpected } = await openContext(browser, viewport);
  await installFixtureGeneration(context, { fixture: "stream-cut" });
  const errors = [];
  const page = watchPage(await context.newPage(), errors);
  try {
    await create(page);
    await expect(toastButton(page, "Continue building")).toBeVisible({
      timeout: 90_000,
    });
    await expect(page.locator(".toast.error")).toBeVisible();
    const failure = await page.locator(".toast .toast-copy").innerText();
    await page.screenshot({ path: join(output, `${name}-undo-failure.png`) });
    // The user moves in close; undoing the first build still shows the
    // parcel as a new world arrives (the default framing, 100% zoom).
    const zoomIn = page.getByRole("button", { name: /^Zoom in, currently / });
    await zoomIn.click();
    await zoomIn.click();
    const zoomedIn = await zoomIn.getAttribute("aria-label");
    assert.notEqual(zoomedIn, "Zoom in, currently 100%");
    const undo = page.getByRole("button", { name: "Undo last change" });
    assert.equal(await undo.getAttribute("title"), "Undo the first build");
    await undo.click();
    await expect(page.locator(".toast.error")).toHaveCount(0);
    await expect(page.locator(".toast")).toContainText("First build undone.");
    assert.equal(await toastButton(page, "Continue building").count(), 0);
    await page.screenshot({ path: join(output, `${name}-undo-notice.png`) });
    // Once the note leaves, the empty parcel keeps a hint in its place.
    await expect(page.locator(".toast")).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator(".scene-caption")).toBeVisible();
    await expect(page.locator(".scene-caption")).toContainText(
      "This world is empty. Redo brings your build back",
    );
    // The parcel stays: the workspace and its ground are still there, framed
    // as a new world's (no close-up of where the objects were).
    await expect(page.locator("main.app.is-workspace")).toBeVisible();
    await expect(zoomIn).toHaveAttribute(
      "aria-label",
      "Zoom in, currently 100%",
    );
    await expect(
      page.locator('canvas[data-navigation-settled="true"]'),
    ).toHaveCount(1, { timeout: 10_000 });
    await page.screenshot({ path: join(output, `${name}-undo-empty.png`) });
    await page.getByRole("button", { name: "Redo last change" }).click();
    await expect(toastButton(page, "Continue building")).toBeVisible();
    await expect(page.locator(".toast.error")).toHaveCount(0);
    const redone = await page.locator(".toast .toast-copy").innerText();
    assert.match(redone, /Continue building to finish the rest\./);
    await page.screenshot({ path: join(output, `${name}-undo-redo.png`) });
    assert.deepEqual(unexpected, [], `${name} undo: external requests`);
    assert.deepEqual(errors, [], `${name} undo: page errors`);
    return { failure, redone };
  } finally {
    await context.close();
  }
}

await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const report = { base, pace: PACE, budgetMs: RESTORE_BUDGET_MS, checks: {} };
try {
  // RELOAD_ONLY=desktop-crash,phone-undo runs only those checks.
  const only = process.env.RELOAD_ONLY?.split(",");
  const wanted = (check) => !only || only.includes(check);
  for (const [name, viewport] of Object.entries(viewports)) {
    for (const how of viewport.interruptions)
      if (wanted(`${name}-${how}`))
        report.checks[`${name}-${how}`] = await interrupt(
          browser,
          name,
          viewport,
          how,
        );
    if (wanted(`${name}-undo`))
      report.checks[`${name}-undo`] = await undoAfterKeptFailure(
        browser,
        name,
        viewport,
      );
    if (viewport.otherTabs && wanted(`${name}-other-tabs`))
      report.checks[`${name}-other-tabs`] = await otherTabs(
        browser,
        name,
        viewport,
      );
  }
  for (const [check, result] of Object.entries(report.checks))
    if (result.inFlightWrites4x)
      assert.ok(
        result.inFlightWrites4x.maxKeepMs < 50 &&
          result.inFlightWrites4x.inLongTasks === 0,
        `${check}: an in-flight write made a task of 50 ms or more at 4x`,
      );
} finally {
  await browser.close();
  await writeFile(
    join(output, "report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
}
console.log(JSON.stringify({ status: "passed", output, ...report }, null, 2));
