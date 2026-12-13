import {
  AuthoringPlanError,
  authoringRequirementTargets,
  compileAuthoringPlan,
  type AuthoringPlan,
  type AuthoringRequirement,
} from "./authoring-plan";

type Step = AuthoringPlan["steps"][number];
type Design = NonNullable<AuthoringPlan["design"]>;
type SelectedContractScope = {
  kind: "selected";
  intent: "material" | "geometry" | "general";
  entityIds: ReadonlySet<string>;
  groupIds?: ReadonlySet<string>;
  protectedEntityIds?: ReadonlySet<string>;
};

export type FollowupContractScope =
  SelectedContractScope | { kind: "project" } | { kind: "redesign" };

export class AuthoringContractConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthoringContractConflictError";
  }
}

function canEditEntity(scope: SelectedContractScope, id: string) {
  return scope.entityIds.has(id) && !scope.protectedEntityIds?.has(id);
}

function canChangeRequirement(
  scope: SelectedContractScope,
  requirement: AuthoringRequirement,
) {
  const targets = authoringRequirementTargets(requirement);
  if (!targets.length || !targets.every((id) => canEditEntity(scope, id)))
    return false;
  return requirement.kind === "entity-material"
    ? scope.intent !== "geometry"
    : scope.intent !== "material";
}

function sameSlot(left: AuthoringRequirement, right: AuthoringRequirement) {
  if (left.kind === "entity-material" && right.kind === "entity-material")
    return (
      left.target === right.target &&
      ((left.color !== undefined && right.color !== undefined) ||
        (left.role !== undefined && right.role !== undefined))
    );
  if (left.kind === "entity-dimensions" && right.kind === "entity-dimensions")
    return left.target === right.target && left.axis === right.axis;
  if ("targets" in left && "targets" in right)
    return (
      left.kind === right.kind &&
      left.targets.length === right.targets.length &&
      left.targets.every((id) => right.targets.includes(id))
    );
  return false;
}

/** Both entries came from the plan parser, which normalizes their key order. */
function sameCriterion(
  left: AuthoringRequirement,
  right: AuthoringRequirement,
) {
  return (
    JSON.stringify({ ...left, id: "" }) === JSON.stringify({ ...right, id: "" })
  );
}

function unusedId(preferred: string, used: Set<string>) {
  let id = preferred;
  for (let index = 2; used.has(id); index++) {
    const suffix = `-${index}`;
    id = `${preferred.slice(0, 40 - suffix.length)}${suffix}`;
  }
  used.add(id);
  return id;
}

function mergeRequirements(
  prior: readonly AuthoringRequirement[],
  proposed: readonly AuthoringRequirement[],
  scope: Exclude<FollowupContractScope, { kind: "redesign" }>,
) {
  const requirements = [...prior];
  const used = new Set(prior.map(({ id }) => id));
  const aliases = new Map<string, string>();
  const added = new Set<string>();
  const acceptedChanges: AuthoringRequirement[] = [];
  for (const entry of proposed) {
    const exact = requirements.find((old) => sameCriterion(old, entry));
    const canReplace =
      scope.kind === "selected" && canChangeRequirement(scope, entry);
    if (canReplace) {
      if (acceptedChanges.some((change) => sameSlot(change, entry)))
        throw new AuthoringContractConflictError(
          "The edit plan defines two checks for the same selected property.",
        );
      acceptedChanges.push(entry);
    }
    if (exact) {
      aliases.set(entry.id, exact.id);
      continue;
    }
    if (entry.kind === "gameplay") {
      const matchingGoals = requirements.filter(
        (old) => old.kind === "gameplay" && old.summary === entry.summary,
      );
      const witness = entry.verification
        ? { verification: entry.verification }
        : entry.playtest
          ? { playtest: entry.playtest }
          : undefined;
      if (witness && matchingGoals.length > 1)
        throw new AuthoringContractConflictError(
          "More than one saved gameplay check has this goal. The proposed test needs a single requirement.",
        );
      const goal = matchingGoals[0];
      if (goal?.kind === "gameplay") {
        if (witness && !goal.verification && !goal.playtest)
          requirements[requirements.indexOf(goal)] = { ...goal, ...witness };
        aliases.set(entry.id, goal.id);
        continue;
      }
    }
    if (scope.kind === "selected" && !canReplace) continue;
    const matches = requirements.filter((old) => sameSlot(old, entry));
    if (!canReplace && matches.length) continue;
    if (matches.length > 1)
      throw new AuthoringContractConflictError(
        "The selected property has several saved checks. Update one check at a time.",
      );
    const previous = matches[0];
    if (previous) {
      const { id, optional: wasOptional, ...saved } = previous;
      const { optional: becomesOptional, ...update } = entry;
      // A material requirement can also pin a finish field omitted by this edit.
      requirements[requirements.indexOf(previous)] = {
        ...saved,
        ...update,
        id,
        ...(wasOptional && becomesOptional ? { optional: true } : {}),
      };
      aliases.set(entry.id, id);
      continue;
    }
    const id = unusedId(entry.id, used);
    requirements.push({ ...entry, id });
    aliases.set(entry.id, id);
    added.add(id);
  }
  return { requirements, aliases, added };
}

