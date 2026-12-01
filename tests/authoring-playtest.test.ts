import { expect, it } from "vitest";
import {
  runAuthoringPlaytest,
  runGameVerification,
} from "../src/lib/authoring-playtest";
import type { GameVerificationPlan } from "../src/lib/game-verification-plan";
import { blankProject, projectSchema } from "../src/lib/protocol";
import { createSceneBinding } from "../src/lib/scene-binding";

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
            { type: "traverse", waypoints: [{ type: "touch", entityId: "gem" }] },
            { type: "outcome", outcome: "won" },
            { type: "traverse", waypoints: [{ type: "land", entityId: "gem" }] },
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
