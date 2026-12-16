#!/usr/bin/env node
// Check that the editor fits the screen it is given and that its notices and
// camera work without dragging. Each size builds the island fixture
// (scripts/fixture-generation.mjs) and measures the landing, the workspace
// and Play:
// - the document never scrolls past the viewport;
// - every primary control (Create or Send, Edit, Play, Undo, Redo, zoom,
//   Frame, Back, and Rotate wherever it shows) is inside the viewport and is
//   what a click at its centre hits, in Edit and in Play;
// - on phones in Play the scene gets at least 85% of the height and the
//   score chip does not cover the portal; where the collapsed sheet's row
//   would cost that share, the sheet leaves the screen;
// - Edit and Play expose aria-pressed, and the composer shows a focus ring.
// Then, once, at 390x844 and 1280x620: a second tab opens the world
// read-only with a neutral notice (no error, no diagnostics); an error keeps
// "Download diagnostics" behind Details and, on a phone, docks above the
// sheet instead of over the middle of the world; and, keyboard only, the
// focused world orbits, pans and zooms, with Rotate buttons for pointers.
// Model, review, publish and account APIs are blocked, and so is every
// non-loopback host, so no provider calls are made. Screenshots and a JSON
// report go to the evidence directory.
//
// Usage:
//   TEST_URL=http://127.0.0.1:3000 node scripts/verify-screen-reach.mjs <evidence directory>
// Options (environment):
//   SCREEN_SIZES     comma list of sizes below (default: all)
//   SCREEN_RENDERER  gpu or swiftshader (default: gpu)
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const output = process.argv[2];
if (!output || process.argv.length !== 3)
  throw Error(
    "Usage: node scripts/verify-screen-reach.mjs <evidence directory>",
  );
const evidence = resolve(output);
await mkdir(evidence, { recursive: true });

const origin = process.env.TEST_URL ?? "http://127.0.0.1:3000";
const renderer = process.env.SCREEN_RENDERER ?? "gpu";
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
const desktop = (width, height, deviceScaleFactor = 1) => ({
  viewport: { width, height },
  deviceScaleFactor,
});
const SIZES = {
  "320x568": phone(320, 568),
  "390x844": phone(390, 844),
  // A 1440x900 screen at 200% zoom.
  "720x450": desktop(720, 450, 2),
  "1024x600": desktop(1024, 600),
  // A 1920x1080 laptop at 150% scaling, less the browser's own chrome.
  "1280x620": desktop(1280, 620, 1.5),
  "1440x900": desktop(1440, 900),
  // Tablets and narrow windows where the toolbar shares its row with the
  // chat column: Edit must stay clear of the column in Edit and Play.
  "768x1024": phone(768, 1024),
  "820x1180": phone(820, 1180),
  "760x800": desktop(760, 800),
  "680x800": desktop(680, 800),
  // The first width where the Rotate buttons join the toolbar.
  "901x700": phone(901, 700),
};
/** Widths up to this use the phone layout (the chat is a bottom sheet). */
const PHONE_LAYOUT_WIDTH = 650;
const sizeNames = (process.env.SCREEN_SIZES ?? Object.keys(SIZES).join(","))
  .split(",")
  .filter(Boolean);
for (const name of sizeNames)
  if (!SIZES[name]) throw Error(`Unknown size ${name}.`);
/** Minimum share of the height the scene keeps in phone Play. */
const PHONE_PLAY_SCENE_SHARE = 0.85;
/**
 * Below this height the collapsed sheet's 54px row would take the scene
 * under that share, so in Play the sheet leaves the screen (globals.css).
 */
const SHEET_LEAVES_PLAY_BELOW_HEIGHT = 760;
/** WCAG 2.2 focus appearance: the ring contrasts at least 3:1. */
const MIN_RING_CONTRAST = 3;

