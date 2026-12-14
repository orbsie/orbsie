const deps = vi.hoisted(() => ({
  preflight: vi.fn(),
  admit: vi.fn(),
  resume: vi.fn(),
  trialAvailable: vi.fn(async () => true),
  trialIdentity: vi.fn(),
  configured: vi.fn(() => true),
}));

vi.mock("../src/lib/server/model-preflight", () => ({
  requireGenerationModel: deps.preflight,
}));
vi.mock(
  "../src/lib/server/authoring-run-admission",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../src/lib/server/authoring-run-admission")
    >()),
    admitReviewOnlyAuthoringRun: deps.admit,
    admitExtendedAuthoringRecovery: deps.resume,
    authoringReviewConfigured: deps.configured,
  }),
);
vi.mock("../src/lib/server/trial", async () => ({
  ...(await vi.importActual("../src/lib/server/trial")),
  trialIdentity: deps.trialIdentity,
  trialProviderAvailable: deps.trialAvailable,
}));

import { afterEach, expect, it, vi } from "vitest";
import {
  EDITOR_SCENE_STREAM_HEADER,
  EDITOR_SCENE_STREAM_VERSION,
  EDITOR_UPDATE_REQUIRED,
} from "../src/lib/editor-scene-stream";
import { blankProject } from "../src/lib/protocol";
import { HttpError } from "../src/lib/server/auth";
import { TrialExhausted } from "../src/lib/server/trial";
import { OPENROUTER_FREE_MODEL } from "../src/lib/server/free-provider-config";
import { POST } from "../src/app/api/generate/review/start/route";

const PRIOR_RUN_ID = "11111111-1111-4111-8111-111111111111";
const NEW_RUN_ID = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  deps.configured.mockReturnValue(true);
  deps.trialAvailable.mockResolvedValue(true);
});

function setup() {
  vi.stubEnv("ORBSIE_AUTHORING_REVIEW", "1");
  vi.stubEnv("ORBSIE_EXTENDED_AUTHORING", "1");
  vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-review-secret");
  vi.stubEnv("DATABASE_URL", "synthetic");
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "synthetic-free-key");
  vi.stubGlobal("fetch", vi.fn());
  deps.preflight.mockResolvedValue({
    id: OPENROUTER_FREE_MODEL,
    capabilities: {
      imageInput: { supported: true, source: "catalog" },
    },
  });
  deps.trialIdentity.mockReturnValue({
    identityHash: "a".repeat(64),
    cookie: "orbsie_trial=synthetic",
    buckets: [],
  });
  deps.admit.mockResolvedValue({
    runId: NEW_RUN_ID,
    trialRemaining: 2,
    trialCookie: "orbsie_trial=synthetic",
  });
}

