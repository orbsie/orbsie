import { describe, expect, it } from "vitest";
import { runGameVerification } from "../src/lib/authoring-playtest";
import {
  createGameProgramState,
  editGameModule,
  gameProgramSchema,
  stepGameProgram,
} from "../src/lib/game-program";
import type { GameModuleCondition } from "../src/lib/game-modules";
import {
  missingGameVerificationCoverage,
  type GameVerificationCheck,
  type GameVerificationPlan,
} from "../src/lib/game-verification-plan";
import { blankProject, projectSchema } from "../src/lib/protocol";

const grid = { type: "grid", cellSize: 1, stepSeconds: 0.1, repeat: "press" };
const version = 1 as const;
const conditionCheck = (
  condition: GameModuleCondition,
): GameVerificationCheck => ({
  type: "module-state",
  condition,
});
const phase = (value: string): GameModuleCondition => ({
  operand: { type: "phase", moduleId: "route" },
  comparison: "eq",
  value,
});
const health = (value: number): GameModuleCondition => ({
  operand: { type: "health", moduleId: "shield" },
  comparison: "eq",
  value,
});
const inventory = (
  moduleId: string,
  itemId: string,
  value: number,
): GameModuleCondition => ({
  operand: { type: "inventory", moduleId, itemId },
  comparison: "eq",
  value,
});
const mark = (id: string, x: number, collect = false) => ({
  id,
  label: id,
  position: [x, 0.42, 0],
  scale: [0.35, 0.35, 0.35],
  stage: "ready",
  geometry: { kind: "crystal", detail: "refined" },
  ...(collect ? { behavior: { type: "collect" } } : {}),
});

function defenseProject() {
  return projectSchema.parse({
    ...blankProject(),
    revision: 12,
    entities: [mark("salvage", 1, true), mark("repair", 3)],
    game: {
      spawn: [0, 0.42, 0],
      controller: grid,
      modules: [
        {
          id: "stock",
          type: "inventory",
          version,
          items: [{ id: "cell", initial: 0, capacity: 3 }],
        },
        {
          id: "reserve",
          type: "inventory",
          version,
          items: [{ id: "cell", initial: 2, capacity: 2 }],
        },
        { id: "shield", type: "health", version, initial: 4, max: 4 },
      ],
      rules: [
        {
          id: "salvage",
          trigger: { type: "collect", entityId: "salvage" },
          actions: [
            {
              type: "inventory_change",
              moduleId: "stock",
              itemId: "cell",
              amount: 5,
            },
          ],
        },
        {
          id: "repair",
          trigger: { type: "click", entityId: "repair" },
          conditions: [{ ...inventory("stock", "cell", 2), comparison: "gte" }],
          actions: [
            {
              type: "inventory_change",
              moduleId: "stock",
              itemId: "cell",
              amount: -2,
            },
            { type: "heal", moduleId: "shield", amount: 4 },
            { type: "add_score", amount: 6 },
          ],
        },
        {
          id: "wave",
          trigger: { type: "timer", seconds: 0.3, repeat: true },
          actions: [{ type: "damage", moduleId: "shield", amount: 2 }],
        },
        {
          id: "breach",
          trigger: { type: "timer", seconds: 0.3, repeat: true },
          conditions: [health(0)],
          actions: [{ type: "lose" }],
        },
        {
          id: "victory",
          trigger: { type: "timer", seconds: 0.72 },
          conditions: [
            { ...health(0), comparison: "gt" },
            { operand: { type: "score" }, comparison: "eq", value: 6 },
          ],
          actions: [{ type: "win" }],
        },
      ],
    },
  });
}

function defensePlan(winningHealth = 2): GameVerificationPlan {
  return {
    version: 1,
    cases: [
      {
        id: "repair-before-breach",
        segments: [
          { frames: 1, held: ["right"] },
          { frames: 19, held: [] },
          { frames: 30, held: [], click: "repair" },
        ],
        checks: [
          { type: "input-response" },
          { type: "collect-after-input", entityId: "salvage" },
          conditionCheck(inventory("stock", "cell", 1)),
          conditionCheck(inventory("reserve", "cell", 2)),
          conditionCheck(health(winningHealth)),
          { type: "score", comparison: "eq", value: 6 },
          { type: "outcome", outcome: "won" },
          { type: "restart" },
        ],
      },
      {
        id: "without-resources",
        segments: [{ frames: 60, held: [], click: "repair" }],
        checks: [
          { type: "outcome", outcome: "lost" },
          conditionCheck(health(0)),
          conditionCheck(inventory("stock", "cell", 0)),
          { type: "score", comparison: "eq", value: 0 },
        ],
      },
    ],
  };
}

