import { DEEPSEEK_FLASH_1017_MODEL } from "./free-provider-config";

/** Published completion caps for the admitted Flash 1017 model on each API. */
export function deepSeekOutputLimit(
  provider: "gateway" | "openrouter",
  model: string,
): number | undefined {
  return provider === "openrouter" && model === DEEPSEEK_FLASH_1017_MODEL
    ? 393_216
    : undefined;
}

export function requiresOpenRouter(
  provider: "gateway" | "openrouter",
  model: string,
) {
  return provider !== "openrouter" && model.startsWith("deepseek/");
}

export const DEEPSEEK_MAX_REASONING_EFFORT = "xhigh" as const;
export const DEEPSEEK_REQUEST_DEADLINE_MS = 295_000;
