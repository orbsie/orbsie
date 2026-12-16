import { describe, expect, it } from "vitest";
import { GameSession } from "../src/lib/game-session";
import { gameProgramSchema, type GameProgram } from "../src/lib/game-program";
import type { Entity } from "../src/lib/protocol";

function session(program: GameProgram, reset = 0) {
  const value = new GameSession();
  value.sync("project", program, reset);
  return value;
}

function stormProgram(seconds: number): GameProgram {
  return {
    variables: [],
    rules: [
      {
        id: "key",
        trigger: { type: "collect", entityId: "key" },
        conditions: [],
        actions: [{ type: "start_countdown", name: "storm", seconds }],
      },
      {
        id: "storm",
        trigger: { type: "countdown", name: "storm" },
        conditions: [],
        actions: [{ type: "lose" }],
      },
    ],
  };
}

function curtainProgram(seconds: number): GameProgram {
  return gameProgramSchema.parse({
    rules: [
      {
        id: "curtain-call",
        trigger: { type: "click", entityId: "curtain" },
        actions: [
          {
            type: "animate_transform",
            entityId: "curtain",
            channel: "position",
            keyframes: [
              { seconds: 0, value: [0, 1.65, 0] },
              { seconds: 1.2, value: [0, 2.94, 0] },
            ],
          },
          {
            type: "animate_transform",
            entityId: "curtain",
            channel: "scale",
            keyframes: [
              { seconds: 0, value: [1, 1, 1] },
              { seconds: 1.2, value: [1, 0.2, 1] },
            ],
          },
          { type: "start_countdown", name: "applause", seconds },
        ],
      },
      {
        id: "encore",
        trigger: { type: "countdown", name: "applause" },
        actions: [{ type: "win" }],
      },
    ],
  });
}

