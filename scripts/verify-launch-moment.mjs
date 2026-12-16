#!/usr/bin/env node
// Verify the moment a first build finishes: a readable, announced
// conversation, a summarized build narrative, the completion card and the
// Play invitation, idle suggestions, the landing focus, and Stop / Continue
// building without internal instructions in the user's words.
//
// Generation is deterministic (scripts/fixture-generation.mjs, "modern"
// flagship stream). Model, review, publish and account APIs are blocked, and
// so is every non-loopback host, so no provider calls are made.
//
// Usage:
//   TEST_URL=http://127.0.0.1:3000 node scripts/verify-launch-moment.mjs NEW_EVIDENCE_DIRECTORY
// Options (environment):
//   LAUNCH_SIZES     desktop,phone (default: both)
//   LAUNCH_RENDERER  gpu or swiftshader (default: swiftshader)
//   LAUNCH_STOP=0    skip the Stop runs (Continue building, an edited
//                    request, a new request)
//   LAUNCH_PACE=6    slow the first build's stream by this factor (1-20), so
//                    objects arrive one at a time as a live model sends them
//   LAUNCH_OBSERVE=1 record every check without failing (for a before run)
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { installFixtureGeneration } from "./fixture-generation.mjs";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";

const output = process.argv[2];
if (!output || process.argv.length !== 3)
  throw Error(
    "Usage: node scripts/verify-launch-moment.mjs NEW_EVIDENCE_DIRECTORY",
  );
const evidence = resolve(output);
await mkdir(evidence, { recursive: false });

const origin = process.env.TEST_URL ?? "http://127.0.0.1:3000";
const renderer = process.env.LAUNCH_RENDERER ?? "swiftshader";
const observe = process.env.LAUNCH_OBSERVE === "1";
const runStop = process.env.LAUNCH_STOP !== "0";
const pace = Number(process.env.LAUNCH_PACE ?? 1);
if (!Number.isFinite(pace) || pace < 1 || pace > 20)
  throw Error("LAUNCH_PACE must be from 1 to 20.");
const FLAGSHIP =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.";
const REPLY = "Your island is alive!";
const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const SIZES = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: MOBILE_UA,
  },
};
const sizeNames = (process.env.LAUNCH_SIZES ?? "desktop,phone")
  .split(",")
  .filter(Boolean);
for (const name of sizeNames)
  if (!SIZES[name]) throw Error(`Unknown size ${name}.`);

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
const NARRATIVE_NOISE = /Previewing the shape for|Crystal \d|Flower \d/;
const COUNTED = /\b\d+ \p{L}/u;
// Objects of one kind told apart when they arrive one at a time.
const TOLD_APART = /\b(?:second|third|fourth|fifth|another)\b/;
// Every progress line is planning, continuing, a plain summary of objects, a
// step that names no object (the game rules, the sky and light, the starting
// point, the finishing touches, a saved section) or the game being tested once
// the scene is applied (src/lib/store.ts).
const PLAIN_PROGRESS =
  /^(?:Planning your (?:world|change)|Continuing your build|(?:Planting|Shaping|Updating|Building|Adding) [^.]+|Setting up the game rules|Placing your starting point|Saving your progress so far|Testing the game [^.]+)…$/u;
// Once the build has completed, the lines it leaves read as finished steps,
// without the ellipsis of work in progress.
const FINISHED_PROGRESS =
  /^(?:Planned your (?:world|change)|Continued your build|(?:Planted|Shaped|Updated|Built|Added) [^.…]+|Set up the game rules|Placed your starting point|Saved your progress so far|Tested the game [^.…]+)$/u;
// A build's progress lines, and the cue on the latest one while it builds.
const STATUS_LINE = ".authoring-activity-message";
const BUILDING_CUE = ".authoring-activity-message .pulse-orb";
// The conversation, whose newer rows arrive after the lines measured in it.
const CONVERSATION = "#world-chat";
const KEPT_PREFIX = "Continue this request from the kept objects.";

const report = {
  passed: false,
  origin,
  renderer,
  liveModelCalls: 0,
  fixture: "modern",
  pace,
  checks: {},
  failures: [],
  external: [],
  blocked: [],
  pageErrors: [],
};

function check(name, ok, detail) {
  report.checks[name] = { ok: Boolean(ok), ...(detail ?? {}) };
  if (!ok) report.failures.push(name);
}

const launchArgs =
  renderer === "gpu"
    ? [
        "--use-gl=angle",
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
        "--enable-gpu",
      ]
    : [
        "--no-sandbox",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ];

async function openContext(browser, size, streamPace = 1) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    ...SIZES[size],
  });
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
      if (url.protocol === "http:" || url.protocol === "https:") {
        report.external.push(`${request.method()} ${url.origin}`);
        return route.abort();
      }
      return route.fallback();
    }
    if (
      BLOCKED.some((pattern) => pattern.test(url.pathname)) ||
      (!["GET", "HEAD"].includes(request.method()) &&
        BLOCKED_WRITES.some((pattern) => pattern.test(url.pathname)))
    ) {
      report.blocked.push(`${request.method()} ${url.pathname}`);
      return route.abort();
    }
    return route.fallback();
  });
  await installFixtureGeneration(context, {
    fixture: "modern",
    pace: streamPace,
  });
  await context.addInitScript(() => {
    window.__orbsieFormationVisibilityProbe = {};
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (error) =>
    report.pageErrors.push(`${size}: ${error.message.slice(0, 300)}`),
  );
  return { context, page };
}

