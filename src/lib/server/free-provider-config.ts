export const DEEPSEEK_FLASH_1017_MODEL = "deepseek/deepseek-v4.1-flash-1017";
export const OPENROUTER_FREE_MODEL = DEEPSEEK_FLASH_1017_MODEL;

export function freeProviderConfig(): {
  provider: "openrouter";
  model: string;
  key: string | undefined;
} | null {
  switch (process.env.FREE_GENERATION_PROVIDER) {
    case "openrouter":
    case undefined:
    case "":
      return {
        provider: "openrouter",
        model: OPENROUTER_FREE_MODEL,
        key: process.env.OPENROUTER_API_KEY_FREE?.trim(),
      };
    default:
      return null;
  }
}
