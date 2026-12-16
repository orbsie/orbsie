import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PLAY_START_CARD_EXPECTATIONS,
  PLAY_START_INPUTS,
  pressPlayStartCard,
  runtimeHasPlayStartCard,
  startStandalonePlay,
} from "../scripts/lib/play-start-card.mjs";

// The pinned flagship export predates wave 7's start card.
const PINNED_ZIP =
  "docs/evidence/provider-e2e/flagship-openrouter/openrouter/world.zip";

describe("runtimeHasPlayStartCard", () => {
  it("finds the card in the committed standalone player", () => {
    const runtime = readFileSync("public/player/runtime.js");
    expect(runtimeHasPlayStartCard(runtime.toString("utf8"))).toBe(true);
    expect(runtimeHasPlayStartCard(new Uint8Array(runtime))).toBe(true);
  });

  it("finds no card in a pinned export built before the card", () => {
    const runtime = unzipSync(readFileSync(PINNED_ZIP))["runtime.js"];
    expect(runtime).toBeDefined();
    expect(runtimeHasPlayStartCard(runtime)).toBe(false);
  });
});

describe("start card option validation", () => {
  // Rejected before the page is touched.
  const page = {} as Page;

  it("accepts only the documented inputs and expectations", () => {
    expect(PLAY_START_INPUTS).toEqual(["click", "tap", "enter"]);
    expect(PLAY_START_CARD_EXPECTATIONS).toEqual([
      "required",
      "absent",
      "auto",
    ]);
  });

  it("rejects unknown inputs and expectations", async () => {
    await expect(pressPlayStartCard(page, { input: "swipe" })).rejects.toThrow(
      'Unknown start card input "swipe".',
    );
    // A press needs a card, unless the verifier cannot know (auto).
    await expect(pressPlayStartCard(page, { card: "absent" })).rejects.toThrow(
      'Unknown start card expectation "absent" for a press.',
    );
    await expect(startStandalonePlay(page, { input: "swipe" })).rejects.toThrow(
      'Unknown start card input "swipe".',
    );
    await expect(
      startStandalonePlay(page, { card: "optional" }),
    ).rejects.toThrow('Unknown start card expectation "optional".');
  });
});

// Minimal stand-ins for the two shells, with the attributes the helper reads.
const CARD = `<div data-play-card="start"><button data-play-card-action="play">Play</button></div>`;
function standalonePlayer({
  card = true,
  playing = false,
  touch = false,
  focus = true,
} = {}) {
  return `<main class="${touch ? "touch-layout" : ""}" data-ready="true" style="display: block; min-height: 200px">
  <div class="gameplay-region" ${playing ? "data-playing" : ""}></div>
  ${card ? CARD : ""}
</main>
<script>
  const play = document.querySelector('[data-play-card-action="play"]');
  if (play && ${focus}) play.focus();
  play?.addEventListener("click", () => {
    document.querySelector('[data-play-card="start"]').remove();
    document.querySelector(".gameplay-region").setAttribute("data-playing", "");
    ${
      touch
        ? `setTimeout(() => {
      const controls = document.createElement("div");
      controls.setAttribute("data-touch-controller", "stick");
      controls.textContent = "Move";
      document.querySelector("main").append(controls);
    }, 150);`
        : ""
    }
  });
</script>`;
}
// An editor play link decides the card in the render that sets .is-public.
function editorPlayLink({ card = true } = {}) {
  return `<div class="app"></div>
<script>
  setTimeout(() => {
    const app = document.querySelector(".app");
    app.classList.add("is-public");
    if (${card}) {
      app.insertAdjacentHTML("beforeend", ${JSON.stringify(CARD)});
      const play = app.querySelector('[data-play-card-action="play"]');
      play.focus();
      play.addEventListener("click", () =>
        app.querySelector('[data-play-card="start"]').remove(),
      );
    }
  }, 200);
</script>`;
}

describe("start card helpers in a browser", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  async function open(html: string, touch = false) {
    const context = await browser.newContext(
      touch ? { hasTouch: true, isMobile: true } : {},
    );
    const page = await context.newPage();
    await page.setContent(html);
    return { page, close: () => context.close() };
  }

  it("starts a standalone game by click, Enter and tap", async () => {
    for (const input of ["click", "enter"] as const) {
      const { page, close } = await open(standalonePlayer());
      const start = await startStandalonePlay(page, { input, timeout: 5000 });
      expect(start).toMatchObject({
        card: "dismissed",
        input,
        touchLayout: false,
      });
      await close();
    }
    const { page, close } = await open(standalonePlayer({ touch: true }), true);
    const start = await startStandalonePlay(page, {
      input: "tap",
      timeout: 5000,
    });
    expect(start).toMatchObject({
      card: "dismissed",
      input: "tap",
      touchLayout: true,
    });
    await expect(
      page.locator("[data-touch-controller]").isVisible(),
    ).resolves.toBe(true);
    await close();
  }, 60_000);

  it("holds each runtime to the card it should show", async () => {
    let { page, close } = await open(standalonePlayer({ card: false }));
    await expect(startStandalonePlay(page, { timeout: 5000 })).rejects.toThrow(
      "without its Ready to play card",
    );
    await expect(
      startStandalonePlay(page, { card: "absent", timeout: 5000 }),
    ).resolves.toEqual({ card: "absent", input: null, touchLayout: null });
    await close();

    ({ page, close } = await open(standalonePlayer()));
    await expect(
      startStandalonePlay(page, { card: "absent", timeout: 5000 }),
    ).rejects.toThrow("it opened on a Ready to play card");
    await close();

    ({ page, close } = await open(standalonePlayer({ playing: true })));
    await expect(startStandalonePlay(page, { timeout: 5000 })).rejects.toThrow(
      "already playing behind its start card",
    );
    await close();
  }, 60_000);

  it("presses Enter only when Play has focus", async () => {
    const { page, close } = await open(standalonePlayer({ focus: false }));
    await expect(
      startStandalonePlay(page, { input: "enter", timeout: 1500 }),
    ).rejects.toThrow("Play has focus when the start card opens");
    await expect(
      page.locator('[data-play-card="start"]').count(),
    ).resolves.toBe(1);
    await close();
  }, 60_000);

  it("presses a play link's card, and with auto allows a link without one", async () => {
    let { page, close } = await open(editorPlayLink());
    await expect(
      pressPlayStartCard(page, { card: "auto", timeout: 5000 }),
    ).resolves.toEqual({ card: "dismissed", input: "click" });
    await close();

    ({ page, close } = await open(editorPlayLink({ card: false })));
    await expect(
      pressPlayStartCard(page, { card: "auto", timeout: 5000 }),
    ).resolves.toEqual({ card: "absent", input: null });
    await expect(pressPlayStartCard(page, { timeout: 1500 })).rejects.toThrow();
    await close();
  }, 60_000);
});