describe("GameSession", () => {
  it("finishes the curtain tracks before the countdown wins on slow, jittery frames", () => {
    const value = session(curtainProgram(1.3));
    value.queueClick("curtain");
    value.advanceFrame(0, 0);
    let nowMs = 0;
    for (let index = 0; index < 10; index += 1) {
      for (const ms of [70, 53, 7]) {
        nowMs += ms;
        value.advanceFrame(ms / 1000, nowMs);
      }
    }
    expect(value.state).toMatchObject({
      status: "won",
      countdownExpirations: { applause: 1 },
    });
    expect(value.entityOverride("curtain")).toMatchObject({
      position: [0, 2.94, 0],
      scale: [1, 0.2, 1],
    });
    expect(value.state?.elapsed).toBeCloseTo(0.87);
    expect(value.state?.animations).toBeUndefined();
  });

  it("holds the authored pose at the winning deadline inside a late frame", () => {
    const value = session(curtainProgram(0.6));
    value.queueClick("curtain");
    value.advanceFrame(0, 0);
    value.advanceFrame(1, 1000);
    expect(value.state?.status).toBe("won");
    expect(value.entityOverride("curtain")?.position?.[1]).toBeCloseTo(2.295);
    value.advanceFrame(1, 2000);
    expect(value.entityOverride("curtain")?.position?.[1]).toBeCloseTo(2.295);
  });

  it("advances a countdown-triggered animation only between its two deadlines", () => {
    const program = curtainProgram(0.75);
    const cue = program.rules[0];
    const actions = cue.actions.splice(0, 2);
    cue.actions.push({ type: "start_countdown", name: "lift", seconds: 0.25 });
    program.rules.push({
      id: "lift",
      trigger: { type: "countdown", name: "lift" },
      conditions: [],
      actions,
    });
    const value = session(program);
    value.queueClick("curtain");
    value.advanceFrame(0, 0);
    value.advanceFrame(1, 1000);
    expect(value.state?.status).toBe("won");
    expect(value.entityOverride("curtain")?.position?.[1]).toBeCloseTo(2.1875);
  });

  it("does not advance animation through time before its triggering input", () => {
    const program = curtainProgram(1.3);
    program.rules[0].trigger = { type: "input", action: "right" };
    const value = session(program);
    value.advanceFrame(0, 0);
    value.queueInput("right");
    value.advanceFrame(1, 1000);
    expect(value.state?.countdowns?.applause).toBe(1.3);
    expect(value.entityOverride("curtain")?.position?.[1]).toBe(1.65);
    value.advanceFrame(0.04, 1600);
    expect(value.entityOverride("curtain")?.position?.[1]).toBeCloseTo(2.295);
  });

  it.each([3, 6])(
    "expires a %d-second countdown at 58 ms frame cadence",
    (seconds) => {
      const value = session(stormProgram(seconds));
      value.advanceFrame(0, 0);
      value.emitCollections(["key"]);
      const frameMs = 58;
      const expiresAtFrame = Math.ceil((seconds * 1000) / frameMs);
      for (let frame = 1; frame < expiresAtFrame; frame += 1)
        value.advanceFrame(frameMs / 1000, frame * frameMs);
      expect(value.state?.status).toBe("playing");
      value.advanceFrame(frameMs / 1000, expiresAtFrame * frameMs);
      expect(value.state?.countdowns?.storm).toBeUndefined();
      expect(value.state?.countdownExpirations?.storm).toBe(1);
      expect(value.state?.status).toBe("lost");
      expect(value.state?.lossCountdownName).toBe("storm");
      expect(value.state?.elapsed).toBeCloseTo(expiresAtFrame * 0.04);
    },
  );

  it("runs a countdown on play time when slow frames hold the clock back", () => {
    // At 12 fps the physics step simulates 40 ms of each 83 ms frame, and
    // moving platforms keep that pace: the countdown must too.
    const value = session(stormProgram(3));
    value.advanceFrame(0, 0);
    value.emitCollections(["key"]);
    const frameMs = 83;
    const stepMs = 40;
    const expiresAtFrame = Math.ceil(3000 / stepMs);
    for (let frame = 1; frame < expiresAtFrame; frame += 1)
      value.advanceFrame(stepMs / 1000, frame * frameMs, frameMs - stepMs);
    expect(value.state?.status).toBe("playing");
    expect(value.state?.countdowns?.storm).toBeCloseTo(0.04);
    value.advanceFrame(
      stepMs / 1000,
      expiresAtFrame * frameMs,
      frameMs - stepMs,
    );
    expect(value.state?.status).toBe("lost");
    expect(value.state?.countdownExpirations?.storm).toBe(1);
  });

  it("counts only active portions of frame gaps, including after resuming", () => {
    const value = session(stormProgram(3));
    value.advanceFrame(0, 1000);
    value.emitCollections(["key"]);
    value.advanceFrame(0.04, 1058);
    value.setCountdownActive(false, 1100);
    value.setCountdownActive(true, 10100);
    value.advanceFrame(0.04, 10130);
    expect(value.state?.status).toBe("playing");
    expect(value.state?.countdowns?.storm).toBeCloseTo(2.87);

    value.setCountdownActive(false, 10140);
    value.setCountdownActive(true, 20140);
    // The countdown can meet its deadline even with no simulation motion.
    value.advanceFrame(0, 23000);
    expect(value.state?.status).toBe("lost");
    expect(value.state?.countdownExpirations?.storm).toBe(1);
    expect(value.state?.elapsed).toBe(0.08);
  });

  it("discards the previous run's active time and does not backdate start or input arming", () => {
    const program = stormProgram(0.1);
    program.rules.push(
      {
        id: "start-clock",
        trigger: { type: "start" },
        conditions: [],
        actions: [{ type: "start_countdown", name: "storm", seconds: 0.1 }],
      },
      {
        id: "rearm-clock",
        trigger: { type: "input", action: "right" },
        conditions: [],
        actions: [{ type: "start_countdown", name: "storm", seconds: 0.1 }],
      },
    );
    const value = session(program);
    value.advanceFrame(0.04, 0);
    expect(value.state?.countdowns?.storm).toBe(0.1);
    value.queueInput("right");
    value.advanceFrame(0.04, 200);
    expect(value.state?.countdowns?.storm).toBe(0.1);
    expect(value.state?.countdownExpirations).toBeUndefined();

    value.setCountdownActive(false, 350);
    value.setCountdownActive(true, 400);
    value.sync("project", program, 1);
    value.advanceFrame(0.04, 500);
    expect(value.state?.countdowns?.storm).toBe(0.1);
    value.advanceFrame(0.04, 600);
    expect(value.state?.countdownExpirations?.storm).toBe(1);
  });

  it.each(["win", "lose"] as const)(
    "runs a legacy %s before delivering a due countdown",
    (outcome) => {
      const program = stormProgram(0.1);
      program.rules.push({
        id: "legacy-outcome",
        trigger: { type: "timer", seconds: 0.08, repeat: false },
        conditions: [],
        actions: [{ type: outcome }],
      });
      const value = session(program);
      value.advanceFrame(0, 0);
      value.emitCollections(["key"]);
      value.advanceFrame(0.04, 58);
      value.advanceFrame(0.04, 116);
      expect(value.state?.status).toBe(outcome === "win" ? "won" : "lost");
      expect(value.state?.countdowns).toBeUndefined();
      expect(value.state?.countdownExpirations).toBeUndefined();
      expect(value.state?.lossCountdownName).toBeUndefined();
    },
  );

  it("attributes the loss to the first countdown whose ordered rules produce it", () => {
    const program = stormProgram(0.1);
    const [collectKey, stormLoss] = program.rules;
    collectKey.actions.push(
      { type: "start_countdown", name: "alarm", seconds: 0.05 },
      { type: "start_countdown", name: "tornado", seconds: 0.1 },
    );
    stormLoss.conditions.push({
      operand: { type: "score" },
      comparison: "eq",
      value: 2,
    });
    program.rules = [
      collectKey,
      {
        id: "alarm",
        trigger: { type: "countdown", name: "alarm" },
        conditions: [],
        actions: [{ type: "add_score", amount: 1 }],
      },
      {
        id: "storm-score",
        trigger: stormLoss.trigger,
        conditions: [],
        actions: [{ type: "add_score", amount: 1 }],
      },
      {
        ...stormLoss,
        id: "tornado",
        trigger: { type: "countdown", name: "tornado" },
      },
      stormLoss,
    ];
    const value = session(program);
    value.advanceFrame(0, 0);
    value.emitCollections(["key"]);
    value.advanceFrame(0.04, 120);

    expect(value.state).toMatchObject({
      status: "lost",
      score: 2,
      countdownExpirations: { alarm: 1, storm: 1 },
      lossCountdownName: "storm",
    });
    expect(value.state?.countdownExpirations?.tornado).toBeUndefined();
    value.advanceFrame(0.04, 160);
    expect(value.state?.lossCountdownName).toBe("storm");

    value.sync("new-project", program);
    expect(value.state?.status).toBe("playing");
    expect(value.state?.lossCountdownName).toBeUndefined();
  });

  it.each([false, true])(
    "keeps a click loss independent of an observed harmless expiry (same frame: %s)",
    (sameFrame) => {
      const program = stormProgram(0.05);
      program.rules[1].conditions.push({
        operand: { type: "score" },
        comparison: "eq",
        value: 1,
      });
      program.rules.push({
        id: "hazard",
        trigger: { type: "click", entityId: "hazard" },
        conditions: [],
        actions: [{ type: "lose" }],
      });
      const value = session(program);
      value.advanceFrame(0, 0);
      value.emitCollections(["key"]);
      if (!sameFrame) value.advanceFrame(0.04, 58);
      value.queueClick("hazard");
      value.advanceFrame(0.04, 116);

      expect(value.state?.status).toBe("lost");
      expect(value.state?.countdownExpirations?.storm).toBe(1);
      expect(value.state?.lossCountdownName).toBeUndefined();
    },
  );

  it("clears a countdown loss when its own actions reset the game", () => {
    const program = stormProgram(0.05);
    program.rules[1].actions.push({ type: "reset" });
    const value = session(program);
    value.advanceFrame(0, 0);
    value.emitCollections(["key"]);
    value.advanceFrame(0.04, 58);

    expect(value.state?.status).toBe("playing");
    expect(value.state?.resetCount).toBe(1);
    expect(value.state?.lossCountdownName).toBeUndefined();
  });

  it("starts once, emits input edges, and clamps each tick to 0.04 seconds", () => {
    const program: GameProgram = {
      variables: [
        { name: "starts", initial: 0 },
        { name: "inputs", initial: 0 },
      ],
      rules: [
        {
          id: "start",
          trigger: { type: "start" },
          conditions: [],
          actions: [{ type: "add_variable", name: "starts", amount: 1 }],
        },
        {
          id: "right",
          trigger: { type: "input", action: "right" },
          conditions: [],
          actions: [{ type: "add_variable", name: "inputs", amount: 1 }],
        },
        {
          id: "timer",
          trigger: { type: "timer", seconds: 0.03, repeat: true },
          conditions: [],
          actions: [{ type: "add_score", amount: 1 }],
        },
      ],
    };
    const value = session(program);
    value.advance(1, ["right"]);
    expect(value.state?.variables.starts).toBe(1);
    expect(value.state?.variables.inputs).toBe(1);
    expect(value.state?.elapsed).toBe(0.04);
    expect(value.state?.score).toBe(1);

    value.advance(0.04, ["right"]);
    expect(value.state?.variables.inputs).toBe(1);
    value.advance(0.04, []);
    value.advance(0.04, ["right"]);
    expect(value.state?.variables.starts).toBe(1);
    expect(value.state?.variables.inputs).toBe(2);
  });

  it("keeps equivalent program edits running while project or restart changes reset", () => {
    const program: GameProgram = {
      variables: [{ name: "score", initial: 0 }],
      rules: [
        {
          id: "click",
          trigger: { type: "click", entityId: "orb" },
          conditions: [],
          actions: [{ type: "add_variable", name: "score", amount: 1 }],
        },
      ],
    };
    const value = session(program);
    value.advance(0, []);
    value.queueClick("orb");
    value.advance(0, []);
    const runningState = value.state;
    const generation = value.resetGeneration;

    const equivalent = {
      rules: [
        {
          actions: [
            { amount: 1, name: "score", type: "add_variable" as const },
          ],
          conditions: [],
          id: "click",
          trigger: { entityId: "orb", type: "click" as const },
        },
      ],
      variables: [{ initial: 0, name: "score" }],
    } satisfies GameProgram;
    expect(value.sync("project", equivalent, 0)).toBeUndefined();
    expect(value.state).toBe(runningState);
    expect(value.resetGeneration).toBe(generation);

    expect(value.sync("project", equivalent, 1)).toBeUndefined();
    expect(value.state?.variables.score).toBe(0);
    expect(value.resetGeneration).toBe(generation + 1);
    expect(value.sync("another-project", equivalent, 1)).toBeUndefined();
    expect(value.state?.variables.score).toBe(0);
    expect(value.resetGeneration).toBe(generation + 2);
    expect(value.sync("another-project", undefined, 1)).toBe("rules-changed");
    expect(value.state).toBeUndefined();
    expect(value.sync("another-project", undefined, 1)).toBeUndefined();
    expect(value.sync("another-project", equivalent, 1)).toBe("rules-changed");
    expect(value.state?.variables.score).toBe(0);
  });

  it("bounds queued clicks and emits contact rising edges", () => {
    const program: GameProgram = {
      variables: [
        { name: "clicks", initial: 0 },
        { name: "hits", initial: 0 },
      ],
      rules: [
        {
          id: "click",
          trigger: { type: "click", entityId: "orb" },
          conditions: [],
          actions: [{ type: "add_variable", name: "clicks", amount: 1 }],
        },
        {
          id: "collision",
          trigger: { type: "collision", entityId: "wall" },
          conditions: [],
          actions: [{ type: "add_variable", name: "hits", amount: 1 }],
        },
      ],
    };
    const value = session(program);
    value.advance(0, []);
    for (let index = 0; index < 65; index += 1) value.queueClick("orb");
    value.advance(0, []);
    expect(value.state?.variables.clicks).toBe(64);

    value.emitContacts(["wall"]);
    value.emitContacts(["wall"]);
    value.emitContacts([]);
    value.emitContacts(["wall"]);
    expect(value.state?.variables.hits).toBe(2);
  });

  it("emits collections once for the session", () => {
    const program: GameProgram = {
      variables: [{ name: "collected", initial: 0 }],
      rules: [
        {
          id: "collect",
          trigger: { type: "collect", entityId: "coin" },
          conditions: [],
          actions: [{ type: "add_variable", name: "collected", amount: 1 }],
        },
      ],
    };
    const value = session(program);
    value.advance(0, []);
    value.emitCollections(["coin", "coin"]);
    value.emitCollections(["coin"]);
    expect(value.state?.variables.collected).toBe(1);
  });

  it("increments resetGeneration and starts again on the next frame without recursion", () => {
    const program: GameProgram = {
      variables: [{ name: "started", initial: 0 }],
      rules: [
        {
          id: "start",
          trigger: { type: "start" },
          conditions: [],
          actions: [{ type: "add_variable", name: "started", amount: 1 }],
        },
        {
          id: "restart",
          trigger: { type: "input", action: "jump" },
          conditions: [],
          actions: [{ type: "reset" }],
        },
      ],
    };
    const value = session(program);
    value.advance(0, []);
    expect(value.state?.variables.started).toBe(1);
    value.advance(0, ["jump"]);
    expect(value.state?.variables.started).toBe(0);
    expect(value.resetGeneration).toBe(1);
    value.advance(0, []);
    expect(value.state?.variables.started).toBe(1);
    expect(value.resetGeneration).toBe(1);
  });

  it("applies visibility, color, and position overrides while disabling legacy movement", () => {
    const program: GameProgram = {
      variables: [],
      rules: [
        {
          id: "paint",
          trigger: { type: "click", entityId: "source" },
          conditions: [],
          actions: [
            { type: "set_color", entityId: "source", color: "#ff00aa" },
            { type: "set_position", entityId: "source", position: [3, 4, 5] },
          ],
        },
      ],
    };
    const value = session(program);
    value.advance(0, []);
    value.queueClick("source");
    value.advance(0, []);
    const entity = {
      id: "source",
      label: "Source",
      position: [0, 0, 0] as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
      color: "#ffffff",
      stage: "ready",
      behavior: { type: "move", axis: "y", speed: 1, amplitude: 1 },
    } satisfies Entity;
    expect(value.effectiveEntity(entity)).toMatchObject({
      color: "#ff00aa",
      position: [3, 4, 5],
      behavior: undefined,
    });

    const hiddenProgram: GameProgram = {
      variables: [],
      rules: [
        {
          id: "hide",
          trigger: { type: "click", entityId: "source" },
          conditions: [],
          actions: [
            { type: "set_visibility", entityId: "source", visible: false },
          ],
        },
      ],
    };
    value.sync("project", hiddenProgram, 1);
    value.advance(0, []);
    value.queueClick("source");
    value.advance(0, []);
    expect(value.effectiveEntity(entity)).toBeNull();
  });

  it("preserves the last valid state and stops after an engine error", () => {
    const program: GameProgram = {
      variables: [{ name: "value", initial: 0 }],
      rules: [
        {
          id: "click",
          trigger: { type: "click", entityId: "orb" },
          conditions: [],
          actions: [{ type: "add_variable", name: "value", amount: 1 }],
        },
      ],
    };
    const value = session(program);
    value.advance(0, []);
    const before = value.state;
    const invalid = {
      ...program,
      rules: [
        { ...program.rules[0], trigger: { type: "click", entityId: "bad id" } },
      ],
    } as unknown as GameProgram;
    value.sync("project", invalid, 0);
    expect(value.error).toBeDefined();
    expect(value.state).toBe(before);
    value.queueClick("orb");
    value.advance(0, []);
    expect(value.state).toBe(before);
  });

  it("round-trips a running session through snapshot and restore", () => {
    const program: GameProgram = gameProgramSchema.parse({
      variables: [{ name: "hits", initial: 0 }],
      rules: [
        {
          id: "coin",
          trigger: { type: "collect", entityId: "coin" },
          actions: [
            { type: "add_score", amount: 5 },
            { type: "start_countdown", name: "storm", seconds: 3 },
          ],
        },
        {
          id: "wall",
          trigger: { type: "collision", entityId: "wall" },
          actions: [{ type: "add_variable", name: "hits", amount: 1 }],
        },
        {
          id: "storm",
          trigger: { type: "countdown", name: "storm" },
          actions: [{ type: "lose" }],
        },
      ],
    });
    const original = new GameSession();
    original.sync("project", program, 2);
    original.advanceFrame(0, 1000);
    original.emitCollections(["coin"]);
    original.emitContacts(["wall"]);
    original.advanceFrame(0.04, 1500);
    const snapshot = original.snapshot(2000);
    expect(snapshot).toBeDefined();
    original.dispose();

    const restored = new GameSession();
    expect(restored.restore(snapshot!)).toBe(true);
    expect(restored.state).toBe(snapshot!.state);
    expect(restored.state?.score).toBe(5);
    expect(restored.state?.variables.hits).toBe(1);
    expect(restored.acceptedCollections).toEqual(["coin"]);
    expect(restored.resetGeneration).toBe(snapshot!.generation);
    // The next frame's sync with the same store identities is a no-op.
    expect(restored.sync("project", program, 2)).toBeUndefined();
    expect(restored.state).toBe(snapshot!.state);

    // Accepted collections and held contacts do not fire again.
    restored.emitCollections(["coin"]);
    restored.emitContacts(["wall"]);
    expect(restored.state?.score).toBe(5);
    expect(restored.state?.variables.hits).toBe(1);

    // 1 s of countdown ran before the snapshot; the 9 s outage is not counted.
    restored.advanceFrame(0.04, 11000);
    expect(restored.state?.status).toBe("playing");
    expect(restored.state?.countdowns?.storm).toBeCloseTo(2, 5);
    restored.advanceFrame(0.04, 13100);
    expect(restored.state?.status).toBe("lost");
  });

  it("continues a restored run exactly like the uninterrupted one", () => {
    const program = curtainProgram(1.3);
    const reference = session(program);
    const interrupted = session(program);
    for (const value of [reference, interrupted]) {
      value.queueClick("curtain");
      value.advanceFrame(0, 0);
      value.advanceFrame(0.04, 400);
    }
    const snapshot = interrupted.snapshot(400)!;
    interrupted.dispose();
    const restored = new GameSession();
    expect(restored.restore(snapshot)).toBe(true);
    let nowMs = 400;
    let resumedMs = 5400;
    for (let index = 0; index < 40; index += 1) {
      nowMs += 40;
      resumedMs += 40;
      reference.advanceFrame(0.04, nowMs);
      restored.advanceFrame(0.04, resumedMs);
    }
    expect(restored.state).toEqual(reference.state);
    expect(restored.state?.status).toBe("won");
  });

  it("rejects a snapshot whose rules no longer match and keeps a fresh run", () => {
    const value = session(stormProgram(3));
    value.advanceFrame(0, 0);
    value.emitCollections(["key"]);
    const snapshot = value.snapshot(10)!;
    const restored = new GameSession();
    expect(
      restored.restore({ ...snapshot, programSignature: "different" }),
    ).toBe(false);
    expect(restored.acceptedCollections).toEqual([]);
    expect(restored.state?.countdowns).toBeUndefined();
    expect(new GameSession().snapshot(0)).toBeUndefined();
  });
});

it("preserves separate input press edges between frames without held-key repeats", () => {
  const session = new GameSession();
  session.sync(
    "world",
    gameProgramSchema.parse({
      rules: [
        {
          id: "tap",
          trigger: { type: "input", action: "right" },
          actions: [{ type: "add_score", amount: 7 }],
        },
      ],
    }),
  );
  session.queueInput("right");
  session.queueInput("right");
  session.advance(0.04);
  expect(session.state?.score).toBe(14);
  session.advance(0.04);
  expect(session.state?.score).toBe(14);
  session.queueInput("right");
  session.sync("world", undefined, 1);
  session.advance(0.04);
  expect(session.state).toBeUndefined();
});
