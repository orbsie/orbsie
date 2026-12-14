import { describe, expect, it } from "vitest";
import { gameProgramSchema } from "../src/lib/game-program";
import { decodeStrictSceneCommand } from "../src/lib/server/strict-scene-schema";
import {
  applyOperation,
  blankProject,
  committed,
  commandSchema,
  projectSchema,
  type Command,
  type Cursor,
  type Project,
} from "../src/lib/protocol";

const game = gameProgramSchema.parse({
  rules: [
    {
      id: "click_goal",
      trigger: { type: "click", entityId: "goal" },
      actions: [{ type: "win" }],
    },
  ],
});
const grid = {
  type: "grid",
  cellSize: 1.6,
  stepSeconds: 0.18,
  repeat: "press",
} as const;

it("keeps a grid controller in committed projects and bounds its settings", () => {
  const initial = world();
  const result = apply(initial, {
    type: "set_game",
    game: { ...game, controller: grid },
  });
  expect(projectSchema.parse(result).game?.controller).toEqual(grid);
  expect(
    gameProgramSchema.safeParse({ controller: { ...grid, cellSize: 0.01 } })
      .success,
  ).toBe(false);
  expect(
    gameProgramSchema.safeParse({ controller: { ...grid, stepSeconds: 0 } })
      .success,
  ).toBe(false);
  expect(gameProgramSchema.parse({}).controller).toBeUndefined();
});

it("decodes grid settings and accepts older strict game commands", () => {
  const strictGame = { spawn: { present: false }, variables: [], rules: [] };
  expect(
    decodeStrictSceneCommand({ type: "set_game", game: strictGame }),
  ).toEqual({ type: "set_game", game: { variables: [], rules: [] } });
  expect(
    decodeStrictSceneCommand({
      type: "set_game",
      game: {
        ...strictGame,
        controller: { present: true, value: grid },
      },
    }),
  ).toEqual({
    type: "set_game",
    game: { variables: [], rules: [], controller: grid },
  });
});

it("keeps a planet controller through strict provider input and saved project reload", () => {
  const planet = { type: "planet" as const, center: [10, -2, 8], radius: 4 };
  const decoded = decodeStrictSceneCommand({
    type: "set_game",
    game: {
      spawn: { present: false },
      controller: { present: true, value: planet },
      variables: [],
      rules: [],
    },
  });
  expect(decoded).toEqual({
    type: "set_game",
    game: { variables: [], rules: [], controller: planet },
  });
  const saved = committed(apply(world(), commandSchema.parse(decoded)));
  expect(
    projectSchema.parse(JSON.parse(JSON.stringify(saved))).game?.controller,
  ).toEqual(planet);
});

it("keeps keyframe tracks through strict provider input, commit, and reload", () => {
  const animation = {
    type: "animate_transform",
    entityId: "goal",
    channel: "scale",
    mode: "ping-pong",
    keyframes: [
      { seconds: 0, value: [1, 1, 1], easing: "ease-in-out" },
      { seconds: 1, value: [1.2, 1.2, 1.2], easing: "linear" },
    ],
  };
  const animatedGame = gameProgramSchema.parse({
    variables: [],
    rules: [
      {
        id: "pulse",
        trigger: { type: "start" },
        conditions: [],
        actions: [animation],
      },
    ],
  });
  const command = { type: "set_game", game: animatedGame } as const;
  expect(
    decodeStrictSceneCommand({
      ...command,
      game: {
        ...animatedGame,
        spawn: { present: false },
        controller: { present: false },
      },
    }),
  ).toEqual(command);
  const saved = committed(apply(world(), command));
  expect(projectSchema.parse(JSON.parse(JSON.stringify(saved))).game).toEqual(
    animatedGame,
  );
});

