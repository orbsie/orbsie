// Browser acceptance for built-in play feel: pickup and win bursts, the
// reduced-motion glint, and default sounds (AudioContext only after Play, a
// chime per pickup, mute silences it and persists).
//
// Deterministic fixture generation (modern island), zero provider calls.
// Frames are stepped with Playwright's fake clock, so every capture is a
// fixed 50 ms of game time apart however busy the GPU is.
//
//   TEST_URL=http://127.0.0.1:3871 node scripts/verify-play-feel.mjs
//
// ORBSIE_PLAY_FEEL_OUT sets the evidence directory; ORBSIE_PLAY_FEEL_SIZES
// picks viewports (desktop,mobile); ORBSIE_PLAY_FEEL_RENDERER=swiftshader
// uses software GL instead of the GPU.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const appUrl = process.env.TEST_URL ?? "http://127.0.0.1:3871";
const appOrigin = new URL(appUrl).origin;
const out = process.env.ORBSIE_PLAY_FEEL_OUT ?? "docs/evidence/play-feel";
const sizes = (process.env.ORBSIE_PLAY_FEEL_SIZES ?? "desktop,mobile").split(
  ",",
);
const gpu = process.env.ORBSIE_PLAY_FEEL_RENDERER !== "swiftshader";
const FLAGSHIP =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.";
const STEP_MS = 50;
/** A burst pixel is near white: every channel at least this bright. */
const BRIGHT = 235;
const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  mobile: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  },
};
// Only the canvas is measured: overlays are hidden and the page behind the
// transparent sky turns black, so near-white pixels come from the scene.
// Confetti under the win card is then excluded by the card's own box, and
// full-page (composited) captures of the same frames are kept as evidence.
const CANVAS_ONLY_ID = "play-feel-canvas-only";
const CANVAS_ONLY = `
  html, body { background: #000 !important; }
  body * { visibility: hidden !important; }
  canvas { visibility: visible !important; }
`;

const report = {
  passed: false,
  appUrl,
  renderer: gpu ? "gpu" : "swiftshader",
  fixture: "modern",
  liveProviderCalls: 0,
  method:
    "Playwright fake clock paused during measurement: 50 ms of game time per capture. Canvas-only screenshots. Pickup: near-white pixels (all channels >= 235) inside a radius of the cue's projected screen point that were not near-white in the last frame before the pickup. Win: net gain of near-white or warm/violet confetti pixels around the win point; 'visible' counts only those outside the win card's box in the same frame (full-page captures of those frames are kept as evidence).",
  runs: {},
};

const browser = await chromium.launch({
  headless: true,
  args: gpu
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
      ],
});

async function open(name, options, { reducedMotion = false } = {}) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    reducedMotion: reducedMotion ? "reduce" : "no-preference",
    ...options,
  });
  const run = { external: [], pageErrors: [] };
  report.runs[name] = run;
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.protocol === "data:" || url.protocol === "blob:")
      return route.fallback();
    if (url.origin !== appOrigin) {
      run.external.push(url.origin);
      return route.abort();
    }
    if (
      /^\/api\/(generate\/review|generate\/campaign|chatgpt\/|publish|provider-session|generation-diagnostics|waitlist|auth\/sign-)/.test(
        url.pathname,
      ) ||
      (request.method() !== "GET" &&
        /^\/api\/(projects|generation-runs|generated-models|orb-session)/.test(
          url.pathname,
        ))
    )
      return route.abort();
    return route.fallback();
  });
  await installFixtureGeneration(context, { fixture: "modern" });
  await context.addInitScript(() => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    const audio = (window.__playFeelAudio = {
      created: [],
      starts: 0,
      playClickedAt: null,
    });
    const Native = window.AudioContext;
    if (Native)
      window.AudioContext = class extends Native {
        constructor(...args) {
          super(...args);
          audio.created.push(performance.now());
        }
      };
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      audio.starts += 1;
      return start.apply(this, args);
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => run.pageErrors.push(error.message));
  // Fake timers from the first script on; they follow real time until the
  // measurement pauses them.
  await page.clock.install();
  return { context, page, run };
}

