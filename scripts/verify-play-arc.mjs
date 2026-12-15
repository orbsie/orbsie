#!/usr/bin/env node
/**
 * Play arc: goal visible at Play, progress toward it, a start card for
 * shared games, a result card with a next step, and the portal gate.
 *
 * Deterministic fixture generation only; zero provider calls. Run against a
 * dev or production server with providers blanked:
 *
 *   TEST_URL=http://127.0.0.1:3861 node scripts/verify-play-arc.mjs
 *
 * PLAY_ARC_RENDERER=gpu (default) or swiftshader; PLAY_ARC_ONLY=a comma list
 * of sections (editor-desktop, editor-mobile, legacy, garden, standalone,
 * playlink, countdown, frame). Screenshots and the report go to PLAY_ARC_OUT.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { compressSync, strFromU8, strToU8, unzipSync } from "fflate";
import sharp from "sharp";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3861").origin;
const OUT = process.env.PLAY_ARC_OUT ?? "docs/evidence/play-arc";
const RENDERER = process.env.PLAY_ARC_RENDERER ?? "gpu";
const ONLY = new Set(
  (
    process.env.PLAY_ARC_ONLY ??
    "editor-desktop,editor-mobile,legacy,garden,standalone,playlink,countdown,frame"
  ).split(","),
);
const STANDALONE_PORT = Number(process.env.PLAY_ARC_STANDALONE_PORT ?? 3862);
const PARENT_PORT = Number(process.env.PLAY_ARC_PARENT_PORT ?? 3863);
const FLAGSHIP =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.";
const GARDEN = "A garden whose flowers open when clicked";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
await mkdir(OUT, { recursive: true });

const args =
  RENDERER === "gpu"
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
const browser = await chromium.launch({ headless: true, args });
const report = { origin, renderer: RENDERER, checks: {}, pageErrors: [] };
const blocked = [];
const children = [];

function check(name, passed, evidence) {
  report.checks[name] = { passed: Boolean(passed), ...evidence };
  console.log(
    `${passed ? "PASS" : "FAIL"} ${name} ${JSON.stringify(evidence)}`,
  );
}

/** Local only: no provider, publish, review or remote request leaves. */
async function guard(context, allowedOrigins) {
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "data:" || url.protocol === "blob:")
      return route.fallback();
    if (!allowedOrigins.includes(url.origin)) {
      blocked.push(url.href);
      return route.abort();
    }
    if (
      /^\/api\/(generate\/review|generate\/campaign|chatgpt\/|provider-session|publish|models|generation-diagnostics|waitlist)/.test(
        url.pathname,
      ) ||
      (route.request().method() !== "GET" &&
        /^\/api\/(projects|generation-runs|generated-models|orb-session)/.test(
          url.pathname,
        ))
    ) {
      blocked.push(url.href);
      return route.abort();
    }
    return route.fallback();
  });
}

async function newContext(viewport, { mobile = false, allowed = [] } = {}) {
  const context = await browser.newContext({
    viewport,
    serviceWorkers: "block",
    acceptDownloads: true,
    ...(mobile && {
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    }),
  });
  await context.addInitScript(() => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
  });
  context.on("page", (page) =>
    page.on("pageerror", (error) => report.pageErrors.push(error.message)),
  );
  await guard(context, [origin, ...allowed]);
  return context;
}

const observe = (target) =>
  target.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.() ?? null);
const gates = (target) =>
  target.evaluate(() => window.__ORBSIE_PORTAL_GATES__ ?? {});
const distance = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
/** Wait for a card's entrance animations so screenshots show it settled. */
const settled = (card) =>
  card.evaluate((element) =>
    Promise.all(
      element.getAnimations({ subtree: true }).map(({ finished }) => finished),
    ),
  );

async function buildWorld(page, prompt) {
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 90_000 });
  await page.locator("#prompt").fill(prompt);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const play = page.locator(".play-toolbar button", { hasText: /^Play/ });
  await expect(play).toBeEnabled({ timeout: 120_000 });
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.querySelector("main.app")?.textContent ?? "",
        ),
      {
        timeout: 120_000,
      },
    )
    .toMatch(/Your (island|little garden) is/);
  // Let the commit settle into the checked build before playing.
  await page.waitForTimeout(1500);
  return play;
}

