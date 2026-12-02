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
import type { GameVerificationPlan } from "../src/lib/game-verification-plan";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import { createSceneBinding } from "../src/lib/scene-binding";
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
import { DEEPSEEK_FLASH_1017_MODEL } from "../src/lib/server/free-provider-config";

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
const app = "https://orbsie.test";
const model = DEEPSEEK_FLASH_1017_MODEL;
const key = "synthetic-provider-key";
const prompt = "Build a two-stage lantern delivery game.";
const runId = "11111111-1111-4111-8111-111111111111";
const claimToken = "22222222-2222-4222-8222-222222222222";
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
      url === "https://openrouter.ai/api/v1/chat/completions" &&
      init?.method === "POST"
    )
      return inference(init);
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

function post(body: object, cookie?: string, signal?: AbortSignal) {
  return POST(
    new Request(`${app}/api/generate/campaign`, {
      method: "POST",
      headers: {
        origin: app,
        "Content-Type": "application/json",
        ...(cookie && { cookie }),
      },
      body: JSON.stringify(body),
      signal,
    }),
  );
}

async function start() {
  const response = await post({
    action: "start",
    model,
    key,
    prompt: `  ${prompt}  `,
    project: base,
  });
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
  const response = await post({ action: "cancel", handle }, cookie);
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
