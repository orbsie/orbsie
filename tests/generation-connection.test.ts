import { describe, expect, it } from "vitest";
import {
  companionOrigin,
  generationRequest,
  isGenerationReady,
  supportsCatalogReferenceImages,
} from "../src/lib/generation-connection";
import { openAIModelCapabilities } from "../src/lib/openai-model-catalog";
it.each([
  "https://example.com",
  "http://localhost:41000",
  "http://127.0.0.1:41000/elsewhere",
  "http://user:pass@127.0.0.1:41000",
  "http://127.0.0.1:41000?redirect=evil",
  "http://127.0.0.1",
])("rejects a companion outside its exact loopback origin: %s", (url) => {
  expect(() => companionOrigin(url)).toThrow();
});
it("keeps API-provider keys on the hosted provider route", () => {
  const request = generationRequest(
    {
      provider: "openrouter",
      model: "test-model",
      key: "test-api-key",
    },
    { prompt: "test" },
  );
  expect(request.url).toBe("/api/generate");
  expect(request.init.headers).not.toHaveProperty("Authorization");
  expect(JSON.parse(request.init.body as string)).toEqual({
    provider: "openrouter",
    model: "test-model",
    key: "test-api-key",
    prompt: "test",
  });
});
it("rejects the removed local ChatGPT provider before constructing a request", () => {
  expect(() =>
    generationRequest(
      { provider: "chatgpt-local", model: "gpt-6-astra", key: "a".repeat(64) },
      { prompt: "test" },
    ),
  ).toThrow("supported");
  expect(
    isGenerationReady({
      provider: "chatgpt-local",
      model: "gpt-6-astra",
      key: "a".repeat(64),
    }),
  ).toBe(false);
});
it("never falls back to free generation for unknown connections", () => {
  expect(() =>
    generationRequest({ provider: "unknown", model: "", key: "" }, {}),
  ).toThrow("supported");
});

it.each(["chatgpt-hosted", "gateway"])(
  "rejects retired provider %s before sending credentials",
  (provider) => {
    const connection = {
      provider,
      model: "test-model",
      effort: "low",
      key: "private-key",
    };
    expect(isGenerationReady(connection)).toBe(false);
    expect(() =>
      generationRequest(connection, { prompt: "preserve my world" }),
    ).toThrow("OpenRouter");
  },
);

it("sends only a validated client run correlation header", () => {
  const clientRunId = "22222222-2222-4222-8222-222222222222";
  const hosted = generationRequest(
    {
      provider: "openrouter",
      model: "gpt-5.1",
      effort: "low",
      key: "test-key",
    },
    { prompt: "test" },
    { clientRunId },
  );
  expect(hosted.init.headers).toEqual({
    "Content-Type": "application/json",
    "X-Orbsie-Client-Run-Id": clientRunId,
    "X-Orbsie-Catalog-Playback": "1",
    "X-Orbsie-Editor-Scene-Stream": "1",
    "X-Orbsie-Stream-Features": "rejected-records,pause-reasons,plan-repair",
    "X-Orbsie-Catalog-Runtime-Profile": "orbsie.catalog-articulation/v1",
    "X-Orbsie-Catalog-Material-Profile": "orbsie.catalog-surface/v1",
    "X-Orbsie-Catalog-Detail-Family": "orbsie.catalog-detail-family/v1",
  });
  const invalid = generationRequest(
    { provider: "free", model: "", key: "" },
    { prompt: "test" },
    { clientRunId: "prompt-and-secret" },
  );
  expect(invalid.init.headers).toEqual({
    "Content-Type": "application/json",
    "X-Orbsie-Catalog-Playback": "1",
    "X-Orbsie-Editor-Scene-Stream": "1",
    "X-Orbsie-Stream-Features": "rejected-records,pause-reasons,plan-repair",
    "X-Orbsie-Catalog-Runtime-Profile": "orbsie.catalog-articulation/v1",
    "X-Orbsie-Catalog-Material-Profile": "orbsie.catalog-surface/v1",
    "X-Orbsie-Catalog-Detail-Family": "orbsie.catalog-detail-family/v1",
  });
});

it("requires a model catalog or provider contract for catalog reference images", () => {
  expect(supportsCatalogReferenceImages("openai", "gpt-6-astra")).toBe(true);
  expect(supportsCatalogReferenceImages("openai", "unknown")).toBe(false);
  expect(supportsCatalogReferenceImages("openrouter", "unknown")).toBe(false);
  expect(supportsCatalogReferenceImages("chatgpt-hosted", "gpt-6-astra")).toBe(
    false,
  );
  const deepSeek = "deepseek/deepseek-v4.1-flash-1017";
  expect(supportsCatalogReferenceImages("openrouter", deepSeek)).toBe(true);
  expect(
    supportsCatalogReferenceImages("openrouter", deepSeek, [
      {
        id: deepSeek,
        name: "DeepSeek",
        inputPrice: null,
        outputPrice: null,
        cachedInputPrice: null,
        qualityRank: null,
        capabilities: {
          ...openAIModelCapabilities(),
          imageInput: { supported: false, source: "catalog" },
        },
      },
    ]),
  ).toBe(false);
});
