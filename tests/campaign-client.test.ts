import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetId } from "../src/lib/asset-catalog";
import { isAssetId } from "../src/lib/asset-playback-catalog";
import {
  createCampaignFromPrompt,
  editCampaignFromPrompt,
  resumeCampaignFromProject,
  type CampaignClientInput,
} from "../src/lib/campaign-client";
import {
  compileCampaignPlan,
  type CampaignPlan,
} from "../src/lib/campaign-authoring-plan";
import {
  CampaignPlayback,
  playableCampaign,
} from "../src/lib/campaign-playback";
import { verifyCampaignRoute } from "../src/lib/campaign-verification";
import {
  activeCampaignEditView,
  campaignLevelProject,
  readCampaignEditSelection,
  rememberCampaignEditSelection,
  renderedProject,
  type CampaignEditSelection,
} from "../src/lib/campaign-world";
import type { GeneratedModelMetadata } from "../src/lib/generated-models";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";

const models = vi.hoisted(() => ({ read: vi.fn(), build: vi.fn() }));
vi.mock("../src/lib/generated-models", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/generated-models")>()),
  readGeneratedModel: models.read,
}));
vi.mock("../src/lib/browser-modeling-connection", () => ({
  buildBrowserModel: models.build,
}));

const plan = compileCampaignPlan({
  version: 1,
  startLevelId: "dock",
  levels: ["dock", "mill"].map((id, index) => ({
    id,
    label: index ? "Windmill" : "Dock",
    controller: "grid",
    entry: "Start at the entry sign.",
    objectives: [{ id: "exit", description: "Deliver the pass to the exit." }],
    dependsOn: index ? ["dock"] : [],
    sharedAssetIds: ["sign"],
  })),
  transitions: [{ id: "ferry", fromLevelId: "dock", toLevelId: "mill" }],
  finishLevelIds: ["mill"],
  carry: { score: false, moduleIds: ["bag"] },
  sharedAssets: [
    {
      id: "sign",
      label: "Carved sign",
      description: "Editable original entry sign",
      priority: "hero",
      source: "editable",
    },
  ],
});

