import { fileURLToPath } from "node:url";
import { chromium, type Page } from "@playwright/test";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import {
  GAMEPLAY_SOUNDS_MUTED_KEY,
  defaultGameplayFeedback,
  gameplayFeedbackEvent,
  gameplayFeedbackPatchSchema,
  gameplayFeedbackSchema,
  readGameplaySoundsMuted,
  writeGameplaySoundsMuted,
} from "../src/lib/game-feedback";

const playing = {
  project: { id: "orb-1" },
  playing: true,
  reset: 0,
  gameScore: 0,
  score: [],
  won: false,
  lost: false,
};

describe("authored gameplay feedback", () => {
  it("accepts only built-in tones and bounded colors, with explicit cue removal", () => {
    expect(
      gameplayFeedbackSchema.parse({
        score: { tone: "chime" },
        loss: { color: "#cb3939" },
      }),
    ).toEqual({
      score: { tone: "chime" },
      loss: { color: "#cb3939" },
    });
    expect(gameplayFeedbackPatchSchema.parse({ score: null })).toEqual({
      score: null,
    });
    for (const cue of [{}, { tone: "url" }, { color: "red" }, { source: "/" }])
      expect(gameplayFeedbackSchema.safeParse({ win: cue }).success).toBe(
        false,
      );
  });

  it("surfaces a new outcome ahead of a score gain in the same event", () => {
    expect(
      gameplayFeedbackEvent(playing, { ...playing, won: true, gameScore: 4 }),
    ).toBe("win");
    expect(
      gameplayFeedbackEvent(playing, { ...playing, lost: true, gameScore: 1 }),
    ).toBe("loss");
    expect(gameplayFeedbackEvent(playing, { ...playing, gameScore: 3 })).toBe(
      "score",
    );
    expect(gameplayFeedbackEvent(playing, { ...playing, score: ["key"] })).toBe(
      "score",
    );
  });

  it("ignores repeats, resets, project switches and entering Play", () => {
    const won = { ...playing, won: true, gameScore: 10 };
    expect(gameplayFeedbackEvent(won, { ...won })).toBeUndefined();
    expect(
      gameplayFeedbackEvent(playing, { ...won, reset: 1 }),
    ).toBeUndefined();
    expect(
      gameplayFeedbackEvent(playing, {
        ...won,
        project: { id: "orb-2" },
      }),
    ).toBeUndefined();
    expect(
      gameplayFeedbackEvent({ ...playing, playing: false }, won),
    ).toBeUndefined();
  });
});

describe("built-in gameplay feedback", () => {
  it("chimes on score and plays success on a win, with no flash or loss cue", () => {
    const defaults = defaultGameplayFeedback();
    expect(defaults).toEqual({
      score: { tone: "chime" },
      win: { tone: "success" },
    });
    expect(gameplayFeedbackSchema.parse(defaults)).toEqual(defaults);
    expect(Object.values(defaults).some((cue) => cue && "color" in cue)).toBe(
      false,
    );
    // One shared, frozen value: a stable effect dependency nobody can edit.
    expect(defaultGameplayFeedback()).toBe(defaults);
    expect(Object.isFrozen(defaults)).toBe(true);
    expect(Object.isFrozen(defaults.score)).toBe(true);
  });

  it("remembers the mute choice and tolerates blocked storage", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    expect(readGameplaySoundsMuted(storage)).toBe(false);
    writeGameplaySoundsMuted(storage, true);
    expect(values.get(GAMEPLAY_SOUNDS_MUTED_KEY)).toBe("1");
    expect(readGameplaySoundsMuted(storage)).toBe(true);
    writeGameplaySoundsMuted(storage, false);
    expect(values.has(GAMEPLAY_SOUNDS_MUTED_KEY)).toBe(false);
    expect(readGameplaySoundsMuted(storage)).toBe(false);

    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(readGameplaySoundsMuted(blocked)).toBe(false);
    expect(() => writeGameplaySoundsMuted(blocked, true)).not.toThrow();
    expect(readGameplaySoundsMuted(undefined)).toBe(false);
  });
});

const root = fileURLToPath(new URL("..", import.meta.url));

/**
 * GameplayFeedback mounted on the real store with a Play button that starts
 * a round from its click, as the editor and the player do.
 */
const fixture = `
import { createRoot } from "react-dom/client";
import { GameplayFeedback } from "./src/components/gameplay-feedback";
import { renderedProject } from "./src/lib/campaign-world";
import { createGameProgramFeedbackSource } from "./src/lib/game-feedback";
import { useOrb } from "./src/lib/store";
const source = createGameProgramFeedbackSource();
if (window.authored)
  useOrb.setState(({ project }) => ({
    project: {
      ...project,
      environment: {
        ...project.environment,
        artDirection: {
          ...project.environment.artDirection,
          feedback: window.authored,
        },
      },
    },
  }));
window.round = {
  score: () => useOrb.setState((state) => ({ gameScore: state.gameScore + 1 })),
  win: () => useOrb.setState({ won: true }),
};
// Fed from the rendered project, as world.tsx feeds it.
function Feedback() {
  const settings = useOrb(
    (state) => renderedProject(state).environment.artDirection?.feedback,
  );
  return <GameplayFeedback settings={settings} source={source} />;
}
createRoot(document.getElementById("root")).render(
  <>
    <button onClick={() => useOrb.setState({ playing: true, gameScore: 0, won: false })}>
      Play
    </button>
    <Feedback />
  </>,
);
`;

