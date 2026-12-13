import { OPENROUTER_ASTRA_MODEL } from "../model-modes";

export const DEEPSEEK_FLASH_1017_MODEL = "deepseek/deepseek-v4.1-flash-1017";
export const OPENROUTER_FREE_MODEL = OPENROUTER_ASTRA_MODEL;

export function freeProviderConfig(): {
  provider: "openrouter";
  model: string;
  key: string | undefined;
} | null {
  switch (process.env.FREE_GENERATION_PROVIDER) {
    case "openrouter":
    case undefined:
    case "": {
      const model =
        process.env.ORBSIE_FREE_GENERATION_MODEL ?? OPENROUTER_FREE_MODEL;
      if (
        model !== OPENROUTER_FREE_MODEL &&
        model !== DEEPSEEK_FLASH_1017_MODEL
      )
        return null;
      return {
        provider: "openrouter",
        model,
        key: process.env.OPENROUTER_API_KEY_FREE?.trim(),
      };
    }
    default:
      return null;
  }
}
