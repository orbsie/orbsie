import { z } from "zod";

export const GAME_MODULE_LIMITS = Object.freeze({
  maxModules: 16,
  maxEntriesPerModule: 16,
  maxValue: 1_000_000,
});

export const gameModuleIdSchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/);
const id = gameModuleIdSchema;
const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const nonnegative = z.number().finite().min(0).max(GAME_MODULE_LIMITS.maxValue);
const positive = z.number().finite().gt(0).max(GAME_MODULE_LIMITS.maxValue);
const count = z.number().int().min(0).max(GAME_MODULE_LIMITS.maxValue);
const capacity = z.number().int().min(1).max(GAME_MODULE_LIMITS.maxValue);
const coordinate = z
  .number()
  .finite()
  .min(-GAME_MODULE_LIMITS.maxValue)
  .max(GAME_MODULE_LIMITS.maxValue);
const fields = { id, version: z.literal(1) };

// Keep the discriminating type before the shared version in each branch.
const inventory = z.strictObject({
  type: z.literal("inventory"),
  ...fields,
  items: z
    .array(z.strictObject({ id, initial: count, capacity }))
    .min(1)
    .max(GAME_MODULE_LIMITS.maxEntriesPerModule),
});
const health = z.strictObject({
  type: z.literal("health"),
  ...fields,
  initial: nonnegative,
  max: positive,
});
const checkpoints = z.strictObject({
  type: z.literal("checkpoints"),
  ...fields,
  checkpoints: z
    .array(
      z.strictObject({
        id,
        spawn: z.tuple([coordinate, coordinate, coordinate]),
      }),
    )
    .min(1)
    .max(GAME_MODULE_LIMITS.maxEntriesPerModule),
  initial: id.optional(),
});
const phases = z.strictObject({
  type: z.literal("phases"),
  ...fields,
  phases: z.array(id).min(1).max(GAME_MODULE_LIMITS.maxEntriesPerModule),
  initial: id,
});
const revisionField = { revision: revision.default(0) };

export const gameModuleSchema = z.discriminatedUnion("type", [
  inventory.extend(revisionField),
  health.extend(revisionField),
  checkpoints.extend(revisionField),
  phases.extend(revisionField),
]);

export const gameModuleEditSchema = z.strictObject({
  moduleId: id,
  expectedRevision: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER - 1),
  module: z.discriminatedUnion("type", [
    inventory,
    health,
    checkpoints,
    phases,
  ]),
});

const inventoryOperand = z.strictObject({
  type: z.literal("inventory"),
  moduleId: id,
  itemId: id,
});
const healthOperand = z.strictObject({
  type: z.literal("health"),
  moduleId: id,
});
const checkpointOperand = z.strictObject({
  type: z.literal("checkpoint"),
  moduleId: id,
});
const phaseOperand = z.strictObject({ type: z.literal("phase"), moduleId: id });

export const gameModuleComparisonSchema = z.enum([
  "eq",
  "ne",
  "lt",
  "lte",
  "gt",
  "gte",
]);
export const gameModuleConditionSchema = z.union([
  z.strictObject({
    operand: z.discriminatedUnion("type", [inventoryOperand, healthOperand]),
    comparison: gameModuleComparisonSchema,
    value: nonnegative,
  }),
  z.strictObject({
    operand: z.discriminatedUnion("type", [checkpointOperand, phaseOperand]),
    comparison: z.enum(["eq", "ne"]),
    value: id,
  }),
]);

export const gameModuleActionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("inventory_change"),
    moduleId: id,
    itemId: id,
    amount: z
      .number()
      .int()
      .min(-GAME_MODULE_LIMITS.maxValue)
      .max(GAME_MODULE_LIMITS.maxValue)
      .refine((amount) => amount !== 0, "Inventory changes must be nonzero."),
  }),
  z.strictObject({ type: z.literal("damage"), moduleId: id, amount: positive }),
  z.strictObject({ type: z.literal("heal"), moduleId: id, amount: positive }),
  z.strictObject({
    type: z.literal("set_checkpoint"),
    moduleId: id,
    checkpointId: id,
  }),
  z.strictObject({ type: z.literal("respawn_checkpoint"), moduleId: id }),
  z.strictObject({ type: z.literal("set_phase"), moduleId: id, phaseId: id }),
]);