const recipe = {
  version: 1,
  revision: 0,
  output: "body",
  nodes: [{ id: "body", kind: "box", size: [1, 1, 1] }],
};
const metadata: GeneratedModelMetadata = {
  version: 1,
  sha256: "a".repeat(64),
  source: "browser-manifold",
  bytes: 512,
  kernelVersion: "3.3.2",
  bounds: { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
  createdAt: "2026-12-01T00:00:00.000Z",
};

function shape(
  id: string,
  x: number,
  behavior: "collect" | "portal" | "static",
) {
  return {
    id,
    label: id.toUpperCase(),
    stage: "ready",
    position: [x, 0.42, 0],
    scale: [0.48, 0.48, 0.48],
    color: "#70ac7c",
    geometry: { kind: "rock", detail: "refined" },
    behavior: { type: behavior },
  };
}

function stage(
  draft: Project,
  levelIndex: number,
  needed = 1,
  startingScore?: number,
) {
  const isFirst = levelIndex === 0;
  const sign = draft.entities.find(({ id }) => id === "sign");
  const entities = [
    {
      ...shape("sign", 10, "static"),
      ...(sign
        ? {
            ...sign,
            scale: [1.4, 1.4, 1.4],
            position: [10, 0.42, 0],
          }
        : {
            geometry: {
              kind: "generated",
              detail: "refined",
              job: { backend: "browser-manifold", recipe },
              model: metadata,
            },
          }),
    },
    ...(isFirst ? [shape("pass", 1.5, "collect")] : []),
    shape("exit", isFirst ? 3 : 1.5, "portal"),
  ];
  const project = projectSchema.parse({
    ...draft,
    revision: draft.revision + 7,
    entities,
    game: {
      spawn: [0, 0.42, 0],
      controller: {
        type: "grid",
        cellSize: 1.5,
        stepSeconds: 0.2,
        repeat: "hold",
      },
      variables: [],
      modules: [
        {
          type: "inventory",
          id: "bag",
          version: 1,
          items: [{ id: "pass", initial: 0, capacity: 3 }],
        },
      ],
      rules: [
        ...(isFirst
          ? [
              {
                id: "collectPass",
                trigger: { type: "collect", entityId: "pass" },
                actions: [
                  {
                    type: "inventory_change",
                    moduleId: "bag",
                    itemId: "pass",
                    amount: 1,
                  },
                ],
              },
            ]
          : []),
        {
          id: "finish",
          trigger: { type: "collision", entityId: "exit" },
          conditions: [
            {
              operand: { type: "inventory", moduleId: "bag", itemId: "pass" },
              comparison: "gte",
              value: needed,
            },
            ...(startingScore === undefined
              ? []
              : [
                  {
                    operand: { type: "score" },
                    comparison: "eq",
                    value: startingScore,
                  },
                ]),
          ],
          actions: [
            ...(startingScore === undefined
              ? []
              : [{ type: "add_score", amount: 3 }]),
            { type: "win" },
          ],
        },
      ],
    },
  });
  return {
    project,
    verification: {
      version: 1,
      cases: [
        {
          id: "finish",
          gridRoute: { targets: isFirst ? ["pass", "exit"] : ["exit"] },
          checks: [
            { type: "input-response" },
            ...(isFirst
              ? [{ type: "collect-after-input", entityId: "pass" }]
              : []),
            { type: "outcome", outcome: "won" },
            ...(startingScore === undefined
              ? []
              : [
                  { type: "score", comparison: "eq", value: startingScore + 3 },
                ]),
            { type: "restart" },
          ],
        },
      ],
    },
    bakeColors: isFirst ? { sign: "#ffffff" } : {},
  };
}

type StageRequest = {
  action: "generate";
  project: Project;
  prompt: string;
  coordinate: { stage: string; levelIndex: number; repairAttempt?: number };
  capturePlan?: boolean;
  selected?: string;
  baseProject?: Project;
  scope?: { kind: string; id: string };
  plan?: CampaignPlan;
};
type CampaignHandle = {
  runId: string;
  projectId: string;
  model: string;
  baseRevision: number;
  baseDigest: string;
  requestFingerprint: string;
};
type StartRequest = {
  action: "start";
  project: Project;
  scope?: string;
  resume?: string;
};
type CancelRequest = { action: "cancel"; handle: CampaignHandle };
type Request =
  | StageRequest
  | StartRequest
  | {
      action: "finish";
      project: Project;
      followUp: boolean;
      baseProject?: Project;
    }
  | CancelRequest;

function fixtureHandle(project: Project, prefix: string): CampaignHandle {
  return {
    runId: crypto.randomUUID(),
    projectId: project.id,
    model: "deepseek/test-model",
    baseRevision: project.revision,
    baseDigest: "a".repeat(64),
    requestFingerprint: prefix + "b".repeat(62),
  };
}

const activeRunKey = "orbsie.campaign.active.v1.dock-world";

function campaignTab() {
  const values = new Map<string, string>();
  const page = Object.assign(new EventTarget(), {
    sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  vi.stubGlobal("window", page);
  return { page, values };
}

function savedAdmission(project: Project) {
  return {
    handle: fixtureHandle(project, "a1"),
    purpose: "resume",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

function fixture() {
  let head = { ...blankProject(), id: "dock-world", revision: 10 };
  const events: string[] = [];
  const controller = new AbortController();
  const connection = { model: "deepseek/test-model", key: "fixture-api-key" };
  const getProject = () => head;
  const commit = vi.fn<CampaignClientInput["commit"]>((request) => {
    request.signal.throwIfAborted();
    expect(head.revision).toBe(request.expectedRevision);
    expect(request.project.revision).toBe(request.expectedRevision + 1);
    head = request.project;
    events.push(`save:${head.campaign?.status}`);
    return true;
  });
  const stageCommitted = vi.fn<
    NonNullable<CampaignClientInput["stageCommitted"]>
  >((event) => {
    expect(head.revision).toBe(event.revision);
    events.push(`shown:${event.levelId}`);
  });
  const requests: Request[] = [];
  let calls = 10;
  let start: (body: StartRequest) => Response | undefined = () => undefined;
  let cancel: (body: CancelRequest, options: RequestInit) => Response = () =>
    Response.json({ status: "cancelled" });
  let finish: () => unknown = () => ({ status: "verified" });
  let generate: (body: StageRequest) => unknown = (body) => ({
    ...stage(body.project, body.coordinate.levelIndex),
    ...(body.capturePlan && { plan }),
  });
  const contact = vi.fn(async (url: string, options: RequestInit) => {
    expect(url).toBe("/api/generate/campaign");
    expect(options.credentials).toBe("same-origin");
    const body: Request = JSON.parse(String(options.body));
    requests.push(body);
    events.push(
      body.action === "generate"
        ? `${body.coordinate.stage}:${body.coordinate.levelIndex}`
        : body.action,
    );
    switch (body.action) {
      case "start":
        return (
          start(body) ??
          Response.json({
            handle: fixtureHandle(
              body.project,
              body.resume ? "a1" : body.scope ? "e1" : "c1",
            ),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            remainingCalls: calls,
          })
        );
      case "generate": {
        const result = await generate(body);
        return result instanceof Response ? result : Response.json(result);
      }
      case "finish":
        return Response.json(finish());
      case "cancel":
        return cancel(body, options);
    }
  });
  vi.stubGlobal("fetch", contact);
  const input = (): CampaignClientInput => ({
    project: head,
    prompt: "Make a two-level dock and windmill game that carries a pass.",
    connection,
    signal: controller.signal,
    getProject,
    commit,
    stageCommitted,
  });
  return {
    input,
    events,
    requests,
    controller,
    getProject,
    commit,
    stageCommitted,
    setStart: (next: typeof start) => {
      start = next;
    },
    setCancel: (next: typeof cancel) => {
      cancel = next;
    },
    setGenerate: (next: typeof generate) => {
      generate = next;
    },
    setFinish: (next: typeof finish) => {
      finish = next;
    },
    setCalls: (max: number) => {
      calls = max;
    },
    advanceHead: () => {
      head = { ...head, revision: head.revision + 100 };
    },
    replaceHead: (project: Project) => {
      head = project;
    },
  };
}

function withExplicitSharedBinding(
  project: Project,
  keepPlanIds: boolean,
  sharedModelId = "sign",
) {
  const campaign = project.campaign!;
  const [mill] = campaign.levels;
  const instance = {
    ...shape("gate-marker", 10, "static"),
    label: "Borrowed marker",
    scale: [0.8, 0.7, 0.8],
    geometry: { kind: "mushroom", detail: "refined", tint: "#453369" },
  };
  const keepUnbound = ({ id }: { id: string }) => keepPlanIds || id !== "sign";
  return projectSchema.parse({
    ...project,
    entities: [...project.entities.filter(keepUnbound), instance],
    campaign: {
      ...campaign,
      levels: [
        {
          ...mill,
          scene: {
            ...mill.scene,
            entities: mill.scene.entities
              .filter(keepUnbound)
              .map((entity) =>
                entity.id === "exit" && keepPlanIds
                  ? { ...entity, assetPolicy: "new-only" }
                  : entity,
              ),
          },
        },
      ],
      sharedModels: [
        {
          id: sharedModelId,
          source: { levelId: "mill", entityId: "exit" },
          instances: [{ levelId: "dock", entityId: "gate-marker" }],
        },
      ],
    },
  });
}

const longPlan = compileCampaignPlan({
  ...plan,
  levels: [
    ...plan.levels,
    { ...plan.levels[1], id: "garden", label: "Garden", dependsOn: ["mill"] },
    { ...plan.levels[1], id: "tower", label: "Tower", dependsOn: ["garden"] },
  ],
  transitions: [
    ...plan.transitions,
    { id: "gardenGate", fromLevelId: "mill", toLevelId: "garden" },
    { id: "towerGate", fromLevelId: "garden", toLevelId: "tower" },
  ],
  finishLevelIds: ["tower"],
  carry: { ...plan.carry, score: true },
});

function longStage(body: StageRequest) {
  const index = body.coordinate.levelIndex;
  return {
    ...stage(body.project, index, 1, index * 3),
    ...(body.capturePlan && { plan: longPlan }),
  };
}

async function savedPrefix() {
  const run = fixture();
  run.setGenerate(longStage);
  run.setCalls(2);
  await expect(createCampaignFromPrompt(run.input())).resolves.toMatchObject({
    status: "partial",
    calls: 2,
    stages: [{ levelId: "dock" }, { levelId: "mill" }],
  });
  run.setCalls(10);
  run.requests.length = 0;
  run.events.length = 0;
  run.commit.mockClear();
  run.stageCommitted.mockClear();
  models.build.mockClear();
  return run;
}

function campaignWire(project: Project) {
  return JSON.parse(JSON.stringify(project)) as Project;
}

beforeEach(() => {
  const local = new Map<string, GeneratedModelMetadata>();
  models.read.mockReset().mockImplementation(async (hash: string) => {
    const stored = local.get(hash);
    if (!stored) throw new Error("Missing model.");
    return { metadata: stored };
  });
  models.build.mockReset().mockImplementation(async () => {
    local.set(metadata.sha256, metadata);
    return metadata;
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("saved campaign continuation", () => {
  it("fences a previous admission left active by a reload before requesting a new allowance", async () => {
    const run = await savedPrefix();
    const prior = run.getProject();
    const { values } = campaignTab();
    const handle = fixtureHandle(
      { ...prior, revision: prior.revision - 2 },
      "c1",
    );
    values.set(
      activeRunKey,
      JSON.stringify({
        handle,
        purpose: "create",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }),
    );
    let oldRunIsActive = true;
    run.setStart(() =>
      oldRunIsActive
        ? Response.json(
            { error: "This project already has a campaign build allowance." },
            { status: 409 },
          )
        : undefined,
    );
    run.setCancel((request) => {
      expect(request.handle).toEqual(handle);
      oldRunIsActive = false;
      return Response.json({ status: "cancelled" });
    });

    await expect(resumeCampaignFromProject(run.input())).resolves.toMatchObject(
      { status: "complete", calls: 2 },
    );
    expect(run.events.slice(0, 3)).toEqual(["cancel", "start", "generate:2"]);
    expect(values.has(activeRunKey)).toBe(false);
    expect(run.getProject().campaign?.levels[0]).toBe(
      prior.campaign?.levels[0],
    );
  });

  it("keeps the provider key out of storage and fences an overlapping resume through pagehide", async () => {
    const run = await savedPrefix();
    const prior = run.getProject();
    const { page, values } = campaignTab();
    const generating = Promise.withResolvers<void>();
    const releaseStage = Promise.withResolvers<void>();
    run.setGenerate(async (body) => {
      generating.resolve();
      await releaseStage.promise;
      return longStage(body);
    });
    const building = resumeCampaignFromProject(run.input());
    await generating.promise;
    const record = JSON.parse(values.get(activeRunKey)!);
    expect(record).toMatchObject({
      purpose: "resume",
      handle: { projectId: prior.id, baseRevision: prior.revision },
    });
    expect(values.get(activeRunKey)).not.toContain(run.input().connection.key);

    await expect(resumeCampaignFromProject(run.input())).resolves.toMatchObject(
      {
        status: "failed",
        calls: 0,
        failure: { reason: "active-run" },
      },
    );
    expect(run.events).toEqual(["start", "generate:2"]);
    run.setCancel((request, options) => {
      expect(request).toEqual({ action: "cancel", handle: record.handle });
      expect(options.keepalive).toBe(true);
      return Response.json({ status: "cancelled" });
    });
    page.dispatchEvent(new Event("pagehide"));
    run.controller.abort();
    releaseStage.resolve();
    await expect(building).resolves.toMatchObject({ status: "cancelled" });
    expect(run.events).toEqual(["start", "generate:2", "cancel"]);
    expect(values.has(activeRunKey)).toBe(false);
    expect(run.getProject()).toBe(prior);
  });

  it("keeps the remembered run and makes no new start when cleanup is unconfirmed", async () => {
    const run = await savedPrefix();
    const prior = run.getProject();
    const { values } = campaignTab();
    const record = JSON.stringify(savedAdmission(prior));
    values.set(activeRunKey, record);
    run.setCancel(() =>
      Response.json(
        { error: "The run belongs to another project." },
        { status: 409 },
      ),
    );

    await expect(resumeCampaignFromProject(run.input())).resolves.toMatchObject(
      {
        status: "failed",
        calls: 0,
        failure: { reason: "active-run" },
      },
    );
    expect(run.events).toEqual(["cancel"]);
    expect(values.get(activeRunKey)).toBe(record);
    expect(run.commit).not.toHaveBeenCalled();
    expect(run.getProject()).toBe(prior);
  });

  it.each(["Campaign run has already ended.", "Campaign run was not found."])(
    "proceeds after a terminal cancellation receipt: %s",
    async (error) => {
      const run = await savedPrefix();
      const { values } = campaignTab();
      values.set(
        activeRunKey,
        JSON.stringify(savedAdmission(run.getProject())),
      );
      run.setCancel(() => Response.json({ error }, { status: 409 }));

      await expect(
        resumeCampaignFromProject(run.input()),
      ).resolves.toMatchObject({ status: "complete", calls: 2 });
      expect(run.events.slice(0, 3)).toEqual(["cancel", "start", "generate:2"]);
      expect(values.has(activeRunKey)).toBe(false);
    },
  );

  it.each(["expired", "other project", "scoped edit", "future revision"])(
    "ignores an invalid remembered admission: %s",
    async (kind) => {
      const run = await savedPrefix();
      const { values } = campaignTab();
      const admission = savedAdmission(run.getProject());
      if (kind === "expired")
        admission.expiresAt = new Date(Date.now() - 1).toISOString();
      if (kind === "other project")
        admission.handle.projectId = "another-world";
      if (kind === "scoped edit")
        admission.handle.requestFingerprint = `e1${"b".repeat(62)}`;
      if (kind === "future revision") admission.handle.baseRevision++;
      values.set(activeRunKey, JSON.stringify(admission));

      await expect(
        resumeCampaignFromProject(run.input()),
      ).resolves.toMatchObject({ status: "complete", calls: 2 });
      expect(run.events.slice(0, 2)).toEqual(["start", "generate:2"]);
      expect(values.has(activeRunKey)).toBe(false);
    },
  );

  it("reports a previous build conflict for a plain start 409 without a receipt", async () => {
    const run = await savedPrefix();
    campaignTab();
    run.setStart(() => new Response(null, { status: 409 }));
    await expect(resumeCampaignFromProject(run.input())).resolves.toMatchObject(
      {
        status: "failed",
        calls: 0,
        failure: { reason: "active-run" },
      },
    );
    expect(run.events).toEqual(["start"]);
    expect(run.commit).not.toHaveBeenCalled();
  });

  it.each(["cancelled", "stale"] as const)(
    "does not start when an attempt becomes %s during old-run cleanup",
    async (status) => {
      const run = await savedPrefix();
      const prior = run.getProject();
      const { values } = campaignTab();
      values.set(activeRunKey, JSON.stringify(savedAdmission(prior)));
      const newer = JSON.stringify(savedAdmission(prior));
      run.setCancel(() => {
        values.set(activeRunKey, newer);
        if (status === "cancelled") run.controller.abort();
        else run.advanceHead();
        return Response.json({ status: "cancelled" });
      });

      await expect(
        resumeCampaignFromProject(run.input()),
      ).resolves.toMatchObject({ status, calls: 0 });
      expect(run.events).toEqual(["cancel"]);
      expect(values.get(activeRunKey)).toBe(newer);
      expect(run.commit).not.toHaveBeenCalled();
      expect(run.getProject().campaign).toBe(prior.campaign);
    },
  );

  it("replays score and inventory, adds only missing levels, and preserves an aliased binding", async () => {
    const run = await savedPrefix();
    const prior = withExplicitSharedBinding(run.getProject(), true);
    run.replaceHead(prior);
    const stageRequested = vi.fn();

    await expect(
      resumeCampaignFromProject({ ...run.input(), stageRequested }),
    ).resolves.toMatchObject({
      status: "complete",
      calls: 2,
      revision: prior.revision + 3,
      stages: [
        { levelId: "dock" },
        { levelId: "mill" },
        { levelId: "garden" },
        { levelId: "tower" },
      ],
    });
    expect(run.events).toEqual([
      "start",
      "generate:2",
      "save:building",
      "shown:garden",
      "generate:3",
      "save:building",
      "shown:tower",
      "finish",
      "save:verified",
    ]);
    expect(stageRequested.mock.calls.map(([level]) => level.id)).toEqual([
      "garden",
      "tower",
    ]);
    expect(models.build).not.toHaveBeenCalled();

    const [start, garden, tower, finish] = run.requests;
    expect(start).toMatchObject({
      action: "start",
      project: campaignWire(prior),
      resume: expect.stringMatching(/^[a-f0-9-]{36}$/),
    });
    expect(start).not.toHaveProperty("scope");
    for (const [request, score] of [
      [garden, 6],
      [tower, 9],
    ] as const) {
      expect(request).toMatchObject({
        action: "generate",
        baseProject: campaignWire(prior),
        plan: longPlan,
        project: { entities: [{ id: "sign", geometry: { kind: "rock" } }] },
      });
      expect(request).not.toHaveProperty("capturePlan");
      expect(request).not.toHaveProperty("scope");
      expect((request as StageRequest).prompt).toContain(
        `VERIFIED ENTRY STATE: {"score":${score},"modules":{"bag":{"type":"inventory","items":{"pass":1}}}}`,
      );
    }
    expect(finish).toMatchObject({
      action: "finish",
      followUp: false,
      baseProject: campaignWire(prior),
    });

    const completed = run.getProject();
    expect(completed.entities).toBe(prior.entities);
    expect(completed.game).toBe(prior.game);
    expect(completed.campaign?.entryVerification).toBe(
      prior.campaign?.entryVerification,
    );
    expect(completed.campaign?.levels[0]).toBe(prior.campaign?.levels[0]);
    expect(completed.campaign?.sharedModels).toEqual([
      {
        id: "sign",
        source: { levelId: "mill", entityId: "exit" },
        instances: [
          { levelId: "dock", entityId: "gate-marker" },
          { levelId: "garden", entityId: "sign" },
          { levelId: "tower", entityId: "sign" },
        ],
      },
    ]);
    expect(
      campaignLevelProject(completed, "dock")?.entities.find(
        ({ id }) => id === "gate-marker",
      ),
    ).toMatchObject({
      geometry: { kind: "rock", tint: "#453369" },
      scale: [0.8, 0.7, 0.8],
    });
    const campaign = completed.campaign!;
    await expect(
      verifyCampaignRoute(
        campaign.manifest,
        campaign.manifest.levels.map(({ id }) => ({
          levelId: id,
          project: campaignLevelProject(completed, id)!,
          verification:
            id === "dock"
              ? campaign.entryVerification!
              : campaign.levels.find((level) => level.id === id)!.verification!,
        })),
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({
      passed: true,
      run: {
        status: "completed",
        levelId: "tower",
        score: 12,
        modules: { bag: { items: { pass: 1 } } },
      },
    });
  });

  it("rejects a gapped prefix before requesting an allowance", async () => {
    const run = await savedPrefix();
    const saved = run.getProject();
    const campaign = saved.campaign!;
    const prior = {
      ...saved,
      campaign: {
        ...campaign,
        levels: [{ ...campaign.levels[0], id: "garden" }],
      },
    };
    run.replaceHead(prior);
    await expect(resumeCampaignFromProject(run.input())).resolves.toMatchObject(
      { status: "failed", calls: 0 },
    );
    expect(run.requests).toEqual([]);
    expect(run.commit).not.toHaveBeenCalled();
    expect(run.getProject()).toBe(prior);
  });

  it("rejects a saved level whose original proof fails with the earned entry state", async () => {
    const run = await savedPrefix();
    const saved = run.getProject();
    const campaign = saved.campaign!;
    const [mill] = campaign.levels;
    const failedGate = stage(campaignLevelProject(saved, "mill")!, 1, 2, 3);
    const prior = {
      ...saved,
      campaign: {
        ...campaign,
        levels: [
          { ...mill, scene: { ...mill.scene, game: failedGate.project.game! } },
        ],
      },
    };
    run.replaceHead(prior);
    await expect(resumeCampaignFromProject(run.input())).resolves.toMatchObject(
      {
        status: "failed",
        calls: 0,
        failure: {
          reason: "verification",
          verification: { phase: "level", levelId: "mill" },
        },
      },
    );
    expect(run.requests).toEqual([]);
    expect(run.commit).not.toHaveBeenCalled();
    expect(run.getProject()).toBe(prior);
  });

  it("requires the saved baked geometry before opening a run", async () => {
    const run = await savedPrefix();
    const prior = run.getProject();
    models.read.mockRejectedValue(new Error("Missing model."));
    await expect(resumeCampaignFromProject(run.input())).resolves.toMatchObject(
      {
        status: "failed",
        calls: 0,
        failure: {
          reason: "verification",
          verification: {
            levelId: "dock",
            witness: expect.stringContaining("missing"),
          },
        },
      },
    );
    expect(models.build).not.toHaveBeenCalled();
    expect(run.requests).toEqual([]);
    expect(run.commit).not.toHaveBeenCalled();
    expect(run.getProject()).toBe(prior);
  });

  it("resolves saved catalog references before replaying the prefix", async () => {
    const run = await savedPrefix();
    const saved = run.getProject();
    const id = "fixture.campaign.saved-lookup" as AssetId;
    const catalogAsset = {
      id,
      path: `/models/catalog/${"7".repeat(64)}.glb`,
      sizeBytes: 1024,
      sha256: "7".repeat(64),
      bounds: { min: [-1, 0, -1], max: [1, 2, 1] },
      tags: ["platform"],
    };
    const campaignFetch = fetch;
    vi.stubGlobal("fetch", (url: string, options: RequestInit) => {
      if (url !== "/api/catalog/playback") return campaignFetch(url, options);
      expect(JSON.parse(String(options.body))).toEqual({ assetIds: [id] });
      run.events.push("catalog");
      return Response.json({
        schemaVersion: "orbsie.asset-catalog/v1",
        assets: [catalogAsset],
      });
    });
    expect(isAssetId(id)).toBe(false);
    run.replaceHead({
      ...saved,
      entities: [
        ...saved.entities,
        {
          ...saved.entities[0],
          id: "catalog-prop",
          geometry: { kind: "asset", assetId: id, detail: "refined" },
          position: [20, 0.42, 0],
        },
      ],
    });
    await expect(resumeCampaignFromProject(run.input())).resolves.toMatchObject(
      { status: "complete", calls: 2 },
    );
    expect(run.events.slice(0, 3)).toEqual(["catalog", "start", "generate:2"]);
    expect(isAssetId(id)).toBe(true);
  });

  it.each(["cancelled", "stale"] as const)(
    "fences a %s attempt during saved proof replay",
    async (status) => {
      const run = await savedPrefix();
      const prior = run.getProject();
      models.read.mockImplementationOnce(async () => {
        if (status === "cancelled") run.controller.abort();
        else run.advanceHead();
        return { metadata };
      });
      await expect(
        resumeCampaignFromProject(run.input()),
      ).resolves.toMatchObject({ status, calls: 0 });
      expect(run.requests).toEqual([]);
      expect(run.commit).not.toHaveBeenCalled();
      expect(run.getProject().entities).toBe(prior.entities);
      expect(run.getProject().campaign).toBe(prior.campaign);
    },
  );

  it("stops a started continuation before any stage commit", async () => {
    const run = await savedPrefix();
    const prior = run.getProject();
    run.setGenerate((body) => {
      run.controller.abort();
      return longStage(body);
    });
    await expect(resumeCampaignFromProject(run.input())).resolves.toMatchObject(
      { status: "cancelled", calls: 1 },
    );
    expect(run.events).toEqual(["start", "generate:2", "cancel"]);
    expect(run.commit).not.toHaveBeenCalled();
    expect(run.getProject()).toBe(prior);
  });

  it("opens a fresh allowance only on an explicit retry and starts at the new saved prefix", async () => {
    const run = await savedPrefix();
    run.setCalls(1);
    await expect(resumeCampaignFromProject(run.input())).resolves.toMatchObject(
      { status: "partial", calls: 1, failure: { reason: "budget" } },
    );
    expect(run.events).toEqual([
      "start",
      "generate:2",
      "save:building",
      "shown:garden",
      "save:partial",
      "cancel",
    ]);
    const newBase = run.getProject();
    const priorStart = run.requests[0];
    run.events.length = 0;
    run.requests.length = 0;
    await expect(resumeCampaignFromProject(run.input())).resolves.toMatchObject(
      { status: "complete", calls: 1 },
    );
    expect(run.events).toEqual([
      "start",
      "generate:3",
      "save:building",
      "shown:tower",
      "finish",
      "save:verified",
    ]);
    expect(run.requests[0]).toMatchObject({
      action: "start",
      project: campaignWire(newBase),
    });
    expect(priorStart.action === "start" && priorStart.resume).not.toBe(
      run.requests[0].action === "start" && run.requests[0].resume,
    );
  });
});

describe("campaign browser authoring", () => {
  it("uses direct OpenAI on every campaign request with a provider-bound handle", async () => {
    const run = fixture();
    const input = run.input();
    const connection = {
      provider: "openai" as const,
      model: "gpt-6-sol",
      key: "synthetic-openai-campaign-key",
    };
    const handle = {
      ...fixtureHandle(input.project, "c1"),
      provider: connection.provider,
      model: connection.model,
    };
    run.setStart(() =>
      Response.json({
        handle,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        remainingCalls: 10,
      }),
    );
    expect(
      await createCampaignFromPrompt({ ...input, connection }),
    ).toMatchObject({ status: "complete" });
    expect(run.requests[0]).toMatchObject({ action: "start", ...connection });
    for (const request of run.requests.slice(1))
      expect(request).toMatchObject({ handle, provider: "openai" });
    expect(run.requests.at(-1)).toMatchObject({ action: "finish" });
    expect(run.requests.at(-1)).not.toHaveProperty("key");
  });

  it("rejects an OpenRouter campaign handle for direct OpenAI", async () => {
    const run = fixture();
    expect(
      await createCampaignFromPrompt({
        ...run.input(),
        connection: {
          provider: "openai",
          model: "gpt-6-astra",
          key: "synthetic-openai-campaign-key",
        },
      }),
    ).toMatchObject({ status: "failed", failure: { reason: "admission" } });
    expect(run.events).toEqual(["start"]);
    expect(run.commit).not.toHaveBeenCalled();
  });

  it("builds one stage per claim, persists the source mesh, and carries the earned pass", async () => {
    const run = fixture();
    const result = await createCampaignFromPrompt(run.input());
    expect(result).toMatchObject({
      status: "complete",
      calls: 2,
      revision: 13,
    });
    expect(run.events).toEqual([
      "start",
      "generate:0",
      "save:building",
      "shown:dock",
      "generate:1",
      "save:building",
      "shown:mill",
      "finish",
      "save:verified",
    ]);
    const later = run.requests[2];
    expect(later).toMatchObject({
      coordinate: { stage: "generate", levelIndex: 1 },
      project: {
        entities: [
          { id: "sign", geometry: { model: { sha256: metadata.sha256 } } },
        ],
      },
    });
    expect((later as StageRequest).prompt).toContain('"pass":1');
    expect(models.build).toHaveBeenCalledExactlyOnceWith(recipe, {
      color: "#ffffff",
      signal: expect.any(AbortSignal),
    });
    const head = run.getProject();
    expect(head.campaign?.sharedModels).toEqual([
      {
        id: "sign",
        source: { levelId: "dock", entityId: "sign" },
        instances: [{ levelId: "mill", entityId: "sign" }],
      },
    ]);
    expect(head.campaign?.levels[0].scene.entities[0].geometry).toBeUndefined();
    expect(campaignLevelProject(head, "mill")?.entities[0]).toMatchObject({
      id: "sign",
      scale: [1.4, 1.4, 1.4],
      geometry: head.entities[0].geometry,
    });
  });

  it("leaves verified stages playable after a later gate rejects the earned carry", async () => {
    const run = fixture();
    run.setGenerate((body) => ({
      ...stage(
        body.project,
        body.coordinate.levelIndex,
        body.capturePlan ? 1 : 2,
      ),
      ...(body.capturePlan && { plan }),
    }));
    const result = await createCampaignFromPrompt(run.input());
    expect(result).toMatchObject({
      status: "partial",
      calls: 3,
      revision: 12,
      failure: {
        reason: "verification",
        verification: { phase: "level", levelId: "mill" },
      },
    });
    expect(run.events).toEqual([
      "start",
      "generate:0",
      "save:building",
      "shown:dock",
      "generate:1",
      "repair:1",
      "save:partial",
      "cancel",
    ]);
    expect(
      run.requests.find(
        (request) =>
          request.action === "generate" &&
          request.coordinate.stage === "repair",
      ),
    ).toMatchObject({
      coordinate: { stage: "repair", levelIndex: 1, repairAttempt: 1 },
    });
    expect(run.getProject().campaign).toMatchObject({
      status: "partial",
      entryVerification: expect.any(Object),
      levels: [],
    });
  });

  const catalogAsset = {
    id: "fixture.campaign.late-model",
    path: `/models/catalog/${"6".repeat(64)}.glb`,
    sizeBytes: 1024,
    sha256: "6".repeat(64),
    bounds: { min: [-1, 0, -1], max: [1, 2, 1] },
    tags: ["platform"],
  };
  const otherCatalogId = "fixture.campaign.different-model";
  it.each([
    {
      name: "an unrelated model",
      assets: [{ ...catalogAsset, id: otherCatalogId }],
    },
    { name: "a missing model", assets: [] },
    { name: "a duplicate model", assets: [catalogAsset, catalogAsset] },
    {
      name: "an off-site path",
      assets: [{ ...catalogAsset, path: "https://example.test/model.glb" }],
    },
    {
      name: "unexpected provenance fields",
      assets: [{ ...catalogAsset, sourceId: "fixture" }],
    },
    { name: "too many records", assets: Array(161).fill(catalogAsset) },
  ])(
    "preserves the first playable stage after receiving $name",
    async ({ assets }) => {
      const run = fixture();
      run.setGenerate((body) => {
        const next = stage(body.project, body.coordinate.levelIndex);
        if (body.capturePlan) return { ...next, plan };
        return {
          ...next,
          project: {
            ...next.project,
            entities: [
              ...next.project.entities,
              {
                ...shape("late-prop", 20, "static"),
                geometry: {
                  kind: "asset",
                  assetId: catalogAsset.id,
                  detail: "refined",
                },
              },
            ],
          },
          catalogPlayback: { schemaVersion: "orbsie.asset-catalog/v1", assets },
        };
      });

      await expect(
        createCampaignFromPrompt(run.input()),
      ).resolves.toMatchObject({
        status: "partial",
        calls: 3,
        failure: { reason: "verification", verification: { levelId: "mill" } },
      });
      expect(run.events).toEqual([
        "start",
        "generate:0",
        "save:building",
        "shown:dock",
        "generate:1",
        "repair:1",
        "save:partial",
        "cancel",
      ]);
      const firstStage = run.commit.mock.calls[0][0].project;
      const head = run.getProject();
      expect(head.entities).toBe(firstStage.entities);
      expect(head.game).toBe(firstStage.game);
      expect(head.campaign?.entryVerification).toBe(
        firstStage.campaign?.entryVerification,
      );
      expect(head.campaign?.levels).toEqual([]);
      expect(isAssetId(catalogAsset.id)).toBe(false);
      expect(isAssetId(otherCatalogId)).toBe(false);
    },
  );

  it("accepts a legacy stage with a bundled catalog object", async () => {
    const run = fixture();
    const assetId = "kenney.nature.tree-default";
    expect(isAssetId(assetId)).toBe(true);
    run.setGenerate((body) => {
      const next = stage(body.project, body.coordinate.levelIndex);
      if (!body.capturePlan) return next;
      return {
        ...next,
        plan,
        project: {
          ...next.project,
          entities: [
            ...next.project.entities,
            {
              ...shape("tree", 20, "static"),
              geometry: { kind: "asset", assetId, detail: "refined" },
            },
          ],
        },
      };
    });

    await expect(createCampaignFromPrompt(run.input())).resolves.toMatchObject({
      status: "complete",
      calls: 2,
    });
    expect(
      run.getProject().entities.find(({ id }) => id === "tree")?.geometry,
    ).toMatchObject({ assetId });
  });

  it("rejects a free start at shared-pool capacity with its code and reset time", async () => {
    const run = fixture();
    run.setStart(() =>
      Response.json(
        {
          error: "Free building is at capacity today.",
          code: "FREE_POOL_AT_CAPACITY",
          remaining: 0,
          resetAt: "2030-01-02T00:00:00.000Z",
        },
        { status: 429 },
      ),
    );
    await expect(createCampaignFromPrompt(run.input())).rejects.toMatchObject({
      code: "FREE_POOL_AT_CAPACITY",
      message: "Free building is at capacity today.",
      resetAt: "2030-01-02T00:00:00.000Z",
    });
    expect(run.events).toEqual(["start"]);
  });

  it("reports a free allowance that runs out mid-campaign with the playable levels", async () => {
    const run = fixture();
    const capacity = {
      error: "Free building is at capacity today.",
      code: "FREE_POOL_AT_CAPACITY",
      remaining: 0,
      resetAt: "2030-01-02T00:00:00.000Z",
    };
    run.setGenerate((body) =>
      body.coordinate.levelIndex === 0
        ? {
            ...stage(body.project, 0),
            ...(body.capturePlan && { plan }),
          }
        : Response.json(capacity, { status: 429 }),
    );
    const result = await createCampaignFromPrompt(run.input());
    expect(result).toMatchObject({
      status: "partial",
      freeAccess: {
        code: "FREE_POOL_AT_CAPACITY",
        message: "Free building is at capacity today.",
        resetAt: "2030-01-02T00:00:00.000Z",
      },
    });
    // The first level stays verified and playable; the build stops there.
    expect(result.stages).toHaveLength(1);
    expect(run.getProject().campaign?.status).toBe("partial");
    expect(run.events).toEqual([
      "start",
      "generate:0",
      "save:building",
      "shown:dock",
      "generate:1",
      "save:partial",
      "cancel",
    ]);
  });

  it("keeps an ending partial when the server declines its final proof", async () => {
    const run = fixture();
    run.setFinish(() => ({
      status: "partial",
      witness: "The declared exit did not restore.",
    }));
    await expect(createCampaignFromPrompt(run.input())).resolves.toMatchObject({
      status: "partial",
      calls: 2,
      revision: 13,
      failure: {
        reason: "verification",
        verification: { witness: "The declared exit did not restore." },
      },
    });
    expect(run.events.slice(-3)).toEqual(["finish", "save:partial", "cancel"]);
    expect(run.getProject().campaign?.levels).toHaveLength(1);
  });

  it("ignores malformed stages, rejects a mismatched model bake, and cancels the allowance", async () => {
    const run = fixture();
    run.setGenerate((body) =>
      body.capturePlan
        ? { ...stage(body.project, 0), plan }
        : { project: { id: "foreign" } },
    );
    models.build.mockResolvedValue({ ...metadata, sha256: "b".repeat(64) });
    await expect(createCampaignFromPrompt(run.input())).resolves.toMatchObject({
      status: "failed",
      calls: 2,
      revision: 10,
      failure: { reason: "verification" },
    });
    expect(run.events).toEqual(["start", "generate:0", "repair:0", "cancel"]);
    expect(run.commit).not.toHaveBeenCalled();
  });

  it("never publishes or saves an obsolete candidate after an intervening revision", async () => {
    const run = fixture();
    run.setGenerate((body) => {
      run.advanceHead();
      return { ...stage(body.project, 0), plan };
    });
    await expect(createCampaignFromPrompt(run.input())).resolves.toMatchObject({
      status: "stale",
      calls: 1,
    });
    expect(run.events).toEqual(["start", "generate:0", "cancel"]);
    expect(run.commit).not.toHaveBeenCalled();
    expect(run.stageCommitted).not.toHaveBeenCalled();
  });

  it("cancels after the first usable stage without making or announcing a late commit", async () => {
    const run = fixture();
    run.stageCommitted.mockImplementation(() => run.controller.abort());
    await expect(createCampaignFromPrompt(run.input())).resolves.toMatchObject({
      status: "cancelled",
      calls: 1,
    });
    expect(run.events).toEqual([
      "start",
      "generate:0",
      "save:building",
      "cancel",
    ]);
    expect(run.commit).toHaveBeenCalledTimes(1);
  });

  it("edits only the scoped level after a complete route proof", async () => {
    const run = fixture();
    await createCampaignFromPrompt(run.input());
    const prior = run.getProject();
    run.setGenerate((body) => ({
      ...stage(body.project, 1),
      project: {
        ...body.project,
        revision: body.project.revision + 1,
        environment: { ...body.project.environment, sky: "#1d3557" },
      },
    }));
    const result = await editCampaignFromPrompt({
      ...run.input(),
      scope: { kind: "level", id: "mill" },
      selectedEntity: "exit",
    });
    expect(result).toMatchObject({
      status: "committed",
      calls: 1,
      affectedLevelIds: ["mill"],
    });
    expect(run.requests.at(-2)).toMatchObject({
      action: "generate",
      scope: { kind: "level", id: "mill" },
      baseProject: { id: prior.id, revision: prior.revision },
      selected: "exit",
      project: {
        entities: expect.not.arrayContaining([
          expect.objectContaining({ id: "pass" }),
        ]),
      },
    });
    const head = run.getProject();
    expect(head.entities).toBe(prior.entities);
    expect(head.game).toBe(prior.game);
    expect(head.campaign?.levels[0].scene.environment.sky).toBe("#1d3557");
    expect(run.events.slice(-4)).toEqual([
      "start",
      "generate:1",
      "finish",
      "save:verified",
    ]);
    expect(run.requests.at(-3)).toMatchObject({
      action: "start",
      scope: "level:mill",
    });
  });

  it("views the scoped edit scene without replacing the saved campaign or active play level", async () => {
    const run = fixture();
    await createCampaignFromPrompt(run.input());
    const project = run.getProject();
    const campaignEditSelection: CampaignEditSelection = {
      projectId: project.id,
      scope: { kind: "level", id: "mill" },
    };
    const state = { project, playing: false, campaignEditSelection };
    const view = renderedProject(state);
    expect(view.id).toBe("dock-world:level:mill");
    expect(view.entities.map(({ id }) => id)).toEqual(["sign", "exit"]);
    expect(view.entities[0].geometry).toMatchObject({ kind: "generated" });
    expect(renderedProject(state)).toBe(view);
    expect(state.project.entities.map(({ id }) => id)).toEqual([
      "sign",
      "pass",
      "exit",
    ]);
    const play = campaignLevelProject(project, "dock")!;
    const duringPlay = {
      ...state,
      playing: true,
      campaignPlayback: {
        ownerProjectId: project.id,
        levelId: "dock",
        project: play,
        attempt: 1,
        onCheckpoint() {},
        onWin() {},
      },
    };
    expect(renderedProject(duringPlay)).toBe(play);
    expect(renderedProject({ ...duringPlay, playing: false })).toBe(view);

    const shared = activeCampaignEditView({
      ...state,
      campaignEditSelection: {
        projectId: project.id,
        scope: { kind: "shared-asset", id: "sign" },
      },
    });
    expect(shared).toMatchObject({
      levelId: "dock",
      sharedSourceId: "sign",
      project,
    });
    const laterSource = {
      ...project,
      campaign: {
        ...project.campaign!,
        sharedModels: [
          {
            id: "sign",
            source: { levelId: "mill", entityId: "exit" },
            instances: [{ levelId: "dock", entityId: "exit" }],
          },
        ],
      },
    };
    expect(
      activeCampaignEditView({
        project: laterSource,
        playing: false,
        campaignEditSelection: {
          projectId: project.id,
          scope: { kind: "shared-asset", id: "sign" },
        },
      }),
    ).toMatchObject({
      sharedSourceId: "exit",
      project: { id: "dock-world:level:mill" },
    });
    const beforeMill = {
      ...project,
      campaign: { ...project.campaign!, levels: [] },
    };
    expect(renderedProject({ ...state, project: beforeMill })).toBe(beforeMill);
    const anotherProject = { ...project, id: "another-campaign" };
    expect(renderedProject({ ...state, project: anotherProject })).toBe(
      anotherProject,
    );
  });

  it("remembers a valid campaign edit scope for reopening this project in the same tab", async () => {
    const run = fixture();
    await createCampaignFromPrompt(run.input());
    const project = run.getProject();
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    });
    try {
      const saved: CampaignEditSelection = {
        projectId: project.id,
        scope: { kind: "level", id: "mill" },
      };
      rememberCampaignEditSelection(saved);
      expect(readCampaignEditSelection(project)).toEqual(saved);
      expect(
        readCampaignEditSelection({ ...project, id: "another-campaign" }),
      ).toBeUndefined();
      expect(
        readCampaignEditSelection({
          ...project,
          campaign: { ...project.campaign!, levels: [] },
        }),
      ).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("projects a revised source mesh into every instance and ignores unrelated edits", async () => {
    const run = fixture();
    await createCampaignFromPrompt(run.input());
    const prior = run.getProject();
    const oldDestination = prior.campaign?.levels[0];
    run.setGenerate(({ project }) => ({
      project: {
        ...project,
        revision: project.revision + 1,
        environment: { ...project.environment, sky: "#1d3557" },
        entities: project.entities.map((entity) =>
          entity.id === "sign"
            ? {
                ...entity,
                position: [30, 1, 5],
                geometry: { kind: "crystal", detail: "refined" },
              }
            : { ...entity, color: "#ff0000" },
        ),
      },
    }));
    await expect(
      editCampaignFromPrompt({
        ...run.input(),
        scope: { kind: "shared-asset", id: "sign" },
      }),
    ).resolves.toMatchObject({
      status: "committed",
      affectedLevelIds: ["dock", "mill"],
    });
    const head = run.getProject();
    expect(head.environment).toBe(prior.environment);
    expect(head.entities[1]).toBe(prior.entities[1]);
    expect(head.entities[0]).toMatchObject({
      position: prior.entities[0].position,
      geometry: { kind: "crystal" },
    });
    expect(head.campaign?.levels[0]).toBe(oldDestination);
    expect(campaignLevelProject(head, "mill")?.entities[0]).toMatchObject({
      scale: [1.4, 1.4, 1.4],
      geometry: { kind: "crystal" },
    });
    expect(run.requests.at(-2)).toMatchObject({
      selected: "sign",
      coordinate: { levelIndex: 0 },
    });
  });

  it.each([true, false])(
    "keeps the later shared source and its differently named instance when plan-ID objects exist: %s",
    async (keepPlanIds) => {
      const run = fixture();
      await createCampaignFromPrompt(run.input());
      const sharedModelId = keepPlanIds
        ? "sign"
        : "3D_saved_model_" + "x".repeat(65);
      const prior = withExplicitSharedBinding(
        run.getProject(),
        keepPlanIds,
        sharedModelId,
      );
      run.replaceHead(prior);
      if (!playableCampaign(prior))
        throw Error("Expected a playable campaign.");
      const playback = new CampaignPlayback(
        prior,
        undefined,
        () => "binding-play",
        () => {},
        () => {},
      );
      const editing = renderedProject({ project: prior, playing: false });
      const initial = editing.entities.find(({ id }) => id === "gate-marker");
      expect(initial).toMatchObject({
        geometry: { kind: "rock", tint: "#453369" },
        scale: [0.8, 0.7, 0.8],
      });
      expect(
        playback.view?.project.entities.find(({ id }) => id === "gate-marker"),
      ).toEqual(initial);
      expect(editing.id).toBe(prior.id);
      expect(editing.revision).toBe(prior.revision);
      expect(renderedProject({ project: prior, playing: false })).toBe(editing);

      const currentSource = prior.campaign.levels[0].scene.entities.find(
        ({ id }) => id === "exit",
      )!;
      run.setGenerate(({ project }) => ({
        project: {
          ...project,
          revision: project.revision + 1,
          environment: { ...project.environment, sky: "#1d3557" },
          entities: project.entities.map((entity) =>
            entity.id === "exit"
              ? {
                  ...entity,
                  position: [100, 1, 100],
                  geometry: { kind: "crystal", detail: "refined" },
                  assetPolicy: keepPlanIds ? "catalog-allowed" : "new-only",
                }
              : { ...entity, color: "#010203" },
          ),
        },
      }));
      await expect(
        editCampaignFromPrompt({
          ...run.input(),
          scope: { kind: "shared-asset", id: sharedModelId },
          selectedEntity: "gate-marker",
        }),
      ).resolves.toMatchObject({
        status: "committed",
        calls: 1,
        affectedLevelIds: ["dock", "mill"],
      });
      const request = run.requests.at(-2);
      expect(request).toMatchObject({
        action: "generate",
        selected: "exit",
        coordinate: { levelIndex: 1 },
        baseProject: {
          campaign: { sharedModels: prior.campaign.sharedModels },
        },
      });
      if (request?.action !== "generate")
        throw Error("Expected a stage request.");
      expect(request.prompt).toContain(
        `${sharedModelId}: exit is the source. Edit this source mesh.`,
      );
      expect(request.prompt).toContain("Affected levels: dock, mill.");
      expect(request.prompt).not.toContain("exact ID as its ready entity ID");

      const committed = run.getProject();
      if (!playableCampaign(committed))
        throw Error("Expected a playable campaign.");
      expect(committed.entities).toBe(prior.entities);
      expect(committed.campaign.sharedModels).toBe(prior.campaign.sharedModels);
      expect(committed.campaign.levels[0].scene.environment).toBe(
        prior.campaign.levels[0].scene.environment,
      );
      const newSource = committed.campaign.levels[0].scene.entities.find(
        ({ id }) => id === "exit",
      );
      expect(newSource).toMatchObject({
        geometry: { kind: "crystal" },
        assetPolicy: "new-only",
        position: currentSource.position,
        behavior: currentSource.behavior,
      });
      expect(
        committed.entities.find(({ id }) => id === "gate-marker")?.geometry
          ?.kind,
      ).toBe("mushroom");
      expect(playback.updateProject(committed)).toBeUndefined();
      expect(playback.progress).toMatchObject({
        status: "playing",
        label: "Dock",
      });
      const updated = renderedProject({ project: committed, playing: false });
      const updatedInstance = updated.entities.find(
        ({ id }) => id === "gate-marker",
      );
      expect(updatedInstance).toMatchObject({
        geometry: { kind: "crystal", tint: "#453369" },
        scale: initial!.scale,
        position: initial!.position,
      });
      expect(
        playback.view?.project.entities.find(({ id }) => id === "gate-marker"),
      ).toEqual(updatedInstance);
      expect(
        await verifyCampaignRoute(
          committed.campaign.manifest,
          [
            {
              levelId: "dock",
              project: campaignLevelProject(committed, "dock")!,
              verification: committed.campaign.entryVerification!,
            },
            {
              levelId: "mill",
              project: campaignLevelProject(committed, "mill")!,
              verification: committed.campaign.levels[0].verification!,
            },
          ],
          new AbortController().signal,
        ),
      ).toMatchObject({ passed: true, run: { status: "completed" } });
    },
  );

  it.each([false, true])(
    "seeds the bound instance from its actual source and rejects instance mesh changes: %s",
    async (replaceMesh) => {
      const run = fixture();
      await createCampaignFromPrompt(run.input());
      const prior = withExplicitSharedBinding(run.getProject(), false);
      run.replaceHead(prior);
      run.setGenerate(({ project, prompt }) => {
        expect(prompt).toContain(
          "sign: gate-marker is the instance. Preserve its geometry.",
        );
        const instance = project.entities.find(
          ({ id }) => id === "gate-marker",
        )!;
        expect(instance.geometry).toMatchObject({
          kind: "rock",
          tint: "#453369",
        });
        const modified = replaceMesh
          ? { ...instance, geometry: { kind: "crystal", detail: "refined" } }
          : { ...instance, position: [11, 0.42, 0] };
        return {
          project: {
            ...project,
            revision: project.revision + 1,
            entities: project.entities.map((entity) =>
              entity === instance ? modified : entity,
            ),
          },
          verification: prior.campaign!.entryVerification,
        };
      });
      const result = await editCampaignFromPrompt({
        ...run.input(),
        scope: { kind: "level", id: "dock" },
        selectedEntity: "gate-marker",
      });
      if (replaceMesh) {
        expect(result).toMatchObject({
          status: "failed",
          reason: "verification",
          witness: expect.stringContaining("shared instance gate-marker"),
        });
        expect(run.getProject()).toBe(prior);
      } else {
        expect(result).toMatchObject({ status: "committed", calls: 1 });
        const committed = run.getProject();
        expect(committed.campaign?.sharedModels).toBe(
          prior.campaign?.sharedModels,
        );
        expect(
          committed.entities.find(({ id }) => id === "gate-marker"),
        ).toMatchObject({
          position: [11, 0.42, 0],
          geometry: { kind: "rock", tint: "#453369" },
        });
      }
    },
  );

  it("rejects scoped edits that break the chained route without changing the saved project", async () => {
    const run = fixture();
    await createCampaignFromPrompt(run.input());
    const prior = run.getProject();
    run.setGenerate((body) => stage(body.project, 1, 2));
    await expect(
      editCampaignFromPrompt({
        ...run.input(),
        scope: { kind: "level", id: "mill" },
      }),
    ).resolves.toMatchObject({
      status: "failed",
      reason: "verification",
      calls: 1,
    });
    expect(run.getProject()).toBe(prior);
    expect(run.events.slice(-3)).toEqual(["start", "generate:1", "cancel"]);
  });

  it("honors narrower claim allowances without sending a second generation request", async () => {
    const run = fixture();
    run.setCalls(1);
    await expect(createCampaignFromPrompt(run.input())).resolves.toMatchObject({
      status: "partial",
      calls: 1,
      failure: { reason: "budget" },
    });
    expect(run.events).toEqual([
      "start",
      "generate:0",
      "save:building",
      "shown:dock",
      "save:partial",
      "cancel",
    ]);
  });
});