async function openLanding(page) {
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 120_000 });
}

async function tap(page, locator, size) {
  if (size === "phone") await locator.tap();
  else await locator.click();
}

/** Records the build narrative, the status region and the suggestions. */
async function startRecorder(page) {
  await page.evaluate(() => {
    const status = document.querySelector(
      '[role="status"][aria-label="Latest creation update"]',
    );
    const state = {
      status,
      statusIsPersistent: status?.id === "shell-status",
      statusTexts: [],
      progressSeen: [],
      settledSeen: [],
      sawBuilding: false,
      maxVisibleProgress: 0,
      planningAfterSeed: [],
      firstSeedAt: null,
      suggestionsWhileBuilding: false,
      perActivityLiveRegions: 0,
      startedAt: performance.now(),
    };
    window.__launch = state;
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== "none" &&
        style.visibility !== "hidden"
      );
    };
    const sample = () => {
      const probe = window.__orbsieFormationVisibilityProbe ?? {};
      if (state.firstSeedAt === null && Object.values(probe).some(Boolean))
        state.firstSeedAt = performance.now();
      const building = Boolean(
        document.querySelector(".authoring-activity-message .pulse-orb"),
      );
      const progress = [
        ...document.querySelectorAll(
          "#world-chat .authoring-activity-message:not(.is-completed):not(.is-failed):not(.is-cancelled):not(.is-paused)",
        ),
      ]
        .filter(visible)
        .map((element) => element.textContent.replace(/^✧/, "").trim());
      state.maxVisibleProgress = Math.max(
        state.maxVisibleProgress,
        progress.length,
      );
      // Lines read as work in progress while the build runs and as finished
      // steps once it is over.
      if (building) state.sawBuilding = true;
      const seen = building
        ? state.progressSeen
        : state.sawBuilding
          ? state.settledSeen
          : [];
      for (const line of progress) if (!seen.includes(line)) seen.push(line);
      // The planning line gives way within one throttle window of a seed.
      if (
        state.firstSeedAt !== null &&
        performance.now() - state.firstSeedAt > 2_500
      )
        for (const line of progress)
          if (/Waiting for a response|Planning your/.test(line))
            state.planningAfterSeed.push(line);
      if (building) {
        const chips = document.querySelector(".suggested-edits");
        if (chips && visible(chips)) state.suggestionsWhileBuilding = true;
      }
      state.perActivityLiveRegions = Math.max(
        state.perActivityLiveRegions,
        document.querySelectorAll(
          ".authoring-activity-message [aria-live], .authoring-activity-message[role=status], .authoring-activity-message [role=status]",
        ).length,
      );
    };
    state.observer = new MutationObserver(sample);
    state.observer.observe(document.querySelector("main.app"), {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    if (status)
      new MutationObserver(() => {
        const text = status.textContent.trim();
        if (text && state.statusTexts.at(-1) !== text)
          state.statusTexts.push(text);
      }).observe(status, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    state.interval = setInterval(sample, 100);
  });
}

async function stopRecorder(page) {
  return page.evaluate(() => {
    const state = window.__launch;
    clearInterval(state.interval);
    state.observer.disconnect();
    const current = document.querySelector(
      '[role="status"][aria-label="Latest creation update"]',
    );
    return {
      statusIsPersistent: state.statusIsPersistent,
      statusStable: Boolean(state.status) && current === state.status,
      statusTexts: state.statusTexts,
      progressSeen: state.progressSeen,
      settledSeen: state.settledSeen,
      maxVisibleProgress: state.maxVisibleProgress,
      planningAfterSeed: [...new Set(state.planningAfterSeed)],
      firstSeedMs:
        state.firstSeedAt === null
          ? null
          : Math.round(state.firstSeedAt - state.startedAt),
      suggestionsWhileBuilding: state.suggestionsWhileBuilding,
      perActivityLiveRegions: state.perActivityLiveRegions,
    };
  });
}

async function waitForCompletion(page) {
  await page
    .getByText(REPLY, { exact: false })
    .first()
    .waitFor({ timeout: 120_000 });
  await page
    .locator(".authoring-activity-message .pulse-orb")
    .first()
    .waitFor({ state: "detached", timeout: 60_000 });
}

/** Visible text in the given containers that is smaller than a minimum. */
async function smallText(page, selectors, minimum) {
  return page.evaluate(
    ({ selectors, minimum }) => {
      const found = [];
      for (const selector of selectors)
        for (const root of document.querySelectorAll(selector)) {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const text = node.textContent.trim();
            const element = node.parentElement;
            if (!text || !element) continue;
            // Key caps and decorative glyphs are not reading text.
            if (element.closest('kbd, [aria-hidden="true"], .sr-only, svg'))
              continue;
            if (/^[✧•·+]$/.test(text)) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            const rect = range.getBoundingClientRect();
            const style = getComputedStyle(element);
            if (
              rect.width < 1 ||
              rect.height < 1 ||
              style.visibility === "hidden" ||
              Number(style.opacity) === 0 ||
              rect.bottom < 0 ||
              rect.top > innerHeight
            )
              continue;
            const size = Number.parseFloat(style.fontSize);
            if (size < minimum)
              found.push({ selector, text: text.slice(0, 40), size });
          }
        }
      return found;
    },
    { selectors, minimum },
  );
}

