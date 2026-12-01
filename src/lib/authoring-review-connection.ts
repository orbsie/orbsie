import { compactSceneGeometry, type Project } from "./protocol";
import type { SceneReviewImage } from "./review-image";
import type { SceneReviewPhase } from "./scene-review";
import type { GameVerificationPlan } from "./game-verification-plan";
import type { SceneReviewStructuralObservations } from "./server/scene-review-observations";
import { validatedClientRunId } from "./generation-observability";
import {
  isGenerationReady,
  type GenerationConnection,
} from "./generation-connection";
import {
  EXTENDED_BACKGROUND_HEADER,
  EXTENDED_DURABLE_HEADER,
  isExtendedAuthoringProvider,
} from "./server/authoring-run-limits";

export type AuthoringReviewRequest = {
  runId: string;
  phase: SceneReviewPhase;
  prompt: string;
  project: Project;
  selected?: string;
  browserModeling: boolean;
  reviewImage?: SceneReviewImage;
  structuralObservations?: SceneReviewStructuralObservations;
  feedback?: string;
  gameplayPlans?: readonly GameVerificationPlan[];
};

export type AuthoringReviewStartRequest = {
  priorRunId: string;
  prompt: string;
  project: Project;
  selected?: string;
  browserModeling: boolean;
  restartReview?: boolean;
};

/** Recover the original extended budget, or admit a standard review-only run. */
export function authoringReviewStartRequest(
  connection: GenerationConnection,
  input: AuthoringReviewStartRequest,
  clientRunId: string,
): { url: string; init: RequestInit } {
  const inspect =
    connection.restoreFinishedReviewOnly === true &&
    connection.provider === "openrouter" &&
    connection.authoringReviewProfile === "extended" &&
    !!connection.model &&
    !input.restartReview;
  if (
    !["free", "openrouter", "gateway", "chatgpt-hosted"].includes(
      connection.provider,
    ) ||
    (!inspect && !isGenerationReady(connection))
  )
    throw Error("Choose a complete AI connection.");
  if (!validatedClientRunId(input.priorRunId))
    throw Error("The authoring review run is unavailable.");
  const validatedClientId = validatedClientRunId(clientRunId);
  if (!validatedClientId) throw Error("The authoring request is unavailable.");
  const hosted = connection.provider === "chatgpt-hosted";
  const body = {
    priorRunId: input.priorRunId,
    prompt: input.prompt,
    project: compactSceneGeometry(input.project),
    ...(input.selected ? { selected: input.selected } : {}),
    browserModeling: input.browserModeling,
    localModeling: false,
    ...(hosted
      ? { model: connection.model, effort: connection.effort }
      : connection.provider === "free"
        ? { provider: "free" }
        : inspect
          ? { provider: connection.provider, model: connection.model }
          : {
              provider: connection.provider,
              model: connection.model,
              key: connection.key,
            }),
  };
  return {
    url: hosted ? "/api/chatgpt/review/start" : "/api/generate/review/start",
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Orbsie-Client-Run-Id": validatedClientId,
        ...(isExtendedAuthoringProvider(connection.provider) &&
        connection.authoringReviewProfile === "extended"
          ? {
              "X-Orbsie-Authoring-Profile": "extended",
              "X-Orbsie-Authoring-Replay": inspect
                ? "inspect"
                : input.restartReview
                  ? "restart"
                  : "restore",
            }
          : {}),
      },
      body: JSON.stringify(body),
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
    },
  };
}

/** Build a review request from the original connection, never from model output. */
export function authoringReviewRequest(
  connection: GenerationConnection,
  input: AuthoringReviewRequest,
  clientRunId: string,
): { url: string; init: RequestInit } {
  if (
    !["free", "openrouter", "gateway", "chatgpt-hosted"].includes(
      connection.provider,
    ) ||
    !isGenerationReady(connection)
  )
    throw Error("Choose a complete AI connection.");
  if (!validatedClientRunId(input.runId))
    throw Error("The authoring review run is unavailable.");
  const validatedClientId = validatedClientRunId(clientRunId);
  if (!validatedClientId) throw Error("The authoring request is unavailable.");
  const hosted = connection.provider === "chatgpt-hosted";
  const body = {
    runId: input.runId,
    phase: input.phase,
    prompt: input.prompt,
    project: compactSceneGeometry(input.project),
    ...(input.selected ? { selected: input.selected } : {}),
    browserModeling: input.browserModeling,
    localModeling: false,
    ...(input.reviewImage ? { reviewImage: input.reviewImage } : {}),
    ...(input.structuralObservations
      ? { structuralObservations: input.structuralObservations }
      : {}),
    ...(input.feedback ? { feedback: input.feedback } : {}),
    ...(connection.provider === "openrouter" &&
    connection.authoringReviewProfile === "extended" &&
    input.gameplayPlans?.length
      ? { gameplayPlans: input.gameplayPlans }
      : {}),
    ...(hosted
      ? { model: connection.model, effort: connection.effort }
      : connection.provider === "free"
        ? { provider: "free" }
        : {
            provider: connection.provider,
            model: connection.model,
            key: connection.key,
          }),
  };
  return {
    url: hosted ? "/api/chatgpt/review" : "/api/generate/review",
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Orbsie-Client-Run-Id": validatedClientId,
        ...(input.browserModeling ? { "X-Orbsie-Surface-Slots": "1" } : {}),
        ...(isExtendedAuthoringProvider(connection.provider) &&
        connection.authoringReviewProfile === "extended"
          ? {
              "X-Orbsie-Authoring-Profile": "extended",
              ...(connection.provider === "openrouter"
                ? {
                    [EXTENDED_BACKGROUND_HEADER]: "1",
                    ...(connection.durableBackgroundReview
                      ? { [EXTENDED_DURABLE_HEADER]: "1" }
                      : {}),
                  }
                : {}),
            }
          : {}),
      },
      body: JSON.stringify(body),
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
    },
  };
}
