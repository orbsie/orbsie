const deps = vi.hoisted(() => ({
  preflight: vi.fn(),
  generate: vi.fn(),
  claim: vi.fn(async () => 2),
  identity: vi.fn(() => ({ cookie: "synthetic-cookie", buckets: [] })),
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
  trialIdentity: deps.identity,
  trialProviderAvailable: vi.fn(async () => true),
}));

import { afterEach, expect, it, vi } from "vitest";
import { blankProject } from "../src/lib/protocol";
import {
  GATEWAY_FREE_MODEL,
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
});

function request(
  provider: "free" | "openrouter" | "gateway",
  extra: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {},
) {
  vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");
  vi.stubEnv("AI_GATEWAY_API_KEY_FREE", "private-synthetic-shared-key");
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
      model: provider === "free" ? undefined : "openai/gpt-5.6-luna",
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

it.each([
  { provider: "gateway", advertised: true, enabled: "1", expected: true },
  { provider: "gateway", advertised: false, enabled: "1", expected: false },
  { provider: "gateway", advertised: true, enabled: "0", expected: false },
  { provider: "free", advertised: true, enabled: "1", expected: false },
  { provider: "openrouter", advertised: true, enabled: "1", expected: false },
] as const)(
  "gates catalog tools for $provider with $advertised and $enabled",
  async ({ provider, advertised, enabled, expected }) => {
    const model = modelWith();
    model.capabilities.tools.supported = advertised;
    setup(model);
    vi.stubEnv("FREE_GENERATION_PROVIDER", "gateway");
    vi.stubEnv("ORBSIE_GATEWAY_CATALOG_TOOLS", enabled);
    const response = await POST(request(provider, { catalogTools: true }));
    expect(response.status).toBe(200);
    expect(deps.generate).toHaveBeenCalledWith(
      expect.objectContaining({ catalogTools: expected }),
    );
  },
);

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
    format: "ndjson",
    expected: false,
  },
])(
  "gates the one-stream plan for $provider with $format and flag $enabled",
  async ({ provider, enabled, format, expected }) => {
    setup(modelWith(true, true));
    vi.stubEnv("FREE_GENERATION_PROVIDER", "gateway");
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
    request("gateway", {}, { "x-orbsie-client-run-id": clientRunId }),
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
  const response = await POST(request("gateway"));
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
  const response = await POST(request("gateway"));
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
  setup(modelWith(true, true));
  await POST(request("gateway"));
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({ outputFormat: "ndjson" }),
  );
});

it.each([
  ["gateway", GATEWAY_FREE_MODEL, "ndjson"],
  ["openrouter", OPENROUTER_FREE_MODEL, "json-object"],
])(
  "uses %s preflight and format selection before claiming a trial",
  async (provider, model, outputFormat) => {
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
      }),
    );
    expect(deps.preflight.mock.invocationCallOrder[0]).toBeLessThan(
      deps.claim.mock.invocationCallOrder[0],
    );
  },
);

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

it("passes the strict Gateway operator assertion through the route", async () => {
  vi.stubEnv(
    "ORBSIE_GENERATION_FORMAT_OVERRIDES",
    '{"gateway:openai/gpt-5.6-luna":"json-schema-strict"}',
  );
  setup(modelWith(false, false));
  const response = await POST(request("gateway"));
  expect(response.status).toBe(200);
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: "gateway",
      outputFormat: "json-schema-strict",
    }),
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