// A measured element carries PROBE (its token) from the moment its box is
// read, so a live update that adds, drops or reorders matches cannot pair one
// element's box with another element. HIDDEN hides its text through an
// adopted stylesheet (the CSSOM, so a strict content policy cannot block it)
// that also covers its descendants, its pseudo-elements and its icons.
const PROBE = "data-contrast-probe";
const HIDDEN = "data-contrast-hidden";
const PROBE_ATTEMPTS = 8;

/**
 * Marks the last `limit` visible matches of a selector, in one task, and
 * returns their tokens. A match marked before keeps its token, so a set that
 * is marked again keeps the results of the matches it already measured.
 */
function markVisibleText({ selector, limit, probe }, textBox) {
  const matches = [...document.querySelectorAll(selector)]
    .map((node, index) => ({ node, index, box: textBox(node) }))
    .filter(({ box }) => box)
    .slice(-limit);
  const current = new Set(matches.map(({ node }) => node));
  for (const node of document.querySelectorAll(`[${probe}]`))
    if (!current.has(node)) node.removeAttribute(probe);
  return matches.map(({ node, index }) => {
    let token = node.getAttribute(probe);
    if (!token) {
      token = `${index}-${Math.random().toString(36).slice(2)}`;
      node.setAttribute(probe, token);
    }
    return { token, index };
  });
}

/**
 * Hides a marked element's text, waits two frames for the style to paint and
 * starts watching for anything that could move or redraw it. Returns its
 * text box and color as shown, its box while hidden, whether any of its text
 * is still drawn, whether it is a build's status line and whether a build is
 * running.
 */
async function hideProbe(
  { token, probe, hidden, statusLine, buildingCue, list },
  textBox,
) {
  const node = document.querySelector(`[${probe}="${token}"]`);
  const shown = node && textBox(node);
  if (!shown) return { gone: true };
  if (!window.__contrastSheet) {
    const scope = `[${hidden}]`;
    const text = [
      scope,
      `${scope} *`,
      ...[
        "::before",
        "::after",
        "::marker",
        "::first-line",
        "::first-letter",
      ].flatMap((pseudo) => [`${scope}${pseudo}`, `${scope} *${pseudo}`]),
    ].join(", ");
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      `${text} { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; caret-color: transparent !important; transition: none !important; }
      ${scope} svg, ${scope} img, ${scope}:is(svg, img) { visibility: hidden !important; }`,
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    window.__contrastSheet = sheet;
  }
  // Nothing of an earlier capture outlives it.
  const stale = window.__contrastWatch;
  if (stale) {
    stale.active = false;
    stale.observer.disconnect();
    removeEventListener("scroll", stale.scrolled, { capture: true });
  }
  for (const element of document.querySelectorAll(`[${hidden}]`))
    element.removeAttribute(hidden);
  const watch = { changed: 0, active: true };
  const touches = (target) =>
    node.contains(target) || target.contains(node) || !node.isConnected;
  // A row added after the text in its list (a newer line of a live
  // conversation) neither moves nor covers it; if it does after all, the
  // check of every frame below sees it.
  const rows = list ? node.closest(list) : null;
  const appendedAfter = (record) =>
    record.type === "childList" &&
    record.target === rows &&
    !record.removedNodes.length &&
    [...record.addedNodes].every(
      (added) =>
        node.compareDocumentPosition(added) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  watch.count = (records) => {
    for (const record of records)
      if (
        record.attributeName !== probe &&
        record.attributeName !== hidden &&
        (record.type === "attributes"
          ? node.contains(record.target)
          : touches(record.target) && !appendedAfter(record))
      )
        watch.changed += 1;
  };
  // Every frame of the capture shows the text box where it was read, and
  // nothing over its corners.
  const moved = (box) =>
    !box ||
    ["x", "y", "width", "height"].some(
      (side) => Math.abs(box[side] - shown[side]) >= 0.5,
    );
  const everyFrame = () => {
    if (!watch.active) return;
    if (moved(node.isConnected ? textBox(node) : undefined)) watch.changed += 1;
    requestAnimationFrame(everyFrame);
  };
  requestAnimationFrame(everyFrame);
  watch.observer = new MutationObserver(watch.count);
  watch.observer.observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });
  // Only a scroll that can move the text counts: the page's own, or one of a
  // scroller around the text. A scroll elsewhere (the chat beside a title)
  // cannot move it.
  watch.scrolled = ({ target }) => {
    if (
      target === document ||
      (target instanceof Node && target.contains(node))
    )
      watch.changed += 1;
  };
  addEventListener("scroll", watch.scrolled, { capture: true, passive: true });
  window.__contrastWatch = watch;
  node.setAttribute(hidden, "");
  for (let frame = 0; frame < 2; frame += 1)
    await new Promise((done) => requestAnimationFrame(done));
  const drawn = (style) =>
    style.visibility !== "hidden" &&
    (style.color !== "rgba(0, 0, 0, 0)" ||
      style.webkitTextFillColor !== "rgba(0, 0, 0, 0)");
  const opaque = [node, ...node.querySelectorAll("*")].some(
    (element) =>
      !element.closest("svg") &&
      ((drawn(getComputedStyle(element)) &&
        [...element.childNodes].some(
          (child) => child.nodeType === Node.TEXT_NODE && child.data.trim(),
        )) ||
        ["::before", "::after"].some((pseudo) => {
          const style = getComputedStyle(element, pseudo);
          return (
            style.content !== "none" &&
            style.content !== "normal" &&
            drawn(style)
          );
        })),
  );
  return {
    shown,
    box: node.isConnected && textBox(node),
    opaque,
    statusLine: Boolean(node.closest(statusLine)),
    building: Boolean(document.querySelector(buildingCue)),
  };
}