const boundsBundle = await build({
  stdin: {
    contents: `export { committedWorldNavigationBounds } from "./src/lib/world-navigation-bounds";`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const { committedWorldNavigationBounds } = await import(
  `data:text/javascript;base64,${Buffer.from(boundsBundle.outputFiles[0].contents).toString("base64")}`
);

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
const GPU_ARGS = [
  "--use-gl=angle",
  "--use-angle=vulkan",
  "--enable-features=Vulkan",
  "--ignore-gpu-blocklist",
  "--enable-gpu",
];
const SWIFTSHADER_ARGS = [
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
];

const report = { origin, renderer, sizes: {}, checks: {}, failures: [] };
const fail = (where, message) => report.failures.push(`${where}: ${message}`);

async function newContext(browser, options) {
  const run = { external: [], blocked: [], pageErrors: [] };
  const context = await browser.newContext({
    serviceWorkers: "block",
    ...options,
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
      if (/^https?:$/.test(url.protocol)) {
        run.external.push(url.origin);
        return route.abort();
      }
      return route.fallback();
    }
    const write = request.method() !== "GET" && request.method() !== "HEAD";
    if (
      url.pathname.startsWith("/api/") &&
      (BLOCKED.some((pattern) => pattern.test(url.pathname)) ||
        (write && BLOCKED_WRITES.some((pattern) => pattern.test(url.pathname))))
    ) {
      run.blocked.push(`${request.method()} ${url.pathname}`);
      return route.abort();
    }
    return route.fallback();
  });
  // Registered after the blocklist, so it handles /api/generate first.
  await installFixtureGeneration(context);
  await context.addInitScript(() => {
    window.__orbsieLookProbe = {};
    // The camera controls report their target for this check.
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
  });
  return { context, run };
}

async function openPage(context, run) {
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => run.pageErrors.push(error.message));
  return page;
}

/** Wait for two animation frames with no layout change of the shell. */
async function settle(page) {
  let previous = "";
  for (let frame = 0; frame < 60; frame++) {
    const current = await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() =>
            done(
              [".chat-panel, .landing-composer", ".toast", ".game-hud-stack"]
                .map((selector) => {
                  const box = document
                    .querySelector(selector)
                    ?.getBoundingClientRect();
                  return box ? `${box.x},${box.y},${box.width},${box.height}` : "";
                })
                .join("|"),
            ),
          ),
        ),
    );
    if (current === previous) return;
    previous = current;
  }
}

/** Where each named control is, and whether a click at its centre hits it. */
function audit(page, names) {
  return page.evaluate((names) => {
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
      return !element.closest("[inert]");
    };
    const label = (element) =>
      (element.getAttribute("aria-label") || element.textContent || "")
        .trim()
        .replace(/\s+/g, " ");
    const candidates = [
      ...document.querySelectorAll("button, a[href], textarea"),
    ].filter(visible);
    const find = (name) =>
      candidates.find((element) => {
        const text = label(element);
        return name instanceof Array
          ? name.some((n) => text === n || text.startsWith(`${n},`))
          : text === name || text.startsWith(`${name},`);
      });
    const controls = {};
    for (const [key, name] of Object.entries(names)) {
      const element = find(name);
      if (!element) {
        controls[key] = null;
        continue;
      }
      const box = element.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const hit = document.elementFromPoint(x, y);
      controls[key] = {
        label: label(element).slice(0, 40),
        box: [box.left, box.top, box.width, box.height].map(Math.round),
        inside:
          box.left >= -0.5 &&
          box.top >= -0.5 &&
          box.right <= innerWidth + 0.5 &&
          box.bottom <= innerHeight + 0.5,
        hit: Boolean(hit && (hit === element || element.contains(hit))),
        coveredBy:
          hit && !(hit === element || element.contains(hit))
            ? String(hit.className || hit.tagName).slice(0, 50)
            : undefined,
      };
    }
    const scroller = document.scrollingElement;
    return {
      viewport: [innerWidth, innerHeight],
      document: [scroller.scrollWidth, scroller.scrollHeight],
      scrolled: [scroller.scrollLeft, scroller.scrollTop],
      controls,
    };
  }, names);
}

