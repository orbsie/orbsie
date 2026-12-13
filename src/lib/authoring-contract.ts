import { z } from "zod";
import { materialRoleSchema } from "./art-direction";
import {
  authoringPlanSchema,
  type AuthoringPlan,
  type AuthoringRequirement,
} from "./authoring-plan";
import type { Entity, Project } from "./protocol";
import { worldNavigationBoundsByEntity } from "./world-navigation-bounds";

const requirementResultSchema = z.strictObject({
  requirementId: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  status: z.enum(["verified", "unmet", "unverified"]),
  observed: z
    .strictObject({
      count: z.number().int().min(0).max(24).optional(),
      meters: z.number().finite().min(0).optional(),
      color: z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .optional(),
      role: materialRoleSchema.optional(),
    })
    .optional(),
});

const authoringProgressSchema = z.strictObject({
  projectId: z.string().max(80),
  revision: z.number().int().min(0),
  status: z.enum(["verified", "partial"]),
  results: z.array(requirementResultSchema).min(1).max(12),
});

export const authoringContractSchema = z
  .strictObject({
    plan: authoringPlanSchema,
    progress: authoringProgressSchema.optional(),
  })
  .refine(({ plan, progress }) => {
    if (!progress) return true;
    return (
      progress.results.length === plan.requirements.length &&
      progress.results.every((result, index) => {
        const requirement = plan.requirements[index];
        return (
          result.requirementId === requirement.id &&
          (requirement.kind !== "visual" || result.status === "unverified")
        );
      }) &&
      progress.status === progressStatus(plan, progress.results)
    );
  });

export type AuthoringProgress = z.infer<typeof authoringProgressSchema>;
type RequirementResult = z.infer<typeof requirementResultSchema>;

type AuthoringRevision = { id: string; revision: number };
export type AuthoringGameplayWitness = Pick<
  AuthoringProgress,
  "projectId" | "revision"
> & { requirementId: string };

function forRevision(
  project: AuthoringRevision,
  evidence: Pick<AuthoringProgress, "projectId" | "revision">,
) {
  return (
    evidence.projectId === project.id && evidence.revision === project.revision
  );
}

export function withoutStaleAuthoringProgress<
  T extends AuthoringRevision & {
    authoring?: z.infer<typeof authoringContractSchema>;
  },
>(project: T): T {
  const contract = project.authoring;
  if (!contract?.progress || forRevision(project, contract.progress))
    return project;
  return { ...project, authoring: { plan: contract.plan } };
}

export function isAuthoringEntityReady(entity: Entity): boolean {
  const geometry = entity.geometry;
  return (
    entity.stage === "ready" &&
    geometry?.detail === "refined" &&
    (geometry.kind !== "generated" ||
      (geometry.model !== undefined &&
        /^[a-f0-9]{64}$/.test(geometry.model.sha256)))
  );
}

function progressStatus(
  plan: AuthoringPlan,
  results: readonly RequirementResult[],
): AuthoringProgress["status"] {
  return plan.requirements.some(
    ({ optional }, index) => !optional && results[index].status !== "verified",
  )
    ? "partial"
    : "verified";
}

/** Evaluate the validated scene and a successful local runtime observation. */
export function evaluateAuthoringContract(
  plan: AuthoringPlan,
  project: Project,
  gameplay?: AuthoringGameplayWitness,
): AuthoringProgress {
  const ready = new Map(
    project.entities
      .filter(isAuthoringEntityReady)
      .map((entity) => [entity.id, entity]),
  );
  const bounds = plan.requirements.some(
    (requirement) =>
      requirement.kind === "entity-dimensions" && ready.has(requirement.target),
  )
    ? worldNavigationBoundsByEntity(project, { includeMotion: false })
    : undefined;
  const results = plan.requirements.map((requirement): RequirementResult => {
    const requirementId = requirement.id;
    const compare = (
      passed: boolean,
      observed: RequirementResult["observed"],
    ): RequirementResult => ({
      requirementId,
      status: passed ? "verified" : "unmet",
      observed,
    });
    switch (requirement.kind) {
      case "ready-entities":
      case "ready-entity-count": {
        const count = requirement.targets.filter((id) => ready.has(id)).length;
        return compare(
          count ===
            (requirement.kind === "ready-entities"
              ? requirement.targets.length
              : requirement.count),
          { count },
        );
      }
      case "entity-dimensions": {
        const measured = bounds?.get(requirement.target);
        const axis = { x: 0, y: 1, z: 2 }[requirement.axis];
        if (!ready.has(requirement.target))
          return { requirementId, status: "unmet" };
        if (!measured) return { requirementId, status: "unverified" };
        const meters = measured.max[axis] - measured.min[axis];
        return compare(meters >= requirement.min && meters <= requirement.max, {
          meters,
        });
      }
      case "entity-material": {
        const entity = ready.get(requirement.target);
        if (!entity) return { requirementId, status: "unmet" };
        const { color, materialRole: role } = entity;
        return compare(
          (!requirement.color ||
            color.toLowerCase() === requirement.color.toLowerCase()) &&
            (!requirement.role || role === requirement.role),
          { color, ...(role ? { role } : {}) },
        );
      }
      case "gameplay":
        return {
          requirementId,
          status:
            project.game &&
            gameplay?.requirementId === requirementId &&
            forRevision(project, gameplay)
              ? "verified"
              : "unverified",
        };
      case "visual":
        return { requirementId, status: "unverified" };
    }
  });
  return {
    projectId: project.id,
    revision: project.revision,
    status: progressStatus(plan, results),
    results,
  };
}

export function outstandingAuthoringRequirements(
  plan: AuthoringPlan,
  progress: AuthoringProgress,
): AuthoringRequirement[] {
  return plan.requirements.filter(
    (requirement, index) =>
      !requirement.optional && progress.results[index]?.status !== "verified",
  );
}