/**
 * Shows a marked element's text again after its capture and stops watching.
 * Returns its box as it was at the capture, whether anything moved or redrew
 * it meanwhile and whether a build was still running. Safe to call when the
 * hide did not finish.
 */
async function restoreProbe({ token, probe, hidden, buildingCue }, textBox) {
  const node = document.querySelector(`[${probe}="${token}"]`);
  const watch = window.__contrastWatch;
  if (watch) watch.active = false;
  watch?.count(watch.observer.takeRecords());
  watch?.observer.disconnect();
  if (watch) removeEventListener("scroll", watch.scrolled, { capture: true });
  window.__contrastWatch = undefined;
  const box = node?.isConnected ? textBox(node) : undefined;
  const building = Boolean(document.querySelector(buildingCue));
  for (const element of document.querySelectorAll(`[${hidden}]`))
    element.removeAttribute(hidden);
  for (let frame = 0; frame < 2; frame += 1)
    await new Promise((done) => requestAnimationFrame(done));
  return { box, changed: !watch || watch.changed > 0, building };
}

function sameBox(a, b) {
  return (
    !!a &&
    !!b &&
    ["x", "y", "width", "height"].every(
      (side) => Math.abs(a[side] - b[side]) < 0.5,
    )
  );
}

/** Calls a page function by its source, with the text box function. */
function probeCall(fn, args) {
  return `(${fn})(${JSON.stringify(args)}, ${visibleTextBox})`;
}

/**
 * The text box of an element as the reader sees it: the union of its text,
 * cut to its content box and the viewport, or nothing when it is hidden,
 * scrolled away or covered by another element.
 */
function visibleTextBox(node) {
  const style = getComputedStyle(node);
  if (style.visibility === "hidden" || !node.getClientRects().length) return;
  const own = node.getBoundingClientRect();
  const pad = (side) => Number.parseFloat(style[`padding${side}`]) || 0;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!text.textContent.trim() || text.parentElement?.closest("svg"))
      continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    for (const rect of range.getClientRects()) {
      if (rect.width < 1 || rect.height < 1) continue;
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
  }
  left = Math.max(0, left, own.left + pad("Left"));
  top = Math.max(0, top, own.top + pad("Top"));
  right = Math.min(innerWidth, right, own.right - pad("Right"));
  bottom = Math.min(innerHeight, bottom, own.bottom - pad("Bottom"));
  if (right - left < 2 || bottom - top < 2) return;
  for (const [x, y] of [
    [left + 1, top + 1],
    [right - 1, top + 1],
    [left + 1, bottom - 1],
    [right - 1, bottom - 1],
  ]) {
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(node.contains(hit) || hit.contains(node))) return;
  }
  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    color: style.color,
  };
}

/**
 * The worst text contrast over the last `limit` visible matches of a
 * selector. When a match leaves while they are measured, the matches are
 * marked again and the ones not yet measured are measured; each result is
 * kept, so a live list that keeps changing still gets measured. Nothing
 * visible gives null; matches that never hold still long enough give no
 * ratio and fail. Each sample records whether it was a build's status line
 * and whether the build was running throughout its capture.
 */
async function worstVisibleContrast(page, selector, name, limit = 4) {
  // Each measured match's result, by its token, and the matches that left
  // before they could be measured.
  const results = new Map();
  const gone = [];
  const names = new Set();
  const sampleName = (index) => {
    let sample = `${name}-${index}`;
    for (let copy = 2; names.has(sample); copy += 1)
      sample = `${name}-${index}-${copy}`;
    names.add(sample);
    return sample;
  };
  const measured = () =>
    [...results.values()].map(
      ({ sample, worst, attempts, ms, statusLine, building }) => ({
        sample,
        worst,
        attempts,
        ms,
        statusLine,
        building,
      }),
    );
  const summary = () => {
    if (!results.size) return null;
    const worst = [...results.values()].reduce((worst, result) =>
      !(result.worst >= worst.worst) ? result : worst,
    );
    return { ...worst, measured: measured(), ...(gone.length && { gone }) };
  };
  try {
    for (let attempt = 0; attempt < PROBE_ATTEMPTS; attempt += 1) {
      const probes = await page.evaluate(
        probeCall(markVisibleText, { selector, limit, probe: PROBE }),
      );
      let left = false;
      // The newest match first: in a live list it is the one that stays
      // longest.
      for (const { token, index } of probes.toReversed()) {
        if (results.has(token)) continue;
        const sample = sampleName(index);
        const started = performance.now();
        const result = await worstPixelContrast(page, token, sample);
        if (!result) {
          gone.push({ sample, ms: Math.round(performance.now() - started) });
          left = true;
          break;
        }
        results.set(token, {
          ...result,
          ms: Math.round(performance.now() - started),
        });
      }
      if (!left) return summary();
    }
    return {
      worst: null,
      sample: name,
      error: "the matches kept changing while they were measured",
      measured: measured(),
      gone,
    };
  } finally {
    await page.evaluate((probe) => {
      for (const node of document.querySelectorAll(`[${probe}]`))
        node.removeAttribute(probe);
    }, PROBE);
  }
}

