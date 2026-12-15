import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/generate/campaign/route";
import { assetManifest, installCatalogRelease } from "../src/lib/asset-catalog";
import {
  CATALOG_PLAYBACK_STREAM_HEADER,
  installWorldPlaybackAssets,
  isAssetId,
  parsePlaybackAsset,
} from "../src/lib/asset-playback-catalog";
import bundledPlaybackCatalog from "../src/lib/bundled-playback-catalog";
import {
  toCampaignManifest,
  type CampaignPlan,
} from "../src/lib/campaign-authoring-plan";
import {
  createCampaignFromPrompt,
  editCampaignFromPrompt,
} from "../src/lib/campaign-client";
import { campaignLevelProject } from "../src/lib/campaign-world";
import {
  EDITOR_SCENE_STREAM_HEADER,
  EDITOR_SCENE_STREAM_VERSION,
  EDITOR_UPDATE_REQUIRED,
} from "../src/lib/editor-scene-stream";
import { gameProgramSchema } from "../src/lib/game-program";
import type { GameVerificationPlan } from "../src/lib/game-verification-plan";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import {
  createCampaignResumeDigest,
  createSceneBinding,
} from "../src/lib/scene-binding";
import {
  abandonCampaignInference,
  CAMPAIGN_RUN_CALL_LIMIT,
  CampaignRunBudgetError,
  cancelCampaignRunBudget,
  claimCampaignInference,
  completeCampaignInference,
  finishCampaignRunBudget,
  startCampaignRunBudget,
} from "../src/lib/server/campaign-run-budget";
import { releaseExpiredFreeAuthoringRuns } from "../src/lib/server/authoring-run-ledger";
import { DEEPSEEK_FLASH_1017_MODEL } from "../src/lib/server/free-provider-config";
import {
  claimTrial,
  FreePoolAtCapacity,
  refundTrial,
  requireTrialProvider,
  TrialExhausted,
  trialAllowance,
  trialProviderAvailable,
} from "../src/lib/server/trial";

vi.mock(import("../src/lib/server/trial"), async (original) => ({
  ...(await original()),
  trialProviderAvailable: vi.fn(async () => true),
  requireTrialProvider: vi.fn(() => ({
    provider: "openai" as const,
    model: "gpt-6-astra",
    key: "synthetic-provider-key",
  })),
  trialAllowance: vi.fn(async () => ({ remaining: 25, capacity: false })),
  claimTrial: vi.fn(async () => 24),
  refundTrial: vi.fn(async () => 25),
}));

vi.mock(import("../src/lib/server/authoring-run-ledger"), async (original) => ({
  ...(await original()),
  releaseExpiredFreeAuthoringRuns: vi.fn(async () => 0),
}));

vi.mock(import("../src/lib/server/campaign-run-budget"), async (original) => ({
  ...(await original()),
  startCampaignRunBudget: vi.fn(),
  claimCampaignInference: vi.fn(),
  completeCampaignInference: vi.fn(),
  abandonCampaignInference: vi.fn(),
  cancelCampaignRunBudget: vi.fn(),
  finishCampaignRunBudget: vi.fn(),
}));

const startRun = vi.mocked(startCampaignRunBudget);
const claim = vi.mocked(claimCampaignInference);
const complete = vi.mocked(completeCampaignInference);
const abandon = vi.mocked(abandonCampaignInference);
const cancelRun = vi.mocked(cancelCampaignRunBudget);
const finishRun = vi.mocked(finishCampaignRunBudget);
const inference = vi.fn<(init: RequestInit) => Promise<Response>>();
const openaiDiscovery = vi.fn<(init: RequestInit) => Promise<Response>>();
const app = "https://orbsie.test";
const model = DEEPSEEK_FLASH_1017_MODEL;
const openaiModel = "gpt-6-astra";
const key = "synthetic-provider-key";
const prompt = "Build a two-stage lantern delivery game.";
const runId = "11111111-1111-4111-8111-111111111111";
const claimToken = "22222222-2222-4222-8222-222222222222";
const resumeIntent = "33333333-3333-4333-8333-333333333333";
const retryIntent = "44444444-4444-4444-8444-444444444444";
const expiresAt = new Date(Date.now() + 60_000);
const base = { ...blankProject(), revision: 4 };
const plan: CampaignPlan = {
  version: 1,
  startLevelId: "quay",
  levels: [
    {
      id: "quay",
      label: "Quiet Quay",
      controller: "continuous",
      entry: "Begin on the quay.",
      objectives: [{ id: "load", description: "Load the lantern." }],
      dependsOn: [],
      sharedAssetIds: [],
    },
    {
      id: "tower",
      label: "Lantern Tower",
      controller: "continuous",
      entry: "Arrive at the tower.",
      objectives: [{ id: "light", description: "Light the lantern." }],
      dependsOn: ["quay"],
      sharedAssetIds: [],
    },
  ],
  transitions: [{ id: "passage", fromLevelId: "quay", toLevelId: "tower" }],
  finishLevelIds: ["tower"],
  carry: { score: true, moduleIds: [] },
  sharedAssets: [],
};

