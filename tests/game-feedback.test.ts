import { fileURLToPath } from "node:url";
import { chromium, type Page } from "@playwright/test";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import {
  GAMEPLAY_SOUNDS_MUTED_KEY,
  builtInGameplayFeedbackEvent,
  builtInScoreFromStep,
  defaultGameplayFeedback,
  gameplayFeedbackEvent,
  gameplayFeedbackPatchSchema,
  gameplayFeedbackSchema,
  hasGameplayOutcomes,
  readGameplaySoundsMuted,
  writeGameplaySoundsMuted,
  type GameProgramFeedbackUpdate,
} from "../src/lib/game-feedback";
import { gameProgramSchema } from "../src/lib/game-program";
import { GameSession } from "../src/lib/game-session";
import type { Entity } from "../src/lib/protocol";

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

  it("chimes for a pickup from the store, but not for other score gains there", () => {
    expect(
      builtInGameplayFeedbackEvent(playing, { ...playing, score: ["gem"] }),
    ).toBe("score");
    // Program points arrive as their own store change after the pickup.
    const picked = { ...playing, score: ["gem"] };
    expect(
      builtInGameplayFeedbackEvent(picked, { ...picked, gameScore: 1 }),
    ).toBeUndefined();
    expect(
      builtInGameplayFeedbackEvent(playing, { ...playing, gameScore: 5 }),
    ).toBeUndefined();
    expect(
      builtInGameplayFeedbackEvent(picked, {
        ...picked,
        gameScore: 1,
        won: true,
      }),
    ).toBe("win");
    expect(
      builtInGameplayFeedbackEvent(playing, { ...playing, lost: true }),
    ).toBe("loss");
  });

  it("chimes for points a player causes in a rule step, never a timer's", () => {
    const step = (
      event: Extract<
        GameProgramFeedbackUpdate,
        { type: "transition" }
      >["event"],
      before = 0,
      after = 1,
      changes: Record<string, unknown> = {},
    ) =>
      ({
        type: "transition",
        projectId: "orb-1",
        event,
        previous: { status: "playing", resetCount: 0, score: before },
        current: {
          status: "playing",
          resetCount: 0,
          score: after,
          ...changes,
        },
      }) as unknown as GameProgramFeedbackUpdate;
    for (const event of [
      "click",
      "collision",
      "input",
      "object-contact",
    ] as const)
      expect(builtInScoreFromStep(step(event))).toBe(true);
    // Timers, countdowns and the start step; pickups chime from the store.
    for (const event of ["tick", "start", "collect", undefined] as const)
      expect(builtInScoreFromStep(step(event))).toBe(false);
    expect(builtInScoreFromStep(step("click", 1, 1))).toBe(false);
    expect(builtInScoreFromStep(step("click", 2, 1))).toBe(false);
    expect(builtInScoreFromStep(step("click", 0, 1, { resetCount: 1 }))).toBe(
      false,
    );
    expect(builtInScoreFromStep({ type: "clear", projectId: "orb-1" })).toBe(
      false,
    );
  });

  it("names the rule step behind each published score change", () => {
    const updates: GameProgramFeedbackUpdate[] = [];
    const session = new GameSession(undefined, (update) =>
      updates.push(update),
    );
    session.sync(
      "orb-1",
      gameProgramSchema.parse({
        rules: [
          {
            id: "survive",
            trigger: { type: "timer", seconds: 0.1, repeat: true },
            actions: [{ type: "add_score", amount: 1 }],
          },
          {
            id: "tap",
            trigger: { type: "click", entityId: "bell" },
            actions: [{ type: "add_score", amount: 5 }],
          },
        ],
      }),
    );
    for (let frame = 0; frame < 4; frame += 1) session.advance(0.04);
    session.queueClick("bell");
    session.advance(0.01);
    const steps = updates.flatMap((update) =>
      update.type === "transition"
        ? [[update.event, update.current.score - update.previous.score]]
        : [],
    );
    expect(steps).toEqual([
      ["tick", 1],
      ["click", 5],
    ]);
    expect(updates.filter(builtInScoreFromStep)).toHaveLength(1);
  });

  it("is only for worlds that can be scored or won", () => {
    const entity = (type?: string) =>
      ({ id: "e", ...(type ? { behavior: { type } } : {}) }) as Entity;
    expect(hasGameplayOutcomes({ entities: [entity("bloom")] })).toBe(false);
    expect(hasGameplayOutcomes({ entities: [] })).toBe(false);
    expect(hasGameplayOutcomes({ entities: [entity("collect")] })).toBe(true);
    expect(hasGameplayOutcomes({ entities: [entity("portal")] })).toBe(true);
    expect(
      hasGameplayOutcomes({
        entities: [entity()],
        game: gameProgramSchema.parse({ rules: [] }),
      }),
    ).toBe(true);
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
// A game world unless the page asks for a world with nothing to win.
useOrb.setState(({ project }) => ({
  project: {
    ...project,
    ...(window.explore ? {} : { game: { variables: [], rules: [] } }),
    environment: {
      ...project.environment,
      artDirection: {
        ...project.environment.artDirection,
        ...(window.authored ? { feedback: window.authored } : {}),
      },
    },
  },
}));
const points = () => useOrb.setState((state) => ({ gameScore: state.gameScore + 1 }));
// A rule step as GameSession publishes it, then its points reach the store.
const step = (event) => {
  const { gameScore } = useOrb.getState();
  source.publish({
    type: "transition",
    projectId: renderedProject(useOrb.getState()).id,
    event,
    previous: { status: "playing", resetCount: 0, score: gameScore },
    current: { status: "playing", resetCount: 0, score: gameScore + 1 },
  });
  points();
};
window.round = {
  score: points,
  // As world.tsx: the collected ids first, then the program's points.
  pickup: () => {
    useOrb.setState((state) => ({ score: [...state.score, "gem-" + state.score.length] }));
    points();
  },
  click: () => step("click"),
  timer: () => step("tick"),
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
    <button onClick={() => useOrb.setState({ playing: true, gameScore: 0, score: [], won: false })}>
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

type RoundAction = "score" | "pickup" | "click" | "timer" | "win";

async function feedbackPage(page: Page, authored: unknown, explore = false) {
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
            body: `<div id="root"></div><script>window.authored = ${JSON.stringify(authored)}; window.explore = ${explore};</script><script type="module" src="/app.js"></script>`,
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
  /** Run the actions in one task, as within one rendered frame. */
  const act = async (...names: RoundAction[]) => {
    await page.evaluate((names) => {
      const { round } = window as unknown as {
        round: Record<string, () => void>;
      };
      for (const name of names) round[name]();
    }, names);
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
      expect(await act("pickup")).toEqual({
        contexts: 1,
        notes: [523, 659],
        flashes: 0,
      });
      await mute.click();
      expect(await mute.getAttribute("aria-pressed")).toBe("true");
      expect(await act("pickup")).toMatchObject({ notes: [523, 659] });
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
      expect(await again.act("pickup")).toEqual({
        contexts: 0,
        notes: [],
        flashes: 0,
      });
      await nextMute.click();
      expect(await again.act("pickup")).toMatchObject({
        contexts: 1,
        notes: [523, 659],
      });
    } finally {
      await browser.close();
    }
  }, 60_000);

  it("plays the win tone when the last pickup wins, and chimes only for the player's points", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await (await browser.newContext()).newPage();
      const { act } = await feedbackPage(page, undefined);
      await page.getByRole("button", { name: "Play" }).click();
      await expect
        .poll(() =>
          page.getByRole("button", { name: "Mute game sounds" }).isVisible(),
        )
        .toBe(true);
      // A repeating timer or survival score stays quiet.
      expect(await act("timer")).toMatchObject({ contexts: 1, notes: [] });
      expect(await act("timer")).toMatchObject({ notes: [] });
      expect(await act("score")).toMatchObject({ notes: [] });
      // A click that scores chimes once, though its points reach the store too.
      expect(await act("click")).toMatchObject({ notes: [523, 659] });
      // The winning pickup's chime gives way to the success tone.
      expect(await act("pickup", "win")).toEqual({
        contexts: 1,
        notes: [523, 659, 523, 659, 523, 659, 784],
        flashes: 0,
      });
    } finally {
      await browser.close();
    }
  }, 60_000);

  it("stays silent, with no mute button, in a world with nothing to win", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await (await browser.newContext()).newPage();
      const { record } = await feedbackPage(page, undefined, true);
      await page.getByRole("button", { name: "Play" }).click();
      await page.waitForTimeout(200);
      expect(
        await page.getByRole("button", { name: "Mute game sounds" }).count(),
      ).toBe(0);
      expect(await record()).toEqual({ contexts: 0, notes: [], flashes: 0 });
    } finally {
      await browser.close();
    }
  }, 60_000);

  it("plays an authored win cue that lands with the last score", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await (await browser.newContext()).newPage();
      const { act } = await feedbackPage(page, {
        score: { color: "#ffd36b", tone: "pulse" },
        win: { color: "#7fd18b", tone: "success" },
      });
      await page.getByRole("button", { name: "Play" }).click();
      expect(await act("score", "win")).toEqual({
        contexts: 1,
        notes: [440, 523, 659, 784],
        flashes: 2,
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