/**
 * The lowest contrast between a marked element's text color and any
 * background pixel behind its text box. The box is captured with that text
 * hidden; a capture is kept only when the text was hidden throughout it, the
 * element neither moved nor changed meanwhile, and it differs from the same
 * box with the text shown. Returns null when the element is gone.
 */
async function worstPixelContrast(page, token, name) {
  const args = {
    token,
    probe: PROBE,
    hidden: HIDDEN,
    statusLine: STATUS_LINE,
    buildingCue: BUILDING_CUE,
    list: CONVERSATION,
  };
  let failure = "the text could not be hidden";
  for (let attempt = 0; attempt < PROBE_ATTEMPTS; attempt += 1) {
    let hidden;
    let image;
    let restored;
    let threw = true;
    try {
      hidden = await page.evaluate(probeCall(hideProbe, args));
      if (!hidden.gone && !hidden.opaque && sameBox(hidden.shown, hidden.box))
        image = await page.screenshot({
          clip: {
            x: hidden.box.x,
            y: hidden.box.y,
            width: hidden.box.width,
            height: hidden.box.height,
          },
        });
      threw = false;
    } finally {
      // The text is shown again and the watch stops, also after a throw;
      // then the first error is the one reported.
      const restoring = page.evaluate(probeCall(restoreProbe, args));
      restored = threw
        ? await restoring.catch(() => undefined)
        : await restoring;
    }
    if (hidden.gone || !restored.box) return null;
    if (!image) {
      failure = hidden.opaque
        ? "some of the text was still drawn while hidden"
        : "the text moved while it was hidden";
      continue;
    }
    if (restored.changed || !sameBox(hidden.box, restored.box)) {
      failure = "the text changed or moved during its capture";
      continue;
    }
    const shown = await page.screenshot({
      clip: {
        x: hidden.box.x,
        y: hidden.box.y,
        width: hidden.box.width,
        height: hidden.box.height,
      },
    });
    if (shown.equals(image)) {
      failure = "the capture with the text hidden still drew the text";
      continue;
    }
    if (name) await writeFile(`${evidence}/sample-${name}.png`, image);
    return {
      ...(await imageContrast(page, image, hidden.shown.color, name)),
      attempts: attempt + 1,
      statusLine: hidden.statusLine,
      building: hidden.building && restored.building,
    };
  }
  return {
    worst: null,
    color: null,
    sample: name,
    error: failure,
    attempts: PROBE_ATTEMPTS,
  };
}

/** The lowest contrast between a text color and any pixel of an image. */
function imageContrast(page, image, color, name) {
  return page
    .evaluate(
      async ({ png, color }) => {
        const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(
          new Blob([bytes], { type: "image/png" }),
        );
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d");
        context.drawImage(bitmap, 0, 0);
        const { data } = context.getImageData(
          0,
          0,
          bitmap.width,
          bitmap.height,
        );
        const channel = (value) => {
          const c = value / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        };
        const luminance = (r, g, b) =>
          0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
        const [r, g, b] = color.match(/[\d.]+/g).map(Number);
        const text = luminance(r, g, b);
        let worst = Infinity;
        for (let index = 0; index < data.length; index += 4) {
          const background = luminance(
            data[index],
            data[index + 1],
            data[index + 2],
          );
          const ratio =
            (Math.max(text, background) + 0.05) /
            (Math.min(text, background) + 0.05);
          worst = Math.min(worst, ratio);
        }
        return { worst: Number(worst.toFixed(2)), color };
      },
      { png: image.toString("base64"), color },
    )
    .then((result) => ({ ...result, sample: name }));
}

/** Background and fill of the toolbar's buttons and of Share. */
async function toolbarState(page) {
  return page.evaluate(() => {
    const parse = (value) => value.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0];
    const fill = (element) => {
      const [r, g, b, a = 1] = parse(getComputedStyle(element).backgroundColor);
      const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      return {
        background: getComputedStyle(element).backgroundColor,
        filled: a > 0.5 && luminance < 0.45,
      };
    };
    const buttons = [...document.querySelectorAll(".play-toolbar > button")];
    const play = buttons.find((button) =>
      /^Play/.test(button.textContent.trim()),
    );
    const share = [...document.querySelectorAll(".header-actions button")].find(
      (button) => button.textContent.trim() === "Share Orb",
    );
    return {
      play: play && {
        ...fill(play),
        fontSize: getComputedStyle(play).fontSize,
        invited: play.hasAttribute("data-invited"),
      },
      filledToolbarButtons: buttons
        .filter((button) => fill(button).filled)
        .map((button) => button.textContent.trim() || button.ariaLabel),
      share: share && fill(share),
    };
  });
}

