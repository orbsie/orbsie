import { describe, expect, it } from "vitest";
import {
  GAME_PROGRAM_LIMITS,
  collectGameProgramEntityIds,
  collectGameProgramVariableNames,
  createGameProgramState,
  gameCountdownNameSchema,
  gameProgramSchema,
  stepGameProgram,
  validateGameProgramReferences,
  type GameProgram,
  type GameProgramAction,
} from "../src/lib/game-program";

const emptyProgram: GameProgram = { variables: [], rules: [] };

const turntableTrack = {
  type: "animate_transform",
  entityId: "turntable",
  channel: "rotation",
  mode: "loop",
  keyframes: [
    { seconds: 0, value: [0, 0, 0], easing: "linear" },
    { seconds: 1, value: [0, 2 * Math.PI, 0], easing: "linear" },
  ],
} satisfies GameProgramAction;

function animationProgram(actions: GameProgramAction[]): GameProgram {
  return {
    variables: [],
    rules: [
      { id: "animate", trigger: { type: "start" }, conditions: [], actions },
    ],
  };
}

it("bounds transform tracks and validates their target and loop endpoints", () => {
  const program = gameProgramSchema.parse(animationProgram([turntableTrack]));
  expect(collectGameProgramEntityIds(program)).toEqual(["turntable"]);
  expect(() =>
    validateGameProgramReferences(program, ["different-id"]),
  ).toThrow(/turntable/);

  const first = turntableTrack.keyframes[0];
  const second = turntableTrack.keyframes[1];
  const invalid = [
    { ...turntableTrack, keyframes: [{ ...first, seconds: 0.01 }, second] },
    { ...turntableTrack, keyframes: [first, { ...second, seconds: 0.001 }] },
    { ...turntableTrack, keyframes: [first, { ...second, value: [0, 1, 0] }] },
    {
      ...turntableTrack,
      mode: "once",
      keyframes: [first, { ...second, value: [0, 65 * Math.PI, 0] }],
    },
    {
      ...turntableTrack,
      channel: "scale",
      mode: "once",
      keyframes: [
        { ...first, value: [1, 1, 1] },
        { ...second, value: [0, 1, 1] },
      ],
    },
  ] as const;
  for (const action of invalid) {
    expect(
      gameProgramSchema.safeParse({
        rules: [
          {
            id: "invalid-track",
            trigger: { type: "start" },
            actions: [action],
          },
        ],
      }).success,
    ).toBe(false);
  }

  const tooManyActors = Array.from(
    { length: GAME_PROGRAM_LIMITS.maxAnimatedEntities + 1 },
    (_, index) => ({
      id: `rule-${index}`,
      trigger: { type: "start" },
      actions: [{ ...turntableTrack, entityId: `actor-${index}` }],
    }),
  );
  expect(gameProgramSchema.safeParse({ rules: tooManyActors }).success).toBe(
    false,
  );
});

