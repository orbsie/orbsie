import { z } from "zod";
import { GAME_MODULE_LIMITS, gameModuleIdSchema } from "./game-modules";
import {
  GAME_PROGRAM_LIMITS,
  gameCountdownNameSchema,
  gameProgramRuleSchema,
  gameProgramVariableSchema,
  steerEntityActionSchema,
  transformAnimationIssue,
  transformAnimationSchema,
} from "./game-program";
import type {
  GameSessionCheckpoint,
  GameSessionCheckpointEntry,
} from "./game-session";
import type { Project } from "./protocol";

const moduleId = gameModuleIdSchema;
const numeric = z
  .number()
  .min(-GAME_PROGRAM_LIMITS.maxNumericValue)
  .max(GAME_PROGRAM_LIMITS.maxNumericValue);
const position = z.tuple([numeric, numeric, numeric]);
const entityId = z.string().regex(/^[\w-]{1,80}$/);
const ruleId = gameProgramRuleSchema.shape.id;
const count = z.number().int().min(0).max(GAME_MODULE_LIMITS.maxValue);
const timer = z.number().min(0).max(GAME_PROGRAM_LIMITS.maxTimerSeconds);
const animationKey = z
  .string()
  .regex(/^[\w-]{1,80}:(position|rotation|scale)$/);
const pathStateSchema = z.strictObject({
  points: z.array(position).min(2).max(GAME_PROGRAM_LIMITS.maxPathPoints),
  duration: z.number().finite().gt(0).max(GAME_PROGRAM_LIMITS.maxTimerSeconds),
  loop: z.boolean(),
  elapsed: timer,
});
const animationStateSchema = z.strictObject({
  action: transformAnimationSchema,
  elapsed: z
    .number()
    .finite()
    .min(0)
    .max(2 * GAME_PROGRAM_LIMITS.maxTimerSeconds),
});

const moduleState = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("inventory"),
    items: z.record(moduleId, count),
  }),
  z.strictObject({ type: z.literal("health"), value: numeric.min(0) }),
  z.strictObject({
    type: z.literal("checkpoints"),
    active: moduleId.optional(),
    respawns: z.record(moduleId, count),
  }),
  z.strictObject({ type: z.literal("phases"), active: moduleId }),
]);
const checkpointSchema = z.strictObject({
  programKey: z.string(),
  state: z.strictObject({
    checkpoint: z.strictObject({ moduleId, checkpointId: moduleId }),
    collected: z.array(entityId).max(160),
    score: numeric,
    variables: z.record(gameProgramVariableSchema.shape.name, numeric),
    modules: z.record(moduleId, moduleState),
    firedRuleIds: z.array(ruleId).max(GAME_PROGRAM_LIMITS.maxRules),
    entityOverrides: z.record(
      entityId,
      z.strictObject({
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional(),
        position: position.optional(),
        scale: position.optional(),
        rotation: position.optional(),
        visible: z.boolean().optional(),
      }),
    ),
    elapsed: z.number().min(0).max(GAME_PROGRAM_LIMITS.maxElapsed),
    timerElapsed: z.record(ruleId, timer),
    countdowns: z.record(gameCountdownNameSchema, timer).optional(),
    countdownExpirations: z.record(gameCountdownNameSchema, count).optional(),
    pathStates: z.record(entityId, pathStateSchema).optional(),
    animations: z.record(animationKey, animationStateSchema).optional(),
    steering: z.record(entityId, steerEntityActionSchema).optional(),
  }),
});

type SavedCheckpoint = {
  programKey: string;
  state: GameSessionCheckpoint;
};

export function saveCampaignCheckpoint(
  project: Project,
  state: GameSessionCheckpoint,
): SavedCheckpoint {
  return { programKey: JSON.stringify(project.game), state };
}

function exactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: ReadonlySet<string>,
) {
  const keys = Object.keys(value);
  return (
    keys.length === expected.size && keys.every((key) => expected.has(key))
  );
}

