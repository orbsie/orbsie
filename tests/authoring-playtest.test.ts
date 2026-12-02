import { expect, it } from "vitest";
import {
  runAuthoringPlaytest,
  runGameVerification,
} from "../src/lib/authoring-playtest";
import { gameProgramActionSchema } from "../src/lib/game-program";
import { GameSession } from "../src/lib/game-session";
import {
  MAX_GRID_ROUTE_FRAMES,
  missingGameVerificationCoverage,
  type GameVerificationPlan,
} from "../src/lib/game-verification-plan";
import { buildGridLayout } from "../src/lib/grid-layout";
import { createGridRoutePlayback } from "../src/lib/grid-route-playtest";
import { blankProject, projectSchema } from "../src/lib/protocol";
import { createSceneBinding } from "../src/lib/scene-binding";

it("requires a jump-route proof to exercise jumping and observes a launch only from a support", async () => {
  const game = { variables: [], rules: [] };
  const route: GameVerificationPlan = {
    version: 1,
    cases: [
      {
        id: "takeoff",
        segments: [{ frames: 6, held: ["jump"] }],
        checks: [{ type: "jump" }],
      },
    ],
  };
  const walk: GameVerificationPlan = {
    version: 1,
    cases: [
      {
        id: "walk",
        segments: [{ frames: 6, held: ["up"] }],
        checks: [{ type: "input-response" }, { type: "restart" }],
      },
    ],
  };
  const prompt = "Create a courier game where I jump up three rooftops.";
  expect(missingGameVerificationCoverage(game, walk, prompt)).toContain(
    "jumping",
  );
  expect(missingGameVerificationCoverage(game, route, prompt)).not.toContain(
    "jumping",
  );
  expect(
    missingGameVerificationCoverage(
      game,
      walk,
      "Create a walking game without jumping over roofs.",
    ),
  ).not.toContain("jumping");

  const project = projectSchema.parse({ ...blankProject(), game });
  const ground = await runGameVerification(
    project,
    route,
    AbortSignal.timeout(3000),
  );
  expect(ground.cases[0]?.checks).toEqual([{ type: "jump", status: "passed" }]);
  const airborne = projectSchema.parse({
    ...project,
    game: { ...game, spawn: [0, 8, 0] },
  });
  const air = await runGameVerification(
    airborne,
    route,
    AbortSignal.timeout(3000),
  );
  expect(air.cases[0]?.checks).toEqual([{ type: "jump", status: "failed" }]);
});

function gatedGridGame(openGate: boolean, liftedGate = false) {
  const { group, entities } = buildGridLayout({
    type: "build_grid_layout",
    id: "lab",
    label: "Lab corridor",
    origin: [-1.5, 0, -1.5],
    cellSize: 1.5,
    rows: ["######", "#.KGE#", "######"],
    tiles: [
      {
        key: "#",
        color: "#607080",
        label: "Wall",
        shape: "box",
        behavior: "solid",
        height: 1.2,
        merge: true,
      },
      {
        key: "K",
        color: "#dbce68",
        label: "Pass",
        shape: "sphere",
        behavior: "collect",
        height: 0.3,
        elevation: 0.27,
        footprint: 0.3,
      },
      {
        key: "G",
        color: "#b45585",
        label: "Gate",
        shape: "box",
        behavior: "solid",
        height: 1.2,
        ...(liftedGate ? { elevation: 0.45, footprint: 0.16 } : {}),
      },
      {
        key: "E",
        color: "#69dbac",
        label: "Exit",
        shape: "cylinder",
        behavior: "portal",
        height: 0.4,
        elevation: 0.22,
        footprint: 0.4,
      },
    ],
  });
  return projectSchema.parse({
    ...blankProject(),
    revision: 8,
    groups: [group],
    entities,
    game: {
      spawn: [0, 0.42, 0],
      controller: {
        type: "grid",
        cellSize: 1.5,
        stepSeconds: 0.185,
        repeat: "hold",
      },
      variables: [],
      rules: [
        {
          id: "pass",
          trigger: { type: "collect", entityId: "lab-r1-c2" },
          actions: [
            { type: "add_score", amount: 1 },
            ...(openGate
              ? [
                  {
                    type: "set_visibility",
                    entityId: "lab-r1-c3",
                    visible: false,
                  },
                ]
              : []),
          ],
        },
        {
          id: "exit",
          trigger: { type: "collision", entityId: "lab-r1-c4" },
          conditions: [
            { operand: { type: "score" }, comparison: "eq", value: 1 },
          ],
          actions: [{ type: "start_countdown", name: "release", seconds: 0.3 }],
        },
        {
          id: "finish",
          trigger: { type: "countdown", name: "release" },
          actions: [{ type: "win" }],
        },
      ],
    },
  });
}

