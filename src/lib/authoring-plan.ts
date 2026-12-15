import { z } from "zod";
import { authoringPlaytestInputSchema } from "./authoring-playtest-input";
import { materialRoleSchema } from "./art-direction";
import {
  gameVerificationPlanSchema,
  type GameVerificationPlan,
} from "./game-verification-plan";

const planId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const entityId = z.string().regex(/^[\w-]{1,80}$/);
const summary = z.string().trim().min(1).max(240);
const optional = z
  .literal(true)
  .optional()
  .describe(
    "Discretionary polish that is not necessary to fulfill the request.",
  );
const targets = z.array(entityId).min(1).max(24);
const meters = z.number().finite().min(0).max(1_000_000);
const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i);

const requirement = z.discriminatedUnion("kind", [
  z.strictObject({
    id: planId,
    kind: z.literal("ready-entities"),
    targets,
    optional,
  }),
  z.strictObject({
    id: planId,
    kind: z.literal("ready-entity-count"),
    targets,
    count: z
      .number()
      .int()
      .min(0)
      .max(24)
      .describe("Exact number of ready entities among the listed IDs."),
    optional,
  }),
  z.strictObject({
    id: planId,
    kind: z.literal("entity-dimensions"),
    target: entityId,
    axis: z
      .enum(["x", "y", "z"])
      .describe(
        "Axis of the static scene-space bounding box, measured in metres.",
      ),
    min: meters,
    max: meters,
    optional,
  }),
  z.strictObject({
    id: planId,
    kind: z.literal("entity-material"),
    target: entityId,
    color: hexColor.optional().describe("Authored color on the entity record."),
    role: materialRoleSchema
      .optional()
      .describe("Authored palette role on the entity record."),
    optional,
  }),
  z.strictObject({
    id: planId,
    kind: z.literal("gameplay"),
    summary,
    playtest: authoringPlaytestInputSchema.optional(),
    verification: gameVerificationPlanSchema.optional(),
    optional,
  }),
  z.strictObject({
    id: planId,
    kind: z.literal("visual"),
    summary,
    optional,
  }),
]);

export const authoringPlanSchema = z.strictObject({
  type: z.literal("authoring_plan"),
  version: z.literal(1),
  intent: z.enum(["object", "world", "game"]),
  design: z
    .strictObject({
      purpose: summary,
      style: summary.optional(),
      scale: summary.optional(),
      parts: z.array(summary).max(12).optional(),
      controls: z.array(summary).max(8).optional(),
      objective: summary.optional(),
      constraints: z.array(summary).max(8).optional(),
    })
    .optional(),
  requirements: z.array(requirement).min(1).max(12),
  steps: z
    .array(
      z.strictObject({
        id: planId,
        summary,
        targets: z.array(entityId).max(24),
        dependsOn: z.array(planId).max(8),
        requirements: z.array(planId).min(1).max(12),
      }),
    )
    .min(1)
    .max(12),
});

export type AuthoringPlan = z.infer<typeof authoringPlanSchema>;
export type AuthoringRequirement = AuthoringPlan["requirements"][number];

export function isAuthoringPlanRecord(value: unknown) {
  return (
    value !== null &&
    typeof value === "object" &&
    "type" in value &&
    value.type === "authoring_plan"
  );
}

/** Which plan check failed. Carries no model text, so it is safe to log. */
export type AuthoringPlanRejection =
  | "schema"
  | "proofs"
  | "all-optional"
  | "duplicate-id"
  | "duplicate-reference"
  | "unknown-requirement"
  | "uncovered-requirement"
  | "requirement-target"
  | "step-dependency";

export class AuthoringPlanError extends Error {
  constructor(
    readonly reason: AuthoringPlanRejection = "schema",
    /** Schema issue paths and codes, without the rejected values. */
    readonly issues: readonly { path: string; code: string }[] = [],
  ) {
    super("The build plan is invalid.");
    this.name = "AuthoringPlanError";
  }
}

function unique(values: readonly string[]) {
  return new Set(values).size === values.length;
}