it("samples independent tracks, reverses ping-pong, and stops and restarts cleanly", () => {
  const id = turntableTrack.entityId;
  const program = gameProgramSchema.parse({
    rules: [
      {
        id: "animate",
        trigger: { type: "start" },
        actions: [
          turntableTrack,
          {
            type: "animate_transform",
            entityId: id,
            channel: "position",
            mode: "ping-pong",
            keyframes: [
              { seconds: 0, value: [0, 0, 0], easing: "ease-in-out" },
              { seconds: 1, value: [4, 0, 0] },
            ],
          },
          {
            type: "animate_transform",
            entityId: id,
            channel: "scale",
            keyframes: [
              { seconds: 0, value: [1, 1, 1] },
              { seconds: 0.5, value: [2, 1, 1] },
            ],
          },
        ],
      },
      {
        id: "pause",
        trigger: { type: "input", action: "right" },
        actions: [{ type: "stop_motion", entityId: id }],
      },
      {
        id: "reset",
        trigger: { type: "input", action: "jump" },
        actions: [{ type: "reset" }],
      },
    ],
  });
  const initial = createGameProgramState(program);
  const started = stepGameProgram(program, initial, { type: "start" });
  const first = stepGameProgram(program, started, {
    type: "tick",
    delta: 0.25,
  });
  expect(first.entityOverrides[id]).toEqual({
    position: [0.625, 0, 0],
    rotation: [0, Math.PI / 2, 0],
    scale: [1.5, 1, 1],
  });
  const returnLeg = stepGameProgram(program, first, { type: "tick", delta: 1 });
  expect(returnLeg.entityOverrides[id]).toEqual({
    position: [3.375, 0, 0],
    rotation: [0, Math.PI / 2, 0],
    scale: [2, 1, 1],
  });
  expect(Object.keys(returnLeg.animations!)).toEqual([
    `${id}:rotation`,
    `${id}:position`,
  ]);
  const stopped = stepGameProgram(program, returnLeg, {
    type: "input",
    action: "right",
  });
  expect(stopped.animations).toBeUndefined();
  expect(
    stepGameProgram(program, stopped, { type: "tick", delta: 2 })
      .entityOverrides[id],
  ).toEqual(returnLeg.entityOverrides[id]);
  const reset = stepGameProgram(program, stopped, {
    type: "input",
    action: "jump",
  });
  expect(reset.entityOverrides[id]).toBeUndefined();
  expect(
    stepGameProgram(program, reset, { type: "start" }).entityOverrides[id],
  ).toEqual(started.entityOverrides[id]);
});

function movementProgram(
  points: [number, number, number][],
  duration: number,
  loop: boolean,
): GameProgram {
  return {
    variables: [],
    rules: [
      {
        id: "move",
        trigger: { type: "input", action: "right" },
        conditions: [],
        actions: [
          {
            type: "move_path",
            entityId: "orb",
            points,
            duration,
            loop,
          },
        ],
      },
    ],
  };
}

