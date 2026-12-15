import {
  editorSceneStreamUnsupported,
  editorSceneStreamUpdateResponse,
} from "@/lib/editor-scene-stream";
import { ensureCatalogRelease } from "@/lib/server/catalog-release";
import { z } from "zod";
import {
  compactSceneGeometry,
  entitySchema,
  projectSchema,
} from "../../../../../lib/protocol";
import {
  boundedJSON,
  checkOrigin,
  HttpError,
} from "../../../../../lib/server/auth";
import {
  admitExtendedAuthoringRecovery,
  admitReviewOnlyAuthoringRun,
  authoringReviewConfigured,
  readAuthoringReviewProfile,
} from "../../../../../lib/server/authoring-run-admission";
import { requireGenerationModel } from "../../../../../lib/server/model-preflight";
import {
  requireTrialProvider,
  trialProviderAvailable,
  FreeProviderUnavailable,
  trialIdentity,
  type TrialIdentity,
} from "../../../../../lib/server/trial";
import {
  clientRunIdFromRequest,
  createGenerationObservation,
  generationRequestId,
  withGenerationRequestId,
} from "../../../../../lib/server/generation-observability";

export const runtime = "nodejs";
export const maxDuration = 30;

const reviewStartRequestSchema = z
  .object({
    priorRunId: z.string().uuid(),
    provider: z.enum(["free", "openrouter", "openai"]),
    model: z.string().min(1).max(150).optional(),
    key: z.string().max(1024).optional(),
    prompt: z.string().min(1).max(4000),
    project: projectSchema,
    localModeling: z.literal(false).default(false),
    browserModeling: z.boolean().default(false),
    selected: entitySchema.shape.id.optional(),
  })
  .strict();

type ReviewStartRequest = z.infer<typeof reviewStartRequestSchema>;

function reviewTarget(input: ReviewStartRequest) {
  if (input.provider === "free") return requireTrialProvider();
  if (!input.model || !input.key || input.key.length < 10)
    throw new HttpError(400, "Check your connection and world data.");
  return { provider: input.provider, model: input.model, key: input.key };
}

function routeError(error: unknown, signal: AbortSignal): HttpError {
  if (signal.aborted)
    return new HttpError(499, "The review start was canceled.");
  if (error instanceof HttpError) return error;
  return new HttpError(
    503,
    "Authoring review is temporarily unavailable. Retry shortly.",
  );
}

export async function POST(request: Request) {
  const requestId = generationRequestId();
  const observation = createGenerationObservation({
    layer: "route",
    requestId,
    clientRunId: clientRunIdFromRequest(request),
  });
  const respond = (response: Response) =>
    withGenerationRequestId(response, requestId);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]);
  let identity: TrialIdentity | undefined;
  try {
    checkOrigin(request);
    if (new URL(request.url).search)
      throw new HttpError(400, "Invalid review request.");
    const replayMode = request.headers.get("X-Orbsie-Authoring-Replay");
    if (
      replayMode !== "inspect" &&
      replayMode !== "restore" &&
      editorSceneStreamUnsupported(request.headers, "review")
    ) {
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
    const parsed = reviewStartRequestSchema.safeParse(rawBody);
    if (!parsed.success)
      throw new HttpError(400, "Check your connection and world data.");
    const input = parsed.data;
    const reviewProfile = readAuthoringReviewProfile(
      request,
      input.provider,
      true,
    );
    const inspect = replayMode === "inspect";
    if (
      replayMode !== null &&
      (reviewProfile !== "extended" ||
        (replayMode !== "restore" && replayMode !== "restart" && !inspect) ||
        (inspect && (input.provider !== "openrouter" || !input.model)))
    )
      throw new HttpError(400, "Invalid Extended review recovery mode.");
    const { provider, model, key } = inspect
      ? { provider: "openrouter" as const, model: input.model!, key: undefined }
      : reviewTarget(input);
    const free = input.provider === "free";
    if (free) {
      if (JSON.stringify(compactSceneGeometry(input.project)).length > 60_000)
        throw new HttpError(
          413,
          "Connect your provider to keep building this larger world.",
        );
      if (!(await trialProviderAvailable()))
        throw new FreeProviderUnavailable();
    }

    const catalogModel = inspect
      ? undefined
      : provider === "openai"
        ? await requireGenerationModel(provider, model, signal, key)
        : await requireGenerationModel(provider, model, signal);
    if (free) identity = trialIdentity(request);

    observation.phase("admission");
    const admissionInput = {
      request,
      project: input.project,
      prompt: input.prompt,
      provider: input.provider,
      model: catalogModel?.id ?? model,
      selected: input.selected,
      localModeling: input.localModeling,
      browserModeling: input.browserModeling,
      priorRunId: input.priorRunId,
      signal,
      ...(identity ? { trialIdentity: identity } : {}),
    };
    const extended =
      reviewProfile === "extended"
        ? await admitExtendedAuthoringRecovery({
            ...admissionInput,
            ...(replayMode ? { replayMode } : {}),
          })
        : undefined;
    const admitted =
      extended ?? (await admitReviewOnlyAuthoringRun(admissionInput));

    observation.terminal({ reason: "completed" });
    const headers = new Headers({ "Cache-Control": "no-store" });
    const cookie = admitted.trialCookie ?? identity?.cookie;
    if (cookie) headers.set("Set-Cookie", cookie);
    if (admitted.trialRemaining !== null)
      headers.set("X-Orbsie-Trial-Remaining", String(admitted.trialRemaining));
    return respond(
      Response.json(
        {
          runId: admitted.runId,
          reviewImageSupported:
            catalogModel?.capabilities?.imageInput?.supported === true,
          ...(extended
            ? {
                remainingCalls: extended.remainingCalls,
                expiresAt: extended.expiresAt,
                ...(extended.replay ? { replay: extended.replay } : {}),
              }
            : {}),
        },
        { headers },
      ),
    );
  } catch (error) {
    const safe = routeError(error, signal);
    const timedOut =
      safe.status === 499 && signal.reason?.name === "TimeoutError";
    observation.terminal({
      reason: timedOut
        ? "deadline"
        : safe.status === 499
          ? "client-abort"
          : safe.status === 400 || safe.status === 413
            ? "parser-failure"
            : safe.status >= 500
              ? "transport-error"
              : "provider-error",
      ...(safe.status === 499
        ? { abortSource: timedOut ? "deadline" : "client" }
        : {}),
      failureCode: timedOut
        ? "timeout"
        : safe.status === 499
          ? "cancelled"
          : safe.status === 400 || safe.status === 413
            ? "invalid-input"
            : safe.status === 429
              ? "quota"
              : safe.status >= 500
                ? "host-unavailable"
                : "unknown",
      httpStatus: safe.status,
    });
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (identity) {
      headers.set("Set-Cookie", identity.cookie);
      if (safe.status === 429) headers.set("X-Orbsie-Trial-Remaining", "0");
    }
    return respond(
      Response.json(
        {
          error: safe.message,
          ...(safe.status === 410
            ? { code: "EXTENDED_REVIEW_UNAVAILABLE" }
            : {}),
        },
        { status: safe.status, headers },
      ),
    );
  }
}
