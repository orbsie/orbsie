// Starting a shared or exported game the way a visitor does.
//
// Since wave 7 a shared game (share page, play link, embed) and an exported
// standalone game open on a "Ready to play" card
// (src/components/play-start-card.tsx, src/player/main.tsx). Nothing runs
// until the visitor presses Play: no countdown, no avatar movement, and the
// on-screen touch controls appear only once the card is gone. Play has focus
// when the card opens, so a click, a tap or Enter starts the game.
//
// Verifiers start games through these helpers rather than with ad-hoc clicks,
// so each run also checks the card itself. `?autoplay=1` still skips the card
// for harnesses whose subject is not the start of play.
import { expect } from "@playwright/test";

export const PLAY_START_CARD = '[data-play-card="start"]';
export const PLAY_START_ACTION = '[data-play-card-action="play"]';
const STANDALONE_READY = 'main[data-ready="true"]';
const STANDALONE_PLAYING = ".gameplay-region[data-playing]";
const STANDALONE_TOUCH_LAYOUT = "main.touch-layout";
const STANDALONE_TOUCH_CONTROLS = "main [data-touch-controller]";
// The page has decided whether it shows the card: the card itself, an editor
// play link that has opened (.app.is-public is set in the same render as the
// card), or a standalone player that is ready.
const PLAY_DECIDED = `${PLAY_START_CARD}, .app.is-public, ${STANDALONE_READY}`;
export const PLAY_START_INPUTS = Object.freeze(["click", "tap", "enter"]);
export const PLAY_START_CARD_EXPECTATIONS = Object.freeze([
  "required",
  "absent",
  "auto",
]);
const INPUTS = new Set(PLAY_START_INPUTS);
const CARD_EXPECTATIONS = new Set(PLAY_START_CARD_EXPECTATIONS);
const PRESS_CARD_EXPECTATIONS = new Set(["required", "auto"]);

/**
 * Whether a standalone runtime.js opens on the start card. Pinned saved
 * exports built before wave 7 start on load instead.
 */
export function runtimeHasPlayStartCard(runtimeJs) {
  const text =
    typeof runtimeJs === "string"
      ? runtimeJs
      : new TextDecoder().decode(runtimeJs);
  return text.includes('"data-play-card"');
}

/**
 * Press Play on the start card of a share page or standalone player and wait
 * for the card to close. `page` may be a Page or a Frame.
 *
 * input: "click" (fine pointer), "tap" (a hasTouch context) or "enter"
 * (keyboard; Play must already have focus, as it does when the card opens).
 *
 * card: "required" (default) waits for the card and fails without it. "auto"
 * is for projects the verifier does not choose, such as saved live evidence:
 * a play link to an object-inspection project (no game) opens without the
 * card, so once the page has decided, a missing card returns
 * { card: "absent" } instead of failing.
 */
export async function pressPlayStartCard(
  page,
  { input = "click", card: expectation = "required", timeout = 60_000 } = {},
) {
  if (!INPUTS.has(input))
    throw Error(`Unknown start card input ${JSON.stringify(input)}.`);
  if (!PRESS_CARD_EXPECTATIONS.has(expectation))
    throw Error(
      `Unknown start card expectation ${JSON.stringify(expectation)} for a press.`,
    );
  const card = page.locator(PLAY_START_CARD);
  if (expectation === "auto") {
    await page
      .locator(PLAY_DECIDED)
      .first()
      .waitFor({ state: "attached", timeout });
    if ((await card.count()) === 0) return { card: "absent", input: null };
  }
  await card.waitFor({ state: "visible", timeout });
  const play = card.locator(PLAY_START_ACTION);
  if (input === "enter") {
    await expect(play, "Play has focus when the start card opens").toBeFocused({
      timeout,
    });
    await play.page().keyboard.press("Enter");
  } else if (input === "tap") await play.tap({ timeout });
  else await play.click({ timeout });
  await card.waitFor({ state: "detached", timeout });
  return { card: "dismissed", input };
}

/**
 * Open-to-play for the exported standalone player.
 *
 * Waits for main[data-ready=true] (the renderer is up and the card can be
 * pressed), checks that nothing plays behind the card, presses Play with
 * `input`, then waits until the gameplay region reports play. On a touch
 * layout the on-screen controls must be visible once the card is gone.
 *
 * card: "required" for today's runtime; "absent" for a pinned runtime that
 * predates the card (see runtimeHasPlayStartCard); "auto" only where the
 * runtime is unknown, such as an already published game.
 */
export async function startStandalonePlay(
  page,
  { input = "click", card = "required", timeout = 60_000 } = {},
) {
  if (!INPUTS.has(input))
    throw Error(`Unknown start card input ${JSON.stringify(input)}.`);
  if (!CARD_EXPECTATIONS.has(card))
    throw Error(`Unknown start card expectation ${JSON.stringify(card)}.`);
  await page.locator(STANDALONE_READY).waitFor({ state: "visible", timeout });
  // The card mounts in the same render that sets data-ready, so one count
  // decides whether this runtime shows it.
  const shown = (await page.locator(PLAY_START_CARD).count()) > 0;
  if (card === "required" && !shown)
    throw Error(
      "The standalone player became ready without its Ready to play card.",
    );
  if (card === "absent" && shown)
    throw Error(
      "This runtime should start on load, but it opened on a Ready to play card.",
    );
  if (!shown) return { card: "absent", input: null, touchLayout: null };
  if ((await page.locator(STANDALONE_PLAYING).count()) > 0)
    throw Error("The game was already playing behind its start card.");
  const startedAt = Date.now();
  await pressPlayStartCard(page, { input, timeout });
  await page
    .locator(STANDALONE_PLAYING)
    .waitFor({ state: "attached", timeout });
  const touchLayout = (await page.locator(STANDALONE_TOUCH_LAYOUT).count()) > 0;
  if (touchLayout)
    await page
      .locator(STANDALONE_TOUCH_CONTROLS)
      .first()
      .waitFor({ state: "visible", timeout });
  return {
    card: "dismissed",
    input,
    touchLayout,
    playingAfterMs: Date.now() - startedAt,
  };
}
