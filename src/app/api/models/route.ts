import { catalogModels } from "../../../lib/model-catalog";
import { modelRankingMetadata } from "../../../lib/model-rankings";
import {
  apiError,
  boundedJSON,
  checkOrigin,
  HttpError,
} from "../../../lib/server/auth";
import {
  fetchOpenAIModelCatalog,
  validOpenAIAPIKey,
} from "../../../lib/server/openai-api";
export async function GET(request: Request) {
  const provider = new URL(request.url).searchParams.get("provider");
  if (provider !== "openrouter")
    return Response.json({ error: "Unknown provider" }, { status: 400 });
  try {
    const response = await fetch("https://openrouter.ai/api/v1/models", {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error("Catalog unavailable");
    const data = await response.json();
    return Response.json({
      models: catalogModels(data.data, provider),
      ranking: modelRankingMetadata,
      pricing: {
        currency: "USD",
        unit: "per 1M tokens",
        estimated: true,
        note: "Base catalog rates; routing, context tiers, cache eligibility and other fees can change actual cost.",
      },
    });
  } catch {
    return Response.json(
      { models: [], error: "Model catalog is unavailable. Please retry." },
      { status: 502 },
    );
  }
}

export async function POST(request: Request) {
  let response: Response;
  try {
    checkOrigin(request);
    if (new URL(request.url).search)
      throw new HttpError(400, "Send the OpenAI key in the request body.");
    const input = await boundedJSON(request, 2048);
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length !== 2 ||
      input.provider !== "openai" ||
      !validOpenAIAPIKey(input.key)
    )
      throw new HttpError(400, "Enter a valid OpenAI API key.");
    response = Response.json({
      models: await fetchOpenAIModelCatalog(input.key, request.signal),
    });
  } catch (error) {
    response = apiError(error);
  }
  response.headers.set("Cache-Control", "no-store");
  return response;
}
