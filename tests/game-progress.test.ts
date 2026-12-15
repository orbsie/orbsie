import { describe, expect, it } from "vitest";
import {
  createPlayHud,
  deriveGameProgress,
  derivedObjective,
  gameProgressGoal,
  humanizeVariableName,
  lockedPortalHint,
  portalGateHint,
  portalGateOpen,
  portalGates,
  progressAnnouncement,
  progressResultDetail,
} from "../src/lib/game-progress";
import {
  gameProgramSchema,
  type GameProgram,
  type GameProgramState,
} from "../src/lib/game-program";
import {
  fixtureEntities,
  fixtureVariantCommands,
  modernFixtureEntities,
} from "../src/lib/fixtures";
import type { Command, Entity } from "../src/lib/protocol";

function fixtureGame(garden: boolean): GameProgram {
  const command = [...fixtureVariantCommands("modern", garden)].find(
    (candidate): candidate is Extract<Command, { type: "set_game" }> =>
      candidate.type === "set_game",
  );
  return gameProgramSchema.parse(command!.game);
}

const island = () => ({
  entities: modernFixtureEntities() as Entity[],
  game: fixtureGame(false),
});

/** The island with its portal rule's condition replaced. */
function islandWith(
  condition: unknown,
  variables = [{ name: "crystals", initial: 0 }],
) {
  const { entities, game } = island();
  return {
    entities,
    game: gameProgramSchema.parse({
      ...game,
      variables,
      rules: game.rules.map((rule) =>
        rule.id === "portal-win" ? { ...rule, conditions: [condition] } : rule,
      ),
    }),
  };
}

