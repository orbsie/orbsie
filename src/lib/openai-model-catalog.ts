import type { ModelCapabilities } from "./model-capabilities";
import type { CatalogModel } from "./model-modes";

export const OPENAI_DEFAULT_MODEL = "gpt-6-astra";
export const OPENAI_MODEL_IDS = [
  OPENAI_DEFAULT_MODEL,
  "gpt-6-sol",
  "gpt-6-luna",
] as const;
type OpenAIModelID = (typeof OPENAI_MODEL_IDS)[number];

const names: Record<OpenAIModelID, string> = {
  "gpt-6-astra": "GPT-6 Astra",
  "gpt-6-sol": "GPT-6 Sol",
  "gpt-6-luna": "GPT-6 Luna",
};

export function isOpenAIModel(id: string): id is OpenAIModelID {
  return OPENAI_MODEL_IDS.some((candidate) => candidate === id);
}

/** Chat Completions capabilities for the documented model aliases we serve. */
export function openAIModelCapabilities(
  id: OpenAIModelID = OPENAI_DEFAULT_MODEL,
): ModelCapabilities {
  const contract = (supported: boolean) => ({
    supported,
    source: "provider-contract" as const,
  });
  return {
    text: contract(true),
    streamingText: contract(true),
    imageInput: contract(true),
    structuredOutput: contract(true),
    jsonObject: contract(true),
    jsonSchema: contract(true),
    tools: contract(id === OPENAI_DEFAULT_MODEL),
  };
}

/** Intersect the account's available IDs with Orbsie's supported API models. */
export function openAIModelCatalog(response: unknown): CatalogModel[] {
  if (
    !response ||
    typeof response !== "object" ||
    !("data" in response) ||
    !Array.isArray(response.data)
  )
    throw new Error("Invalid OpenAI model catalog.");
  const available = new Set<string>();
  for (const model of response.data) {
    if (
      model &&
      typeof model === "object" &&
      typeof model.id === "string" &&
      isOpenAIModel(model.id)
    )
      available.add(model.id);
  }
  return OPENAI_MODEL_IDS.filter((id) => available.has(id)).map((id) => ({
    id,
    name: names[id],
    capabilities: openAIModelCapabilities(id),
    inputPrice: null,
    cachedInputPrice: null,
    outputPrice: null,
    qualityRank: null,
  }));
}