async function buildAndPlay(page, mobile) {
  await page.goto(appUrl, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 90_000 });
  await page.waitForTimeout(1500);
  const prompt = page.locator("#prompt");
  await prompt.fill(FLAGSHIP);
  const create = page.getByRole("button", { name: "Create", exact: true });
  if (mobile) await create.tap();
  else await create.click();
  await page
    .getByText("Your island is alive!", { exact: false })
    .first()
    .waitFor({ timeout: 90_000 });
  await page
    .locator(".authoring-activity-message .pulse-orb")
    .first()
    .waitFor({ state: "detached", timeout: 30_000 })
    .catch(() => {});
  await page.waitForTimeout(1500);
  const before = await audioState(page);
  const play = page.locator(".play-toolbar button", { hasText: /^Play/ });
  if (mobile) await play.tap();
  else await play.click();
  await page.evaluate(
    () => (window.__playFeelAudio.playClickedAt = performance.now()),
  );
  await page.waitForTimeout(900);
  return before;
}

const audioState = (page) =>
  page.evaluate(() => ({
    created: window.__playFeelAudio.created.length,
    starts: window.__playFeelAudio.starts,
  }));
const observe = (page) =>
  page.evaluate(() => {
    const read = window.__ORBSIE_GAMEPLAY_READ__?.();
    return {
      collected: read?.collected ?? [],
      won: read?.won ?? false,
      player: read?.player.position ?? null,
      cues: window.__orbsieGameplayCues ?? [],
      winCard: Boolean(document.querySelector(".win-card")),
    };
  });

async function canvasFrame(page) {
  const png = await page.screenshot();
  const { data, info } = await sharp(png)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, png };
}

/** Near-white pixels within `radius` of `point`, optionally new vs `base`. */
function brightAround(frame, point, radius, base) {
  let count = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const x0 = Math.max(0, Math.floor(point[0] - radius));
  const x1 = Math.min(frame.width - 1, Math.ceil(point[0] + radius));
  const y0 = Math.max(0, Math.floor(point[1] - radius));
  const y1 = Math.min(frame.height - 1, Math.ceil(point[1] + radius));
  const bright = (data, offset) =>
    data[offset] >= BRIGHT &&
    data[offset + 1] >= BRIGHT &&
    data[offset + 2] >= BRIGHT;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      if (Math.hypot(x - point[0], y - point[1]) > radius) continue;
      const offset = (y * frame.width + x) * 3;
      if (!bright(frame.data, offset)) continue;
      if (base && bright(base.data, offset)) continue;
      count += 1;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  return {
    count,
    box: count ? [minX, minY, maxX - minX + 1, maxY - minY + 1] : null,
  };
}

const inside = (rect, x, y) =>
  rect !== null &&
  x >= rect[0] &&
  x < rect[0] + rect[2] &&
  y >= rect[1] &&
  y < rect[1] + rect[3];

/**
 * Pixels within `radius` of `point` that look like confetti: warm or violet
 * colored, or near-white. Returned separately, since the reduced-motion
 * glint is white and must come with no colored pieces. `uncovered` counts
 * both kinds outside the `card` box, where a player can see them.
 */
function confettiAround(frame, point, radius, card = null) {
  let colored = 0;
  let white = 0;
  let uncovered = 0;
  const x0 = Math.max(0, Math.floor(point[0] - radius));
  const x1 = Math.min(frame.width - 1, Math.ceil(point[0] + radius));
  const y0 = Math.max(0, Math.floor(point[1] - radius));
  const y1 = Math.min(frame.height - 1, Math.ceil(point[1] + radius));
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      if (Math.hypot(x - point[0], y - point[1]) > radius) continue;
      const offset = (y * frame.width + x) * 3;
      const [r, g, b] = frame.data.subarray(offset, offset + 3);
      if (r >= BRIGHT && g >= BRIGHT && b >= BRIGHT) white += 1;
      else if (Math.max(r, b) >= 190 && (r - g >= 30 || b - g >= 30))
        colored += 1;
      else continue;
      if (!inside(card, x, y)) uncovered += 1;
    }
  return { colored, white, uncovered };
}

/** Largest shift of a bounding box from the first one, in pixels. */
function boxMotion(boxes) {
  if (boxes.length < 2) return 0;
  const [first] = boxes;
  return Math.max(
    ...boxes.map((box) =>
      Math.max(...box.map((value, index) => Math.abs(value - first[index]))),
    ),
  );
}