/** Press Play and sample the HUD and the objectives every frame. */
async function pressPlayAndSample(page, play) {
  await play.click();
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const start = performance.now();
        const samples = [];
        const tick = () => {
          const t = performance.now() - start;
          samples.push({
            t: Math.round(t),
            hud: document.querySelector(".game-hud")?.textContent ?? null,
            open:
              document.querySelector(".game-hud-stack details")?.open ?? null,
          });
          if (t < 600) requestAnimationFrame(tick);
          else resolve(samples);
        };
        tick();
      }),
  );
}

/** Movement basis from two short presses: W is forward, D is right. */
async function calibrate(page) {
  const step = async (key) => {
    const before = (await observe(page)).player.position;
    await page.keyboard.down(key);
    await page.waitForTimeout(260);
    await page.keyboard.up(key);
    await page.waitForTimeout(200);
    const after = (await observe(page)).player.position;
    const dx = after[0] - before[0],
      dz = after[2] - before[2];
    const length = Math.hypot(dx, dz);
    assert(length > 0.2, `${key} moved the avatar only ${length} m`);
    return [dx / length, dz / length];
  };
  return { forward: await step("w"), right: await step("d") };
}

const held = new Set();
async function hold(page, keys) {
  for (const key of [...held])
    if (!keys.includes(key)) {
      await page.keyboard.up(key);
      held.delete(key);
    }
  for (const key of keys)
    if (!held.has(key)) {
      await page.keyboard.down(key);
      held.add(key);
    }
}

/** Closed-loop walk to a world XZ point using the observed position. */
async function walkTo(page, basis, target, tolerance = 0.3, timeout = 15_000) {
  const until = Date.now() + timeout;
  for (;;) {
    const observation = await observe(page);
    const [x, , z] = observation.player.position;
    const dx = target[0] - x,
      dz = target[1] - z;
    if (Math.hypot(dx, dz) < tolerance || Date.now() > until) {
      await hold(page, []);
      return { reached: Math.hypot(dx, dz) < tolerance, observation };
    }
    const f = dx * basis.forward[0] + dz * basis.forward[1];
    const r = dx * basis.right[0] + dz * basis.right[1];
    const keys = [];
    if (Math.abs(f) > tolerance / 2) keys.push(f > 0 ? "w" : "s");
    if (Math.abs(r) > tolerance / 2) keys.push(r > 0 ? "d" : "a");
    await hold(page, keys);
    await page.waitForTimeout(30);
  }
}

/** Mean relative luminance (0..1) of a page region. */
async function luminance(page, box) {
  const clip = {
    x: Math.max(0, box.x),
    y: Math.max(0, box.y),
    width: Math.max(2, box.width),
    height: Math.max(2, box.height),
  };
  const png = await page.screenshot({ clip });
  const { data, info } = await sharp(png)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let sum = 0;
  for (let index = 0; index < data.length; index += info.channels)
    sum +=
      (0.2126 * data[index] +
        0.7152 * data[index + 1] +
        0.0722 * data[index + 2]) /
      255;
  return { mean: sum / (data.length / info.channels), png };
}

async function downloadWorld(page) {
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Download your world/ }).click();
  const download = await pending;
  const bytes = await readFile(await download.path());
  await page.keyboard.press("Escape");
  return bytes;
}