function checkAudit(where, result, optional = []) {
  const [width, height] = result.viewport;
  if (result.document[0] > width + 1 || result.document[1] > height + 1)
    fail(
      where,
      `the document is ${result.document.join("x")}, larger than the ${width}x${height} viewport`,
    );
  if (result.scrolled[0] || result.scrolled[1])
    fail(where, `the document is scrolled by ${result.scrolled.join(",")}`);
  for (const [key, control] of Object.entries(result.controls)) {
    if (!control) {
      if (!optional.includes(key)) fail(where, `${key} is missing`);
    } else if (!control.inside)
      fail(where, `${key} at ${control.box.join(",")} leaves the viewport`);
    else if (!control.hit)
      fail(where, `${key} is covered by ${control.coveredBy}`);
  }
}

/** Contrast ratio of two sRGB colours given as [r, g, b] 0-255. */
function contrast(a, b) {
  const luminance = ([r, g, bl]) => {
    const channel = (value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(bl);
  };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
const rgb = (css) => css.match(/\d+(\.\d+)?/g)?.slice(0, 3).map(Number);

async function build_(page, touch) {
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 90_000 });
  await page.locator("#prompt").fill(PROMPT);
  const create = page.getByRole("button", { name: "Create", exact: true });
  if (touch) await create.tap();
  else await create.click();
  await page.getByText(DONE, { exact: false }).first().waitFor({
    timeout: 120_000,
  });
  await page
    .locator(".authoring-activity-message .pulse-orb")
    .first()
    .waitFor({ state: "detached", timeout: 30_000 })
    .catch(() => {});
}

const WORKSPACE_CONTROLS = {
  send: ["Send", "Change this"],
  edit: "Edit",
  play: ["Play", "Play first section", "Play newer version"],
  undo: "Undo last change",
  redo: "Redo last change",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  frame: ["Frame content", "Frame selected object"],
  back: ["Back to planet", "Back"],
};
/**
 * The toolbar carries Rotate from ROTATE_MIN_WIDTH up, where its row has
 * room; narrower layouts leave them out rather than push Edit under the
 * chat column.
 */
const ROTATE_MIN_WIDTH = 901;
const ROTATE_CONTROLS = {
  rotateLeft: "Rotate view left",
  rotateRight: "Rotate view right",
};

