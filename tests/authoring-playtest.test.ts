import { expect, it } from "vitest";
import { runAuthoringPlaytest } from "../src/lib/authoring-playtest";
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
