import { afterEach, expect, it, vi } from "vitest";
import {
  runAuthoringPlaytest,
  runGameVerification,
} from "../src/lib/authoring-playtest";
import { gameProgramActionSchema } from "../src/lib/game-program";
import { GameSession } from "../src/lib/game-session";
import {
  MAX_AUTHORING_PLAYTEST_FRAMES,
  authoringPlaytestInputSchema,
} from "../src/lib/authoring-playtest-input";
import {
  gameVerificationPlanSchema,
  MAX_GRID_ROUTE_FRAMES,
  MAX_VERIFICATION_FRAMES,
  missingGameVerificationCoverage,
  type GameVerificationPlan,
  type GridVerificationRoute,
} from "../src/lib/game-verification-plan";
import { buildGridLayout } from "../src/lib/grid-layout";
import { createGridRoutePlayback } from "../src/lib/grid-route-playtest";
import { blankProject, projectSchema } from "../src/lib/protocol";
import { createSceneBinding } from "../src/lib/scene-binding";

afterEach(() => vi.restoreAllMocks());

it("checks for neutral wins through the requested horizon after a fast keyboard win", async () => {
  const project = projectSchema.parse({
    ...blankProject(),
    game: {
      rules: [
        {
          id: "jump-to-win",
          trigger: { type: "input", action: "jump" },
          actions: [{ type: "win" }],
        },
        {
          id: "unintended-wait-to-win",
          trigger: { type: "timer", seconds: 0.25 },
          actions: [{ type: "win" }],
        },
      ],
    },
  });
  const plan: GameVerificationPlan = {
    version: 1,
    cases: [
      {
        id: "jump",
        segments: [{ held: ["jump"], frames: 1 }],
        checks: [
          { type: "outcome", outcome: "won" },
          { type: "input-dependent-win", neutralFrames: 35 },
          { type: "restart-replay" },
        ],
      },
    ],
  };
  const probe = (candidate: typeof project) =>
    runGameVerification(candidate, plan, AbortSignal.timeout(3000));
  const bypass = await probe(project);
  expect(bypass.status).toBe("failed");
  expect(bypass.cases[0].checks).toEqual([
    { type: "outcome", status: "passed" },
    {
      type: "input-dependent-win",
      status: "failed",
      neutralWin: { frames: 15, wonAt: 15 },
    },
    { type: "restart-replay", status: "passed" },
  ]);
  const game = project.game!;
  const repaired = await probe({
    ...project,
    game: { ...game, rules: game.rules.slice(0, 1) },
  });
  expect(repaired.status).toBe("passed");
  expect(repaired.cases[0].checks[1]).toEqual({
    type: "input-dependent-win",
    status: "passed",
    neutralWin: { frames: 35 },
  });

  const originalPlan: GameVerificationPlan = {
    ...plan,
    cases: [
      {
        ...plan.cases[0],
        checks: [
          { type: "input-response" },
          { type: "outcome", outcome: "won" },
          { type: "restart-replay" },
        ],
      },
    ],
  };
  expect(
    missingGameVerificationCoverage(
      game,
      originalPlan,
      "Build a game where you must reach the beacon to win.",
    ),
  ).toEqual(["input-driven win"]);
  expect(
    missingGameVerificationCoverage(
      game,
      originalPlan,
      "Create an autoplay game that can win without player input.",
    ),
  ).toEqual([]);
});