const gatedRoute: GameVerificationPlan = {
  version: 1,
  cases: [
    {
      id: "unlock",
      gridRoute: { targets: ["lab-r1-c2", "lab-r1-c4"], settleFrames: 22 },
      checks: [
        { type: "input-response" },
        { type: "collect", entityId: "lab-r1-c2" },
        { type: "score", comparison: "eq", value: 1 },
        { type: "outcome", outcome: "won" },
        { type: "restart" },
      ],
    },
  ],
};

function hiddenGridTarget(seconds: number, targetId = "lab-r1-c2") {
  const project = gatedGridGame(true);
  project.game!.rules.push(
    {
      id: "hide-pass",
      trigger: { type: "start" },
      conditions: [],
      actions: [
        { type: "set_visibility", entityId: targetId, visible: false },
        { type: "start_countdown", name: "arm-reveal", seconds },
      ],
    },
    {
      id: "arm-reveal",
      trigger: { type: "countdown", name: "arm-reveal" },
      conditions: [],
      actions: [{ type: "start_countdown", name: "reveal", seconds: 0.1 }],
    },
    {
      id: "reveal-pass",
      trigger: { type: "countdown", name: "reveal" },
      conditions: [],
      actions: [{ type: "set_visibility", entityId: targetId, visible: true }],
    },
  );
  return project;
}

it("wins with manual grid inputs after a countdown chain reveals the pickup", async () => {
  const trace = await runAuthoringPlaytest(
    hiddenGridTarget(0.2),
    {
      expected: "won",
      collect: ["lab-r1-c2"],
      segments: [
        { frames: 19, held: [] },
        { frames: 36, held: ["right"] },
        { frames: 22, held: [] },
      ],
    },
    AbortSignal.timeout(4000),
  );
  expect(trace).toMatchObject({
    status: "passed",
    outcome: "won",
    collected: ["lab-r1-c2"],
    restartVerified: true,
  });
});

it.each(["lab-r1-c2", "lab-r1-c4"])(
  "replans the grid route after a countdown chain reveals %s",
  async (targetId) => {
    const result = await runGameVerification(
      hiddenGridTarget(0.2, targetId),
      gatedRoute,
      AbortSignal.timeout(4000),
    );
    expect(result).toMatchObject({
      status: "passed",
      cases: [
        {
          route: { status: "passed", completed: 2, total: 2 },
          checks: gatedRoute.cases[0].checks.map(({ type }) => ({
            type,
            status: "passed",
          })),
        },
      ],
    });
  },
);

it.each(["unknown target", "static hidden target", "fired timer"])(
  "stops after the start frame for a %s",
  async (mode) => {
    const project = hiddenGridTarget(0.2);
    const rules = project.game!.rules;
    const scenario = gatedRoute.cases[0];
    const targetId = mode === "unknown target" ? "missing-target" : "lab-r1-c2";
    if (mode !== "unknown target") {
      const [armReveal] = rules
        .find(({ id }) => id === "hide-pass")!
        .actions.splice(1);
      if (mode === "fired timer")
        rules.push({
          id: "blocked-reveal-timer",
          trigger: { type: "timer", seconds: 1 / 60, repeat: false },
          conditions: [
            { operand: { type: "score" }, comparison: "eq", value: 99 },
          ],
          actions: [armReveal],
        });
    }
    rules.push({
      id: "unrelated-clock",
      trigger: { type: "timer", seconds: 0.25, repeat: true },
      conditions: [],
      actions: [
        { type: "set_visibility", entityId: "lab-r1-c2", visible: false },
        { type: "set_position", entityId: "lab-r1-c3", position: [3, 3, 0] },
      ],
    });
    const result = await runGameVerification(
      project,
      {
        version: 1,
        cases: [
          { ...scenario, gridRoute: { targets: [targetId, "lab-r1-c4"] } },
        ],
      },
      AbortSignal.timeout(4000),
    );
    expect(result).toMatchObject({
      status: "inconclusive",
      cases: [
        {
          frames: 1,
          route: { status: "target-unavailable", completed: 0, total: 2 },
        },
      ],
    });
  },
);

