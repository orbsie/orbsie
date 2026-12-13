import { z } from "zod";
import { GAME_MODULE_LIMITS, type GameModule } from "./game-modules";
import {
  GAME_PROGRAM_LIMITS,
  gameProgramSchema,
  steerEntityActionSchema,
  validateGameProgramReferences,
  type GameProgram,
  type GameProgramAction,
  type GameProgramCondition,
  type GameProgramRule,
  type GameProgramTrigger,
} from "./game-program";

const recipeId = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,11}$/);
const localId = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,13}$/);
const entityId = z.string().regex(/^[\w-]{1,80}$/);
const spawn = gameProgramSchema.shape.spawn;
const position = spawn.unwrap();
const requirementList = z
  .array(localId)
  .max(GAME_PROGRAM_LIMITS.maxConditionsPerRule);
const patrol = z.strictObject({
  points: z.array(position).min(2).max(GAME_PROGRAM_LIMITS.maxPathPoints),
  duration: z.number().min(0.05).max(GAME_PROGRAM_LIMITS.maxTimerSeconds),
});

const signalFields = { id: localId, entityId };
const signal = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("collect"), ...signalFields }),
  z.strictObject({
    type: z.literal("switch"),
    ...signalFields,
    via: z.enum(["touch", "click"]),
    requires: requirementList
      .max(GAME_PROGRAM_LIMITS.maxConditionsPerRule - 1)
      .optional(),
    activeColor: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional(),
  }),
]);
const opponentFields = {
  id: localId,
  entityId,
  patrol,
  onContact: z.enum(["lose", "respawn"]),
};
const opponent = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("patrol"), ...opponentFields }),
  z.strictObject({
    type: z.literal("pursuit"),
    ...opponentFields,
    after: localId,
    pursuit: steerEntityActionSchema
      .pick({ speed: true, radius: true, range: true })
      .extend({
        seconds: z
          .number()
          .min(0.05)
          .max(GAME_PROGRAM_LIMITS.maxTimerSeconds)
          .optional(),
      }),
  }),
]);