it("plays a wrong-order route without awarding victory and replays the ordered click win after reset", async () => {
  const project = projectSchema.parse({
    ...blankProject(),
    entities: ["amber", "blue"].map((id) => ({
      id,
      label: id,
      stage: "ready",
      position: [0, 0.9, 0],
      geometry: { kind: "crystal", detail: "refined" },
    })),
    game: {
      variables: [{ name: "armed", initial: 0 }],
      rules: [
        {
          id: "arm",
          trigger: { type: "click", entityId: "amber" },
          actions: [{ type: "set_variable", name: "armed", value: 1 }],
        },
        {
          id: "finish",
          trigger: { type: "click", entityId: "blue" },
          conditions: [
            {
              operand: { type: "variable", name: "armed" },
              comparison: "eq",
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
        id: "right-order",
        segments: [
          { held: [], frames: 1, click: "amber" },
          { held: [], frames: 1, click: "blue" },
        ],
        checks: [
          { type: "outcome", outcome: "won" },
          { type: "restart" },
          { type: "restart-replay" },
        ],
      },
      {
        id: "wrong-order",
        segments: [
          { held: [], frames: 1, click: "blue" },
          { held: [], frames: 1, click: "amber" },
        ],
        checks: [{ type: "outcome", outcome: "playing" }],
      },
    ],
  };
  const run = (candidate: typeof project) =>
    runGameVerification(candidate, plan, AbortSignal.timeout(3000));
  expect((await run(project)).status).toBe("passed");
  const game = project.game!;
  const bypass = await run({
    ...project,
    game: {
      ...game,
      rules: game.rules.map((rule) => ({ ...rule, conditions: [] })),
    },
  });
  expect(bypass.cases[1].checks).toEqual([
    { type: "outcome", status: "failed" },
  ]);
  const queueClick = GameSession.prototype.queueClick;
  vi.spyOn(GameSession.prototype, "queueClick").mockImplementation(function (
    this: GameSession,
    id,
  ) {
    if (this.resetGeneration === 0) queueClick.call(this, id);
  });
  const droppedReplay = await run(project);
  expect(droppedReplay.cases[0].checks).toEqual([
    { type: "outcome", status: "passed" },
    { type: "restart", status: "passed" },
    { type: "restart-replay", status: "failed" },
  ]);
});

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

const leverId = "lab-r1-c2";
const gateId = "lab-r1-c3";
const exitId = "lab-r1-c4";

function clickableGridGate() {
  const project = gatedGridGame(false);
  delete project.entities.find(({ id }) => id === leverId)!.behavior;
  project.game!.rules = [
    {
      id: "lever-reached",
      trigger: { type: "collision", entityId: leverId },
      conditions: [],
      actions: [{ type: "add_score", amount: 1 }],
    },
    {
      id: "open-gate",
      trigger: { type: "click", entityId: leverId },
      conditions: [{ operand: { type: "score" }, comparison: "eq", value: 1 }],
      actions: [
        { type: "set_visibility", entityId: gateId, visible: false },
        { type: "add_score", amount: 2 },
      ],
    },
    {
      id: "activate-exit",
      trigger: { type: "click", entityId: exitId },
      conditions: [{ operand: { type: "score" }, comparison: "eq", value: 3 }],
      actions: [{ type: "add_score", amount: 4 }, { type: "win" }],
    },
  ];
  return project;
}

const clickRouteChecks = [
  { type: "input-response" },
  { type: "score", comparison: "eq", value: 7 },
  { type: "outcome", outcome: "won" },
  { type: "restart" },
] satisfies GameVerificationPlan["cases"][number]["checks"];

function verifyClickRoute(
  project = clickableGridGate(),
  route: Partial<GridVerificationRoute> = {},
) {
  return runGameVerification(
    project,
    {
      version: 1,
      cases: [
        {
          id: "click-grid-gate",
          gridRoute: {
            targets: [leverId, exitId],
            clickTargets: [leverId, exitId],
            ...route,
          },
          checks: clickRouteChecks,
        },
      ],
    },
    AbortSignal.timeout(4000),
  );
}

it("wins with explicit grid movement and clicks while a movement-only route stops at the gate", async () => {
  const project = clickableGridGate();
  const manual = await runAuthoringPlaytest(
    project,
    {
      expected: "won",
      segments: [
        { frames: 1, held: [] },
        { frames: 1, held: ["right"] },
        { frames: 12, held: [], click: leverId },
        { frames: 14, held: ["right"] },
        { frames: 1, held: [], click: exitId },
      ],
    },
    AbortSignal.timeout(4000),
  );
  expect(manual).toMatchObject({
    status: "passed",
    outcome: "won",
    clickEvidence: [
      { entityId: leverId, delivery: "shared-game-session-queue" },
      { entityId: exitId, delivery: "shared-game-session-queue" },
    ],
    restartVerified: true,
  });
  const movementOnly = await runGameVerification(
    project,
    {
      version: 1,
      cases: [
        {
          id: "movement-only",
          gridRoute: { targets: [leverId, exitId] },
          checks: clickRouteChecks,
        },
      ],
    },
    AbortSignal.timeout(4000),
  );
  expect(movementOnly).toMatchObject({
    status: "inconclusive",
    cases: [{ route: { status: "not-found", completed: 1, total: 2 } }],
  });
});

it("clicks a reached lever, replans through the opened gate and clicks the final target", async () => {
  const project = clickableGridGate();
  project.game!.rules[2].actions.unshift({
    type: "set_visibility",
    entityId: exitId,
    visible: false,
  });
  const queued = vi.spyOn(GameSession.prototype, "queueClick");
  const result = await verifyClickRoute(project, {
    clickTargets: [exitId, leverId],
  });
  expect(queued.mock.calls).toEqual([[leverId], [exitId]]);
  expect(result).toMatchObject({
    status: "passed",
    cases: [
      {
        route: { status: "passed", completed: 2, total: 2 },
        checks: clickRouteChecks.map(({ type }) => ({
          type,
          status: "passed",
        })),
      },
    ],
  });
});

const beaconId = "signal-beacon";

function liftedGridBeacon(lowers: boolean) {
  return projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: beaconId,
        label: "Signal beacon",
        position: [3, 3, 0],
        scale: [0.5, 0.5, 0.5],
        color: "#66ddcc",
        stage: "ready",
        geometry: { kind: "crystal", detail: "refined" },
      },
    ],
    game: {
      spawn: [0, 0.42, 0],
      controller: {
        type: "grid",
        cellSize: 1.5,
        stepSeconds: 1,
        repeat: "press",
      },
      rules: [
        {
          id: "beacon-scheduled-change",
          trigger: { type: "timer", seconds: 0.24 },
          actions: lowers
            ? [
                {
                  type: "set_position",
                  entityId: beaconId,
                  position: [3, 0.42, 0],
                },
              ]
            : [{ type: "set_color", entityId: beaconId, color: "#ff0000" }],
        },
        {
          id: "beacon-contact",
          trigger: { type: "collision", entityId: beaconId },
          actions: [{ type: "add_score", amount: 1 }],
        },
        {
          id: "activate-beacon",
          trigger: { type: "click", entityId: beaconId },
          conditions: [
            { operand: { type: "score" }, comparison: "eq", value: 1 },
          ],
          actions: [{ type: "win" }],
        },
      ],
    },
  });
}

