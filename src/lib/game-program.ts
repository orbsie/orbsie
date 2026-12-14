import { z } from "zod";
import { CATALOG_CLIP_ID_PATTERN } from "./catalog-runtime-profile.mjs";
import { entityLightIntensitySchema } from "./entity-light";
import {
  GAME_MODULE_LIMITS,
  applyGameModuleAction,
  compareGameValues,
  createGameModuleStates,
  gameModuleActionIssue,
  gameModuleActionSchema,
  gameModuleComparisonSchema,
  gameModuleConditionIssue,
  gameModuleConditionPasses,
  gameModuleConditionSchema,
  gameModuleDefinitionIssue,
  gameModuleEditSchema,
  gameModuleSchema,
  recordGameCheckpointRespawn,
  type GameCheckpointRespawn,
  type GameModule,
  type GameModuleCondition,
  type GameModuleEdit,
  type GameModuleState,
} from "./game-modules";

import {
  GAME_RIGID_BODY_LIMITS,
  gameRigidBodyImpulseVectorSchema,
  gameRigidBodySceneSchema,
} from "./game-rigid-body-schema";

export { gameModuleEditSchema, gameModuleSchema } from "./game-modules";

/**
 * Small, data-only rules engine for project gameplay.
 *
 * Programs contain no executable code: every operation is represented by a
 * bounded discriminated-union value. `stepGameProgram` evaluates one event in
 * program order and returns the previous state object when the event has no
 * observable or timer-bookkeeping effect. Entity references are checked
 * separately against the current project with `validateGameProgramReferences`.
 */

export const GAME_PROGRAM_LIMITS = Object.freeze({
  maxInstructionsLength: 512,
  maxVariables: 32,
  maxRules: 64,
  maxConditionsPerRule: 8,
  maxActionsPerRule: 8,
  maxPathPoints: 16,
  maxTransformKeyframes: 16,
  maxAnimatedEntities: 24,
  maxSteeringActors: 8,
  maxActionsPerStep: 256,
  maxTickDelta: 3600,
  maxTimerCatchupPerRule: 16,
  maxCountdownNames: 16,
  maxNumericValue: 1_000_000,
  maxElapsed: 1_000_000_000,
  maxTimerSeconds: 3600,
});

export const PLAYER_GROUND_CENTER_Y = 0.42;

const numeric = z
  .number()
  .finite()
  .min(-GAME_PROGRAM_LIMITS.maxNumericValue)
  .max(GAME_PROGRAM_LIMITS.maxNumericValue);
const position = z.tuple([numeric, numeric, numeric]);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const entityId = z.string().regex(/^[\w-]{1,80}$/);
const ruleId = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);

const dangerousVariableNames = new Set([
  "__proto__",
  "prototype",
  "constructor",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

const variableName = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/)
  .refine((name) => !dangerousVariableNames.has(name), {
    message: "Reserved variable name.",
  });

export const gameCountdownNameSchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/)
  .refine(
    (name) => !dangerousVariableNames.has(name) && name !== "toLocaleString",
    {
      message: "Reserved countdown name.",
    },
  );

const inputAction = z.enum(["jump", "up", "down", "left", "right"]);
const objectContactFields = {
  type: z.literal("object-contact"),
  firstId: entityId,
  secondId: entityId,
  phase: z.enum(["enter", "exit"]),
};

export const gameProgramVariableSchema = z.object({
  name: variableName,
  initial: numeric,
});

export const gameProgramTriggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start") }),
  z.object({ type: z.literal("click"), entityId }),
  z.object({ type: z.literal("collision"), entityId }),
  z.object({ type: z.literal("collect"), entityId }),
  z.strictObject(objectContactFields),
  z.object({ type: z.literal("input"), action: inputAction }),
  z.object({
    type: z.literal("timer"),
    seconds: z.number().finite().gt(0).max(GAME_PROGRAM_LIMITS.maxTimerSeconds),
    repeat: z.boolean().default(false),
  }),
  z.strictObject({
    type: z.literal("countdown"),
    name: gameCountdownNameSchema,
  }),
]);

const gameProgramConditionOperandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("variable"), name: variableName }),
  z.object({ type: z.literal("score") }),
]);

const legacyConditionSchema = z.object({
  operand: gameProgramConditionOperandSchema,
  comparison: gameModuleComparisonSchema,
  value: numeric,
});
export const gameProgramConditionSchema = z.union([
  legacyConditionSchema,
  gameModuleConditionSchema,
]);

export const steerEntityActionSchema = z.strictObject({
  type: z.literal("steer_entity"),
  entityId,
  mode: z.enum(["follow", "flee"]),
  target: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("player") }),
    z.strictObject({ type: z.literal("entity"), entityId }),
  ]),
  speed: z.number().min(0.1).max(8),
  radius: z.number().min(0.05).max(3),
  range: z.number().min(0.5).max(120),
  stopDistance: z.number().min(0).max(16),
});

export type GameProgramSteering = z.infer<typeof steerEntityActionSchema>;

const transformChannels = ["position", "rotation", "scale"] as const;
export const transformAnimationSchema = z.strictObject({
  type: z.literal("animate_transform"),
  entityId,
  channel: z.enum(transformChannels),
  mode: z.enum(["once", "loop", "ping-pong"]).default("once"),
  keyframes: z
    .array(
      z.strictObject({
        seconds: z
          .number()
          .finite()
          .min(0)
          .max(GAME_PROGRAM_LIMITS.maxTimerSeconds),
        value: position,
        easing: z.enum(["linear", "ease-in-out"]).default("linear"),
      }),
    )
    .min(2)
    .max(GAME_PROGRAM_LIMITS.maxTransformKeyframes),
});

type TransformAnimation = z.infer<typeof transformAnimationSchema>;
type TransformChannel = TransformAnimation["channel"];

