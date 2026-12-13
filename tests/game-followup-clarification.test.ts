import { describe, expect, it } from "vitest";
import {
  assertAuthoringEditCommand,
  assertAuthoringEditResult,
  deriveAuthoringEditScope,
} from "../src/lib/authoring-edit-scope";
import { needsGameplayVerification } from "../src/lib/authoring-game-intent";
import { compileAuthoringPlan } from "../src/lib/authoring-plan";
import { reconcileAuthoringPlan } from "../src/lib/authoring-contract-followup";
import {
  applyOperation,
  blankProject,
  commandSchema,
  type Cursor,
  type Project,
} from "../src/lib/protocol";

const initialPrompt = "build pacman in 3d";
const followup = "I mean a full pacman game";
const ids = ["goldenPacMan", "pellet-1", "pellet-2", "pellet-3"];
const scaffold = [
  {
    type: "build_grid_layout",
    id: "maze",
    label: "Maze",
    origin: [0, 0, 0],
    cellSize: 1,
    rows: ["###", "#.#", "###"],
    tiles: [
      {
        key: "#",
        label: "Wall",
        color: "#224488",
        shape: "box",
        behavior: "solid",
        height: 1,
      },
    ],
  },
  {
    type: "set_geometry",
    id: "goldenPacMan",
    geometry: {
      kind: "custom",
      parts: [
        {
          shape: "sphere",
          position: [0, 0, 0],
          scale: [0.5, 0.5, 0.5],
          color: "#ffd000",
        },
      ],
    },
  },
  ...["Pinky", "Blinky"].flatMap((id, index) => [
    {
      type: "reserve_entity",
      entity: { id, label: id, position: [index + 3, 0, 0] },
    },
    { type: "set_geometry", id, geometry: { kind: "mushroom" } },
  ]),
].map((record) => commandSchema.parse(record));

function transaction(start: Project, prompt: string, selected?: string) {
  const scope = deriveAuthoringEditScope(prompt, selected, start);
  let cursor: Cursor = { runId: "fixture", sequence: 0, seen: new Set() };
  let working = start;
  return {
    scope,
    project: () => working,
    apply(raw: unknown) {
      const command = commandSchema.parse(raw);
      assertAuthoringEditCommand(scope, working, command);
      const next = applyOperation(
        working,
        {
          version: 1,
          projectId: working.id,
          runId: cursor.runId,
          operationId: String(cursor.sequence + 1),
          sequence: cursor.sequence + 1,
          baseRevision: working.revision,
          command,
        },
        cursor,
      );
      assertAuthoringEditResult(scope, next.project, {
        final: command.type === "commit_revision",
      });
      ({ project: working, cursor } = next);
    },
  };
}

function initialModel() {
  const run = transaction(blankProject(), initialPrompt);
  expect(run.scope).toMatchObject({ kind: "project", intent: "general" });
  for (const [index, id] of ids.entries()) {
    run.apply({
      type: "reserve_entity",
      entity: {
        id,
        label: index === 0 ? "Golden Pac-Man" : `Pellet ${index}`,
        position: [index, 0, 0],
      },
    });
    run.apply({ type: "set_geometry", id, geometry: { kind: "crystal" } });
  }
  run.apply({ type: "commit_revision", message: "Object scene saved." });
  return run.project();
}

describe("model-to-game clarification", () => {
  it.each([undefined, "goldenPacMan"])(
    "applies the maze, replacement geometry and game rules with selection %s",
    (selected) => {
      const start = initialModel();
      const run = transaction(start, followup, selected);
      expect(run.scope).toMatchObject({ kind: "project", intent: "general" });
      expect(run.scope).not.toHaveProperty("redesign");
      for (const record of scaffold) run.apply(record);
      expect(run.project().entities.map(({ id }) => id)).toEqual(
        expect.arrayContaining([...ids, "Pinky", "Blinky"]),
      );
      run.apply({
        type: "set_game",
        game: {
          rules: [
            {
              id: "finish",
              trigger: { type: "collision", entityId: "pellet-1" },
              actions: [{ type: "win" }],
            },
          ],
        },
      });
      expect(run.project().game).toBeDefined();
      run.apply({ type: "commit_revision", message: "Game scaffold saved." });
    },
  );

  it.each([
    "Make this wider",
    "I mean a full pacman game?",
    "I mean a full pacman game model",
  ])("retains selection for %s", (prompt) => {
    const start = initialModel();
    const run = transaction(start, prompt, "goldenPacMan");
    expect(run.scope).toMatchObject({
      kind: "selected",
      targetId: "goldenPacMan",
    });
    expect(() => run.apply(scaffold[0])).toThrow(
      "This selected edit tried to change a game or layout outside the selection.",
    );
    expect(() => run.apply(scaffold[2])).toThrow(
      "New parts must belong to the selected model.",
    );
    expect(run.project()).toEqual(start);
  });

  it("requires gameplay verification for a full-game clarification even when the response is scenery only", () => {
    const model = initialModel();
    expect(
      needsGameplayVerification(
        initialPrompt,
        blankProject(),
        model,
        false,
        false,
        false,
      ),
    ).toBe(false);
    expect(
      needsGameplayVerification(followup, model, model, false, false, false),
    ).toBe(true);
    expect(
      needsGameplayVerification(
        "I meant an actual 3D maze game.",
        model,
        model,
        false,
        false,
        false,
      ),
    ).toBe(true);
    expect(
      needsGameplayVerification(
        "I mean a full pacman game model",
        model,
        model,
        false,
        false,
        false,
      ),
    ).toBe(false);
  });

  it("adds the game proof while retaining the original object contract", () => {
    const prior = compileAuthoringPlan(
      {
        type: "authoring_plan",
        version: 1,
        intent: "object",
        design: {
          purpose: "Editable character and props",
          style: "Warm yellow",
        },
        requirements: [{ id: "pieces", kind: "ready-entities", targets: ids }],
        steps: [
          {
            id: "build",
            summary: "Build the parts",
            targets: ids,
            dependsOn: [],
            requirements: ["pieces"],
          },
        ],
      },
      [],
    );
    const proposed = compileAuthoringPlan(
      {
        type: "authoring_plan",
        version: 1,
        intent: "game",
        requirements: [
          {
            id: "win",
            kind: "gameplay",
            summary: "Finish a round",
            playtest: {
              expected: "won",
              segments: [{ frames: 20, held: ["right"] }],
            },
          },
        ],
        steps: [
          {
            id: "round",
            summary: "Build a playable round",
            targets: [],
            dependsOn: [],
            requirements: ["win"],
          },
        ],
      },
      ids,
    );
    const start = initialModel();
    expect(deriveAuthoringEditScope(followup, undefined, start).kind).toBe(
      "project",
    );
    expect(
      reconcileAuthoringPlan({
        proposed,
        scope: { kind: "project" },
        existingEntityIds: ids,
      }),
    ).toEqual(proposed);
    expect(
      reconcileAuthoringPlan({
        prior,
        proposed,
        scope: { kind: "project" },
        existingEntityIds: ids,
      }),
    ).toEqual({
      ...prior,
      intent: "game",
      requirements: [...prior.requirements, ...proposed.requirements],
      steps: [...prior.steps, ...proposed.steps],
    });
    expect(
      reconcileAuthoringPlan({
        prior,
        proposed,
        scope: {
          kind: "selected",
          intent: "geometry",
          entityIds: new Set(["goldenPacMan"]),
        },
        existingEntityIds: ids,
      }),
    ).toEqual(prior);
  });
});