const beaconVerification: GameVerificationPlan = {
  version: 1,
  cases: [
    {
      id: "beacon-lift",
      gridRoute: { targets: [beaconId], clickTargets: [beaconId] },
      checks: [
        { type: "input-response" },
        { type: "score", comparison: "eq", value: 1 },
        { type: "outcome", outcome: "won" },
        { type: "restart" },
      ],
    },
  ],
};

it("replans after a clipped search when a timer lowers a beacon to the grid", async () => {
  const project = liftedGridBeacon(true);
  const manual = await runAuthoringPlaytest(
    project,
    {
      expected: "won",
      segments: [
        { frames: 15, held: [] },
        { frames: 1, held: ["right"] },
        { frames: 60, held: [] },
        { frames: 1, held: ["right"] },
        { frames: 1, held: [], click: beaconId },
      ],
    },
    AbortSignal.timeout(4000),
  );
  expect(manual).toMatchObject({
    status: "passed",
    frames: 78,
    outcome: "won",
  });

  const result = await runGameVerification(
    project,
    beaconVerification,
    AbortSignal.timeout(4000),
  );
  expect(result).toMatchObject({
    status: "passed",
    cases: [
      {
        frames: 78,
        route: { status: "passed", completed: 1, total: 1 },
        checks: beaconVerification.cases[0].checks.map(({ type }) => ({
          type,
          status: "passed",
        })),
      },
    ],
  });
});

it("keeps a permanently raised beacon unverified after a clipped search", async () => {
  const queued = vi.spyOn(GameSession.prototype, "queueClick");
  const result = await runGameVerification(
    liftedGridBeacon(false),
    beaconVerification,
    AbortSignal.timeout(4000),
  );
  expect(result).toMatchObject({
    status: "inconclusive",
    cases: [
      {
        frames: 1,
        route: { status: "budget", completed: 0, total: 1 },
        checks: expect.arrayContaining([
          { type: "outcome", status: "inconclusive" },
        ]),
      },
    ],
  });
  expect(queued).not.toHaveBeenCalled();
});

it("supports a click waypoint followed by a touch-only waypoint", async () => {
  const project = clickableGridGate();
  project.game!.rules[2].trigger = { type: "collision", entityId: exitId };
  const queued = vi.spyOn(GameSession.prototype, "queueClick");
  const result = await verifyClickRoute(project, { clickTargets: [leverId] });
  expect(queued.mock.calls).toEqual([[leverId]]);
  expect(result).toMatchObject({
    status: "passed",
    cases: [{ route: { status: "passed", completed: 2, total: 2 } }],
  });
});

