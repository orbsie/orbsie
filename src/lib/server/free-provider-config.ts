export const DEEPSEEK_FLASH_1017_MODEL = "deepseek/deepseek-v4.1-flash-1017";
export const OPENROUTER_FREE_MODEL = DEEPSEEK_FLASH_1017_MODEL;
export const GATEWAY_FREE_MODEL = "openai/gpt-6-luna";

export function freeProviderConfig(): {
  provider: "gateway" | "openrouter";
  model: string;
  key: string | undefined;
} | null {
  switch (process.env.FREE_GENERATION_PROVIDER) {
    case "openrouter":
      return {
        provider: "openrouter",
        model: OPENROUTER_FREE_MODEL,
        key: process.env.OPENROUTER_API_KEY_FREE?.trim(),
      };
    case undefined:
    case "":
    case "gateway":
      return {
        provider: "gateway",
        model: GATEWAY_FREE_MODEL,
        key: process.env.AI_GATEWAY_API_KEY_FREE?.trim(),
      };
    default:
      return null;
  }
}