function providerResponse(commands: unknown[], finishReason = "stop") {
  const content = JSON.stringify({ commands });
  const event = JSON.stringify({
    choices: [{ delta: { content }, finish_reason: finishReason }],
  });
  return new Response(`data: ${event}\n\ndata: [DONE]\n\n`);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("DATABASE_URL", undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-only-campaign-signing-secret");
  vi.stubEnv("BETTER_AUTH_URL", app);
  vi.stubEnv("ORBSIE_VERSIONED_CATALOG", "0");
  vi.stubEnv("VERCEL", "0");
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "https://openrouter.ai/api/v1/models" && !init?.method) {
      return Response.json({ data: [{ id: model }] });
    }
    if (
      (url === "https://openrouter.ai/api/v1/chat/completions" ||
        url === "https://api.openai.com/v1/chat/completions") &&
      init?.method === "POST"
    )
      return inference(init);
    if (url === "https://api.openai.com/v1/models" && init?.method === "GET")
      return openaiDiscovery(init);
    throw Error(`Unexpected request to ${url}`);
  });
  const budget = {
    runId,
    expiresAt,
    remainingCalls: CAMPAIGN_RUN_CALL_LIMIT,
  };
  startRun.mockResolvedValue(budget);
  claim.mockResolvedValue({
    ...budget,
    remainingCalls: budget.remainingCalls - 1,
    claimToken,
    callOrdinal: 1,
  });
  complete.mockResolvedValue(budget);
  abandon.mockResolvedValue(budget);
  cancelRun.mockResolvedValue(budget);
  finishRun.mockResolvedValue(budget);
  openaiDiscovery.mockImplementation(async () =>
    Response.json({ data: [{ id: openaiModel }] }),
  );
  inference.mockImplementation(async () =>
    providerResponse([
      { type: "authoring_campaign_plan", plan },
      { type: "set_environment", sky: "#aaccff" },
      { type: "commit_revision", message: "The quay is ready." },
    ]),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function post(
  body: object,
  cookie?: string,
  signal?: AbortSignal,
  extraHeaders?: Record<string, string>,
) {
  return POST(
    new Request(`${app}/api/generate/campaign`, {
      method: "POST",
      headers: {
        origin: app,
        "Content-Type": "application/json",
        ...(cookie && { cookie }),
        ...extraHeaders,
      },
      body: JSON.stringify(body),
      signal,
    }),
  );
}

function startRequest(project = base, intent?: string) {
  return {
    action: "start",
    model,
    key,
    prompt: `  ${prompt}  `,
    project,
    resume: intent,
  };
}

async function start(project = base, intent?: string) {
  const response = await post(startRequest(project, intent));
  expect(response.status).toBe(200);
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) throw Error("Missing campaign visitor cookie.");
  const {
    handle,
    remainingCalls,
    expiresAt: expiry,
  }: {
    handle: Record<string, unknown>;
    remainingCalls: number;
    expiresAt: string;
  } = await response.json();
  const identityHash = startRun.mock.calls[0][0].identityHash;
  return {
    response,
    handle,
    authority: { ...handle, identityHash },
    cookie: setCookie.split(";")[0],
    setCookie,
    remainingCalls,
    expiry,
  };
}

function initialScene(handle: object) {
  return {
    action: "generate",
    handle,
    key,
    project: base,
    prompt,
    coordinate: { stage: "generate", levelIndex: 0 },
    capturePlan: true,
  };
}

it("rejects obsolete campaign starts and generation before reserving work", async () => {
  const obsolete = { [CATALOG_PLAYBACK_STREAM_HEADER]: "1" };
  const startBody = {
    ...startRequest(),
    provider: "openai",
    model: openaiModel,
  };
  const response = await post(startBody, undefined, undefined, obsolete);
  expect(response.status).toBe(409);
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(await response.json()).toMatchObject({ code: EDITOR_UPDATE_REQUIRED });
  expect(startRun).not.toHaveBeenCalled();
  expect(openaiDiscovery).not.toHaveBeenCalled();
  expect(claim).not.toHaveBeenCalled();
  expect(inference).not.toHaveBeenCalled();

  // A headerless integration can still start a run. An obsolete editor must
  // not spend an inference slot even when it already holds a valid handle.
  const { handle, cookie } = await start();
  const rejected = await post(
    initialScene(handle),
    cookie,
    undefined,
    obsolete,
  );
  expect(rejected.status).toBe(409);
  expect(await rejected.json()).toMatchObject({ code: EDITOR_UPDATE_REQUIRED });
  expect(claim).not.toHaveBeenCalled();
  expect(inference).not.toHaveBeenCalled();

  const current = {
    ...obsolete,
    [EDITOR_SCENE_STREAM_HEADER]: EDITOR_SCENE_STREAM_VERSION,
  };
  const admitted = await post(initialScene(handle), cookie, undefined, current);
  expect(admitted.status).toBe(200);
  expect(claim).toHaveBeenCalledOnce();
  expect(inference).toHaveBeenCalledOnce();
});

it("starts an anonymous run on the exact world without opening an inference slot", async () => {
  const { response, handle, setCookie, remainingCalls, expiry } = await start();
  const { digest } = await createSceneBinding(base);
  expect(handle).toMatchObject({
    runId,
    projectId: base.id,
    model,
    baseRevision: base.revision,
    baseDigest: digest,
    requestFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
  });
  expect(handle).not.toHaveProperty("identityHash");
  expect(handle).not.toHaveProperty("key");
  expect(handle).not.toHaveProperty("provider");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(setCookie).toMatch(/^orbsie_trial=[0-9a-f-]+\.[0-9a-f]{64};/);
  expect(setCookie).toContain("HttpOnly");
  expect(setCookie).toContain("Secure");
  expect(remainingCalls).toBe(CAMPAIGN_RUN_CALL_LIMIT);
  expect(expiry).toBe(expiresAt.toISOString());
  expect(startRun).toHaveBeenCalledOnce();
  expect(claim).not.toHaveBeenCalled();
  expect(inference).not.toHaveBeenCalled();
});

it("charges and completes one slot around the first valid OpenRouter capture", async () => {
  const { handle, authority, cookie } = await start();
  const response = await post(initialScene(handle), cookie);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    plan,
    project: { id: base.id, environment: { sky: "#aaccff" } },
  });
  expect(claim).toHaveBeenCalledExactlyOnceWith({
    ...authority,
    stage: "generate",
    levelIndex: 0,
    signal: expect.any(AbortSignal),
  });
  expect(inference).toHaveBeenCalledOnce();
  expect(inference.mock.calls[0][0].headers).toMatchObject({
    Authorization: `Bearer ${key}`,
  });
  expect(claim).toHaveBeenCalledBefore(inference);
  expect(inference).toHaveBeenCalledBefore(complete);
  expect(complete).toHaveBeenCalledExactlyOnceWith({
    ...authority,
    claimToken,
  });
  expect(abandon).not.toHaveBeenCalled();
});