it("stops when a countdown expires without revealing the target", async () => {
  const project = hiddenGridTarget(0.2);
  project.game!.rules.at(-1)!.conditions.push({
    operand: { type: "score" },
    comparison: "eq",
    value: 99,
  });
  const scenario = gatedRoute.cases[0];
  const result = await runGameVerification(
    project,
    {
      version: 1,
      cases: [
        {
          ...scenario,
          checks: [
            ...scenario.checks,
            { type: "countdown-expirations", name: "reveal", count: 1 },
          ],
        },
      ],
    },
    AbortSignal.timeout(4000),
  );
  expect(result.status).toBe("inconclusive");
  expect(result.cases[0]).toMatchObject({
    frames: 18,
    route: { status: "target-unavailable", completed: 0, total: 2 },
    checks: expect.arrayContaining([
      { type: "countdown-expirations", status: "passed" },
    ]),
  });
});

it("still requires a collision-free path after a hidden exit is revealed", async () => {
  const project = hiddenGridTarget(0.2, "lab-r1-c4");
  project.game!.rules[0].actions = [{ type: "add_score", amount: 1 }];
  const result = await runGameVerification(
    project,
    gatedRoute,
    AbortSignal.timeout(4000),
  );
  expect(result.status).toBe("inconclusive");
  expect(result.cases[0]).toMatchObject({
    frames: 18,
    route: { status: "not-found", completed: 1, total: 2 },
    checks: expect.arrayContaining([
      { type: "collect", status: "passed" },
      { type: "outcome", status: "inconclusive" },
      { type: "restart", status: "passed" },
    ]),
  });
});

it("reserves movement and settle frames when a hidden target outlasts the route budget", async () => {
  const result = await runGameVerification(
    hiddenGridTarget(30),
    gatedRoute,
    AbortSignal.timeout(4000),
  );
  expect(result.status).toBe("inconclusive");
  expect(result.cases[0]).toMatchObject({
    frames: MAX_GRID_ROUTE_FRAMES - 22 - 12,
    route: { status: "budget", completed: 0, total: 2 },
  });
});

it("checks the playtest deadline on each neutral frame while a reveal is pending", () => {
  const project = hiddenGridTarget(0.2);
  const session = new GameSession();
  session.sync(project.id, project.game);
  const player = { position: project.game!.spawn!, velocityY: 0 };
  const stepSeconds = 1 / 60;
  let frames = 0;
  const playback = createGridRoutePlayback({
    project,
    route: { targets: ["lab-r1-c2"] },
    session,
    progress: () => ({ player, frames, completed: 0 }),
    stepSeconds,
    frameBudget: MAX_GRID_ROUTE_FRAMES,
    shouldContinue: () => frames < 4,
  });
  for (const segment of playback.segments) {
    expect(segment).toEqual({ frames: 1, held: [] });
    frames += segment.frames;
    session.advance(stepSeconds, segment.held);
  }
  expect(frames).toBe(4);
  expect(session.state?.countdowns?.["arm-reveal"]).toBeCloseTo(
    0.2 - 4 * stepSeconds,
  );
  expect(playback.issue).toBe("budget");
});

function delayedGridGate(seconds: number) {
  const project = gatedGridGame(false);
  if (!project.game) throw Error("Expected the gated game.");
  project.game.rules[0].actions.push({
    type: "start_countdown",
    name: "gate-delay",
    seconds,
  });
  project.game.rules.push({
    id: "open-gate",
    trigger: { type: "countdown", name: "gate-delay" },
    conditions: [],
    actions: [
      { type: "set_visibility", entityId: "lab-r1-c3", visible: false },
    ],
  });
  return project;
}