export function authoringRequirementTargets(
  entry: AuthoringRequirement,
): readonly string[] {
  if ("targets" in entry) return entry.targets;
  if ("target" in entry) return [entry.target];
  return [];
}

function withWorldInputResponse(plan: GameVerificationPlan) {
  if (
    plan.cases.some(({ checks }) =>
      checks.some(({ type }) => type === "input-response"),
    )
  )
    return plan;

  // The verifier compares this trace against a second run without input.
  for (const [index, test] of plan.cases.entries()) {
    if (
      !("segments" in test) ||
      !test.segments.some(({ click, held }) => click || held.length)
    )
      continue;
    const cases = [...plan.cases];
    cases[index] = {
      ...test,
      checks: [...test.checks, { type: "input-response" }],
    };
    const checked = gameVerificationPlanSchema.safeParse({ ...plan, cases });
    if (checked.success) return checked.data;
  }
  return plan;
}

/** Order dependency-closed steps. A proposal carries no authority to mutate
 * the scene, mark work complete, or choose the budget for the run. */
export function compileAuthoringPlan(
  value: unknown,
  existingEntityIds: readonly string[],
): AuthoringPlan {
  const parsed = authoringPlanSchema.safeParse(value);
  if (!parsed.success)
    throw new AuthoringPlanError(
      "schema",
      parsed.error.issues.slice(0, 8).map(({ path, code }) => ({
        path: path.map(String).join(".").slice(0, 120),
        code: String(code),
      })),
    );
  const plan = parsed.data;
  const offeredProofs = plan.requirements.reduce(
    (count, entry) =>
      entry.kind === "gameplay"
        ? count +
          Number(entry.playtest !== undefined) +
          Number(entry.verification !== undefined)
        : count,
    0,
  );
  if (offeredProofs > (plan.intent === "object" ? 0 : 1))
    throw new AuthoringPlanError("proofs");
  if (plan.requirements.every(({ optional }) => optional))
    throw new AuthoringPlanError("all-optional");
  const requirements = new Set(plan.requirements.map(({ id }) => id));
  const steps = new Map(plan.steps.map((step) => [step.id, step]));
  if (
    requirements.size !== plan.requirements.length ||
    steps.size !== plan.steps.length
  )
    throw new AuthoringPlanError("duplicate-id");
  const covered = new Set<string>();
  const knownTargets = new Set(existingEntityIds);
  for (const step of steps.values()) {
    if (
      !unique(step.targets) ||
      !unique(step.dependsOn) ||
      !unique(step.requirements)
    )
      throw new AuthoringPlanError("duplicate-reference");
    for (const id of step.requirements) {
      if (!requirements.has(id))
        throw new AuthoringPlanError("unknown-requirement");
      covered.add(id);
    }
    for (const target of step.targets) knownTargets.add(target);
  }
  if (covered.size !== requirements.size)
    throw new AuthoringPlanError("uncovered-requirement");
  if (
    plan.requirements.some((entry) => {
      const targets = authoringRequirementTargets(entry);
      return (
        !unique(targets) ||
        targets.some((target) => !knownTargets.has(target)) ||
        (entry.kind === "ready-entity-count" && entry.count > targets.length) ||
        (entry.kind === "entity-dimensions" && entry.min > entry.max) ||
        (entry.kind === "entity-material" && !entry.color && !entry.role)
      );
    })
  )
    throw new AuthoringPlanError("requirement-target");

  const ordered: AuthoringPlan["steps"] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    const step = steps.get(id);
    if (!step || visiting.has(id))
      throw new AuthoringPlanError("step-dependency");
    visiting.add(id);
    for (const dep of step.dependsOn) visit(dep);
    visiting.delete(id);
    visited.add(id);
    ordered.push(step);
  };
  for (const id of steps.keys()) visit(id);
  if (plan.intent === "world") {
    for (const entry of plan.requirements) {
      if (entry.kind === "gameplay" && entry.verification)
        entry.verification = withWorldInputResponse(entry.verification);
    }
  }
  return { ...plan, steps: ordered };
}
