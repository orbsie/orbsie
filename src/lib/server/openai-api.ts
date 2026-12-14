import { openAIModelCatalog } from "../openai-model-catalog";
import { HttpError } from "./auth";

export const OPENAI_CHAT_COMPLETIONS_URL =
  "https://api.openai.com/v1/chat/completions";
export const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const OPENAI_MODELS_URL = "https://api.openai.com/v1/models";
export const MAX_OPENAI_API_KEY_LENGTH = 1024;

export function validOpenAIAPIKey(key: unknown): key is string {
  return (
    typeof key === "string" &&
    key.length >= 10 &&
    key.length <= MAX_OPENAI_API_KEY_LENGTH &&
    /^[!-~]+$/.test(key)
  );
}

export function openAICompletionParameters(maxTokens: number) {
  return {
    max_completion_tokens: maxTokens,
    reasoning_effort: "low" as const,
    service_tier: "default" as const,
    store: false as const,
  };
}

export async function fetchOpenAIModelCatalog(
  key: unknown,
  signal: AbortSignal,
) {
  if (!validOpenAIAPIKey(key))
    throw new HttpError(400, "Enter a valid OpenAI API key.");
  signal.throwIfAborted();
  try {
    const response = await fetch(OPENAI_MODELS_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      if (response.status === 401)
        throw new HttpError(
          401,
          "OpenAI rejected the API key. Check your connection.",
        );
      if (response.status === 403)
        throw new HttpError(
          403,
          "OpenAI denied permission to list models for this key.",
        );
      if (response.status === 429)
        throw new HttpError(
          429,
          "OpenAI is rate limiting model discovery. Retry shortly.",
        );
      throw new Error();
    }
    return openAIModelCatalog(await response.json());
  } catch (error) {
    if (error instanceof HttpError) throw error;
    signal.throwIfAborted();
    throw new HttpError(
      503,
      "Your OpenAI model catalog could not be checked. Retry shortly.",
    );
  }
}