it("installs a resolved grid spawn without replacing rules or requiring a new save format", () => {
  const layout = apply(world(), {
    type: "build_grid_layout",
    id: "workshop",
    label: "Workshop",
    origin: [10, 2, -10],
    cellSize: grid.cellSize,
    rows: ["###", "#.#", "###"],
    tiles: [
      {
        key: "#",
        label: "Wall",
        color: "#8b9eb4",
        shape: "box",
        behavior: "solid",
        height: 1,
        merge: true,
      },
    ],
  });
  const placed = {
    type: "set_grid_spawn",
    groupId: "workshop",
    row: 1,
    column: 1,
  } as const;
  expect(() => apply(layout, placed)).toThrow(
    expect.objectContaining({
      detail: { reason: "grid-spawn-controller-required" },
    }),
  );
  const withRules = apply(layout, {
    type: "set_game",
    game: { ...game, controller: grid },
  });
  const result = apply(withRules, placed);
  expect(result.revision).toBe(withRules.revision + 1);
  expect(result.game).toMatchObject({
    ...game,
    controller: grid,
    spawn: [11.6, 2.42, -8.4],
  });
  expect(result.entities).toBe(withRules.entities);
  expect(
    projectSchema.parse(JSON.parse(JSON.stringify(result))).game?.spawn,
  ).toEqual([11.6, 2.42, -8.4]);
  expect(
    decodeStrictSceneCommand({ ...placed, elevation: { present: false } }),
  ).toEqual(placed);
});

function world(): Project {
  return projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: "goal",
        label: "Goal",
        position: [0, 0, 0],
        stage: "ready",
        geometry: { kind: "crystal" },
      },
    ],
  });
}
function apply(project: Project, command: Command) {
  const cursor: Cursor = { runId: "game", sequence: 0, seen: new Set() };
  return applyOperation(
    project,
    {
      version: 1,
      projectId: project.id,
      runId: "game",
      operationId: "one",
      sequence: 1,
      baseRevision: project.revision,
      command,
    },
    cursor,
  ).project;
}
describe("game program project integration", () => {
  it("preserves programs through JSON and committed snapshots", () => {
    const project = apply(world(), { type: "set_game", game });
    expect(
      projectSchema.parse(JSON.parse(JSON.stringify(project))).game,
    ).toEqual(game);
    expect(committed(project).game).toEqual(game);
    expect(project.revision).toBe(1);
  });
  it("rejects unknown references on imported projects and commands", () => {
    expect(() => apply(blankProject(), { type: "set_game", game })).toThrow(
      "Unknown game-program entity",
    );
    expect(projectSchema.safeParse({ ...blankProject(), game }).success).toBe(
      false,
    );
  });
  it("requires completed targets before installing a program", () => {
    const project = world();
    project.entities[0].stage = "seed";
    expect(() => apply(project, { type: "set_game", game })).toThrow(
      "Unknown game-program entity",
    );
  });
  it("rejects referenced entity removal until rules are removed", () => {
    const project = apply(world(), { type: "set_game", game });
    expect(() => apply(project, { type: "remove_entity", id: "goal" })).toThrow(
      "Unknown game-program entity",
    );
    const cleared = apply(project, { type: "set_game", game: null });
    expect(cleared.game).toBeUndefined();
    expect(
      apply(cleared, { type: "remove_entity", id: "goal" }).entities,
    ).toEqual([]);
    expect(project.entities).toHaveLength(1);
  });
  it("retains baseline geometry during rebuild and refuses broken checkpoints", () => {
    const baseline = apply(world(), { type: "set_game", game });
    const rebuilding = structuredClone(baseline);
    rebuilding.entities[0].stage = "seed";
    expect(committed(rebuilding, baseline).entities).toEqual(baseline.entities);
    expect(() => committed(rebuilding)).toThrow("Unknown game-program entity");
  });
  it("preserves newly built rule targets when a later coarse update is rejected", () => {
    const project = apply(world(), { type: "set_game", game });
    const snapshot = structuredClone(project);
    expect(() =>
      apply(project, {
        type: "set_geometry",
        id: "goal",
        geometry: { kind: "tree", detail: "coarse" },
      }),
    ).toThrow("require refined geometry");
    expect(project).toEqual(snapshot);
    expect(committed(project, blankProject())).toEqual(project);
    const refined = apply(project, {
      type: "set_geometry",
      id: "goal",
      geometry: { kind: "tree", detail: "refined" },
    });
    expect(refined.entities[0].geometry?.kind).toBe("tree");
    expect(committed(refined).game).toEqual(game);
    const coarseImport = structuredClone(project);
    coarseImport.entities[0].stage = "coarse";
    expect(projectSchema.safeParse(coarseImport).success).toBe(false);
  });
  it("keeps legacy projects valid without a program", () => {
    expect(committed(world()).game).toBeUndefined();
  });
});
