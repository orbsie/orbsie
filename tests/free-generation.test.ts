vi.mock("../src/lib/server/model-preflight", () => ({
  requireGenerationModel: vi.fn(async () => ({})),
}));
vi.mock(
  "@/lib/server/generation-limits",
  async () => import("../src/lib/server/generation-limits"),
);
import { afterEach, expect, it, vi } from "vitest";
import { blankProject } from "../src/lib/protocol";
const quota = vi.hoisted(() => ({
  claim: vi.fn(async () => 2),
  refund: vi.fn(async () => 3),
  identity: vi.fn(() => ({ cookie: "synthetic-cookie", buckets: [] })),
  providerAvailable: vi.fn(async () => true),
  remaining: vi.fn(async () => 2),
  authoringConfigured: vi.fn(() => false),
  admitAuthoring: vi.fn(),
}));
vi.mock("@/lib/protocol", async () => import("../src/lib/protocol"));
vi.mock("@/lib/server/auth", async () => import("../src/lib/server/auth"));
vi.mock(
  "@/lib/server/generation",
  async () => import("../src/lib/server/generation"),
);
vi.mock("@/lib/server/trial", async () => ({
  ...(await import("../src/lib/server/trial")),
  trialIdentity: quota.identity,
  trialProviderAvailable: quota.providerAvailable,
  trialRemaining: quota.remaining,
  claimTrial: quota.claim,
  refundTrial: quota.refund,
}));
vi.mock("@/lib/server/authoring-run-admission", async () => ({
  ...(await vi.importActual("@/lib/server/authoring-run-admission")),
  authoringReviewConfigured: quota.authoringConfigured,
  admitInitialAuthoringRun: quota.admitAuthoring,
}));
import { POST } from "../src/app/api/generate/route";
import { GET as getTrial } from "../src/app/api/trial/route";
import { TrialExhausted } from "../src/lib/server/trial";
import {
  GATEWAY_FREE_MODEL,
  OPENROUTER_FREE_MODEL,
} from "../src/lib/server/free-provider-config";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  quota.claim.mockResolvedValue(2);
  quota.refund.mockResolvedValue(3);
  quota.providerAvailable.mockResolvedValue(true);
  quota.remaining.mockResolvedValue(2);
  quota.authoringConfigured.mockReturnValue(false);
});
function request(extra = {}) {
  vi.stubEnv("AI_GATEWAY_API_KEY_FREE", "private-synthetic-shared-key");
  vi.stubEnv("DATABASE_URL", "synthetic");
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic");
  vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");
  return new Request("https://orbsie.test/api/generate", {
    method: "POST",
    headers: { origin: "https://orbsie.test" },
    body: JSON.stringify({
      provider: "free",
      prompt: "A tiny orb",
      project: blankProject(),
      ...extra,
    }),
  });
}
it.each([
  {
    provider: "gateway",
    endpoint: "https://ai-gateway.vercel.sh/v1/chat/completions",
    model: GATEWAY_FREE_MODEL,
    key: "private-synthetic-shared-key",
  },
  {
    provider: "openrouter",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    model: OPENROUTER_FREE_MODEL,
    key: "private-synthetic-openrouter-key",
  },
])(
  "forces the sponsored $provider connection despite client overrides, with bounded output",
  async ({ provider, endpoint, model, key }) => {
    vi.stubEnv("FREE_GENERATION_PROVIDER", provider);
    vi.stubEnv("OPENROUTER_API_KEY_FREE", "private-synthetic-openrouter-key");
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", "10000");
    const upstream = vi.fn(
      async (_url: string, _options?: RequestInit) =>
        new Response(
          'data: {"choices":[{"delta":{"content":"{\\"type\\":\\"commit_revision\\",\\"message\\":\\"Ready\\"}\\n"}}]}\n\n',
        ),
    );
    vi.stubGlobal("fetch", upstream);
    const response = await POST(
      request({
        key: "attacker-key",
        model: "expensive-other-model",
        maxTokens: 100000,
        // Unknown client fields cannot enable or disable this server policy.
        sponsoredDeepSeekFlashOutputBudget: provider === "gateway",
      }),
    );
    expect(response.status).toBe(200);
    expect(quota.claim).toHaveBeenCalledOnce();
    expect(upstream).toHaveBeenCalledOnce();
    const [url, options] = upstream.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(endpoint);
    expect(new Headers(options.headers).get("Authorization")).toBe(
      `Bearer ${key}`,
    );
    const body = JSON.parse(options.body as string);
    expect(body).toMatchObject({
      model,
      max_tokens: 4096,
    });
    if (provider === "openrouter") {
      expect(body.reasoning).toEqual({ enabled: false });
      expect(body.provider).toEqual({ require_parameters: true });
      expect(body.messages[0].content).toContain(
        "Sponsored DeepSeek Flash output budget",
      );
    } else {
      expect(body.reasoning).toEqual({ effort: "low" });
      expect(body.provider?.require_parameters).toBeUndefined();
      expect(body.messages[0].content).not.toContain(
        "Sponsored DeepSeek Flash output budget",
      );
    }
    expect(
      JSON.parse(JSON.parse(options.body as string).messages[1].content)
        .browserModeling,
    ).toBe(false);
    expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe("2");
    expect(await response.text()).not.toContain("private-synthetic");
    expect(JSON.stringify([...response.headers])).not.toContain(
      "private-synthetic",
    );
  },
);
it("forwards an explicitly advertised browser capability to the shared provider", async () => {
  const upstream = vi.fn(
    async (_url: string, _options?: RequestInit) =>
      new Response(
        'data: {"choices":[{"delta":{"content":"{\\"type\\":\\"commit_revision\\",\\"message\\":\\"Ready\\"}\\n"}}]}\n\n',
      ),
  );
  vi.stubGlobal("fetch", upstream);
  const response = await POST(request({ browserModeling: true }));
  expect(response.status).toBe(200);
  await response.text();
  const options = upstream.mock.calls[0][1] as RequestInit;
  expect(
    JSON.parse(JSON.parse(options.body as string).messages[1].content)
      .browserModeling,
  ).toBe(true);
});
it("never forwards a prompt after quota exhaustion", async () => {
  quota.claim.mockRejectedValueOnce(new TrialExhausted());
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
  const response = await POST(request());
  expect(response.status).toBe(429);
  expect(await response.json()).toMatchObject({
    code: "FREE_LIMIT_REACHED",
    remaining: 0,
  });
  expect(upstream).not.toHaveBeenCalled();
});
it("leaves anonymous BYOK outside the shared quota", async () => {
  const upstream = vi.fn(async () => new Response("", { status: 401 }));
  vi.stubGlobal("fetch", upstream);
  expect(
    (
      await POST(
        request({
          provider: "openrouter",
          key: "synthetic-own-key",
          model: "openai/gpt-6-luna",
        }),
      )
    ).status,
  ).toBe(401);
  expect(quota.claim).not.toHaveBeenCalled();
  expect(upstream).toHaveBeenCalledOnce();
});
it("fails closed before upstream calls when the private credential is unavailable", async () => {
  const req = request();
  vi.stubEnv("AI_GATEWAY_API_KEY_FREE", "");
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
  expect((await POST(req)).status).toBe(503);
  expect(upstream).not.toHaveBeenCalled();
  expect(quota.claim).not.toHaveBeenCalled();
});

