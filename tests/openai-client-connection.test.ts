import { describe, expect, it } from "vitest";
import {
  authoringReviewRequest,
  authoringReviewStartRequest,
} from "../src/lib/authoring-review-connection";
import {
  canUseImplicitFree,
  generationRequest,
  isCampaignConnectionReady,
  isFreeCampaignSupported,
  isGenerationReady,
} from "../src/lib/generation-connection";
import {
  isCurrentCatalogRequest,
  modelForCatalog,
  modelQualityOptions,
  openAIModelCatalogRequest,
  parseOpenAIModelCatalog,
} from "../src/lib/model-quality-presets";
import { blankProject } from "../src/lib/protocol";

const key = "sk-synthetic-direct-fixture";
const connection = { provider: "openai", model: "gpt-6-astra", key };
const runId = "44444444-4444-4444-8444-444444444444";
const clientId = "55555555-5555-4555-8555-555555555555";
const responseModel = (id: string) => ({
  id,
  name: id,
  inputPrice: null,
  cachedInputPrice: null,
  outputPrice: null,
  qualityRank: null,
});

describe("OpenAI API connections", () => {
  it("sends the catalog credential only in a bounded same-origin POST body", () => {
    const controller = new AbortController();
    const request = openAIModelCatalogRequest(key, controller.signal);
    expect(request).toMatchObject({
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
    });
    expect(JSON.parse(String(request.body))).toEqual({
      provider: "openai",
      key,
    });
    expect(JSON.stringify(request.headers)).not.toContain(key);
    expect(() => openAIModelCatalogRequest("", controller.signal)).toThrow();
    expect(() =>
      openAIModelCatalogRequest("a".repeat(513), controller.signal),
    ).toThrow();
  });

  it("selects Astra only when authorized, keeps a deliberate model, and discards unsupported catalog IDs", () => {
    const catalog = parseOpenAIModelCatalog([
      { ...responseModel("gpt-6-astra"), key },
      responseModel("gpt-6-sol"),
      responseModel("gpt-6-luna"),
      responseModel("openai/gpt-6-astra"),
    ])!;
    expect(JSON.stringify(catalog)).not.toContain(key);
    expect(catalog.map(({ id }) => id)).toEqual([
      "gpt-6-astra",
      "gpt-6-sol",
      "gpt-6-luna",
    ]);
    expect(modelForCatalog("openai", "", catalog)).toBe("gpt-6-astra");
    expect(modelForCatalog("openai", "gpt-6-sol", catalog)).toBe("gpt-6-sol");
    expect(modelForCatalog("openai", "", catalog.slice(1))).toBe("");
    expect(
      modelQualityOptions("openai", catalog).map(({ model, available }) => [
        model,
        available,
      ]),
    ).toEqual([
      ["gpt-6-astra", true],
      ["gpt-6-sol", true],
      ["gpt-6-luna", true],
    ]);
  });

  it("ignores catalog results after credentials or accounts change", () => {
    const old = new AbortController();
    const current = new AbortController();
    expect(isCurrentCatalogRequest(old, old, 1, 1, "openai", "openai")).toBe(
      true,
    );
    expect(
      isCurrentCatalogRequest(old, current, 1, 1, "openai", "openai"),
    ).toBe(false);
    expect(isCurrentCatalogRequest(old, old, 1, 2, "openai", "openai")).toBe(
      false,
    );
    expect(
      isCurrentCatalogRequest(old, old, 1, 1, "openai", "openrouter"),
    ).toBe(false);
    old.abort();
    expect(isCurrentCatalogRequest(old, old, 1, 1, "openai", "openai")).toBe(
      false,
    );
  });

  it("never uses a trial or an OpenRouter model in place of an explicit invalid OpenAI connection", () => {
    expect(canUseImplicitFree("openai", false)).toBe(true);
    expect(canUseImplicitFree("openai", true)).toBe(false);
    expect(canUseImplicitFree("chatgpt-hosted", true)).toBe(false);
    expect(isGenerationReady({ ...connection, key: "" })).toBe(false);
    const mismatched = { ...connection, model: "openai/gpt-6-astra" };
    expect(isGenerationReady(mismatched)).toBe(false);
    expect(() =>
      generationRequest(mismatched, { prompt: "Keep this world" }),
    ).toThrow();
    expect(isCampaignConnectionReady(connection)).toBe(true);
  });

  it("keeps generation and review requests on the direct provider and out of cache", () => {
    const project = blankProject();
    const payload = {
      prompt: "Build a lantern",
      project,
      browserModeling: false,
    };
    const generation = generationRequest(connection, {
      ...payload,
      provider: "openrouter",
    });
    const review = authoringReviewRequest(
      connection,
      { ...payload, runId, phase: "review" },
      clientId,
    );
    const restored = authoringReviewStartRequest(
      connection,
      { ...payload, priorRunId: runId },
      clientId,
    );
    expect([generation.url, review.url, restored.url]).toEqual([
      "/api/generate",
      "/api/generate/review",
      "/api/generate/review/start",
    ]);
    for (const { url, init } of [generation, review, restored]) {
      expect(url).not.toContain(key);
      expect(init).toMatchObject({
        method: "POST",
        cache: "no-store",
        redirect: "error",
      });
      expect(JSON.parse(String(init.body))).toMatchObject(connection);
      expect(JSON.stringify(init.headers)).not.toContain(key);
      expect(
        JSON.stringify(JSON.parse(String(init.body)).project),
      ).not.toContain(key);
    }
    expect(() =>
      authoringReviewStartRequest(
        { ...connection, key: "" },
        { ...payload, priorRunId: runId },
        clientId,
      ),
    ).toThrow("complete");
  });

  it("enables foreground Extended review without background credential consent", () => {
    const extended = {
      ...connection,
      authoringReviewProfile: "extended" as const,
      durableBackgroundReview: true,
    };
    const payload = {
      prompt: "Build a lantern",
      project: blankProject(),
      browserModeling: false,
    };
    const generation = generationRequest(extended, payload);
    const review = authoringReviewRequest(
      extended,
      { ...payload, runId, phase: "review" },
      clientId,
    );
    const restored = authoringReviewStartRequest(
      extended,
      { ...payload, priorRunId: runId },
      clientId,
    );
    for (const { init } of [generation, review, restored]) {
      const headers = new Headers(init.headers);
      expect(headers.get("X-Orbsie-Authoring-Profile")).toBe("extended");
      expect(headers.get("X-Orbsie-Extended-Background-Consent")).toBeNull();
      expect(headers.get("X-Orbsie-Extended-Background")).toBeNull();
    }
  });

  it("admits free multi-level campaigns only when the free provider supports campaigns", () => {
    const free = { provider: "free", model: "", key: "" };
    expect(isFreeCampaignSupported("openai", "gpt-6-astra")).toBe(true);
    expect(
      isFreeCampaignSupported(
        "openrouter",
        "deepseek/deepseek-v4.1-flash-1017",
      ),
    ).toBe(true);
    expect(isFreeCampaignSupported("openrouter", "openai/gpt-6-astra")).toBe(
      false,
    );
    expect(isFreeCampaignSupported(null, null)).toBe(false);
    expect(isCampaignConnectionReady(free, { freeSupported: true })).toBe(true);
    expect(isCampaignConnectionReady(free, { freeSupported: false })).toBe(
      false,
    );
  });
});
