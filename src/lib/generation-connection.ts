import {
  EDITOR_SCENE_STREAM_HEADER,
  EDITOR_SCENE_STREAM_VERSION,
  EDITOR_STREAM_FEATURES_HEADER,
  EDITOR_STREAM_FEATURES_VALUE,
} from "./editor-scene-stream";
import {
  CATALOG_DETAIL_FAMILY,
  CATALOG_DETAIL_HEADER,
} from "./catalog-detail-family.mjs";
import {
  CATALOG_SURFACE_PROFILE,
  CATALOG_MATERIAL_PROFILE_HEADER,
} from "./catalog-material-profile.mjs";
import {
  CATALOG_ARTICULATION_PROFILE,
  CATALOG_RUNTIME_PROFILE_HEADER,
} from "./catalog-runtime-profile.mjs";
import type { CampaignFollowUpScope } from "./campaign-authoring-plan";
import { CATALOG_PLAYBACK_STREAM_HEADER } from "./asset-playback-catalog";
import { PARAMETRIC_ASSEMBLY_STREAM_HEADER } from "./parametric-assembly-templates";
import { validatedClientRunId } from "./generation-observability";
import { AUTHORING_NOTES_HEADER } from "./authoring-activity";
import { isOpenAIAuthoringModel } from "./model-modes";
import type { CatalogModel } from "./model-modes";
import { openAIModelCapabilities, isOpenAIModel } from "./openai-model-catalog";
import { modelCapabilities } from "./model-capabilities";
import type { CatalogVisualReference } from "./catalog-visual-reference";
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
  /** Ephemeral input for this run only. */
  catalogVisualReference?: CatalogVisualReference;
};

export function supportsCatalogReferenceImages(
  provider: string | null | undefined,
  model: string | null | undefined,
  openRouterCatalog: readonly CatalogModel[] = [],
): boolean {
  if (!model) return false;
  if (provider === "openai")
    return (
      isOpenAIModel(model) &&
      openAIModelCapabilities(model).imageInput?.supported === true
    );
  if (provider !== "openrouter") return false;
  const catalogCapability = openRouterCatalog.find(
    (entry) => entry.id === model,
  )?.capabilities?.imageInput;
  return (
    (
      catalogCapability ??
      modelCapabilities({ id: model }, "openrouter").imageInput
    )?.supported === true
  );
}

export function isGenerationReady(connection: GenerationConnection): boolean {
  if (connection.provider === "free") return true;
  if (connection.provider === "openai")
    return (
      connection.key.trim().length >= 10 &&
      isOpenAIAuthoringModel(connection.model)
    );
  if (connection.provider !== "openrouter") return false;
  return Boolean(connection.key.trim() && connection.model.trim());
}

export function isFreeCampaignSupported(
  provider: string | null | undefined,
  model: string | null | undefined,
): boolean {
  return (
    provider === "openai" ||
    (provider === "openrouter" &&
      typeof model === "string" &&
      model.startsWith("deepseek/"))
  );
}

export function isCampaignConnectionReady(
  connection: GenerationConnection,
  options?: { freeSupported?: boolean },
): boolean {
  if (connection.provider === "free") return options?.freeSupported !== false;
  return (
    isGenerationReady(connection) &&
    (connection.provider === "openai" ||
      (connection.provider === "openrouter" &&
        connection.model.startsWith("deepseek/")))
  );
}

/** An unfinished OpenAI connection never falls back to the trial allowance. */
export function canUseImplicitFree(provider: string, explicitOpenAI: boolean) {
  return (
    provider === "openrouter" || (provider === "openai" && !explicitOpenAI)
  );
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
  if (!["free", "openai", "openrouter"].includes(connection.provider))
    throw Error("Choose a supported AI connection: OpenAI API or OpenRouter.");
  if (!isGenerationReady(connection))
    throw Error("Choose a complete AI connection.");
  return {
    url: "/api/generate",
    init: {
      method: "POST",
      ...(connection.provider === "openai"
        ? {
            credentials: "same-origin" as const,
            redirect: "error" as const,
            cache: "no-store" as const,
          }
        : {}),
      headers: {
        "Content-Type": "application/json",
        [CATALOG_PLAYBACK_STREAM_HEADER]: "1",
        [EDITOR_SCENE_STREAM_HEADER]: EDITOR_SCENE_STREAM_VERSION,
        [EDITOR_STREAM_FEATURES_HEADER]: EDITOR_STREAM_FEATURES_VALUE,
        [CATALOG_RUNTIME_PROFILE_HEADER]: CATALOG_ARTICULATION_PROFILE,
        [CATALOG_MATERIAL_PROFILE_HEADER]: CATALOG_SURFACE_PROFILE,
        [CATALOG_DETAIL_HEADER]: CATALOG_DETAIL_FAMILY,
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