async function launchMoment(browser, size) {
  const desktop = size === "desktop";
  const { context, page } = await openContext(browser, size, pace);
  const result = (report.checks[size] = {});
  try {
    await openLanding(page);
    await page.waitForTimeout(1_000);
    const focused = await page.evaluate(() => document.activeElement?.id);
    check(
      `${size}: landing composer focus`,
      desktop ? focused === "prompt" : focused !== "prompt",
      { activeElement: focused ?? null },
    );
    await page.screenshot({ path: `${evidence}/${size}-01-landing.png` });

    await page.locator("#prompt").fill(FLAGSHIP);
    await startRecorder(page);
    await tap(
      page,
      page.getByRole("button", { name: "Create", exact: true }),
      size,
    );
    // The status lines read over the sheet, and the title over the world,
    // while it builds. A capture costs seconds under software rendering and
    // the status lines only last as long as the build, so they come first,
    // newest first.
    await page.waitForTimeout(2_000);
    const buildingAssistant = await worstVisibleContrast(
      page,
      "#world-chat .message.assistant p",
      `${size}-assistant-building`,
    );
    const buildingTitle = await worstVisibleContrast(
      page,
      ".workspace-heading h2",
      `${size}-title-building`,
    );
    await page.screenshot({ path: `${evidence}/${size}-02-building.png` });
    await waitForCompletion(page);
    await page.waitForTimeout(1_500);
    const recorded = await stopRecorder(page);
    result.recorded = recorded;
    await page.screenshot({
      path: `${evidence}/${size}-03-complete-1.5s.png`,
    });

    // The build narrative.
    const noisy = recorded.progressSeen.filter((line) =>
      NARRATIVE_NOISE.test(line),
    );
    check(
      `${size}: narrative is a short summary`,
      recorded.maxVisibleProgress <= 4,
      {
        maxVisibleProgress: recorded.maxVisibleProgress,
        progressSeen: recorded.progressSeen,
      },
    );
    check(`${size}: narrative names no technical steps`, noisy.length === 0, {
      noisy,
    });
    const unplain = recorded.progressSeen.filter(
      (line) => !PLAIN_PROGRESS.test(line),
    );
    check(`${size}: narrative is plain summaries`, unplain.length === 0, {
      unplain,
    });
    check(
      `${size}: finished lines read as done`,
      recorded.settledSeen.length > 0 &&
        recorded.settledSeen.every((line) => FINISHED_PROGRESS.test(line)),
      { settledSeen: recorded.settledSeen },
    );
    // A fast stream groups several objects in a line; a live pace names one
    // at a time and tells objects of a kind apart.
    if (pace === 1)
      check(
        `${size}: narrative counts objects`,
        recorded.progressSeen.some((line) => COUNTED.test(line)),
      );
    else
      check(
        `${size}: narrative tells objects apart`,
        recorded.progressSeen.some((line) => TOLD_APART.test(line)),
      );
    check(
      `${size}: no wait line after the first seed`,
      recorded.planningAfterSeed.length === 0 &&
        !recorded.progressSeen.some((line) =>
          /Waiting for a response/.test(line),
        ),
      { planningAfterSeed: recorded.planningAfterSeed },
    );

    // One persistent status region announces the build and its reply.
    const finalStatus = recorded.statusTexts.at(-1) ?? "";
    check(
      `${size}: one persistent status region`,
      recorded.statusIsPersistent &&
        recorded.statusStable &&
        recorded.statusTexts.length >= 3 &&
        finalStatus.includes(REPLY) &&
        recorded.perActivityLiveRegions === 0,
      {
        statusTexts: recorded.statusTexts,
        perActivityLiveRegions: recorded.perActivityLiveRegions,
      },
    );
    const log = await page.evaluate(() => {
      const chat = document.getElementById("world-chat");
      return {
        role: chat?.getAttribute("role"),
        name: chat?.getAttribute("aria-label"),
      };
    });
    check(
      `${size}: conversation is a named log`,
      log.role === "log" && log.name,
      log,
    );

    // Readable sizes.
    const small = desktop
      ? await smallText(
          page,
          [".chat-panel", ".play-toolbar", ".mode-button", ".selection-chip"],
          12,
        )
      : await smallText(page, ["#world-chat .message"], 13);
    check(`${size}: no small reading text`, small.length === 0, { small });

    // The completion card and the Play invitation.
    const card = page.locator('[data-testid="completion-card"]');
    const cardText = await card
      .locator("p")
      .first()
      .evaluate((node) => ({
        text: node.textContent.trim(),
        fontSize: Number.parseFloat(getComputedStyle(node).fontSize),
      }))
      .catch(() => null);
    check(
      `${size}: completion card`,
      cardText?.text.startsWith(REPLY) && cardText.fontSize >= 14,
      { cardText },
    );
    const invited = await toolbarState(page);
    check(
      `${size}: Play is the one filled action`,
      invited.play &&
        invited.play.filled &&
        invited.filledToolbarButtons.length === 1 &&
        /^Play/.test(invited.filledToolbarButtons[0]) &&
        invited.share &&
        !invited.share.filled,
      invited,
    );
    if (desktop)
      check(
        `${size}: toolbar label size`,
        Number.parseFloat(invited.play?.fontSize ?? "0") >= 12,
        { fontSize: invited.play?.fontSize },
      );

    // The building measurement read at least one status line of the build
    // while it was running, not only what the finished build left.
    check(
      `${size}: building contrast measured a status line`,
      buildingAssistant?.measured?.some(
        ({ statusLine, building }) => statusLine && building,
      ),
      { measured: buildingAssistant?.measured ?? null },
    );

    // Contrast of the conversation and the composer's mode button.
    const assistant = await worstVisibleContrast(
      page,
      "#world-chat .message.assistant p",
      `${size}-assistant`,
    );
    const mode = await worstVisibleContrast(
      page,
      ".chat-panel .mode-button",
      `${size}-mode`,
    );
    const editTitle = await worstVisibleContrast(
      page,
      ".workspace-heading h2",
      `${size}-title-edit`,
    );
    result.contrast = {
      buildingAssistant,
      assistant,
      mode,
      buildingTitle,
      editTitle,
    };

    // Ideas while idle.
    const chips = page.locator(".suggested-edits button");
    const idleChips = await page
      .locator(".suggested-edits")
      .evaluate((node) => getComputedStyle(node).display)
      .catch(() => "absent");
    check(
      `${size}: ideas while idle, none while building`,
      idleChips !== "none" &&
        idleChips !== "absent" &&
        (await chips.count()) === 3 &&
        !recorded.suggestionsWhileBuilding,
      { display: idleChips, count: await chips.count() },
    );

    // Play now plays, hides the ideas and keeps the title readable.
    await tap(page, card.getByRole("button", { name: "Play now" }), size);
    await page
      .locator(".gameplay-region[data-playing]")
      .waitFor({ timeout: 10_000 });
    await page.waitForTimeout(1_200);
    const playTitle = await worstVisibleContrast(
      page,
      ".workspace-heading h2",
      `${size}-title-play`,
    );
    result.contrast.playTitle = playTitle;
    const chipsInPlay = await page.locator(".suggested-edits").count();
    await page.screenshot({ path: `${evidence}/${size}-04-play.png` });
    check(`${size}: Play now starts play`, true);
    check(`${size}: no ideas in Play`, chipsInPlay === 0, { chipsInPlay });
    check(
      `${size}: contrast`,
      buildingAssistant?.worst >= 4.5 &&
        assistant?.worst >= 4.5 &&
        mode?.worst >= 4.5 &&
        buildingTitle?.worst >= 4.5 &&
        editTitle?.worst >= 4.5 &&
        playTitle?.worst >= 4.5,
      result.contrast,
    );

    // Back in Edit, Share is primary again and Play is no longer invited.
    await tap(
      page,
      page.locator(".play-toolbar > button", { hasText: /^Edit/ }),
      size,
    );
    await page.waitForTimeout(600);
    const after = await toolbarState(page);
    check(
      `${size}: Share is primary after the first Play`,
      after.share?.filled && !after.play?.invited,
      after,
    );

    // A chip fills and focuses the composer.
    if (size === "phone") {
      const handle = page.locator(".sheet-handle");
      if ((await handle.getAttribute("aria-expanded")) === "false")
        await handle.tap();
      await page.waitForTimeout(500);
    }
    const chip = page.locator(".suggested-edits button").first();
    const chipLabel = (await chip.textContent())?.trim();
    await tap(page, chip, size);
    const composer = await page.evaluate(() => ({
      value: document.getElementById("prompt")?.value,
      focused: document.activeElement?.id === "prompt",
    }));
    check(
      `${size}: an idea fills and focuses the composer`,
      composer.value === chipLabel && composer.focused,
      { chipLabel, ...composer },
    );
    await page.locator("#prompt").fill("");

    // The browser's font size preference scales the conversation.
    if (desktop) {
      const session = await context.newCDPSession(page);
      const size16 = await page
        .locator("#world-chat .message.user")
        .first()
        .evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
      await session.send("Page.setFontSizes", {
        fontSizes: { standard: 20, fixed: 16 },
      });
      await page.waitForTimeout(300);
      const size20 = await page
        .locator("#world-chat .message.user")
        .first()
        .evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
      await session.send("Page.setFontSizes", {
        fontSizes: { standard: 16, fixed: 13 },
      });
      check(`${size}: follows the browser font size`, size20 >= size16 * 1.25, {
        size16,
        size20,
      });

      // Dialogs have names.
      await page.getByRole("button", { name: "Connections" }).click();
      const dialog = page.locator("dialog[open]");
      await dialog.waitFor();
      const dialogName = await dialog.evaluate((node) => {
        const id = node.getAttribute("aria-labelledby");
        return (
          node.getAttribute("aria-label") ??
          (id ? document.getElementById(id)?.textContent : null)
        );
      });
      check(`${size}: Connections dialog has a name`, Boolean(dialogName), {
        dialogName,
      });
      await page.keyboard.press("Escape");
    }
  } catch (error) {
    check(`${size}: run`, false, {
      error: String(error?.message ?? error).split("\n")[0],
    });
    await page
      .screenshot({ path: `${evidence}/${size}-error.png` })
      .catch(() => undefined);
  } finally {
    await context.close();
  }
}

