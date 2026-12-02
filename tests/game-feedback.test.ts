import { describe, expect, it } from "vitest";
import {
  gameplayFeedbackEvent,
  gameplayFeedbackPatchSchema,
  gameplayFeedbackSchema,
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