async function verify(
  project: ReturnType<typeof projectSchema.parse>,
  plan: GameVerificationPlan,
) {
  const result = await runGameVerification(
    project,
    plan,
    AbortSignal.timeout(3000),
  );
  expect(result.cases).toMatchObject(
    plan.cases.map(({ id, checks }) => ({
      id,
      checks: checks.map(({ type }) => ({ type, status: "passed" })),
    })),
  );
  expect(result.status).toBe("passed");
  return result;
}

describe("composable game modules", () => {
  it("plays the correct and wrong switch order, and restarts the puzzle", async () => {
    const project = projectSchema.parse({
      ...blankProject(),
      entities: [mark("amber", -1), mark("blue", 1), mark("door", 2)],
      game: {
        controller: grid,
        spawn: [0, 0.42, 0],
        modules: [
          {
            id: "route",
            type: "phases",
            version,
            phases: ["idle", "armed", "open"],
            initial: "idle",
          },
        ],
        rules: [
          {
            id: "armed",
            trigger: { type: "click", entityId: "amber" },
            conditions: [phase("idle")],
            actions: [
              { type: "set_phase", moduleId: "route", phaseId: "armed" },
              { type: "set_color", entityId: "amber", color: "#ffaa00" },
            ],
          },
          {
            id: "alarm",
            trigger: { type: "click", entityId: "blue" },
            conditions: [phase("idle")],
            actions: [{ type: "lose" }],
          },
          {
            id: "open",
            trigger: { type: "click", entityId: "blue" },
            conditions: [phase("armed")],
            actions: [
              { type: "set_phase", moduleId: "route", phaseId: "open" },
            ],
          },
          {
            id: "door",
            trigger: { type: "collision", entityId: "door" },
            conditions: [phase("open")],
            actions: [{ type: "win" }],
          },
        ],
      },
    });
    const plan: GameVerificationPlan = {
      version: 1,
      cases: [
        {
          id: "correct-order",
          segments: [
            { frames: 1, held: [], click: "amber" },
            { frames: 1, held: [], click: "blue" },
            { frames: 1, held: ["right"] },
            { frames: 8, held: [] },
            { frames: 1, held: ["right"] },
          ],
          checks: [
            conditionCheck(phase("open")),
            { type: "input-response" },
            { type: "outcome", outcome: "won" },
            { type: "restart" },
          ],
        },
        {
          id: "wrong-order",
          segments: [{ frames: 1, held: [], click: "blue" }],
          checks: [
            conditionCheck(phase("idle")),
            { type: "outcome", outcome: "lost" },
          ],
        },
      ],
    };
    expect(
      missingGameVerificationCoverage(
        project.game!,
        plan,
        "Build a switch puzzle.",
      ),
    ).toEqual([]);
    await verify(project, plan);
  });

  it("spends collected resources to survive waves and edits only the shield module", async () => {
    const project = defenseProject();
    const game = project.game!;
    const base = await verify(project, defensePlan());
    const edited = editGameModule(game, {
      moduleId: "shield",
      expectedRevision: 0,
      module: { id: "shield", type: "health", version, initial: 5, max: 5 },
    });
    expect(edited.rules).toBe(game.rules);
    expect(edited.variables).toBe(game.variables);
    expect(edited.modules![0]).toBe(game.modules![0]);
    expect(edited.modules![1]).toBe(game.modules![1]);
    expect(edited.modules![2]).toMatchObject({
      id: "shield",
      initial: 5,
      max: 5,
      revision: 1,
    });
    expect(game.modules![2]).toMatchObject({
      id: "shield",
      initial: 4,
      max: 4,
      revision: 0,
    });
    const reloaded = projectSchema.parse(
      JSON.parse(JSON.stringify({ ...project, game: edited, revision: 13 })),
    );
    const changed = await verify(reloaded, defensePlan(3));
    expect(changed.cases[0]).toEqual(base.cases[0]);
    expect(changed.cases[1].frames - base.cases[1].frames).toBe(18);
    expect(changed.cases[1].checks).toEqual(base.cases[1].checks);
    expect(changed.revision).toBe(13);
    expect(() =>
      editGameModule(edited, {
        moduleId: "shield",
        expectedRevision: 0,
        module: { id: "shield", type: "health", version, initial: 6, max: 6 },
      }),
    ).toThrow(expect.objectContaining({ reason: "stale" }));
  });

  it("recovers from the east hazard at the active checkpoint and loses on the west route", async () => {
    const checkpoint = (value: string): GameModuleCondition => ({
      operand: { type: "checkpoint", moduleId: "posts" },
      comparison: "eq",
      value,
    });
    const project = projectSchema.parse({
      ...blankProject(),
      entities: [
        mark("east-post", 1),
        mark("west-post", -1),
        mark("map", 1, true),
        mark("east-hazard", 2),
        mark("west-hazard", -2),
        mark("exit", 5),
      ],
      game: {
        controller: grid,
        spawn: [0, 0.42, 0],
        modules: [
          {
            id: "route",
            type: "phases",
            version,
            phases: ["start", "east", "west", "complete"],
            initial: "start",
          },
          {
            id: "posts",
            type: "checkpoints",
            version,
            checkpoints: [
              { id: "east", spawn: [5, 0.42, 0] },
              { id: "west", spawn: [-5, 0.42, 0] },
            ],
          },
          {
            id: "pack",
            type: "inventory",
            version,
            items: [{ id: "map", initial: 0, capacity: 1 }],
          },
          { id: "shield", type: "health", version, initial: 3, max: 3 },
        ],
        rules: [
          {
            id: "east",
            trigger: { type: "collision", entityId: "east-post" },
            conditions: [phase("start")],
            actions: [
              { type: "set_phase", moduleId: "route", phaseId: "east" },
              {
                type: "set_checkpoint",
                moduleId: "posts",
                checkpointId: "east",
              },
            ],
          },
          {
            id: "west",
            trigger: { type: "collision", entityId: "west-post" },
            conditions: [phase("start")],
            actions: [
              { type: "set_phase", moduleId: "route", phaseId: "west" },
              {
                type: "set_checkpoint",
                moduleId: "posts",
                checkpointId: "west",
              },
            ],
          },
          {
            id: "map",
            trigger: { type: "collect", entityId: "map" },
            actions: [
              {
                type: "inventory_change",
                moduleId: "pack",
                itemId: "map",
                amount: 1,
              },
              { type: "add_score", amount: 7 },
            ],
          },
          {
            id: "east-hazard",
            trigger: { type: "collision", entityId: "east-hazard" },
            conditions: [phase("east"), checkpoint("east")],
            actions: [
              { type: "damage", moduleId: "shield", amount: 2 },
              { type: "respawn_checkpoint", moduleId: "posts" },
            ],
          },
          {
            id: "west-hazard",
            trigger: { type: "collision", entityId: "west-hazard" },
            conditions: [phase("west")],
            actions: [{ type: "damage", moduleId: "shield", amount: 5 }],
          },
          {
            id: "west-loss",
            trigger: { type: "collision", entityId: "west-hazard" },
            conditions: [phase("west"), health(0)],
            actions: [{ type: "lose" }],
          },
          {
            id: "exit",
            trigger: { type: "collision", entityId: "exit" },
            conditions: [
              phase("east"),
              checkpoint("east"),
              inventory("pack", "map", 1),
              health(1),
            ],
            actions: [
              { type: "set_phase", moduleId: "route", phaseId: "complete" },
              { type: "win" },
            ],
          },
        ],
      },
    });
    const result = await verify(project, {
      version: 1,
      cases: [
        {
          id: "east-recovery",
          segments: [
            { frames: 1, held: ["right"] },
            { frames: 8, held: [] },
            { frames: 1, held: ["right"] },
            { frames: 2, held: [] },
          ],
          checks: [
            {
              type: "checkpoint-respawn",
              moduleId: "posts",
              checkpointId: "east",
              count: 1,
            },
            {
              type: "traverse",
              waypoints: [
                { type: "touch", entityId: "east-post" },
                { type: "touch", entityId: "east-hazard" },
                { type: "touch", entityId: "exit" },
              ],
            },
            { type: "collect-after-input", entityId: "map" },
            conditionCheck(phase("complete")),
            { type: "score", comparison: "eq", value: 7 },
            { type: "outcome", outcome: "won" },
            { type: "input-response" },
            { type: "restart" },
          ],
        },
        {
          id: "west-loss",
          segments: [
            { frames: 1, held: ["left"] },
            { frames: 8, held: [] },
            { frames: 1, held: ["left"] },
          ],
          checks: [
            conditionCheck(checkpoint("west")),
            conditionCheck(health(0)),
            {
              type: "checkpoint-respawn",
              moduleId: "posts",
              checkpointId: "west",
              count: 0,
            },
            { type: "outcome", outcome: "lost" },
            { type: "restart" },
          ],
        },
        {
          id: "derived-recovery",
          gridRoute: { targets: ["east-post", "east-hazard", "exit"] },
          checks: [
            {
              type: "checkpoint-respawn",
              moduleId: "posts",
              checkpointId: "east",
              count: 1,
            },
            { type: "outcome", outcome: "won" },
          ],
        },
      ],
    });
    expect(result.cases[2].route).toEqual({
      status: "passed",
      completed: 3,
      total: 3,
    });
  });

  it("rejects missing or incompatible module links and preserves the original on rejected edits", () => {
    const original = defenseProject().game!;
    const before = JSON.stringify(original);
    expect(() =>
      editGameModule(original, {
        moduleId: "stock",
        expectedRevision: 0,
        module: {
          id: "stock",
          type: "inventory",
          version,
          items: [{ id: "other", initial: 0, capacity: 1 }],
        },
      }),
    ).toThrow(/Unknown item cell/);
    expect(() =>
      editGameModule(original, {
        moduleId: "shield",
        expectedRevision: 0,
        module: {
          id: "shield",
          type: "phases",
          version,
          phases: ["idle"],
          initial: "idle",
        },
      }),
    ).toThrow(expect.objectContaining({ reason: "incompatible" }));
    expect(() =>
      editGameModule(original, {
        moduleId: "missing",
        expectedRevision: 0,
        module: { id: "missing", type: "health", version, initial: 3, max: 3 },
      }),
    ).toThrow(expect.objectContaining({ reason: "missing" }));
    expect(
      gameProgramSchema.safeParse({
        ...original,
        modules: [...original.modules!, original.modules![0]],
      }).success,
    ).toBe(false);
    expect(
      gameProgramSchema.safeParse({
        ...original,
        modules: original.modules!.slice(0, 2),
      }).success,
    ).toBe(false);
    expect(
      gameProgramSchema.safeParse({
        modules: [
          {
            id: "pack",
            version,
            type: "inventory",
            items: [{ id: "map", initial: 2, capacity: 1 }],
          },
        ],
      }).success,
    ).toBe(false);
    expect(JSON.stringify(original)).toBe(before);
  });

  it("handles one relocation per event and clears the pending checkpoint on full reset", () => {
    const program = gameProgramSchema.parse({
      modules: [
        {
          id: "posts",
          type: "checkpoints",
          version,
          initial: "first",
          checkpoints: [
            { id: "first", spawn: [1, 0.42, 0] },
            { id: "second", spawn: [2, 0.42, 0] },
          ],
        },
      ],
      rules: [
        {
          id: "multiple",
          trigger: { type: "input", action: "right" },
          actions: [
            { type: "respawn_checkpoint", moduleId: "posts" },
            {
              type: "set_checkpoint",
              moduleId: "posts",
              checkpointId: "second",
            },
            { type: "respawn_checkpoint", moduleId: "posts" },
          ],
        },
        {
          id: "full-reset",
          trigger: { type: "input", action: "down" },
          actions: [{ type: "reset" }],
        },
      ],
    });
    const initial = createGameProgramState(program);
    const changed = stepGameProgram(program, initial, {
      type: "input",
      action: "right",
    });
    expect(changed.checkpointRespawn).toEqual({
      moduleId: "posts",
      checkpointId: "second",
      spawn: [2, 0.42, 0],
    });
    expect(changed.modules?.posts).toEqual({
      type: "checkpoints",
      active: "second",
      respawns: { second: 1 },
    });
    const restored = stepGameProgram(program, changed, {
      type: "input",
      action: "down",
    });
    expect(restored).toEqual({ ...initial, resetCount: 1 });
  });
});
