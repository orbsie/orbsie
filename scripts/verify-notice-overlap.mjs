#!/usr/bin/env node
// Measure where workspace notices rest at phone and narrow desktop sizes,
// and whether any of them covers a control. Each size builds the island
// fixture (scripts/fixture-generation.mjs), then shows notices the app
// produces, from one line to the longest, through the editor's own store,
// and measures getBoundingClientRect() of the notice against every visible
// control. Model, review, publish and account APIs are blocked, and so is
// every non-loopback host, so no provider calls are made.
//
// Usage:
//   TEST_URL=http://127.0.0.1:3000 node scripts/verify-notice-overlap.mjs <evidence directory>
// Options (environment):
//   NOTICE_SIZES     comma list of sizes below (default: all)
//   NOTICE_STATES    comma list of edit, edit-closed (the sheet collapsed)
//                    and play (default: all)
//   NOTICE_RENDERER  gpu or swiftshader (default: swiftshader)
//   NOTICE_PLAY=0    skip the Play checks
//
// A run fails when a notice, collapsed or expanded, overlaps a top-bar,
// heading, toolbar, navigation or chat control, leaves the viewport, or
// (for notices without actions) rests over the framed world while the
// editor keeps a notice band clear of it; when an error or a message with
// actions shows "More"; or when "Less" has a touch target under 24px.
// Sizes in KNOWN_FAILING are measured and their failures listed, but they
// do not fail the run. The report, a table and screenshots go to the
// evidence directory.
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const output = process.argv[2];
if (!output || process.argv.length !== 3)
  throw Error(
    "Usage: node scripts/verify-notice-overlap.mjs <evidence directory>",
  );
const evidence = resolve(output);
await mkdir(evidence, { recursive: true });

const origin = process.env.TEST_URL ?? "http://127.0.0.1:3000";
const renderer = process.env.NOTICE_RENDERER ?? "swiftshader";
const checkPlay = process.env.NOTICE_PLAY !== "0";
const PROMPT =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.";
const DONE = "Your island is alive!";
const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const phone = (width, height) => ({
  viewport: { width, height },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent: MOBILE_UA,
});
const desktop = (width, height) => ({ viewport: { width, height } });
const SIZES = {
  "320x568": phone(320, 568),
  "360x620": phone(360, 620),
  "375x667": phone(375, 667),
  "390x844": phone(390, 844),
  "600x800": desktop(600, 800),
  "650x900": desktop(650, 900),
  // Narrow landscape desktop windows; 650x420 is a known failure (below).
  "640x480": desktop(640, 480),
  "650x420": desktop(650, 420),
  // Landscape phones keep their own notice bands.
  "844x390": phone(844, 390),
  "568x320": phone(568, 320),
};
// Notices the app shows, shortest to longest. The title in the cross-tab
// notice is as long as a generated title gets.
const NOTICES = [
  { id: "saved", text: "Your world is saved on this device." },
  {
    id: "catalog",
    text: "Catalog description used because the request is too large for preview views.",
  },
  {
    id: "cross-tab",
    text: "You can edit this world here now. Unsaved changes from this tab were kept as “Sunny Crystal Island Adventure”.",
  },
  {
    id: "kept",
    text: "Kept 12 finished objects: crystals, platforms, trees and the pond. They were saved on this device as “Sunny Crystal Island Adventure (recovered)”.",
  },
  {
    id: "review",
    text: "The correction was applied; the final review still found: the third moving platform starts inside the pond's rim, so the player can fall between it and the shore before it moves, and two crystals sit behind the portal where the default camera cannot show them.",
  },
  {
    id: "error",
    error: true,
    text: "The build stopped before the island was finished. Your finished objects are kept; try again or download diagnostics to report it.",
  },
];
// Known limitation: 650x420 is shorter than the workspace's 600px minimum,
// so the page scrolls, and a notice resting in the heading row
// (over-world) is out of view while the page is scrolled to the chat. A fix
// needs a notice placement anchored to the window when the workspace is
// taller than it. Its failures are reported, not counted; a known-failing
// size that passes is reported so it can leave this list.
const KNOWN_FAILING = new Set(["650x420"]);
const sizeNames = (process.env.NOTICE_SIZES ?? Object.keys(SIZES).join(","))
  .split(",")
  .filter(Boolean);
