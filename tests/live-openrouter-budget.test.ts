import { expect, it } from "vitest";
import { validateLiveInference } from "../scripts/lib/live-openrouter-budget.mjs";
const url = "https://openrouter.ai/api/v1/chat/completions";
const body = { model: "deepseek/deepseek-v4.1-flash-1017", max_tokens: 4096 };
it("enforces endpoint, model, output and total upstream calls independently of browser requests", () => {
  expect(() => validateLiveInference(url, body, 1, 2)).not.toThrow();
  for (const [target, payload, calls] of [
    ["https://ai-gateway.vercel.sh/v1/chat/completions", body, 0],
    [url, { ...body, model: "other" }, 0],
    [url, { ...body, max_tokens: 4097 }, 0],
    [url, body, 2],
  ] as const)
    expect(() => validateLiveInference(target, payload, calls, 2)).toThrow();
});