describe("game program schema and references", () => {
  it("accepts optional short player instructions for saved and exported play", () => {
    const instructions =
      "Pick up the parcel, use Action to scan it, then reach the drop-off.";
    expect(
      gameProgramSchema.parse({
        ...emptyProgram,
        instructions: ` ${instructions} `,
      }).instructions,
    ).toBe(instructions);
    expect(gameProgramSchema.parse(emptyProgram).instructions).toBeUndefined();
    for (const invalid of [
      "  ",
      "x".repeat(GAME_PROGRAM_LIMITS.maxInstructionsLength + 1),
    ]) {
      expect(
        gameProgramSchema.safeParse({ ...emptyProgram, instructions: invalid })
          .success,
      ).toBe(false);
    }
  });

  it("preserves multi-step instructions within the 512-character limit", () => {
    for (const length of [263, 512]) {
      const instructions = `${"Collect both passes. Then return to dispatch.".padEnd(length - 1, " Remember the gate switch.")}.`;
      expect(
        gameProgramSchema.parse({ ...emptyProgram, instructions }).instructions,
      ).toBe(instructions);
    }
    expect(
      gameProgramSchema.safeParse({
        ...emptyProgram,
        instructions: "x".repeat(513),
      }).success,
    ).toBe(false);
  });

  it("accepts an optional bounded world-space spawn", () => {
    expect(
      gameProgramSchema.parse({
        ...emptyProgram,
        spawn: [12_000, 0.5, 6],
      }).spawn,
    ).toEqual([12_000, 0.5, 6]);
    expect(
      gameProgramSchema.safeParse({
        ...emptyProgram,
        spawn: [GAME_PROGRAM_LIMITS.maxNumericValue + 1, 0.5, 6],
      }).success,
    ).toBe(false);
    expect(gameProgramSchema.parse(emptyProgram).spawn).toBeUndefined();
  });

  it("rejects dangerous or unknown variables and duplicate rule IDs", () => {
    expect(
      gameProgramSchema.safeParse({
        variables: [{ name: "__proto__", initial: 0 }],
        rules: [],
      }).success,
    ).toBe(false);
    expect(
      gameProgramSchema.safeParse({
        variables: [],
        rules: [
          {
            id: "same",
            trigger: { type: "start" },
            actions: [{ type: "set_variable", name: "missing", value: 1 }],
          },
          { id: "same", trigger: { type: "start" }, actions: [] },
        ],
      }).success,
    ).toBe(false);
  });

  it("collects and validates current-project entity references", () => {
    const program: GameProgram = {
      variables: [{ name: "coins", initial: 0 }],
      rules: [
        {
          id: "collect-coin",
          trigger: { type: "collect", entityId: "coin" },
          conditions: [
            {
              operand: { type: "variable", name: "coins" },
              comparison: "gte",
              value: 0,
            },
          ],
          actions: [
            { type: "add_variable", name: "coins", amount: 1 },
            {
              type: "move_path",
              entityId: "door",
              points: [
                [0, 0, 0],
                [1, 0, 0],
              ],
              duration: 1,
              loop: false,
            },
          ],
        },
      ],
    };
    expect(collectGameProgramEntityIds(program)).toEqual(["coin", "door"]);
    expect(collectGameProgramVariableNames(program)).toEqual(["coins"]);
    expect(() => validateGameProgramReferences(program, ["coin"])).toThrow(
      /door/,
    );
    expect(() =>
      validateGameProgramReferences(program, ["coin", "door"]),
    ).not.toThrow();
  });

  it("keeps prototype-looking rule and entity IDs as data keys", () => {
    const program: GameProgram = {
      variables: [],
      rules: [
        {
          id: "constructor",
          trigger: { type: "timer", seconds: 1, repeat: false },
          conditions: [],
          actions: [
            {
              type: "set_visibility",
              entityId: "__proto__",
              visible: false,
            },
          ],
        },
      ],
    };
    const initial = createGameProgramState(program);
    expect(initial.timerElapsed.constructor).toBe(0);
    const next = stepGameProgram(program, initial, {
      type: "tick",
      delta: 1,
    });
    expect(next.entityOverrides["__proto__"]).toEqual({ visible: false });
    expect(next.timerElapsed.constructor).toBe(0);
  });

  it("validates bounded countdown names, declarations, strict fields, and count", () => {
    expect(gameCountdownNameSchema.parse("phase_1-ready")).toBe(
      "phase_1-ready",
    );
    for (const name of [
      "1phase",
      "bad name",
      "__proto__",
      "constructor",
      "toLocaleString",
      "x".repeat(33),
    ])
      expect(gameCountdownNameSchema.safeParse(name).success).toBe(false);
    expect(
      gameProgramSchema.safeParse({
        variables: [{ name: "toLocaleString", initial: 0 }],
        rules: [],
      }).success,
    ).toBe(true);

    expect(
      gameProgramSchema.safeParse({
        variables: [],
        rules: [
          {
            id: "arm",
            trigger: { type: "input", action: "right" },
            actions: [{ type: "start_countdown", name: "missing", seconds: 1 }],
          },
        ],
      }).success,
    ).toBe(false);
    const withCountdownAction = (seconds: number, extra = false) => ({
      variables: [],
      rules: [
        {
          id: "arm",
          trigger: { type: "input", action: "right" },
          actions: [
            {
              type: "start_countdown",
              name: "ready",
              seconds,
              ...(extra ? { extra: true } : {}),
            },
          ],
        },
        {
          id: "declared",
          trigger: { type: "countdown", name: "ready" },
          actions: [],
        },
      ],
    });
    expect(gameProgramSchema.safeParse(withCountdownAction(0.05)).success).toBe(
      true,
    );
    expect(gameProgramSchema.safeParse(withCountdownAction(3600)).success).toBe(
      true,
    );
    for (const seconds of [0.049, 3600.001])
      expect(
        gameProgramSchema.safeParse(withCountdownAction(seconds)).success,
      ).toBe(false);
    expect(
      gameProgramSchema.safeParse(withCountdownAction(1, true)).success,
    ).toBe(false);
    expect(
      gameProgramSchema.safeParse({
        variables: [],
        rules: [
          {
            id: "declared",
            trigger: { type: "countdown", name: "ready", extra: true },
            actions: [],
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      gameProgramSchema.safeParse({
        variables: [],
        rules: Array.from(
          { length: GAME_PROGRAM_LIMITS.maxCountdownNames + 1 },
          (_, index) => ({
            id: `countdown-${index}`,
            trigger: { type: "countdown" as const, name: `countdown-${index}` },
            actions: [],
          }),
        ),
      }).success,
    ).toBe(false);
  });
});

describe("game program deterministic stepping", () => {
  it("fires start rules once and preserves identity for an unrelated event", () => {
    const program: GameProgram = {
      variables: [{ name: "started", initial: 0 }],
      rules: [
        {
          id: "start-once",
          trigger: { type: "start" },
          conditions: [],
          actions: [{ type: "set_variable", name: "started", value: 1 }],
        },
      ],
    };
    const initial = createGameProgramState(program);
    const unrelated = stepGameProgram(program, initial, {
      type: "click",
      entityId: "other",
    });
    expect(unrelated).toBe(initial);
    const started = stepGameProgram(program, initial, { type: "start" });
    expect(started.variables.started).toBe(1);
    const second = stepGameProgram(program, started, { type: "start" });
    expect(second).toBe(started);
  });

  it("matches conditions and applies variable, score, and entity overrides", () => {
    const program: GameProgram = {
      variables: [{ name: "coins", initial: 2 }],
      rules: [
        {
          id: "coin-click",
          trigger: { type: "click", entityId: "coin" },
          conditions: [
            {
              operand: { type: "variable", name: "coins" },
              comparison: "gte",
              value: 2,
            },
            { operand: { type: "score" }, comparison: "eq", value: 0 },
          ],
          actions: [
            { type: "add_variable", name: "coins", amount: 1 },
            { type: "add_score", amount: 10 },
            { type: "set_color", entityId: "door", color: "#ff00aa" },
            { type: "set_visibility", entityId: "door", visible: false },
            { type: "set_position", entityId: "door", position: [1, 2, 3] },
          ],
        },
      ],
    };
    const next = stepGameProgram(program, createGameProgramState(program), {
      type: "click",
      entityId: "coin",
    });
    expect(next.variables.coins).toBe(3);
    expect(next.score).toBe(10);
    expect(next.entityOverrides.door).toEqual({
      color: "#ff00aa",
      visible: false,
      position: [1, 2, 3],
    });
  });

  it("advances repeat timers with bounded catch-up", () => {
    const program: GameProgram = {
      variables: [],
      rules: [
        {
          id: "pulse",
          trigger: { type: "timer", seconds: 0.1, repeat: true },
          conditions: [],
          actions: [{ type: "add_score", amount: 1 }],
        },
      ],
    };
    const initial = createGameProgramState(program);
    const next = stepGameProgram(program, initial, { type: "tick", delta: 60 });
    expect(next.score).toBe(GAME_PROGRAM_LIMITS.maxTimerCatchupPerRule);
    expect(next.elapsed).toBe(60);
    expect(next.timerElapsed.pulse).toBeCloseTo(0);
  });

  it("expires only at the boundary and replaces an armed duration on rearm", () => {
    const program: GameProgram = {
      variables: [],
      rules: [
        {
          id: "wait-expired",
          trigger: { type: "countdown", name: "wait" },
          conditions: [],
          actions: [{ type: "add_score", amount: 1 }],
        },
        {
          id: "arm-wait",
          trigger: { type: "input", action: "right" },
          conditions: [],
          actions: [{ type: "start_countdown", name: "wait", seconds: 0.1 }],
        },
        {
          id: "rearm-wait",
          trigger: { type: "input", action: "left" },
          conditions: [],
          actions: [{ type: "start_countdown", name: "wait", seconds: 0.2 }],
        },
      ],
    };
    const armed = stepGameProgram(program, createGameProgramState(program), {
      type: "input",
      action: "right",
    });
    const beforeBoundary = stepGameProgram(program, armed, {
      type: "tick",
      delta: 0.099,
    });
    expect(beforeBoundary.score).toBe(0);
    expect(beforeBoundary.countdownExpirations).toBeUndefined();

    const rearmed = stepGameProgram(program, beforeBoundary, {
      type: "input",
      action: "left",
    });
    expect(rearmed.countdowns?.wait).toBe(0.2);
    const beforeRearmedBoundary = stepGameProgram(program, rearmed, {
      type: "tick",
      delta: 0.199,
    });
    expect(beforeRearmedBoundary.score).toBe(0);
    const expired = stepGameProgram(program, beforeRearmedBoundary, {
      type: "tick",
      delta: 0.001,
    });
    expect(expired.score).toBe(1);
    expect(expired.countdownExpirations?.wait).toBe(1);
    expect(expired.countdowns).toBeUndefined();
  });

  it("cancels an active countdown, while same-tick cancellation cannot undo a due expiry", () => {
    const program: GameProgram = {
      variables: [],
      rules: [
        {
          id: "ready",
          trigger: { type: "countdown", name: "ready" },
          conditions: [],
          actions: [{ type: "add_score", amount: 1 }],
        },
        {
          id: "arm",
          trigger: { type: "input", action: "right" },
          conditions: [],
          actions: [{ type: "start_countdown", name: "ready", seconds: 0.5 }],
        },
        {
          id: "cancel",
          trigger: { type: "input", action: "left" },
          conditions: [],
          actions: [{ type: "cancel_countdown", name: "ready" }],
        },
        {
          id: "cancel-on-tick",
          trigger: { type: "timer", seconds: 0.5, repeat: false },
          conditions: [],
          actions: [{ type: "cancel_countdown", name: "ready" }],
        },
      ],
    };
    const initial = createGameProgramState(program);
    const armed = stepGameProgram(program, initial, {
      type: "input",
      action: "right",
    });
    const cancelled = stepGameProgram(program, armed, {
      type: "input",
      action: "left",
    });
    expect(cancelled.countdowns).toBeUndefined();
    expect(
      stepGameProgram(program, cancelled, { type: "tick", delta: 1 }).score,
    ).toBe(0);

    const due = stepGameProgram(program, armed, {
      type: "tick",
      delta: 0.5,
    });
    expect(due.score).toBe(1);
    expect(due.countdownExpirations?.ready).toBe(1);
  });

  it("dispatches simultaneous expiries by deadline then lexical name and handler order", () => {
    const program: GameProgram = {
      variables: [{ name: "order", initial: 0 }],
      rules: [
        {
          id: "arm-all",
          trigger: { type: "input", action: "right" },
          conditions: [],
          actions: [
            { type: "start_countdown", name: "beta", seconds: 2 },
            { type: "start_countdown", name: "zeta", seconds: 1 },
            { type: "start_countdown", name: "alpha", seconds: 1 },
          ],
        },
        {
          id: "beta-handler",
          trigger: { type: "countdown", name: "beta" },
          conditions: [
            {
              operand: { type: "variable", name: "order" },
              comparison: "eq",
              value: 3,
            },
          ],
          actions: [{ type: "set_variable", name: "order", value: 4 }],
        },
        {
          id: "zeta-handler",
          trigger: { type: "countdown", name: "zeta" },
          conditions: [
            {
              operand: { type: "variable", name: "order" },
              comparison: "eq",
              value: 2,
            },
          ],
          actions: [{ type: "set_variable", name: "order", value: 3 }],
        },
        {
          id: "alpha-first-handler",
          trigger: { type: "countdown", name: "alpha" },
          conditions: [
            {
              operand: { type: "variable", name: "order" },
              comparison: "eq",
              value: 0,
            },
          ],
          actions: [{ type: "set_variable", name: "order", value: 1 }],
        },
        {
          id: "alpha-second-handler",
          trigger: { type: "countdown", name: "alpha" },
          conditions: [
            {
              operand: { type: "variable", name: "order" },
              comparison: "eq",
              value: 1,
            },
          ],
          actions: [{ type: "set_variable", name: "order", value: 2 }],
        },
      ],
    };
    const armed = stepGameProgram(program, createGameProgramState(program), {
      type: "input",
      action: "right",
    });
    const expired = stepGameProgram(program, armed, {
      type: "tick",
      delta: 2,
    });
    expect(expired.variables.order).toBe(4);
    expect(expired.countdownExpirations).toEqual({
      alpha: 1,
      zeta: 1,
      beta: 1,
    });
  });

  it("lets an expiry rearm for the next tick without same-tick recursion", () => {
    const program: GameProgram = {
      variables: [],
      rules: [
        {
          id: "loop-expired",
          trigger: { type: "countdown", name: "loop" },
          conditions: [],
          actions: [
            { type: "add_score", amount: 1 },
            { type: "start_countdown", name: "loop", seconds: 0.05 },
          ],
        },
        {
          id: "arm-loop",
          trigger: { type: "input", action: "right" },
          conditions: [],
          actions: [{ type: "start_countdown", name: "loop", seconds: 0.05 }],
        },
      ],
    };
    const armed = stepGameProgram(program, createGameProgramState(program), {
      type: "input",
      action: "right",
    });
    const firstExpiry = stepGameProgram(program, armed, {
      type: "tick",
      delta: 1,
    });
    expect(firstExpiry.score).toBe(1);
    expect(firstExpiry.countdowns?.loop).toBe(0.05);
    expect(firstExpiry.countdownExpirations?.loop).toBe(1);
    const beforeNextExpiry = stepGameProgram(program, firstExpiry, {
      type: "tick",
      delta: 0.049,
    });
    expect(beforeNextExpiry.score).toBe(1);
    const secondExpiry = stepGameProgram(program, beforeNextExpiry, {
      type: "tick",
      delta: 0.001,
    });
    expect(secondExpiry.score).toBe(2);
    expect(secondExpiry.countdownExpirations?.loop).toBe(2);
  });

  it("clears countdowns and observed expirations on reset", () => {
    const program: GameProgram = {
      variables: [],
      rules: [
        {
          id: "ready",
          trigger: { type: "countdown", name: "ready" },
          conditions: [],
          actions: [{ type: "add_score", amount: 1 }],
        },
        {
          id: "arm",
          trigger: { type: "input", action: "right" },
          conditions: [],
          actions: [{ type: "start_countdown", name: "ready", seconds: 0.05 }],
        },
        {
          id: "reset",
          trigger: { type: "input", action: "jump" },
          conditions: [],
          actions: [{ type: "reset" }],
        },
      ],
    };
    const armed = stepGameProgram(program, createGameProgramState(program), {
      type: "input",
      action: "right",
    });
    const expired = stepGameProgram(program, armed, {
      type: "tick",
      delta: 0.05,
    });
    expect(expired.countdownExpirations?.ready).toBe(1);
    const rearmed = stepGameProgram(program, expired, {
      type: "input",
      action: "right",
    });
    const reset = stepGameProgram(program, rearmed, {
      type: "input",
      action: "jump",
    });
    expect(reset.countdowns).toBeUndefined();
    expect(reset.countdownExpirations).toBeUndefined();
  });

  it("does not lose a decimal-boundary timer firing", () => {
    const program: GameProgram = {
      variables: [],
      rules: [
        {
          id: "pulse",
          trigger: { type: "timer", seconds: 0.1, repeat: true },
          conditions: [],
          actions: [{ type: "add_score", amount: 1 }],
        },
      ],
    };
    const next = stepGameProgram(program, createGameProgramState(program), {
      type: "tick",
      delta: 0.3,
    });
    expect(next.score).toBe(3);
    expect(next.timerElapsed.pulse).toBeCloseTo(0);
  });

  it("fires non-repeating timers once even when the condition is false", () => {
    const program: GameProgram = {
      variables: [{ name: "ready", initial: 0 }],
      rules: [
        {
          id: "one-shot",
          trigger: { type: "timer", seconds: 1, repeat: false },
          conditions: [
            {
              operand: { type: "variable", name: "ready" },
              comparison: "eq",
              value: 1,
            },
          ],
          actions: [{ type: "add_score", amount: 5 }],
        },
      ],
    };
    const initial = createGameProgramState(program);
    const afterFirst = stepGameProgram(program, initial, {
      type: "tick",
      delta: 1,
    });
    expect(afterFirst.score).toBe(0);
    const afterReady = stepGameProgram(
      program,
      { ...afterFirst, variables: { ready: 1 } },
      { type: "tick", delta: 1 },
    );
    expect(afterReady.score).toBe(0);
  });

  it("interpolates bounded movement paths and clears completed paths", () => {
    const program: GameProgram = {
      variables: [],
      rules: [
        {
          id: "move",
          trigger: { type: "input", action: "right" },
          conditions: [],
          actions: [
            {
              type: "move_path",
              entityId: "orb",
              points: [
                [0, 0, 0],
                [2, 0, 0],
                [2, 2, 0],
              ],
              duration: 2,
              loop: false,
            },
          ],
        },
      ],
    };
    const initial = createGameProgramState(program);
    const moving = stepGameProgram(program, initial, {
      type: "input",
      action: "right",
    });
    expect(moving.entityOverrides.orb.position).toEqual([0, 0, 0]);
    const halfway = stepGameProgram(program, moving, {
      type: "tick",
      delta: 1,
    });
    expect(halfway.entityOverrides.orb.position).toEqual([2, 0, 0]);
    const finished = stepGameProgram(program, halfway, {
      type: "tick",
      delta: 1,
    });
    expect(finished.entityOverrides.orb.position).toEqual([2, 2, 0]);
    expect(finished.pathStates.orb).toBeUndefined();
  });

  it("uses the virtual closing segment for an open three-point loop", () => {
    const program = movementProgram(
      [
        [0, 0, 0],
        [3, 0, 0],
        [3, 3, 0],
      ],
      3,
      true,
    );
    const moving = stepGameProgram(program, createGameProgramState(program), {
      type: "input",
      action: "right",
    });
    const secondPoint = stepGameProgram(program, moving, {
      type: "tick",
      delta: 1,
    });
    expect(secondPoint.entityOverrides.orb.position).toEqual([3, 0, 0]);
    const thirdPoint = stepGameProgram(program, secondPoint, {
      type: "tick",
      delta: 1,
    });
    expect(thirdPoint.entityOverrides.orb.position).toEqual([3, 3, 0]);
    const closingSegment = stepGameProgram(program, thirdPoint, {
      type: "tick",
      delta: 0.5,
    });
    expect(closingSegment.entityOverrides.orb.position).toEqual([1.5, 1.5, 0]);
    const looped = stepGameProgram(program, closingSegment, {
      type: "tick",
      delta: 0.5,
    });
    expect(looped.entityOverrides.orb.position).toEqual([0, 0, 0]);
    expect(looped.pathStates.orb).toBeDefined();
  });

  it("keeps open-loop positions continuous across the duration boundary", () => {
    const program = movementProgram(
      [
        [0, 0, 0],
        [3, 0, 0],
        [3, 3, 0],
      ],
      3,
      true,
    );
    const moving = stepGameProgram(program, createGameProgramState(program), {
      type: "input",
      action: "right",
    });
    const beforeBoundary = stepGameProgram(program, moving, {
      type: "tick",
      delta: 2.999,
    });
    const afterBoundary = stepGameProgram(program, beforeBoundary, {
      type: "tick",
      delta: 0.002,
    });
    const before = beforeBoundary.entityOverrides.orb.position!;
    const after = afterBoundary.entityOverrides.orb.position!;
    expect(before[0]).toBeCloseTo(0.003, 5);
    expect(before[1]).toBeCloseTo(0.003, 5);
    expect(after[0]).toBeCloseTo(0.003, 5);
    expect(after[1]).toBeCloseTo(0, 5);
    expect(afterBoundary.pathStates.orb).toBeDefined();
  });

  it("preserves the existing segment timing for an explicitly closed loop", () => {
    const program = movementProgram(
      [
        [0, 0, 0],
        [2, 0, 0],
        [0, 0, 0],
      ],
      2,
      true,
    );
    const moving = stepGameProgram(program, createGameProgramState(program), {
      type: "input",
      action: "right",
    });
    const middle = stepGameProgram(program, moving, {
      type: "tick",
      delta: 1,
    });
    expect(middle.entityOverrides.orb.position).toEqual([2, 0, 0]);
    const wrapped = stepGameProgram(program, middle, {
      type: "tick",
      delta: 1,
    });
    expect(wrapped.entityOverrides.orb.position).toEqual([0, 0, 0]);
    expect(wrapped.pathStates.orb).toBeDefined();
  });

  it("cancels an active path when an explicit position is set", () => {
    const program: GameProgram = {
      variables: [],
      rules: [
        {
          id: "move",
          trigger: { type: "input", action: "right" },
          conditions: [],
          actions: [
            {
              type: "move_path",
              entityId: "orb",
              points: [
                [0, 0, 0],
                [10, 0, 0],
              ],
              duration: 10,
              loop: false,
            },
          ],
        },
        {
          id: "teleport",
          trigger: { type: "input", action: "left" },
          conditions: [],
          actions: [
            { type: "set_position", entityId: "orb", position: [3, 4, 5] },
          ],
        },
      ],
    };
    const moving = stepGameProgram(program, createGameProgramState(program), {
      type: "input",
      action: "right",
    });
    const teleported = stepGameProgram(program, moving, {
      type: "input",
      action: "left",
    });
    const afterTick = stepGameProgram(program, teleported, {
      type: "tick",
      delta: 1,
    });
    expect(afterTick.entityOverrides.orb.position).toEqual([3, 4, 5]);
    expect(afterTick.pathStates.orb).toBeUndefined();
  });

  it("stops terminal actions but permits an explicit reset without retriggering start", () => {
    const program: GameProgram = {
      variables: [{ name: "started", initial: 0 }],
      rules: [
        {
          id: "start",
          trigger: { type: "start" },
          conditions: [],
          actions: [{ type: "set_variable", name: "started", value: 1 }],
        },
        {
          id: "win",
          trigger: { type: "click", entityId: "goal" },
          conditions: [],
          actions: [{ type: "win" }, { type: "add_score", amount: 10 }],
        },
        {
          id: "reset",
          trigger: { type: "input", action: "jump" },
          conditions: [],
          actions: [{ type: "reset" }],
        },
      ],
    };
    const started = stepGameProgram(program, createGameProgramState(program), {
      type: "start",
    });
    const won = stepGameProgram(program, started, {
      type: "click",
      entityId: "goal",
    });
    expect(won.status).toBe("won");
    expect(won.score).toBe(0);
    const ignored = stepGameProgram(program, won, {
      type: "input",
      action: "right",
    });
    expect(ignored).toBe(won);
    const reset = stepGameProgram(program, won, {
      type: "input",
      action: "jump",
    });
    expect(reset.status).toBe("playing");
    expect(reset.variables.started).toBe(0);
    expect(reset.firedRuleIds).toEqual([]);
    expect(reset.resetCount).toBe(1);
  });

  it("caps the total actions executed by one event", () => {
    const program: GameProgram = {
      variables: [],
      rules: Array.from({ length: 33 }, (_, index) => ({
        id: `rule-${index}`,
        trigger: { type: "input" as const, action: "left" as const },
        conditions: [],
        actions: Array.from({ length: 8 }, () => ({
          type: "add_score" as const,
          amount: 1,
        })),
      })),
    };
    expect(() =>
      stepGameProgram(program, createGameProgramState(program), {
        type: "input",
        action: "left",
      }),
    ).toThrow(/action budget/);
  });
});
