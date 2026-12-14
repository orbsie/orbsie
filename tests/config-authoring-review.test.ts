import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/server/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/server/auth")>()),
  getAuth: () => null,
  isAdminEmail: () => false,
}));

import { GET } from "../src/app/api/config/route";

afterEach(() => vi.unstubAllEnvs());

it("advertises native OpenAI funding and Astra low without exposing its server key", async () => {
  vi.stubEnv("FREE_GENERATION_PROVIDER", "openai");
  vi.stubEnv("ORBSIE_FREE_GENERATION_MODEL", "gpt-6-astra");
  vi.stubEnv("OPENAI_API_KEY", "private-openai-test-value");
  const config = await (
    await GET(new Request("https://orbsie.test/api/config"))
  ).json();
  expect(config).toMatchObject({
    freeGenerationProvider: "openai",
    freeGenerationModel: "gpt-6-astra",
    freeGenerationReasoningEffort: "low",
  });
  expect(JSON.stringify(config)).not.toContain("private-openai-test-value");
});

describe("authoring review configuration", () => {
  it("advertises review only with its switch and durable session storage", async () => {
    const request = new Request("https://orbsie.test/api/config");
    vi.stubEnv("ORBSIE_AUTHORING_REVIEW", "0");
    vi.stubEnv("DATABASE_URL", "postgres://example.invalid/test");
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret");
    expect((await (await GET(request)).json()).authoringReview).toBe(false);

    vi.stubEnv("ORBSIE_AUTHORING_REVIEW", "1");
    vi.stubEnv("DATABASE_URL", "");
    expect((await (await GET(request)).json()).authoringReview).toBe(false);

    vi.stubEnv("DATABASE_URL", "postgres://example.invalid/test");
    expect((await (await GET(request)).json()).authoringReview).toBe(true);
  });
});

it("advertises the enforced continuation setting and sponsored model without credentials", async () => {
  vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", "0");
  vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "private-test-value");
  const config = await (
    await GET(new Request("https://orbsie.test/api/config"))
  ).json();
  expect(config.generationContinuations).toBe(false);
  expect(config.freeGenerationModel).toBe("openai/gpt-6-astra");
  expect(config.freeGenerationReasoningEffort).toBe("low");
  expect(JSON.stringify(config)).not.toContain("private-test-value");
});

it("reports the admitted override effort and fails closed for invalid model configuration", async () => {
  vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
  vi.stubEnv(
    "ORBSIE_FREE_GENERATION_MODEL",
    "deepseek/deepseek-v4.1-flash-1017",
  );
  vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", "4096");
  const request = new Request("https://orbsie.test/api/config");
  const deepseek = await (await GET(request)).json();
  expect(deepseek.freeGenerationModel).toBe(
    "deepseek/deepseek-v4.1-flash-1017",
  );
  expect(deepseek.freeGenerationReasoningEffort).toBe("low");
  vi.stubEnv("ORBSIE_FREE_GENERATION_MODEL", "unknown/model");
  const invalid = await (await GET(request)).json();
  expect(invalid.freeGenerationModel).toBeNull();
  expect(invalid.freeGenerationReasoningEffort).toBeNull();
});

it("reports the separately enforced catalog lookup ceiling for capped validation", async () => {
  const request = new Request("https://orbsie.test/api/config");
  vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", "0");
  vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "");
  expect((await (await GET(request)).json()).catalogLookupRounds).toBe(0);
  vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "3");
  const enabled = await (await GET(request)).json();
  expect(enabled.catalogLookupRounds).toBe(3);
  expect(enabled.generationContinuations).toBe(false);
  vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "invalid");
  expect((await (await GET(request)).json()).catalogLookupRounds).toBe(0);
});