it("binds the direct OpenAI campaign through stage, completion, and cancellation", async () => {
  const started = await post({
    ...startRequest(),
    provider: "openai",
    model: openaiModel,
  });
  expect(started.status).toBe(200);
  const cookie = started.headers.get("set-cookie")!.split(";")[0];
  const { handle } = await started.json();
  expect(handle).toMatchObject({
    runId,
    provider: "openai",
    model: openaiModel,
  });
  expect(handle).not.toHaveProperty("key");
  expect(startRun).toHaveBeenCalledWith(
    expect.objectContaining({ provider: "openai", model: openaiModel }),
  );
  const authority = {
    ...handle,
    identityHash: startRun.mock.calls[0][0].identityHash,
  };

  const mismatch = await post(
    { ...initialScene(handle), provider: "openrouter" },
    cookie,
  );
  expect(mismatch.status).toBe(409);
  expect(claim).not.toHaveBeenCalled();
  expect(inference).not.toHaveBeenCalled();

  const generated = await post(
    { ...initialScene(handle), provider: "openai" },
    cookie,
  );
  expect(generated.status).toBe(200);
  expect(await generated.json()).toMatchObject({
    plan,
    project: { id: base.id },
  });
  expect(claim).toHaveBeenCalledExactlyOnceWith({
    ...authority,
    stage: "generate",
    levelIndex: 0,
    signal: expect.any(AbortSignal),
  });
  expect(inference).toHaveBeenCalledOnce();
  expect(inference.mock.calls[0][0].headers).toMatchObject({
    Authorization: `Bearer ${key}`,
  });
  expect(JSON.parse(String(inference.mock.calls[0][0].body))).toMatchObject({
    model: openaiModel,
    store: false,
  });
  expect(openaiDiscovery).toHaveBeenCalledTimes(2);
  expect(openaiDiscovery).toHaveBeenCalledWith(
    expect.objectContaining({ headers: { Authorization: `Bearer ${key}` } }),
  );
  expect(complete).toHaveBeenCalledExactlyOnceWith({
    ...authority,
    claimToken,
  });

  const cancelled = await post(
    { action: "cancel", provider: "openai", handle },
    cookie,
  );
  expect(cancelled.status).toBe(200);
  expect(cancelRun).toHaveBeenCalledExactlyOnceWith(authority);
});

it.each([
  { requested: prompt, allowsCatalog: true },
  {
    requested: `${prompt} Build all geometry from scratch.`,
    allowsCatalog: false,
  },
])(
  "honors catalog policy for a caller using the original response format ($allowsCatalog)",
  async ({ requested, allowsCatalog }) => {
    const { handle, cookie } = await start();
    const geometry = {
      kind: "asset",
      assetId: "kenney.nature.tree-default",
      detail: "refined",
    };
    inference.mockResolvedValueOnce(
      providerResponse([
        { type: "authoring_campaign_plan", plan },
        {
          type: "reserve_entity",
          entity: { id: "tree", label: "Tree", position: [5, 0, 5] },
        },
        { type: "set_geometry", id: "tree", geometry },
        { type: "commit_revision", message: "The quay is ready." },
      ]),
    );
    const response = await post(
      { ...initialScene(handle), prompt: requested },
      cookie,
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).not.toHaveProperty("catalogPlayback");
    if (allowsCatalog) {
      expect(payload).toMatchObject({ project: { entities: [{ geometry }] } });
      expect(complete).toHaveBeenCalledOnce();
    } else {
      expect(payload).toMatchObject({ failure: expect.any(String) });
      expect(payload).not.toHaveProperty("project");
      expect(abandon).toHaveBeenCalledOnce();
    }
  },
);