it.each(["countdown", "keyframes", "interrupted replay"])(
  "verifies passage through a delayed gate with %s",
  async (mode) => {
    const project =
      mode === "countdown"
        ? delayedGridGate(0.75)
        : gatedGridGame(mode === "interrupted replay");
    if (!project.game) throw Error("Expected the gated game.");
    if (mode === "keyframes") {
      project.game.rules[0].actions.push(
        gameProgramActionSchema.parse({
          type: "animate_transform",
          entityId: "lab-r1-c3",
          channel: "position",
          keyframes: [
            { seconds: 0, value: [3, 0.6, 0] },
            { seconds: 0.6, value: [3, 0.6, 0] },
            { seconds: 0.75, value: [3, 3, 0] },
          ],
        }),
      );
    }
    if (mode === "interrupted replay") {
      project.game.rules.push(
        {
          id: "close-during-replay",
          trigger: { type: "timer", seconds: 0.25, repeat: false },
          conditions: [],
          actions: [
            { type: "set_visibility", entityId: "lab-r1-c3", visible: true },
          ],
        },
        {
          id: "schedule-reopen",
          trigger: { type: "timer", seconds: 0.6, repeat: false },
          conditions: [],
          actions: [{ type: "start_countdown", name: "reopen", seconds: 0.2 }],
        },
        {
          id: "reopen-gate",
          trigger: { type: "countdown", name: "reopen" },
          conditions: [],
          actions: [
            { type: "set_visibility", entityId: "lab-r1-c3", visible: false },
          ],
        },
      );
    }
    const signal = AbortSignal.timeout(4000);
    const trace = await runAuthoringPlaytest(
      project,
      {
        expected: "won",
        collect: ["lab-r1-c2"],
        segments: [
          { frames: 1, held: [] },
          { frames: 1, held: ["right"] },
          { frames: 12, held: [] },
          { frames: 1, held: ["right"] },
          { frames: 36, held: [] },
          { frames: 60, held: ["right"] },
        ],
      },
      signal,
    );
    expect(trace).toMatchObject({
      status: "passed",
      outcome: "won",
      restartVerified: true,
    });
    const scenario = gatedRoute.cases[0];
    const result = await runGameVerification(
      project,
      {
        version: 1,
        cases: [
          {
            ...scenario,
            checks: [
              {
                type: "grid-blocker",
                entityId: "lab-r1-c3",
                targetId: "lab-r1-c4",
                fromId: "lab-r1-c2",
              },
              ...scenario.checks,
            ],
          },
        ],
      },
      signal,
    );
    expect(result.cases[0]).toMatchObject({
      route: { status: "passed", completed: 2, total: 2 },
      checks: [
        {
          type: "grid-blocker",
          status: "passed",
          blocker: {
            status: "passed",
            reason: "blocks-target",
            reachedAfterChange: true,
          },
        },
        ...scenario.checks.map(({ type }) => ({ type, status: "passed" })),
      ],
    });
    expect(result.status).toBe("passed");
    expect(result.cases[0].frames).toBeGreaterThan(48);
  },
);

it("stops waiting when an expired countdown leaves the gate closed", async () => {
  const project = delayedGridGate(0.75);
  project.game!.rules.at(-1)!.conditions.push({
    operand: { type: "score" },
    comparison: "eq",
    value: 99,
  });
  const result = await runGameVerification(
    project,
    gatedRoute,
    AbortSignal.timeout(4000),
  );
  expect(result.status).toBe("inconclusive");
  expect(result.cases[0]).toMatchObject({
    frames: 47,
    route: { status: "not-found", completed: 1, total: 2 },
  });
});

it("keeps a gate opening beyond the route frame budget unverified", async () => {
  const result = await runGameVerification(
    delayedGridGate(30),
    gatedRoute,
    AbortSignal.timeout(4000),
  );
  expect(result.status).toBe("inconclusive");
  expect(result.cases[0]).toMatchObject({
    route: { status: "budget", completed: 1, total: 2 },
    checks: expect.arrayContaining([
      { type: "outcome", status: "inconclusive" },
    ]),
  });
  expect(result.cases[0].frames).toBe(MAX_GRID_ROUTE_FRAMES - 22 - 12);
});

it.each([
  { fromId: undefined, moveGate: false },
  { fromId: "lab-r1-c2", moveGate: false },
  { fromId: "lab-r1-c2", moveGate: true },
])(
  "proves required passage from $fromId when the gate moves = $moveGate",
  async ({ fromId, moveGate }) => {
    const scenario = gatedRoute.cases[0];
    const strong: GameVerificationPlan = {
      version: 1,
      cases: [
        {
          ...scenario,
          checks: [
            { type: "collect-after-input", entityId: "lab-r1-c2" },
            {
              type: "grid-blocker",
              entityId: "lab-r1-c3",
              targetId: "lab-r1-c4",
              fromId,
            },
            ...scenario.checks.filter(({ type }) => type !== "collect"),
          ],
        },
      ],
    };
    const project = gatedGridGame(true);
    if (!project.game) throw Error("Expected the gated game.");
    if (moveGate)
      project.game.rules[0].actions[1] = {
        type: "set_position",
        entityId: "lab-r1-c3",
        position: [3, 3, 0],
      };
    const result = await runGameVerification(
      project,
      strong,
      AbortSignal.timeout(4000),
    );
    expect(result.status).toBe("passed");
    expect(result.cases[0].checks.slice(0, 2)).toEqual([
      {
        type: "collect-after-input",
        status: "passed",
        neutralCollected: false,
      },
      {
        type: "grid-blocker",
        status: "passed",
        blocker: {
          status: "passed",
          reason: "blocks-target",
          reachedAfterChange: true,
        },
      },
    ]);
  },
);