it("does not admit free generation when the shared provider has no credits", async () => {
  quota.providerAvailable.mockResolvedValueOnce(false);
  const { requireGenerationModel } =
    await import("../src/lib/server/model-preflight");
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request());

  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    error:
      "Free generation is temporarily unavailable. Connect your provider to continue.",
    code: "FREE_PROVIDER_UNAVAILABLE",
  });
  expect(quota.providerAvailable).toHaveBeenCalledOnce();
  expect(vi.mocked(requireGenerationModel)).not.toHaveBeenCalled();
  expect(quota.claim).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it("does not advertise free prompts when the shared provider has no credits", async () => {
  quota.providerAvailable.mockResolvedValueOnce(false);
  vi.stubEnv("AI_GATEWAY_API_KEY_FREE", "private-synthetic-shared-key");
  vi.stubEnv("DATABASE_URL", "synthetic");
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic");
  vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");

  const response = await getTrial(new Request("https://orbsie.test/api/trial"));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    enabled: false,
    remaining: 0,
    limit: 10,
  });
  expect(quota.providerAvailable).toHaveBeenCalledOnce();
  expect(quota.remaining).not.toHaveBeenCalled();
  expect(response.headers.get("Set-Cookie")).toBeNull();
});

it("rejects oversized selection metadata before quota admission or inference", async () => {
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
  const response = await POST(request({ selected: "x".repeat(430000) }));
  expect(response.status).toBe(400);
  expect(quota.claim).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it("does not consume a free prompt when model preflight rejects it", async () => {
  const { requireGenerationModel } =
    await import("../src/lib/server/model-preflight");
  const { HttpError } = await import("../src/lib/server/auth");
  vi.mocked(requireGenerationModel).mockRejectedValueOnce(
    new HttpError(400, "Unsupported model"),
  );
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
  const response = await POST(request());
  expect(response.status).toBe(400);
  expect(quota.claim).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it("refunds a claimed legacy prompt when the provider rejects with 402 before streaming", async () => {
  quota.claim.mockResolvedValueOnce(1);
  quota.refund.mockResolvedValueOnce(2);
  const upstream = vi.fn(async () => new Response(null, { status: 402 }));
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request());

  expect(response.status).toBe(402);
  expect(await response.json()).toMatchObject({
    error:
      "Free generation is temporarily unavailable. Connect your provider to continue.",
    code: "FREE_PROVIDER_UNAVAILABLE",
  });
  expect(quota.claim).toHaveBeenCalledOnce();
  expect(quota.refund).toHaveBeenCalledOnce();
  expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe("2");
  expect(response.headers.get("Set-Cookie")).toBe("synthetic-cookie");
});

it("does not refund legacy prompts for other upstream failures", async () => {
  const upstream = vi.fn(async () => new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request());

  expect(response.status).toBe(429);
  expect(quota.claim).toHaveBeenCalledOnce();
  expect(quota.refund).not.toHaveBeenCalled();
});

it("keeps authoring-review admission outside the legacy refund path", async () => {
  quota.authoringConfigured.mockReturnValue(true);
  quota.admitAuthoring.mockResolvedValueOnce({
    runId: "synthetic-run",
    trialRemaining: 1,
    trialCookie: "synthetic-review-cookie",
    lifecycle: {},
    complete: async () => {},
    fail: async () => {},
  });
  const upstream = vi.fn(async () => new Response(null, { status: 402 }));
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request({ authoringReview: true }));

  expect(response.status).toBe(402);
  expect(await response.json()).toMatchObject({
    code: "FREE_PROVIDER_UNAVAILABLE",
  });
  expect(response.headers.get("Set-Cookie")).toBe("synthetic-review-cookie");
  expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe("1");
  expect(quota.claim).not.toHaveBeenCalled();
  expect(quota.refund).not.toHaveBeenCalled();
  expect(quota.admitAuthoring).toHaveBeenCalledOnce();
});