const step = (page, ms = STEP_MS) => page.clock.runFor(ms);
const fakeNow = (page) => page.evaluate(() => performance.now());
const winCardRect = (page) =>
  page.evaluate(() => {
    const element = document.querySelector(
      '.win-card, [aria-labelledby="play-result-title"]',
    );
    if (!element) return null;
    const { x, y, width, height } = element.getBoundingClientRect();
    return [x, y, width, height].map(Math.round);
  });

/** Show overlays again for a full-page capture of the paused frame. */
const setCanvasOnly = (page, on) =>
  page.evaluate(
    ([id, on]) => {
      const style = document.getElementById(id);
      if (style) style.media = on ? "all" : "not all";
    },
    [CANVAS_ONLY_ID, on],
  );

/**
 * Capture `duration` ms of 50 ms frames after a cue spawned at `atMs`. Kept
 * frames are saved as canvas-only captures and, with `composited`, also as
 * full-page captures with every overlay in place.
 */
async function follow(
  page,
  atMs,
  duration,
  sample,
  keep,
  dir,
  name,
  composited = false,
) {
  const frames = [];
  for (let index = 0; ; index++) {
    const frame = await canvasFrame(page);
    const ms = Math.round((await fakeNow(page)) - atMs);
    frames.push({ ms, ...(await sample(frame)) });
    if (keep.includes(index)) {
      const at = String(ms).padStart(4, "0");
      await writeFile(`${dir}/${name}-${at}ms.png`, frame.png);
      if (composited) {
        await setCanvasOnly(page, false);
        await page.screenshot({ path: `${dir}/${name}-${at}ms-page.png` });
        await setCanvasOnly(page, true);
      }
    }
    if (ms >= duration) return frames;
    await step(page);
  }
}