/** Records each generation request's prompt and the objects it sends. */
function recordGenerationRequests(page) {
  const requests = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/generate" &&
      request.method() === "POST"
    )
      try {
        const body = JSON.parse(request.postData() ?? "{}");
        requests.push({
          prompt: body.prompt,
          entities: (body.project?.entities ?? []).map(({ id }) => id),
        });
      } catch {
        requests.push({ unreadable: true });
      }
  });
  return requests;
}

/** Starts the flagship build and stops it 2.6 s after Create. */
async function buildAndStop(page) {
  await openLanding(page);
  await page.locator("#prompt").fill(FLAGSHIP);
  const clicked = Date.now();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.waitForTimeout(Math.max(0, 2_600 - (Date.now() - clicked)));
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page
    .getByText(/^Stopped\. Kept \d+ finished object/)
    .first()
    .waitFor({ timeout: 20_000 });
  await page.waitForTimeout(400);
}

async function waitForRun(page) {
  await page
    .locator(".authoring-activity-message .pulse-orb")
    .first()
    .waitFor({ timeout: 20_000 });
  await page
    .locator(".authoring-activity-message .pulse-orb")
    .first()
    .waitFor({ state: "detached", timeout: 90_000 });
  await page.waitForTimeout(800);
}

async function stopAndContinue(browser) {
  const { context, page } = await openContext(browser, "desktop");
  const requests = recordGenerationRequests(page);
  const result = (report.checks.stop = {});
  try {
    await buildAndStop(page);
    const refill = await page.locator("#prompt").inputValue();
    await page.screenshot({ path: `${evidence}/stop-01-stopped.png` });
    check(
      "stop: composer holds the original request",
      refill === FLAGSHIP && !/Continue this request/.test(refill),
      { refill: refill.slice(0, 120) },
    );
    const kept = (await storageSnapshot(page)).project.entities.map(
      ({ id }) => id,
    );
    result.kept = kept;
    await page.locator("#prompt").fill("");
    // The stop notice offers it; the chat offers it once the notice is gone.
    await page
      .getByRole("button", { name: "Continue building" })
      .first()
      .click();
    await waitForRun(page);
    await page.screenshot({ path: `${evidence}/stop-02-continued.png` });
    const chat = await page.locator("#world-chat").innerText();
    const composer = await page.locator("#prompt").inputValue();
    check(
      "stop: continuing shows a marker, not the instruction",
      chat.includes("Continuing your build…") &&
        !/Continue this request/.test(chat) &&
        !/Continue this request/.test(composer),
      { chatTail: chat.slice(-400) },
    );
    const continued = requests.at(-1);
    const after = (await storageSnapshot(page)).project.entities.map(
      ({ id }) => id,
    );
    result.requests = requests.map((request) => ({
      ...request,
      prompt: request.prompt?.slice(0, 110),
    }));
    check(
      "stop: Continue building asks only for what remains",
      requests.length === 2 &&
        continued.prompt?.startsWith(KEPT_PREFIX) &&
        kept.length > 0 &&
        kept.every((id) => continued.entities.includes(id)) &&
        kept.every((id) => after.filter((other) => other === id).length === 1),
      { kept: kept.length, after: after.length },
    );
  } catch (error) {
    check("stop: run", false, {
      error: String(error?.message ?? error).split("\n")[0],
    });
    await page
      .screenshot({ path: `${evidence}/stop-error.png` })
      .catch(() => undefined);
  } finally {
    await context.close();
  }
}