describe("game progress", () => {
  it("reads the modern island's crystals goal from its win rule", () => {
    const project = island();
    expect(deriveGameProgress(project, { variables: {} })).toEqual({
      current: 0,
      target: 5,
      remaining: 5,
      noun: "Crystals",
      complete: false,
      collects: true,
    });
    const progress = deriveGameProgress(project, {
      variables: { crystals: 2 },
    })!;
    expect(progress).toMatchObject({ current: 2, remaining: 3 });
    expect(progressAnnouncement(progress)).toBe("2 of 5 crystals collected");
    expect(lockedPortalHint(progress)).toBe(
      "Collect 3 more crystals to open the portal.",
    );
    const last = deriveGameProgress(project, { variables: { crystals: 4 } });
    expect(lockedPortalHint(last)).toBe(
      "Collect 1 more crystal to open the portal.",
    );
    const done = deriveGameProgress(project, { variables: { crystals: 5 } })!;
    expect(done.complete).toBe(true);
    expect(progressResultDetail(done, true)).toBe(
      "You collected all 5 crystals.",
    );
    expect(progressResultDetail(progress, false)).toBe(
      "You collected 2 of 5 crystals.",
    );
    expect(derivedObjective(project)).toBe(
      "Collect all 5 crystals, then reach the portal.",
    );
  });

  it("treats gt as one more than its literal and eq as the literal", () => {
    const gt = islandWith({
      operand: { type: "variable", name: "crystals" },
      comparison: "gt",
      value: 4,
    });
    expect(gameProgressGoal(gt)).toMatchObject({ target: 5 });
    expect(
      deriveGameProgress(gt, { variables: { crystals: 5 } }),
    ).toMatchObject({ complete: true });
    const eq = islandWith({
      operand: { type: "variable", name: "crystals" },
      comparison: "eq",
      value: 3,
    });
    expect(gameProgressGoal(eq)).toMatchObject({ target: 3 });
    expect(
      deriveGameProgress(eq, { variables: { crystals: 3 } }),
    ).toMatchObject({ current: 3, complete: true });
    // Past an exact target the win condition no longer passes.
    expect(
      deriveGameProgress(eq, { variables: { crystals: 4 } }),
    ).toMatchObject({ complete: false, remaining: 0 });
  });

  it("reads a score goal and names it after the collectibles", () => {
    const { entities, game } = island();
    const scored = {
      entities,
      game: gameProgramSchema.parse({
        ...game,
        variables: [],
        rules: game.rules.map((rule) => ({
          ...rule,
          actions: rule.actions.filter(
            (action) => action.type !== "add_variable",
          ),
          conditions:
            rule.id === "portal-win"
              ? [{ operand: { type: "score" }, comparison: "gte", value: 5 }]
              : rule.conditions,
        })),
      }),
    };
    expect(deriveGameProgress(scored, { score: 2 })).toMatchObject({
      current: 2,
      target: 5,
      noun: "Crystals",
      collects: true,
    });
    // A score raised by something other than collecting counts points.
    const timed = {
      ...scored,
      game: gameProgramSchema.parse({
        ...scored.game,
        rules: [
          ...scored.game.rules,
          {
            id: "tick",
            trigger: { type: "timer", seconds: 1, repeat: true },
            actions: [{ type: "add_score", amount: 1 }],
          },
        ],
      }),
    };
    const progress = deriveGameProgress(timed, { score: 3 })!;
    expect(progress).toMatchObject({ noun: "Points", collects: false });
    expect(progressAnnouncement(progress)).toBe("points: 3 of 5");
  });

  it("has no goal for the modern garden, whose game never wins", () => {
    const garden = {
      entities: modernFixtureEntities(true) as Entity[],
      game: fixtureGame(true),
    };
    expect(gameProgressGoal(garden)).toBeUndefined();
    expect(deriveGameProgress(garden, { score: 3 })).toBeUndefined();
    expect(derivedObjective(garden)).toBeUndefined();
  });

  it("keeps the legacy collect count", () => {
    const legacy = { entities: fixtureEntities() as Entity[] };
    const progress = deriveGameProgress(legacy, {
      collected: ["crystal-0", "crystal-3", "tree-0"],
    });
    expect(progress).toMatchObject({
      current: 2,
      target: 5,
      noun: "Crystals",
      collects: true,
    });
    expect(derivedObjective(legacy)).toBe(
      "Collect all 5 crystals, then reach the portal.",
    );
    const [gate] = portalGates(legacy);
    expect(gate).toEqual({ entityId: "portal" });
    expect(portalGateOpen(gate, legacy, { collected: ["crystal-0"] })).toBe(
      false,
    );
    expect(
      portalGateOpen(gate, legacy, {
        collected: [
          "crystal-0",
          "crystal-1",
          "crystal-2",
          "crystal-3",
          "crystal-4",
        ],
      }),
    ).toBe(true);
  });

  it("ignores huge, fractional, negative and non-counting literals", () => {
    for (const condition of [
      {
        operand: { type: "variable", name: "crystals" },
        comparison: "gte",
        value: 1000,
      },
      {
        operand: { type: "variable", name: "crystals" },
        comparison: "gte",
        value: 2.5,
      },
      {
        operand: { type: "variable", name: "crystals" },
        comparison: "gte",
        value: 0,
      },
      {
        operand: { type: "variable", name: "crystals" },
        comparison: "gte",
        value: -3,
      },
      {
        operand: { type: "variable", name: "crystals" },
        comparison: "lt",
        value: 5,
      },
      {
        operand: { type: "variable", name: "crystals" },
        comparison: "ne",
        value: 5,
      },
    ])
      expect(gameProgressGoal(islandWith(condition))).toBeUndefined();
    // A variable that starts at its target, or that nothing raises, is no goal.
    expect(
      gameProgressGoal(
        islandWith(
          {
            operand: { type: "variable", name: "crystals" },
            comparison: "gte",
            value: 5,
          },
          [{ name: "crystals", initial: 5 }],
        ),
      ),
    ).toBeUndefined();
    expect(
      gameProgressGoal(
        islandWith(
          {
            operand: { type: "variable", name: "lives" },
            comparison: "gte",
            value: 1,
          },
          [
            { name: "crystals", initial: 0 },
            { name: "lives", initial: 0 },
          ],
        ),
      ),
    ).toBeUndefined();
  });

  it("gates the island portal on its win rule's conditions", () => {
    const project = island();
    const [gate] = portalGates(project);
    expect(gate.entityId).toBe("portal");
    expect(gate.rule?.id).toBe("portal-win");
    expect(portalGateOpen(gate, project, { variables: { crystals: 4 } })).toBe(
      false,
    );
    expect(portalGateOpen(gate, project, { variables: { crystals: 5 } })).toBe(
      true,
    );
  });

  it("hints at what the gate itself still needs", () => {
    const project = island();
    const [gate] = portalGates(project);
    expect(portalGateHint(gate, project, { variables: { crystals: 2 } })).toBe(
      "Collect 3 more crystals to open the portal.",
    );
    // Locked on a key the goal does not count: the hint names the key.
    const keyed = (() => {
      const { entities, game } = island();
      return {
        entities,
        game: gameProgramSchema.parse({
          ...game,
          variables: [
            { name: "crystals", initial: 0 },
            { name: "keys", initial: 0 },
          ],
          rules: [
            ...game.rules.map((rule) =>
              rule.id === "portal-win"
                ? {
                    ...rule,
                    conditions: [
                      ...(rule.conditions ?? []),
                      {
                        operand: { type: "variable", name: "keys" },
                        comparison: "gte",
                        value: 1,
                      },
                    ],
                  }
                : rule,
            ),
            {
              id: "key",
              trigger: { type: "collect", entityId: "crystal-0" },
              conditions: [],
              actions: [{ type: "add_variable", name: "keys", amount: 1 }],
            },
          ],
        }),
      };
    })();
    const [keyGate] = portalGates(keyed);
    expect(gameProgressGoal(keyed)).toMatchObject({ noun: "Crystals" });
    expect(
      portalGateHint(keyGate, keyed, { variables: { crystals: 5, keys: 0 } }),
    ).toBe("Collect 1 more key to open the portal.");
    // An exact target already passed cannot be reached by collecting more.
    const eq = islandWith({
      operand: { type: "variable", name: "crystals" },
      comparison: "eq",
      value: 3,
    });
    const [eqGate] = portalGates(eq);
    expect(portalGateHint(eqGate, eq, { variables: { crystals: 4 } })).toBe(
      "The portal is still locked. Finish the goal to open it.",
    );
    expect(
      lockedPortalHint(deriveGameProgress(eq, { variables: { crystals: 4 } })),
    ).toBe("The portal is still locked. Finish the goal to open it.");
    // A condition with no count to reach gets the general hint.
    const fewer = islandWith({
      operand: { type: "variable", name: "crystals" },
      comparison: "lt",
      value: 2,
    });
    const [fewerGate] = portalGates(fewer);
    expect(
      portalGateHint(fewerGate, fewer, { variables: { crystals: 3 } }),
    ).toBe("The portal is still locked. Finish the goal to open it.");
    // Legacy portals wait for every collectible.
    const legacy = { entities: fixtureEntities() as Entity[] };
    const [legacyGate] = portalGates(legacy);
    expect(
      portalGateHint(legacyGate, legacy, {
        collected: ["crystal-0", "crystal-1"],
      }),
    ).toBe("Collect 3 more crystals to open the portal.");
  });

  it("names variables in sentence case", () => {
    expect(humanizeVariableName("crystals")).toBe("Crystals");
    expect(humanizeVariableName("goldCoins")).toBe("Gold coins");
    expect(humanizeVariableName("lost_keys_found")).toBe("Lost keys found");
    expect(humanizeVariableName("HTMLTags")).toBe("Html tags");
  });

  it("publishes only changed variables and keeps them while paused", () => {
    const hud = createPlayHud();
    let published = 0;
    hud.progress.subscribe(() => published++);
    const variables = { crystals: 1 };
    const state = {
      variables,
      score: 1,
      status: "playing",
      countdowns: {},
    } as unknown as GameProgramState;
    hud.update(state);
    hud.update({ ...state });
    expect(published).toBe(1);
    hud.update();
    expect(hud.progress.getState().variables).toBe(variables);
    hud.update({ ...state, variables: { crystals: 2 } });
    expect(published).toBe(2);
    expect(hud.progress.getState().variables).toEqual({ crystals: 2 });
  });
});
