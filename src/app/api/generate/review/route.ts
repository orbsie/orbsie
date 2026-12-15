import {
  editorSceneStreamUnsupported,
  editorSceneStreamUpdateResponse,
} from "@/lib/editor-scene-stream";
import {
  MAX_SCENE_GAMEPLAY_SUITES,
  sceneGameplayVerificationPlans,
} from "@/lib/interaction-prefabs";
import { ensureCatalogRelease } from "@/lib/server/catalog-release";
import { after } from "next/server";
import { z } from "zod";
import { projectSchema, entitySchema } from "../../../../lib/protocol";
import { gameVerificationPlanSchema } from "../../../../lib/game-verification-plan";
import {
  checkOrigin,
  boundedJSON,
  HttpError,
} from "../../../../lib/server/auth";
import {
  requireTrialProvider,
  trialIdentity,
  type TrialIdentity,
} from "../../../../lib/server/trial";
import { requireGenerationModel } from "../../../../lib/server/model-preflight";
import {
  DEEPSEEK_REQUEST_DEADLINE_MS,
  deepSeekOutputLimit,
} from "../../../../lib/server/deepseek-generation";
import {
  GenerationFormatConfigError,
  parseGenerationFormatOverrides,
  resolveGenerationOutputFormat,
} from "../../../../lib/server/generation-output-format";
import {
  admitAuthoringReviewPhase,
  authoringReviewConfigured,
  readAuthoringReviewProfile,
  type AuthoringReviewAdmission,
} from "../../../../lib/server/authoring-run-admission";
import {
  AuthoringRunLedgerError,
  stopExtendedAuthoringRun,
  stopExtendedOpenRouterRuns,
  type AuthoringReviewPhase,
} from "../../../../lib/server/authoring-run-ledger";
import { resolveAuthoringRequestIdentity } from "../../../../lib/server/authoring-run-identity";
import {
  executeSceneReview,
  SceneReviewExecutionError,
  type SceneReviewExecutionInput,
} from "../../../../lib/server/scene-review-execution";
import {
  continueDetachedAuthoringReview,
  settleAuthoringReview,
  detachedReviewFeedback,
  watchExtendedReviewLease,
} from "../../../../lib/server/detached-authoring-review";
import { queueDetachedAuthoringReview } from "../../../../lib/server/durable-authoring-review";
import { verifyDetachedGameplay } from "../../../../lib/server/detached-gameplay-verification";
import {
  BACKGROUND_REVIEW_ACTIVE_CODE,
  BACKGROUND_REVIEW_READY_CODE,
  EXTENDED_BACKGROUND_HEADER,
  EXTENDED_DURABLE_HEADER,
  MAX_EXTENDED_REVIEW_RESULT_BYTES,
} from "../../../../lib/server/authoring-run-limits";
import { needsGameplayVerification } from "../../../../lib/authoring-game-intent";
import {
  ReviewImageValidationError,
  validateSceneReviewImage,
} from "../../../../lib/review-image";
import {
  clientRunIdFromRequest,
  createGenerationObservation,
  generationRequestId,
  withGenerationRequestId,
} from "../../../../lib/server/generation-observability";
import {
  sceneReviewFeedback,
  sceneReviewStructuralObservationsSchema,
  validateSceneReviewStructuralObservations,
} from "../../../../lib/server/scene-review-observations";
import {
  authoringReviewCallIndex,
  emitAuthoringReviewDiagnostic,
  type AuthoringReviewDiagnosticFailureKind,
  type AuthoringReviewDiagnosticScope,
} from "../../../../lib/server/authoring-review-observability";
import { isRecommendedModel } from "../../../../lib/model-modes";

export const runtime = "nodejs";
export const maxDuration = 300;