export function transformAnimationIssue(action: TransformAnimation) {
  const { keyframes, channel, mode } = action;
  if (
    keyframes[0]?.seconds !== 0 ||
    keyframes
      .slice(1)
      .some(({ seconds }, index) => seconds - keyframes[index].seconds < 1 / 60)
  )
    return "Transform keyframes must start at zero and be at least 1/60 second apart.";
  if (
    channel === "scale" &&
    keyframes.some(({ value }) =>
      value.some((component) => component < 0.01 || component > 64),
    )
  )
    return "Animated scale components must be between 0.01 and 64.";
  if (
    channel === "rotation" &&
    keyframes.some(({ value }) =>
      value.some((component) => Math.abs(component) > 64 * Math.PI),
    )
  )
    return "Animated rotation components must stay within 32 turns.";
  if (mode === "loop") {
    const last = keyframes.at(-1)!;
    const seamless = keyframes[0].value.every((component, axis) => {
      const change = last.value[axis] - component;
      if (channel !== "rotation") return change === 0;
      const turn = 2 * Math.PI;
      return Math.abs(change - Math.round(change / turn) * turn) < 1e-6;
    });
    if (!seamless)
      return "Looping keyframes must finish at the starting pose. Use ping-pong to reverse a track.";
  }
}

export const gameProgramActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("set_variable"),
    name: variableName,
    value: numeric,
  }),
  z.object({
    type: z.literal("add_variable"),
    name: variableName,
    amount: numeric,
  }),
  z.object({ type: z.literal("add_score"), amount: numeric }),
  z.object({ type: z.literal("win") }),
  z.object({ type: z.literal("lose") }),
  z.object({ type: z.literal("reset") }),
  z.object({ type: z.literal("set_color"), entityId, color }),
  z.strictObject({
    type: z.literal("set_light"),
    entityId,
    intensity: entityLightIntensitySchema,
  }),
  z.strictObject({
    type: z.literal("set_animation"),
    entityId,
    clipId: z.string().regex(CATALOG_CLIP_ID_PATTERN),
    blendSeconds: z.number().finite().min(0).max(1).optional(),
  }),
  z.object({
    type: z.literal("set_visibility"),
    entityId,
    visible: z.boolean(),
  }),
  z.object({ type: z.literal("set_position"), entityId, position }),
  z.strictObject({
    type: z.literal("apply_impulse"),
    entityId,
    impulse: gameRigidBodyImpulseVectorSchema,
  }),
  z.object({
    type: z.literal("move_path"),
    entityId,
    points: z.array(position).min(2).max(GAME_PROGRAM_LIMITS.maxPathPoints),
    duration: z
      .number()
      .finite()
      .gt(0)
      .max(GAME_PROGRAM_LIMITS.maxTimerSeconds),
    loop: z.boolean().default(false),
  }),
  transformAnimationSchema,
  steerEntityActionSchema,
  z.strictObject({ type: z.literal("stop_motion"), entityId }),
  z.strictObject({
    type: z.literal("start_countdown"),
    name: gameCountdownNameSchema,
    seconds: z
      .number()
      .finite()
      .min(0.05)
      .max(GAME_PROGRAM_LIMITS.maxTimerSeconds),
  }),
  z.strictObject({
    type: z.literal("cancel_countdown"),
    name: gameCountdownNameSchema,
  }),
  ...gameModuleActionSchema.options,
]);

export const gameProgramRuleSchema = z.object({
  id: ruleId,
  trigger: gameProgramTriggerSchema,
  conditions: z
    .array(gameProgramConditionSchema)
    .max(GAME_PROGRAM_LIMITS.maxConditionsPerRule)
    .default([]),
  actions: z
    .array(gameProgramActionSchema)
    .max(GAME_PROGRAM_LIMITS.maxActionsPerRule)
    .default([]),
});

const gridPlayerControllerSchema = z.strictObject({
  type: z.literal("grid"),
  cellSize: z.number().min(0.5).max(8),
  stepSeconds: z.number().min(0.08).max(1.5),
  repeat: z.enum(["hold", "press"]),
});
export type GridPlayerController = z.infer<typeof gridPlayerControllerSchema>;

const planetPlayerControllerSchema = z.strictObject({
  type: z.literal("planet"),
  center: position,
  radius: z.number().min(1).max(128),
});
export type PlanetPlayerController = z.infer<
  typeof planetPlayerControllerSchema
>;

const playerControllerSchema = z.discriminatedUnion("type", [
  gridPlayerControllerSchema,
  planetPlayerControllerSchema,
]);
export type PlayerController = z.infer<typeof playerControllerSchema>;

