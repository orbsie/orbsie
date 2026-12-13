import { afterEach, describe, expect, it, vi } from "vitest";
import {
  generationMaxTokens,
  reviewMaxTokens,
} from "../src/lib/server/generation-limits";
import {
  boundedDeepSeekReasoningEffort,
  limitProviderOutputTokens,
} from "../src/lib/server/deepseek-generation";
import { DEEPSEEK_FLASH_1017_MODEL } from "../src/lib/server/free-provider-config";

afterEach(() => vi.unstubAllEnvs());
describe("server-owned generation output budgets", () => {
  it("applies the ceiling for the admitted generation profile", () => {
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", "");
    expect(generationMaxTokens()).toBe(10000);
    expect(generationMaxTokens("free")).toBe(4096);
    expect(generationMaxTokens("extended")).toBe(4096);
    expect(generationMaxTokens("campaign")).toBe(4096);
  });
  it("limits all generation profiles for restricted credentials", () => {
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", "512");
    for (const profile of ["standard", "free", "extended", "campaign"] as const)
      expect(generationMaxTokens(profile)).toBe(512);
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", "9000");
    expect(generationMaxTokens()).toBe(9000);
    expect(generationMaxTokens("free")).toBe(4096);
  });
  it.each(["0", "-1", "512x", "1.5", "10001", "Infinity", " 512"])(
    "rejects invalid configuration %s instead of using a larger fallback",
    (value) => {
      vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", value);
      expect(() => generationMaxTokens()).toThrow();
      expect(() => reviewMaxTokens()).toThrow();
    },
  );
  it("bounds explicit review budgets and allows narrower allowances", () => {
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", "10000");
    expect(reviewMaxTokens()).toBe(4096);
    expect(reviewMaxTokens(9000)).toBe(8192);
    expect(reviewMaxTokens(1024)).toBe(1024);
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", "512");
    expect(reviewMaxTokens()).toBe(512);
    expect(reviewMaxTokens(8192)).toBe(512);
  });
  it("uses the provider ceiling only as a further constraint", () => {
    for (const allowance of [512, 4096, 10_000]) {
      expect(
        limitProviderOutputTokens(
          "openrouter",
          DEEPSEEK_FLASH_1017_MODEL,
          allowance,
        ),
      ).toBe(allowance);
      expect(
        limitProviderOutputTokens("openrouter", "other/model", allowance),
      ).toBe(allowance);
    }
    expect(
      limitProviderOutputTokens(
        "openrouter",
        DEEPSEEK_FLASH_1017_MODEL,
        500_000,
      ),
    ).toBe(393_216);
    for (const allowance of [0, -1, 1.5, Infinity, NaN])
      expect(() =>
        limitProviderOutputTokens(
          "openrouter",
          DEEPSEEK_FLASH_1017_MODEL,
          allowance,
        ),
      ).toThrow();
  });
});

describe("DeepSeek reasoning effort by total output allowance", () => {
  it.each([512, 4_096, 10_000, 16_384])(
    "uses low effort with %i tokens",
    (allowance) => {
      expect(boundedDeepSeekReasoningEffort(allowance)).toBe("low");
      expect(boundedDeepSeekReasoningEffort(allowance, "xhigh")).toBe("low");
    },
  );

  it("keeps supported larger-budget settings and always enables reasoning", () => {
    expect(boundedDeepSeekReasoningEffort(16_385)).toBe("xhigh");
    for (const requested of ["low", "medium", "high", "xhigh"])
      expect(boundedDeepSeekReasoningEffort(16_385, requested)).toBe(requested);
    expect(boundedDeepSeekReasoningEffort(16_385, "none")).toBe("xhigh");
  });
});
