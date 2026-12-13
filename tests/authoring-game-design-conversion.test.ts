import { describe, expect, it } from "vitest";
import {
  AuthoringContractConflictError,
  reconcileAuthoringPlan,
  type FollowupContractScope,
} from "../src/lib/authoring-contract-followup";
import {
  compileAuthoringPlan,
  type AuthoringPlan,
} from "../src/lib/authoring-plan";

const existingEntityIds = ["figurine", "display-base"];

const figureDesign = {
  purpose: "A static ceramic figurine on a display base",
  style: "Warm ivory ceramic with a hand-painted finish",
  scale: "One-metre display base",
  parts: ["Figurine", "Display base"],
  constraints: [
    "Preserve the original figurine silhouette",
    "Keep the parts editable",
  ],
};

const mazeDesign = {
  purpose: "A playable 3D maze game starring the figurine",
  style: "Neon arcade styling",
  scale: "Full-size arena",
  parts: ["Figurine", "Maze walls", "Collectibles", "Exit gate"],
  controls: ["Arrow keys move the player", "Restart resets the round"],
  objective: "Collect the tokens and reach the exit gate",
  constraints: [
    "Keep the parts editable",
    "The exit stays locked until all tokens are collected",
  ],
};

function figurePlan(intent: "object" | "world" = "object") {
  return compileAuthoringPlan(
    {
      type: "authoring_plan",
      version: 1,
      intent,
      design: figureDesign,
      requirements: [
        { id: "figure", kind: "ready-entities", targets: existingEntityIds },
      ],
      steps: [
        {
          id: "display",
          summary: "Build the editable figure and base",
          targets: existingEntityIds,
          dependsOn: [],
          requirements: ["figure"],
        },
      ],
    },
    existingEntityIds,
  );
}

function gamePlan() {
  return compileAuthoringPlan(
    {
      type: "authoring_plan",
      version: 1,
      intent: "game",
      design: mazeDesign,
      requirements: [
        {
          id: "retained-figure",
          kind: "ready-entities",
          targets: existingEntityIds,
        },
        {
          id: "finish-maze",
          kind: "gameplay",
          summary: "Collect the tokens and reach the exit gate",
          playtest: {
            expected: "won",
            segments: [{ frames: 20, held: ["right"] }],
          },
        },
      ],
      steps: [
        {
          id: "retain-display",
          summary: "Reuse the original figurine and base",
          targets: existingEntityIds,
          dependsOn: [],
          requirements: ["retained-figure"],
        },
        {
          id: "maze",
          summary: "Build and test a playable maze",
          targets: ["maze-walls", "tokens", "exit-gate"],
          dependsOn: ["retain-display"],
          requirements: ["finish-maze"],
        },
      ],
    },
    existingEntityIds,
  );
}

function reconcile(
  prior: AuthoringPlan,
  proposed: AuthoringPlan,
  scope: FollowupContractScope = { kind: "project" },
) {
  return reconcileAuthoringPlan({ prior, proposed, scope, existingEntityIds })!;
}

describe("authoring design when converting to a game", () => {
  it.each(["object", "world"] as const)(
    "adds the maze gameplay to the saved %s design and retains its original obligations",
    (intent) => {
      const prior = figurePlan(intent);
      const proposed = gamePlan();
      const result = reconcile(prior, proposed);
      expect(result.intent).toBe("game");
      expect(result.design).toEqual({
        ...mazeDesign,
        style: figureDesign.style,
        scale: figureDesign.scale,
        parts: [
          "Figurine",
          "Display base",
          "Maze walls",
          "Collectibles",
          "Exit gate",
        ],
        constraints: [
          "Preserve the original figurine silhouette",
          "Keep the parts editable",
          "The exit stays locked until all tokens are collected",
        ],
      });
      expect(result.requirements).toEqual([
        prior.requirements[0],
        proposed.requirements[1],
      ]);
      expect(result.steps).toEqual([
        prior.steps[0],
        { ...proposed.steps[1], dependsOn: ["display"] },
      ]);
      expect(prior.design).toEqual(figureDesign);
      expect(proposed.design).toEqual(mazeDesign);
    },
  );

  it("keeps the saved design for a selected edit and for later project game follow-ups", () => {
    const prior = figurePlan();
    const proposed = gamePlan();
    expect(
      reconcile(prior, proposed, {
        kind: "selected",
        intent: "general",
        entityIds: new Set(["figurine"]),
      }),
    ).toEqual(prior);
    const game = reconcile(prior, proposed);
    expect(
      reconcile(game, {
        ...proposed,
        design: {
          purpose: "A different game",
          style: "Other",
          objective: "A different goal",
        },
      }).design,
    ).toEqual(game.design);
    expect(reconcile(prior, proposed, { kind: "redesign" }).design).toEqual(
      mazeDesign,
    );
  });

  it("preserves the saved design if the game proposal omits design details", () => {
    const { design: _design, ...proposal } = gamePlan();
    expect(reconcile(figurePlan(), proposal).design).toEqual(figureDesign);
  });

  it.each([
    { field: "parts", limit: 12 },
    { field: "constraints", limit: 8 },
  ] as const)(
    "rejects an over-budget $field merge without dropping existing entries",
    ({ field, limit }) => {
      const plan = figurePlan();
      const prior = {
        ...plan,
        design: {
          ...figureDesign,
          [field]: Array.from(
            { length: limit },
            (_, index) => `Saved entry ${index + 1}`,
          ),
        },
      };
      const snapshot = structuredClone(prior);
      expect(() => reconcile(prior, gamePlan())).toThrow(
        AuthoringContractConflictError,
      );
      expect(prior).toEqual(snapshot);
    },
  );
});