it.each([
  {
    name: "rotating gate",
    channel: "rotation",
    start: [0, 0, 0],
    end: [Math.PI / 2, 0, 0],
  },
  {
    name: "shrinking gate",
    channel: "scale",
    start: [1.5, 1, 1.5],
    end: [1.5, 0.1, 1.5],
  },
  {
    name: "decorative spin",
    channel: "rotation",
    start: [0, 0, 0],
    end: [0, Math.PI, 0],
    decorative: true,
  },
])(
  "verifies required passage with a keyframed $name",
  async ({ channel, start, end, decorative }) => {
    const project = gatedGridGame(false, true);
    if (!project.game) throw Error("Expected the gated game.");
    const pickup = project.game.rules[0];
    pickup.actions.push(
      gameProgramActionSchema.parse({
        type: "animate_transform",
        entityId: "lab-r1-c3",
        channel,
        keyframes: [
          { seconds: 0, value: start },
          { seconds: 0.15, value: end },
        ],
      }),
    );
    // Touching the relocated exit can win while the spinning gate still
    // blocks its original cell.
    if (decorative)
      pickup.actions.push({
        type: "set_position",
        entityId: "lab-r1-c4",
        position: [1.5, 0.42, 0],
      });

    const signal = AbortSignal.timeout(4000);
    const trace = await runAuthoringPlaytest(
      project,
      {
        expected: "won",
        collect: ["lab-r1-c2"],
        segments: [{ held: ["right"], frames: 90 }],
      },
      signal,
    );
    expect(trace).toMatchObject({ status: "passed", outcome: "won" });

    const result = await runGameVerification(
      project,
      {
        version: 1,
        cases: [
          {
            id: "animated-gate",
            gridRoute: { targets: ["lab-r1-c2", "lab-r1-c4"] },
            checks: [
              {
                type: "grid-blocker",
                entityId: "lab-r1-c3",
                fromId: "lab-r1-c2",
                targetId: "lab-r1-c4",
              },
            ],
          },
        ],
      },
      signal,
    );
    const status = decorative ? "failed" : "passed";
    expect(result.status).toBe(status);
    expect(result.cases[0]).toMatchObject({
      route: { status: "passed", completed: 2, total: 2 },
      checks: [
        {
          type: "grid-blocker",
          status,
          blocker: {
            status: "passed",
            reason: "blocks-target",
            reachedAfterChange: !decorative,
          },
        },
      ],
    });
  },
);

it("rejects a spawn-overlap pickup even when the player goes on to win", async () => {
  const project = gatedGridGame(true);
  if (!project.game) throw Error("Expected the gated game.");
  project.game.spawn = [1.5, 0.42, 0];
  const scenario = gatedRoute.cases[0];
  const result = await runGameVerification(
    project,
    {
      version: 1,
      cases: [
        {
          ...scenario,
          checks: [
            { type: "collect-after-input", entityId: "lab-r1-c2" },
            { type: "outcome", outcome: "won" },
          ],
        },
      ],
    },
    AbortSignal.timeout(4000),
  );
  expect(result.status).toBe("failed");
  expect(result.cases[0].checks).toEqual([
    { type: "collect-after-input", status: "failed", neutralCollected: true },
    { type: "outcome", status: "passed" },
  ]);
});

it("derives real grid inputs after a pickup opens a gate and waits for a delayed win", async () => {
  const project = gatedGridGame(true);
  const result = await runGameVerification(
    project,
    gatedRoute,
    AbortSignal.timeout(4000),
  );
  expect(result).toMatchObject({
    revision: 8,
    digest: (await createSceneBinding(project)).digest,
    status: "passed",
    cases: [
      {
        id: "unlock",
        route: { status: "passed", completed: 2, total: 2 },
        checks: gatedRoute.cases[0].checks.map(({ type }) => ({
          type,
          status: "passed",
        })),
      },
    ],
  });
});

it.each([false, true])(
  "stops at a static blocker with a color-only timer = %s",
  async (colorTimer) => {
    const project = gatedGridGame(false);
    if (colorTimer)
      project.game!.rules.push({
        id: "recolor-gate",
        trigger: { type: "timer", seconds: 0.25, repeat: true },
        conditions: [],
        actions: [
          { type: "set_color", entityId: "lab-r1-c3", color: "#ff0000" },
        ],
      });
    const result = await runGameVerification(
      project,
      gatedRoute,
      AbortSignal.timeout(4000),
    );
    expect(result).toMatchObject({
      status: "inconclusive",
      cases: [
        {
          frames: 14,
          route: { status: "not-found", completed: 1, total: 2 },
          checks: gatedRoute.cases[0].checks.map(({ type }) => ({
            type,
            status: type === "outcome" ? "inconclusive" : "passed",
          })),
        },
      ],
    });
  },
);

