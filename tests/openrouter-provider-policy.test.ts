import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { blankProject } from "../src/lib/protocol";
import { GET as config } from "../src/app/api/config/route";
import { GET as models } from "../src/app/api/models/route";
import {
  GET as getConnection,
  POST as postConnection,
} from "../src/app/api/chatgpt/[action]/route";
import { POST as hostedGenerate } from "../src/app/api/chatgpt/generate/route";
import { POST as hostedReview } from "../src/app/api/chatgpt/review/route";
import { POST as hostedReviewStart } from "../src/app/api/chatgpt/review/start/route";
import { POST as generate } from "../src/app/api/generate/route";
import { POST as campaign } from "../src/app/api/generate/campaign/route";
import { POST as review } from "../src/app/api/generate/review/route";
import { POST as reviewStart } from "../src/app/api/generate/review/start/route";
import { OPENROUTER_FREE_MODEL } from "../src/lib/server/free-provider-config";

const deps = vi.hoisted(() => ({
  fetch: vi.fn(),
  catalog: vi.fn(),
  order: [] as string[],
  session: vi.fn(),
  host: vi.fn(),
  durable: vi.fn(),
  revoke: vi.fn(),
  cancelIntent: vi.fn(),
  disconnect: vi.fn(),
  disconnectCapturedHosts: vi.fn(),
}));

vi.mock("../src/lib/server/auth", async (original) => ({
  ...(await original<typeof import("../src/lib/server/auth")>()),
  getAuth: () => ({ api: { getSession: deps.session } }),
}));
vi.mock("../src/lib/server/catalog-release", async (original) => ({
  ...(await original<typeof import("../src/lib/server/catalog-release")>()),
  ensureCatalogRelease: deps.catalog,
}));
vi.mock("../src/lib/asset-playback-catalog", async (original) => {
  const actual =
    await original<typeof import("../src/lib/asset-playback-catalog")>();
  return {
    ...actual,
    isAssetId: (value: unknown) => {
      deps.order.push("asset-id-check");
      return actual.isAssetId(value);
    },
  };
});
vi.mock("../src/lib/server/chatgpt-host-manager", () => ({
  createChatGPTHostManager: deps.host,
}));
vi.mock("../src/lib/server/chatgpt-durable-service", async (original) => ({
  ...(await original<
    typeof import("../src/lib/server/chatgpt-durable-service")
  >()),
  createChatGPTDurableService: deps.durable,
}));

const origin = "https://orbsie.test";
const runId = "11111111-1111-4111-8111-111111111111";
const identity = { ownerId: "test-user", sessionId: "test-session" };

