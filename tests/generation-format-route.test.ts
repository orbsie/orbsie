const deps = vi.hoisted(() => ({
  preflight: vi.fn(),
  generate: vi.fn(),
  claim: vi.fn(async () => 2),
  claimContinuation: vi.fn(),
  identity: vi.fn(() => ({ cookie: "synthetic-cookie", buckets: [] })),
  afterResponse: vi.fn(),
}));

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: deps.afterResponse,
}));

vi.mock("../src/lib/server/model-preflight", () => ({
  requireGenerationModel: deps.preflight,
}));
vi.mock("../src/lib/server/generation", async () => ({
  ...(await vi.importActual("../src/lib/server/generation")),
  generateCommands: deps.generate,
}));
vi.mock("@/lib/server/trial", async () => ({
  ...(await vi.importActual("@/lib/server/trial")),
  claimTrial: deps.claim,
  claimTrialContinuation: deps.claimContinuation,
  trialIdentity: deps.identity,
  trialProviderAvailable: vi.fn(async () => true),
}));

import { afterEach, expect, it, vi } from "vitest";
import {
  OPENAI_DEFAULT_MODEL,
  openAIModelCapabilities,
} from "../src/lib/openai-model-catalog";
import { generationRequest } from "../src/lib/generation-connection";
import { generationFeedbackForFailure } from "../src/lib/generation-feedback";
import { blankProject } from "../src/lib/protocol";
import {
  DEEPSEEK_FLASH_1017_MODEL,
  OPENROUTER_FREE_MODEL,
} from "../src/lib/server/free-provider-config";
import { HttpError } from "../src/lib/server/auth";
import { GenerationProviderError } from "../src/lib/server/generation";
import { POST } from "../src/app/api/generate/route";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  deps.claim.mockResolvedValue(2);
  deps.claimContinuation.mockReset();
});

function request(
  provider: "free" | "openrouter" | "openai",
  extra: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {},
) {
  vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "private-synthetic-shared-key");
  vi.stubEnv("DATABASE_URL", "synthetic");
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic");
  return new Request("https://orbsie.test/api/generate", {
    method: "POST",
    headers: {
      origin: "https://orbsie.test",
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: JSON.stringify({
      provider,
      model:
        provider === "free"
          ? undefined
          : provider === "openai"
            ? OPENAI_DEFAULT_MODEL
            : "openai/gpt-5.6-luna",
      key: provider === "free" ? undefined : "synthetic-provider-key",
      prompt: "A tiny orb",
      project: blankProject(),
      ...extra,
    }),
  });
}

function modelWith(
  jsonObject: boolean | "unknown" = "unknown",
  jsonSchema: boolean | "unknown" = "unknown",
) {
  return {
    id: "openai/gpt-5.6-luna",
    capabilities: {
      text: { supported: true, source: "catalog" },
      streamingText: { supported: true, source: "provider-contract" },
      tools: { supported: true, source: "catalog" },
      structuredOutput: {
        supported:
          jsonObject === true || jsonSchema === true ? true : jsonObject,
        source: "catalog",
      },
      jsonObject: { supported: jsonObject, source: "catalog" },
      jsonSchema: { supported: jsonSchema, source: "catalog" },
    },
  };
}

function setup(model = modelWith()) {
  deps.preflight.mockResolvedValue(model);
  deps.generate.mockResolvedValue(new ReadableStream<Uint8Array>());
}

it.each(["0", "1"])(
  "registers post-response capture only with private tracing set to %s",
  async (enabled) => {
    setup();
    vi.stubEnv("ORBSIE_RAW_PROVIDER_LOGS", enabled);
    const persist = vi.fn(async () => {});
    deps.generate.mockImplementationOnce(async ({ retainTrace }) => {
      retainTrace?.(persist);
      return new ReadableStream({
        start(controller) {
          controller.close();
        },
      });
    });
    const response = await POST(request("openrouter"));
    expect(response.status).toBe(200);
    await response.text();
    expect(persist).not.toHaveBeenCalled();
    if (enabled === "1")
      expect(deps.afterResponse).toHaveBeenCalledExactlyOnceWith(persist);
    else expect(deps.afterResponse).not.toHaveBeenCalled();
  },
);