it.each([
  { clickTargets: [leverId, leverId] },
  { clickTargets: [gateId] },
  { clickTargets: ["missing-target"] },
])(
  "rejects click targets outside the unique route subset ($clickTargets)",
  async ({ clickTargets }) => {
    await expect(verifyClickRoute(undefined, { clickTargets })).rejects.toThrow(
      "Click targets must be distinct grid route targets.",
    );
  },
);

it.each([
  { id: "missing-target", status: "target-unavailable" },
  { id: gateId, status: "not-found" },
])("does not queue a click for a $status waypoint", async ({ id, status }) => {
  const project = clickableGridGate();
  if (id === gateId)
    project.game!.rules.push({
      id: "unreached-click",
      trigger: { type: "click", entityId: id },
      conditions: [],
      actions: [{ type: "win" }],
    });
  const queued = vi.spyOn(GameSession.prototype, "queueClick");
  const result = await verifyClickRoute(project, {
    targets: [id],
    clickTargets: [id],
  });
  expect(queued).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    status: "inconclusive",
    cases: [{ route: { status, completed: 0, total: 1 } }],
  });
});

it("does not queue a click from a spawn overlap when the player cannot move", async () => {
  const project = clickableGridGate();
  project.game!.rules.push({
    id: "close-spawn",
    trigger: { type: "start" },
    conditions: [],
    actions: [
      { type: "set_position", entityId: leverId, position: [0, 0.42, 0] },
      { type: "set_position", entityId: gateId, position: [1.5, 0.6, 0] },
    ],
  });
  const queued = vi.spyOn(GameSession.prototype, "queueClick");
  const result = await verifyClickRoute(project);
  expect(queued).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    status: "inconclusive",
    cases: [{ frames: 1, route: { status: "not-found", completed: 0 } }],
  });
});

it("does not count a blocked move's collision event as reaching a click target", async () => {
  const project = clickableGridGate();
  project.game!.rules = [
    {
      id: "raise-gate-to-contact-boundary",
      trigger: { type: "start" },
      conditions: [],
      // The gate just clears the player's collision height. The touch test
      // still includes it within tolerance before the first move is planned.
      actions: [
        {
          type: "set_position",
          entityId: gateId,
          position: [1.5, 1.440005, 0],
        },
      ],
    },
    {
      id: "lower-gate-as-player-moves",
      trigger: { type: "timer", seconds: 2 / 60, repeat: false },
      conditions: [],
      actions: [
        { type: "set_position", entityId: gateId, position: [1.5, 0.6, 0] },
      ],
    },
    {
      id: "record-blocked-step",
      trigger: { type: "collision", entityId: gateId },
      conditions: [],
      actions: [{ type: "add_score", amount: 7 }],
    },
    {
      id: "click-gate",
      trigger: { type: "click", entityId: gateId },
      conditions: [],
      actions: [{ type: "win" }],
    },
  ];
  const queued = vi.spyOn(GameSession.prototype, "queueClick");
  const result = await verifyClickRoute(project, {
    targets: [gateId],
    clickTargets: [gateId],
  });
  expect(queued).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    status: "inconclusive",
    cases: [
      {
        route: { status: "not-found", completed: 0, total: 1 },
        checks: expect.arrayContaining([{ type: "score", status: "passed" }]),
      },
    ],
  });
});

it("waits for route changes keyed by a click and settles after the final click", async () => {
  const project = clickableGridGate();
  const rules = project.game!.rules;
  const openGate = rules[1].actions.shift()!;
  const win = rules[2].actions.pop()!;
  rules[1].actions.push({
    type: "start_countdown",
    name: "open",
    seconds: 0.5,
  });
  rules[2].actions.push({
    type: "start_countdown",
    name: "finish",
    seconds: 0.2,
  });
  rules.push(
    {
      id: "delayed-open",
      trigger: { type: "countdown", name: "open" },
      conditions: [],
      actions: [openGate],
    },
    {
      id: "delayed-win",
      trigger: { type: "countdown", name: "finish" },
      conditions: [],
      actions: [win],
    },
  );
  const result = await verifyClickRoute(project, { settleFrames: 15 });
  expect(result).toMatchObject({
    status: "passed",
    cases: [{ route: { status: "passed", completed: 2, total: 2 } }],
  });
});