export const gameProgramSchema = z
  .object({
    instructions: z
      .string()
      .trim()
      .min(1)
      .max(GAME_PROGRAM_LIMITS.maxInstructionsLength)
      .optional(),
    spawn: position.optional(),
    controller: playerControllerSchema.optional(),
    physics: gameRigidBodySceneSchema.optional(),
    modules: z
      .array(gameModuleSchema)
      .min(1)
      .max(GAME_MODULE_LIMITS.maxModules)
      .optional(),
    variables: z
      .array(gameProgramVariableSchema)
      .max(GAME_PROGRAM_LIMITS.maxVariables)
      .default([]),
    rules: z
      .array(gameProgramRuleSchema)
      .max(GAME_PROGRAM_LIMITS.maxRules)
      .default([]),
  })
  .superRefine((program, context) => {
    const modules = new Map<string, GameModule>();
    for (const [index, module] of (program.modules ?? []).entries()) {
      const issue = modules.has(module.id)
        ? "Game module IDs must be unique."
        : gameModuleDefinitionIssue(module);
      if (issue)
        context.addIssue({
          code: "custom",
          path: ["modules", index],
          message: issue,
        });
      modules.set(module.id, module);
    }
    const variableNames = new Set<string>();
    for (const [index, variable] of program.variables.entries()) {
      if (variableNames.has(variable.name))
        context.addIssue({
          code: "custom",
          path: ["variables", index, "name"],
          message: "Variable names must be unique.",
        });
      variableNames.add(variable.name);
    }

    const bodyTypes = new Map(
      program.physics?.bodies.map(({ id, type }) => [id, type]),
    );
    const impulseTargets = new Set<string>();
    const ruleIds = new Set<string>();
    const steeringActors = new Set<string>();
    const animatedEntities = new Set<string>();
    const countdownNames = new Set<string>();
    for (const [ruleIndex, rule] of program.rules.entries()) {
      if (ruleIds.has(rule.id))
        context.addIssue({
          code: "custom",
          path: ["rules", ruleIndex, "id"],
          message: "Rule IDs must be unique.",
        });
      ruleIds.add(rule.id);
      if (rule.trigger.type === "countdown")
        countdownNames.add(rule.trigger.name);
      if (rule.trigger.type === "object-contact") {
        const { firstId, secondId } = rule.trigger;
        const firstBody = bodyTypes.get(firstId);
        const secondBody = bodyTypes.get(secondId);
        let issue: string | undefined;
        if (firstId === secondId) {
          issue = "An object contact needs two different objects.";
        } else if (
          (firstBody || secondBody) &&
          (!firstBody ||
            !secondBody ||
            (firstBody === "fixed" && secondBody === "fixed"))
        ) {
          issue =
            "A rigid-body contact needs two rigid bodies, including a dynamic body.";
        }
        if (issue)
          context.addIssue({
            code: "custom",
            path: ["rules", ruleIndex, "trigger"],
            message: issue,
          });
      }
      if (
        rule.trigger.type === "collect" &&
        bodyTypes.has(rule.trigger.entityId)
      ) {
        context.addIssue({
          code: "custom",
          path: ["rules", ruleIndex, "trigger"],
          message: "Use a rigid-body sensor to track a physical object.",
        });
      }

      for (const [conditionIndex, condition] of rule.conditions.entries()) {
        if (isGameModuleCondition(condition)) {
          const issue = gameModuleConditionIssue(condition, modules);
          if (issue)
            context.addIssue({
              code: "custom",
              path: ["rules", ruleIndex, "conditions", conditionIndex],
              message: issue,
            });
        }
        if (
          condition.operand.type === "variable" &&
          !variableNames.has(condition.operand.name)
        )
          context.addIssue({
            code: "custom",
            path: ["rules", ruleIndex, "conditions", conditionIndex, "operand"],
            message: `Unknown variable: ${condition.operand.name}`,
          });
      }
      for (const [actionIndex, action] of rule.actions.entries()) {
        const actionPath = ["rules", ruleIndex, "actions", actionIndex];
        if (action.type === "apply_impulse") {
          impulseTargets.add(action.entityId);
          if (bodyTypes.get(action.entityId) !== "dynamic")
            context.addIssue({
              code: "custom",
              path: [...actionPath, "entityId"],
              message: "Apply an impulse to a dynamic rigid body.",
            });
        }
        if (
          (action.type === "set_position" ||
            action.type === "move_path" ||
            action.type === "animate_transform" ||
            action.type === "steer_entity" ||
            action.type === "stop_motion" ||
            action.type === "set_visibility") &&
          bodyTypes.has(action.entityId)
        ) {
          context.addIssue({
            code: "custom",
            path: actionPath,
            message:
              "Rigid-body objects cannot use scripted transform or visibility changes.",
          });
        }
        if ("moduleId" in action) {
          const issue = gameModuleActionIssue(action, modules);
          if (issue)
            context.addIssue({
              code: "custom",
              path: ["rules", ruleIndex, "actions", actionIndex],
              message: issue,
            });
        }
        if (action.type === "animate_transform") {
          animatedEntities.add(action.entityId);
          const issue = transformAnimationIssue(action);
          if (issue)
            context.addIssue({
              code: "custom",
              path: ["rules", ruleIndex, "actions", actionIndex, "keyframes"],
              message: issue,
            });
        }
        if (action.type === "steer_entity") {
          steeringActors.add(action.entityId);
          if (
            (action.target.type === "entity" &&
              action.target.entityId === action.entityId) ||
            (action.mode === "follow" && action.stopDistance > action.range)
          )
            context.addIssue({
              code: "custom",
              path: ["rules", ruleIndex, "actions", actionIndex],
              message:
                "Steering requires a different target and a reachable stopping distance.",
            });
        }
        if (
          (action.type === "set_variable" || action.type === "add_variable") &&
          !variableNames.has(action.name)
        )
          context.addIssue({
            code: "custom",
            path: ["rules", ruleIndex, "actions", actionIndex, "name"],
            message: `Unknown variable: ${action.name}`,
          });
      }
    }
    // Declarations can appear after actions in authored order, so validate
    // references in a second pass once all names are known.
    for (const [ruleIndex, rule] of program.rules.entries())
      for (const [actionIndex, action] of rule.actions.entries())
        if (
          (action.type === "start_countdown" ||
            action.type === "cancel_countdown") &&
          !countdownNames.has(action.name)
        )
          context.addIssue({
            code: "custom",
            path: ["rules", ruleIndex, "actions", actionIndex, "name"],
            message: `Unknown countdown: ${action.name}`,
          });
    if (impulseTargets.size > GAME_RIGID_BODY_LIMITS.maxImpulsesPerTick)
      context.addIssue({
        code: "custom",
        path: ["rules"],
        message: "Too many dynamic bodies receive rule impulses.",
      });
    if (countdownNames.size > GAME_PROGRAM_LIMITS.maxCountdownNames)
      context.addIssue({
        code: "custom",
        path: ["rules"],
        message: "Too many countdown names.",
      });
    if (steeringActors.size > GAME_PROGRAM_LIMITS.maxSteeringActors)
      context.addIssue({
        code: "custom",
        path: ["rules"],
        message: "Too many rule-driven characters.",
      });
    if (animatedEntities.size > GAME_PROGRAM_LIMITS.maxAnimatedEntities)
      context.addIssue({
        code: "custom",
        path: ["rules"],
        message: "Too many entities with transform keyframes.",
      });
  });

export const gameProgramEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start") }),
  z.object({ type: z.literal("click"), entityId }),
  z.object({ type: z.literal("collision"), entityId }),
  z.object({ type: z.literal("collect"), entityId }),
  z.strictObject(objectContactFields),
  z.object({ type: z.literal("input"), action: inputAction }),
  z.object({
    type: z.literal("tick"),
    delta: z.number().finite().min(0).max(GAME_PROGRAM_LIMITS.maxTickDelta),
  }),
]);

export type GameProgram = z.infer<typeof gameProgramSchema>;
export type GameProgramVariable = z.infer<typeof gameProgramVariableSchema>;
export type GameProgramTrigger = z.infer<typeof gameProgramTriggerSchema>;
export type GameProgramCondition = z.infer<typeof gameProgramConditionSchema>;
export type GameProgramAction = z.infer<typeof gameProgramActionSchema>;
export type GameProgramRule = z.infer<typeof gameProgramRuleSchema>;
export type GameProgramEvent = z.infer<typeof gameProgramEventSchema>;

function isGameModuleCondition(
  condition: GameProgramCondition,
): condition is GameModuleCondition {
  return "moduleId" in condition.operand;
}

