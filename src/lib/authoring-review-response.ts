import { EditorUpdateRequiredError } from "./editor-scene-stream";
import { MAX_CATALOG_LOOKUP_ROUNDS } from "./generation-rounds";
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
import {
  EXTENDED_AUTHORING_RUN_REVIEW_SLOTS,
  type AuthoringReviewProfile,
} from "./server/authoring-run-limits";
import { validatedAuthoringReviewFailureKind } from "./server/authoring-review-observability";

export const REVIEW_CORRECTION_GEOMETRY_ERROR =
  "The review proposed geometry that could not be built. Your saved scene is safe.";

export const REVIEW_FAILURE_KIND_HEADER = "X-Orbsie-Review-Failure-Kind";

export class AuthoringReviewRequestError extends Error {
  readonly kind: ReturnType<typeof validatedAuthoringReviewFailureKind>;

  constructor(header: string | null, legacyError: unknown) {
    const kind = validatedAuthoringReviewFailureKind(header);
    super(
      kind === "correction-geometry" ||
        legacyError === REVIEW_CORRECTION_GEOMETRY_ERROR
        ? REVIEW_CORRECTION_GEOMETRY_ERROR
        : "The scene review could not be completed.",
    );
    this.kind = kind;
  }
}

export function savedAuthoringReviewFailureCopy(
  error: unknown,
  retryProfile?: AuthoringReviewProfile,
): string | undefined {
  if (error instanceof EditorUpdateRequiredError) return error.message;
  if (!(error instanceof AuthoringReviewRequestError)) return;
  let reason: string;
  switch (error.kind) {
    case "provider-rejected":
      reason = "The review service rejected the request.";
      break;
    case "provider-response":
      reason = "The review service failed to return a usable result.";
      break;
    case "semantic-validation":
      reason = "The review could not be validated.";
      break;
    case "invalid-input":
      reason = "The review request could not be validated.";
      break;
    case "review-image-validation":
    case "unsupported-image":
      reason = "The review could not use the scene image.";
      break;
    case "generation-format-config":
      reason = "The review format for this model is unavailable.";
      break;
    case "aborted":
    case "route-aborted":
      reason = "The review was interrupted.";
      break;
    default:
      return;
  }
  const retry =
    retryProfile === "extended"
      ? " Choose Resume build to try again."
      : retryProfile === "standard"
        ? " Choose Resume review to try again."
        : "";
  return `Scene saved. ${reason}${retry}`;
}

// The editor checks the balance against its run: Extended repairs from a full
// budget; a standard run spends one slot on an unusable-plan repair.
export const authoringRepairNoticeSchema = z.strictObject({
  type: z.literal("authoring_repair"),
  version: z.literal(1),
  remainingReviewCalls: z
    .number()
    .int()
    .min(1)
    .max(EXTENDED_AUTHORING_RUN_REVIEW_SLOTS - 1),
});

const remainingReviewCallsSchema = z
  .number()
  .int()
  .min(1)
  .max(EXTENDED_AUTHORING_RUN_REVIEW_SLOTS - 1)
  .optional();

export const generationContinuationNoticeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("generation_catalog_lookup"),
    version: z.literal(1),
    attempt: z.number().int().min(1).max(MAX_CATALOG_LOOKUP_ROUNDS),
    remainingReviewCalls: remainingReviewCallsSchema,
  }),
  z.strictObject({
    type: z.literal("generation_compaction"),
    version: z.literal(1),
    attempt: z.union([z.literal(1), z.literal(2)]),
    remainingReviewCalls: remainingReviewCallsSchema,
  }),
  z.strictObject({
    type: z.literal("generation_continuation_paused"),
    version: z.literal(1),
    attempts: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    // Sent only to editors that request the pause-reasons stream feature.
    reason: z.literal("deadline").optional(),
  }),
]);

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
    stopReason: z.literal("repeated-candidate").optional(),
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
      (response.stopReason &&
        (phase !== "review" || response.review.verdict !== "revise")) ||
      (phase === "final-review" ||
        response.review.verdict === "accept" ||
        response.stopReason === "repeated-candidate") !==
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
      stopReason: z.literal("repeated-candidate").optional(),
      remainingCalls: z
        .number()
        .int()
        .min(0)
        .max(expected.expectedRemainingCalls ?? 2),
    })
    .strict()
    .parse(raw);
  const stopped = parsed.stopReason === "repeated-candidate";
  const review = parseSceneReviewResult(
    parsed.review,
    stopped ? { ...expected, phase: "final-review" } : expected,
  );
  if (
    parsed.revision !== parsed.binding.revision ||
    parsed.digest !== parsed.binding.digest ||
    parsed.scope !== review.scope ||
    (stopped && (expected.phase !== "review" || review.verdict !== "revise")) ||
    (parsed.gameplayVerificationDigest && review.verdict !== "accept")
  )
    throw Error("The scene review reply is inconsistent.");
  const revising =
    expected.phase === "review" && review.verdict === "revise" && !stopped;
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
    ...(parsed.stopReason ? { stopReason: parsed.stopReason } : {}),
    ...(parsed.gameplayVerificationDigest
      ? { gameplayVerificationDigest: parsed.gameplayVerificationDigest }
      : {}),
  };
}