function request(
  provider: "free" | "openrouter" | "openai" = "free",
  extra: Record<string, unknown> = {},
  options: {
    origin?: string;
    path?: string;
    signal?: AbortSignal;
    profile?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const linked = provider !== "free";
  return new Request(
    `https://orbsie.test${options.path ?? "/api/generate/review/start"}`,
    {
      method: "POST",
      ...(options.signal ? { signal: options.signal } : {}),
      headers: {
        origin: options.origin ?? "https://orbsie.test",
        "Content-Type": "application/json",
        ...(options.profile
          ? { "X-Orbsie-Authoring-Profile": options.profile }
          : {}),
        ...options.headers,
      },
      body: JSON.stringify({
        priorRunId: PRIOR_RUN_ID,
        provider,
        ...(linked
          ? { model: "requested/model", key: "synthetic-provider-key" }
          : {}),
        prompt: "Make a garden",
        project: blankProject(),
        ...extra,
      }),
    },
  );
}

const clientHeaders = { "X-Orbsie-Client-Run-Id": NEW_RUN_ID };

it("blocks stale editor review admission while allowing a supported client", async () => {
  setup();
  const obsolete = await POST(request("free", {}, { headers: clientHeaders }));
  expect(obsolete.status).toBe(409);
  expect(obsolete.headers.get("Set-Cookie")).toBeNull();
  expect(await obsolete.json()).toMatchObject({
    code: EDITOR_UPDATE_REQUIRED,
    error: "Reload Orbsie to continue. No additional review call was used.",
  });
  expect(deps.preflight).not.toHaveBeenCalled();
  expect(deps.trialAvailable).not.toHaveBeenCalled();
  expect(deps.trialIdentity).not.toHaveBeenCalled();
  expect(deps.admit).not.toHaveBeenCalled();
  expect(deps.resume).not.toHaveBeenCalled();
  const current = await POST(
    request(
      "free",
      {},
      {
        headers: {
          ...clientHeaders,
          [EDITOR_SCENE_STREAM_HEADER]: EDITOR_SCENE_STREAM_VERSION,
        },
      },
    ),
  );
  expect(current.status).toBe(200);
  expect(deps.admit).toHaveBeenCalledOnce();
});

it.each(["inspect", "restore"])(
  "keeps old editor %s available",
  async (replayMode) => {
    setup();
    deps.resume.mockResolvedValueOnce({
      runId: PRIOR_RUN_ID,
      remainingCalls: 0,
      expiresAt: 1_800_000_000_000,
      trialRemaining: null,
    });
    const response = await POST(
      request(
        "openrouter",
        {},
        {
          profile: "extended",
          headers: {
            ...clientHeaders,
            "X-Orbsie-Authoring-Replay": replayMode,
          },
        },
      ),
    );
    expect(response.status).toBe(200);
    expect(deps.resume).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        priorRunId: PRIOR_RUN_ID,
        replayMode,
      }),
    );
    expect(deps.admit).not.toHaveBeenCalled();
    if (replayMode === "inspect") expect(deps.preflight).not.toHaveBeenCalled();
  },
);

it("resumes the existing OpenRouter run with its remaining calls and original deadline", async () => {
  setup();
  const expiresAt = 1_800_000_000_000;
  deps.resume.mockResolvedValueOnce({
    runId: PRIOR_RUN_ID,
    remainingCalls: 6,
    expiresAt,
    trialRemaining: null,
    trialCookie: "orbsie_trial=synthetic",
  });
  const selected = "tree";
  const response = await POST(
    request(
      "openrouter",
      { selected, browserModeling: true },
      { profile: "extended" },
    ),
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    runId: PRIOR_RUN_ID,
    reviewImageSupported: true,
    remainingCalls: 6,
    expiresAt,
  });
  expect(response.headers.get("Set-Cookie")).toBe("orbsie_trial=synthetic");
  expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBeNull();
  expect(deps.resume).toHaveBeenCalledWith(
    expect.objectContaining({
      priorRunId: PRIOR_RUN_ID,
      provider: "openrouter",
      model: OPENROUTER_FREE_MODEL,
      prompt: "Make a garden",
      browserModeling: true,
      selected,
    }),
  );
  expect(deps.admit).not.toHaveBeenCalled();
  expect(deps.trialIdentity).not.toHaveBeenCalled();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

it("resumes an OpenAI Extended run with authenticated preflight and unchanged ledger balance", async () => {
  setup();
  const model = "gpt-6-astra";
  const key = "synthetic-client-openai-key";
  const expiresAt = 1_800_000_000_000;
  deps.preflight.mockResolvedValueOnce({ id: model });
  deps.resume.mockResolvedValueOnce({
    runId: PRIOR_RUN_ID,
    remainingCalls: 7,
    expiresAt,
    trialRemaining: null,
  });

  const response = await POST(
    request("openai", { model, key }, { profile: "extended" }),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    runId: PRIOR_RUN_ID,
    reviewImageSupported: false,
    remainingCalls: 7,
    expiresAt,
  });
  expect(deps.preflight).toHaveBeenCalledExactlyOnceWith(
    "openai",
    model,
    expect.any(AbortSignal),
    key,
  );
  expect(deps.resume).toHaveBeenCalledWith(
    expect.objectContaining({
      priorRunId: PRIOR_RUN_ID,
      provider: "openai",
      model,
    }),
  );
  expect(deps.resume.mock.calls[0][0]).not.toHaveProperty("key");
  expect(deps.admit).not.toHaveBeenCalled();
  expect(deps.trialIdentity).not.toHaveBeenCalled();
});