it("identifies the wall enclosing a grid spawn when no route can be found", async () => {
  const project = gatedGridGame(true);
  if (!project.game) throw Error("Expected the gated game.");
  project.game.spawn = [-1.5, 0.42, -1.5];
  project.game.rules.push({
    id: "open-away-from-spawn",
    trigger: { type: "timer", seconds: 0.75, repeat: false },
    conditions: [],
    actions: [
      { type: "set_visibility", entityId: "lab-r1-c3", visible: false },
    ],
  });
  const result = await runGameVerification(
    project,
    gatedRoute,
    AbortSignal.timeout(4000),
  );
  expect(result).toMatchObject({
    status: "inconclusive",
    cases: [
      {
        frames: 1,
        route: {
          status: "spawn-blocked",
          completed: 0,
          total: 2,
          blockingEntityId: "lab-r0-c0",
        },
      },
    ],
  });
});

function crystalGame() {
  return projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: "gem",
        label: "Crystal",
        position: [1.75, 0.5, -0.96],
        scale: [1, 1, 1],
        color: "#66ddcc",
        stage: "ready",
        geometry: { kind: "crystal", detail: "refined" },
        behavior: { type: "collect" },
      },
    ],
    game: {
      spawn: [0, 0.42, 0],
      variables: [],
      rules: [
        {
          id: "goal",
          trigger: { type: "collect", entityId: "gem" },
          conditions: [],
          actions: [{ type: "win" }],
        },
      ],
    },
  });
}

it("binds a win to a revision and requires real simulated movement and a collection", async () => {
  const project = crystalGame();
  const signal = new AbortController().signal;
  const binding = await createSceneBinding(project);
  const still = await runAuthoringPlaytest(
    project,
    { expected: "won", collect: ["gem"], segments: [{ frames: 60, held: [] }] },
    signal,
  );
  const moved = await runAuthoringPlaytest(
    project,
    {
      expected: "won",
      collect: ["gem"],
      segments: [{ frames: 60, held: ["right"] }],
    },
    signal,
  );
  expect(still).toMatchObject({
    status: "not-reached",
    outcome: "playing",
    collected: [],
    restartVerified: false,
  });
  expect(moved).toMatchObject({
    status: "passed",
    outcome: "won",
    collected: ["gem"],
    restartVerified: true,
    projectId: binding.projectId,
    revision: binding.revision,
    digest: binding.digest,
  });
  expect(moved.frames).toBeLessThan(60);
});

it("queues a reachable authored click, reaches a timer win, and verifies restart", async () => {
  const project = projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: "button",
        label: "Button",
        position: [0, 0.5, 0],
        scale: [1, 1, 1],
        color: "#66ddcc",
        stage: "ready",
        geometry: { kind: "crystal", detail: "refined" },
      },
    ],
    game: {
      variables: [{ name: "clicks", initial: 0 }],
      rules: [
        {
          id: "button-click",
          trigger: { type: "click", entityId: "button" },
          conditions: [],
          actions: [
            { type: "add_variable", name: "clicks", amount: 1 },
            { type: "add_score", amount: 7 },
          ],
        },
        {
          id: "timer-win",
          trigger: { type: "timer", seconds: 0.05 },
          conditions: [
            {
              operand: { type: "variable", name: "clicks" },
              comparison: "gte",
              value: 1,
            },
          ],
          actions: [{ type: "add_score", amount: 2 }, { type: "win" }],
        },
      ],
    },
  });

  const result = await runAuthoringPlaytest(
    project,
    {
      expected: "won",
      segments: [{ frames: 60, held: [], click: "button" }],
    },
    new AbortController().signal,
  );

  expect(result).toMatchObject({
    scope: "fixed-60hz-keyboard-and-targeted-game-session-input-simulation",
    status: "passed",
    outcome: "won",
    clickEvidence: [
      { entityId: "button", delivery: "shared-game-session-queue" },
    ],
    restartVerified: true,
  });
  expect(result.frames).toBeGreaterThan(1);
});

it("does not witness a click target hidden during its first session tick", async () => {
  const project = projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: "button",
        label: "Button",
        position: [0, 0.5, 0],
        scale: [1, 1, 1],
        color: "#66ddcc",
        stage: "ready",
        geometry: { kind: "crystal", detail: "refined" },
      },
    ],
    game: {
      rules: [
        {
          id: "hide-button",
          trigger: { type: "click", entityId: "button" },
          conditions: [],
          actions: [
            { type: "set_visibility", entityId: "button", visible: false },
          ],
        },
      ],
    },
  });

  const result = await runAuthoringPlaytest(
    project,
    {
      expected: "won",
      segments: [{ frames: 1, held: [], click: "button" }],
    },
    new AbortController().signal,
  );

  expect(result).toMatchObject({
    scope: "fixed-60hz-keyboard-simulation",
    status: "inconclusive",
    outcome: "playing",
    clickEvidence: [],
    restartVerified: false,
  });
  expect(result.frames).toBe(1);
});

