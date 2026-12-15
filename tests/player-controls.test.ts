import { describe, expect, it } from "vitest";
import {
  collectibleNoun,
  playerControlsHelp,
  playerSpaceControl,
} from "../src/lib/player-controls";
import type { GameProgram } from "../src/lib/game-program";
import type { Project } from "../src/lib/protocol";

const movement = "W A S D / Arrow keys to move · Space to jump";

function project(
  overrides: Partial<Pick<Project, "entities" | "game">> = {},
): Pick<Project, "entities" | "game"> {
  return { entities: [], game: undefined, ...overrides };
}

function game(trigger: GameProgram["rules"][number]["trigger"]): GameProgram {
  return {
    variables: [],
    rules: [{ id: "rule", trigger, conditions: [], actions: [] }],
  };
}

describe("standalone player controls help", () => {
  it("labels grid movement and reserves Space for a declared action", () => {
    const grid = {
      type: "grid",
      cellSize: 1,
      stepSeconds: 0.2,
      repeat: "press",
    } as const;
    const maze = project({
      game: { ...game({ type: "input", action: "right" }), controller: grid },
    });
    expect(playerSpaceControl(maze)).toBeUndefined();
    expect(playerControlsHelp(maze)).toBe("W A S D / Arrow keys to step");
    const puzzle = project({
      game: {
        ...game({ type: "input", action: "jump" }),
        controller: { ...grid, repeat: "hold" },
      },
    });
    expect(playerSpaceControl(puzzle)).toBe("Action");
    expect(playerControlsHelp(puzzle, true)).toBe(
      "Hold an arrow to keep moving · Tap Action",
    );
  });

  it("keeps the legacy bloom instruction when bloom behavior is enabled", () => {
    expect(
      playerControlsHelp(
        project({
          entities: [
            {
              id: "flower",
              label: "Flower",
              position: [0, 0, 0],
              scale: [1, 1, 1],
              color: "#ffffff",
              stage: "ready",
              behavior: { type: "bloom" },
            } as Project["entities"][number],
          ],
        }),
      ),
    ).toBe(`${movement} · Click flowers to bloom`);
  });

  it("does not promise bloom clicks for a program-driven world", () => {
    expect(
      playerControlsHelp(
        project({ game: game({ type: "input", action: "right" }) }),
      ),
    ).toBe(movement);
  });

  it("describes declared game clicks without exposing model labels", () => {
    expect(
      playerControlsHelp(
        project({
          game: game({ type: "click", entityId: "model-supplied-id" }),
        }),
      ),
    ).toBe(`${movement} · Click objects to interact`);
  });

  it("does not add object instructions when no object interaction is enabled", () => {
    expect(playerControlsHelp(project())).toBe(movement);
  });

  it("uses touch-specific movement help when touch controls are visible", () => {
    expect(playerControlsHelp(project(), true)).toBe(
      "Use the controls below to move and jump",
    );
    expect(
      playerControlsHelp(
        project({ game: game({ type: "click", entityId: "target" }) }),
        true,
      ),
    ).toBe("Use the controls below to move and jump · Tap objects to interact");
  });
});

describe("collectible noun", () => {
  const collect = (label: string, stage: "ready" | "seed" = "ready") =>
    ({
      label,
      stage,
      behavior: { type: "collect" },
    }) as Pick<Project["entities"][number], "label" | "stage" | "behavior">;

  it("names collectibles after a shared label noun", () => {
    expect(
      collectibleNoun([
        collect("Glowing crystal 1"),
        collect("Crystal 2"),
        { label: "Tree", stage: "ready", behavior: { type: "static" } },
      ]),
    ).toEqual({ one: "crystal", many: "crystals" });
    expect(collectibleNoun([collect("Gold coins")])).toEqual({
      one: "coin",
      many: "coins",
    });
    expect(collectibleNoun([collect("Berry"), collect("Wild berry")])).toEqual(
      { one: "berry", many: "berries" },
    );
    expect(collectibleNoun([collect("Peach")])).toEqual({
      one: "peach",
      many: "peaches",
    });
  });

  it("falls back to a neutral word for mixed or unusable labels", () => {
    expect(collectibleNoun([collect("Gem"), collect("Star")])).toEqual({
      one: "treasure",
      many: "treasures",
    });
    expect(collectibleNoun([collect("42")])).toEqual({
      one: "treasure",
      many: "treasures",
    });
    expect(collectibleNoun([])).toEqual({ one: "treasure", many: "treasures" });
    // Unfinished collectibles do not name the goal yet.
    expect(collectibleNoun([collect("Gem", "seed")]).one).toBe("treasure");
  });
});