export class GameModuleEditError extends Error {
  constructor(
    readonly reason: "missing" | "stale" | "incompatible",
    message: string,
  ) {
    super(message);
    this.name = "GameModuleEditError";
  }
}

/** Replace one module definition and verify all existing rule references. */
export function editGameModule(
  program: GameProgram,
  edit: GameModuleEdit,
): GameProgram {
  const { moduleId, expectedRevision, module } =
    gameModuleEditSchema.parse(edit);
  const modules = program.modules;
  const current = modules?.find(({ id }) => id === moduleId);
  if (!modules || !current)
    throw new GameModuleEditError(
      "missing",
      `Unknown game module: ${moduleId}`,
    );
  if (current.revision !== expectedRevision)
    throw new GameModuleEditError(
      "stale",
      `Game module ${moduleId} has changed. Use revision ${current.revision}.`,
    );
  if (
    module.id !== current.id ||
    module.type !== current.type ||
    module.version !== current.version
  )
    throw new GameModuleEditError(
      "incompatible",
      "A game module edit must retain its ID, type and version.",
    );
  const candidate: GameProgram = {
    ...program,
    modules: modules.map((entry) =>
      entry === current ? { ...module, revision: expectedRevision + 1 } : entry,
    ),
  };
  parseProgram(candidate);
  return candidate;
}
export type GameProgramFrameClock = {
  seconds: number;
  armedCountdowns?: Set<string>;
  armedAnimations?: Set<string>;
};
export type GameObjectContactEvent = Extract<
  GameProgramEvent,
  { type: "object-contact" }
>;
export function gameObjectPairKey(firstId: string, secondId: string) {
  return firstId < secondId
    ? `${firstId}:${secondId}`
    : `${secondId}:${firstId}`;
}
export type GameProgramStatus = "playing" | "won" | "lost";
export type GameProgramVec3 = [number, number, number];
export type GameProgramImpulse = { bodyId: string; impulse: GameProgramVec3 };
export type GameProgramTransform = Partial<
  Record<TransformChannel, GameProgramVec3>
>;
export interface GameProgramCatalogClip {
  readonly clipId: string;
  readonly startedAt: number;
}

export interface GameProgramCatalogAnimation extends GameProgramCatalogClip {
  readonly blendSeconds: number;
  readonly previous?: GameProgramCatalogClip;
}

export type GameProgramEntityOverride = GameProgramTransform & {
  color?: string;
  visible?: boolean;
  lightIntensity?: number;
  catalogAnimation?: GameProgramCatalogAnimation;
};
export type GameProgramAnimationState = {
  action: TransformAnimation;
  elapsed: number;
};
export type GameProgramPathState = {
  points: readonly GameProgramVec3[];
  duration: number;
  loop: boolean;
  elapsed: number;
};
export type GameProgramCheckpoint = Pick<
  GameCheckpointRespawn,
  "moduleId" | "checkpointId"
>;
export type GameProgramState = {
  variables: Readonly<Record<string, number>>;
  modules?: Readonly<Record<string, GameModuleState>>;
  checkpointRespawn?: GameCheckpointRespawn;
  checkpointReached?: GameProgramCheckpoint;
  score: number;
  status: GameProgramStatus;
  lossCountdownName?: string;
  elapsed: number;
  resetCount: number;
  entityOverrides: Readonly<Record<string, GameProgramEntityOverride>>;
  firedRuleIds: readonly string[];
  timerElapsed: Readonly<Record<string, number>>;
  countdowns?: Readonly<Record<string, number>>;
  countdownExpirations?: Readonly<Record<string, number>>;
  pathStates: Readonly<Record<string, GameProgramPathState>>;
  animations?: Readonly<Record<string, GameProgramAnimationState>>;
  steering?: Readonly<Record<string, GameProgramSteering>>;
  poseEpochs?: Readonly<Record<string, number>>;
};

// Project snapshots are immutable after they enter the runtime. Cache the
// normalized schema output by snapshot identity so a 60fps tick loop does not
// reparse the full rule tree on every frame. A changed project must provide a
// new program object, as the rest of the immutable store does.
const parsedProgramCache = new WeakMap<GameProgram, GameProgram>();

function parseProgram(program: GameProgram): GameProgram {
  const cached = parsedProgramCache.get(program);
  if (cached) return cached;
  const parsed = gameProgramSchema.parse(program);
  parsedProgramCache.set(program, parsed);
  return parsed;
}

function collectReferences(program: GameProgram) {
  const parsed = parseProgram(program);
  const entities: string[] = [];
  const variables: string[] = [];
  const seenEntities = new Set<string>();
  const seenVariables = new Set<string>();
  const addEntity = (id: string) => {
    if (!seenEntities.has(id)) {
      seenEntities.add(id);
      entities.push(id);
    }
  };
  const addVariable = (name: string) => {
    if (!seenVariables.has(name)) {
      seenVariables.add(name);
      variables.push(name);
    }
  };
  for (const { id } of parsed.physics?.bodies ?? []) addEntity(id);
  for (const rule of parsed.rules) {
    if (
      rule.trigger.type === "click" ||
      rule.trigger.type === "collision" ||
      rule.trigger.type === "collect"
    )
      addEntity(rule.trigger.entityId);
    if (rule.trigger.type === "object-contact") {
      addEntity(rule.trigger.firstId);
      addEntity(rule.trigger.secondId);
    }
    for (const condition of rule.conditions)
      if (condition.operand.type === "variable")
        addVariable(condition.operand.name);
    for (const action of rule.actions) {
      if (action.type === "set_variable" || action.type === "add_variable")
        addVariable(action.name);
      if (
        action.type === "set_color" ||
        action.type === "set_light" ||
        action.type === "set_animation" ||
        action.type === "apply_impulse" ||
        action.type === "set_visibility" ||
        action.type === "set_position" ||
        action.type === "move_path" ||
        action.type === "animate_transform" ||
        action.type === "steer_entity" ||
        action.type === "stop_motion"
      )
        addEntity(action.entityId);
      if (action.type === "steer_entity" && action.target.type === "entity")
        addEntity(action.target.entityId);
    }
  }
  return { entities, variables };
}

/** Return entity IDs in first-reference order for project validation. */
export function collectGameProgramEntityIds(program: GameProgram): string[] {
  return collectReferences(program).entities;
}

/** Return variable names used by conditions/actions in first-reference order. */
export function collectGameProgramVariableNames(
  program: GameProgram,
): string[] {
  return collectReferences(program).variables;
}