it.each(["free", "openrouter"] as const)(
  "does not expose Gateway catalog tools on the %s route",
  async (provider) => {
    setup();
    vi.stubEnv("ORBSIE_GATEWAY_CATALOG_TOOLS", "1");
    const response = await POST(request(provider, { catalogTools: true }));
    expect(response.status).toBe(200);
    expect(deps.generate.mock.calls[0][0]).not.toHaveProperty("catalogTools");
  },
);

it.each([true, false])(
  "requires sponsored OpenAI shared-capacity admission for each lookup follow-up (%s)",
  async (admitted) => {
    vi.stubEnv("FREE_GENERATION_PROVIDER", "openai");
    vi.stubEnv("OPENAI_API_KEY", "synthetic-shared-openai-key");
    deps.preflight.mockResolvedValue({
      id: OPENAI_DEFAULT_MODEL,
      capabilities: openAIModelCapabilities(),
    });
    deps.generate.mockResolvedValue(new ReadableStream<Uint8Array>());
    deps.claimContinuation.mockResolvedValue(admitted);
    const response = await POST(
      request("free", { claimCatalogContinuation: true }),
    );
    expect(response.status).toBe(200);
    expect(deps.claim).toHaveBeenCalledOnce();
    expect(deps.claimContinuation).not.toHaveBeenCalled();
    const options = deps.generate.mock.calls[0][0];
    expect(options).toMatchObject({
      provider: "openai",
      model: OPENAI_DEFAULT_MODEL,
      outputFormat: "json-object",
      catalogTools: true,
    });
    const signal = new AbortController().signal;
    expect(await options.claimCatalogContinuation(signal)).toBe(admitted);
    expect(deps.claimContinuation).toHaveBeenCalledExactlyOnceWith(
      deps.identity.mock.results[0].value,
      signal,
    );
    expect(deps.claim).toHaveBeenCalledOnce();
  },
);

it("enables catalog lookup for admitted direct Astra without using the sponsored ledger", async () => {
  deps.preflight.mockResolvedValue({
    id: OPENAI_DEFAULT_MODEL,
    capabilities: openAIModelCapabilities(),
  });
  deps.generate.mockResolvedValue(new ReadableStream<Uint8Array>());
  expect((await POST(request("openai"))).status).toBe(200);
  const options = deps.generate.mock.calls[0][0];
  expect(options.catalogTools).toBe(true);
  expect(
    await options.claimCatalogContinuation(new AbortController().signal),
  ).toBe(true);
  expect(deps.claim).not.toHaveBeenCalled();
  expect(deps.claimContinuation).not.toHaveBeenCalled();
});

it.each([
  {
    provider: "openrouter" as const,
    enabled: "1",
    format: "json-object",
    expected: true,
  },
  {
    provider: "openrouter" as const,
    enabled: "0",
    format: "json-object",
    expected: false,
  },
  {
    provider: "openrouter" as const,
    enabled: "1",
    format: "json-schema-strict",
    expected: false,
  },
  {
    provider: "free" as const,
    enabled: "1",
    format: "json-object",
    expected: true,
  },
])(
  "gates the one-stream plan for $provider with $format and flag $enabled",
  async ({ provider, enabled, format, expected }) => {
    setup(modelWith(true, true));
    vi.stubEnv("ORBSIE_AUTHORING_PLAN", enabled);
    if (format === "json-schema-strict")
      vi.stubEnv(
        "ORBSIE_GENERATION_FORMAT_OVERRIDES",
        '{"openrouter:openai/gpt-5.6-luna":"json-schema-strict"}',
      );
    expect(
      (await POST(request(provider, { authoringPlan: true }))).status,
    ).toBe(200);
    expect(deps.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        outputFormat: format,
        authoringPlan: expected,
      }),
    );
  },
);

it("selects the advertised format for anonymous OpenRouter BYOK", async () => {
  setup(modelWith(true, false));
  const response = await POST(request("openrouter"));
  expect(response.status).toBe(200);
  expect(response.headers.get("x-orbsie-request-id")).toMatch(
    /^[0-9a-f-]{36}$/,
  );
  expect(deps.claim).not.toHaveBeenCalled();
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: "openrouter",
      model: "openai/gpt-5.6-luna",
      outputFormat: "json-object",
    }),
  );
});

