import { z } from "zod";
import { compileAuthoringPlan, type AuthoringPlan } from "./authoring-plan";
import type { AuthoringPlaytestInput } from "./authoring-playtest-input";
import { projectSchema, type Project } from "./protocol";

const planId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);

export const authoringStepRecordSchema = z.strictObject({
  type: z.literal("authoring_step"),
  version: z.literal(1),
  stepId: planId,
});

export type AuthoringStepRecord = z.infer<typeof authoringStepRecordSchema>;

/** A lightweight dispatch guard, matching the other authoring record guards. */
export function isAuthoringStepRecord(
  value: unknown,
): value is AuthoringStepRecord {
  return (
    value !== null &&
    typeof value === "object" &&
    "type" in value &&
    value.type === "authoring_step"
  );
}

export type AuthoringCheckpoint = {
  project: Project;
  completedStepIds: string[];
  remainingRequirementIds: string[];
  playtest?: AuthoringPlaytestInput;
};

function canonicalJson(value: unknown): string | undefined {
  const normalize = (current: unknown): unknown => {
    if (Array.isArray(current)) return current.map(normalize);
    if (current && typeof current === "object") {
      const result: Record<string, unknown> = {};
      for (const key of Object.keys(current).sort()) {
        const child = (current as Record<string, unknown>)[key];
        if (child !== undefined) result[key] = normalize(child);
      }
      return result;
    }
    return current;
  };
  return JSON.stringify(normalize(value));
}

function changedIds<T extends { id: string }>(
  previous: readonly T[],
  next: readonly T[],
): Set<string> {
  const before = new Map(previous.map((value) => [value.id, value]));
  const after = new Map(next.map((value) => [value.id, value]));
  const changed = new Set<string>();
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    if (canonicalJson(before.get(id)) !== canonicalJson(after.get(id)))
      changed.add(id);
  }
  return changed;
}

function isReadySnapshot(project: Project): boolean {
  return project.entities.every((entity) => {
    const geometry = entity.geometry;
    return (
      entity.stage === "ready" &&
      geometry !== undefined &&
      geometry.detail !== "coarse" &&
      (geometry.kind !== "generated" ||
        (geometry.model !== undefined &&
          /^[a-f0-9]{64}$/.test(geometry.model.sha256)))
    );
  });
}

/**
 * Decide whether one planned stage can become a locally stored checkpoint.
 * Gameplay traces are returned for the caller to execute against this exact
 * project; the checkpoint is not durable until that simulation passes.
 */
export function prepareAuthoringCheckpoint(input: {
  plan: AuthoringPlan;
  stepId: string;
  completedStepIds: readonly string[];
  previous: Project;
  project: Project;
}): AuthoringCheckpoint | undefined {
  try {
    const previousParsed = projectSchema.safeParse(input.previous);
    const projectParsed = projectSchema.safeParse(input.project);
    if (!previousParsed.success || !projectParsed.success) return undefined;

    const previous = previousParsed.data;
    const project = projectParsed.data;
    // Project snapshots are persisted records: reject lossy parsing, including
    // unknown keys and omitted defaulted fields, rather than silently repairing.
    if (
      canonicalJson(previous) !== canonicalJson(input.previous) ||
      canonicalJson(project) !== canonicalJson(input.project) ||
      project.id !== previous.id ||
      project.revision <= previous.revision ||
      !isReadySnapshot(project)
    )
      return undefined;

    const plan = compileAuthoringPlan(
      input.plan,
      previous.entities.map(({ id }) => id),
    );
    const steps = new Map(plan.steps.map((step) => [step.id, step]));
    const step = steps.get(input.stepId);
    if (!step) return undefined;

    const completed = new Set(input.completedStepIds);
    if (
      completed.size !== input.completedStepIds.length ||
      completed.has(step.id) ||
      [...completed].some((id) => !steps.has(id))
    )
      return undefined;
    for (const id of completed) {
      if (
        steps
          .get(id)!
          .dependsOn.some((dependency) => !completed.has(dependency))
      )
        return undefined;
    }
    if (step.dependsOn.some((dependency) => !completed.has(dependency)))
      return undefined;

    const scopedIds = new Set(step.targets);
    const entityChanges = changedIds(previous.entities, project.entities);
    const groupChanges = changedIds(
      previous.groups ?? [],
      project.groups ?? [],
    );
    if (
      [...entityChanges].some((id) => !scopedIds.has(id)) ||
      [...groupChanges].some((id) => !scopedIds.has(id))
    )
      return undefined;

    const environmentChanged =
      canonicalJson(previous.environment) !==
      canonicalJson(project.environment);
    const gameChanged =
      canonicalJson(previous.game) !== canonicalJson(project.game);
    const materialSceneChanged =
      entityChanges.size > 0 ||
      groupChanges.size > 0 ||
      environmentChanged ||
      gameChanged;
    if (!materialSceneChanged) return undefined;

    const requirements = new Map(
      plan.requirements.map((entry) => [entry.id, entry]),
    );
    const stepRequirements = step.requirements.map((id) =>
      requirements.get(id)!,
    );
    const stepGameplay = stepRequirements.filter(
      (
        entry,
      ): entry is Extract<
        AuthoringPlan["requirements"][number],
        { kind: "gameplay" }
      > => entry.kind === "gameplay",
    );
    if (
      stepRequirements.some(
        (entry) =>
          entry.kind === "ready-entities" &&
          entry.targets.some(
            (id) =>
              !project.entities.some(
                (entity) => entity.id === id && entity.stage === "ready",
              ),
          ),
      ) ||
      stepGameplay.some((entry) => !entry.playtest) ||
      (gameChanged && stepGameplay.length === 0) ||
      (stepGameplay.length > 0 && !project.game)
    )
      return undefined;

    const gameplayRequirements = plan.requirements.filter(
      (
        entry,
      ): entry is Extract<
        AuthoringPlan["requirements"][number],
        { kind: "gameplay" }
      > => entry.kind === "gameplay",
    );
    const completedSet = new Set([...completed, step.id]);
    const completedStepIds = plan.steps
      .filter(({ id }) => completedSet.has(id))
      .map(({ id }) => id);
    const coveredRequirements = new Set(
      plan.steps
        .filter(({ id }) => completedSet.has(id))
        .flatMap(({ requirements }) => requirements),
    );
    const coveredGameplay = gameplayRequirements.filter(({ id }) =>
      coveredRequirements.has(id),
    );
    const playtest = project.game
      ? (coveredGameplay[0]?.playtest ??
        gameplayRequirements.find((entry) => entry.playtest)?.playtest)
      : undefined;
    // The pilot runs one bounded trace per checkpoint. Leave ambiguous
    // milestones provisional when their gameplay requirements need more.
    if (
      (project.game && !playtest) ||
      coveredGameplay.some(
        (entry) =>
          !entry.playtest ||
          canonicalJson(entry.playtest) !== canonicalJson(playtest),
      )
    )
      return undefined;

    const remainingRequirementIds = plan.requirements
      .filter((requirement) => {
        if (requirement.kind === "visual") return true;
        if (requirement.kind === "ready-entities")
          return !requirement.targets.every((id) =>
            project.entities.some(
              (entity) => entity.id === id && entity.stage === "ready",
            ),
          );
        if (!requirement.playtest || !project.game) return true;
        return !coveredRequirements.has(requirement.id);
      })
      .map(({ id }) => id);

    return {
      project,
      completedStepIds,
      remainingRequirementIds,
      ...(playtest ? { playtest } : {}),
    };
  } catch {
    return undefined;
  }
}