const reviewRequestSchema = z
  .object({
    runId: z.string().uuid(),
    phase: z.enum(["review", "final-review"]),
    provider: z.enum(["free", "openrouter", "openai"]),
    model: z.string().max(150).optional(),
    key: z.string().max(1024).optional(),
    prompt: z.string().min(1).max(4000),
    project: projectSchema,
    localModeling: z.literal(false).default(false),
    browserModeling: z.boolean().default(false),
    selected: entitySchema.shape.id.optional(),
    reviewImage: z.unknown().optional(),
    feedback: z
      .string()
      .max(64 * 1024)
      .optional(),
    structuralObservations: sceneReviewStructuralObservationsSchema.optional(),
    gameplayPlans: z
      .array(gameVerificationPlanSchema)
      .min(1)
      .max(MAX_SCENE_GAMEPLAY_SUITES)
      .optional(),
  })
  .strict();

type ReviewRequest = z.infer<typeof reviewRequestSchema>;

function reviewFailureKind(
  error: unknown,
  signal: AbortSignal,
): AuthoringReviewDiagnosticFailureKind {
  if (signal.aborted) return "route-aborted";
  if (error instanceof SceneReviewExecutionError) return error.code;
  if (error instanceof AuthoringRunLedgerError) return "authoring-ledger";
  if (error instanceof ReviewImageValidationError)
    return "review-image-validation";
  if (error instanceof GenerationFormatConfigError)
    return "generation-format-config";
  if (error instanceof HttpError) return "http-error";
  return "unknown";
}

function publicError(error: unknown, signal: AbortSignal): HttpError {
  if (signal.aborted)
    return new HttpError(499, "The scene review was canceled.");
  if (error instanceof HttpError) return error;
  if (error instanceof AuthoringRunLedgerError) {
    if (error.code === "review-in-progress")
      return new HttpError(409, "Refinement is continuing in the background.");
    if (error.code === "review-result-available")
      return new HttpError(409, "A finished review is ready to restore.");
    return new HttpError(
      error.code === "invalid-input" ? 400 : 409,
      "The authoring review is no longer available for this scene.",
    );
  }
  if (error instanceof ReviewImageValidationError)
    return new HttpError(400, "The supplied review image is invalid.");
  if (error instanceof SceneReviewExecutionError) {
    if (error.code === "correction-geometry")
      return new HttpError(422, error.message);
    if (
      error.code === "invalid-input" ||
      error.code === "unsupported-image" ||
      error.code === "semantic-validation"
    )
      return new HttpError(400, error.message);
    if (error.code === "aborted")
      return new HttpError(499, "The scene review was canceled.");
    return new HttpError(502, error.message);
  }
  if (error instanceof GenerationFormatConfigError)
    return new HttpError(503, "The scene review format is unavailable.");
  return new HttpError(502, "The scene review could not be completed.");
}

function reviewConnection(input: ReviewRequest) {
  if (input.provider === "free") return requireTrialProvider();
  if (!input.model || !input.key || input.key.length < 10)
    throw new HttpError(400, "Check your connection and world data.");
  return { provider: input.provider, model: input.model, key: input.key };
}

function cookieHeaders(admission?: AuthoringReviewAdmission): HeadersInit {
  return admission?.trialCookie ? { "Set-Cookie": admission.trialCookie } : {};
}

const stopRequestSchema = z.union([
  z.strictObject({ runId: z.uuidv4() }),
  z.strictObject({ disconnectOpenRouter: z.literal(true) }),
]);

export async function DELETE(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    checkOrigin(request);
    if (new URL(request.url).search)
      throw new HttpError(400, "Invalid review request.");
    const parsed = stopRequestSchema.safeParse(
      await boundedJSON(request, 1024),
    );
    if (!parsed.success) throw new HttpError(400, "Invalid review request.");
    const owner = await resolveAuthoringRequestIdentity({
      request,
      provider: "openrouter",
    });
    if ("runId" in parsed.data)
      await stopExtendedAuthoringRun(parsed.data.runId, owner.identityHash);
    else await stopExtendedOpenRouterRuns(owner.identityHash);
    return new Response(null, { status: 204, headers });
  } catch (error) {
    const safe =
      error instanceof HttpError
        ? error
        : new HttpError(503, "The extended build could not be stopped.");
    return Response.json(
      { error: safe.message },
      { status: safe.status, headers },
    );
  }
}

