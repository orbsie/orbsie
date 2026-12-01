import { z } from "zod";
import {
  modelCommandSchemaForCapabilities,
  type ModelCommand,
} from "./protocol";
import {
  parseSceneReviewResult,
  type SceneReviewPhase,
  type SceneReviewScope,
} from "./scene-review";
import { EXTENDED_AUTHORING_RUN_REVIEW_SLOTS } from "./server/authoring-run-limits";

export const REVIEW_CORRECTION_GEOMETRY_ERROR =
  "The review proposed geometry that could not be built. Your saved scene is safe.";

export const authoringRepairNoticeSchema = z.strictObject({
  type: z.literal("authoring_repair"),
  version: z.literal(1),
  remainingReviewCalls: z.literal(EXTENDED_AUTHORING_RUN_REVIEW_SLOTS - 1),
});

export type AuthoringReviewResponseExpectation = {
  projectId: string;
  revision: number;
  phase: SceneReviewPhase;
  scope: SceneReviewScope;
  browserModeling: boolean;
  entityIds: readonly string[] | null;
  expectedRemainingCalls?: number;
};

export type AuthoringReviewResponse = ReturnType<
  typeof parseAuthoringReviewResponse
> & {
  revision: number;
  digest: string;
};

const archivedPassSchema = z.strictObject({
  phase: z.enum(["review", "final-review"]),
  response: z.looseObject({
    scope: z.enum(["visual+structural", "structural-only"]),
    remainingCalls: z
      .number()
      .int()
      .min(0)
      .max(EXTENDED_AUTHORING_RUN_REVIEW_SLOTS - 1),
    review: z.looseObject({ verdict: z.enum(["accept", "revise"]) }),
    corrections: z.array(z.unknown()).max(17),
  }),
});
export type ArchivedAuthoringReviewPass = z.infer<typeof archivedPassSchema>;

/** Validate pass order and budget before replaying any correction commands. */
export function parseExtendedReviewReplay(
  value: unknown,
  remainingCalls: number,
) {
  if (
    !Number.isInteger(remainingCalls) ||
    remainingCalls < 0 ||
    remainingCalls > EXTENDED_AUTHORING_RUN_REVIEW_SLOTS
  )
    throw Error("The saved review budget is invalid.");
  const passes = z
    .array(archivedPassSchema)
    .max(EXTENDED_AUTHORING_RUN_REVIEW_SLOTS)
    .parse(value ?? []);
  let available = EXTENDED_AUTHORING_RUN_REVIEW_SLOTS;
  let terminal = false;
  for (const { phase, response } of passes) {
    const after = response.remainingCalls;
    if (
      terminal ||
      after >= available ||
      (phase === "final-review" || response.review.verdict === "accept") !==
        (after === 0)
    )
      throw Error("The saved review sequence is invalid.");
    terminal = after === 0;
    available = after;
  }
  if (remainingCalls > available || (remainingCalls === 0 && !terminal))
    throw Error("The saved review budget does not match its passes.");
  return passes;
}

/** Parse a public review reply before applying any server-approved command. */
export function parseAuthoringReviewResponse(
  raw: unknown,
  expected: AuthoringReviewResponseExpectation,
) {
  const bindingSchema = z
    .object({
      revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      digest: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict();
  const parsed = z
    .object({
      review: z.unknown(),
      corrections: z
        .array(
          modelCommandSchemaForCapabilities(false, expected.browserModeling),
        )
        .max(17),
      binding: bindingSchema,
      revision: bindingSchema.shape.revision,
      digest: bindingSchema.shape.digest,
      scope: z.enum(["visual+structural", "structural-only"]),
      gameplayVerificationDigest: bindingSchema.shape.digest.optional(),
      remainingCalls: z
        .number()
        .int()
        .min(0)
        .max(expected.expectedRemainingCalls ?? 2),
    })
    .strict()
    .parse(raw);
  const review = parseSceneReviewResult(parsed.review, expected);
  if (
    parsed.revision !== parsed.binding.revision ||
    parsed.digest !== parsed.binding.digest ||
    parsed.scope !== review.scope ||
    (parsed.gameplayVerificationDigest && review.verdict !== "accept")
  )
    throw Error("The scene review reply is inconsistent.");
  const revising = expected.phase === "review" && review.verdict === "revise";
  const corrections = parsed.corrections as unknown as readonly ModelCommand[];
  if (revising) {
    if (
      parsed.remainingCalls < 1 ||
      (expected.expectedRemainingCalls !== undefined &&
        parsed.remainingCalls !== expected.expectedRemainingCalls) ||
      corrections.length !== review.corrections.length + 1 ||
      corrections.at(-1)?.type !== "commit_revision" ||
      corrections
        .slice(0, -1)
        .some((command) => command.type === "commit_revision") ||
      parsed.binding.revision !== expected.revision + corrections.length
    )
      throw Error("The scene review correction batch is inconsistent.");
  } else if (
    parsed.remainingCalls !== 0 ||
    corrections.length !== 0 ||
    parsed.binding.revision !== expected.revision
  )
    throw Error("The scene review verdict is inconsistent.");
  return {
    review,
    corrections,
    binding: parsed.binding,
    scope: parsed.scope,
    remainingCalls: parsed.remainingCalls,
    ...(parsed.gameplayVerificationDigest
      ? { gameplayVerificationDigest: parsed.gameplayVerificationDigest }
      : {}),
  };
}