/**
 * Validate all entity references against the current project. This must be
 * rerun when entities are removed or replaced; a seed entity ID is valid while
 * it exists in the project, even if its geometry is still loading.
 */
export function validateGameProgramReferences(
  program: GameProgram,
  entityIds: Iterable<string>,
): void {
  const parsed = parseProgram(program);
  const known = new Set(entityIds);
  for (const id of collectGameProgramEntityIds(parsed))
    if (!known.has(id)) throw new Error(`Unknown game-program entity: ${id}`);
}

function initialTimerElapsed(program: GameProgram): Record<string, number> {
  const timers = createDictionary<number>();
  for (const rule of program.rules)
    if (rule.trigger.type === "timer") timers[rule.id] = 0;
  return timers;
}

function createDictionary<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function copyDictionary<T>(
  source: Readonly<Record<string, T>>,
): Record<string, T> {
  return Object.assign(createDictionary<T>(), source);
}

/** Trusted entry values validated by the campaign runtime for this program. */
export type GameProgramEntry = Pick<GameProgramState, "score" | "modules">;

function entryModules(program: GameProgram, entry?: GameProgramEntry) {
  const modules = createGameModuleStates(program.modules);
  if (modules && entry?.modules) Object.assign(modules, entry.modules);
  return modules;
}

/** Create an isolated runtime state; program edits do not mutate this state. */
export function createGameProgramState(
  program: GameProgram,
  entry?: GameProgramEntry,
): GameProgramState {
  const parsed = parseProgram(program);
  const modules = entryModules(parsed, entry);
  const variables = createDictionary<number>();
  for (const variable of parsed.variables)
    variables[variable.name] = variable.initial;
  return {
    variables,
    ...(modules && { modules }),
    score: entry?.score ?? 0,
    status: "playing",
    elapsed: 0,
    resetCount: 0,
    entityOverrides: createDictionary<GameProgramEntityOverride>(),
    firedRuleIds: [],
    timerElapsed: initialTimerElapsed(parsed),
    pathStates: createDictionary<GameProgramPathState>(),
  };
}

function clampNumeric(value: number): number {
  if (!Number.isFinite(value))
    throw new Error("Game-program numeric value must be finite.");
  return Math.max(
    -GAME_PROGRAM_LIMITS.maxNumericValue,
    Math.min(GAME_PROGRAM_LIMITS.maxNumericValue, value),
  );
}

function samePosition(
  left: readonly number[] | undefined,
  right: readonly number[] | undefined,
) {
  if (!left || !right) return left === right;
  return Boolean(
    left &&
    left.length === right.length &&
    left.every((value, index) => value === right[index]),
  );
}

function interpolatePath(path: GameProgramPathState): GameProgramVec3 {
  const progress = Math.max(0, Math.min(1, path.elapsed / path.duration));
  const explicitlyClosed = samePosition(
    path.points[0],
    path.points[path.points.length - 1],
  );
  const segmentCount =
    path.loop && !explicitlyClosed
      ? path.points.length
      : path.points.length - 1;
  const scaled = progress * segmentCount;
  const segment = Math.min(segmentCount - 1, Math.floor(scaled));
  const amount = scaled - segment;
  const from = path.points[segment];
  const to =
    path.loop && !explicitlyClosed
      ? path.points[(segment + 1) % path.points.length]
      : path.points[segment + 1];
  return interpolateVec3(from, to, amount);
}

function interpolateVec3(
  from: GameProgramVec3,
  to: GameProgramVec3,
  amount: number,
): GameProgramVec3 {
  return [
    from[0] + (to[0] - from[0]) * amount,
    from[1] + (to[1] - from[1]) * amount,
    from[2] + (to[2] - from[2]) * amount,
  ];
}

function sampleAnimation(
  action: TransformAnimation,
  seconds: number,
): GameProgramVec3 {
  const { keyframes } = action;
  const next = keyframes.findIndex((frame) => frame.seconds > seconds);
  if (next < 0) return [...keyframes.at(-1)!.value];
  const from = keyframes[next - 1];
  const to = keyframes[next];
  const t = (seconds - from.seconds) / (to.seconds - from.seconds);
  const amount = from.easing === "ease-in-out" ? t * t * (3 - 2 * t) : t;
  return interpolateVec3(from.value, to.value, amount);
}

function triggerMatches(trigger: GameProgramTrigger, event: GameProgramEvent) {
  if (event.type === "tick") return false;
  if (trigger.type !== event.type) return false;
  if (trigger.type === "start") return true;
  if (trigger.type === "input" && event.type === "input")
    return trigger.action === event.action;
  if (trigger.type === "object-contact" && event.type === "object-contact")
    return (
      trigger.phase === event.phase &&
      ((trigger.firstId === event.firstId &&
        trigger.secondId === event.secondId) ||
        (trigger.firstId === event.secondId &&
          trigger.secondId === event.firstId))
    );
  if (
    (trigger.type === "click" ||
      trigger.type === "collision" ||
      trigger.type === "collect") &&
    (event.type === "click" ||
      event.type === "collision" ||
      event.type === "collect")
  )
    return trigger.entityId === event.entityId;
  return false;
}

/**
 * Apply one deterministic event. Timer catch-up discards excess overdue
 * firings after the bounded per-rule limit, preventing a long suspended tab
 * from creating unbounded actions. `reset` clears runtime state and halts the
 * current event; it never recursively evaluates start rules.
 */
