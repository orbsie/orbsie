const deps = vi.hoisted(() => ({
  preflight: vi.fn(),
  generate: vi.fn(),
  claim: vi.fn(),
  claimContinuation: vi.fn(),
  identity: vi.fn(),
  configured: vi.fn(() => false),
  admit: vi.fn(),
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
vi.mock("@/lib/server/authoring-run-admission", async () => ({
  ...(await vi.importActual("@/lib/server/authoring-run-admission")),
  admitInitialAuthoringRun: deps.admit,
  authoringReviewConfigured: deps.configured,
}));
vi.mock("@/lib/server/durable-authoring-review", async () => ({
  ...(await vi.importActual("@/lib/server/durable-authoring-review")),
  durableAuthoringReviewConfigured: () => true,
}));

import { afterEach, expect, it, vi } from "vitest";
import { CATALOG_PLAYBACK_STREAM_HEADER } from "../src/lib/asset-playback-catalog";
import {
  EDITOR_SCENE_STREAM_HEADER,
  EDITOR_SCENE_STREAM_VERSION,
  EDITOR_UPDATE_REQUIRED,
} from "../src/lib/editor-scene-stream";
import { blankProject } from "../src/lib/protocol";
import {
  OPENAI_FREE_MODEL,
  OPENROUTER_FREE_MODEL,
} from "../src/lib/server/free-provider-config";
import { POST } from "../src/app/api/generate/route";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  deps.configured.mockReturnValue(false);
});

function request(
  provider: "free" | "openrouter" | "openai" = "free",
  extra: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {},
) {
  vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "synthetic-shared-key");
  vi.stubEnv("DATABASE_URL", "synthetic");
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-secret-value");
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
      prompt: "Build a small garden",
      project: blankProject(),
      ...extra,
    }),
  });
}

function setup() {
  deps.preflight.mockResolvedValue({
    id: "openai/gpt-5.6-luna",
    capabilities: {
      jsonObject: { supported: false, source: "catalog" },
      jsonSchema: { supported: false, source: "catalog" },
      structuredOutput: { supported: false, source: "catalog" },
    },
  });
  deps.identity.mockReturnValue({
    identityHash: "a".repeat(64),
    cookie: "orbsie_trial=synthetic",
    buckets: [],
  });
  deps.generate.mockResolvedValue(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    }),
  );
}

it.each([false, true])(
  "fences the deployed obsolete editor before free admission (review %s)",
  async (authoringReview) => {
    setup();
    deps.configured.mockReturnValue(true);
    const response = await POST(
      request(
        "free",
        { authoringReview },
        {
          [CATALOG_PLAYBACK_STREAM_HEADER]: "1",
          "X-Orbsie-Surface-Slots": "1",
        },
      ),
    );
    expect(response.status).toBe(409);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBeNull();
    expect(response.headers.get("X-Orbsie-Request-Id")).toBeTruthy();
    expect(await response.json()).toEqual({
      code: EDITOR_UPDATE_REQUIRED,
      error: "Reload Orbsie to continue. No free build was used.",
    });
    expect(deps.preflight).not.toHaveBeenCalled();
    expect(deps.identity).not.toHaveBeenCalled();
    expect(deps.claim).not.toHaveBeenCalled();
    expect(deps.admit).not.toHaveBeenCalled();
    expect(deps.generate).not.toHaveBeenCalled();
  },
);

it("rejects an unknown editor stream version before provider admission", async () => {
  setup();
  const response = await POST(
    request(
      "openai",
      {},
      {
        [CATALOG_PLAYBACK_STREAM_HEADER]: "1",
        [EDITOR_SCENE_STREAM_HEADER]: "99",
      },
    ),
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: EDITOR_UPDATE_REQUIRED });
  expect(deps.preflight).not.toHaveBeenCalled();
  expect(deps.generate).not.toHaveBeenCalled();
});

it("admits the supported editor stream version", async () => {
  setup();
  deps.claim.mockResolvedValue(2);
  const response = await POST(
    request(
      "free",
      {},
      {
        [CATALOG_PLAYBACK_STREAM_HEADER]: "1",
        [EDITOR_SCENE_STREAM_HEADER]: EDITOR_SCENE_STREAM_VERSION,
      },
    ),
  );
  expect(response.status).toBe(200);
  await response.text();
  expect(deps.preflight).toHaveBeenCalledOnce();
  expect(deps.claim).toHaveBeenCalledOnce();
  expect(deps.generate).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ streamCatalogPlayback: true }),
  );
});

it("keeps the legacy one-call route when review admission is disabled", async () => {
  setup();
  const response = await POST(request("free", { authoringReview: true }));
  expect(response.status).toBe(503);
  expect(deps.preflight).not.toHaveBeenCalled();
  expect(deps.claim).not.toHaveBeenCalled();
  expect(deps.generate).not.toHaveBeenCalled();
});

