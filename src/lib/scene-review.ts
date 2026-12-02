import { z } from "zod";
import { assemblyFitCheckSchema } from "./assembly-fit-repair";
import { modelCommandSchemaForCapabilities } from "./protocol";

export type SceneReviewPhase = "review" | "final-review";
export type SceneReviewScope = "visual+structural" | "structural-only";
export const MAX_SCENE_REVIEW_SUMMARY_LENGTH = 600;

const identifier = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[\w-]+$/);
const issueSchema = z
  .object({
    summary: z.string().trim().min(1).max(300),
    entityIds: z.array(identifier).max(16),
  })
  .strict();

const sceneReviewMeasuredIssueSchema = issueSchema.extend({
  assemblyFitCheck: assemblyFitCheckSchema.nullish(),
});

const reviewVerdictSchema = z.strictObject({
  version: z.literal(1),
  projectId: identifier,
  reviewedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  scope: z.enum(["visual+structural", "structural-only"]),
  verdict: z.enum(["accept", "revise"]),
  summary: z.string().trim().min(1).max(MAX_SCENE_REVIEW_SUMMARY_LENGTH),
  issues: z.array(issueSchema).max(8),
});

/** Final verdicts have the same envelope, with no correction items. */
export const finalSceneReviewOutputSchema = reviewVerdictSchema.extend({
  corrections: z.array(z.string()).max(0),
});

/** Model output shape. A parsed result still needs scene/asset-policy validation. */
export function sceneReviewResultSchema(
  browserModeling: boolean,
  surfaceSlotEditing = true,
) {
  return reviewVerdictSchema
    .extend({
      issues: z.array(sceneReviewMeasuredIssueSchema).max(8),
      corrections: z
        .array(
          modelCommandSchemaForCapabilities(
            false,
            browserModeling,
            surfaceSlotEditing,
          ),
        )
        .max(16),
    })
    .superRefine((result, context) => {
      if (
        result.verdict === "accept" &&
        (result.issues.length || result.corrections.length)
      )
        context.addIssue({
          code: "custom",
          path: ["verdict"],
          message:
            "Acceptance cannot include unresolved defects or corrections.",
        });
      if (result.verdict === "revise" && !result.issues.length)
        context.addIssue({
          code: "custom",
          path: ["issues"],
          message: "A revision verdict must identify a concrete defect.",
        });
      if (
        result.issues.some(
          (issue) =>
            issue.assemblyFitCheck &&
            (issue.entityIds.length !== 2 ||
              issue.entityIds[0] === issue.entityIds[1]),
        )
      )
        context.addIssue({
          code: "custom",
          path: ["issues"],
          message: "An assembly fit check requires two distinct object IDs.",
        });
      if (
        result.corrections.some((command) => command.type === "commit_revision")
      )
        context.addIssue({
          code: "custom",
          path: ["corrections"],
          message: "The review lifecycle owns the correction commit.",
        });
    });
}

export type SceneReviewResult = z.infer<
  ReturnType<typeof sceneReviewResultSchema>
>;

export class SceneReviewContractError extends Error {
  constructor(
    public readonly reason:
      | "review-binding"
      | "evidence-scope"
      | "phase-contract"
      | "issue-reference",
    message: string,
  ) {
    super(message);
    this.name = "SceneReviewContractError";
  }
}

/**
 * Bind the verdict to the caller's admitted phase and actual evidence scope.
 * This does not authorize a model call or apply corrections: callers must first
 * admit the server ledger phase, then validate corrections against its bound scene.
 */
export function parseSceneReviewResult(
  raw: unknown,
  expected: {
    projectId: string;
    revision: number;
    scope: SceneReviewScope;
    phase: SceneReviewPhase;
    browserModeling: boolean;
    /** Null for an archived verdict whose IDs were checked against the original scene. */
    entityIds: readonly string[] | null;
  },
): SceneReviewResult {
  const result = sceneReviewResultSchema(expected.browserModeling).parse(raw);
  if (
    result.projectId !== expected.projectId ||
    result.reviewedRevision !== expected.revision
  )
    throw new SceneReviewContractError(
      "review-binding",
      "This review belongs to another world or revision.",
    );
  if (result.scope !== expected.scope)
    throw new SceneReviewContractError(
      "evidence-scope",
      "The review scope does not match the supplied evidence.",
    );
  if (expected.phase === "final-review" && result.corrections.length)
    throw new SceneReviewContractError(
      "phase-contract",
      "The final review cannot apply more corrections.",
    );
  if (
    expected.phase === "review" &&
    result.verdict === "revise" &&
    !result.corrections.length
  )
    throw new SceneReviewContractError(
      "phase-contract",
      "The first review must provide a correction for its defect.",
    );
  const entities = expected.entityIds && new Set(expected.entityIds);
  if (
    entities &&
    result.issues.some((issue) =>
      issue.entityIds.some((id) => !entities.has(id)),
    )
  )
    throw new SceneReviewContractError(
      "issue-reference",
      "A review issue refers to an object outside the reviewed scene.",
    );
  return result;
}