async function serveZip(bytes, port) {
  const directory = await mkdtemp(path.join(tmpdir(), "play-arc-"));
  for (const [name, content] of Object.entries(unzipSync(bytes))) {
    if (name.endsWith("/")) continue;
    const file = path.join(directory, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  const server = spawn(
    "python3",
    [
      "-m",
      "http.server",
      String(port),
      "--bind",
      "127.0.0.1",
      "--directory",
      directory,
    ],
    { stdio: "ignore" },
  );
  children.push(server);
  const url = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  return {
    url,
    async close() {
      server.kill();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

/** Reuse a saved island export when the editor section is skipped. */
let islandZip = ONLY.has("editor-desktop")
  ? undefined
  : await readFile(`${OUT}/island.zip`).catch(() => undefined);

async function editorDesktop() {
  const context = await newContext(DESKTOP);
  await installFixtureGeneration(context, { fixture: "modern" });
  const page = await context.newPage();
  const play = await buildWorld(page, FLAGSHIP);
  islandZip = await downloadWorld(page);
  await writeFile(`${OUT}/island.zip`, islandZip);

  // Goal visible within 300 ms of Play, folded away after 4.5 s.
  const samples = await pressPlayAndSample(page, play);
  const firstGoal = samples.find(
    (sample) => /0\s*\/\s*5\s*Crystals/.test(sample.hud ?? "") && sample.open,
  );
  check("desktop goal visible at Play", firstGoal && firstGoal.t <= 300, {
    firstGoal,
    first: samples[0],
  });
  await page.screenshot({ path: `${OUT}/desktop-01-play-start.png` });
  const locked = await gates(page);
  await page.waitForTimeout(4500 - (samples.at(-1)?.t ?? 0));
  const closedAfter = await page.evaluate(
    () => document.querySelector(".game-hud-stack details")?.open,
  );
  check("desktop objectives fold after 4.5 s", closedAfter === false, {
    closedAfter,
  });
  check("desktop portal starts locked", locked.portal?.open === false, {
    gate: locked.portal,
  });

  // Holding W collects all five; 5 / 5 shows before the win card.
  await page.keyboard.down("w");
  let fiveAt, winAt;
  const started = Date.now();
  while (Date.now() - started < 15_000 && winAt === undefined) {
    const state = await page.evaluate(() => ({
      hud: document.querySelector(".game-hud")?.textContent ?? "",
      win: Boolean(document.querySelector(".win-card")),
    }));
    if (fiveAt === undefined && /5\s*\/\s*5/.test(state.hud) && !state.win)
      fiveAt = Date.now() - started;
    if (state.win) winAt = Date.now() - started;
    await page.waitForTimeout(25);
  }
  await page.keyboard.up("w");
  check(
    "desktop 5 / 5 shows before the win card",
    fiveAt !== undefined && winAt > fiveAt,
    {
      fiveAtMs: fiveAt,
      winAtMs: winAt,
    },
  );
  const card = page.locator(".win-card");
  const detail = await card.locator("#play-result-detail").textContent();
  const actions = await card.getByRole("button").allTextContents();
  await page.screenshot({ path: `${OUT}/desktop-02-win-card.png` });
  check(
    "desktop win card offers Play again, Change something and Share",
    ["Play again", "Change something", "Share"].every((name) =>
      actions.some((action) => action.trim() === name),
    ) && /collected all 5 crystals/.test(detail ?? ""),
    { actions: actions.map((action) => action.trim()), detail },
  );

  // Play again, then reach the portal at 2 / 5 and later at 5 / 5.
  await card.getByRole("button", { name: "Play again" }).click();
  await expect(page.locator(".game-hud")).toContainText(/0\s*\/\s*5/);
  await page.waitForTimeout(300);
  const basis = await calibrate(page);
  const routePoint = (meters, offset = 0) => [
    -Math.sin(0.5) * meters + Math.cos(0.5) * offset,
    5 - Math.cos(0.5) * meters - Math.sin(0.5) * offset,
  ];
  for (const meters of [2, 3.5]) await walkTo(page, basis, routePoint(meters));
  await expect(page.locator(".game-hud")).toContainText(/2\s*\/\s*5/);
  // Around the remaining crystals, away from the platforms and the tree.
  await walkTo(page, basis, routePoint(4.2, 1.7));
  await walkTo(page, basis, routePoint(9.4, 1.7));
  const standoff = routePoint(9.3);
  await walkTo(page, basis, standoff, 0.2);
  await page.waitForTimeout(700);
  const lockedGate = (await gates(page)).portal;
  const lockedShot = await luminance(page, lockedGate.screen);
  await writeFile(`${OUT}/desktop-03-portal-locked.png`, lockedShot.png);
  await page.screenshot({ path: `${OUT}/desktop-03-portal-locked-full.png` });
  // Walk in and time the hint from the first frame touching the portal.
  await hold(page, []);
  const hintTiming = page.evaluate(
    () =>
      new Promise((resolve) => {
        let touchedAt;
        const tick = () => {
          const observation = window.__ORBSIE_GAMEPLAY_READ__?.();
          const now = performance.now();
          if (
            touchedAt === undefined &&
            observation?.contacts.includes("portal")
          )
            touchedAt = now;
          const hint =
            document.querySelector("[data-portal-hint]")?.textContent;
          if (touchedAt !== undefined && hint)
            return resolve({
              hint,
              afterContactMs: Math.round(now - touchedAt),
            });
          if (touchedAt !== undefined && now - touchedAt > 2000)
            return resolve({ hint: null, afterContactMs: null });
          requestAnimationFrame(tick);
        };
        tick();
      }),
  );
  await walkTo(page, basis, routePoint(11.5), 0.3, 4000);
  const hint = await hintTiming;
  await page.screenshot({ path: `${OUT}/desktop-04-portal-hint.png` });
  check(
    "desktop locked portal hint within 300 ms",
    /Collect 3 more crystals/.test(hint.hint ?? "") &&
      hint.afterContactMs <= 300,
    hint,
  );
  // Collect the other three, return to the same standoff, compare.
  await walkTo(page, basis, routePoint(9.4, 1.7));
  for (const meters of [8, 6.5, 5])
    await walkTo(page, basis, routePoint(meters));
  await expect(page.locator(".game-hud")).toContainText(/5\s*\/\s*5/);
  await walkTo(page, basis, standoff, 0.2);
  await page.waitForTimeout(800);
  const openGate = (await gates(page)).portal;
  const openShot = await luminance(page, openGate.screen);
  await writeFile(`${OUT}/desktop-05-portal-open.png`, openShot.png);
  await page.screenshot({ path: `${OUT}/desktop-05-portal-open-full.png` });
  const change = Math.abs(openShot.mean - lockedShot.mean) / lockedShot.mean;
  check(
    "desktop portal ring luminance changes by 15%",
    openGate.open && change >= 0.15,
    {
      locked: +lockedShot.mean.toFixed(4),
      open: +openShot.mean.toFixed(4),
      relativeChange: +change.toFixed(3),
      lockedBox: lockedGate.screen,
      openBox: openGate.screen,
    },
  );
  await walkTo(page, basis, routePoint(11.5), 0.3, 4000);
  await expect(card).toBeVisible({ timeout: 5000 });

  // Change something: back to Edit with the composer focused.
  await card.getByRole("button", { name: "Change something" }).click();
  await page.waitForTimeout(400);
  const edit = await page.evaluate(() => ({
    playing: document
      .querySelector(".gameplay-region")
      ?.hasAttribute("data-playing"),
    active: document.activeElement?.id ?? document.activeElement?.tagName,
    card: Boolean(document.querySelector(".win-card")),
  }));
  check(
    "desktop Change something leaves Play and focuses #prompt",
    edit.playing === false && edit.active === "prompt" && !edit.card,
    edit,
  );

  // Escape in editor Play returns to Edit within one frame.
  await play.click();
  await page.waitForTimeout(500);
  await page.locator(".gameplay-region").focus();
  const escape = await page.evaluate(
    () =>
      new Promise((resolve) => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
        requestAnimationFrame(() =>
          resolve({
            playing: document
              .querySelector(".gameplay-region")
              ?.hasAttribute("data-playing"),
            editActive:
              document.querySelector(".play-toolbar button.active")
                ?.textContent ?? null,
          }),
        );
      }),
  );
  check(
    "desktop Escape returns to Edit within a frame",
    escape.playing === false,
    escape,
  );

  // Escape on a finished round's card leaves for Edit with the card closed,
  // and the next Play starts a fresh round rather than reopening it.
  await play.click();
  await page.waitForTimeout(500);
  await page.locator(".gameplay-region").focus();
  await page.keyboard.down("w");
  await expect(card).toBeVisible({ timeout: 15_000 });
  await page.keyboard.up("w");
  const playAgain = card.getByRole("button", { name: "Play again" });
  await expect(playAgain).toBeFocused({ timeout: 2000 });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  const dismissed = await page.evaluate(() => ({
    playing: document
      .querySelector(".gameplay-region")
      ?.hasAttribute("data-playing"),
    card: Boolean(document.querySelector(".win-card")),
    editActive:
      document.querySelector(".play-toolbar button.active")?.textContent ??
      null,
  }));
  await page.screenshot({ path: `${OUT}/desktop-06-escape-from-win.png` });
  await play.click();
  await page.waitForTimeout(600);
  const replay = await page.evaluate(() => ({
    playing: document
      .querySelector(".gameplay-region")
      ?.hasAttribute("data-playing"),
    card: Boolean(document.querySelector(".win-card")),
    hud: document.querySelector(".game-hud")?.textContent ?? null,
  }));
  check(
    "desktop Escape on the win card closes it for Edit; Play starts fresh",
    dismissed.playing === false &&
      !dismissed.card &&
      /Edit/.test(dismissed.editActive ?? "") &&
      replay.playing === true &&
      !replay.card &&
      /0\s*\/\s*5/.test(replay.hud ?? ""),
    { dismissed, replay },
  );
  await context.close();
}

async function editorMobile() {
  const context = await newContext(PHONE, { mobile: true });
  await installFixtureGeneration(context, { fixture: "modern" });
  const page = await context.newPage();
  const play = await buildWorld(page, FLAGSHIP);
  const samples = await pressPlayAndSample(page, play);
  const firstGoal = samples.find(
    (sample) => /0\s*\/\s*5\s*Crystals/.test(sample.hud ?? "") && sample.open,
  );
  check("mobile goal visible at Play", firstGoal && firstGoal.t <= 300, {
    firstGoal,
    first: samples[0],
  });
  await page.screenshot({ path: `${OUT}/mobile-01-play-start.png` });
  await page.waitForTimeout(4500 - (samples.at(-1)?.t ?? 0));
  const closedAfter = await page.evaluate(
    () => document.querySelector(".game-hud-stack details")?.open,
  );
  check("mobile objectives fold after 4.5 s", closedAfter === false, {
    closedAfter,
  });
  await page.keyboard.down("w");
  await expect(page.locator(".win-card")).toBeVisible({ timeout: 15_000 });
  await page.keyboard.up("w");
  await page.waitForTimeout(300);
  const controls = await page.locator(".touch-controls").isVisible();
  const hint = await page.locator(".keyboard-hint").count();
  await page.screenshot({ path: `${OUT}/mobile-02-win-card.png` });
  check(
    "mobile touch controls hidden under the win card",
    !controls && hint === 0,
    {
      touchControlsVisible: controls,
      keyboardHints: hint,
    },
  );
  await page
    .locator(".win-card")
    .getByRole("button", { name: "Play again" })
    .click();
  await expect(page.locator(".touch-controls")).toBeVisible();
  check("mobile touch controls return on Play again", true, {});
  await context.close();
}

async function legacyAndGarden(fixture, prompt, name, expected) {
  const context = await newContext(DESKTOP);
  await installFixtureGeneration(context, { fixture });
  const page = await context.newPage();
  const play = await buildWorld(page, prompt);
  await play.click();
  await page.waitForTimeout(800);
  const hud = await page.locator(".game-hud").textContent();
  await page.screenshot({ path: `${OUT}/${name}-hud.png` });
  check(`${name} HUD`, expected.test(hud ?? ""), { hud });
  await context.close();
}

async function standalone() {
  assert(islandZip, "The island ZIP comes from the desktop editor section.");
  const served = await serveZip(islandZip, STANDALONE_PORT);
  try {
    const context = await newContext(DESKTOP, { allowed: [served.url] });
    const page = await context.newPage();
    await page.goto(served.url);
    const startCard = page.locator("[data-play-card=start]");
    await expect(startCard).toBeVisible({ timeout: 60_000 });
    const card = {
      text: await startCard.textContent(),
      playing: await page.locator(".gameplay-region[data-playing]").count(),
      focused: await page.evaluate(() =>
        document.activeElement?.getAttribute("data-play-card-action"),
      ),
    };
    // Evidence only: let the card settle and the world form behind it.
    await settled(startCard);
    await page.waitForTimeout(2000);
    await page.screenshot({ path: `${OUT}/standalone-01-start-card.png` });
    check(
      "standalone start card shows title and objective, not playing",
      /island/i.test(card.text ?? "") &&
        /collect all five crystals/i.test(card.text ?? "") &&
        card.playing === 0 &&
        card.focused === "play",
      card,
    );
    await startCard.getByRole("button", { name: "Play" }).click();
    await expect.poll(async () => (await observe(page))?.playing).toBe(true);
    const before = (await observe(page)).player.position;
    await page.keyboard.down("w");
    await page.waitForTimeout(600);
    const after = (await observe(page)).player.position;
    await page.keyboard.up("w");
    check(
      "standalone Play then W moves at least 1 m in 600 ms",
      distance(before, after) >= 1,
      {
        movedMeters: +distance(before, after).toFixed(2),
      },
    );
    const score = await page.locator(".score").textContent();
    check(
      "standalone score shows the goal",
      /◆\s*\d\s*\/\s*5\s*Crystals/.test(score ?? ""),
      {
        score,
        dataGameScore: await page
          .locator(".score")
          .getAttribute("data-game-score"),
      },
    );
    // Escape pauses; Resume continues from the same place.
    await page.keyboard.press("Escape");
    const paused = page.locator("[data-play-card=paused]");
    await expect(paused).toBeVisible();
    await settled(paused);
    await page.screenshot({ path: `${OUT}/standalone-02-paused.png` });
    const pausedAt = (await observe(page)).player.position;
    await page.keyboard.down("w");
    await page.waitForTimeout(400);
    await page.keyboard.up("w");
    const stillAt = (await observe(page)).player.position;
    await paused.getByRole("button", { name: "Resume" }).click();
    await page.keyboard.down("w");
    await page.waitForTimeout(600);
    const resumedAt = (await observe(page)).player.position;
    await page.keyboard.up("w");
    check(
      "standalone Escape pauses and Resume restores movement",
      distance(pausedAt, stillAt) < 0.05 && distance(stillAt, resumedAt) >= 1,
      {
        movedWhilePaused: +distance(pausedAt, stillAt).toFixed(3),
        movedAfterResume: +distance(stillAt, resumedAt).toFixed(2),
      },
    );
    // ?autoplay=1 skips the card for harnesses.
    await page.goto(`${served.url}/?autoplay=1`);
    await expect(page.locator("main[data-ready=true]")).toBeVisible({
      timeout: 60_000,
    });
    const autoplay = {
      cards: await page.locator("[data-play-card]").count(),
      playing: await page.locator(".gameplay-region[data-playing]").count(),
    };
    check(
      "standalone ?autoplay=1 starts without a card",
      autoplay.cards === 0 && autoplay.playing === 1,
      autoplay,
    );
    await context.close();
  } finally {
    await served.close();
  }
}

/** The same island as an editor play link (#orb=), built locally. */
async function playLink() {
  assert(islandZip, "The island ZIP comes from the desktop editor section.");
  const project = JSON.parse(strFromU8(unzipSync(islandZip)["project.json"]));
  const bytes = compressSync(
    strToU8(JSON.stringify({ ...project, messages: [] })),
  );
  const hash = Buffer.from(bytes)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  const context = await newContext(DESKTOP);
  const page = await context.newPage();
  await page.goto(`${origin}/#orb=${hash}`);
  const startCard = page.locator("[data-play-card=start]");
  await expect(startCard).toBeVisible({ timeout: 90_000 });
  await settled(startCard);
  await page.waitForTimeout(600);
  const card = {
    text: await startCard.textContent(),
    playing: await page.locator(".gameplay-region[data-playing]").count(),
    focused: await page.evaluate(() =>
      document.activeElement?.getAttribute("data-play-card-action"),
    ),
  };
  await page.screenshot({ path: `${OUT}/playlink-01-start-card.png` });
  check(
    "play link opens on the start card, not playing",
    /collect all five crystals/i.test(card.text ?? "") &&
      card.playing === 0 &&
      card.focused === "play",
    card,
  );
  await startCard.getByRole("button", { name: "Play" }).click();
  await expect.poll(async () => (await observe(page))?.playing).toBe(true);
  const before = (await observe(page)).player.position;
  await page.keyboard.down("w");
  await page.waitForTimeout(600);
  const after = (await observe(page)).player.position;
  await page.keyboard.up("w");
  check(
    "play link Play then W moves at least 1 m in 600 ms",
    distance(before, after) >= 1,
    {
      movedMeters: +distance(before, after).toFixed(2),
    },
  );
  await page.keyboard.press("Escape");
  const paused = page.locator("[data-play-card=paused]");
  await expect(paused).toBeVisible();
  await settled(paused);
  await page.screenshot({ path: `${OUT}/playlink-02-paused.png` });
  await paused.getByRole("button", { name: "Resume" }).click();
  await expect(paused).toHaveCount(0);
  await page.keyboard.down("w");
  await expect(page.locator(".win-card")).toBeVisible({ timeout: 15_000 });
  await page.keyboard.up("w");
  const result = page.locator(".win-card");
  const actions = (await result.locator("a, button").allTextContents()).map(
    (text) => text.trim(),
  );
  await page.screenshot({ path: `${OUT}/playlink-03-win-card.png` });
  check(
    "play link pauses, resumes and ends on Play again plus Make your own",
    actions.includes("Play again") &&
      actions.includes("Make your own") &&
      !actions.includes("Change something"),
    { actions },
  );
  await context.close();
}

async function frame() {
  assert(islandZip, "The island ZIP comes from the desktop editor section.");
  const served = await serveZip(islandZip, STANDALONE_PORT);
  const parentOrigin = `http://localhost:${PARENT_PORT}`;
  const parent = createServer((request, response) => {
    const autoplay = request.url?.includes("autoplay") ? "?autoplay=1" : "";
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><title>Share page</title>
<body style="margin:0"><iframe src="${served.url}/${autoplay}" title="Play" style="border:0;width:100vw;height:100vh" allow="fullscreen; gamepad" sandbox="allow-scripts allow-same-origin allow-pointer-lock"></iframe></body>`);
  });
  await new Promise((resolve) =>
    parent.listen(PARENT_PORT, "127.0.0.1", resolve),
  );
  try {
    const context = await newContext(DESKTOP, {
      allowed: [served.url, parentOrigin],
    });
    const page = await context.newPage();
    await page.goto(parentOrigin);
    const game = page.frameLocator("iframe");
    await expect(game.locator("[data-play-card=start]")).toBeVisible({
      timeout: 60_000,
    });
    const child = page
      .frames()
      .find((candidate) => candidate.url().startsWith(served.url));
    await page.keyboard.down("w");
    await page.waitForTimeout(500);
    await page.keyboard.up("w");
    const beforeClick = await observe(child);
    await game.getByRole("button", { name: "Play" }).click();
    await expect.poll(async () => (await observe(child))?.playing).toBe(true);
    const before = (await observe(child)).player.position;
    await page.keyboard.down("w");
    await page.waitForTimeout(600);
    const after = (await observe(child)).player.position;
    await page.keyboard.up("w");
    await page.screenshot({ path: `${OUT}/frame-01-after-play.png` });
    check(
      "cross-origin frame: one click on Play, then W moves at least 1 m",
      distance(before, after) >= 1,
      {
        playingBeforeClick: beforeClick?.playing ?? false,
        movedMeters: +distance(before, after).toFixed(2),
        parentActive: await page.evaluate(
          () => document.activeElement?.tagName,
        ),
      },
    );
    await page.goto(`${parentOrigin}/?autoplay`);
    const autoplayChild = () =>
      page.frames().find((candidate) => candidate.url().startsWith(served.url));
    await expect
      .poll(async () => (await observe(autoplayChild()))?.playing ?? false, {
        timeout: 60_000,
      })
      .toBe(true);
    check(
      "cross-origin frame with ?autoplay=1 starts with no card",
      (await game.locator("[data-play-card]").count()) === 0,
      {},
    );
    await context.close();
  } finally {
    parent.closeAllConnections();
    await new Promise((resolve) => parent.close(resolve));
    await served.close();
  }
}

/** A countdown that starts with the round: it must wait for Play. */
const COUNTDOWN_COMMANDS = [
  {
    type: "reserve_entity",
    entity: {
      id: "beacon",
      label: "Beacon",
      position: [0, 0.8, -3],
      color: "#f3c66b",
      stage: "seed",
    },
  },
  {
    type: "set_geometry",
    id: "beacon",
    geometry: { kind: "crystal", detail: "refined" },
  },
  {
    type: "set_game",
    game: {
      instructions: "Reach the beacon before the storm arrives.",
      variables: [],
      rules: [
        {
          id: "storm",
          trigger: { type: "start" },
          conditions: [],
          actions: [{ type: "start_countdown", name: "storm", seconds: 30 }],
        },
        {
          id: "storm-arrives",
          trigger: { type: "countdown", name: "storm" },
          conditions: [],
          actions: [{ type: "lose" }],
        },
        {
          id: "beacon",
          trigger: { type: "collision", entityId: "beacon" },
          conditions: [],
          actions: [{ type: "win" }],
        },
      ],
    },
  },
  { type: "commit_revision", message: "Beacon run ready." },
];

async function countdown() {
  const editor = await newContext(DESKTOP);
  await editor.route("**/api/generate", (route) =>
    route.fulfill({
      contentType: "application/x-ndjson",
      body:
        COUNTDOWN_COMMANDS.map((command) => JSON.stringify(command)).join(
          "\n",
        ) + "\n",
    }),
  );
  await editor.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } }),
  );
  const editorPage = await editor.newPage();
  await editorPage.goto(origin);
  await editorPage
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 90_000 });
  await editorPage
    .locator("#prompt")
    .fill("A beacon run against a storm countdown");
  await editorPage.getByRole("button", { name: "Create", exact: true }).click();
  await expect(editorPage.getByText("Beacon run ready.").first()).toBeVisible({
    timeout: 60_000,
  });
  await editorPage.waitForTimeout(1000);
  const bytes = await downloadWorld(editorPage);
  await editor.close();
  const served = await serveZip(bytes, STANDALONE_PORT);
  try {
    const context = await newContext(DESKTOP, { allowed: [served.url] });
    const page = await context.newPage();
    await page.goto(served.url);
    await expect(page.locator("[data-play-card=start]")).toBeVisible({
      timeout: 60_000,
    });
    await page.waitForTimeout(3000);
    await page
      .locator("[data-play-card=start]")
      .getByRole("button", { name: "Play" })
      .click();
    const timer = page.locator("[role=timer] b");
    await expect(timer).toBeVisible();
    const first = await timer.textContent();
    check("standalone countdown waits for Play", first === "30s", {
      countdownAfter3sAndPlay: first,
    });
    await page.waitForTimeout(2200);
    const beforePause = Number.parseInt((await timer.textContent()) ?? "", 10);
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-play-card=paused]")).toBeVisible();
    await page.waitForTimeout(3000);
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-play-card]")).toHaveCount(0);
    await expect(timer).toBeVisible();
    const afterResume = Number.parseInt((await timer.textContent()) ?? "", 10);
    await page.waitForTimeout(1500);
    const later = Number.parseInt((await timer.textContent()) ?? "", 10);
    check(
      "standalone pause holds the countdown and Resume restarts it",
      afterResume >= beforePause - 1 && later < afterResume,
      { beforePause, afterResume, oneAndAHalfSecondsLater: later },
    );
    await context.close();
  } finally {
    await served.close();
  }
}

try {
  if (ONLY.has("editor-desktop")) await editorDesktop();
  if (ONLY.has("editor-mobile")) await editorMobile();
  if (ONLY.has("legacy"))
    await legacyAndGarden(
      "legacy",
      FLAGSHIP,
      "legacy",
      /\d\s*\/\s*5\s*Crystals collected/,
    );
  if (ONLY.has("garden"))
    await legacyAndGarden("modern", GARDEN, "modern-garden", /\d+\s*Score/);
  if (ONLY.has("standalone")) await standalone();
  if (ONLY.has("playlink")) await playLink();
  if (ONLY.has("frame")) await frame();
  if (ONLY.has("countdown")) await countdown();
} finally {
  report.blocked = blocked;
  const failed = Object.entries(report.checks).filter(
    ([, result]) => !result.passed,
  );
  report.passed = failed.length === 0 && report.pageErrors.length === 0;
  await writeFile(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  for (const child of children) child.kill();
  await browser.close();
  console.log(
    JSON.stringify(
      {
        passed: report.passed,
        failed: failed.map(([name]) => name),
        pageErrors: report.pageErrors,
        blocked,
      },
      null,
      2,
    ),
  );
  if (!report.passed) process.exitCode = 1;
}