export const gameSystemRecipeSchema = z
  .strictObject({
    id: recipeId,
    instructions: gameProgramSchema.shape.instructions,
    spawn,
    controller: gameProgramSchema.shape.controller,
    signals: z
      .array(signal)
      .max(GAME_MODULE_LIMITS.maxEntriesPerModule)
      .default([]),
    blockers: z
      .array(
        z.strictObject({
          id: localId,
          entityId,
          requires: requirementList.min(1),
        }),
      )
      .max(8)
      .default([]),
    checkpoints: z
      .strictObject({
        initial: localId,
        points: z
          .array(
            z.strictObject({
              id: localId,
              entityId: entityId.optional(),
              spawn: position,
            }),
          )
          .min(1)
          .max(GAME_MODULE_LIMITS.maxEntriesPerModule),
        hazards: z.array(z.strictObject(signalFields)).max(8).default([]),
      })
      .optional(),
    opponents: z
      .array(opponent)
      .max(GAME_PROGRAM_LIMITS.maxSteeringActors)
      .default([]),
    exit: z.strictObject({ entityId, requires: requirementList.default([]) }),
  })
  .superRefine((recipe, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    const points = recipe.checkpoints?.points ?? [];
    const hazards = recipe.checkpoints?.hazards ?? [];
    const boundEntities = new Set<string>();
    const bind = (id: string, path: (string | number)[]) => {
      if (boundEntities.has(id))
        issue(path, `Entity ${id} already has a recipe role.`);
      boundEntities.add(id);
    };
    const uniqueIds = (entries: readonly { id: string }[], path: string[]) => {
      const ids = new Set<string>();
      for (const [index, { id }] of entries.entries()) {
        if (ids.has(id))
          issue([...path, index, "id"], `Duplicate recipe ID: ${id}`);
        ids.add(id);
      }
      return ids;
    };
    const signalIds = uniqueIds(recipe.signals, ["signals"]);
    uniqueIds(recipe.blockers, ["blockers"]);
    uniqueIds(recipe.opponents, ["opponents"]);
    const pointIds = uniqueIds(points, ["checkpoints", "points"]);
    uniqueIds(hazards, ["checkpoints", "hazards"]);
    if (recipe.checkpoints && !pointIds.has(recipe.checkpoints.initial))
      issue(["checkpoints", "initial"], "Unknown initial checkpoint.");

    const requireSignals = (
      ids: readonly string[],
      path: (string | number)[],
    ) => {
      const seen = new Set<string>();
      for (const [index, id] of ids.entries()) {
        if (!signalIds.has(id))
          issue([...path, index], `Unknown signal: ${id}`);
        if (seen.has(id))
          issue([...path, index], `Duplicate required signal: ${id}`);
        seen.add(id);
      }
    };
    const dependencies = new Map<string, readonly string[]>();
    for (const [index, entry] of recipe.signals.entries()) {
      const requires = entry.type === "switch" ? (entry.requires ?? []) : [];
      bind(entry.entityId, ["signals", index, "entityId"]);
      requireSignals(requires, ["signals", index, "requires"]);
      dependencies.set(entry.id, requires);
    }
    // At most 16 entries. Remove every signal whose prerequisites can be met.
    for (let pass = 0; pass < recipe.signals.length; pass++) {
      const ready = [...dependencies].filter(([, requires]) =>
        requires.every((id) => !dependencies.has(id)),
      );
      if (!ready.length) break;
      for (const [id] of ready) dependencies.delete(id);
    }
    if (dependencies.size)
      issue(["signals"], "Switch requirements contain a cycle.");

    for (const [index, blocker] of recipe.blockers.entries()) {
      bind(blocker.entityId, ["blockers", index, "entityId"]);
      requireSignals(blocker.requires, ["blockers", index, "requires"]);
    }
    for (const [index, point] of points.entries()) {
      if (point.entityId)
        bind(point.entityId, ["checkpoints", "points", index, "entityId"]);
      else if (point.id !== recipe.checkpoints?.initial)
        issue(
          ["checkpoints", "points", index, "entityId"],
          "A non-initial checkpoint requires a contact entity.",
        );
    }
    for (const [index, hazard] of hazards.entries())
      bind(hazard.entityId, ["checkpoints", "hazards", index, "entityId"]);
    for (const [index, actor] of recipe.opponents.entries()) {
      bind(actor.entityId, ["opponents", index, "entityId"]);
      if (actor.onContact === "respawn" && !recipe.checkpoints)
        issue(
          ["opponents", index, "onContact"],
          "Respawn requires checkpoints.",
        );
      if (actor.type === "pursuit" && !signalIds.has(actor.after))
        issue(["opponents", index, "after"], `Unknown signal: ${actor.after}`);
    }
    bind(recipe.exit.entityId, ["exit", "entityId"]);
    requireSignals(recipe.exit.requires, ["exit", "requires"]);
  });

export type GameSystemRecipe = z.input<typeof gameSystemRecipeSchema>;

function signalTrigger(entry: z.output<typeof signal>): GameProgramTrigger {
  if (entry.type === "collect")
    return { type: "collect", entityId: entry.entityId };
  return {
    type: entry.via === "touch" ? "collision" : "click",
    entityId: entry.entityId,
  };
}