for (const name of sizeNames)
  if (!SIZES[name]) throw Error(`Unknown size ${name}.`);
const STATES = ["edit", "edit-closed", "play"];
const stateNames = (
  process.env.NOTICE_STATES ??
  STATES.filter((state) => checkPlay || state !== "play").join(",")
)
  .split(",")
  .filter(Boolean);
for (const name of stateNames)
  if (!STATES.includes(name)) throw Error(`Unknown state ${name}.`);
/** WCAG 2.2 target size (minimum) for "Less", which sits inline in text. */
const MIN_TOGGLE_TARGET_PX = 24;

// The page measures the free frame with the editor's own code.
const frameBundle = await build({
  stdin: {
    contents: `export { measureEditorFrameViewport } from "./src/lib/editor-frame-viewport";
      export { WORLD_NAVIGATION_FRAME_MARGIN } from "./src/lib/world-navigation";`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  globalName: "__noticeFrame",
});

const BLOCKED = [
  /^\/api\/generate\/review/,
  /^\/api\/generate\/campaign/,
  /^\/api\/chatgpt\//,
  /^\/api\/provider-session/,
  /^\/api\/models/,
  /^\/api\/generation-diagnostics/,
  /^\/api\/publish/,
  /^\/api\/waitlist/,
  /^\/api\/auth\/sign-/,
  /^\/api\/trial\/reset-recent/,
];
const BLOCKED_WRITES = [
  /^\/api\/projects/,
  /^\/api\/generation-runs/,
  /^\/api\/generated-models/,
  /^\/api\/orb-session/,
];

/** Show a notice or error through the editor's store, as the app does. */
function showNotice(page, { text, error }) {
  return page.evaluate(
    ({ text, error }) => {
      const root = document.querySelector("main.app");
      const key =
        root && Object.keys(root).find((k) => k.startsWith("__reactFiber$"));
      let fiber = key ? root[key] : null;
      while (fiber) {
        for (
          let hook = fiber.memoizedState;
          hook && typeof hook === "object" && "next" in hook;
          hook = hook.next
        ) {
          const value = hook.memoizedState;
          if (
            value &&
            typeof value === "object" &&
            typeof value.set === "function" &&
            "notice" in value &&
            "error" in value
          ) {
            value.set(
              error ? { error: text, notice: "" } : { notice: text, error: "" },
            );
            return true;
          }
        }
        fiber = fiber.return;
      }
      return false;
    },
    { text, error: Boolean(error) },
  );
}

async function waitForStableToast(page) {
  await page.locator(".toast").waitFor({ timeout: 5_000 });
  let previous = "";
  for (let frame = 0; frame < 40; frame++) {
    const current = await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => {
            const box = document
              .querySelector(".toast")
              ?.getBoundingClientRect();
            done(
              box
                ? [box.x, box.y, box.width, box.height]
                    .map((v) => v.toFixed(1))
                    .join()
                : "",
            );
          }),
        ),
    );
    if (current && current === previous) return;
    previous = current;
  }
}

