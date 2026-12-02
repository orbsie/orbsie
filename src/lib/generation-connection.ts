import type { CampaignFollowUpScope } from "./campaign-authoring-plan";
import { CATALOG_PLAYBACK_STREAM_HEADER } from "./asset-playback-catalog";
import { PARAMETRIC_ASSEMBLY_STREAM_HEADER } from "./parametric-assembly-templates";
import type { ModelingFeedback } from "./modeling-feedback";
import type { GenerationFeedback } from "./generation-feedback";
import { validatedClientRunId } from "./generation-observability";
import { AUTHORING_NOTES_HEADER } from "./authoring-activity";
import {
  EXTENDED_DURABLE_HEADER,
  EXTENDED_REPAIR_HEADER,
  isExtendedAuthoringProvider,
} from "./server/authoring-run-limits";

export type GenerationConnection = {
  provider: string;
  model: string;
  key: string;
  effort?: string;
  quality?: "Quality" | "Balanced" | "Budget";
  renderer?: "webgl" | "software" | "unknown";
  groundedAuthoringProgress?: boolean;
  authoringPlan?: boolean;
  authoringCheckpoints?: boolean;
  authoringReviewProfile?: "extended";
  durableBackgroundReview?: boolean;
  restoreFinishedReviewOnly?: boolean;
  campaignScope?: CampaignFollowUpScope;
  campaignResume?: boolean;
};

export function isGenerationReady(connection: GenerationConnection): boolean {
  if (connection.provider === "free") return true;
  if (connection.provider === "chatgpt-hosted")
    return Boolean(connection.model.trim() && connection.effort?.trim());
  if (!["openrouter", "gateway"].includes(connection.provider)) return false;
  return Boolean(connection.key.trim() && connection.model.trim());
}

/** Loopback validation retained for the historical Blender transport. */
export function companionOrigin(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw Error("Use the connection link from your local Orbsie companion.");
  return url.origin;
}

export function generationRequest(
  connection: GenerationConnection,
  payload: object,
  options: { clientRunId?: string; authoringNotes?: boolean } = {},
): { url: string; init: RequestInit } {
  const hosted = connection.provider === "chatgpt-hosted";
  if (
    !hosted &&
    !["free", "openrouter", "gateway"].includes(connection.provider)
  )
    throw Error("Choose a supported AI connection.");
  if (!isGenerationReady(connection) && connection.provider !== "free")
    throw Error("Choose a complete AI connection.");
  if (hosted) {
    const source = payload as Record<string, unknown>;
    const hostedPayload = {
      model: connection.model,
      effort: connection.effort,
      prompt: source.prompt,
      project: source.project,
      ...(typeof source.selected === "string"
        ? { selected: source.selected }
        : {}),
      ...(source.modelingFeedback
        ? { modelingFeedback: source.modelingFeedback as ModelingFeedback }
        : {}),
      ...(source.generationFeedback
        ? {
            generationFeedback: source.generationFeedback as GenerationFeedback,
          }
        : {}),
      browserModeling: source.browserModeling === true,
      localModeling: false,
      authoringReview: source.authoringReview === true,
    };
    return {
      url: "/api/chatgpt/generate",
      init: {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(validatedClientRunId(options.clientRunId)
            ? {
                "X-Orbsie-Client-Run-Id": validatedClientRunId(
                  options.clientRunId,
                )!,
              }
            : {}),
        },
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        body: JSON.stringify(hostedPayload),
      },
    };
  }
  return {
    url: "/api/generate",
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [CATALOG_PLAYBACK_STREAM_HEADER]: "1",
        ...(options.authoringNotes ? { [AUTHORING_NOTES_HEADER]: "1" } : {}),
        ...(isExtendedAuthoringProvider(connection.provider) &&
        connection.authoringReviewProfile === "extended"
          ? {
              "X-Orbsie-Authoring-Profile": "extended",
              [EXTENDED_REPAIR_HEADER]: "1",
              ...(connection.provider === "openrouter" &&
              connection.durableBackgroundReview
                ? { [EXTENDED_DURABLE_HEADER]: "1" }
                : {}),
            }
          : {}),
        ...("browserModeling" in payload && payload.browserModeling === true
          ? {
              "X-Orbsie-Surface-Slots": "1",
              [PARAMETRIC_ASSEMBLY_STREAM_HEADER]: "1",
            }
          : {}),
        ...(validatedClientRunId(options.clientRunId)
          ? {
              "X-Orbsie-Client-Run-Id": validatedClientRunId(
                options.clientRunId,
              )!,
            }
          : {}),
      },
      body: JSON.stringify({
        ...payload,
        provider: connection.provider,
        model: connection.model,
        key: connection.key,
      }),
    },
  };
}