it.each(["free", "openrouter"] as const)(
  "gates Extended recovery before preflight for %s when access is unavailable",
  async (provider) => {
    setup();
    if (provider !== "free") vi.stubEnv("ORBSIE_EXTENDED_AUTHORING", "0");
    const response = await POST(request(provider, {}, { profile: "extended" }));

    expect(response.status).toBe(400);
    expect(deps.preflight).not.toHaveBeenCalled();
    expect(deps.admit).not.toHaveBeenCalled();
    expect(deps.resume).not.toHaveBeenCalled();
  },
);

it.each([409, 410])(
  "reports Extended recovery status %s without starting a fresh run",
  async (status) => {
    setup();
    deps.resume.mockRejectedValueOnce(
      new HttpError(status, "Extended review unavailable."),
    );
    const response = await POST(
      request("openrouter", {}, { profile: "extended" }),
    );

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({
      error: "Extended review unavailable.",
      ...(status === 410 ? { code: "EXTENDED_REVIEW_UNAVAILABLE" } : {}),
    });
    expect(deps.admit).not.toHaveBeenCalled();
  },
);

it("starts a free review through OpenRouter from the failed run without inference", async () => {
  const provider = "openrouter";
  const model = OPENROUTER_FREE_MODEL;
  setup();
  vi.stubEnv("FREE_GENERATION_PROVIDER", provider);
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "synthetic-free-key");
  deps.preflight.mockResolvedValue({
    id: model,
    capabilities: { imageInput: { supported: true } },
  });
  const response = await POST(
    request("free", { model: "client/override", key: "client-key-override" }),
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    runId: NEW_RUN_ID,
    reviewImageSupported: true,
  });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Set-Cookie")).toBe("orbsie_trial=synthetic");
  expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe("2");
  expect(response.headers.get("X-Orbsie-Request-Id")).toMatch(
    /^[0-9a-f-]{36}$/i,
  );
  expect(deps.preflight).toHaveBeenCalledWith(
    provider,
    model,
    expect.any(AbortSignal),
  );
  expect(deps.admit).toHaveBeenCalledWith(
    expect.objectContaining({
      priorRunId: PRIOR_RUN_ID,
      provider: "free",
      model,
      prompt: "Make a garden",
      trialIdentity: expect.objectContaining({
        identityHash: "a".repeat(64),
      }),
    }),
  );
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

it("starts a linked OpenRouter review with the preflight model ID", async () => {
  const provider = "openrouter";
  setup();
  deps.preflight.mockResolvedValueOnce({
    id: "provider/canonical-model",
    capabilities: {
      imageInput: { supported: false, source: "catalog" },
    },
  });
  deps.admit.mockResolvedValueOnce({
    runId: NEW_RUN_ID,
    trialRemaining: null,
  });

  const response = await POST(request(provider, { browserModeling: true }));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    runId: NEW_RUN_ID,
    reviewImageSupported: false,
  });
  expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBeNull();
  expect(response.headers.get("Set-Cookie")).toBeNull();
  expect(deps.preflight).toHaveBeenCalledWith(
    provider,
    "requested/model",
    expect.any(AbortSignal),
  );
  expect(deps.admit).toHaveBeenCalledWith(
    expect.objectContaining({
      provider,
      model: "provider/canonical-model",
      browserModeling: true,
    }),
  );
  expect(deps.admit).not.toHaveBeenCalledWith(
    expect.objectContaining({ trialIdentity: expect.anything() }),
  );
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

