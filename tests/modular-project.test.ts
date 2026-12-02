import { describe, expect, it } from "vitest";
import {
  applyOperation,
  blankProject,
  modelCommandSchemaForCapabilities,
  projectSchema,
  type Cursor,
  type Project,
} from "../src/lib/protocol";

const commands = modelCommandSchemaForCapabilities(false, true);

function operation(project: Project, cursor: Cursor, command: unknown) {
  return applyOperation(
    project,
    {
      version: 1,
      projectId: project.id,
      runId: cursor.runId,
      operationId: `operation-${cursor.sequence + 1}`,
      baseRevision: project.revision,
      sequence: cursor.sequence + 1,
      command: commands.parse(command),
    },
    cursor,
  );
}

const newCursor = (): Cursor => ({
  runId: "modular-world",
  sequence: 0,
  seen: new Set(),
});

const shield = { type: "health", id: "shield", version: 1, initial: 5, max: 5 };
const supply = {
  type: "inventory",
  id: "supply",
  version: 1,
  items: [{ id: "glass", initial: 0, capacity: 3 }],
};
const grantSupply = {
  id: "initial-supply",
  trigger: { type: "start" },
  actions: [
    {
      type: "inventory_change",
      moduleId: "supply",
      itemId: "glass",
      amount: 1,
    },
  ],
};

describe("modular authored projects", () => {
  it("edits one game module and rejects a stale edit from the current scene", () => {
    const setup = operation(blankProject(), newCursor(), {
      type: "set_game",
      game: { modules: [shield, supply], rules: [grantSupply] },
    });
    const patch = {
      type: "patch_game_module",
      moduleId: "shield",
      expectedRevision: 0,
      module: { ...shield, max: 8 },
    };
    const revised = operation(setup.project, setup.cursor, patch);

    expect(revised.project.game?.modules?.[0]).toMatchObject({
      id: "shield",
      max: 8,
      revision: 1,
    });
    expect(revised.project.game?.modules?.[1]).toBe(
      setup.project.game?.modules?.[1],
    );
    expect(revised.project.game?.rules).toBe(setup.project.game?.rules);
    expect(
      projectSchema.parse(JSON.parse(JSON.stringify(revised.project))).game,
    ).toEqual(revised.project.game);
    expect(() => operation(revised.project, revised.cursor, patch)).toThrow(
      expect.objectContaining({ detail: { reason: "stale-game-module" } }),
    );
  });

  it("persists feedback and composition through a palette-only edit", () => {
    const created = operation(blankProject(), newCursor(), {
      type: "set_environment",
      artDirection: {
        palette: { goal: "#ffc653", hazard: "#bc3828" },
        camera: "overview",
        feedback: { win: { tone: "success", color: "#ffc653" } },
      },
    });
    const styled = operation(created.project, created.cursor, {
      type: "set_environment",
      artDirection: { palette: { goal: "#3bedc3" } },
    });
    const saved = projectSchema.parse(
      JSON.parse(JSON.stringify(styled.project)),
    );

    expect(saved.environment.artDirection).toEqual({
      palette: { goal: "#3bedc3", hazard: "#bc3828" },
      camera: "overview",
      feedback: { win: { tone: "success", color: "#ffc653" } },
    });
    const quiet = operation(styled.project, styled.cursor, {
      type: "set_environment",
      artDirection: { feedback: { win: null } },
    });
    expect(quiet.project.environment.artDirection?.feedback).toBeUndefined();
    expect(quiet.project.environment.artDirection?.palette).toEqual(
      saved.environment.artDirection?.palette,
    );
  });
});