it("rejects oversized input and honors an already cancelled run", async () => {
  const project = crystalGame();
  const controller = new AbortController();
  await expect(
    runAuthoringPlaytest(
      project,
      {
        expected: "won",
        segments: Array.from({ length: 6 }, () => ({
          frames: 180,
          held: ["up"],
        })),
      },
      controller.signal,
    ),
  ).rejects.toThrow("too long");
  controller.abort();
  await expect(
    runAuthoringPlaytest(
      project,
      { expected: "won", segments: [{ frames: 12, held: ["up"] }] },
      controller.signal,
    ),
  ).rejects.toHaveProperty("name", "AbortError");
});

it("evaluates gameplay checks against a bound revision and verifies restart", async () => {
  const project = projectSchema.parse({
    ...crystalGame(),
    game: {
      spawn: [0, 0.42, 0],
      variables: [{ name: "crystals", initial: 0 }],
      rules: [
        {
          id: "collect-gem",
          trigger: { type: "collect", entityId: "gem" },
          conditions: [],
          actions: [
            { type: "add_variable", name: "crystals", amount: 1 },
            { type: "add_score", amount: 4 },
            { type: "win" },
          ],
        },
      ],
    },
  });
  const plan: GameVerificationPlan = {
    version: 1,
    cases: [
      {
        id: "collect-gem",
        segments: [{ frames: 60, held: ["right"] }],
        checks: [
          { type: "input-response" },
          { type: "outcome", outcome: "won" },
          { type: "collect", entityId: "gem" },
          { type: "score", comparison: "gte", value: 4 },
          { type: "variable", name: "crystals", comparison: "eq", value: 1 },
          { type: "restart" },
          { type: "score", comparison: "eq", value: 99 },
        ],
      },
    ],
  };
  const binding = await createSceneBinding(project);
  const result = await runGameVerification(
    project,
    plan,
    new AbortController().signal,
  );

  expect(result).toMatchObject({
    version: 1,
    projectId: binding.projectId,
    revision: binding.revision,
    digest: binding.digest,
    status: "failed",
    cases: [
      {
        id: "collect-gem",
        checks: [
          { type: "input-response", status: "passed" },
          { type: "outcome", status: "passed" },
          { type: "collect", status: "passed" },
          { type: "score", status: "passed" },
          { type: "variable", status: "passed" },
          { type: "restart", status: "passed" },
          { type: "score", status: "failed" },
        ],
      },
    ],
  });
  expect(result.cases[0].frames).toBeLessThan(60);
});

it("does not mistake automatic timer progress for an input response", async () => {
  const project = projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: "button",
        label: "Button",
        position: [0, 0.5, 0],
        scale: [1, 1, 1],
        color: "#66ddcc",
        stage: "ready",
        geometry: { kind: "crystal", detail: "refined" },
      },
    ],
    game: {
      variables: [],
      rules: [
        {
          id: "button-noop",
          trigger: { type: "click", entityId: "button" },
          conditions: [],
          actions: [],
        },
        {
          id: "automatic-win",
          trigger: { type: "timer", seconds: 0.05 },
          conditions: [],
          actions: [{ type: "add_score", amount: 5 }, { type: "win" }],
        },
      ],
    },
  });
  const result = await runGameVerification(
    project,
    {
      version: 1,
      cases: [
        {
          id: "automatic-win",
          segments: [{ frames: 12, held: [], click: "button" }],
          checks: [
            { type: "input-response" },
            { type: "outcome", outcome: "won" },
            { type: "score", comparison: "gte", value: 5 },
          ],
        },
      ],
    },
    new AbortController().signal,
  );

  expect(result.status).toBe("failed");
  expect(result.cases[0].checks).toEqual([
    { type: "input-response", status: "failed" },
    { type: "outcome", status: "passed" },
    { type: "score", status: "passed" },
  ]);
  expect(result.cases[0].frames).toBe(3);
});