it("rejects disabled authoring review before preflight or admission", async () => {
  setup();
  deps.configured.mockReturnValue(false);

  const response = await POST(request());

  expect(response.status).toBe(503);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(deps.preflight).not.toHaveBeenCalled();
  expect(deps.admit).not.toHaveBeenCalled();
});

it("rejects disabled free access before model preflight", async () => {
  setup();
  deps.trialAvailable.mockResolvedValue(false);

  const response = await POST(request());

  expect(response.status).toBe(503);
  expect(deps.preflight).not.toHaveBeenCalled();
  expect(deps.admit).not.toHaveBeenCalled();
  expect(deps.trialIdentity).not.toHaveBeenCalled();
});

it("rejects malformed and cross-origin requests", async () => {
  setup();
  const malformed = await POST(request("free", { priorRunId: "not-a-uuid" }));
  const crossOrigin = await POST(
    request("free", {}, { origin: "https://other.test" }),
  );

  expect(malformed.status).toBe(400);
  expect(crossOrigin.status).toBe(403);
  expect(deps.preflight).not.toHaveBeenCalled();
  expect(deps.admit).not.toHaveBeenCalled();
});

it("rejects query parameters and invalid linked credentials", async () => {
  setup();
  const withQuery = await POST(
    request("free", {}, { path: "/api/generate/review/start?run=prior" }),
  );
  const missingKey = await POST(request("openrouter", { key: "short" }));

  expect(withQuery.status).toBe(400);
  expect(missingKey.status).toBe(400);
  expect(deps.preflight).not.toHaveBeenCalled();
  expect(deps.admit).not.toHaveBeenCalled();
});

it("returns the safe stale-run conflict from admission", async () => {
  setup();
  deps.admit.mockRejectedValueOnce(
    new HttpError(409, "This failed review can no longer be recovered."),
  );

  const response = await POST(request());

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    error: "This failed review can no longer be recovered.",
  });
  expect(response.headers.get("Set-Cookie")).toBe("orbsie_trial=synthetic");
  expect(deps.preflight).toHaveBeenCalledOnce();
  expect(deps.admit).toHaveBeenCalledOnce();
});

it("returns exhausted free quota as 429 without issuing a review run", async () => {
  setup();
  deps.admit.mockRejectedValueOnce(new TrialExhausted());

  const response = await POST(request());

  expect(response.status).toBe(429);
  expect(response.headers.get("Set-Cookie")).toBe("orbsie_trial=synthetic");
  expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe("0");
  expect(deps.admit).toHaveBeenCalledOnce();
});

it("does not issue a review run when model preflight fails", async () => {
  setup();
  deps.preflight.mockRejectedValueOnce(
    new HttpError(503, "The model catalog is unavailable."),
  );

  const response = await POST(request());

  expect(response.status).toBe(503);
  expect(deps.admit).not.toHaveBeenCalled();
  expect(deps.trialIdentity).not.toHaveBeenCalled();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

it("maps a canceled model preflight to 499 without admission", async () => {
  setup();
  const controller = new AbortController();
  deps.preflight.mockImplementationOnce(async (_provider, _model, signal) => {
    controller.abort();
    throw signal.reason;
  });

  const response = await POST(
    request("free", {}, { signal: controller.signal }),
  );

  expect(response.status).toBe(499);
  expect(await response.json()).toEqual({
    error: "The review start was canceled.",
  });
  expect(deps.admit).not.toHaveBeenCalled();
});

it("maps unexpected admission failures to a safe 503", async () => {
  setup();
  deps.admit.mockRejectedValueOnce(
    Error("private database connection details"),
  );

  const response = await POST(request());

  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    error: "Authoring review is temporarily unavailable. Retry shortly.",
  });
});