async function runSize(browser, name) {
  const options = SIZES[name];
  const touch = Boolean(options.hasTouch);
  const { context, run } = await newContext(browser, options);
  const page = await openPage(context, run);
  const result = (report.sizes[name] = {});
  const shot = (stage) =>
    page.screenshot({ path: `${evidence}/${name}-${stage}.png` });
  try {
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page
      .locator("main.app[data-renderer-availability=ready]")
      .waitFor({ timeout: 90_000 });
    await page.waitForTimeout(1000);
    await shot("1-landing");
    result.landing = await audit(page, { create: "Create" });
    checkAudit(`${name} landing`, result.landing);
    // The composer shows where focus is.
    await page.locator("#prompt").focus();
    result.composerFocus = await page.evaluate(() => {
      const form = document.querySelector("#prompt").closest(".prompt-form");
      const shell = form.closest(".composer-shell") ?? form;
      const style = getComputedStyle(form);
      const shellStyle = getComputedStyle(shell);
      return {
        outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
        boxShadow: style.boxShadow,
        shellShadow: shellStyle.boxShadow,
      };
    });
    if (
      result.composerFocus.outline.startsWith("none") &&
      !/rgb/.test(result.composerFocus.boxShadow)
    )
      fail(`${name} landing`, "the focused composer shows no focus ring");
    await page.locator("#prompt").blur();

    await build_(page, touch);
    await page.waitForTimeout(1500);
    // A passing notice (no actions) leaves by itself; short phones rest it
    // over the heading row meanwhile (verify-notice-overlap.mjs covers that).
    await page
      .locator(".toast:not(.error, :has(> .toast-actions))")
      .waitFor({ state: "detached", timeout: 10_000 })
      .catch(() => {});
    await settle(page);
    await shot("2-workspace");
    result.workspace = await audit(page, {
      ...WORKSPACE_CONTROLS,
      ...ROTATE_CONTROLS,
    });
    checkAudit(
      `${name} workspace`,
      result.workspace,
      options.viewport.width < ROTATE_MIN_WIDTH
        ? Object.keys(ROTATE_CONTROLS)
        : [],
    );
    result.pressed = await page.evaluate(() =>
      [...document.querySelectorAll(".play-toolbar > button")]
        .slice(0, 2)
        .map((button) => [
          button.textContent.trim(),
          button.getAttribute("aria-pressed"),
        ]),
    );
    if (
      result.pressed.length !== 2 ||
      result.pressed[0][1] !== "true" ||
      result.pressed[1][1] !== "false"
    )
      fail(
        `${name} workspace`,
        `Edit and Play report aria-pressed ${JSON.stringify(result.pressed)}`,
      );

    const play = page.locator(".play-toolbar > button", { hasText: /^Play/ });
    if (touch) await play.tap();
    else await play.click();
    await page.waitForTimeout(2000);
    await settle(page);
    await shot("3-play");
    result.play = await audit(page, {
      edit: "Edit",
      back: ["Back to planet", "Back"],
    });
    checkAudit(`${name} play`, result.play);
    result.play.pressed = await page.evaluate(() =>
      [...document.querySelectorAll(".play-toolbar > button")]
        .slice(0, 2)
        .map((button) => button.getAttribute("aria-pressed")),
    );
    if (result.play.pressed.join() !== "false,true")
      fail(
        `${name} play`,
        `Edit and Play report aria-pressed ${result.play.pressed.join()} in Play`,
      );
    if (touch && options.viewport.width <= PHONE_LAYOUT_WIDTH)
      await measurePhonePlay(page, name, result);
    await page.locator(".play-toolbar > button", { hasText: /^Edit/ }).click();
    await page.waitForTimeout(800);
  } catch (error) {
    fail(name, `stopped: ${error.message.split("\n")[0]}`);
    await shot("zz-failure").catch(() => {});
  }
  result.pageErrors = run.pageErrors;
  result.external = [...new Set(run.external)];
  return { context, page, run, touch };
}