it.each([
  { capturePlan: true, revision: base.revision },
  { capturePlan: true, revision: base.revision + 1 },
  { capturePlan: false, revision: base.revision },
])(
  "rejects a changed starting world with capture=$capturePlan and revision=$revision",
  async ({ capturePlan, revision }) => {
    const { handle, cookie } = await start();
    const response = await post(
      {
        ...initialScene(handle),
        capturePlan,
        project: {
          ...base,
          revision,
          environment: { ...base.environment, sky: "#ffccaa" },
        },
      },
      cookie,
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(claim).not.toHaveBeenCalled();
    expect(inference).not.toHaveBeenCalled();
  },
);

it("validates stage coordinates before inference and forwards each repair attempt to the ledger", async () => {
  const { handle, authority, cookie } = await start();
  const later = { ...initialScene(handle), plan, capturePlan: false };
  for (const scene of [
    { ...later, coordinate: { stage: "generate", levelIndex: 6 } },
    {
      ...later,
      coordinate: { stage: "repair", levelIndex: 1, repairAttempt: 3 },
    },
    {
      ...later,
      capturePlan: true,
      coordinate: { stage: "generate", levelIndex: 1 },
    },
    {
      ...later,
      capturePlan: true,
      coordinate: { stage: "repair", levelIndex: 0, repairAttempt: 1 },
    },
  ]) {
    const response = await post(scene, cookie);
    expect(response.status).toBe(400);
  }
  expect(claim).not.toHaveBeenCalled();
  expect(inference).not.toHaveBeenCalled();

  inference.mockImplementation(async () =>
    providerResponse([
      { type: "set_environment", sky: "#aaccff" },
      { type: "commit_revision", message: "The tower is ready." },
    ]),
  );
  for (const coordinate of [
    { stage: "generate", levelIndex: 1 },
    { stage: "repair", levelIndex: 1, repairAttempt: 1 },
    { stage: "repair", levelIndex: 1, repairAttempt: 2 },
  ]) {
    const response = await post({ ...later, coordinate }, cookie);
    expect(response.status).toBe(200);
    expect(await response.json()).toHaveProperty("project");
    expect(claim).toHaveBeenLastCalledWith({
      ...authority,
      ...coordinate,
      signal: expect.any(AbortSignal),
    });
  }
  expect(claim).toHaveBeenCalledTimes(3);
  expect(inference).toHaveBeenCalledTimes(3);
  expect(complete).toHaveBeenCalledTimes(3);
});

it.each(["exhausted", "in-flight", "stage-conflict"] as const)(
  "keeps OpenRouter untouched when the ledger reports %s",
  async (code) => {
    const { handle, cookie } = await start();
    claim.mockRejectedValueOnce(new CampaignRunBudgetError(code, "Denied."));
    const response = await post(initialScene(handle), cookie);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(claim).toHaveBeenCalledOnce();
    expect(inference).not.toHaveBeenCalled();
    expect(abandon).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  },
);

it("abandons the exact admitted claim on OpenRouter HTTP failure", async () => {
  const { handle, authority, cookie } = await start();
  inference.mockResolvedValueOnce(new Response(null, { status: 429 }));
  const response = await post(initialScene(handle), cookie);
  expect(response.status).toBeGreaterThanOrEqual(400);
  expect(inference).toHaveBeenCalledOnce();
  expect(abandon).toHaveBeenCalledExactlyOnceWith({ ...authority, claimToken });
  expect(complete).not.toHaveBeenCalled();
});

it("does not start a second OpenRouter call after an incomplete provider stream", async () => {
  const { handle, authority, cookie } = await start();
  inference.mockResolvedValueOnce(
    providerResponse([{ type: "authoring_campaign_plan", plan }], "length"),
  );
  const response = await post(initialScene(handle), cookie);
  expect(response.status).toBe(200);
  expect(await response.json()).toHaveProperty("failure", expect.any(String));
  expect(claim).toHaveBeenCalledOnce();
  expect(inference).toHaveBeenCalledOnce();
  expect(abandon).toHaveBeenCalledExactlyOnceWith({ ...authority, claimToken });
  expect(complete).not.toHaveBeenCalled();
});

it("cancels the run under the cookie owner without touching OpenRouter", async () => {
  const { handle, authority, cookie } = await start();
  const response = await post({ action: "cancel", handle }, cookie, undefined, {
    [CATALOG_PLAYBACK_STREAM_HEADER]: "1",
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "cancelled" });
  expect(cancelRun).toHaveBeenCalledExactlyOnceWith(authority);
  expect(claim).not.toHaveBeenCalled();
  expect(inference).not.toHaveBeenCalled();
});

function playableStage(id: string, startingScore: number, reward: number) {
  const verification: GameVerificationPlan = {
    version: 1,
    cases: [
      {
        id: "win",
        segments: [
          { frames: 15, held: ["right"] },
          { frames: 1, held: [], click: id },
        ],
        checks: [
          { type: "input-response" },
          { type: "outcome", outcome: "won" },
          { type: "score", comparison: "eq", value: startingScore + reward },
          { type: "restart" },
        ],
      },
    ],
  };
  return {
    verification,
    scene: {
      environment: base.environment,
      entities: [
        {
          id,
          label: id,
          stage: "ready",
          position: [0, 0.5, -1],
          scale: [1, 1, 1],
          color: "#cc6633",
          geometry: { kind: "crystal" },
        },
      ],
      game: {
        rules: [
          {
            id: "deliver",
            trigger: { type: "click", entityId: id },
            conditions: [
              {
                operand: { type: "score" },
                comparison: "eq",
                value: startingScore,
              },
            ],
            actions: [{ type: "add_score", amount: reward }, { type: "win" }],
          },
        ],
      },
    },
  };
}

it("carries exact catalog models through both stages and a selected shared-asset edit", async () => {
  const template = assetManifest.assets.find(
    ({ storage }) => storage === "gcs",
  )!;
  const released = ["ferry", "beacon", "replacement", "unused"].map(
    (name, index) => {
      const sha256 = String(index + 1).repeat(64);
      return {
        ...template,
        id: `fixture.campaign.${name}`,
        path: `/models/catalog/${sha256}.glb`,
        sha256,
      };
    },
  );
  installCatalogRelease({
    version: "campaign-playback-fixture",
    assets: released,
    sources: [],
    searchIds: released.map(({ id }) => id),
  });
  const [ferry, beacon, replacement, unused] = released.map(parsePlaybackAsset);
  const catalogPlan: CampaignPlan = {
    ...plan,
    levels: plan.levels.map((level) => ({
      ...level,
      sharedAssetIds: ["ferry"],
    })),
    sharedAssets: [
      {
        id: "ferry",
        label: "Shared Ferry",
        description:
          "An ornamental ferry with a matching model in both levels.",
        priority: "support",
        source: "catalog-eligible",
      },
    ],
  };
  const modelCommands = (id: string, assetId: string) => [
    {
      type: "reserve_entity",
      entity: { id, label: id, position: [15, 0, 15] },
    },
    {
      type: "set_geometry",
      id,
      geometry: { kind: "asset", assetId, detail: "refined" },
    },
  ];
  for (const [index, { verification, scene }] of [
    playableStage("lantern", 0, 2),
    playableStage("tower", 2, 3),
  ].entries()) {
    const [{ id, label, position, scale, color }] = scene.entities;
    inference.mockResolvedValueOnce(
      providerResponse([
        ...(index === 0
          ? [{ type: "authoring_campaign_plan", plan: catalogPlan }]
          : []),
        ...modelCommands(
          index === 0 ? "ferry" : "beacon",
          index === 0 ? ferry.id : beacon.id,
        ),
        {
          type: "reserve_entity",
          entity: { id, label, position, scale, color },
        },
        {
          type: "set_geometry",
          id,
          geometry: { kind: "crystal", detail: "refined" },
        },
        { type: "set_game", game: scene.game },
        {
          type: "commit_revision",
          message: "The stage is ready.",
          verification,
        },
      ]),
    );
  }
  inference.mockResolvedValueOnce(
    providerResponse([
      {
        type: "set_geometry",
        id: "ferry",
        geometry: { kind: "asset", assetId: replacement.id, detail: "refined" },
      },
      { type: "commit_revision", message: "The ferry now has the new model." },
    ]),
  );

  const registry = (assets: readonly (typeof ferry)[]) => ({
    schemaVersion: "orbsie.asset-catalog/v1",
    assets,
  });
  const descriptors = [ferry, beacon, replacement, unused];
  const installBrowserRegistry = (assets: readonly (typeof ferry)[]) => {
    installWorldPlaybackAssets(
      registry(assets),
      assets.map(({ id }) => id),
    );
  };
  const providerFetch = fetch;
  const stageResponses: unknown[] = [];
  const catalogLookup = vi.fn(() => new Response(null, { status: 503 }));
  let cookie: string | undefined;
  let head = base;
  function input() {
    return {
      project: head,
      prompt,
      connection: { model, key },
      signal: new AbortController().signal,
      getProject: () => head,
      commit: ({ project }: { project: Project }) => {
        head = project;
        return true;
      },
    };
  }
  installBrowserRegistry([]);
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (url === "/api/catalog/playback") return catalogLookup();
    if (url !== "/api/generate/campaign") return providerFetch(url, options);
    const headers = new Headers(options.headers);
    expect(headers.get(CATALOG_PLAYBACK_STREAM_HEADER)).toBe("1");
    expect(headers.get(EDITOR_SCENE_STREAM_HEADER)).toBe(
      EDITOR_SCENE_STREAM_VERSION,
    );
    headers.set("origin", app);
    if (cookie) headers.set("cookie", cookie);
    const browserAssets = descriptors.filter(({ id }) => isAssetId(id));
    // The test process shares modules. Swap registries while a request is on the server.
    installBrowserRegistry(descriptors);
    try {
      const response = await POST(
        new Request(`${app}${url}`, { ...options, headers }),
      );
      cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      if (JSON.parse(String(options.body)).action === "generate") {
        expect(response.status).toBe(200);
        stageResponses.push(await response.clone().json());
      }
      return response;
    } finally {
      installBrowserRegistry(browserAssets);
    }
  });

  try {
    expect(isAssetId(ferry.id)).toBe(false);
    const built = await createCampaignFromPrompt(input());
    expect(stageResponses[0]).toMatchObject({
      project: {
        entities: expect.arrayContaining([
          expect.objectContaining({
            geometry: { kind: "asset", assetId: ferry.id, detail: "refined" },
          }),
        ]),
      },
    });
    expect(built).toMatchObject({ status: "complete", calls: 2 });
    expect(
      head.entities.find(({ id }) => id === "ferry")?.geometry,
    ).toMatchObject({ assetId: ferry.id });
    expect(
      campaignLevelProject(head, "tower")?.entities.find(
        ({ id }) => id === "beacon",
      )?.geometry,
    ).toMatchObject({ assetId: beacon.id });

    const sharedModelId = "3D_saved_ferry_" + "x".repeat(65);
    head = projectSchema.parse({
      ...head,
      campaign: {
        ...head.campaign!,
        sharedModels: head.campaign!.sharedModels?.map((model) => ({
          ...model,
          id: sharedModelId,
        })),
      },
    });
    const edited = await editCampaignFromPrompt({
      ...input(),
      scope: { kind: "shared-asset", id: sharedModelId },
    });
    expect(edited).toMatchObject({
      status: "committed",
      calls: 1,
      affectedLevelIds: ["quay", "tower"],
    });
    expect(head.campaign?.sharedModels?.[0].id).toBe(sharedModelId);
    expect(
      campaignLevelProject(head, "tower")?.entities.find(
        ({ id }) => id === "ferry",
      )?.geometry,
    ).toMatchObject({ assetId: replacement.id });
    expect(stageResponses).toMatchObject([
      { catalogPlayback: registry([ferry]) },
      { catalogPlayback: registry([ferry, beacon]) },
      { catalogPlayback: registry([replacement]) },
    ]);
    expect(isAssetId(unused.id)).toBe(false);
    expect(catalogLookup).not.toHaveBeenCalled();
    expect(inference).toHaveBeenCalledTimes(3);
    expect(
      claim.mock.calls.map(([{ stage, levelIndex }]) => [stage, levelIndex]),
    ).toEqual([
      ["generate", 0],
      ["generate", 1],
      ["generate", 0],
    ]);
  } finally {
    const bundled = bundledPlaybackCatalog.assets.map(parsePlaybackAsset);
    installBrowserRegistry(bundled);
    installCatalogRelease({
      version: assetManifest.catalogVersion,
      assets: [],
      sources: [],
      searchIds: [],
    });
  }
});

