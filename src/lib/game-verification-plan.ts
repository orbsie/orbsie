import { z } from "zod";
import { authoringPlaytestSegmentsSchema } from "./authoring-playtest-input";
import {
  GAME_PROGRAM_LIMITS,
  gameCountdownNameSchema,
  gameProgramVariableSchema,
  type GameProgram,
} from "./game-program";

const caseId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const numericExpectation = {
  comparison: z.enum(["eq", "gte", "lte"]),
  value: z
    .number()
    .min(-GAME_PROGRAM_LIMITS.maxNumericValue)
    .max(GAME_PROGRAM_LIMITS.maxNumericValue),
};
const checkSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("input-response") }),
  z.strictObject({
    type: z.literal("outcome"),
    outcome: z.enum(["won", "lost"]),
  }),
  z.strictObject({ type: z.literal("score"), ...numericExpectation }),
  z.strictObject({
    type: z.literal("collect"),
    entityId: z.string().regex(/^[\w-]{1,80}$/),
  }),
  z.strictObject({
    type: z.literal("entity-moved"),
    entityId: z.string().regex(/^[\w-]{1,80}$/),
    minMeters: z.number().min(0.05).max(1000),
  }),
  z.strictObject({
    type: z.literal("object-contact"),
    firstId: z.string().regex(/^[\w-]{1,80}$/),
    secondId: z.string().regex(/^[\w-]{1,80}$/),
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
  z.strictObject({ type: z.literal("restart") }),
]);

export const gameVerificationPlanSchema = z
  .strictObject({
    version: z.literal(1),
    cases: z
      .array(
        z.strictObject({
          id: caseId,
          segments: authoringPlaytestSegmentsSchema,
          checks: z.array(checkSchema).min(1).max(8),
        }),
      )
      .min(1)
      .max(4),
  })
  .refine(
    ({ cases }) =>
      new Set(cases.map(({ id }) => id)).size === cases.length &&
      cases.reduce(
        (total, { segments }) =>
          total + segments.reduce((count, { frames }) => count + frames, 0),
        0,
      ) <= 1500 &&
      cases.reduce((total, { checks }) => total + checks.length, 0) <= 16,
    "Game verification exceeds its case, frame or check budget.",
  );

export type GameVerificationPlan = z.infer<typeof gameVerificationPlanSchema>;
export type GameVerificationCheck = z.infer<typeof checkSchema>;

export function gameVerificationCheckLabel(check: GameVerificationCheck) {
  switch (check.type) {
    case "input-response":
      return "controls";
    case "outcome":
      return check.outcome === "won" ? "win" : "loss";
    case "score":
      return "score";
    case "collect":
      return "collection";
    case "entity-moved":
      return "character movement";
    case "object-contact":
      return check.phase === "enter" ? "object contact" : "object separation";
    case "countdown-expirations":
      return "countdown timing";
    case "variable":
      return "game progress";
    case "restart":
      return "restart";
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
  if (!checks.some(({ type }) => type === "restart")) missing.push("restart");
  for (const [action, outcome, label] of [
    ["win", "won", "win"],
    ["lose", "lost", "loss"],
  ] as const) {
    if (
      actions.some(({ type }) => type === action) &&
      !checks.some(
        (check) => check.type === "outcome" && check.outcome === outcome,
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
        check.type === "collect" ||
        check.type === "entity-moved" ||
        check.type === "object-contact"
      )
        return true;
      if (check.type !== "variable") return false;
      const initial = program.variables.find(
        ({ name }) => name === check.name,
      )?.initial;
      return initial !== undefined && differsFromInitial(check, initial);
    });
  if (!hasObjective && !openEnded.test(prompt)) missing.push("objective");
  return missing;
}