/** Every visible control outside the notice, its region and box. */
function measure(page) {
  return page.evaluate(() => {
    const toast = document.querySelector(".toast");
    const rect = (element) => {
      const box = element.getBoundingClientRect();
      return {
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
      };
    };
    const regions = [
      ["topbar", ".topbar"],
      ["heading", ".workspace-heading"],
      ["toolbar", ".play-toolbar"],
      ["navigation", ".world-navigation-controls, .editor-camera-controls"],
      ["sheet", ".chat-panel"],
      ["touch", ".touch-controls"],
      ["hud", ".game-hud-stack, .game-hud"],
    ];
    const visible = (element) => {
      const box = element.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) return false;
      for (let node = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          Number(style.opacity) < 0.05
        )
          return false;
      }
      return true;
    };
    const controls = [];
    for (const element of document.querySelectorAll(
      "button, a[href], input, textarea, select, [role=button], .workspace-heading h2",
    )) {
      if (toast?.contains(element) || !visible(element)) continue;
      const region = regions.find(([, selector]) =>
        element.closest(selector),
      )?.[0];
      if (!region) continue;
      controls.push({
        region,
        name: (
          element.getAttribute("aria-label") ||
          element.textContent ||
          element.tagName
        )
          .trim()
          .slice(0, 40),
        ...rect(element),
      });
    }
    const editor = document.querySelector(".app.is-workspace:not(.is-public)");
    const copy = toast?.querySelector(".toast-copy");
    const copyStyle = copy && getComputedStyle(copy);
    const lineHeight = copyStyle
      ? Number.parseFloat(copyStyle.lineHeight)
      : NaN;
    const copyHeight = copy
      ? copy.clientHeight -
        Number.parseFloat(copyStyle.paddingTop) -
        Number.parseFloat(copyStyle.paddingBottom)
      : NaN;
    const more = toast?.querySelector(".toast-more");
    // Text scrolls when the copy or the notice is a scroller with more
    // content than room.
    const scrolls = [copy, toast].some(
      (element) =>
        element &&
        ["auto", "scroll"].includes(getComputedStyle(element).overflowY) &&
        element.scrollHeight > element.clientHeight + 1,
    );
    // The free frame that framed content fills (src/lib/editor-frame-viewport.ts).
    const canvas = document.querySelector(
      "canvas[data-navigation-settled], .software-world canvas",
    );
    const viewport =
      canvas &&
      window.__noticeFrame.measureEditorFrameViewport(canvas.parentElement);
    const canvasBox = canvas?.getBoundingClientRect();
    const ndc = viewport?.frameViewport;
    const free = ndc && {
      left: canvasBox.left + ((ndc.left + 1) / 2) * canvasBox.width,
      right: canvasBox.left + ((ndc.right + 1) / 2) * canvasBox.width,
      top: canvasBox.top + ((1 - ndc.top) / 2) * canvasBox.height,
      bottom: canvasBox.top + ((1 - ndc.bottom) / 2) * canvasBox.height,
    };
    // Framed content keeps this margin of the free frame clear on each side.
    const margin = window.__noticeFrame.WORLD_NAVIGATION_FRAME_MARGIN;
    const frame = free && {
      left: free.left + margin * (free.right - free.left),
      right: free.right - margin * (free.right - free.left),
      top: free.top + margin * (free.bottom - free.top),
      bottom: free.bottom - margin * (free.bottom - free.top),
    };
    return {
      frame,
      viewport: { width: innerWidth, height: innerHeight },
      pointer: matchMedia("(pointer: coarse)").matches ? "coarse" : "fine",
      noticeBand: editor?.dataset.noticeBand ?? null,
      sheet: editor?.classList.contains("sheet-open")
        ? "open"
        : editor?.classList.contains("sheet-closed")
          ? "closed"
          : null,
      toast: toast && {
        ...rect(toast),
        passing: !toast.matches(".error, :has(> .toast-actions)"),
        lines: Number.isFinite(lineHeight)
          ? Math.round(copyHeight / lineHeight)
          : null,
        scrolls,
        clamped: copy ? copy.scrollHeight > copy.clientHeight + 1 : false,
        more: more
          ? { expanded: more.getAttribute("aria-expanded"), ...rect(more) }
          : null,
      },
      controls,
    };
  });
}

function overlaps(toast, controls) {
  const hits = [];
  for (const control of controls) {
    const x =
      Math.min(toast.right, control.right) - Math.max(toast.left, control.left);
    const y =
      Math.min(toast.bottom, control.bottom) - Math.max(toast.top, control.top);
    if (x > 0.5 && y > 0.5)
      hits.push({
        region: control.region,
        name: control.name,
        px2: Math.round(x * y),
      });
  }
  return hits;
}