export async function POST(request: Request) {
  const started = performance.now();
  const requestId = generationRequestId();
  const observation = createGenerationObservation({
    layer: "route",
    requestId,
    clientRunId: clientRunIdFromRequest(request),
  });
  const respond = (response: Response) =>
    withGenerationRequestId(response, requestId);
  let invocationDeadline = AbortSignal.timeout(175_000);
  let invocationEndsAt = started + 175_000;
  let signal = AbortSignal.any([request.signal, invocationDeadline]);
  let extendedExecutionDeadline: AbortSignal | undefined;
  let admission: AuthoringReviewAdmission | undefined;
  let identity: TrialIdentity | undefined;
  let reviewScope: AuthoringReviewDiagnosticScope | undefined;
  let reviewCallIndex: ReturnType<typeof authoringReviewCallIndex> | undefined;
  let reviewAdmitted = false;
  let reviewTerminalEmitted = false;
  let leaseWatch: ReturnType<typeof watchExtendedReviewLease> | undefined;
  let finishDetachedReview: (() => void) | undefined;
  try {
    checkOrigin(request);
    if (new URL(request.url).search)
      throw new HttpError(400, "Invalid review request.");
    if (editorSceneStreamUnsupported(request.headers, "review")) {
      observation.terminal({
        reason: "parser-failure",
        failureCode: "invalid-input",
        httpStatus: 409,
      });
      return respond(editorSceneStreamUpdateResponse("review"));
    }
    if (!authoringReviewConfigured())
      throw new HttpError(
        503,
        "Authoring review is temporarily unavailable. Retry shortly.",
      );
    const rawBody = await boundedJSON(request, 512 * 1024);
    const rawProvider =
      rawBody && typeof rawBody === "object" && "provider" in rawBody
        ? (rawBody as { provider?: unknown }).provider
        : undefined;
    if (
      rawProvider !== "openrouter" &&
      rawProvider !== "openai" &&
      rawProvider !== "free"
    )
      throw new HttpError(400, "Check your connection and world data.");
    await ensureCatalogRelease();
    const parsed = reviewRequestSchema.safeParse(rawBody);
    if (!parsed.success)
      throw new HttpError(400, "Check your connection and world data.");
    const input = parsed.data;
    const reviewProfile = request.headers.has("X-Orbsie-Authoring-Profile")
      ? readAuthoringReviewProfile(request, input.provider, true)
      : undefined;
    const detachedRequested =
      reviewProfile === "extended" &&
      input.provider === "openrouter" &&
      request.headers.get(EXTENDED_BACKGROUND_HEADER) === "1";
    let gameplayPlans:
      ReturnType<typeof sceneGameplayVerificationPlans> | undefined;
    if (detachedRequested) {
      try {
        const plans = sceneGameplayVerificationPlans(
          input.project,
          input.gameplayPlans,
        );
        if (plans.length) gameplayPlans = plans;
      } catch {
        throw new HttpError(
          400,
          "The scene exceeds its gameplay verification budget.",
        );
      }
    }
    validateSceneReviewStructuralObservations(
      input.project,
      input.structuralObservations,
    );
    const feedback = sceneReviewFeedback(
      input.feedback,
      input.structuralObservations,
    );
    const { provider, model, key } = reviewConnection(input);
    if (deepSeekOutputLimit(provider, model)) {
      invocationEndsAt = started + DEEPSEEK_REQUEST_DEADLINE_MS;
      invocationDeadline = AbortSignal.timeout(
        Math.max(0, Math.floor(invocationEndsAt - performance.now())),
      );
      signal = AbortSignal.any([request.signal, invocationDeadline]);
    }

    const catalogModel =
      provider === "openai"
        ? await requireGenerationModel(provider, model, signal, key)
        : await requireGenerationModel(provider, model, signal);
    const outputFormat = resolveGenerationOutputFormat({
      provider,
      model,
      capabilities: catalogModel.capabilities,
      overrides: parseGenerationFormatOverrides(),
    });

    const validatedImage =
      input.reviewImage === undefined
        ? undefined
        : validateSceneReviewImage(input.reviewImage, {
            projectId: input.project.id,
            revision: input.project.revision,
          });
    if (
      validatedImage &&
      catalogModel.capabilities?.imageInput?.supported !== true
    )
      throw new HttpError(
        400,
        "This model does not support image review. Retry with structural feedback.",
      );
    reviewScope = validatedImage ? "visual+structural" : "structural-only";

    if (input.provider === "free") identity = trialIdentity(request);
    observation.phase("admission");
    const sharedAdmission = {
      request,
      prompt: input.prompt,
      provider: input.provider,
      model,
      selected: input.selected,
      localModeling: input.localModeling,
      browserModeling: input.browserModeling,
      runId: input.runId,
      ...(reviewProfile ? { reviewProfile } : {}),
      ...(identity ? { trialIdentity: identity } : {}),
    } satisfies Omit<
      Parameters<typeof admitAuthoringReviewPhase>[0],
      "project" | "reviewPhase" | "signal"
    >;
    admission = await admitAuthoringReviewPhase({
      ...sharedAdmission,
      project: input.project,
      reviewPhase: input.phase as AuthoringReviewPhase,
      signal,
    });
    reviewAdmitted = true;
    if (admission.extendedDeadline !== undefined) {
      const remainingMs = admission.extendedDeadline - Date.now();
      if (remainingMs <= 0)
        throw new HttpError(408, "The extended build reached its time limit.");
      const finished = Promise.withResolvers<void>();
      after(() => finished.promise);
      finishDetachedReview = finished.resolve;
      extendedExecutionDeadline = AbortSignal.any([
        invocationDeadline,
        AbortSignal.timeout(remainingMs),
      ]);
      signal = extendedExecutionDeadline;
      const leaseActive = admission.extendedLeaseActive;
      if (!leaseActive || !(await leaseActive()))
        throw new HttpError(409, "This extended build is no longer running.");
      signal.throwIfAborted();
      leaseWatch = watchExtendedReviewLease(
        leaseActive,
        extendedExecutionDeadline,
      );
      signal = leaseWatch.signal;
    }
    reviewCallIndex = authoringReviewCallIndex(
      input.phase,
      admission.remainingReviewSlots,
      reviewProfile,
    );
    emitAuthoringReviewDiagnostic({
      requestId,
      clientRunId: observation.clientRunId,
      phase: input.phase,
      callIndex: reviewCallIndex,
      scope: reviewScope,
      state: "admission",
      outcome: "admitted",
    });
    observation.phase("provider-start");
    const sharedExecution = {
      provider,
      model,
      ...(isRecommendedModel(model) ? { effort: "low" as const } : {}),
      outputFormat,
      key,
      prompt: input.prompt,
      selected: input.selected,
      browserModeling: input.browserModeling,
      surfaceSlotEditing:
        input.browserModeling &&
        request.headers.get("X-Orbsie-Surface-Slots") === "1",
      capabilities: catalogModel.capabilities,
    } satisfies Omit<SceneReviewExecutionInput, "project" | "phase" | "signal">;
    const result = await executeSceneReview({
      ...sharedExecution,
      requestId,
      project: input.project,
      phase: input.phase,
      reviewImage: validatedImage,
      feedback,
      ...(input.structuralObservations?.stagedAssemblyFitRepair
        ? { assemblyFitRepair: input.structuralObservations.assemblyFit }
        : {}),
      signal,
    });
    const accepted = result.review.verdict === "accept";
    let gameplayVerificationDigest: string | undefined;
    if (request.signal.aborted && gameplayPlans) {
      if (input.project.game && !result.project.game)
        throw new SceneReviewExecutionError(
          "semantic-validation",
          "The correction removed the game program.",
        );
      if (accepted) {
        const evidence = await verifyDetachedGameplay(
          input.project,
          gameplayPlans,
          input.prompt,
          signal,
        );
        signal.throwIfAborted();
        if (!evidence?.passed)
          throw new SceneReviewExecutionError(
            "semantic-validation",
            "The saved game still needs gameplay verification.",
          );
        gameplayVerificationDigest = evidence.geometryDigest;
      }
    }
    if (result.geometryCheck)
      observation.phase(
        result.geometryCheck.status === "baked"
          ? "model-preflight-passed"
          : "model-preflight-unavailable",
      );
    const { binding, response, candidateDigests } = await settleAuthoringReview(
      input.project,
      result,
      admission,
    );
    if (gameplayVerificationDigest)
      response.gameplayVerificationDigest = gameplayVerificationDigest;
    const extendedEndsAt = admission.extendedDeadline;
    const detachedSignal = extendedExecutionDeadline;
    const eligibleDetached =
      detachedRequested &&
      result.review.verdict === "revise" &&
      !result.review.issues.some(({ assemblyFitCheck }) => assemblyFitCheck) &&
      (input.project.game || result.project.game
        ? !!gameplayPlans && !!result.project.game
        : !needsGameplayVerification(
            input.prompt,
            input.project,
            result.project,
            false,
            !!gameplayPlans,
            false,
          )) &&
      response.remainingCalls > 0;
    const backgroundCheckpoint =
      request.signal.aborted &&
      eligibleDetached &&
      request.headers.get(EXTENDED_DURABLE_HEADER) === "1" &&
      Buffer.byteLength(JSON.stringify({ ...response, candidateDigests })) <=
        MAX_EXTENDED_REVIEW_RESULT_BYTES &&
      extendedEndsAt !== undefined
        ? await queueDetachedAuthoringReview({
            runId: input.runId,
            context: {
              key,
              prompt: input.prompt,
              selected: input.selected,
              browserModeling: input.browserModeling,
              surfaceSlotEditing: sharedExecution.surfaceSlotEditing,
              gameplayPlans,
            },
            result,
            remainingTimeMs: invocationEndsAt - performance.now(),
            expiresAt: extendedEndsAt,
            signal,
          }).catch(() => undefined)
        : undefined;
    // Completion clears the lease. Stop its watcher before the fenced write.
    leaseWatch?.stop();
    if (candidateDigests)
      await admission.complete(
        binding,
        accepted,
        signal,
        response,
        backgroundCheckpoint,
        candidateDigests,
      );
    else if (reviewProfile === "extended")
      await admission.complete(binding, accepted, signal, response);
    else await admission.complete(binding, accepted, signal);
    emitAuthoringReviewDiagnostic({
      requestId,
      clientRunId: observation.clientRunId,
      phase: input.phase,
      callIndex: reviewCallIndex,
      scope: result.review.scope,
      state: "terminal",
      outcome:
        result.review.verdict === "accept"
          ? "accepted"
          : input.phase === "final-review" || response.stopReason
            ? "partial"
            : "revised",
    });
    reviewTerminalEmitted = true;
    observation.terminal({ reason: "completed" });
    if (backgroundCheckpoint)
      console.info(
        JSON.stringify({
          event: "authoring-background-review",
          requestId,
          reason: "queued",
        }),
      );
    if (
      request.signal.aborted &&
      eligibleDetached &&
      !backgroundCheckpoint &&
      extendedEndsAt !== undefined &&
      detachedSignal &&
      !detachedSignal.aborted
    ) {
      try {
        if (
          await admission.canContinueDetached?.(result.binding, detachedSignal)
        ) {
          const outcome = await continueDetachedAuthoringReview({
            initial: result,
            remainingCalls: response.remainingCalls,
            signal: detachedSignal,
            ...(gameplayPlans
              ? {
                  verifyGameplay: (
                    project: typeof input.project,
                    signal: AbortSignal,
                  ) =>
                    verifyDetachedGameplay(
                      project,
                      gameplayPlans,
                      input.prompt,
                      signal,
                    ),
                }
              : {}),
            remainingTimeMs: () =>
              Math.min(
                invocationEndsAt - performance.now(),
                extendedEndsAt - Date.now(),
              ),
            admit: (project, reviewPhase, signal) =>
              admitAuthoringReviewPhase({
                ...sharedAdmission,
                project,
                reviewPhase,
                signal,
              }),
            execute: (project, phase, signal, previous, gameplay) =>
              executeSceneReview({
                ...sharedExecution,
                requestId: generationRequestId(),
                project,
                phase,
                signal,
                feedback: [detachedReviewFeedback(previous), gameplay?.feedback]
                  .filter(Boolean)
                  .join("\n"),
              }),
          });
          console.info(
            JSON.stringify({
              event: "authoring-background-review",
              requestId,
              ...outcome,
            }),
          );
        }
      } catch {
        // The first response was already archived. Recovery can replay it.
        console.info(
          JSON.stringify({
            event: "authoring-background-review",
            requestId,
            reason: "handoff-failed",
          }),
        );
      }
    }
    return respond(
      Response.json(response, {
        headers: {
          "Cache-Control": "no-store",
          ...cookieHeaders(admission),
        },
      }),
    );
  } catch (error) {
    await admission?.fail(error);
    const failureKind = reviewFailureKind(error, signal);
    if (failureKind === "correction-geometry")
      observation.phase("model-preflight-rejected");
    if (reviewAdmitted && !reviewTerminalEmitted && reviewScope)
      emitAuthoringReviewDiagnostic({
        requestId,
        clientRunId: observation.clientRunId,
        phase: admission?.reviewPhase ?? "review",
        callIndex: reviewCallIndex,
        scope: reviewScope,
        state: "terminal",
        outcome: signal.aborted ? "cancelled" : "failed",
        failureKind,
        responseFailure:
          error instanceof SceneReviewExecutionError
            ? error.responseFailure
            : undefined,
      });
    const safe = publicError(error, signal);
    const backgroundCode =
      !signal.aborted && error instanceof AuthoringRunLedgerError
        ? error.code === "review-in-progress"
          ? BACKGROUND_REVIEW_ACTIVE_CODE
          : error.code === "review-result-available"
            ? BACKGROUND_REVIEW_READY_CODE
            : undefined
        : undefined;
    observation.terminal({
      reason:
        safe.status === 499
          ? signal.reason?.name === "TimeoutError"
            ? "deadline"
            : "client-abort"
          : safe.status === 400 || safe.status === 422
            ? "parser-failure"
            : "provider-error",
      abortSource:
        safe.status === 499
          ? signal.reason?.name === "TimeoutError"
            ? "deadline"
            : "client"
          : undefined,
      failureCode:
        safe.status === 499
          ? signal.reason?.name === "TimeoutError"
            ? "timeout"
            : "cancelled"
          : safe.status === 400 || safe.status === 422
            ? "invalid-input"
            : "host-unavailable",
      httpStatus: safe.status,
    });
    return respond(
      Response.json(
        {
          error: safe.message,
          ...(backgroundCode ? { code: backgroundCode } : {}),
        },
        {
          status: safe.status,
          headers: {
            "Cache-Control": "no-store",
            ...cookieHeaders(admission),
            ...(reviewAdmitted && !reviewTerminalEmitted
              ? { "X-Orbsie-Review-Failure-Kind": failureKind }
              : {}),
          },
        },
      ),
    );
  } finally {
    leaseWatch?.stop();
    finishDetachedReview?.();
  }
}