function mergeSteps(
  prior: readonly Step[],
  proposed: readonly Step[],
  scope: Exclude<FollowupContractScope, { kind: "redesign" }>,
  aliases: ReadonlyMap<string, string>,
  added: ReadonlySet<string>,
) {
  if (!added.size) return [...prior];
  const steps = [...prior];
  const used = new Set(prior.map(({ id }) => id));
  const represented = new Map<string, string[]>();
  for (const step of proposed) {
    const fullyRepresented = step.requirements.every((id) => aliases.has(id));
    const requirements = [
      ...new Set(step.requirements.flatMap((id) => aliases.get(id) ?? [])),
    ];
    const newRequirements = requirements.filter((id) => added.has(id));
    const prerequisites = step.dependsOn.map((id) => represented.get(id));
    const deps = [
      ...new Set([
        ...prerequisites.flatMap((ids) => ids ?? []),
        ...prior
          .filter((old) =>
            old.requirements.some((id) => requirements.includes(id)),
          )
          .map(({ id }) => id),
      ]),
    ];
    if (!newRequirements.length) {
      if (fullyRepresented && prerequisites.every((ids) => ids?.length))
        represented.set(step.id, deps);
      continue;
    }
    if (prerequisites.some((ids) => !ids?.length))
      throw new AuthoringContractConflictError(
        "A new check depends on a step outside this edit. Keep the prerequisite in the saved plan or expand the edit scope.",
      );
    const id = unusedId(step.id, used);
    const targets =
      scope.kind === "selected"
        ? step.targets.filter(
            (target) =>
              !scope.protectedEntityIds?.has(target) &&
              (scope.groupIds?.has(target) || canEditEntity(scope, target)),
          )
        : step.targets;
    steps.push({
      ...step,
      id,
      requirements: newRequirements,
      dependsOn: deps,
      targets,
    });
    if (fullyRepresented) represented.set(step.id, [id]);
  }
  return steps;
}

function mergeDesignList(saved?: string[], proposed?: string[]) {
  if (!saved || !proposed) return saved ?? proposed;
  return [...new Set([...saved, ...proposed])];
}

function mergeGameDesign(
  saved?: Design,
  proposed?: Design,
): Design | undefined {
  if (!saved || !proposed) return proposed ?? saved;
  return {
    purpose: proposed.purpose,
    style: saved.style ?? proposed.style,
    scale: saved.scale ?? proposed.scale,
    parts: mergeDesignList(saved.parts, proposed.parts),
    controls: proposed.controls ?? saved.controls,
    objective: proposed.objective ?? saved.objective,
    constraints: mergeDesignList(saved.constraints, proposed.constraints),
  };
}

/** Merge proposed obligations using authority supplied by the editor. */
export function reconcileAuthoringPlan(input: {
  prior?: AuthoringPlan;
  proposed?: AuthoringPlan;
  scope: FollowupContractScope;
  existingEntityIds: readonly string[];
}): AuthoringPlan | undefined {
  const { prior, proposed, scope, existingEntityIds } = input;
  if (!proposed) return prior;
  try {
    const proposal = compileAuthoringPlan(proposed, existingEntityIds);
    if (scope.kind === "redesign" || (!prior && scope.kind === "project"))
      return proposal;
    const { requirements, aliases, added } = mergeRequirements(
      prior?.requirements ?? [],
      proposal.requirements,
      scope,
    );
    if (!requirements.length) return undefined;
    const steps = mergeSteps(
      prior?.steps ?? [],
      proposal.steps,
      scope,
      aliases,
      added,
    );
    const { design: _proposedDesign, ...scopedProposal } = proposal;
    const intent =
      scope.kind === "project" && proposal.intent === "game"
        ? "game"
        : (prior ?? scopedProposal).intent;
    const design =
      scope.kind === "project" && intent === "game" && prior?.intent !== "game"
        ? mergeGameDesign(prior?.design, proposal.design)
        : prior?.design;
    return compileAuthoringPlan(
      {
        ...(prior ?? scopedProposal),
        intent,
        ...(design && { design }),
        requirements,
        steps,
      },
      [
        ...existingEntityIds,
        ...(prior?.requirements.flatMap(authoringRequirementTargets) ?? []),
      ],
    );
  } catch (error) {
    if (!(error instanceof AuthoringPlanError)) throw error;
    throw new AuthoringContractConflictError(
      "The proposed changes do not fit the saved build plan. The existing plan is still available.",
    );
  }
}
