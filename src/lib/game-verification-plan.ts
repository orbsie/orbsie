import { CATALOG_CLIP_ID_PATTERN } from "./catalog-runtime-profile.mjs";
import { z } from "zod";
import { authoringPlaytestSegmentsSchema } from "./authoring-playtest-input";
import {
  GAME_PROGRAM_LIMITS,
  gameCountdownNameSchema,
  gameProgramVariableSchema,
  type GameProgram,
} from "./game-program";
import {
  createGameModuleStates,
  gameModuleConditionIssue,
  gameModuleConditionPasses,
  gameModuleConditionSchema,
  gameModuleIdSchema,
} from "./game-modules";

const caseId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const entityId = z.string().regex(/^[\w-]{1,80}$/);
export const MAX_VERIFICATION_FRAMES = 1500;
export const MAX_GRID_ROUTE_FRAMES = 900;
const MAX_NEUTRAL_WIN_FRAMES = 900;
const numericExpectation = {
  comparison: z.enum(["eq", "gte", "lte"]),
  value: z
    .number()
    .min(-GAME_PROGRAM_LIMITS.maxNumericValue)
    .max(GAME_PROGRAM_LIMITS.maxNumericValue),
};
const traversalWaypointSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("land"), entityId }),
  z.strictObject({ type: z.literal("bounce"), entityId }),
  z.strictObject({ type: z.literal("touch"), entityId }),
  z.strictObject({
    type: z.literal("ride"),
    entityId,
    minMeters: z.number().min(0.05).max(100),
  }),
]);
const checkSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("input-response") }),
  z.strictObject({
    type: z.literal("light-intensity"),
    entityId,
    ...numericExpectation,
    inputDependent: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal("jump") }),
  z.strictObject({
    type: z.literal("outcome"),
    outcome: z.enum(["won", "lost", "playing"]),
  }),
  z.strictObject({
    type: z.literal("input-dependent-win"),
    neutralFrames: z.number().int().min(1).max(MAX_NEUTRAL_WIN_FRAMES),
  }),
  z.strictObject({ type: z.literal("score"), ...numericExpectation }),
  z.strictObject({
    type: z.literal("collect"),
    entityId,
  }),
  z.strictObject({ type: z.literal("collect-after-input"), entityId }),
  z
    .strictObject({
      type: z.literal("grid-blocker"),
      entityId,
      targetId: entityId,
      fromId: entityId.optional(),
    })
    .refine(
      ({ entityId, targetId, fromId }) =>
        entityId !== targetId && fromId !== entityId && fromId !== targetId,
      "The blocker, target and optional checkpoint need distinct IDs.",
    ),
  z.strictObject({
    type: z.literal("entity-moved"),
    entityId,
    minMeters: z.number().min(0.05).max(1000),
    inputDependent: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("entity-position"),
    entityId,
    position: z.tuple([z.number(), z.number(), z.number()]),
    up: z.tuple([z.number(), z.number(), z.number()]).optional(),
  }),
  z.strictObject({
    type: z.literal("catalog-clip"),
    entityId,
    clipId: z.string().regex(CATALOG_CLIP_ID_PATTERN),
    inputDependent: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("planet-walk"),
    minMeters: z.number().min(0.05).max(100),
  }),
  z.strictObject({
    type: z.literal("traverse"),
    waypoints: z.array(traversalWaypointSchema).min(1).max(8),
  }),
  z.strictObject({
    type: z.literal("object-contact"),
    firstId: entityId,
    secondId: entityId,
    phase: z.enum(["enter", "exit"]),
  }),
  z.strictObject({
    type: z.literal("countdown-expirations"),
    name: gameCountdownNameSchema,
    count: z.number().int().min(0).max(GAME_PROGRAM_LIMITS.maxNumericValue),
  }),
  z.strictObject({
    type: z.literal("variable"),
    name: gameProgramVariableSchema.shape.name,
    ...numericExpectation,
  }),
  z.strictObject({
    type: z.literal("module-state"),
    condition: gameModuleConditionSchema,
  }),
  z.strictObject({
    type: z.literal("checkpoint-respawn"),
    moduleId: gameModuleIdSchema,
    checkpointId: gameModuleIdSchema,
    count: z.number().int().min(0).max(GAME_PROGRAM_LIMITS.maxNumericValue),
  }),
  z.strictObject({ type: z.literal("restart") }),
  z.strictObject({ type: z.literal("restart-replay") }),
]);

