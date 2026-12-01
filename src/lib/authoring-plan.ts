import { z } from "zod";
import { authoringPlaytestInputSchema } from "./authoring-playtest-input";
import { gameVerificationPlanSchema } from "./game-verification-plan";

const planId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const entityId = z.string().regex(/^[\w-]{1,80}$/);
const summary = z.string().trim().min(1).max(100);

const requirement = z.discriminatedUnion("kind", [
  z.strictObject({
    id: planId,
    kind: z.literal("ready-entities"),
    targets: z.array(entityId).min(1).max(24),
  }),
  z.strictObject({
    id: planId,
    kind: z.literal("gameplay"),
    summary,
    playtest: authoringPlaytestInputSchema.optional(),
    verification: gameVerificationPlanSchema.optional(),
  }),
  z.strictObject({
    id: planId,
    kind: z.literal("visual"),
    summary,
  }),
]);

export const authoringPlanSchema = z.strictObject({
  type: z.literal("authoring_plan"),
  version: z.literal(1),
  intent: z.enum(["object", "world", "game"]),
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

export function isAuthoringPlanRecord(value: unknown) {
  return (
    value !== null &&
    typeof value === "object" &&
    "type" in value &&
    value.type === "authoring_plan"
  );
}

export class AuthoringPlanError extends Error {
  constructor() {
    super("The build plan is invalid.");
    this.name = "AuthoringPlanError";
  }
}

function unique(values: readonly string[]) {
  return new Set(values).size === values.length;
}

/** Order dependency-closed steps. A proposal carries no authority to mutate
 * the scene, mark work complete, or choose the budget for the run. */
export function compileAuthoringPlan(
  value: unknown,
  existingEntityIds: readonly string[],
): AuthoringPlan {
  const parsed = authoringPlanSchema.safeParse(value);
  if (!parsed.success) throw new AuthoringPlanError();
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
  if (offeredProofs > (plan.intent === "game" ? 1 : 0))
    throw new AuthoringPlanError();
  const requirements = new Set(plan.requirements.map(({ id }) => id));
  const steps = new Map(plan.steps.map((step) => [step.id, step]));
  if (
    requirements.size !== plan.requirements.length ||
    steps.size !== plan.steps.length
  )
    throw new AuthoringPlanError();
  const covered = new Set<string>();
  const knownTargets = new Set(existingEntityIds);
  for (const step of steps.values()) {
    if (
      !unique(step.targets) ||
      !unique(step.dependsOn) ||
      !unique(step.requirements)
    )
      throw new AuthoringPlanError();
    for (const id of step.requirements) {
      if (!requirements.has(id)) throw new AuthoringPlanError();
      covered.add(id);
    }
    for (const target of step.targets) knownTargets.add(target);
  }
  if (
    covered.size !== requirements.size ||
    plan.requirements.some(
      (entry) =>
        entry.kind === "ready-entities" &&
        (!unique(entry.targets) ||
          entry.targets.some((target) => !knownTargets.has(target))),
    )
  )
    throw new AuthoringPlanError();

  const ordered: AuthoringPlan["steps"] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    const step = steps.get(id);
    if (!step || visiting.has(id)) throw new AuthoringPlanError();
    visiting.add(id);
    for (const dep of step.dependsOn) visit(dep);
    visiting.delete(id);
    visited.add(id);
    ordered.push(step);
  };
  for (const id of steps.keys()) visit(id);
  return { ...plan, steps: ordered };
}
