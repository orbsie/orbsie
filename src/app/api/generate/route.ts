import {
  editorSceneStreamUnsupported,
  editorSceneStreamUpdateResponse,
  requestedEditorStreamFeatures,
} from "@/lib/editor-scene-stream";
import {
  CATALOG_DETAIL_FAMILY,
  CATALOG_DETAIL_HEADER,
} from "@/lib/catalog-detail-family.mjs";
import {
  catalogVisualReferenceSchema,
  validateCatalogVisualReference,
} from "@/lib/catalog-visual-reference";
import { findCatalogAsset } from "@/lib/asset-catalog";
import {
  CATALOG_SURFACE_PROFILE,
  CATALOG_MATERIAL_PROFILE_HEADER,
} from "@/lib/catalog-material-profile.mjs";
import {
  CATALOG_ARTICULATION_PROFILE,
  CATALOG_RUNTIME_PROFILE_HEADER,
} from "@/lib/catalog-runtime-profile.mjs";
import {
  authoringResumeSchema,
  validateAuthoringResume,
} from "@/lib/authoring-resume";
import { AUTHORING_NOTES_HEADER } from "@/lib/authoring-activity";
import { CATALOG_PLAYBACK_STREAM_HEADER } from "@/lib/asset-playback-catalog";
import { isRecommendedModel } from "@/lib/model-modes";
import { OPENAI_DEFAULT_MODEL } from "@/lib/openai-model-catalog";
import {
  MAX_ADDITIONAL_GENERATION_ROUNDS,
  MAX_CATALOG_LOOKUP_ROUNDS,
} from "@/lib/generation-rounds";
import { PARAMETRIC_ASSEMBLY_STREAM_HEADER } from "@/lib/parametric-assembly-templates";
import { ensureCatalogRelease } from "@/lib/server/catalog-release";
import { requireGenerationModel } from "../../../lib/server/model-preflight";
import { z } from "zod";
import { after } from "next/server";
import { generationMaxTokens } from "@/lib/server/generation-limits";
import {
  boundedDeepSeekReasoningEffort,
  DEEPSEEK_REQUEST_DEADLINE_MS as GENERATION_REQUEST_DEADLINE_MS,
  isDeepSeekFlash1017,
  limitProviderOutputTokens,
} from "@/lib/server/deepseek-generation";
import {
  EXTENDED_DURABLE_HEADER,
  EXTENDED_REPAIR_HEADER,
} from "@/lib/server/authoring-run-limits";
import {
  durableAuthoringReviewConfigured,
  queueInitialAuthoringReview,
} from "@/lib/server/durable-authoring-review";
import { projectSchema, entitySchema } from "@/lib/protocol";
import { modelingFeedbackSchema } from "@/lib/modeling-feedback";
import { assemblyFitSchema } from "@/lib/assembly-fit";
import { generationFeedbackSchema } from "@/lib/generation-feedback";
import {
  generateCommands,
  GenerationProviderError,
  withStreamKeepalive,
} from "@/lib/server/generation";
import {
  checkOrigin,
  boundedJSON,
  apiError,
  HttpError,
} from "@/lib/server/auth";
import {
  requireTrialProvider,
  trialProviderAvailable,
  trialIdentity,
  claimTrial,
  claimTrialContinuation,
  refundTrial,
  TrialExhausted,
  FreePoolAtCapacity,
  FreeProviderUnavailable,
  FREE_PROVIDER_UNAVAILABLE_MESSAGE,
  type TrialIdentity,
} from "@/lib/server/trial";
import {
  GenerationFormatConfigError,
  parseGenerationFormatOverrides,
  resolveGenerationOutputFormat,
} from "@/lib/server/generation-output-format";
import type { GenerationOutputFormat } from "@/lib/server/generation-output-format";
import {
  admitInitialAuthoringRun,
  authoringReviewConfigured,
  readAuthoringReviewProfile,
  type InitialAuthoringAdmission,
} from "@/lib/server/authoring-run-admission";
import { validateSceneReviewImage } from "@/lib/review-image";
import {
  clientRunIdFromRequest,
  createGenerationObservation,
  generationRequestId,
  observeGenerationStream,
  withGenerationRequestId,
} from "@/lib/server/generation-observability";
export const maxDuration = 300;
export async function POST(request: Request) {
  const started = performance.now();
  const requestId = generationRequestId();
  const routeObservation = createGenerationObservation({
    layer: "route",
    requestId,
    clientRunId: clientRunIdFromRequest(request),
  });
  const respond = (response: Response) =>
    withGenerationRequestId(response, requestId);
  let generationSignal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(GENERATION_REQUEST_DEADLINE_MS),
  ]);
  const routeFailure = (error?: unknown) => {
    const timedOut =
      generationSignal.aborted &&
      generationSignal.reason?.name === "TimeoutError";
    const clientAborted = generationSignal.aborted && !timedOut;
    const httpStatus =
      error instanceof GenerationProviderError
        ? error.providerStatus
        : error instanceof TrialExhausted
          ? 429
          : error instanceof HttpError
            ? error.status
            : 500;
    const providerRejected = error instanceof GenerationProviderError;
    const quota = error instanceof TrialExhausted || httpStatus === 402;
    routeObservation.terminal({
      reason: timedOut
        ? "deadline"
        : clientAborted
          ? "client-abort"
          : providerRejected || quota
            ? "provider-error"
            : error instanceof HttpError &&
                (error.status === 400 || error.status === 413)
              ? "parser-failure"
              : "transport-error",
      abortSource: timedOut ? "deadline" : clientAborted ? "client" : undefined,
      failureCode: timedOut
        ? "timeout"
        : clientAborted
          ? "cancelled"
          : quota
            ? "quota"
            : providerRejected
              ? "provider-rejected"
              : error instanceof HttpError
                ? error.status === 400 || error.status === 413
                  ? "invalid-input"
                  : error.status === 401
                    ? "connection-required"
                    : error.status >= 500
                      ? "host-unavailable"
                      : "unknown"
                : error instanceof GenerationFormatConfigError
                  ? "invalid-input"
                  : "transport",
      ...(httpStatus !== undefined ? { httpStatus } : {}),
    });
  };
  let identity: TrialIdentity | undefined;
  let remaining: number | undefined;
  let legacyTrialClaimed = false;
  let globalHeadroom: number | undefined;
  /**
   * Return one legacy free prompt at most once, only for a provider-side
   * failure before any scene command reached the visitor. Deadlines, client
   * aborts and model output are never refunded.
   */
  let legacyTrialRefunded = false;
  const refundLegacyPrompt = async () => {
    if (!identity || !legacyTrialClaimed) return;
    legacyTrialClaimed = false;
    try {
      remaining = await refundTrial(identity);
      legacyTrialRefunded = true;
    } catch {
      remaining = undefined;
    }
  };
  /** The authoring ledger refunded this run's prompt with its failure. */
  let authoringPromptRefunded = false;
  let admittedModelId: string | undefined;
  let admittedReviewImageInput = false;
  let authoringAdmission: InitialAuthoringAdmission | undefined;
  let providerObservation:
    ReturnType<typeof createGenerationObservation> | undefined;
  try {
    checkOrigin(request);
    if (editorSceneStreamUnsupported(request.headers)) {
      routeObservation.terminal({
        reason: "parser-failure",
        failureCode: "invalid-input",
        httpStatus: 409,
      });
      return respond(editorSceneStreamUpdateResponse());
    }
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
    const parsed = z
      .object({
        provider: z.enum(["openrouter", "openai", "free"]),
        model: z.string().max(150).optional(),
        key: z.string().max(1024).optional(),
        prompt: z.string().min(1).max(4000),
        project: projectSchema,
        localModeling: z.literal(false).default(false),
        browserModeling: z.boolean().default(false),
        selected: entitySchema.shape.id.optional(),
        modelingFeedback: modelingFeedbackSchema.optional(),
        assemblyFit: assemblyFitSchema.optional(),
        generationFeedback: generationFeedbackSchema.optional(),
        reviewImage: z.unknown().optional(),
        catalogVisualReference: catalogVisualReferenceSchema.optional(),
        authoringReview: z.boolean().default(false),
        authoringPlan: z.boolean().optional(),
        authoringCheckpoints: z.boolean().optional(),
        authoringResume: authoringResumeSchema.optional(),
      })
      .safeParse(rawBody);
    if (!parsed.success)
      throw new HttpError(400, "Check your connection and world data.");
    if (parsed.data.authoringResume) {
      if (
        parsed.data.selected !== undefined ||
        parsed.data.authoringCheckpoints !== true ||
        process.env.ORBSIE_AUTHORING_PLAN !== "1" ||
        process.env.ORBSIE_AUTHORING_CHECKPOINTS !== "1"
      )
        throw new HttpError(
          400,
          "Build continuation is unavailable for this request.",
        );
      try {
        validateAuthoringResume(
          parsed.data.project,
          parsed.data.authoringResume,
        );
      } catch {
        throw new HttpError(400, "The saved build cursor is invalid.");
      }
    }
    if (parsed.data.catalogVisualReference) {
      const reference = parsed.data.catalogVisualReference;
      const asset = findCatalogAsset(reference.assetId);
      if (!asset)
        throw new HttpError(400, "This catalog reference is unavailable.");
      try {
        validateCatalogVisualReference(reference, {
          projectId: parsed.data.project.id,
          revision: parsed.data.project.revision,
          selectedId: parsed.data.selected,
          assetId: asset.id,
          sha256: asset.sha256,
        });
      } catch {
        throw new HttpError(
          400,
          "Choose the catalog reference again for this edit.",
        );
      }
    }
    if (parsed.data.authoringReview && !authoringReviewConfigured())
      throw new HttpError(
        503,
        "Authoring review is temporarily unavailable. Retry shortly.",
      );
    const reviewProfile = request.headers.has("X-Orbsie-Authoring-Profile")
      ? readAuthoringReviewProfile(
          request,
          parsed.data.provider,
          parsed.data.authoringReview,
        )
      : undefined;
    if (
      parsed.data.generationFeedback &&
      parsed.data.generationFeedback.projectId !== parsed.data.project.id
    )
      throw new HttpError(400, "Check your connection and world data.");
    const formatOverrides = parseGenerationFormatOverrides();
    const free = parsed.data.provider === "free";
    const maxTokens = generationMaxTokens(
      free ? "free" : reviewProfile === "extended" ? "extended" : "standard",
    );
    const { provider, model, key } = parsed.data;
    let connection: {
      provider: "openrouter" | "openai";
      model: string;
      key: string;
    };
    if (provider === "free") {
      connection = requireTrialProvider();
      // Bound input as well as output for the public shared credential.
      if (JSON.stringify(parsed.data.project).length > 60000)
        throw new HttpError(
          413,
          "Connect your provider to keep building this larger world.",
        );
      if (!(await trialProviderAvailable()))
        throw new FreeProviderUnavailable();
    } else {
      if (!model || !key || key.length < 10)
        throw new HttpError(400, "Check your connection and world data.");
      connection = { provider, model, key };
    }
    const deepSeek = isDeepSeekFlash1017(connection.provider, connection.model);
    const requestedOutputTokens = limitProviderOutputTokens(
      connection.provider,
      connection.model,
      maxTokens,
    );
    if (deepSeek) {
      generationSignal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(
          Math.max(
            0,
            Math.floor(
              GENERATION_REQUEST_DEADLINE_MS - (performance.now() - started),
            ),
          ),
        ),
      ]);
    }
    const catalogModel =
      connection.provider === "openai"
        ? await requireGenerationModel(
            connection.provider,
            connection.model,
            generationSignal,
            connection.key,
          )
        : await requireGenerationModel(
            connection.provider,
            connection.model,
            generationSignal,
          );
    admittedModelId = catalogModel.id;
    admittedReviewImageInput =
      catalogModel.capabilities?.imageInput?.supported === true;
    if (parsed.data.catalogVisualReference && !admittedReviewImageInput)
      throw new HttpError(
        400,
        "Choose a model that accepts images to use this visual reference.",
      );
    const outputFormat: GenerationOutputFormat = resolveGenerationOutputFormat({
      provider: connection.provider,
      model: connection.model,
      capabilities: catalogModel.capabilities,
      overrides: formatOverrides,
    });
    if (free) {
      identity = trialIdentity(request);
      if (!parsed.data.authoringReview) {
        remaining = await claimTrial(identity, {
          onGlobalHeadroom: (units) => {
            globalHeadroom = units;
          },
        });
        legacyTrialClaimed = true;
      }
    }
    if (parsed.data.authoringReview) {
      authoringAdmission = await admitInitialAuthoringRun({
        request,
        project: parsed.data.project,
        prompt: parsed.data.prompt,
        provider,
        model: admittedModelId,
        selected: parsed.data.selected,
        localModeling: parsed.data.localModeling,
        browserModeling: parsed.data.browserModeling,
        ...(reviewProfile ? { reviewProfile } : {}),
        signal: generationSignal,
        trialIdentity: identity,
      });
      if (authoringAdmission.trialRemaining !== null)
        remaining = authoringAdmission.trialRemaining;
    }
    const reasoningEffort = deepSeek
      ? boundedDeepSeekReasoningEffort(requestedOutputTokens)
      : isRecommendedModel(connection.model)
        ? "low"
        : undefined;
    providerObservation = createGenerationObservation({
      layer: "provider",
      requestId,
      clientRunId: routeObservation.clientRunId,
      provider,
      admittedModel: admittedModelId,
      requestedOutputTokens,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    });
    const continuationIdentity =
      free && deepSeek && !authoringAdmission ? identity : undefined;
    const authoringPlan =
      (parsed.data.authoringPlan === true ||
        parsed.data.authoringResume !== undefined) &&
      process.env.ORBSIE_AUTHORING_PLAN === "1" &&
      (outputFormat === "ndjson" || outputFormat === "json-object");
    const admission = authoringAdmission;
    const expiresAt = admission?.extendedDeadline;
    const surfaceSlotEditing =
      parsed.data.browserModeling &&
      request.headers.get("X-Orbsie-Surface-Slots") === "1";
    const prepareBackgroundReview =
      provider === "openrouter" &&
      reviewProfile === "extended" &&
      request.headers.get(EXTENDED_DURABLE_HEADER) === "1" &&
      durableAuthoringReviewConfigured();
    const lifecycle =
      admission && prepareBackgroundReview && expiresAt !== undefined
        ? {
            ...admission.lifecycle,
            onComplete: async (
              completion: Parameters<
                NonNullable<typeof admission.lifecycle.onComplete>
              >[0],
            ) => {
              const checkpoint = await queueInitialAuthoringReview({
                runId: admission.runId,
                completion,
                context: {
                  key: connection.key,
                  prompt: parsed.data.prompt,
                  selected: parsed.data.selected,
                  browserModeling: parsed.data.browserModeling,
                  surfaceSlotEditing,
                },
                expiresAt,
                remainingTimeMs:
                  GENERATION_REQUEST_DEADLINE_MS -
                  (performance.now() - started),
                signal: completion.signal,
              }).catch(() => undefined);
              await admission.complete(
                completion.binding,
                completion.signal,
                checkpoint,
              );
              if (checkpoint)
                console.info(
                  JSON.stringify({
                    event: "authoring-background-review",
                    requestId,
                    reason: "initial-queued",
                  }),
                );
            },
          }
        : admission?.lifecycle;
    let validatedReviewImage:
      ReturnType<typeof validateSceneReviewImage> | undefined;
    if (admittedReviewImageInput && parsed.data.reviewImage !== undefined) {
      try {
        validatedReviewImage = validateSceneReviewImage(
          parsed.data.reviewImage,
          {
            projectId: parsed.data.project.id,
            revision: parsed.data.project.revision,
          },
        );
      } catch {
        // Ignore stale or malformed client screenshots rather than blocking generation.
        validatedReviewImage = undefined;
      }
    }
    const claimOutputContinuation = authoringAdmission
      ? (authoringAdmission.claimInitialContinuation ?? (async () => false))
      : free
        ? identity
          ? (signal: AbortSignal) => claimTrialContinuation(identity!, signal)
          : async () => false
        : async () => true;
    // Each sponsored lookup claims one shared unit. Offer only the lookups
    // the shared pool can still pay for, so a lookup never strands a prompt.
    const catalogLookupRounds = authoringAdmission
      ? MAX_ADDITIONAL_GENERATION_ROUNDS
      : free && globalHeadroom !== undefined
        ? Math.min(MAX_CATALOG_LOOKUP_ROUNDS, globalHeadroom)
        : undefined;
    const enableCatalogLookup =
      connection.provider === "openai" &&
      admittedModelId === OPENAI_DEFAULT_MODEL &&
      catalogModel.capabilities?.tools?.supported === true &&
      outputFormat !== "ndjson" &&
      (catalogLookupRounds === undefined || catalogLookupRounds > 0) &&
      (!authoringAdmission ||
        authoringAdmission.claimInitialContinuation !== undefined);
    const streamFeatures = requestedEditorStreamFeatures(request.headers);
    const stream = await generateCommands({
      ...parsed.data,
      ...connection,
      capabilities: catalogModel.capabilities,
      reviewImage: validatedReviewImage,
      maxTokens: requestedOutputTokens,
      catalogDetailFamily:
        request.headers.get(CATALOG_DETAIL_HEADER) === CATALOG_DETAIL_FAMILY
          ? CATALOG_DETAIL_FAMILY
          : undefined,
      catalogMaterialProfile:
        request.headers.get(CATALOG_MATERIAL_PROFILE_HEADER) ===
        CATALOG_SURFACE_PROFILE
          ? CATALOG_SURFACE_PROFILE
          : undefined,
      catalogRuntimeProfile:
        request.headers.get(CATALOG_RUNTIME_PROFILE_HEADER) ===
        CATALOG_ARTICULATION_PROFILE
          ? CATALOG_ARTICULATION_PROFILE
          : undefined,
      streamCatalogPlayback:
        request.headers.get(CATALOG_PLAYBACK_STREAM_HEADER) === "1",
      streamAssemblyParameters:
        request.headers.get(PARAMETRIC_ASSEMBLY_STREAM_HEADER) === "1",
      surfaceSlotEditing,
      signal: generationSignal,
      outputFormat,
      authoringPlan,
      authoringNotes: request.headers.get(AUTHORING_NOTES_HEADER) === "1",
      authoringCheckpoints:
        authoringPlan &&
        parsed.data.authoringCheckpoints === true &&
        process.env.ORBSIE_AUTHORING_CHECKPOINTS === "1",
      claimGenerationContinuation: continuationIdentity
        ? (signal) => claimTrialContinuation(continuationIdentity, signal)
        : reviewProfile === "extended"
          ? request.headers.get(EXTENDED_REPAIR_HEADER) === "1"
            ? authoringAdmission?.claimInitialRepair
            : undefined
          : // Sponsored Astra (free over OpenAI) repairs like paid OpenAI,
            // charging the shared pool through claimOutputContinuation. A
            // standard review-bound run keeps its review slots for review:
            // its editor accepts a repair notice only in extended runs.
            connection.provider === "openai" &&
              !authoringAdmission &&
              process.env.ORBSIE_GENERATION_CONTINUATIONS !== "0"
            ? claimOutputContinuation
            : deepSeek && !free && !authoringAdmission
              ? async () => true
              : undefined,
      // A standard review-bound run spends one review slot only to repair a
      // round whose only output was an unusable plan, and only for an editor
      // that accepts that repair notice.
      claimInvalidPlanRepair:
        reviewProfile !== "extended" && streamFeatures.planRepair
          ? authoringAdmission?.claimInitialContinuation
          : undefined,
      claimOutputContinuation,
      ...(enableCatalogLookup
        ? {
            catalogTools: true,
            claimCatalogContinuation: claimOutputContinuation,
            ...(catalogLookupRounds !== undefined
              ? { catalogLookupRounds }
              : {}),
          }
        : {}),
      deadlineAt:
        Date.now() +
        Math.max(
          0,
          GENERATION_REQUEST_DEADLINE_MS - (performance.now() - started),
        ),
      streamFeatures,
      ...(identity && legacyTrialClaimed
        ? { onProviderFailureBeforeOutput: refundLegacyPrompt }
        : {}),
      observability: providerObservation,
      retainTrace:
        process.env.ORBSIE_RAW_PROVIDER_LOGS === "1" ? after : undefined,
      lifecycle,
      prepareBackgroundReview,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    });
    return respond(
      new Response(
        withStreamKeepalive(
          observeGenerationStream(stream, routeObservation, generationSignal),
          generationSignal,
        ),
        {
          headers: {
            "Content-Type": "application/x-ndjson",
            "Cache-Control": "no-store",
            "X-Accel-Buffering": "no",
            ...(identity || authoringAdmission?.trialCookie
              ? {
                  "Set-Cookie":
                    authoringAdmission?.trialCookie ?? identity!.cookie,
                  ...(remaining === undefined
                    ? {}
                    : { "X-Orbsie-Trial-Remaining": String(remaining) }),
                }
              : {}),
            ...(authoringAdmission
              ? {
                  "X-Orbsie-Authoring-Run-Id": authoringAdmission.runId,
                  ...(authoringAdmission.extendedDeadline !== undefined
                    ? {
                        "X-Orbsie-Authoring-Profile": "extended",
                        "X-Orbsie-Authoring-Deadline": String(
                          authoringAdmission.extendedDeadline,
                        ),
                      }
                    : {}),
                  "X-Orbsie-Review-Image-Supported": admittedReviewImageInput
                    ? "1"
                    : "0",
                }
              : {}),
          },
        },
      ),
    );
  } catch (e) {
    // This catch only runs before the NDJSON response is returned, so no
    // partial stream can earn a refund. A provider rejection (402, 429, 5xx,
    // 401/403) or an unreachable provider produced nothing; a client abort or
    // the request deadline never qualifies. Keep the provider's response if
    // reconciliation fails, and omit a stale remaining-count header.
    // generateCommands reports an unreachable provider as a provider error.
    const freeProviderFailed = e instanceof GenerationProviderError;
    if (freeProviderFailed && !generationSignal.aborted)
      await refundLegacyPrompt();
    if (authoringAdmission) {
      // The ledger applies the same policy, once, with the run's failure.
      await authoringAdmission.fail(e, {
        providerFailedBeforeOutput:
          freeProviderFailed && !generationSignal.aborted,
      });
      const settlement = await authoringAdmission.failureSettlement();
      if (settlement?.promptRefunded) {
        authoringPromptRefunded = true;
        remaining = settlement.trialRemaining;
      }
    }
    if (providerObservation) {
      const providerAborted = generationSignal.aborted;
      providerObservation.terminal({
        reason: providerAborted
          ? generationSignal.reason?.name === "TimeoutError"
            ? "deadline"
            : "client-abort"
          : e instanceof GenerationProviderError
            ? "provider-error"
            : "transport-error",
        abortSource: providerAborted
          ? generationSignal.reason?.name === "TimeoutError"
            ? "deadline"
            : "client"
          : undefined,
        failureCode: providerAborted
          ? generationSignal.reason?.name === "TimeoutError"
            ? "timeout"
            : "cancelled"
          : e instanceof GenerationProviderError
            ? e.status === 402
              ? "quota"
              : "provider-rejected"
            : "transport",
        httpStatus: generationSignal.aborted
          ? undefined
          : e instanceof GenerationProviderError
            ? e.providerStatus
            : 500,
      });
    }
    routeFailure(e);
    if (e instanceof GenerationFormatConfigError)
      return respond(apiError(new HttpError(500, e.message)));
    if (e instanceof FreeProviderUnavailable)
      return respond(
        Response.json(
          {
            error: FREE_PROVIDER_UNAVAILABLE_MESSAGE,
            code: "FREE_PROVIDER_UNAVAILABLE",
          },
          { status: e.status, headers: { "Cache-Control": "no-store" } },
        ),
      );
    if (e instanceof TrialExhausted)
      return respond(
        Response.json(
          {
            error: e.message,
            code:
              e instanceof FreePoolAtCapacity
                ? "FREE_POOL_AT_CAPACITY"
                : "FREE_LIMIT_REACHED",
            remaining: 0,
            ...(e.resetAt ? { resetAt: e.resetAt } : {}),
          },
          {
            status: 429,
            headers: {
              "Cache-Control": "no-store",
              ...(identity ? { "Set-Cookie": identity.cookie } : {}),
            },
          },
        ),
      );
    if (
      identity &&
      e instanceof GenerationProviderError &&
      e.providerStatus === 402
    ) {
      const headers = new Headers({ "Cache-Control": "no-store" });
      headers.set(
        "Set-Cookie",
        authoringAdmission?.trialCookie ?? identity.cookie,
      );
      if (remaining !== undefined)
        headers.set("X-Orbsie-Trial-Remaining", String(remaining));
      return respond(
        Response.json(
          {
            error:
              "Free generation is temporarily unavailable. Connect your provider to continue.",
            code: "FREE_PROVIDER_UNAVAILABLE",
          },
          { status: 402, headers },
        ),
      );
    }
    if (identity && freeProviderFailed && !generationSignal.aborted) {
      // Say whether the prompt was counted and offer the next step.
      const headers = new Headers({ "Cache-Control": "no-store" });
      headers.set(
        "Set-Cookie",
        authoringAdmission?.trialCookie ?? identity.cookie,
      );
      if (remaining !== undefined)
        headers.set("X-Orbsie-Trial-Remaining", String(remaining));
      return respond(
        Response.json(
          {
            error:
              legacyTrialRefunded || authoringPromptRefunded
                ? "The free AI provider is busy and didn't start your build. Your prompt wasn't counted; try again in a moment or connect a provider."
                : "The free AI provider is busy and didn't start your build. Try again in a moment or connect a provider.",
            code: "FREE_PROVIDER_UNAVAILABLE",
          },
          {
            status:
              e instanceof GenerationProviderError
                ? e.status === 429
                  ? 429
                  : 503
                : 503,
            headers,
          },
        ),
      );
    }
    if (identity) {
      const response = apiError(
        e instanceof GenerationProviderError
          ? new HttpError(
              e.status,
              "Free generation is temporarily unavailable. Connect your provider to continue.",
            )
          : e,
      );
      response.headers.set("Set-Cookie", identity.cookie);
      if (remaining !== undefined)
        response.headers.set("X-Orbsie-Trial-Remaining", String(remaining));
      response.headers.set("Cache-Control", "no-store");
      return respond(response);
    }
    if (e instanceof GenerationProviderError && e.status === 401)
      return respond(
        Response.json(
          { error: e.message, code: "PROVIDER_AUTH_REJECTED" },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        ),
      );
    if (e instanceof GenerationProviderError && e.status === 403)
      return respond(
        Response.json(
          { error: e.message, code: "PROVIDER_ACCESS_DENIED" },
          { status: 403, headers: { "Cache-Control": "no-store" } },
        ),
      );
    if (e instanceof GenerationProviderError)
      return respond(apiError(new HttpError(e.status, e.message)));
    return respond(apiError(e));
  }
}