const gridVerificationRouteSchema = z
  .strictObject({
    targets: z
      .array(entityId)
      .min(1)
      .max(12)
      .refine(
        (targets) => new Set(targets).size === targets.length,
        "Grid route targets must be distinct.",
      ),
    clickTargets: z.array(entityId).max(12).optional(),
    settleFrames: z.number().int().min(1).max(180).optional(),
  })
  .refine(
    ({ targets, clickTargets = [] }) =>
      new Set(clickTargets).size === clickTargets.length &&
      clickTargets.every((id) => targets.includes(id)),
    {
      path: ["clickTargets"],
      message: "Click targets must be distinct grid route targets.",
    },
  );
const caseSchema = z.strictObject({
  id: caseId,
  checks: z.array(checkSchema).min(1).max(8),
});

export const gameVerificationPlanSchema = z
  .strictObject({
    version: z.literal(1),
    cases: z
      .array(
        z.union([
          caseSchema.extend({ segments: authoringPlaytestSegmentsSchema }),
          caseSchema.extend({ gridRoute: gridVerificationRouteSchema }),
        ]),
      )
      .min(1)
      .max(4),
  })
  .refine(
    ({ cases }) =>
      new Set(cases.map(({ id }) => id)).size === cases.length &&
      cases.reduce(
        (total, test) =>
          total +
          ("segments" in test
            ? test.segments.reduce((count, { frames }) => count + frames, 0)
            : 0),
        0,
      ) <= MAX_VERIFICATION_FRAMES &&
      cases.reduce((total, { checks }) => total + checks.length, 0) <= 16,
    "Game verification exceeds its case, frame or check budget.",
  );

export type GameVerificationPlan = z.infer<typeof gameVerificationPlanSchema>;
export type GridVerificationRoute = z.infer<typeof gridVerificationRouteSchema>;
export type GameVerificationCheck = z.infer<typeof checkSchema>;
export type GameTraversalWaypoint = z.infer<typeof traversalWaypointSchema>;

export function gameVerificationCheckLabel(check: GameVerificationCheck) {
  switch (check.type) {
    case "input-response":
      return "controls";
    case "jump":
      return "jumping";
    case "outcome":
      if (check.outcome === "playing") return "round still in progress";
      return check.outcome === "won" ? "win" : "loss";
    case "input-dependent-win":
      return "input-driven win";
    case "score":
      return "score";
    case "collect":
      return "collection";
    case "collect-after-input":
      return "input-driven collection";
    case "grid-blocker":
      return "required passage";
    case "entity-moved":
      return "object movement";
    case "entity-position":
      return "object placement";
    case "catalog-clip":
      return "animation clip";
    case "planet-walk":
      return "spherical traversal";
    case "traverse":
      return "traversal";
    case "object-contact":
      return check.phase === "enter" ? "object contact" : "object separation";
    case "countdown-expirations":
      return "countdown timing";
    case "light-intensity":
      return "light intensity";
    case "variable":
      return "game progress";
    case "module-state":
      return "game module state";
    case "checkpoint-respawn":
      return "checkpoint recovery";
    case "restart":
      return "restart";
    case "restart-replay":
      return "second round";
  }
}

function differsFromInitial(
  check: Extract<GameVerificationCheck, { type: "score" | "variable" }>,
  initial: number,
) {
  if (check.comparison === "eq") return initial !== check.value;
  if (check.comparison === "gte") return initial < check.value;
  return initial > check.value;
}

const openEnded =
  /\b(?:sandbox|free[ -]roam|open[ -]ended|no (?:win condition|objectives?))\b/i;