type AudioRecord = {
  contexts: number;
  notes: number[];
  flashes: number;
};

async function feedbackPage(page: Page, authored: unknown) {
  const { outputFiles } = await build({
    stdin: { contents: fixture, loader: "tsx", resolveDir: root },
    bundle: true,
    write: false,
    outdir: "/fixture-out",
    format: "esm",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  const js = outputFiles.find(({ path }) => path.endsWith(".js"))!.text;
  await page.route("https://feedback.test/**", (route) =>
    route.fulfill(
      new URL(route.request().url()).pathname === "/app.js"
        ? { contentType: "text/javascript", body: js }
        : {
            contentType: "text/html",
            body: `<div id="root"></div><script>window.authored = ${JSON.stringify(authored)};</script><script type="module" src="/app.js"></script>`,
          },
    ),
  );
  await page.addInitScript(() => {
    const record = { contexts: 0, notes: [] as number[], flashes: 0 };
    Object.assign(window, { audioRecord: record });
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor(...args: ConstructorParameters<typeof AudioContext>) {
        super(...args);
        record.contexts += 1;
      }
    };
    // Notes set their pitch on the audio timeline; record it as scheduled.
    const pitch = new WeakMap<OscillatorNode, number>();
    const createOscillator = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      const note = createOscillator.call(this);
      const schedule = note.frequency.setValueAtTime;
      note.frequency.setValueAtTime = function (value, time) {
        pitch.set(note, value);
        return schedule.call(this, value, time);
      };
      return note;
    };
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      record.notes.push(Math.round(pitch.get(this) ?? this.frequency.value));
      return start.apply(this, args);
    };
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.hasAttribute("data-gameplay-feedback")) record.flashes += 1;
      return animate.apply(this, args);
    };
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("https://feedback.test/");
  await page
    .getByRole("button", { name: "Play" })
    .waitFor({ timeout: 15_000 })
    .catch((error) => {
      throw new Error(`${error.message}\n${errors.join("\n")}`);
    });
  const record = () =>
    page.evaluate(
      () => (window as unknown as { audioRecord: AudioRecord }).audioRecord,
    );
  const act = async (name: "score" | "win") => {
    await page.evaluate(
      (name) =>
        (window as unknown as { round: Record<string, () => void> }).round[
          name
        ](),
      name,
    );
    // Past the built-in 200 ms spacing between tones.
    await page.waitForTimeout(260);
    return record();
  };
  return { record, act };
}

describe("gameplay feedback in a browser", () => {
  it("starts quiet default sounds from the Play press and remembers mute", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      const { record, act } = await feedbackPage(page, undefined);
      expect(await record()).toEqual({ contexts: 0, notes: [], flashes: 0 });
      await page.getByRole("button", { name: "Play" }).click();
      const mute = page.getByRole("button", { name: "Mute game sounds" });
      await expect.poll(() => mute.isVisible()).toBe(true);
      expect((await record()).contexts).toBe(1);
      // A pickup chimes two rising notes; there is no built-in flash.
      expect(await act("score")).toEqual({
        contexts: 1,
        notes: [523, 659],
        flashes: 0,
      });
      await mute.click();
      expect(await mute.getAttribute("aria-pressed")).toBe("true");
      expect(await act("score")).toMatchObject({ notes: [523, 659] });
      expect(await act("win")).toMatchObject({ notes: [523, 659] });
      expect(
        await page.evaluate(() =>
          localStorage.getItem("orbsie.gameplay-sounds-muted"),
        ),
      ).toBe("1");

      // A new visit keeps the choice: Play starts no sound until unmuted.
      const next = await context.newPage();
      const again = await feedbackPage(next, undefined);
      await next.getByRole("button", { name: "Play" }).click();
      const nextMute = next.getByRole("button", { name: "Mute game sounds" });
      await expect
        .poll(() => nextMute.getAttribute("aria-pressed"))
        .toBe("true");
      expect(await again.act("score")).toEqual({
        contexts: 0,
        notes: [],
        flashes: 0,
      });
      await nextMute.click();
      expect(await again.act("score")).toMatchObject({
        contexts: 1,
        notes: [523, 659],
      });
    } finally {
      await browser.close();
    }
  }, 60_000);

  it("plays exactly the authored cues when a world has its own", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await (await browser.newContext()).newPage();
      const { act } = await feedbackPage(page, {
        score: { color: "#ffd36b", tone: "pulse" },
      });
      await page.getByRole("button", { name: "Play" }).click();
      expect(await act("score")).toEqual({
        contexts: 1,
        notes: [440],
        flashes: 1,
      });
      // No authored win cue, so no built-in success tone either.
      expect(await act("win")).toEqual({
        contexts: 1,
        notes: [440],
        flashes: 1,
      });
    } finally {
      await browser.close();
    }
  }, 60_000);
});