export type GameModule = z.infer<typeof gameModuleSchema>;
export type GameModuleEdit = z.infer<typeof gameModuleEditSchema>;
export type GameModuleCondition = z.infer<typeof gameModuleConditionSchema>;
export type GameModuleAction = z.infer<typeof gameModuleActionSchema>;
export type GameModuleState =
  | { type: "inventory"; items: Readonly<Record<string, number>> }
  | { type: "health"; value: number }
  | {
      type: "checkpoints";
      active?: string;
      respawns: Readonly<Record<string, number>>;
    }
  | { type: "phases"; active: string };

export type GameCheckpointRespawn = {
  readonly moduleId: string;
  readonly checkpointId: string;
  readonly spawn: readonly [number, number, number];
};

export function gameModuleDefinitionIssue(module: GameModule) {
  switch (module.type) {
    case "inventory":
      if (
        new Set(module.items.map(({ id }) => id)).size !== module.items.length
      )
        return "Inventory item IDs must be unique within their module.";
      if (module.items.some(({ initial, capacity }) => initial > capacity))
        return "Initial inventory cannot exceed item capacity.";
      return;
    case "health":
      return module.initial > module.max
        ? "Initial health cannot exceed maximum health."
        : undefined;
    case "checkpoints": {
      const ids = new Set(module.checkpoints.map(({ id }) => id));
      if (ids.size !== module.checkpoints.length)
        return "Checkpoint IDs must be unique within their module.";
      if (module.initial !== undefined && !ids.has(module.initial))
        return `Unknown initial checkpoint: ${module.initial}`;
      return;
    }
    case "phases": {
      const ids = new Set(module.phases);
      if (ids.size !== module.phases.length)
        return "Phase IDs must be unique within their module.";
      if (!ids.has(module.initial))
        return `Unknown initial phase: ${module.initial}`;
    }
  }
}

function moduleReferenceIssue(
  module: GameModule | undefined,
  moduleId: string,
  type: GameModule["type"],
) {
  if (!module) return `Unknown game module: ${moduleId}`;
  if (module.type !== type)
    return `Game module ${moduleId} must be of type ${type}.`;
}

export function gameModuleActionIssue(
  action: GameModuleAction,
  modules: ReadonlyMap<string, GameModule>,
) {
  const module = modules.get(action.moduleId);
  switch (action.type) {
    case "inventory_change":
      if (module?.type !== "inventory")
        return moduleReferenceIssue(module, action.moduleId, "inventory");
      if (!module.items.some(({ id }) => id === action.itemId))
        return `Unknown item ${action.itemId} in game module ${module.id}.`;
      return;
    case "damage":
    case "heal":
      return moduleReferenceIssue(module, action.moduleId, "health");
    case "set_checkpoint":
      if (module?.type !== "checkpoints")
        return moduleReferenceIssue(module, action.moduleId, "checkpoints");
      if (!module.checkpoints.some(({ id }) => id === action.checkpointId))
        return `Unknown checkpoint ${action.checkpointId} in game module ${module.id}.`;
      return;
    case "respawn_checkpoint":
      return moduleReferenceIssue(module, action.moduleId, "checkpoints");
    case "set_phase":
      if (module?.type !== "phases")
        return moduleReferenceIssue(module, action.moduleId, "phases");
      if (!module.phases.includes(action.phaseId))
        return `Unknown phase ${action.phaseId} in game module ${module.id}.`;
  }
}

export function gameModuleConditionIssue(
  condition: GameModuleCondition,
  modules: ReadonlyMap<string, GameModule>,
) {
  const { operand, value } = condition;
  const module = modules.get(operand.moduleId);
  switch (operand.type) {
    case "inventory":
      if (module?.type !== "inventory")
        return moduleReferenceIssue(module, operand.moduleId, "inventory");
      if (!module.items.some(({ id }) => id === operand.itemId))
        return `Unknown item ${operand.itemId} in game module ${module.id}.`;
      return;
    case "health":
      return moduleReferenceIssue(module, operand.moduleId, "health");
    case "checkpoint":
      if (module?.type !== "checkpoints")
        return moduleReferenceIssue(module, operand.moduleId, "checkpoints");
      if (!module.checkpoints.some(({ id }) => id === value))
        return `Unknown checkpoint ${value} in game module ${module.id}.`;
      return;
    case "phase":
      if (module?.type !== "phases")
        return moduleReferenceIssue(module, operand.moduleId, "phases");
      if (typeof value !== "string" || !module.phases.includes(value))
        return `Unknown phase ${value} in game module ${module.id}.`;
  }
}