function savedCampaign(includeTower = true, towerEntryScore = 2): Project {
  const entry = playableStage("lantern", 0, 2);
  const tower = playableStage("beacon", towerEntryScore, 3);
  return projectSchema.parse({
    ...base,
    ...entry.scene,
    revision: base.revision + 2,
    campaign: {
      plan,
      manifest: toCampaignManifest(plan),
      entryVerification: entry.verification,
      levels: includeTower ? [{ id: "tower", revision: 2, ...tower }] : [],
    },
  });
}

function partialCampaign(status: "partial" | "building" = "partial") {
  const project = savedCampaign(false);
  project.campaign!.status = status;
  return project;
}

function resumedScene(handle: object, baseProject = partialCampaign()) {
  return {
    action: "generate",
    handle,
    key,
    project: {
      ...base,
      revision: baseProject.revision,
      title: "Lantern Tower",
    },
    baseProject,
    prompt,
    plan: baseProject.campaign!.plan,
    coordinate: { stage: "generate", levelIndex: 1 },
  };
}

const threeLevelPlan: CampaignPlan = {
  ...plan,
  levels: [
    ...plan.levels,
    {
      id: "bell",
      label: "Last Bell",
      controller: "continuous",
      entry: "Start inside the bell tower.",
      objectives: [{ id: "ring", description: "Ring the final bell." }],
      dependsOn: ["tower"],
      sharedAssetIds: [],
    },
  ],
  transitions: [
    ...plan.transitions,
    { id: "upper-stair", fromLevelId: "tower", toLevelId: "bell" },
  ],
  finishLevelIds: ["bell"],
};