/** Scene share, and the score chip against the projected portal. */
async function measurePhonePlay(page, name, result) {
  const project = await page.evaluate(() =>
    JSON.parse(JSON.stringify(window.__orbsieLookProbe.webgl.project())),
  );
  const portalBounds = committedWorldNavigationBounds({
    ...project,
    entities: project.entities.filter(({ id }) => id === "portal"),
  });
  const layout = await page.evaluate((bounds) => {
    const visible = (element) => {
      const box = element.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) return false;
      for (let node = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden")
          return false;
      }
      return true;
    };
    const chrome = [
      ...document.querySelectorAll(
        ".topbar > *, .workspace-heading, .play-toolbar",
      ),
    ].filter(visible);
    const top = Math.max(
      0,
      ...chrome.map((element) => element.getBoundingClientRect().bottom),
    );
    const sheet = document.querySelector(".chat-panel");
    const sheetShown = visible(sheet);
    const bottom = sheetShown
      ? Math.min(innerHeight, sheet.getBoundingClientRect().top)
      : innerHeight;
    const chip = document.querySelector(".game-hud-stack:not([hidden])");
    const chipBox = chip?.getBoundingClientRect();
    let portal;
    const probe = window.__orbsieLookProbe?.webgl;
    if (probe && bounds.length) {
      const { camera, gl } = probe.three();
      camera.updateMatrixWorld();
      const canvas = gl.domElement.getBoundingClientRect();
      const point = camera.position.clone();
      portal = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
      for (const { min, max } of bounds)
        for (let corner = 0; corner < 8; corner++) {
          point
            .set(
              corner & 1 ? max[0] : min[0],
              corner & 2 ? max[1] : min[1],
              corner & 4 ? max[2] : min[2],
            )
            .project(camera);
          const x = canvas.left + ((point.x + 1) / 2) * canvas.width;
          const y = canvas.top + ((1 - point.y) / 2) * canvas.height;
          portal.left = Math.min(portal.left, x);
          portal.right = Math.max(portal.right, x);
          portal.top = Math.min(portal.top, y);
          portal.bottom = Math.max(portal.bottom, y);
        }
    }
    // The collapsed sheet shows the newest line, never an older one.
    const peek = document.querySelector(".sheet-peek");
    const peekBox = peek?.getBoundingClientRect();
    const lines = [...document.querySelectorAll("#world-chat .message")];
    const last = lines.at(-1)?.cloneNode(true);
    // Buttons and icons are not the line's words.
    last
      ?.querySelectorAll("button, [aria-hidden='true'], .assistant-icon")
      .forEach((element) => element.remove());
    return {
      sheetShown,
      // A sheet that left the screen keeps nothing focusable on it.
      sheetFocusable: [
        ...sheet.querySelectorAll("button, textarea, a[href]"),
      ].some((element) => visible(element) && !element.closest("[inert]")),
      peek: peek && {
        text: peek.textContent,
        inside: peekBox.top >= 0 && peekBox.bottom <= innerHeight + 0.5,
      },
      latestLine: last?.textContent.replace(/\s+/g, " ").trim(),
      chatVisibility: getComputedStyle(document.querySelector("#world-chat"))
        .visibility,
      chromeBottom: top,
      sheetTop: bottom,
      share: (bottom - top) / innerHeight,
      chip: chipBox && {
        left: chipBox.left,
        right: chipBox.right,
        top: chipBox.top,
        bottom: chipBox.bottom,
      },
      portal,
    };
  }, portalBounds);
  result.phonePlay = layout;
  if (layout.share < PHONE_PLAY_SCENE_SHARE)
    fail(
      `${name} play`,
      `the scene gets ${(layout.share * 100).toFixed(1)}% of the height (chrome to ${Math.round(layout.chromeBottom)}px, sheet from ${Math.round(layout.sheetTop)}px)`,
    );
  const sheetLeaves =
    SIZES[name].viewport.height < SHEET_LEAVES_PLAY_BELOW_HEIGHT;
  if (sheetLeaves) {
    if (layout.sheetShown || layout.sheetFocusable)
      fail(`${name} play`, "the collapsed sheet stays on this short screen");
  } else if (!layout.sheetShown)
    fail(`${name} play`, "the collapsed sheet left a screen that has room");
  else if (!layout.peek?.text || layout.peek.text !== layout.latestLine)
    fail(
      `${name} play`,
      `the collapsed sheet shows "${layout.peek?.text}", not the newest line "${layout.latestLine}"`,
    );
  else if (!layout.peek.inside)
    fail(`${name} play`, "the collapsed sheet's line leaves the viewport");
  if (layout.chatVisibility !== "hidden")
    fail(`${name} play`, "older chat lines show under the collapsed sheet");
  const { chip, portal } = layout;
  if (!portal) fail(`${name} play`, "the portal could not be projected");
  else if (
    chip &&
    chip.left < portal.right &&
    portal.left < chip.right &&
    chip.top < portal.bottom &&
    portal.top < chip.bottom
  )
    fail(
      `${name} play`,
      `the score chip ${JSON.stringify(chip)} covers the portal ${JSON.stringify(portal)}`,
    );
}

