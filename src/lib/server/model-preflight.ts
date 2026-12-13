import { catalogModels } from "../model-catalog";
import { modelSupportsGeneration } from "../model-capabilities";
import { isOpenAIModel } from "../openai-model-catalog";
import { HttpError } from "./auth";
import { fetchOpenAIModelCatalog } from "./openai-api";

export async function requireGenerationModel(
  provider: "openai" | "openrouter" | "gateway",
  modelId: string,
  signal: AbortSignal,
  key?: string,
) {
  if (provider !== "openrouter" && provider !== "openai")
    throw new HttpError(400, "Connect OpenRouter to build.");
  let models;
  if (provider === "openai") {
    if (!isOpenAIModel(modelId)) throw unsupportedModel();
    models = await fetchOpenAIModelCatalog(key, signal);
  } else {
    try {
      const response = await fetch("https://openrouter.ai/api/v1/models", {
        next: { revalidate: 3600 },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      if (!response.ok) throw Error("Catalog unavailable");
      const data = await response.json();
      models = catalogModels(data.data, provider);
    } catch {
      throw new HttpError(
        503,
        "Your provider's model catalog could not be checked. Retry shortly; no generation was started.",
      );
    }
  }
  const model = models.find((model) => model.id === modelId);
  if (!model || !modelSupportsGeneration(model)) throw unsupportedModel();
  return model;
}

function unsupportedModel() {
  return new HttpError(
    400,
    "This model is unavailable for this connection. Choose a supported model in Advanced.",
  );
}
