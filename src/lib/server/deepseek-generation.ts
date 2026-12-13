import { DEEPSEEK_FLASH_1017_MODEL } from "./free-provider-config";

export function isDeepSeekFlash1017(
  provider: "gateway" | "openrouter" | "openai",
  model: string,
): boolean {
  return provider === "openrouter" && model === DEEPSEEK_FLASH_1017_MODEL;
}

/** Published completion caps for the admitted Flash 1017 model on each API. */
export function deepSeekOutputLimit(
  provider: "gateway" | "openrouter" | "openai",
  model: string,
): number | undefined {
  return isDeepSeekFlash1017(provider, model) ? 393_216 : undefined;
}

/** A provider's capacity may further restrict an admitted output allowance. */
export function limitProviderOutputTokens(
  provider: "gateway" | "openrouter" | "openai",
  model: string,
  allowance: number,
): number {
  if (!Number.isSafeInteger(allowance) || allowance < 1)
    throw new Error("Invalid provider output token allowance.");
  return Math.min(allowance, deepSeekOutputLimit(provider, model) ?? allowance);
}

/** Thinking and scene commands share the same DeepSeek output allowance. */
export function boundedDeepSeekReasoningEffort(
  allowance: number,
  requested?: string,
): "low" | "medium" | "high" | "xhigh" {
  if (allowance <= 16_384) return "low";
  if (requested === "low" || requested === "medium" || requested === "high")
    return requested;
  return "xhigh";
}

export const DEEPSEEK_REQUEST_DEADLINE_MS = 295_000;