it("accepts click-caused hiding only when delivery saw the target visible", async () => {
  const project = projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: "lantern",
        label: "Lantern",
        position: [0, 0.5, 0],
        scale: [1, 1, 1],
        color: "#66ddcc",
        stage: "ready",
        geometry: { kind: "crystal", detail: "refined" },
      },
    ],
    game: {
      variables: [{ name: "activated", initial: 0 }],
      rules: [
        {
          id: "activate-lantern",
          trigger: { type: "click", entityId: "lantern" },
          conditions: [],
          actions: [
            { type: "set_visibility", entityId: "lantern", visible: false },
            { type: "set_variable", name: "activated", value: 1 },
            { type: "add_score", amount: 5 },
          ],
        },
        {
          id: "finish-activation",
          trigger: { type: "timer", seconds: 0.05 },
          conditions: [
            {
              operand: { type: "variable", name: "activated" },
              comparison: "gte",
              value: 1,
            },
          ],
          actions: [{ type: "win" }],
        },
      ],
    },
  });
  const plan: GameVerificationPlan = {
    version: 1,
    cases: [
      {
        id: "click-visible-lantern",
        segments: [{ frames: 12, held: [], click: "lantern" }],
        checks: [
          { type: "input-response" },
          { type: "variable", name: "activated", comparison: "eq", value: 1 },
          { type: "score", comparison: "eq", value: 5 },
          { type: "outcome", outcome: "won" },
          { type: "restart" },
        ],
      },
    ],
  };
  const delivered = await runGameVerification(
    project,
    plan,
    new AbortController().signal,
  );
  expect(delivered.status).toBe("passed");
  expect(
    delivered.cases[0].checks.every(({ status }) => status === "passed"),
  ).toBe(true);

  const hiddenBeforeDelivery = projectSchema.parse({
    ...project,
    game: {
      ...project.game,
      rules: [
        {
          id: "hide-at-start",
          trigger: { type: "start" },
          conditions: [],
          actions: [
            { type: "set_visibility", entityId: "lantern", visible: false },
          ],
        },
        ...project.game!.rules,
      ],
    },
  });
  const rejected = await runGameVerification(
    hiddenBeforeDelivery,
    plan,
    new AbortController().signal,
  );
  expect(rejected.status).toBe("inconclusive");
  expect(
    rejected.cases[0].checks.every(({ status }) => status === "inconclusive"),
  ).toBe(true);
});

it("observes delivered countdowns and rejects evidence for undeclared ones", async () => {
  const project = projectSchema.parse({
    ...blankProject(),
    game: {
      controller: {
        type: "grid",
        cellSize: 1,
        stepSeconds: 0.2,
        repeat: "press",
      },
      rules: [
        {
          id: "arm",
          trigger: { type: "input", action: "jump" },
          actions: [{ type: "start_countdown", name: "signal", seconds: 0.05 }],
        },
        { id: "signal", trigger: { type: "countdown", name: "signal" } },
      ],
    },
  });
  const result = await runGameVerification(
    project,
    {
      version: 1,
      cases: [
        {
          id: "armed",
          segments: [{ frames: 6, held: ["jump"] }],
          checks: [
            { type: "input-response" },
            { type: "countdown-expirations", name: "signal", count: 1 },
            { type: "restart" },
          ],
        },
        {
          id: "idle",
          segments: [{ frames: 6, held: [] }],
          checks: [
            { type: "countdown-expirations", name: "signal", count: 0 },
            { type: "countdown-expirations", name: "signal", count: 1 },
            { type: "countdown-expirations", name: "unknown", count: 0 },
          ],
        },
      ],
    },
    new AbortController().signal,
  );
  expect(
    result.cases.map(({ checks }) => checks.map(({ status }) => status)),
  ).toEqual([
    ["passed", "passed", "passed"],
    ["passed", "failed", "inconclusive"],
  ]);
});

it("can observe a touch without adding a collision rule or inventing a landing", async () => {
  const result = await runGameVerification(
    crystalGame(),
    {
      version: 1,
      cases: [
        {
          id: "reach-crystal",
          segments: [{ frames: 60, held: ["right"] }],
          checks: [
            {
              type: "traverse",
              waypoints: [{ type: "touch", entityId: "gem" }],
            },
            { type: "outcome", outcome: "won" },
            {
              type: "traverse",
              waypoints: [{ type: "land", entityId: "gem" }],
            },
          ],
        },
      ],
    },
    new AbortController().signal,
  );
  expect(result.cases[0].checks).toMatchObject([
    { status: "passed", traversal: { completed: 1, total: 1 } },
    { status: "passed" },
    { status: "inconclusive" },
  ]);
});

it("honors cancellation for a verification suite", async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(
    runGameVerification(
      crystalGame(),
      {
        version: 1,
        cases: [
          {
            id: "cancelled",
            segments: [{ frames: 1, held: [] }],
            checks: [{ type: "input-response" }],
          },
        ],
      },
      controller.signal,
    ),
  ).rejects.toHaveProperty("name", "AbortError");
});