function routeWithSharedModel() {
  const prefix = savedCampaign();
  const [tower] = prefix.campaign!.levels;
  const bell = playableStage("last-bell", 5, 4);
  const prop = (id: string) => ({ ...prefix.entities[0], id, label: id });
  const source = { levelId: "quay", entityId: "source-prop" };
  const alternative = { levelId: "quay", entityId: "spare-prop" };
  const towerInstance = { levelId: "tower", entityId: "tower-prop" };
  const bellInstance = { levelId: "bell", entityId: "bell-prop" };
  prefix.entities.push(prop(source.entityId), prop(alternative.entityId));
  tower.scene.entities.push(prop(towerInstance.entityId));
  const campaign = {
    ...prefix.campaign!,
    plan: threeLevelPlan,
    manifest: toCampaignManifest(threeLevelPlan),
    status: "partial" as const,
    sharedModels: [{ id: "ferry", source, instances: [towerInstance] }],
  };
  const saved = projectSchema.parse({ ...prefix, campaign });
  return {
    saved,
    alternative,
    completed: projectSchema.parse({
      ...saved,
      revision: saved.revision + 1,
      campaign: {
        ...campaign,
        levels: [
          tower,
          {
            id: "bell",
            revision: saved.revision + 1,
            verification: bell.verification,
            scene: {
              ...bell.scene,
              entities: [...bell.scene.entities, prop(bellInstance.entityId)],
            },
          },
        ],
        sharedModels: [
          { id: "ferry", source, instances: [towerInstance, bellInstance] },
        ],
      },
    }),
  };
}

it.each(["partial", "building"] as const)(
  "admits a saved %s prefix and binds one stable fingerprint per intent",
  async (status) => {
    const saved = partialCampaign(status);
    const { handle, cookie } = await start(saved, resumeIntent);
    const digest = await createCampaignResumeDigest(saved);
    expect(handle).toMatchObject({
      baseDigest: digest,
      baseRevision: saved.revision,
      requestFingerprint: expect.stringMatching(/^a1[0-9a-f]{62}$/),
    });
    const replay = await post(
      startRequest(saved, resumeIntent.toUpperCase()),
      cookie,
    );
    expect(await replay.json()).toMatchObject({ handle });
    const retry = await post(startRequest(saved, retryIntent), cookie);
    expect((await retry.json()).handle.requestFingerprint).not.toEqual(
      handle.requestFingerprint,
    );
    const changedPrompt = await post(
      {
        ...startRequest(saved, resumeIntent),
        prompt: "Build a lantern game with a lighthouse.",
      },
      cookie,
    );
    expect((await changedPrompt.json()).handle.requestFingerprint).not.toEqual(
      handle.requestFingerprint,
    );
    expect(claim).not.toHaveBeenCalled();
    expect(inference).not.toHaveBeenCalled();
  },
);

it("declines invalid, complete, verified, and discontinuous resume bases before ledger admission", async () => {
  const saved = partialCampaign();
  const verified = partialCampaign();
  verified.campaign!.status = "verified";
  const missingEntry = partialCampaign();
  delete missingEntry.campaign!.entryVerification;
  const complete = savedCampaign();
  complete.campaign!.status = "partial";
  const { completed } = routeWithSharedModel();
  const gap = projectSchema.parse({
    ...completed,
    campaign: {
      ...completed.campaign!,
      levels: completed.campaign!.levels.slice(1),
      sharedModels: undefined,
    },
  });
  const noNestedProof = routeWithSharedModel().saved;
  delete noNestedProof.campaign!.levels[0].verification;
  for (const project of [
    base,
    verified,
    missingEntry,
    complete,
    gap,
    noNestedProof,
  ]) {
    expect((await post(startRequest(project, resumeIntent))).status).toBe(422);
  }
  expect((await post(startRequest(saved, "retry"))).status).toBe(400);
  expect(
    (await post({ ...startRequest(saved, resumeIntent), scope: "level:quay" }))
      .status,
  ).toBe(400);
  expect(startRun).not.toHaveBeenCalled();
  expect(inference).not.toHaveBeenCalled();
});