export function createGameModuleStates(
  modules: readonly GameModule[] | undefined,
) {
  if (!modules?.length) return;
  const states: Record<string, GameModuleState> = Object.create(null);
  for (const module of modules) {
    switch (module.type) {
      case "inventory":
        states[module.id] = {
          type: "inventory",
          items: Object.fromEntries(
            module.items.map(({ id, initial }) => [id, initial]),
          ),
        };
        break;
      case "health":
        states[module.id] = { type: "health", value: module.initial };
        break;
      case "checkpoints":
        states[module.id] = {
          type: "checkpoints",
          ...(module.initial === undefined ? {} : { active: module.initial }),
          respawns: {},
        };
        break;
      case "phases":
        states[module.id] = { type: "phases", active: module.initial };
        break;
    }
  }
  return states;
}

export function compareGameValues(
  left: number | string | undefined,
  operator: GameModuleCondition["comparison"],
  right: number | string,
): boolean {
  if (operator === "eq") return left === right;
  if (operator === "ne") return left !== right;
  if (typeof left !== "number" || typeof right !== "number") return false;
  switch (operator) {
    case "lt":
      return left < right;
    case "lte":
      return left <= right;
    case "gt":
      return left > right;
    case "gte":
      return left >= right;
  }
}

export function gameModuleConditionPasses(
  condition: GameModuleCondition,
  states?: Readonly<Record<string, GameModuleState>>,
) {
  const { operand } = condition;
  if (!states || !Object.hasOwn(states, operand.moduleId)) return false;
  const state = states[operand.moduleId];
  let observed: number | string | undefined;
  switch (operand.type) {
    case "inventory":
      if (
        state.type !== "inventory" ||
        !Object.hasOwn(state.items, operand.itemId)
      )
        return false;
      observed = state.items[operand.itemId];
      break;
    case "health":
      if (state.type !== "health") return false;
      observed = state.value;
      break;
    case "checkpoint":
      if (state.type !== "checkpoints") return false;
      observed = state.active;
      break;
    case "phase":
      if (state.type !== "phases") return false;
      observed = state.active;
      break;
  }
  return compareGameValues(observed, condition.comparison, condition.value);
}

export function applyGameModuleAction(
  action: GameModuleAction,
  definition: GameModule,
  state: GameModuleState,
): { state: GameModuleState; respawn?: GameCheckpointRespawn } | undefined {
  switch (action.type) {
    case "inventory_change": {
      if (state.type !== "inventory" || definition.type !== "inventory") return;
      const item = definition.items.find(({ id }) => id === action.itemId);
      if (!item || !Object.hasOwn(state.items, item.id)) return;
      const previous = state.items[item.id];
      const value = Math.max(
        0,
        Math.min(item.capacity, previous + action.amount),
      );
      if (value === previous) return;
      return {
        state: { ...state, items: { ...state.items, [item.id]: value } },
      };
    }
    case "damage":
    case "heal": {
      if (state.type !== "health" || definition.type !== "health") return;
      const value =
        action.type === "damage"
          ? Math.max(0, state.value - action.amount)
          : Math.min(definition.max, state.value + action.amount);
      if (value !== state.value) return { state: { ...state, value } };
      return;
    }
    case "set_checkpoint":
      if (state.type === "checkpoints" && state.active !== action.checkpointId)
        return { state: { ...state, active: action.checkpointId } };
      return;
    case "respawn_checkpoint": {
      if (
        state.type !== "checkpoints" ||
        definition.type !== "checkpoints" ||
        state.active === undefined
      )
        return;
      const checkpoint = definition.checkpoints.find(
        ({ id }) => id === state.active,
      );
      if (!checkpoint) return;
      return {
        state,
        respawn: {
          moduleId: action.moduleId,
          checkpointId: checkpoint.id,
          spawn: [...checkpoint.spawn],
        },
      };
    }
    case "set_phase":
      if (state.type === "phases" && state.active !== action.phaseId)
        return { state: { ...state, active: action.phaseId } };
  }
}

export function recordGameCheckpointRespawn(
  state: GameModuleState,
  checkpointId: string,
): GameModuleState {
  if (state.type !== "checkpoints") return state;
  const previous = Object.hasOwn(state.respawns, checkpointId)
    ? state.respawns[checkpointId]
    : 0;
  return {
    ...state,
    respawns: {
      ...state.respawns,
      [checkpointId]: Math.min(GAME_MODULE_LIMITS.maxValue, previous + 1),
    },
  };
}