it.each([
  { mode: "hidden", action: { type: "set_visibility", visible: false } },
  { mode: "relocated", action: { type: "set_position", position: [8, 1, 8] } },
] as const)(
  "rejects a click witness when touch rules leave the target $mode before queueing",
  async ({ action }) => {
    const project = clickableGridGate();
    project.game!.rules[0].actions.push(
      gameProgramActionSchema.parse({ ...action, entityId: leverId }),
    );
    const queued = vi.spyOn(GameSession.prototype, "queueClick");
    const result = await verifyClickRoute(project);
    expect(queued).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: "inconclusive",
      cases: [
        { frames: 2, route: { status: "replay-incomplete", completed: 0 } },
      ],
    });
  },
);

it.each([
  { type: "set_visibility", entityId: leverId, visible: false },
  { type: "reset" },
  { type: "win" },
] as const)(
  "keeps a queued click unverified when $type intervenes in its delivery tick",
  async (action) => {
    const project = clickableGridGate();
    project.game!.rules.push({
      id: "interrupt-click",
      trigger: { type: "timer", seconds: 0.05, repeat: false },
      conditions: [],
      actions: [action],
    });
    const queued = vi.spyOn(GameSession.prototype, "queueClick");
    const result = await verifyClickRoute(project);
    expect(queued.mock.calls).toEqual([[leverId]]);
    expect(result).toMatchObject({
      status: "inconclusive",
      cases: [
        { frames: 3, route: { status: "replay-incomplete", completed: 0 } },
      ],
    });
  },
);

it.each(["win", "reset"] as const)(
  "does not click the last waypoint when its touch triggers %s",
  async (type) => {
    const project = clickableGridGate();
    project.game!.rules.push({
      id: "interrupt-at-exit",
      trigger: { type: "collision", entityId: exitId },
      conditions: [],
      actions: [{ type }],
    });
    const queued = vi.spyOn(GameSession.prototype, "queueClick");
    const result = await verifyClickRoute(project);
    expect(queued.mock.calls).toEqual([[leverId]]);
    expect(result).toMatchObject({
      status: type === "win" ? "failed" : "inconclusive",
      cases: [
        {
          route: {
            status: "replay-incomplete",
            completed: type === "win" ? 1 : 0,
          },
          checks: expect.arrayContaining([
            { type: "outcome", status: "inconclusive" },
          ]),
        },
      ],
    });
  },
);

it("does not complete a click waypoint whose click produces no runtime change", async () => {
  const project = clickableGridGate();
  project.game!.rules[1].actions = [];
  const result = await verifyClickRoute(project);
  expect(result).toMatchObject({
    status: "inconclusive",
    cases: [
      { frames: 3, route: { status: "replay-incomplete", completed: 0 } },
    ],
  });
});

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

function segmentsTotalling(frames: number) {
  return Array.from({ length: Math.ceil(frames / 180) }, (_, index) => ({
    frames: Math.min(180, frames - index * 180),
    held: ["up" as const],
  }));
}

it("lets one playtest or verification case spend the whole frame budget", () => {
  const atCap = segmentsTotalling(MAX_AUTHORING_PLAYTEST_FRAMES);
  const overCap = segmentsTotalling(MAX_AUTHORING_PLAYTEST_FRAMES + 1);
  expect(
    authoringPlaytestInputSchema.safeParse({ expected: "won", segments: atCap })
      .success,
  ).toBe(true);
  expect(
    authoringPlaytestInputSchema.safeParse({
      expected: "won",
      segments: overCap,
    }).success,
  ).toBe(false);
  const plan = (frames: number) =>
    gameVerificationPlanSchema.safeParse({
      version: 1,
      cases: [
        {
          id: "finish",
          segments: segmentsTotalling(frames),
          checks: [{ type: "outcome", outcome: "won" }],
        },
      ],
    }).success;
  expect(plan(MAX_VERIFICATION_FRAMES)).toBe(true);
  expect(plan(MAX_VERIFICATION_FRAMES + 1)).toBe(false);
});

it("rejects oversized input and honors an already cancelled run", async () => {
  const project = crystalGame();
  const controller = new AbortController();
  await expect(
    runAuthoringPlaytest(
      project,
      {
        expected: "won",
        segments: segmentsTotalling(MAX_AUTHORING_PLAYTEST_FRAMES + 180),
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