it("charges a resume generation only for a missing level under the pinned plan and base", async () => {
  const saved = partialCampaign();
  const { handle, authority, cookie } = await start(saved, resumeIntent);
  const request = resumedScene(handle, saved);
  for (const override of [
    { capturePlan: true },
    { scope: { kind: "level", id: "tower" } },
    { selected: "lantern" },
    { project: saved },
    { baseProject: undefined },
    { baseProject: { ...saved, revision: saved.revision + 1 } },
    {
      baseProject: {
        ...saved,
        environment: { ...saved.environment, sky: "#ffaaaa" },
      },
    },
    { plan: threeLevelPlan },
    { plan: undefined },
    { coordinate: { stage: "generate", levelIndex: 0 } },
    { coordinate: { stage: "generate", levelIndex: 2 } },
  ]) {
    expect(
      (await post({ ...request, ...override }, cookie)).status,
    ).toBeGreaterThanOrEqual(400);
  }
  expect(claim).not.toHaveBeenCalled();
  expect(inference).not.toHaveBeenCalled();

  inference.mockResolvedValueOnce(
    providerResponse([
      { type: "set_environment", sky: "#aaccff" },
      { type: "commit_revision", message: "The tower is ready." },
    ]),
  );
  const response = await post(request, cookie);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ project: { id: saved.id } });
  expect(claim).toHaveBeenCalledExactlyOnceWith({
    ...authority,
    ...request.coordinate,
    signal: expect.any(AbortSignal),
  });
  expect(inference).toHaveBeenCalledOnce();
  expect(complete).toHaveBeenCalledExactlyOnceWith({
    ...authority,
    claimToken,
  });
});

it("pins saved generated geometry needed for proof playback before claiming inference", async () => {
  const saved = partialCampaign();
  saved.entities.push({
    ...saved.entities[0],
    id: "saved-platform",
    geometry: {
      kind: "generated",
      collision: "platform",
      detail: "refined",
      job: {
        backend: "browser-manifold",
        recipe: {
          version: 1,
          revision: 0,
          output: "body",
          nodes: [{ id: "body", kind: "box", size: [1, 1, 1] }],
        },
      },
      model: {
        version: 1,
        sha256: "a".repeat(64),
        bytes: 1024,
        source: "browser-manifold",
        kernelVersion: "test",
        bounds: { min: [-1, -1, -1], max: [1, 1, 1] },
        createdAt: "2026-09-13T00:00:00.000Z",
      },
    },
  });
  const { handle, cookie } = await start(saved, resumeIntent);
  const changed = structuredClone(saved);
  const geometry = changed.entities[1].geometry;
  if (geometry?.kind !== "generated" || !geometry.model)
    throw Error("Expected a saved generated platform.");
  geometry.model.bounds.max[1] = 2;
  expect((await createSceneBinding(changed)).digest).toBe(
    (await createSceneBinding(saved)).digest,
  );
  const response = await post(
    { ...resumedScene(handle, saved), baseProject: changed },
    cookie,
  );
  expect(response.status).toBe(409);
  expect(claim).not.toHaveBeenCalled();
  expect(inference).not.toHaveBeenCalled();
});

it("only finishes a verified continuation and preserves every saved stage, proof, and shared binding", async () => {
  const { saved, alternative, completed } = routeWithSharedModel();
  const { handle, authority, cookie } = await start(saved, resumeIntent);
  const finish = (project = completed, extra = {}) =>
    post(
      { action: "finish", handle, project, baseProject: saved, ...extra },
      cookie,
      undefined,
      { [CATALOG_PLAYBACK_STREAM_HEADER]: "1" },
    );
  expect((await finish(completed, { followUp: true })).status).toBe(409);
  expect((await finish(completed, { baseProject: undefined })).status).toBe(
    409,
  );
  for (const alter of [
    (candidate: Project) => {
      candidate.environment.sky = "#ffaacc";
    },
    (candidate: Project) => {
      candidate.campaign!.entryVerification!.cases[0].id = "alternate";
    },
    (candidate: Project) => {
      candidate.campaign!.levels[0].revision += 1;
    },
    (candidate: Project) => {
      candidate.campaign!.levels[0].verification!.cases[0].id = "alternate";
    },
    (candidate: Project) => {
      candidate.campaign!.plan!.levels[0].entry = "Use a new entry plan.";
    },
    (candidate: Project) => {
      candidate.campaign!.sharedModels![0].source = alternative;
    },
    (candidate: Project) => {
      candidate.campaign!.sharedModels![0].instances.shift();
    },
    (candidate: Project) => {
      candidate.campaign!.sharedModels![0].instances.push(alternative);
    },
  ]) {
    const candidate = structuredClone(completed);
    alter(candidate);
    expect((await finish(candidate)).status).toBe(409);
  }
  const incomplete = await finish(saved);
  expect(await incomplete.json()).toMatchObject({
    status: "partial",
    witness: expect.any(String),
  });
  const unplayable = structuredClone(completed);
  unplayable.campaign!.levels[1].scene.game = gameProgramSchema.parse(
    playableStage("last-bell", 3, 4).scene.game,
  );
  expect(await (await finish(unplayable)).json()).toMatchObject({
    status: "partial",
    witness: expect.any(String),
  });
  expect(finishRun).not.toHaveBeenCalled();

  const verified = await finish(completed);
  expect(verified.status).toBe(200);
  expect(await verified.json()).toEqual({ status: "verified" });
  expect(finishRun).toHaveBeenCalledExactlyOnceWith({
    ...authority,
    followUp: false,
    resumeLevelIndices: [2],
  });
  expect(inference).not.toHaveBeenCalled();
});

it("requires the starting proof and the complete played route before finishing", async () => {
  const { handle, authority, cookie } = await start();
  const finish = (project: Project, extra = {}) =>
    post({ action: "finish", handle, project, ...extra }, cookie);

  const missingEntry = savedCampaign();
  delete missingEntry.campaign!.entryVerification;
  expect((await finish(missingEntry)).status).toBe(422);

  for (const unverified of [savedCampaign(false), savedCampaign(true, 1)]) {
    const response = await finish(unverified);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "partial",
      witness: expect.any(String),
    });
  }
  expect(finishRun).not.toHaveBeenCalled();

  const response = await finish(savedCampaign());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "verified" });
  expect(finishRun).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining(authority),
  );
  expect(claim).not.toHaveBeenCalled();
  expect(inference).not.toHaveBeenCalled();
});