it("returns a fresh request ID and keeps the client run as correlation only", async () => {
  setup();
  const clientRunId = "33333333-3333-4333-8333-333333333333";
  const response = await POST(
    request("openrouter", {}, { "x-orbsie-client-run-id": clientRunId }),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("x-orbsie-request-id")).toMatch(
    /^[0-9a-f-]{36}$/,
  );
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      observability: expect.anything(),
    }),
  );
  expect(deps.generate.mock.calls[0][0].observability.clientRunId).toBe(
    clientRunId,
  );
});

it("records a provider rejection with its bounded HTTP status", async () => {
  const events: unknown[] = [];
  const info = vi
    .spyOn(console, "info")
    .mockImplementation((line?: unknown) => {
      if (typeof line === "string") events.push(JSON.parse(line));
    });
  setup();
  deps.generate.mockRejectedValueOnce(
    new GenerationProviderError(402, "private provider body"),
  );
  const response = await POST(request("openrouter"));
  expect(response.status).toBe(402);
  expect(response.headers.get("x-orbsie-request-id")).toMatch(
    /^[0-9a-f-]{36}$/,
  );
  expect(events).toContainEqual(
    expect.objectContaining({
      event: "terminal",
      layer: "provider",
      terminalReason: "provider-error",
      failureCode: "quota",
      httpStatus: 402,
    }),
  );
  expect(info).toHaveBeenCalled();
  info.mockRestore();
});

it("records model-admission failure without treating it as a provider body", async () => {
  const events: unknown[] = [];
  const info = vi
    .spyOn(console, "info")
    .mockImplementation((line?: unknown) => {
      if (typeof line === "string") events.push(JSON.parse(line));
    });
  deps.preflight.mockRejectedValueOnce(
    new HttpError(503, "private catalog detail"),
  );
  const response = await POST(request("openrouter"));
  expect(response.status).toBe(503);
  expect(events).toContainEqual(
    expect.objectContaining({
      event: "terminal",
      layer: "route",
      terminalReason: "transport-error",
      failureCode: "host-unavailable",
      httpStatus: 503,
    }),
  );
  expect(JSON.stringify(events)).not.toContain("private catalog detail");
  info.mockRestore();
});

it("selects schema output when OpenRouter advertises only structured_outputs", async () => {
  setup(modelWith(false, true));
  const response = await POST(request("openrouter"));
  expect(response.status).toBe(200);
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({ outputFormat: "json-schema" }),
  );
});

it("keeps unsupported and unknown models on NDJSON", async () => {
  setup(modelWith(false, false));
  await POST(request("openrouter"));
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({ outputFormat: "ndjson" }),
  );

  deps.generate.mockClear();
  setup(modelWith());
  await POST(request("openrouter"));
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({ outputFormat: "ndjson" }),
  );
});

it("uses OpenRouter preflight and format selection before claiming a trial", async () => {
  const provider = "openrouter";
  const model = OPENROUTER_FREE_MODEL;
  const outputFormat = "json-object";
  setup(modelWith(true, true));
  vi.stubEnv("FREE_GENERATION_PROVIDER", provider);
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "synthetic-openrouter-key");
  const response = await POST(request("free"));
  expect(response.status).toBe(200);
  expect(deps.preflight).toHaveBeenCalledWith(
    provider,
    model,
    expect.any(AbortSignal),
  );
  expect(deps.claim).toHaveBeenCalledOnce();
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      provider,
      model,
      outputFormat,
      reasoningEffort: "low",
    }),
  );
  expect(deps.preflight.mock.invocationCallOrder[0]).toBeLessThan(
    deps.claim.mock.invocationCallOrder[0],
  );
});

it("applies only an exact operator override", async () => {
  vi.stubEnv(
    "ORBSIE_GENERATION_FORMAT_OVERRIDES",
    '{"openrouter:openai/gpt-5.6-luna":"json-schema-strict"}',
  );
  setup(modelWith(false, false));
  await POST(request("openrouter"));
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({ outputFormat: "json-schema-strict" }),
  );

  deps.generate.mockClear();
  setup(modelWith(false, false));
  await POST(request("openrouter", { model: "openai/gpt-6-astra" }));
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({ outputFormat: "ndjson" }),
  );
});

it("accepts project-scoped bounded retry feedback", async () => {
  const project = blankProject();
  setup(modelWith(false, false));
  const response = await POST(
    request("openrouter", {
      project,
      generationFeedback: {
        version: 1,
        projectId: project.id,
        code: "INVALID_SCENE_UPDATE",
        finishReason: "stop",
        issues: [
          {
            code: "invalid_type",
            path: ["geometry", "job", "recipe"],
            reason: "unreachable_recipe_node",
          },
        ],
      },
    }),
  );
  expect(response.status).toBe(200);
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      generationFeedback: expect.objectContaining({ projectId: project.id }),
    }),
  );
});