/** Show an error through the editor's store, as a failed request does. */
function showError(page, text) {
  return page.evaluate((text) => {
    const root = document.querySelector("main.app");
    const key =
      root && Object.keys(root).find((k) => k.startsWith("__reactFiber$"));
    for (let fiber = key ? root[key] : null; fiber; fiber = fiber.return)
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
          value.set({ error: text, notice: "" });
          return true;
        }
      }
    return false;
  }, text);
}

async function checkNotices(name, session) {
  const { context, page, run, touch } = session;
  const where = `${name} notices`;
  const result = (report.checks[`notices-${name}`] = {});
  // The open world in a second tab: read-only, with a neutral notice.
  const second = await openPage(context, run);
  await second.goto(origin, { waitUntil: "domcontentloaded" });
  await second
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 90_000 });
  await second.locator(".resume-pill").first().click();
  await second.getByTestId("read-only-banner").waitFor({ timeout: 30_000 });
  const toast = second.locator(".toast");
  await toast.waitFor({ timeout: 10_000 });
  result.secondTab = await toast.evaluate((element) => ({
    className: element.className,
    role: element.getAttribute("role"),
    text: element.textContent.trim(),
    diagnostics: [...element.querySelectorAll("button")].some((button) =>
      /Download diagnostics|^Details/.test(button.textContent.trim()),
    ),
  }));
  await second.screenshot({ path: `${evidence}/${name}-4-second-tab.png` });
  if (/\berror\b/.test(result.secondTab.className))
    fail(where, "the second tab shows the read-only state as an error");
  if (result.secondTab.role !== "status")
    fail(where, `the second tab's notice has role ${result.secondTab.role}`);
  if (result.secondTab.diagnostics)
    fail(where, "the second tab's notice offers diagnostics");
  await second.close();

  // A genuine failure keeps diagnostics behind Details.
  await page.bringToFront();
  if (touch) {
    const sheetOpen = await page.evaluate(() =>
      document.querySelector("main.app").classList.contains("sheet-open"),
    );
    if (!sheetOpen) await page.locator(".sheet-handle").click();
  }
  if (!(await showError(page, "Your AI provider could not complete this request. Check its connection or try again.")))
    throw Error("The editor store was not found.");
  await page.locator(".toast.error").waitFor({ timeout: 5_000 });
  await settle(page);
  const before = await page.evaluate(() => {
    const toast = document.querySelector(".toast");
    const box = (element) => {
      const rect = element?.getBoundingClientRect();
      return rect && { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    };
    const buttons = [...toast.querySelectorAll("button")].map((button) =>
      button.textContent.trim(),
    );
    return {
      toast: box(toast),
      toolbar: box(document.querySelector(".play-toolbar")),
      sheet: box(document.querySelector(".chat-panel")),
      buttons,
      expanded: toast
        .querySelector(".toast-details-toggle")
        ?.getAttribute("aria-expanded"),
    };
  });
  result.error = before;
  await page.screenshot({ path: `${evidence}/${name}-5-error.png` });
  if (before.buttons.includes("Download diagnostics"))
    fail(where, "Download diagnostics shows before Details is opened");
  if (before.expanded !== "false")
    fail(where, "the error has no closed Details disclosure");
  if (touch) {
    // Docked above the sheet, below the toolbar: the middle of the world
    // between them stays clear.
    const middle = (before.toolbar.bottom + before.sheet.top) / 2;
    if (before.toast.bottom > before.sheet.top + 1)
      fail(where, "the error covers the sheet");
    if (before.toast.top < before.toolbar.bottom - 1)
      fail(where, "the error covers the toolbar");
    if (before.toast.top < middle && before.toast.bottom > middle)
      fail(where, `the error covers the middle of the world (${middle}px)`);
  }
  await page.locator(".toast-details-toggle").click();
  const download = page
    .locator(".toast")
    .getByRole("button", { name: "Download diagnostics", exact: true });
  await download.waitFor({ timeout: 5_000 });
  result.detailsOpens = await download.isVisible();
  await page.screenshot({ path: `${evidence}/${name}-6-error-details.png` });
  await page.getByRole("button", { name: "Dismiss message" }).click();
  await page.locator(".toast").waitFor({ state: "detached", timeout: 5_000 });
}