it("does not let a new campaign request the one-stage follow-up budget when finishing", async () => {
  const { handle, cookie } = await start();
  await post(
    { action: "finish", handle, project: savedCampaign(), followUp: true },
    cookie,
  );
  expect(finishRun.mock.calls.map(([input]) => input.followUp)).not.toContain(
    true,
  );
});

it("runs a free multi-level campaign on the configured OpenAI free model and enforces trial limits", async () => {
  vi.stubEnv("FREE_GENERATION_PROVIDER", "openai");
  vi.stubEnv("OPENAI_API_KEY", key);
  vi.mocked(trialProviderAvailable).mockResolvedValue(true);
  vi.mocked(requireTrialProvider).mockReturnValue({
    provider: "openai",
    model: openaiModel,
    key,
  });
  vi.mocked(trialAllowance).mockResolvedValue({
    remaining: 12,
    capacity: false,
  });
  vi.mocked(claimTrial).mockResolvedValue(11);
  vi.mocked(refundTrial).mockClear();
  vi.mocked(releaseExpiredFreeAuthoringRuns).mockClear();

  const started = await post({
    action: "start",
    provider: "free",
    project: base,
    prompt,
  });
  expect(started.status).toBe(200);
  const cookie = started.headers.get("set-cookie")?.split(";")[0];
  expect(cookie).toBeTruthy();
  const startedJson = await started.json();
  expect(startedJson.handle).toMatchObject({
    provider: "free",
    model: openaiModel,
    projectId: base.id,
  });
  expect(startRun).toHaveBeenCalledWith(
    expect.objectContaining({ provider: "openai", model: openaiModel }),
  );

  const generated = await post(
    {
      action: "generate",
      provider: "free",
      handle: startedJson.handle,
      project: base,
      prompt,
      coordinate: { stage: "generate", levelIndex: 0 },
      capturePlan: true,
    },
    cookie,
  );
  expect(generated.status).toBe(200);
  expect(generated.headers.get("x-orbsie-trial-remaining")).toBe("11");
  expect(claimTrial).toHaveBeenCalledTimes(1);
  expect(inference).toHaveBeenCalledTimes(1);

  vi.mocked(trialAllowance).mockResolvedValueOnce({
    remaining: 0,
    capacity: false,
  });
  const exhausted = await post(
    {
      action: "start",
      provider: "free",
      project: base,
      prompt,
    },
    cookie,
  );
  expect(exhausted.status).toBe(429);
  expect(await exhausted.json()).toMatchObject({
    code: "FREE_LIMIT_REACHED",
    remaining: 0,
  });

  vi.mocked(trialProviderAvailable).mockResolvedValueOnce(false);
  const unavailable = await post(
    {
      action: "start",
      provider: "free",
      project: base,
      prompt,
    },
    cookie,
  );
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toMatchObject({
    code: "FREE_PROVIDER_UNAVAILABLE",
  });
  expect(TrialExhausted).toBeDefined();

  // Neither a personal cap nor a full pool tries to release reservations.
  expect(releaseExpiredFreeAuthoringRuns).not.toHaveBeenCalled();

  // Only the shared pool is empty: the visitor still has prompts.
  vi.mocked(trialAllowance).mockResolvedValueOnce({
    remaining: 0,
    capacity: true,
  });
  const capacity = await post(
    { action: "start", provider: "free", project: base, prompt },
    cookie,
  );
  expect(capacity.status).toBe(429);
  const capacityJson = await capacity.json();
  expect(capacityJson).toMatchObject({
    code: "FREE_POOL_AT_CAPACITY",
    remaining: 0,
    resetAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/),
  });
  expect(capacityJson.error).toMatch(/at capacity/);
  // Nothing expired to return, so the allowance is not read again.
  expect(releaseExpiredFreeAuthoringRuns).toHaveBeenCalledOnce();

  // A pool full only of expired, unused reservations reopens at the start.
  vi.mocked(releaseExpiredFreeAuthoringRuns).mockResolvedValueOnce(3);
  vi.mocked(trialAllowance)
    .mockResolvedValueOnce({ remaining: 0, capacity: true })
    .mockResolvedValueOnce({ remaining: 3, capacity: false });
  const reopened = await post(
    { action: "start", provider: "free", project: base, prompt },
    cookie,
  );
  expect(reopened.status).toBe(200);
  expect(releaseExpiredFreeAuthoringRuns).toHaveBeenCalledTimes(2);

  // The shared pool runs out mid-campaign, at a stage's own claim.
  const inferenceCalls = inference.mock.calls.length;
  vi.mocked(claimTrial).mockRejectedValueOnce(
    new FreePoolAtCapacity("2030-01-02T00:00:00.000Z"),
  );
  const midCampaign = await post(
    {
      action: "generate",
      provider: "free",
      handle: startedJson.handle,
      project: base,
      prompt,
      coordinate: { stage: "generate", levelIndex: 0 },
      capturePlan: true,
    },
    cookie,
  );
  expect(midCampaign.status).toBe(429);
  expect(await midCampaign.json()).toMatchObject({
    code: "FREE_POOL_AT_CAPACITY",
    remaining: 0,
    resetAt: "2030-01-02T00:00:00.000Z",
  });
  expect(inference).toHaveBeenCalledTimes(inferenceCalls);

  // A personal daily cap keeps its own code and still says when it resets.
  vi.mocked(claimTrial).mockRejectedValueOnce(
    new TrialExhausted("Daily cap reached.", "2030-01-02T00:00:00.000Z"),
  );
  const daily = await post(
    {
      action: "generate",
      provider: "free",
      handle: startedJson.handle,
      project: base,
      prompt,
      coordinate: { stage: "generate", levelIndex: 0 },
      capturePlan: true,
    },
    cookie,
  );
  expect(daily.status).toBe(429);
  expect(await daily.json()).toMatchObject({
    code: "FREE_LIMIT_REACHED",
    resetAt: "2030-01-02T00:00:00.000Z",
  });
});