it.each([true, false])(
  "corrects a root record on explicit retry with JSON object support %s",
  async (jsonObject) => {
    vi.stubEnv("ORBSIE_GENERATION_FORMAT_OVERRIDES", "");
    const { generateCommands } = await vi.importActual<
      typeof import("../src/lib/server/generation")
    >("../src/lib/server/generation");
    deps.generate
      .mockImplementationOnce(generateCommands)
      .mockImplementationOnce(generateCommands);
    deps.preflight
      .mockResolvedValueOnce({
        ...modelWith(true, false),
        id: DEEPSEEK_FLASH_1017_MODEL,
      })
      .mockResolvedValueOnce({
        ...modelWith(jsonObject, false),
        id: DEEPSEEK_FLASH_1017_MODEL,
      });
    const connection = {
      provider: "openrouter",
      model: DEEPSEEK_FLASH_1017_MODEL,
      key: "synthetic-provider-key",
    };
    const project = blankProject();
    const payload = { prompt: "Build a tiny orb", project };
    const commit = { type: "commit_revision", message: "Ready." };
    const sse = (content: string) =>
      new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    const rootRecord =
      '{"type":"authoring_note","text":"private provider text"}';
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(sse(rootRecord))
      .mockResolvedValueOnce(sse(rootRecord))
      .mockResolvedValueOnce(
        sse(
          jsonObject
            ? JSON.stringify({ commands: [commit] })
            : `${JSON.stringify(commit)}\n`,
        ),
      );
    vi.stubGlobal("fetch", fetcher);

    const first = await POST(
      request("openrouter", { ...payload, ...connection }),
    );
    const failed = JSON.parse((await first.text()).trim());
    expect(failed).toMatchObject({
      code: "INVALID_SCENE_PROTOCOL",
      diagnostic: { protocolSubreason: "structured-root-record" },
    });
    expect(fetcher).toHaveBeenCalledTimes(2);

    const retry = generationRequest(connection, {
      ...payload,
      generationFeedback: generationFeedbackForFailure(project.id, failed),
    });
    const headers = new Headers(retry.init.headers);
    headers.set("origin", "https://orbsie.test");
    const response = await POST(
      new Request(`https://orbsie.test${retry.url}`, {
        ...retry.init,
        headers,
      }),
    );
    expect(response.status).toBe(200);
    expect(JSON.parse((await response.text()).trim())).toEqual(commit);
    expect(fetcher).toHaveBeenCalledTimes(3);

    const retryBody = JSON.parse(String(fetcher.mock.calls[2][1]?.body));
    expect(retryBody.response_format).toEqual(
      jsonObject ? { type: "json_object" } : undefined,
    );
    const instructions = retryBody.messages[0].content;
    expect(instructions).toContain("structured-root-record");
    expect(instructions).toContain(
      jsonObject
        ? 'Put every authoring record and scene command inside the "commands" array'
        : "Write one complete authoring record or scene command per line",
    );
    expect(instructions).not.toContain("private provider text");
  },
);

it("rejects malformed or cross-project retry feedback before preflight", async () => {
  const project = blankProject();
  setup();
  const response = await POST(
    request("openrouter", {
      project,
      generationFeedback: {
        version: 1,
        projectId: "other-project",
        code: "INVALID_SCENE_UPDATE",
        finishReason: "stop",
        issues: [{ code: "secret", path: ["raw-node"] }],
      },
    }),
  );
  expect(response.status).toBe(400);
  expect(await response.text()).not.toContain("raw-node");
  expect(deps.preflight).not.toHaveBeenCalled();
  expect(deps.generate).not.toHaveBeenCalled();
});

it("rejects malformed operator configuration before preflight, trial, or inference", async () => {
  vi.stubEnv("ORBSIE_GENERATION_FORMAT_OVERRIDES", "not-json");
  setup();
  const response = await POST(request("free"));
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: "Generation format configuration is invalid.",
  });
  expect(deps.preflight).not.toHaveBeenCalled();
  expect(deps.claim).not.toHaveBeenCalled();
  expect(deps.generate).not.toHaveBeenCalled();
});