const jumpingTraversal =
  /\b(?:jump|hop|leap)(?:s|ing|ed|ped|ping)?\s+(?:up|over|onto|across|between)\b/i;
const noJumping = /\b(?:no|without|never)\s+(?:player\s+)?(?:jump|hop|leap)/i;
const actionToWin =
  /\b(?:win by\s+(?:collecting|reaching|jumping|pressing|clicking|defeating|delivering|placing|solving)|(?:player|you) must .{1,160}? to win|win only (?:after|when)\s+(?:the player|you))\b/i;
const autonomousWin =
  /\b(?:autoplay|auto-play|autonomous|without (?:player )?input|win by (?:waiting|doing nothing))\b/i;

/** Check scope against the authored program as well as the proposed traces. */
export function missingGameVerificationCoverage(
  program: GameProgram,
  plan: GameVerificationPlan,
  prompt: string,
): string[] {
  const checks = plan.cases.flatMap(({ checks }) => checks);
  const missing: string[] = [];
  const actions = program.rules.flatMap(({ actions }) => actions);
  if (!checks.some(({ type }) => type === "input-response"))
    missing.push("controls");
  if (
    !checks.some(({ type }) => type === "restart" || type === "restart-replay")
  )
    missing.push("restart");
  if (
    actionToWin.test(prompt) &&
    !autonomousWin.test(prompt) &&
    !checks.some(({ type }) => type === "input-dependent-win")
  )
    missing.push("input-driven win");
  if (
    jumpingTraversal.test(prompt) &&
    !noJumping.test(prompt) &&
    !plan.cases.some(
      (scenario) =>
        "segments" in scenario &&
        scenario.segments.some(({ held }) => held.includes("jump")) &&
        scenario.checks.some(({ type }) => type === "jump"),
    )
  )
    missing.push("jumping");
  for (const [action, outcome, label] of [
    ["win", "won", "win"],
    ["lose", "lost", "loss"],
  ] as const) {
    if (
      actions.some(({ type }) => type === action) &&
      !checks.some(
        (check) =>
          (check.type === "outcome" && check.outcome === outcome) ||
          (check.type === "input-dependent-win" && outcome === "won"),
      )
    )
      missing.push(label);
  }
  const meaningfulScore = checks.some(
    (check) => check.type === "score" && differsFromInitial(check, 0),
  );
  if (
    actions.some(
      (action) => action.type === "add_score" && action.amount !== 0,
    ) &&
    !meaningfulScore
  )
    missing.push("score");
  const hasObjective =
    actions.some(({ type }) => type === "win" || type === "lose") ||
    meaningfulScore ||
    checks.some((check) => {
      if (
        (check.type === "light-intensity" && check.inputDependent) ||
        check.type === "collect" ||
        check.type === "collect-after-input" ||
        check.type === "grid-blocker" ||
        check.type === "entity-moved" ||
        check.type === "planet-walk" ||
        (check.type === "catalog-clip" && check.inputDependent) ||
        check.type === "object-contact" ||
        check.type === "traverse"
      )
        return true;
      if (
        check.type === "module-state" ||
        check.type === "checkpoint-respawn"
      ) {
        const modules = new Map(
          (program.modules ?? []).map((module) => [module.id, module]),
        );
        if (check.type === "module-state")
          return (
            !gameModuleConditionIssue(check.condition, modules) &&
            !gameModuleConditionPasses(
              check.condition,
              createGameModuleStates(program.modules),
            )
          );
        const module = modules.get(check.moduleId);
        return (
          check.count > 0 &&
          module?.type === "checkpoints" &&
          module.checkpoints.some(({ id }) => id === check.checkpointId)
        );
      }
      if (check.type !== "variable") return false;
      const initial = program.variables.find(
        ({ name }) => name === check.name,
      )?.initial;
      return initial !== undefined && differsFromInitial(check, initial);
    });
  if (!hasObjective && !openEnded.test(prompt)) missing.push("objective");
  return missing;
}