function request(path: string, method = "GET", body?: unknown) {
  return new Request(origin + path, {
    method,
    headers: { origin, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubGlobal("fetch", deps.fetch);
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("DATABASE_URL", "postgres://example.invalid/test");
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-authoring-secret");
  vi.stubEnv("ORBSIE_AUTHORING_REVIEW", "1");
  vi.stubEnv("ORBSIE_EXTENDED_AUTHORING", "1");
  vi.stubEnv("ORBSIE_CHATGPT_HOSTED", "1");
  vi.stubEnv("ORBSIE_CHATGPT_GENERATION", "1");
  deps.session.mockResolvedValue({
    user: { id: identity.ownerId },
    session: { id: identity.sessionId },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  deps.order.length = 0;
});

it("reports ChatGPT as unavailable even when its legacy environment switches are set", async () => {
  const response = await config(request("/api/config"));
  expect(await response.json()).toMatchObject({
    chatgptHosted: false,
    chatgptGeneration: false,
  });
});

it("returns 404 for hosted connection and inference without creating or resuming a host", async () => {
  for (const action of ["start", "status", "models"]) {
    const start = action === "start";
    const handler = start ? postConnection : getConnection;
    const response = await handler(
      request("/api/chatgpt/" + action, start ? "POST" : "GET"),
      { params: Promise.resolve({ action }) },
    );
    expect(response.status).toBe(404);
  }

  for (const [path, handler] of [
    ["/api/chatgpt/generate", hostedGenerate],
    ["/api/chatgpt/review", hostedReview],
    ["/api/chatgpt/review/start", hostedReviewStart],
  ] as const) {
    expect((await handler(request(path, "POST", {}))).status).toBe(404);
  }

  expect(deps.session).not.toHaveBeenCalled();
  expect(deps.catalog).not.toHaveBeenCalled();
  expect(deps.host).not.toHaveBeenCalled();
  expect(deps.durable).not.toHaveBeenCalled();
  expect(deps.fetch).not.toHaveBeenCalled();
});

it("allows authenticated logout and cancellation when hosted generation is disabled", async () => {
  vi.stubEnv("ORBSIE_CHATGPT_HOSTED", "0");
  const captured = [{ sandboxName: "legacy-sandbox" }];
  deps.revoke.mockResolvedValue({ hosts: captured, revoked: true });
  deps.host.mockReturnValue({
    disconnect: deps.disconnect,
    disconnectCapturedHosts: deps.disconnectCapturedHosts,
  });
  deps.durable.mockReturnValue({
    disconnect: deps.revoke,
    cancelIntent: deps.cancelIntent,
  });

  for (const action of ["logout", "cancel"]) {
    const response = await postConnection(
      request("/api/chatgpt/" + action, "POST"),
      { params: Promise.resolve({ action }) },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ authStatus: "disconnected" });
  }

  expect(deps.revoke).toHaveBeenCalledWith(identity);
  expect(deps.disconnectCapturedHosts).toHaveBeenCalledWith(captured);
  expect(deps.cancelIntent).toHaveBeenCalledWith(identity);
  expect(deps.disconnect).toHaveBeenCalledWith(identity);
  expect(deps.fetch).not.toHaveBeenCalled();
});

it.each(["gateway", "chatgpt"])(
  "rejects %s at public model and inference routes before catalog or upstream requests",
  async (provider) => {
    const project = blankProject();
    const input = {
      provider,
      project,
      prompt: "A tiny orb",
      model: OPENROUTER_FREE_MODEL,
      key: "synthetic-test-key",
    };
    expect(
      (await models(request("/api/models?provider=" + provider))).status,
    ).toBe(400);
    expect(
      (await generate(request("/api/generate", "POST", input))).status,
    ).toBe(400);
    expect(
      (
        await review(
          request("/api/generate/review", "POST", {
            ...input,
            runId,
            phase: "review",
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await reviewStart(
          request("/api/generate/review/start", "POST", {
            ...input,
            priorRunId: runId,
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await campaign(
          request("/api/generate/campaign", "POST", {
            ...input,
            action: "start",
          }),
        )
      ).status,
    ).toBe(400);
    expect(deps.catalog).not.toHaveBeenCalled();
    expect(deps.session).not.toHaveBeenCalled();
    expect(deps.fetch).not.toHaveBeenCalled();
  },
);

it.each([
  ["generate", generate, "/api/generate", {}],
  ["review", review, "/api/generate/review", { runId, phase: "review" }],
  [
    "review start",
    reviewStart,
    "/api/generate/review/start",
    { priorRunId: runId },
  ],
  ["campaign", campaign, "/api/generate/campaign", { action: "start" }],
] as const)(
  "loads the catalog before %s parses catalog asset references",
  async (_name, handler, path, extra) => {
    deps.catalog.mockImplementation(() => {
      deps.order.push("catalog");
    });
    const project = blankProject();
    project.entities = [
      {
        id: "canoe",
        label: "Canoe",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#abcdef",
        stage: "ready",
        geometry: {
          kind: "asset",
          assetId: "kenney.nature.canoe",
          detail: "refined",
        },
      },
    ] as typeof project.entities;
    // The empty prompt stops the request at schema validation after the
    // project, including its catalog reference, has been checked.
    const response = await handler(
      request(path, "POST", {
        provider: "openrouter",
        model: "deepseek/deepseek-v4-flash",
        key: "synthetic-test-key",
        prompt: "",
        project,
        ...extra,
      }),
    );
    expect(response.status).toBe(400);
    expect(deps.order[0]).toBe("catalog");
    expect(deps.order).toContain("asset-id-check");
    expect(deps.fetch).not.toHaveBeenCalled();
  },
);

it.each([
  ["gateway", "synthetic-openrouter-key"],
  [undefined, ""],
])(
  "does not use a legacy Gateway secret with free-provider setting %s",
  async (provider, key) => {
    vi.stubEnv("FREE_GENERATION_PROVIDER", provider);
    vi.stubEnv("OPENROUTER_API_KEY_FREE", key);
    vi.stubEnv("AI_GATEWAY_API_KEY_FREE", "synthetic-gateway-key");
    const response = await generate(
      request("/api/generate", "POST", {
        provider: "free",
        project: blankProject(),
        prompt: "A tiny orb",
      }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: "FREE_PROVIDER_UNAVAILABLE",
    });
    expect(deps.fetch).not.toHaveBeenCalled();
  },
);