/** Compile one bounded recipe into the same portable program used by set_game. */
export function compileGameSystemRecipe(
  input: unknown,
  entityIds?: Iterable<string>,
): GameProgram {
  const recipe = gameSystemRecipeSchema.parse(input);
  const { signals, blockers, checkpoints, opponents, exit } = recipe;
  const namespace = `gs_${recipe.id}`;
  const inventoryId = `${namespace}_inventory`;
  const checkpointId = `${namespace}_checkpoints`;
  const modules: GameModule[] = [];
  const rules: GameProgramRule[] = [];

  const rule = (
    name: string,
    trigger: GameProgramTrigger,
    actions: GameProgramAction[],
    conditions: GameProgramCondition[] = [],
  ) => rules.push({ id: `${namespace}_${name}`, trigger, actions, conditions });
  const inventory = (itemId: string, value = 1): GameProgramCondition => ({
    operand: { type: "inventory", moduleId: inventoryId, itemId },
    comparison: "eq",
    value,
  });
  const touch = (entityId: string): GameProgramTrigger => ({
    type: "collision",
    entityId,
  });
  const signalById = new Map(signals.map((entry) => [entry.id, entry]));

  if (signals.length)
    modules.push({
      id: inventoryId,
      type: "inventory",
      version: 1,
      revision: 0,
      items: signals.map(({ id }) => ({ id, initial: 0, capacity: 1 })),
    });
  for (const entry of signals) {
    const actions: GameProgramAction[] = [
      {
        type: "inventory_change",
        moduleId: inventoryId,
        itemId: entry.id,
        amount: 1,
      },
    ];
    const conditions = [inventory(entry.id, 0)];
    if (entry.type === "collect")
      actions.push({ type: "add_score", amount: 1 });
    else {
      conditions.push(...(entry.requires ?? []).map((id) => inventory(id)));
      if (entry.activeColor)
        actions.push({
          type: "set_color",
          entityId: entry.entityId,
          color: entry.activeColor,
        });
    }
    rule(`grant_${entry.id}`, signalTrigger(entry), actions, conditions);
  }

  // Grants are evaluated before rules subscribed to that same contact.
  for (const blocker of blockers) {
    const conditions = blocker.requires.map((id) => inventory(id));
    for (const id of blocker.requires)
      rule(
        `open_${blocker.id}_${id}`,
        signalTrigger(signalById.get(id)!),
        [
          {
            type: "set_visibility",
            entityId: blocker.entityId,
            visible: false,
          },
        ],
        conditions,
      );
  }

  const respawn: GameProgramAction = {
    type: "respawn_checkpoint",
    moduleId: checkpointId,
  };
  if (checkpoints) {
    modules.push({
      id: checkpointId,
      type: "checkpoints",
      version: 1,
      revision: 0,
      initial: checkpoints.initial,
      checkpoints: checkpoints.points.map(({ id, spawn }) => ({ id, spawn })),
    });
    for (const point of checkpoints.points)
      if (point.entityId)
        rule(`checkpoint_${point.id}`, touch(point.entityId), [
          {
            type: "set_checkpoint",
            moduleId: checkpointId,
            checkpointId: point.id,
          },
        ]);
    for (const hazard of checkpoints.hazards)
      rule(`hazard_${hazard.id}`, touch(hazard.entityId), [respawn]);
  }

  for (const actor of opponents) {
    const { id, entityId, patrol, onContact } = actor;
    const patrolAction: GameProgramAction = {
      type: "move_path",
      entityId,
      ...patrol,
      loop: true,
    };
    rule(`patrol_${id}`, { type: "start" }, [patrolAction]);
    rule(`contact_${id}`, touch(entityId), [
      onContact === "respawn" ? respawn : { type: "lose" },
    ]);
    if (actor.type === "pursuit") {
      const moduleId = `${namespace}_p_${id}`;
      const name = `${namespace}_t_${id}`;
      const { speed, radius, range, seconds } = actor.pursuit;
      modules.push({
        id: moduleId,
        type: "phases",
        version: 1,
        revision: 0,
        initial: "patrol",
        phases:
          seconds === undefined
            ? ["patrol", "pursuit"]
            : ["patrol", "pursuit", "returned"],
      });
      const phase = (value: string): GameProgramCondition => ({
        operand: { type: "phase", moduleId },
        comparison: "eq",
        value,
      });
      const actions: GameProgramAction[] = [
        { type: "set_phase", moduleId, phaseId: "pursuit" },
        {
          type: "steer_entity",
          entityId,
          mode: "follow",
          target: { type: "player" },
          speed,
          radius,
          range,
          stopDistance: 0,
        },
      ];
      if (seconds !== undefined) {
        actions.push({ type: "start_countdown", name, seconds });
        rule(
          `return_${id}`,
          { type: "countdown", name },
          [{ type: "set_phase", moduleId, phaseId: "returned" }, patrolAction],
          [phase("pursuit")],
        );
      }
      rule(
        `pursue_${id}`,
        signalTrigger(signalById.get(actor.after)!),
        actions,
        [inventory(actor.after), phase("patrol")],
      );
    }
  }

  rule(
    "finish",
    touch(exit.entityId),
    [{ type: "win" }],
    exit.requires.map((id) => inventory(id)),
  );
  const program = gameProgramSchema.parse({
    instructions: recipe.instructions,
    spawn: recipe.spawn,
    controller: recipe.controller,
    modules: modules.length ? modules : undefined,
    rules,
  });
  if (entityIds) validateGameProgramReferences(program, entityIds);
  return program;
}