it("admits an enabled free run before inference and reports reviewed image capability", async () => {
  setup();
  deps.preflight.mockResolvedValueOnce({
    id: OPENROUTER_FREE_MODEL,
    capabilities: {
      imageInput: { supported: true, source: "catalog" },
    },
  });
  deps.configured.mockReturnValue(true);
  deps.admit.mockResolvedValue({
    runId: "11111111-1111-4111-8111-111111111111",
    trialRemaining: 1,
    trialCookie: "orbsie_trial=synthetic",
    lifecycle: { onComplete: vi.fn(), onFailure: vi.fn() },
    fail: vi.fn(),
  });
  const response = await POST(request("free", { authoringReview: true }));
  expect(response.status).toBe(200);
  await response.text();
  expect(response.headers.get("X-Orbsie-Authoring-Run-Id")).toBe(
    "11111111-1111-4111-8111-111111111111",
  );
  expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe("1");
  expect(response.headers.get("X-Orbsie-Review-Image-Supported")).toBe("1");
  expect(deps.claim).not.toHaveBeenCalled();
  expect(deps.admit).toHaveBeenCalledOnce();
  expect(deps.admit.mock.invocationCallOrder[0]).toBeLessThan(
    deps.generate.mock.invocationCallOrder[0],
  );
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: "openrouter",
      model: OPENROUTER_FREE_MODEL,
      lifecycle: expect.any(Object),
    }),
  );
});

it("does not admit a review run when model preflight fails", async () => {
  setup();
  deps.configured.mockReturnValue(true);
  deps.preflight.mockRejectedValueOnce(Error("catalog unavailable"));
  const response = await POST(request("free", { authoringReview: true }));
  expect(response.status).toBe(500);
  expect(deps.admit).not.toHaveBeenCalled();
  expect(deps.claim).not.toHaveBeenCalled();
  expect(deps.generate).not.toHaveBeenCalled();
});

it("links an enabled API run to the existing session without charging free quota", async () => {
  setup();
  deps.configured.mockReturnValue(true);
  deps.admit.mockResolvedValue({
    runId: "22222222-2222-4222-8222-222222222222",
    trialRemaining: null,
    lifecycle: { onComplete: vi.fn(), onFailure: vi.fn() },
    fail: vi.fn(),
  });
  const response = await POST(request("openrouter", { authoringReview: true }));
  expect(response.status).toBe(200);
  await response.text();
  expect(deps.claim).not.toHaveBeenCalled();
  expect(deps.admit).toHaveBeenCalledWith(
    expect.objectContaining({ provider: "openrouter" }),
  );
  expect(response.headers.get("X-Orbsie-Authoring-Run-Id")).toBe(
    "22222222-2222-4222-8222-222222222222",
  );
  expect(response.headers.get("X-Orbsie-Review-Image-Supported")).toBe("0");
});

it.each(["free", "openrouter"] as const)(
  "charges %s review-bound compaction to its reserved run slots",
  async (provider) => {
    setup();
    deps.configured.mockReturnValue(true);
    const continuation = vi.fn(async () => ({ remainingReviewCalls: 2 }));
    deps.admit.mockResolvedValue({
      runId: "22222222-2222-4222-8222-222222222222",
      trialRemaining: provider === "free" ? 1 : null,
      lifecycle: { onComplete: vi.fn(), onFailure: vi.fn() },
      claimInitialContinuation: continuation,
      fail: vi.fn(),
    });
    const response = await POST(request(provider, { authoringReview: true }));
    expect(response.status).toBe(200);
    await response.text();
    const options = deps.generate.mock.calls[0][0];
    expect(options.claimOutputContinuation).toBe(continuation);
    expect(options.claimGenerationContinuation).toBeUndefined();
    await expect(
      options.claimOutputContinuation(new AbortController().signal),
    ).resolves.toEqual({ remainingReviewCalls: 2 });
    expect(deps.claim).not.toHaveBeenCalled();
    expect(deps.claimContinuation).not.toHaveBeenCalled();
  },
);

it("fails closed when a review admission offers no continuation authority", async () => {
  setup();
  deps.configured.mockReturnValue(true);
  deps.admit.mockResolvedValue({
    runId: "22222222-2222-4222-8222-222222222222",
    trialRemaining: 1,
    lifecycle: { onComplete: vi.fn(), onFailure: vi.fn() },
    fail: vi.fn(),
  });
  const response = await POST(request("free", { authoringReview: true }));
  await response.text();
  await expect(
    deps.generate.mock.calls[0][0].claimOutputContinuation(
      new AbortController().signal,
    ),
  ).resolves.toBe(false);
  expect(deps.claimContinuation).not.toHaveBeenCalled();
});

