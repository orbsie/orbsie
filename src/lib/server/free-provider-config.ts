import { OPENROUTER_ASTRA_MODEL } from "../model-modes";
import { OPENAI_DEFAULT_MODEL } from "../openai-model-catalog";

export const DEEPSEEK_FLASH_1017_MODEL = "deepseek/deepseek-v4.1-flash-1017";
export const OPENROUTER_FREE_MODEL = OPENROUTER_ASTRA_MODEL;
export const OPENAI_FREE_MODEL = OPENAI_DEFAULT_MODEL;

export function freeProviderConfig(): {
  provider: "openrouter" | "openai";
  model: string;
  key: string | undefined;
} | null {
  switch (process.env.FREE_GENERATION_PROVIDER) {
    case "openai": {
      const model =
        process.env.ORBSIE_FREE_GENERATION_MODEL ?? OPENAI_FREE_MODEL;
      if (model !== OPENAI_FREE_MODEL) return null;
      return {
        provider: "openai",
        model,
        key: process.env.OPENAI_API_KEY?.trim(),
      };
    }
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