/**
 * After Stop, the composer holds the user's request. Sending it edited still
 * continues from the kept objects, with the new words; clearing it and
 * writing a new request sends just that request.
 */
async function stopThenSend(browser, kind) {
  const { context, page } = await openContext(browser, "desktop");
  const requests = recordGenerationRequests(page);
  const name = `stop-${kind}`;
  const result = (report.checks[name] = {});
  try {
    await buildAndStop(page);
    const kept = (await storageSnapshot(page)).project.entities.map(
      ({ id }) => id,
    );
    result.kept = kept.length;
    const field = page.locator("#prompt");
    const refill = await field.inputValue();
    let typed;
    if (kind === "edit") {
      typed = refill.replace("five glowing crystals", "six glowing crystals");
      await field.fill(typed);
    } else {
      typed = "Add a little wooden bridge over the pond.";
      await field.fill("");
      await field.pressSequentially(typed);
    }
    await field.press("Enter");
    await waitForRun(page);
    await page.screenshot({ path: `${evidence}/${name}-sent.png` });
    const sent = requests.at(-1);
    result.sent = sent?.prompt?.slice(0, 160);
    const chat = await page.locator("#world-chat").innerText();
    if (kind === "edit")
      check(
        `${name}: an edited request still continues the kept build`,
        refill === FLAGSHIP &&
          typed !== refill &&
          requests.length === 2 &&
          sent.prompt?.startsWith(KEPT_PREFIX) &&
          sent.prompt.endsWith(`: ${typed}`) &&
          kept.length > 0 &&
          kept.every((id) => sent.entities.includes(id)) &&
          chat.includes(typed) &&
          !/Continue this request/.test(chat),
        { kept: kept.length, chatTail: chat.slice(-300) },
      );
    else
      check(
        `${name}: a new request is sent as written`,
        requests.length === 2 &&
          sent.prompt === typed &&
          chat.includes(typed) &&
          !/Continue this request/.test(chat),
        { chatTail: chat.slice(-300) },
      );
  } catch (error) {
    check(`${name}: run`, false, {
      error: String(error?.message ?? error).split("\n")[0],
    });
    await page
      .screenshot({ path: `${evidence}/${name}-error.png` })
      .catch(() => undefined);
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({ headless: true, args: launchArgs });
try {
  for (const size of sizeNames) await launchMoment(browser, size);
  if (runStop) {
    await stopAndContinue(browser);
    await stopThenSend(browser, "edit");
    await stopThenSend(browser, "new");
  }
} finally {
  await browser.close();
}
check("no provider or external calls", report.external.length === 0, {
  external: report.external,
});
check("no page errors", report.pageErrors.length === 0);
report.passed = report.failures.length === 0;
await writeFile(
  `${evidence}/report.json`,
  `${JSON.stringify(report, null, 2)}\n`,
);
for (const [name, value] of Object.entries(report.checks))
  if ("ok" in value) console.log(`${value.ok ? "pass" : "FAIL"}  ${name}`);
console.log(report.passed ? `passed ${evidence}` : `failed ${evidence}`);
if (!observe)
  assert.equal(report.failures.length, 0, report.failures.join(", "));