async function feel(name, { mobile = false, reducedMotion = false } = {}) {
  const { context, page, run } = await open(
    name,
    VIEWPORTS[mobile ? "mobile" : "desktop"],
    { reducedMotion },
  );
  const dir = `${out}/${name}`;
  await mkdir(dir, { recursive: true });
  try {
    run.audioBeforePlay = await buildAndPlay(page, mobile);
    run.audioAfterPlay = await audioState(page);
    run.audioCreatedAfterPlayClick = await page.evaluate(() => {
      const { created, playClickedAt } = window.__playFeelAudio;
      return created.length === 1 && created[0] <= playClickedAt + 1;
    });
    const radius = mobile ? 110 : 150;
    const canvasOnly = await page.addStyleTag({ content: CANVAS_ONLY });
    await canvasOnly.evaluate((style, id) => (style.id = id), CANVAS_ONLY_ID);
    // From here on game time only moves in 50 ms steps.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100);
    await step(page, 200);
    await page.keyboard.down("w");
    let previous = await canvasFrame(page);
    let state = await observe(page);
    const pickups = [];
    let muted = false;
    for (let index = 0; index < 600 && !state.won; index++) {
      const cuesBefore = state.cues.length;
      await step(page);
      const frame = await canvasFrame(page);
      state = await observe(page);
      const fresh = state.cues.slice(cuesBefore);
      const pickup = fresh.find(({ kind }) => kind === "pickup");
      const win = fresh.find(({ kind }) => kind === "win");
      if (pickup && pickups.length === 0) {
        // The first pickup, frame by frame for one second.
        await page.keyboard.up("w");
        const base = previous;
        const frames = await follow(
          page,
          pickup.atMs,
          1000,
          (current) => brightAround(current, pickup.screen, radius, base),
          [0, 1, 2, 3, 6, 10, 18],
          dir,
          "pickup",
        );
        pickups.push({ cue: pickup, frames, ...(await audioState(page)) });
        state = await observe(page);
        await page.keyboard.down("w");
        previous = await canvasFrame(page);
        continue;
      }
      if (pickup) {
        pickups.push({ cue: pickup, ...(await audioState(page)) });
        if (!muted && pickups.length === 2) {
          // Mute after the second chime; later pickups must stay silent.
          await page.evaluate(() =>
            document.querySelector('[aria-label="Mute game sounds"]')?.click(),
          );
          muted =
            (await page
              .locator('[aria-label="Mute game sounds"]')
              .getAttribute("aria-pressed")) === "true";
          run.mutedStorage = await page.evaluate(() =>
            localStorage.getItem("orbsie.gameplay-sounds-muted"),
          );
        }
      }
      if (win) {
        await page.keyboard.up("w");
        const base = previous;
        const frames = await follow(
          page,
          win.atMs,
          1400,
          async (current) => {
            const card = await winCardRect(page);
            const before = confettiAround(base, win.screen, radius * 2.5, card);
            const after = confettiAround(
              current,
              win.screen,
              radius * 2.5,
              card,
            );
            return {
              card,
              confetti:
                after.colored + after.white - before.colored - before.white,
              // The part of that burst the win card does not cover.
              visible: after.uncovered - before.uncovered,
              colored: after.colored - before.colored,
              ...brightAround(current, win.screen, radius, base),
            };
          },
          [0, 1, 2, 4, 8, 16, 28],
          dir,
          "win",
          true,
        );
        run.win = { cue: win, frames };
        break;
      }
      previous = frame;
    }
    await page.keyboard.up("w");
    run.pickups = pickups.map(({ cue, starts, frames }) => ({
      entityId: cue.entityId,
      reducedMotion: cue.reducedMotion,
      screen: cue.screen.map(Math.round),
      pixelsPerUnit: Math.round(cue.pixelsPerUnit),
      scale: Number(cue.scale.toFixed(2)),
      oscillatorStarts: starts,
      ...(frames ? { frames } : {}),
    }));
    run.audioEnd = await audioState(page);

    const first = pickups[0];
    assert(first, "no pickup cue was observed");
    const within = (frames, from, to) =>
      frames.filter(({ ms }) => ms >= from && ms <= to);
    const peak = (frames, key = "count") =>
      Math.max(0, ...frames.map((frame) => frame[key]));
    run.summary = {
      pickups: pickups.length,
      pickupPeakBy150msPx: peak(within(first.frames, 0, 150)),
      pickupPeakPx: peak(first.frames),
      pickupAfter900msPx: peak(within(first.frames, 900, Infinity)),
      won: Boolean(run.win),
    };
    assert(run.win, "the round was not won");
    const card = run.win.frames.find((frame) => frame.card)?.card;
    run.summary.winCardAppearsAtMs =
      run.win.frames.find((frame) => frame.card)?.ms ?? null;
    run.summary.winPointUnderCard = card
      ? run.win.cue.screen[0] >= card[0] &&
        run.win.cue.screen[0] <= card[0] + card[2] &&
        run.win.cue.screen[1] >= card[1] &&
        run.win.cue.screen[1] <= card[1] + card[3]
      : null;
    run.summary.winConfettiPeakBy300msPx = peak(
      within(run.win.frames, 0, 300),
      "confetti",
    );
    run.summary.winConfettiFirstFramePx = run.win.frames[0].confetti;
    run.summary.winConfettiPeakBy100msPx = peak(
      within(run.win.frames, 0, 100),
      "confetti",
    );
    run.summary.winColoredPeakBy300msPx = peak(
      within(run.win.frames, 0, 300),
      "colored",
    );
    run.summary.winVisibleConfettiPeakBy300msPx = peak(
      within(run.win.frames, 0, 300),
      "visible",
    );
    // How much of the burst the card hides, at the burst's fullest frame.
    const fullest = within(run.win.frames, 0, 300).reduce(
      (best, frame) => (frame.confetti > (best?.confetti ?? 0) ? frame : best),
      undefined,
    );
    run.summary.winConfettiCoveredShare = fullest
      ? Number((1 - Math.max(0, fullest.visible) / fullest.confetti).toFixed(2))
      : null;
    // The burst a player sees before any card is on screen.
    const cardAt = run.summary.winCardAppearsAtMs ?? Infinity;
    run.summary.winConfettiBeforeCardPx = peak(
      run.win.frames.filter(({ ms }) => ms < cardAt),
      "confetti",
    );
    if (reducedMotion) {
      // One held glint: once shown, its near-white box neither moves nor
      // grows, and no confetti appears.
      const glint = (frames) =>
        frames.filter(({ count }) => count > 0).map(({ box }) => box);
      run.summary.pickupGlintFrames = glint(first.frames).length;
      run.summary.pickupGlintMotionPx = boxMotion(glint(first.frames));
      run.summary.winGlintFrames = glint(run.win.frames).length;
      run.summary.winGlintMotionPx = boxMotion(glint(run.win.frames));
      assert.equal(first.cue.reducedMotion, true);
      assert(
        run.summary.pickupPeakBy150msPx > 0,
        "reduced motion shows no glint at the pickup",
      );
      for (const key of ["pickupGlintMotionPx", "winGlintMotionPx"])
        assert(
          run.summary[key] <= 4,
          `the reduced-motion glint moved ${run.summary[key]}px (${key})`,
        );
      assert(
        run.summary.winGlintFrames > 0,
        "reduced motion shows no glint on the win",
      );
      assert(
        run.summary.winColoredPeakBy300msPx < 150,
        `reduced motion shows confetti (${run.summary.winColoredPeakBy300msPx}px²)`,
      );
    } else {
      assert(
        run.summary.pickupPeakBy150msPx >= 400,
        `pickup burst too small within 150 ms (${run.summary.pickupPeakBy150msPx}px²)`,
      );
      assert(
        run.summary.pickupAfter900msPx <=
          Math.max(30, run.summary.pickupPeakPx * 0.03),
        `pickup burst still visible at 900 ms (${run.summary.pickupAfter900msPx}px²)`,
      );
      assert(
        run.summary.winConfettiPeakBy100msPx >= 400,
        `no win burst within 100 ms (${run.summary.winConfettiPeakBy100msPx}px²)`,
      );
    }
    // Sound: created by the Play press, a chime (2 notes) per audible pickup.
    assert.equal(run.audioBeforePlay.created, 0, "AudioContext before Play");
    assert.equal(
      run.audioCreatedAfterPlayClick,
      true,
      "AudioContext not created by the Play press",
    );
    assert(pickups.length >= 3, "fewer than three pickups were observed");
    assert(pickups[0].starts >= 2, "no chime on the first pickup");
    assert(muted, "the mute toggle did not engage");
    assert.equal(run.mutedStorage, "1", "the mute choice was not stored");
    const mutedStarts = pickups[1].starts;
    assert(
      pickups.slice(2).every(({ starts }) => starts === mutedStarts),
      "a pickup after muting still started a tone",
    );
    assert.equal(run.audioEnd.starts, mutedStarts, "muted win still played");
    assert.deepEqual(run.pageErrors, []);
    assert.deepEqual(run.external, []);
    if (!reducedMotion)
      // Last, so a covered burst never hides the other results: a player
      // must see the celebration, so the win card may hide at most a fifth
      // of it at its fullest in the first 300 ms. A card that enters after
      // the burst, or away from the avatar, hides none of it.
      assert(
        run.summary.winVisibleConfettiPeakBy300msPx >= 400 &&
          run.summary.winConfettiCoveredShare <= 0.2,
        `the win card hides the win burst (visible ${run.summary.winVisibleConfettiPeakBy300msPx}px², covered share ${run.summary.winConfettiCoveredShare})`,
      );
    run.passed = true;
  } catch (error) {
    run.passed = false;
    run.error = error instanceof Error ? error.message : String(error);
    await page.screenshot({ path: `${dir}/failure.png` }).catch(() => {});
  } finally {
    await context.close();
  }
}

try {
  await mkdir(out, { recursive: true });
  for (const size of sizes) {
    await feel(size, { mobile: size === "mobile" });
    await feel(`${size}-reduced-motion`, {
      mobile: size === "mobile",
      reducedMotion: true,
    });
  }
  report.passed = Object.values(report.runs).every(({ passed }) => passed);
} finally {
  await browser.close();
  await writeFile(`${out}/report.json`, JSON.stringify(report, null, 2) + "\n");
  console.log(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(report.runs).map(([name, run]) => [
          name,
          { passed: run.passed, error: run.error, summary: run.summary },
        ]),
      ),
      null,
      2,
    ),
  );
  if (!report.passed) process.exitCode = 1;
}