async function checkKeyboard(name, session) {
  const { page } = session;
  const where = `${name} keyboard`;
  const result = (report.checks[`keyboard-${name}`] = {});
  const view = () =>
    page.evaluate(() => {
      const controls = document.querySelector(".editor-camera-controls");
      const compass = controls?.querySelector(".editor-camera-compass");
      const heading = Number(
        compass?.getAttribute("aria-label")?.match(/heading (\d+)/)?.[1],
      );
      const zoom = controls
        ?.querySelector('button[aria-label^="Zoom in"]')
        ?.getAttribute("aria-label");
      return {
        heading,
        zoom,
        target: controls?.dataset.target,
      };
    });
  const region = page.locator(".gameplay-region");
  await region.focus();
  result.focusVisible = await region.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
      focused: document.activeElement === element,
    };
  });
  if (!result.focusVisible.focused) fail(where, "the world cannot take focus");
  const start = await view();
  result.start = start;
  for (let step = 0; step < 4; step++) {
    await page.keyboard.press("Shift+ArrowRight");
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(600);
  const turned = await view();
  result.turned = turned;
  const turnedBy = (turned.heading - start.heading + 360) % 360;
  if (Math.abs(turnedBy - 60) > 2)
    fail(where, `Shift+ArrowRight four times turned the view ${turnedBy}°`);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(600);
  const panned = await view();
  result.panned = panned;
  if (!panned.target || panned.target === turned.target)
    fail(where, `the arrow keys did not pan (${turned.target} -> ${panned.target})`);
  await page.keyboard.press("+");
  await page.waitForTimeout(600);
  const zoomed = await view();
  result.zoomed = zoomed;
  if (zoomed.zoom === panned.zoom) fail(where, "+ did not zoom in");
  await page.keyboard.press("-");
  await page.keyboard.press("-");
  await page.waitForTimeout(600);
  const zoomedOut = await view();
  if (zoomedOut.zoom === zoomed.zoom) fail(where, "- did not zoom out");
  await page.screenshot({ path: `${evidence}/${name}-7-keyboard.png` });
  // The world keeps focus: the keys did not move focus or scroll the chat.
  result.focusKept = await page.evaluate(
    () => document.activeElement?.classList.contains("gameplay-region") ?? false,
  );
  if (!result.focusKept) fail(where, "the keys moved focus off the world");
  // Pointer users who cannot drag turn the view with buttons.
  const left = page.getByRole("button", { name: "Rotate view left" });
  const right = page.getByRole("button", { name: "Rotate view right" });
  for (const button of [left, right])
    if (!(await button.isVisible()))
      fail(where, "a Rotate button is not visible");
  const beforeButton = await view();
  await right.click();
  await page.waitForTimeout(600);
  const afterRight = await view();
  result.rotateButton = [beforeButton.heading, afterRight.heading];
  if (afterRight.heading === beforeButton.heading)
    fail(where, "Rotate view right did not turn the view");
  await left.focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  const afterLeft = await view();
  if (afterLeft.heading !== beforeButton.heading)
    fail(where, "Rotate view left with Enter did not turn the view back");
  // Arrow keys in the chat still scroll the chat, not the camera.
  const chatBefore = await view();
  await page.locator("#world-chat").focus();
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(300);
  const chatAfter = await view();
  if (chatAfter.target !== chatBefore.target)
    fail(where, "an arrow key in the chat moved the camera");
  // Focus rings contrast with the paper and the sage world behind them.
  await page.getByRole("button", { name: "Undo last change" }).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  result.ring = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement);
    return { color: style.outlineColor, style: style.outlineStyle };
  });
  const ring = rgb(result.ring.color);
  for (const [backgroundName, background] of [
    ["paper", [255, 255, 245]],
    ["sage", [168, 196, 128]],
    ["sky", [216, 234, 230]],
  ]) {
    const ratio = ring ? contrast(ring, background) : 0;
    result.ring[backgroundName] = Number(ratio.toFixed(2));
    if (ratio < MIN_RING_CONTRAST)
      fail(where, `the focus ring is ${ratio.toFixed(2)}:1 on ${backgroundName}`);
  }
}