export function restoreCampaignCheckpoint(
  project: Project,
  saved: unknown,
):
  | { stored: CampaignCheckpointSave; seed: GameSessionCheckpointEntry }
  | undefined {
  const result = checkpointSchema.safeParse(saved);
  const game = project.game;
  if (
    !result.success ||
    !game ||
    result.data.programKey !== JSON.stringify(game)
  )
    return;
  const { state } = result.data;
  const { moduleId, checkpointId } = state.checkpoint;
  const definitions = game.modules ?? [];
  const definition = definitions.find(({ id }) => moduleId === id);
  const spawn =
    definition?.type === "checkpoints" &&
    definition.checkpoints.find(({ id }) => id === checkpointId)?.spawn;
  const checkpointModule = state.modules[moduleId];
  if (
    !spawn ||
    checkpointModule?.type !== "checkpoints" ||
    checkpointModule.active !== checkpointId ||
    !exactKeys(state.modules, new Set(definitions.map(({ id }) => id))) ||
    !exactKeys(state.variables, new Set(game.variables.map(({ name }) => name)))
  )
    return;

  for (const module of definitions) {
    const moduleState = state.modules[module.id];
    if (module.type !== moduleState.type) return;
    if (
      module.type === "inventory" &&
      moduleState.type === "inventory" &&
      (!exactKeys(
        moduleState.items,
        new Set(module.items.map(({ id }) => id)),
      ) ||
        module.items.some(
          ({ id, capacity }) => moduleState.items[id] > capacity,
        ))
    )
      return;
    if (
      module.type === "health" &&
      moduleState.type === "health" &&
      moduleState.value > module.max
    )
      return;
    if (
      module.type === "phases" &&
      moduleState.type === "phases" &&
      !module.phases.includes(moduleState.active)
    )
      return;
    if (module.type === "checkpoints" && moduleState.type === "checkpoints") {
      const ids = new Set(module.checkpoints.map(({ id }) => id));
      if (
        (moduleState.active !== undefined && !ids.has(moduleState.active)) ||
        Object.keys(moduleState.respawns).some((id) => !ids.has(id))
      )
        return;
    }
  }

  const knownEntities = new Set(
    project.entities
      .filter(({ stage }) => stage === "ready")
      .map(({ id }) => id),
  );
  const collectibles = new Set(
    project.entities
      .filter(
        ({ stage, behavior }) =>
          stage === "ready" && behavior?.type === "collect",
      )
      .map(({ id }) => id),
  );
  const once = new Set<string>();
  const timers = new Set<string>();
  const countdowns = new Set<string>();
  for (const { id, trigger } of game.rules) {
    if (
      trigger.type === "start" ||
      (trigger.type === "timer" && !trigger.repeat)
    )
      once.add(id);
    if (trigger.type === "timer") timers.add(id);
    if (trigger.type === "countdown") countdowns.add(trigger.name);
  }
  if (
    new Set(state.collected).size !== state.collected.length ||
    state.collected.some((id) => !collectibles.has(id)) ||
    Object.keys(state.entityOverrides).some((id) => !knownEntities.has(id)) ||
    new Set(state.firedRuleIds).size !== state.firedRuleIds.length ||
    state.firedRuleIds.some((id) => !once.has(id)) ||
    !exactKeys(state.timerElapsed, timers) ||
    Object.keys(state.countdowns ?? {}).some((name) => !countdowns.has(name)) ||
    Object.keys(state.countdownExpirations ?? {}).some(
      (name) => !countdowns.has(name),
    )
  )
    return;

  const rigidIds = new Set(game.physics?.bodies.map(({ id }) => id));
  const pathEntries = Object.entries(state.pathStates ?? {});
  const animationEntries = Object.entries(state.animations ?? {});
  const steeringEntries = Object.entries(state.steering ?? {});
  const animatedEntityIds = new Set(
    animationEntries.map(([, animation]) => animation.action.entityId),
  );
  if (
    pathEntries.some(
      ([id, path]) =>
        !knownEntities.has(id) ||
        rigidIds.has(id) ||
        path.elapsed > path.duration,
    ) ||
    animatedEntityIds.size > GAME_PROGRAM_LIMITS.maxAnimatedEntities ||
    animationEntries.some(([key, animation]) => {
      const { action, elapsed } = animation;
      const duration = action.keyframes.at(-1)!.seconds;
      const maxElapsed =
        action.mode === "ping-pong" ? 2 * duration : duration;
      return (
        key !== `${action.entityId}:${action.channel}` ||
        !knownEntities.has(action.entityId) ||
        rigidIds.has(action.entityId) ||
        Boolean(transformAnimationIssue(action)) ||
        elapsed > maxElapsed
      );
    }) ||
    steeringEntries.length > GAME_PROGRAM_LIMITS.maxSteeringActors ||
    steeringEntries.some(
      ([id, policy]) =>
        policy.entityId !== id ||
        !knownEntities.has(id) ||
        rigidIds.has(id) ||
        (policy.target.type === "entity" &&
          (policy.target.entityId === id ||
            !knownEntities.has(policy.target.entityId))) ||
        (policy.mode === "follow" && policy.stopDistance > policy.range),
    )
  )
    return;

  const seed: GameSessionCheckpointEntry = { ...state, spawn };
  return { stored: result.data, seed };
}

export type CampaignCheckpointSave = SavedCheckpoint;