export function stepGameProgram(
  program: GameProgram,
  state: GameProgramState,
  event: GameProgramEvent,
  frameClock?: GameProgramFrameClock,
  entry?: GameProgramEntry,
  impulses?: GameProgramImpulse[],
): GameProgramState {
  const parsed = parseProgram(program);
  const parsedEvent = gameProgramEventSchema.parse(event);
  let variables: Record<string, number> | undefined;
  let modules: Record<string, GameModuleState> | undefined;
  let checkpointRespawn = state.checkpointRespawn;
  let checkpointReached = state.checkpointReached;
  let score = state.score;
  let status = state.status;
  let lossCountdownName = state.lossCountdownName;
  let elapsed = state.elapsed;
  let resetCount = state.resetCount ?? 0;
  let entityOverrides: Record<string, GameProgramEntityOverride> | undefined;
  let firedRuleIds: string[] | undefined;
  let timerElapsed: Record<string, number> | undefined;
  let countdowns: Record<string, number> | undefined;
  let countdownExpirations: Record<string, number> | undefined;
  let pathStates: Record<string, GameProgramPathState> | undefined;
  let animations: Record<string, GameProgramAnimationState> | undefined;
  let deferredAnimations = frameClock?.armedAnimations;
  let steering: Record<string, GameProgramSteering> | undefined;
  let poseEpochs: Record<string, number> | undefined;
  let changed = false;
  let halted = false;
  let actionCount = 0;

  const currentVariables = () => variables ?? state.variables;
  const currentModules = () => modules ?? state.modules;
  const currentOverrides = () => entityOverrides ?? state.entityOverrides;
  const currentFired = () => firedRuleIds ?? state.firedRuleIds;
  const currentTimers = () => timerElapsed ?? state.timerElapsed;
  const currentCountdowns = () => countdowns ?? state.countdowns ?? {};
  const currentCountdownExpirations = () =>
    countdownExpirations ?? state.countdownExpirations ?? {};
  const currentPaths = () => pathStates ?? state.pathStates;
  const currentAnimations = () => animations ?? state.animations;
  const currentSteering = () => steering ?? state.steering;
  const ensureVariables = () => (variables ??= copyDictionary(state.variables));
  const ensureOverrides = () =>
    (entityOverrides ??= copyDictionary(state.entityOverrides));
  const ensureFired = () => (firedRuleIds ??= [...state.firedRuleIds]);
  const ensureTimers = () =>
    (timerElapsed ??= copyDictionary(state.timerElapsed));
  const ensureCountdowns = () =>
    (countdowns ??= copyDictionary(state.countdowns ?? {}));
  const ensureCountdownExpirations = () =>
    (countdownExpirations ??= copyDictionary(state.countdownExpirations ?? {}));
  const ensurePaths = () => (pathStates ??= copyDictionary(state.pathStates));
  const ensureAnimations = () =>
    (animations ??= copyDictionary(state.animations ?? {}));
  const ensureSteering = () =>
    (steering ??= copyDictionary(state.steering ?? {}));
  const markPoseJump = (id: string, pose: GameProgramTransform) => {
    const previous = currentOverrides()[id];
    if (
      transformChannels.every(
        (channel) =>
          pose[channel] === undefined ||
          samePosition(previous?.[channel], pose[channel]),
      )
    )
      return;
    poseEpochs ??= copyDictionary(state.poseEpochs ?? {});
    poseEpochs[id] = (poseEpochs[id] ?? 0) + 1;
  };

  const setVariable = (name: string, value: number) => {
    const bounded = clampNumeric(value);
    if (currentVariables()[name] === bounded) return;
    ensureVariables()[name] = bounded;
    changed = true;
  };
  const setScore = (value: number) => {
    const bounded = clampNumeric(value);
    if (score === bounded) return;
    score = bounded;
    changed = true;
  };
  const setOverride = (entityId: string, patch: GameProgramEntityOverride) => {
    const overrides = currentOverrides();
    const previous = Object.prototype.hasOwnProperty.call(overrides, entityId)
      ? overrides[entityId]
      : {};
    const next: GameProgramEntityOverride = { ...previous, ...patch };
    if (
      previous.color === next.color &&
      previous.lightIntensity === next.lightIntensity &&
      previous.catalogAnimation === next.catalogAnimation &&
      previous.visible === next.visible &&
      transformChannels.every((channel) =>
        samePosition(previous[channel], next[channel]),
      )
    )
      return;
    ensureOverrides()[entityId] = next;
    changed = true;
  };
  const reset = () => {
    const initialVariables = createDictionary<number>();
    for (const variable of parsed.variables)
      initialVariables[variable.name] = variable.initial;
    variables = initialVariables;
    modules = entryModules(parsed, entry);
    checkpointRespawn = undefined;
    checkpointReached = undefined;
    score = entry?.score ?? 0;
    status = "playing";
    lossCountdownName = undefined;
    elapsed = 0;
    resetCount = Math.min(Number.MAX_SAFE_INTEGER, resetCount + 1);
    entityOverrides = createDictionary<GameProgramEntityOverride>();
    firedRuleIds = [];
    timerElapsed = initialTimerElapsed(parsed);
    countdowns = createDictionary<number>();
    countdownExpirations = createDictionary<number>();
    pathStates = createDictionary<GameProgramPathState>();
    animations = createDictionary<GameProgramAnimationState>();
    steering = createDictionary<GameProgramSteering>();
    poseEpochs = createDictionary<number>();
    changed = true;
    halted = true;
  };
  const conditionsPass = (rule: GameProgramRule) =>
    rule.conditions.every((condition) => {
      if (isGameModuleCondition(condition))
        return gameModuleConditionPasses(condition, currentModules());
      const left =
        condition.operand.type === "score"
          ? score
          : currentVariables()[condition.operand.name];
      return compareGameValues(left, condition.comparison, condition.value);
    });

  const stopPath = (entityId: string) => {
    if (!Object.hasOwn(currentPaths(), entityId)) return;
    delete ensurePaths()[entityId];
    changed = true;
  };
  const stopSteering = (entityId: string) => {
    const active = currentSteering();
    if (!active || !Object.hasOwn(active, entityId)) return;
    delete ensureSteering()[entityId];
    changed = true;
  };
  const stopAnimation = (entityId: string, channel: TransformChannel) => {
    const active = currentAnimations();
    const key = `${entityId}:${channel}`;
    if (!active || !Object.hasOwn(active, key)) return;
    delete ensureAnimations()[key];
    changed = true;
  };

  const applyAction = (
    action: GameProgramAction,
    expiredCountdown?: string,
  ) => {
    if (halted && action.type !== "reset") return;
    if (status !== "playing" && action.type !== "reset") return;
    actionCount += 1;
    if (actionCount > GAME_PROGRAM_LIMITS.maxActionsPerStep)
      throw new Error("Game-program action budget exceeded.");
    if ("moduleId" in action) {
      const states = currentModules();
      const definition = parsed.modules?.find(
        ({ id }) => id === action.moduleId,
      );
      if (!definition || !states || !Object.hasOwn(states, action.moduleId))
        return;
      if (
        action.type === "set_checkpoint" &&
        definition.type === "checkpoints" &&
        (checkpointReached?.moduleId !== action.moduleId ||
          checkpointReached.checkpointId !== action.checkpointId)
      ) {
        checkpointReached = {
          moduleId: action.moduleId,
          checkpointId: action.checkpointId,
        };
        changed = true;
      }
      const result = applyGameModuleAction(
        action,
        definition,
        states[action.moduleId],
      );
      if (!result) return;
      (modules ??= copyDictionary(states))[action.moduleId] = result.state;
      if (result.respawn) checkpointRespawn = result.respawn;
      changed = true;
      return;
    }
    switch (action.type) {
      case "set_variable":
        setVariable(action.name, action.value);
        break;
      case "add_variable":
        setVariable(
          action.name,
          (currentVariables()[action.name] ?? 0) + action.amount,
        );
        break;
      case "add_score":
        setScore(score + action.amount);
        break;
      case "win":
        if (status !== "won") {
          status = "won";
          changed = true;
        }
        break;
      case "lose":
        if (status !== "lost") {
          status = "lost";
          lossCountdownName = expiredCountdown;
          changed = true;
        }
        break;
      case "reset":
        reset();
        break;
      case "set_light":
        setOverride(action.entityId, { lightIntensity: action.intensity });
        break;
      case "set_animation": {
        const previous = currentOverrides()[action.entityId]?.catalogAnimation;
        if (previous?.clipId === action.clipId) break;
        setOverride(action.entityId, {
          catalogAnimation: {
            clipId: action.clipId,
            startedAt: elapsed,
            blendSeconds: action.blendSeconds ?? 0.15,
            ...(previous
              ? {
                  previous: {
                    clipId: previous.clipId,
                    startedAt: previous.startedAt,
                  },
                }
              : {}),
          },
        });
        break;
      }
      case "set_color":
        setOverride(action.entityId, { color: action.color });
        break;
      case "set_visibility":
        setOverride(action.entityId, { visible: action.visible });
        break;
      case "apply_impulse":
        impulses?.push({
          bodyId: action.entityId,
          impulse: [...action.impulse],
        });
        break;
      case "set_position":
        markPoseJump(action.entityId, { position: action.position });
        setOverride(action.entityId, { position: [...action.position] });
        stopPath(action.entityId);
        stopSteering(action.entityId);
        stopAnimation(action.entityId, "position");
        break;
      case "move_path": {
        stopSteering(action.entityId);
        stopAnimation(action.entityId, "position");
        const path: GameProgramPathState = {
          points: action.points.map((point) => [...point] as GameProgramVec3),
          duration: action.duration,
          loop: action.loop,
          elapsed: 0,
        };
        ensurePaths()[action.entityId] = path;
        markPoseJump(action.entityId, { position: path.points[0] });
        setOverride(action.entityId, { position: [...path.points[0]] });
        changed = true;
        break;
      }
      case "animate_transform": {
        const { entityId, channel, keyframes } = action;
        const key = `${entityId}:${channel}`;
        if (channel === "position") {
          stopPath(entityId);
          stopSteering(entityId);
        }
        const pose = { [channel]: [...keyframes[0].value] };
        markPoseJump(entityId, pose);
        setOverride(entityId, pose);
        ensureAnimations()[key] = { action, elapsed: 0 };
        if (expiredCountdown !== undefined) deferredAnimations?.delete(key);
        else if (frameClock || parsedEvent.type === "tick") {
          (deferredAnimations ??= new Set()).add(key);
          if (frameClock) frameClock.armedAnimations = deferredAnimations;
        }
        changed = true;
        break;
      }
      case "steer_entity":
        stopPath(action.entityId);
        stopAnimation(action.entityId, "position");
        if (currentSteering()?.[action.entityId] !== action) {
          ensureSteering()[action.entityId] = action;
          changed = true;
        }
        break;
      case "stop_motion":
        stopPath(action.entityId);
        stopSteering(action.entityId);
        for (const channel of transformChannels)
          stopAnimation(action.entityId, channel);
        break;
      case "start_countdown":
        if (frameClock && parsedEvent.type !== "tick")
          (frameClock.armedCountdowns ??= new Set()).add(action.name);
        if (currentCountdowns()[action.name] !== action.seconds) {
          ensureCountdowns()[action.name] = action.seconds;
          changed = true;
        }
        break;
      case "cancel_countdown":
        if (Object.hasOwn(currentCountdowns(), action.name)) {
          delete ensureCountdowns()[action.name];
          changed = true;
        }
        break;
    }
  };
  const applyRule = (rule: GameProgramRule, expiredCountdown?: string) => {
    if (halted || !conditionsPass(rule)) return;
    for (const action of rule.actions) {
      applyAction(action, expiredCountdown);
      if (halted) break;
    }
  };
  const markFired = (ruleId: string) => {
    if (currentFired().includes(ruleId)) return false;
    ensureFired().push(ruleId);
    changed = true;
    return true;
  };

  if (parsedEvent.type === "tick") {
    const delta = parsedEvent.delta;
    const activeSeconds = frameClock?.seconds ?? delta;
    let dueCountdowns: { name: string; remaining: number }[] | undefined;
    // Capture deadlines before legacy timers run. Clocks armed by start or
    // input on this browser frame were not running during its measured gap.
    if (activeSeconds > 0 && status === "playing" && state.countdowns) {
      for (const [name, remaining] of Object.entries(state.countdowns)) {
        if (frameClock?.armedCountdowns?.has(name)) continue;
        if (remaining <= activeSeconds + 1e-9) {
          (dueCountdowns ??= []).push({ name, remaining });
          delete ensureCountdowns()[name];
        } else ensureCountdowns()[name] = remaining - activeSeconds;
        changed = true;
      }
    }
    dueCountdowns?.sort(
      (left, right) =>
        left.remaining - right.remaining ||
        (left.name < right.name ? -1 : left.name > right.name ? 1 : 0),
    );

    // Keyframed poses share active time with named countdowns. A late
    // render frame stops at the authored deadline if that deadline ends play.
    let animationTime = 0;
    const advanceAnimationsTo = (seconds: number) => {
      const animationDelta = Math.min(seconds, activeSeconds) - animationTime;
      if (animationDelta <= 0 || status !== "playing") return;
      animationTime += animationDelta;
      const active = currentAnimations();
      if (!active) return;
      for (const [key, { action, elapsed }] of Object.entries(active)) {
        if (deferredAnimations?.has(key)) continue;
        const duration = action.keyframes.at(-1)!.seconds;
        const total = elapsed + animationDelta;
        const period = action.mode === "ping-pong" ? 2 * duration : duration;
        const finished = action.mode === "once" && total >= duration - 1e-9;
        const next = finished ? duration : total % period;
        const time =
          action.mode === "ping-pong" ? Math.min(next, period - next) : next;
        setOverride(action.entityId, {
          [action.channel]: sampleAnimation(action, time),
        });
        if (finished) delete ensureAnimations()[key];
        else ensureAnimations()[key] = { action, elapsed: next };
        changed = true;
      }
    };
    advanceAnimationsTo(dueCountdowns?.[0]?.remaining ?? activeSeconds);

    if (delta > 0) {
      const nextElapsed = Math.min(
        GAME_PROGRAM_LIMITS.maxElapsed,
        elapsed + delta,
      );
      if (nextElapsed !== elapsed) {
        elapsed = nextElapsed;
        changed = true;
      }
      if (status === "playing") {
        for (const [entityId, path] of Object.entries(currentPaths())) {
          const nextElapsed = path.loop
            ? (path.elapsed + delta) % path.duration
            : Math.min(path.duration, path.elapsed + delta);
          const nextPath = { ...path, elapsed: nextElapsed };
          ensureOverrides();
          setOverride(entityId, { position: interpolatePath(nextPath) });
          if (path.loop || nextElapsed < path.duration)
            ensurePaths()[entityId] = nextPath;
          else delete ensurePaths()[entityId];
          changed = true;
        }

        for (const rule of parsed.rules) {
          if (halted || rule.trigger.type !== "timer") continue;
          const trigger = rule.trigger;
          const timers = currentTimers();
          const previousElapsed = Object.prototype.hasOwnProperty.call(
            timers,
            rule.id,
          )
            ? timers[rule.id]
            : 0;
          const total = previousElapsed + delta;
          // Treat a quotient within the same tolerance as an integer. Decimal
          // periods such as 0.1 otherwise make 0.3 / 0.1 evaluate to 2.999…
          // and silently discard a due firing.
          const due = Math.floor(total / trigger.seconds + 1e-9);
          if (due <= 0) {
            if (total !== previousElapsed) {
              ensureTimers()[rule.id] = total;
              changed = true;
            }
            continue;
          }
          const remainder = total % trigger.seconds;
          // Decimal timer periods can leave a nearly-full-period remainder
          // after an exact catch-up in binary floating point (for example,
          // 60 % 0.1). Keep the observable clock stable at the boundary.
          ensureTimers()[rule.id] =
            remainder < 1e-9 || trigger.seconds - remainder < 1e-9
              ? 0
              : remainder;
          changed = true;
          if (!trigger.repeat) {
            if (!markFired(rule.id)) continue;
            applyRule(rule);
            continue;
          }
          const firings = Math.min(
            due,
            GAME_PROGRAM_LIMITS.maxTimerCatchupPerRule,
          );
          for (let index = 0; index < firings && !halted; index += 1)
            applyRule(rule);
        }
      }
    }

    // Legacy elapsed-timer handlers run before countdown deliveries, which
    // use the original deadlines even if a handler rearms a due clock.
    if (dueCountdowns) {
      for (const due of dueCountdowns) {
        if (halted || status !== "playing") break;
        advanceAnimationsTo(due.remaining);
        const expirations = currentCountdownExpirations();
        const previous = Object.hasOwn(expirations, due.name)
          ? expirations[due.name]
          : 0;
        const bounded = Math.min(
          GAME_PROGRAM_LIMITS.maxNumericValue,
          previous + 1,
        );
        if (bounded !== previous) {
          ensureCountdownExpirations()[due.name] = bounded;
          changed = true;
        }
        for (const rule of parsed.rules) {
          if (
            halted ||
            status !== "playing" ||
            rule.trigger.type !== "countdown" ||
            rule.trigger.name !== due.name
          )
            continue;
          applyRule(rule, due.name);
        }
      }
    }
    if (!halted) advanceAnimationsTo(activeSeconds);
  } else {
    for (const rule of parsed.rules) {
      if (!triggerMatches(rule.trigger, parsedEvent)) continue;
      if (rule.trigger.type === "start" && !markFired(rule.id)) continue;
      applyRule(rule);
      if (halted) break;
    }
  }

  // Each event sends the player to one destination, even if several rules
  // requested a respawn. A full reset discards that pending relocation.
  if (
    modules &&
    checkpointRespawn &&
    checkpointRespawn !== state.checkpointRespawn
  ) {
    const { moduleId, checkpointId } = checkpointRespawn;
    modules[moduleId] = recordGameCheckpointRespawn(
      modules[moduleId],
      checkpointId,
    );
  }
  if (!changed) return state;
  const activeSteering = currentSteering();
  const activeAnimations = currentAnimations();
  const activeModules = currentModules();
  const activeCountdowns = countdowns ?? state.countdowns;
  const observedCountdownExpirations =
    countdownExpirations ?? state.countdownExpirations;
  return {
    variables: variables ?? state.variables,
    ...(activeModules && { modules: activeModules }),
    ...(checkpointRespawn && { checkpointRespawn }),
    ...(checkpointReached && { checkpointReached }),
    score,
    status,
    ...(lossCountdownName === undefined ? {} : { lossCountdownName }),
    elapsed,
    resetCount,
    entityOverrides: entityOverrides ?? state.entityOverrides,
    firedRuleIds: firedRuleIds ?? state.firedRuleIds,
    timerElapsed: timerElapsed ?? state.timerElapsed,
    ...(activeCountdowns && Object.keys(activeCountdowns).length
      ? { countdowns: activeCountdowns }
      : {}),
    ...(observedCountdownExpirations &&
    Object.keys(observedCountdownExpirations).length
      ? { countdownExpirations: observedCountdownExpirations }
      : {}),
    pathStates: pathStates ?? state.pathStates,
    ...(activeAnimations && Object.keys(activeAnimations).length
      ? { animations: activeAnimations }
      : {}),
    ...(activeSteering && Object.keys(activeSteering).length
      ? { steering: activeSteering }
      : {}),
    ...(poseEpochs === undefined
      ? state.poseEpochs
        ? { poseEpochs: state.poseEpochs }
        : {}
      : Object.keys(poseEpochs).length
        ? { poseEpochs }
        : {}),
  };
}