it("charges each unreviewed sponsored continuation to the shared allowance", async () => {
  setup();
  deps.claim.mockResolvedValue(2);
  deps.claimContinuation
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  const response = await POST(request("free"));
  await response.text();
  const options = deps.generate.mock.calls[0][0];
  const signal = new AbortController().signal;
  await expect(options.claimOutputContinuation(signal)).resolves.toBe(true);
  await expect(options.claimOutputContinuation(signal)).resolves.toBe(false);
  expect(deps.claim).toHaveBeenCalledOnce();
  expect(deps.claimContinuation).toHaveBeenNthCalledWith(
    1,
    deps.identity.mock.results[0].value,
    signal,
  );
  expect(deps.claimContinuation).toHaveBeenCalledTimes(2);
});

it.each(["free", "openai"] as const)(
  "preflights the actual OpenAI transport and binds %s admission",
  async (provider) => {
    setup();
    deps.configured.mockReturnValue(true);
    vi.stubEnv("FREE_GENERATION_PROVIDER", "openai");
    vi.stubEnv("OPENAI_API_KEY", "synthetic-funded-openai-key");
    vi.stubEnv("ORBSIE_AUTHORING_REVIEW", "1");
    vi.stubEnv("ORBSIE_EXTENDED_AUTHORING", "1");
    deps.preflight.mockResolvedValueOnce({ id: OPENAI_FREE_MODEL });
    const extended = provider === "openai";
    const continuation = vi.fn(async () => ({
      remainingReviewCalls: extended ? 8 : 2,
    }));
    deps.admit.mockResolvedValueOnce({
      runId: "22222222-2222-4222-8222-222222222222",
      trialRemaining: extended ? null : 1,
      ...(extended ? { extendedDeadline: Date.now() + 900_000 } : {}),
      lifecycle: { onComplete: vi.fn(), onFailure: vi.fn() },
      claimInitialContinuation: continuation,
      fail: vi.fn(),
    });
    const response = await POST(
      request(
        provider,
        {
          authoringReview: true,
          model: extended ? OPENAI_FREE_MODEL : "client-model-override",
          key: "synthetic-client-openai-key",
        },
        extended
          ? {
              "X-Orbsie-Authoring-Profile": "extended",
              "X-Orbsie-Authoring-Background-Consent": "1",
            }
          : {},
      ),
    );
    expect(response.status).toBe(200);
    await response.text();
    const key = extended
      ? "synthetic-client-openai-key"
      : "synthetic-funded-openai-key";
    expect(deps.preflight).toHaveBeenCalledExactlyOnceWith(
      "openai",
      OPENAI_FREE_MODEL,
      expect.any(AbortSignal),
      key,
    );
    expect(deps.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        provider,
        model: OPENAI_FREE_MODEL,
        ...(extended && { reviewProfile: "extended" }),
      }),
    );
    expect(deps.admit.mock.calls[0][0]).not.toHaveProperty("key");
    expect(deps.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "openai",
        key,
        claimOutputContinuation: continuation,
        prepareBackgroundReview: false,
      }),
    );
    expect(deps.claim).not.toHaveBeenCalled();
    expect(deps.claimContinuation).not.toHaveBeenCalled();
  },
);

it("rejects a forged continuation cursor before model discovery or quota admission", async () => {
  setup();
  vi.stubEnv("ORBSIE_AUTHORING_PLAN", "1");
  vi.stubEnv("ORBSIE_AUTHORING_CHECKPOINTS", "1");
  const response = await POST(
    request("free", {
      authoringCheckpoints: true,
      authoringResume: { completedStepIds: ["nonexistent"] },
    }),
  );
  expect(response.status).toBe(400);
  expect(deps.preflight).not.toHaveBeenCalled();
  expect(deps.admit).not.toHaveBeenCalled();
  expect(deps.claim).not.toHaveBeenCalled();
});

it("permits local build checkpoints with a reviewed initial stream without granting another call", async () => {
  setup();
  vi.stubEnv("ORBSIE_AUTHORING_PLAN", "1");
  vi.stubEnv("ORBSIE_AUTHORING_CHECKPOINTS", "1");
  deps.configured.mockReturnValue(true);
  deps.admit.mockResolvedValue({
    runId: "11111111-1111-4111-8111-111111111111",
    lifecycle: { onComplete: vi.fn(), onFailure: vi.fn() },
    fail: vi.fn(),
  });
  const response = await POST(
    request("free", {
      authoringReview: true,
      authoringPlan: true,
      authoringCheckpoints: true,
    }),
  );
  expect(response.status).toBe(200);
  await response.text();
  expect(deps.generate).toHaveBeenCalledWith(
    expect.objectContaining({ authoringCheckpoints: true }),
  );
  expect(deps.admit).toHaveBeenCalledOnce();
  expect(deps.claim).not.toHaveBeenCalled();
  expect(deps.claimContinuation).not.toHaveBeenCalled();
});