/** An equivalent of the axe rules that this change touches. */
async function accessibilityAudit(name, page) {
  const problems = await page.evaluate(() => {
    const problems = [];
    const named = (element) =>
      Boolean(
        (
          element.getAttribute("aria-label") ||
          element.getAttribute("aria-labelledby") ||
          element.textContent ||
          element.getAttribute("title") ||
          ""
        ).trim(),
      );
    for (const element of document.querySelectorAll("button, a[href]")) {
      if (element.closest("[aria-hidden=true]")) {
        if (element.tabIndex >= 0 && !element.disabled)
          problems.push(
            `focusable ${element.outerHTML.slice(0, 80)} inside aria-hidden`,
          );
        continue;
      }
      if (!named(element))
        problems.push(`unnamed ${element.outerHTML.slice(0, 80)}`);
    }
    for (const element of document.querySelectorAll("[aria-pressed]"))
      if (!["true", "false", "mixed"].includes(element.getAttribute("aria-pressed")))
        problems.push(`invalid aria-pressed on ${element.textContent}`);
    for (const element of document.querySelectorAll("[aria-controls]"))
      for (const id of element.getAttribute("aria-controls").split(/\s+/))
        if (id && !document.getElementById(id) && element.getAttribute("aria-expanded") === "true")
          problems.push(`aria-controls ${id} is missing`);
    const ids = new Map();
    for (const element of document.querySelectorAll("[id]"))
      ids.set(element.id, (ids.get(element.id) ?? 0) + 1);
    for (const [id, count] of ids)
      if (count > 1) problems.push(`duplicate id ${id}`);
    return problems;
  });
  report.checks[`a11y-${name}`] = problems;
  for (const problem of problems) fail(`${name} a11y`, problem);
}

const browser = await chromium.launch({
  headless: true,
  args: renderer === "gpu" ? GPU_ARGS : SWIFTSHADER_ARGS,
});
try {
  for (const name of sizeNames) {
    const session = await runSize(browser, name);
    try {
      if (name === "390x844" || name === "1280x620") {
        await accessibilityAudit(name, session.page);
        if (name === "1280x620") await checkKeyboard(name, session);
        await checkNotices(name, session);
      }
    } catch (error) {
      fail(name, `stopped: ${error.message.split("\n")[0]}`);
      await session.page
        .screenshot({ path: `${evidence}/${name}-zz-checks.png` })
        .catch(() => {});
    }
    report.sizes[name].external = [...new Set(session.run.external)];
    await session.context.close();
  }
} finally {
  await browser.close();
}
await writeFile(
  `${evidence}/report.json`,
  `${JSON.stringify(report, null, 2)}\n`,
);
for (const [name, size] of Object.entries(report.sizes)) {
  const share = size.phonePlay
    ? ` play scene ${(size.phonePlay.share * 100).toFixed(1)}%`
    : "";
  console.log(
    `${name}: landing doc ${size.landing?.document.join("x")}, workspace doc ${size.workspace?.document.join("x")}${share}`,
  );
}
if (report.failures.length) {
  console.error(report.failures.map((line) => `FAIL ${line}`).join("\n"));
  process.exit(1);
}
console.log(`Screen reach checks passed. Evidence: ${evidence}`);
