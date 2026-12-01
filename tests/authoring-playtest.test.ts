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
  });
  expect(moved).toMatchObject({
    status: "passed",
    outcome: "won",
    collected: ["gem"],
    projectId: binding.projectId,
    revision: binding.revision,
    digest: binding.digest,
  });
  expect(moved.frames).toBeLessThan(60);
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