/** Area of the notice over the free frame that framed content fills. */
function frameOverlap(toast, frame) {
  if (!frame) return 0;
  const x =
    Math.min(toast.right, frame.right) - Math.max(toast.left, frame.left);
  const y =
    Math.min(toast.bottom, frame.bottom) - Math.max(toast.top, frame.top);
  return x > 0.5 && y > 0.5 ? Math.round(x * y) : 0;
}

/** Over the heading row is where WP16 rests passing notices on short phones. */
function headingRowRest(measured) {
  return measured.noticeBand === "over-world" && measured.toast?.passing;
}

const args =
  renderer === "gpu"
    ? [
        "--use-gl=angle",
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
        "--enable-gpu",
      ]
    : [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ];
const browser = await chromium.launch({ headless: true, args });
const report = { origin, renderer, runs: {} };
const table = [];
let failed = false;
try {
  for (const sizeName of sizeNames) {
    const options = SIZES[sizeName];
    const run = {
      external: [],
      blocked: [],
      pageErrors: [],
      failures: [],
      states: {},
    };
    report.runs[sizeName] = run;
    const context = await browser.newContext({
      serviceWorkers: "block",
      ...options,
    });
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
        if (url.protocol === "http:" || url.protocol === "https:") {
          run.external.push(`${request.method()} ${request.url()}`);
          return route.abort();
        }
        return route.fallback();
      }
      const write = !["GET", "HEAD"].includes(request.method());
      if (
        url.pathname.startsWith("/api/") &&
        (BLOCKED.some((pattern) => pattern.test(url.pathname)) ||
          (write &&
            BLOCKED_WRITES.some((pattern) => pattern.test(url.pathname))))
      ) {
        run.blocked.push(`${request.method()} ${url.pathname}`);
        return route.abort();
      }
      return route.fallback();
    });
    // Registered after the blocklist, so it handles /api/generate first.
    await installFixtureGeneration(context);
    await context.addInitScript({
      content: `${frameBundle.outputFiles[0].text}\nwindow.__noticeFrame = __noticeFrame;`,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on("pageerror", (error) =>
      run.pageErrors.push(error.message.slice(0, 300)),
    );
    const tap = (locator) =>
      options.hasTouch ? locator.tap() : locator.click();
    try {
      await page.goto(origin, { waitUntil: "domcontentloaded" });
      await page
        .locator("main.app[data-renderer-availability=ready]")
        .waitFor({ timeout: 120_000 });
      const prompt = page.locator("#prompt");
      await prompt.click();
      await prompt.fill(PROMPT);
      await tap(page.getByRole("button", { name: "Create", exact: true }));
      await page
        .getByText(DONE, { exact: false })
        .first()
        .waitFor({ timeout: 120_000 });
      await page
        .locator(".authoring-activity-message .pulse-orb")
        .first()
        .waitFor({ state: "detached", timeout: 30_000 })
        .catch(() => {});
      await page
        .locator('canvas[data-navigation-settled="true"]')
        .first()
        .waitFor({ timeout: 30_000 })
        .catch(() => {});
      await page.waitForTimeout(800);
      const enterState = {
        edit: async () => true,
        // Collapse the chat sheet; the camera reframes for its band.
        "edit-closed": async () => {
          const collapse = page.getByRole("button", {
            name: "Collapse chat",
            exact: true,
          });
          if (!(await collapse.isVisible().catch(() => false))) return false;
          await tap(collapse);
          await page
            .locator("main.app.sheet-closed")
            .waitFor({ timeout: 5_000 });
          await page.waitForTimeout(400);
          await page
            .locator('canvas[data-navigation-settled="true"]')
            .first()
            .waitFor({ timeout: 10_000 })
            .catch(() => {});
          return true;
        },
        play: async () => {
          await tap(page.locator(".play-toolbar button", { hasText: /^Play/ }));
          await page.waitForTimeout(1_200);
          return true;
        },
      };
      for (const state of stateNames) {
        if (!(await enterState[state]())) {
          run.skippedStates = [...(run.skippedStates ?? []), state];
          continue;
        }
        run.states[state] = {};
        for (const notice of NOTICES) {
          if (!(await showNotice(page, notice)))
            throw Error("The editor store was not found.");
          await waitForStableToast(page);
          const collapsed = await measure(page);
          const label = `${sizeName}-${state}-${notice.id}`;
          await page.screenshot({ path: `${evidence}/${label}.png` });
          const entry = { collapsed };
          const check = async (stage, measured) => {
            const toast = measured.toast;
            if (!toast) {
              run.failures.push(`${state} ${notice.id} ${stage}: no notice`);
              return { hits: [], frame: 0 };
            }
            const hits = overlaps(toast, measured.controls);
            for (const hit of hits) {
              // Collapsed passing notices may rest over the heading row on
              // short phones (the WP16 band contract); report, do not fail.
              if (
                hit.region === "heading" &&
                stage === "collapsed" &&
                headingRowRest(measured)
              )
                continue;
              run.failures.push(
                `${state} ${notice.id} ${stage}: covers ${hit.region} "${hit.name}" by ${hit.px2} px²`,
              );
            }
            if (
              toast.left < -0.5 ||
              toast.top < -0.5 ||
              toast.right > measured.viewport.width + 0.5 ||
              toast.bottom > measured.viewport.height + 0.5
            )
              run.failures.push(
                `${state} ${notice.id} ${stage}: outside the viewport`,
              );
            const frame = frameOverlap(toast, measured.frame);
            // A collapsed notice without actions rests in a band the frame
            // keeps clear, or over the heading row, never over the world.
            // Where the editor marks the band over-world (WP16), the frame
            // does not keep it clear; that overlap is reported in the table.
            if (
              state.startsWith("edit") &&
              stage === "collapsed" &&
              toast.passing &&
              measured.noticeBand !== "over-world" &&
              frame > 0
            )
              run.failures.push(
                `${state} ${notice.id} ${stage}: over the world frame by ${frame} px²`,
              );
            // Errors and messages with actions are never clamped, so no
            // "More" can cover their actions.
            if (!toast.passing && toast.more)
              run.failures.push(
                `${state} ${notice.id} ${stage}: "More" on a message with actions`,
              );
            if (
              stage === "expanded" &&
              toast.more &&
              toast.more.bottom - toast.more.top < MIN_TOGGLE_TARGET_PX - 0.5
            )
              run.failures.push(
                `${state} ${notice.id} ${stage}: "Less" target ${(toast.more.bottom - toast.more.top).toFixed(1)}px tall`,
              );
            return { hits, frame };
          };
          entry.collapsedResult = await check("collapsed", collapsed);
          const more = page.locator(".toast .toast-more");
          if (await more.isVisible().catch(() => false)) {
            await tap(more);
            await waitForStableToast(page);
            entry.expanded = await measure(page);
            await page.screenshot({
              path: `${evidence}/${label}-expanded.png`,
            });
            entry.expandedResult = await check("expanded", entry.expanded);
            // An expanded notice stays until the user closes or collapses it.
            if (notice.id === "cross-tab") {
              await page.waitForTimeout(4_600);
              entry.heldAfterMs = 4_600;
              entry.held = await page.locator(".toast").isVisible();
              if (!entry.held)
                run.failures.push(
                  `${state} ${notice.id}: expanded notice closed by itself`,
                );
            }
          }
          run.states[state][notice.id] = entry;
          const covered = (result, measured) =>
            result
              ? [
                  ...new Set(
                    result.hits.map((hit) =>
                      hit.region === "heading" && headingRowRest(measured)
                        ? "heading*"
                        : hit.region,
                    ),
                  ),
                ].join("+") || "none"
              : "-";
          table.push({
            size: KNOWN_FAILING.has(sizeName)
              ? `${sizeName} (known failing)`
              : sizeName,
            pointer: collapsed.pointer,
            state,
            notice: notice.id,
            chars: notice.text.length,
            band: collapsed.noticeBand ?? "",
            lines: collapsed.toast?.lines ?? "",
            height: collapsed.toast
              ? Math.round(collapsed.toast.bottom - collapsed.toast.top)
              : "",
            top: collapsed.toast ? Math.round(collapsed.toast.top) : "",
            covers: covered(entry.collapsedResult, collapsed),
            frame:
              entry.collapsedResult.frame &&
              collapsed.noticeBand === "over-world" &&
              collapsed.toast?.passing
                ? `${entry.collapsedResult.frame}*`
                : entry.collapsedResult.frame,
            expanded: entry.expanded
              ? `${Math.round(entry.expanded.toast.bottom - entry.expanded.toast.top)}px${entry.expanded.toast.scrolls ? " scrolls" : ""}${entry.expanded.toast.more ? `, Less ${Math.round(entry.expanded.toast.more.bottom - entry.expanded.toast.more.top)}px` : ""}`
              : "-",
            expandedCovers: entry.expanded
              ? covered(entry.expandedResult, entry.expanded)
              : "-",
          });
          const dismiss = page.locator(
            '.toast button[aria-label="Dismiss message"]',
          );
          if (await dismiss.isVisible().catch(() => false)) await tap(dismiss);
          await page
            .locator(".toast")
            .waitFor({ state: "detached", timeout: 5_000 })
            .catch(() => {});
        }
      }
    } catch (error) {
      run.failures.push(`run: ${error.message.split("\n")[0]}`);
    }
    if (run.external.length)
      run.failures.push(`external requests: ${run.external.length}`);
    run.knownFailing = KNOWN_FAILING.has(sizeName);
    if (run.failures.length && !run.knownFailing) failed = true;
    await context.close();
  }
} finally {
  await browser.close();
}
const header = [
  "size",
  "pointer",
  "state",
  "notice",
  "chars",
  "band",
  "lines",
  "height",
  "top",
  "covers",
  "frame",
  "expanded",
  "expandedCovers",
];
const lines = [
  `| ${header.join(" | ")} |`,
  `| ${header.map(() => "---").join(" | ")} |`,
  ...table.map((row) => `| ${header.map((key) => row[key]).join(" | ")} |`),
  "",
  "covers: control regions the notice overlaps (heading* = the WP16 heading-row rest on short phones, allowed for collapsed notices without actions). frame: px² over the free frame inside the margin framed content keeps clear (* = the editor marks the notice band over-world, so the frame does not keep it clear). expanded: the expanded notice's height, whether its text scrolls, and the height of the Less target.",
];
report.table = table;
report.status = failed ? "failed" : "passed";
report.knownFailing = Object.fromEntries(
  Object.entries(report.runs)
    .filter(([, run]) => run.knownFailing)
    .map(([size, run]) => [size, run.failures.length]),
);
await writeFile(
  `${evidence}/report.json`,
  `${JSON.stringify(report, null, 2)}\n`,
);
await writeFile(`${evidence}/table.md`, `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
for (const [size, run] of Object.entries(report.runs)) {
  for (const failure of run.failures)
    console.log(`${run.knownFailing ? "KNOWN" : "FAIL"} ${size}: ${failure}`);
  for (const state of run.skippedStates ?? [])
    console.log(`SKIPPED ${size}: ${state} (no "Collapse chat" control)`);
}
for (const [size, count] of Object.entries(report.knownFailing))
  console.log(
    count
      ? `known failing ${size}: ${count} failures, not counted (see KNOWN_FAILING)`
      : `known failing ${size} now passes: remove it from KNOWN_FAILING`,
  );
console.log(`notice overlap: ${report.status}`);
if (failed) process.exitCode = 1;
