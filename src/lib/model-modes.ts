import type { ModelCapabilities } from "./model-capabilities";
export const OPENROUTER_ASTRA_MODEL = "openai/gpt-6-astra";
export const OPENAI_ASTRA_MODEL = "gpt-6-astra";
export const modelModes = [
  {
    label: "Quality",
    id: OPENROUTER_ASTRA_MODEL,
    name: "Astra",
    description: "Complex worlds",
  },
  {
    label: "Balanced",
    id: "openai/gpt-6-luna",
    name: "Luna",
    description: "Everyday creation",
  },
  {
    label: "Budget",
    id: "z-ai/glm-5.3-flash",
    name: "GLM-5.3-Flash",
    description: "Lower cost",
  },
] as const;
const openAIModelModes = [
  {
    label: "Quality",
    id: OPENAI_ASTRA_MODEL,
    name: "Astra",
    description: "Complex worlds",
  },
  {
    label: "Balanced",
    id: "gpt-6-sol",
    name: "Sol",
    description: "Everyday creation",
  },
  {
    label: "Budget",
    id: "gpt-6-luna",
    name: "Luna",
    description: "Lower cost",
  },
] as const;
export function isOpenAIAuthoringModel(id: string) {
  return openAIModelModes.some((mode) => mode.id === id);
}
// Catalog namespaces differ; these IDs are submitted unchanged to each provider.
const gatewayModelModes = modelModes.map((mode) => ({
  ...mode,
  id: mode.label === "Budget" ? "zai/glm-5.3-flash" : mode.id,
}));
export function modelModesForProvider(provider: string) {
  if (provider === "openai") return openAIModelModes;
  return provider === "gateway" ? gatewayModelModes : modelModes;
}
export function isRecommendedModel(id: string) {
  return (
    modelModes.some((mode) => mode.id === id) ||
    isOpenAIAuthoringModel(id) ||
    gatewayModelModes.some((mode) => mode.id === id)
  );
}

const legacyLunaProviderOrder = Object.freeze([
  "OpenAI",
  "Amazon Bedrock",
  "Azure",
]);
const lunaProviderOrder = Object.freeze(["OpenAI", "Amazon Bedrock"]);
const deepSeekFlashIgnoredProviders = Object.freeze(["Krea"]);

export function openrouterProviderRouting(model: string) {
  if (model === "openai/gpt-6-luna")
    return { order: lunaProviderOrder, allow_fallbacks: false };
  if (model === "openai/gpt-5.6-luna")
    return { order: legacyLunaProviderOrder, allow_fallbacks: false };
  if (model === "deepseek/deepseek-v4.1-flash-1017")
    return { ignore: deepSeekFlashIgnoredProviders };
  return undefined;
}

export type CatalogModel = {
  capabilities?: ModelCapabilities;
  id: string;
  name: string;
  /** Estimated USD per one million tokens; null means unavailable. */
  inputPrice: number | null;
  cachedInputPrice: number | null;
  outputPrice: number | null;
  /** External 3D preference rank; null is unranked, not proof of lower quality. */
  qualityRank: number | null;
};
