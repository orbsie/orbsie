import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  append: vi.fn(),
  cancel: vi.fn(),
  startRun: vi.fn(),
  upload: vi.fn(),
  createCampaign: vi.fn(),
  editCampaign: vi.fn(),
  resumeCampaign: vi.fn(),
  persistCheckpoint: vi.fn(async () => true),
  db: new Map<string, unknown>(),
}));

vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));
vi.mock("../src/lib/scene-review-capture", async () => ({
  ...(await vi.importActual<typeof import("../src/lib/scene-review-capture")>(
    "../src/lib/scene-review-capture",
  )),
  captureSceneReview: mocks.capture,
}));
vi.mock("../src/lib/cloud-generation-journal", () => ({
  appendCloudGenerationOperation: mocks.append,
  cancelCloudGenerationRun: mocks.cancel,
  startCloudGenerationRun: mocks.startRun,
  latestCloudGenerationRun: vi.fn(),
  settleCloudGenerationRecovery: vi.fn(),
}));
vi.mock("../src/lib/cloud-generated-models", () => ({
  uploadCloudGeneratedModels: mocks.upload,
  downloadCloudGeneratedModels: vi.fn().mockResolvedValue(true),
}));
vi.mock("../src/lib/campaign-client", () => ({
  createCampaignFromPrompt: mocks.createCampaign,
  editCampaignFromPrompt: mocks.editCampaign,
  resumeCampaignFromProject: mocks.resumeCampaign,
}));
vi.mock("../src/lib/local-build-checkpoint", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../src/lib/local-build-checkpoint")
  >()),
  persistLocalBuildCheckpoint: mocks.persistCheckpoint,
}));
vi.mock("idb-keyval", () => ({
  clear: async () => void mocks.db.clear(),
  del: async (key: string) => void mocks.db.delete(key),
  get: async (key: string) => structuredClone(mocks.db.get(key)),
  set: async (key: string, value: unknown) =>
    void mocks.db.set(key, structuredClone(value)),
  update: async (key: string, change: (value: unknown) => unknown) =>
    void mocks.db.set(key, structuredClone(change(mocks.db.get(key)))),
}));

import { createCloudGenerationJournal } from "../src/components/orbsie";
import { ORBSIE_ACCOUNT_HEADER } from "../src/lib/account-request";
import {
  compileCampaignPlan,
  toCampaignManifest,
} from "../src/lib/campaign-authoring-plan";
import { fixtureEntities } from "../src/lib/fixtures";
import {
  blankProject,
  committed,
  projectSchema,
  type Project,
} from "../src/lib/protocol";
import { useOrb } from "../src/lib/store";
import { projectSnapshotToken } from "../src/lib/server/project-snapshot-token";

const AUTHORING_RUN_ID = "11111111-1111-4111-8111-111111111111";
const VALID_TOKEN = "a".repeat(64);

const extendedConnection = {
  provider: "openrouter" as const,
  model: "deepseek/deepseek-v4.1-flash-1017",
  key: "synthetic",
  renderer: "software" as const,
  authoringReview: true,
  authoringReviewProfile: "extended" as const,
};

const campaignConnection = {
  provider: "openrouter" as const,
  model: "deepseek/test",
  key: "fixture-key",
};

const campaignPlan = compileCampaignPlan({
  version: 1,
  levels: ["dock", "market"].map((id) => ({
    id,
    label: id[0].toUpperCase() + id.slice(1),
    controller: "continuous",
    entry: "Start at the gate.",
    objectives: [{ id: "exit", description: "Find the exit." }],
    dependsOn: [],
    sharedAssetIds: ["tree"],
  })),
  startLevelId: "dock",
  transitions: [{ id: "to-market", fromLevelId: "dock", toLevelId: "market" }],
  finishLevelIds: ["market"],
  carry: { score: true, moduleIds: [] },
  sharedAssets: [
    {
      id: "tree",
      label: "Friendly tree",
      description: "The tree that marks the entrance.",
      source: "editable",
      priority: "support",
    },
  ],
});

function sampleProject(revision = 2): Project {
  return projectSchema.parse({
    ...blankProject(),
    title: "Existing World",
    revision,
    entities: fixtureEntities().slice(0, 2),
    messages: [{ role: "user", text: "Build a sunny yard" }],
  });
}

function sampleCampaignProject(revision = 5): Project {
  return projectSchema.parse({
    ...blankProject(),
    title: "Island Campaign",
    revision,
    entities: fixtureEntities().slice(0, 2),
    messages: [{ role: "user", text: "Make a two-level campaign." }],
    game: { rules: [], variables: [] },
    campaign: {
      status: "partial",
      plan: campaignPlan,
      manifest: toCampaignManifest(campaignPlan),
      entryVerification: {
        version: 1,
        cases: [
          {
            id: "exit",
            gridRoute: { targets: ["gate"] },
            checks: [{ type: "input-response" }],
          },
        ],
      },
      levels: [],
      sharedModels: [
        {
          id: "tree",
          source: { levelId: "dock", entityId: "tree-0" },
          instances: [{ levelId: "dock", entityId: "tree-1" }],
        },
      ],
    },
  });
}

function extendedGenerationResponse(project: Project, deadline: number) {
  const id = project.entities[0]!.id;
  const commands =
    [
      { type: "set_material", id, color: "#ff66aa" },
      { type: "commit_revision", message: "Initial scene." },
    ]
      .map((command) => JSON.stringify(command))
      .join("\n") + "\n";
  return new Response(commands, {
    headers: {
      "X-Orbsie-Authoring-Run-Id": AUTHORING_RUN_ID,
      "X-Orbsie-Authoring-Profile": "extended",
      "X-Orbsie-Authoring-Deadline": String(deadline),
    },
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.db.clear();
  mocks.upload.mockResolvedValue(true);
  mocks.persistCheckpoint.mockResolvedValue(true);
  mocks.capture.mockResolvedValue({
    image:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    width: 1,
    height: 1,
    camera: { position: [0, 3, 6], target: [0, 0, 0], fov: 50 },
  });
  await useOrb.getState().load(sampleProject());
  await useOrb.getState().save();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Bug #5: cloud generation journal account header binding", () => {
  it("sends ORBSIE_ACCOUNT_HEADER and accountId on every begin() and promoteVerified() cloud call", async () => {
    const accountId = "user-account-123";
    const project = useOrb.getState().project;
    const rememberCloudBaseline = vi.fn(async () => true);
    const setConflict = vi.fn();
    const calls: Array<{
      url: string;
      method: string;
      accountHeader: string | null;
    }> = [];

    mocks.startRun.mockImplementation(
      async ({ project: current, runId, prompt, selected }) => ({
        id: runId,
        projectId: current.id,
        sequence: 0,
        state: "running",
        checkpoint: current,
        prompt,
        selected,
        baseRevision: current.revision,
        cloudBaselineCurrent: true,
      }),
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const headers = new Headers(init?.headers);
        calls.push({
          url,
          method,
          accountHeader: headers.get(ORBSIE_ACCOUNT_HEADER),
        });
        if (method === "GET" && url.startsWith("/api/projects?id=")) {
          return Response.json({
            project: {
              id: project.id,
              revision: project.revision,
              snapshotToken: VALID_TOKEN,
            },
          });
        }
        if (method === "PUT" && url === "/api/projects") {
          const body = JSON.parse(String(init?.body)) as { project: Project };
          return Response.json({
            revision: body.project.revision,
            snapshotToken:
              body.project.revision === project.revision
                ? VALID_TOKEN
                : projectSnapshotToken(
                    JSON.parse(JSON.stringify(committed(body.project))),
                  ),
          });
        }
        throw Error(`Unexpected fetch: ${method} ${url}`);
      }),
    );

    const journal = createCloudGenerationJournal({
      accountId,
      originProjectId: project.id,
      originBaseline: {
        revision: project.revision,
        snapshotToken: VALID_TOKEN,
      },
      isAccountCurrent: () => true,
      setConflict,
      rememberCloudBaseline,
    });

    expect(journal.accountId).toBe(accountId);

    // First begin(): uploads models + PUT /api/projects
    await journal.begin(project, "run-1", "First prompt");
    expect(mocks.upload).toHaveBeenLastCalledWith(
      project,
      expect.any(Function),
      {
        accountId,
      },
    );

    // Second begin() with different runId: uploads models + GET /api/projects?id=... + PUT /api/projects
    await journal.begin(project, "run-2", "Review correction");
    expect(mocks.upload).toHaveBeenLastCalledWith(
      project,
      expect.any(Function),
      {
        accountId,
      },
    );

    // promoteVerified(): uploads models with accountId + signal, and PUT /api/projects
    const promoted = { ...project, revision: project.revision + 1 };
    useOrb.setState({ project: promoted });
    const controller = new AbortController();
    await journal.promoteVerified(promoted, controller.signal);

    expect(mocks.upload).toHaveBeenLastCalledWith(
      promoted,
      expect.any(Function),
      { accountId, signal: controller.signal },
    );

    expect(calls).toEqual([
      { url: "/api/projects", method: "PUT", accountHeader: accountId },
      {
        url: `/api/projects?id=${encodeURIComponent(project.id)}`,
        method: "GET",
        accountHeader: accountId,
      },
      { url: "/api/projects", method: "PUT", accountHeader: accountId },
      { url: "/api/projects", method: "PUT", accountHeader: accountId },
    ]);
  });
});

describe("Bug #8: fencing active extended runs before aborting", () => {
  function setupActiveExtendedRun() {
    const reviewStarted = Promise.withResolvers<AbortSignal>();
    const stopAcknowledged = Promise.withResolvers<Response>();
    let generateCalls = 0;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (url === "/api/generate") {
        generateCalls += 1;
        if (generateCalls === 1)
          return extendedGenerationResponse(body.project, Date.now() + 15_000);
        const id = body.project.entities[0]!.id;
        return new Response(
          [
            { type: "set_material", id, color: "#33aa55" },
            { type: "commit_revision", message: "Second run." },
          ]
            .map((c) => JSON.stringify(c))
            .join("\n") + "\n",
        );
      }
      if (url === "/api/generate/review" && init?.method === "DELETE") {
        return stopAcknowledged.promise;
      }
      if (url === "/api/generate/review") {
        reviewStarted.resolve(init?.signal as AbortSignal);
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          signal?.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      }
      throw Error(`Unexpected fetch: ${init?.method ?? "GET"} ${url}`);
    });
    vi.stubGlobal("fetch", fetcher);
    return { reviewStarted, stopAcknowledged, fetcher };
  }

  it("fences the server before aborting when set({ project }) replaces the project", async () => {
    const { reviewStarted, stopAcknowledged, fetcher } =
      setupActiveExtendedRun();
    const pending = useOrb
      .getState()
      .run("Refine this scene", extendedConnection);
    const reviewSignal = await reviewStarted.promise;

    useOrb.getState().set({ project: sampleProject(9) });

    expect(reviewSignal.aborted).toBe(false);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/generate/review",
      expect.objectContaining({
        method: "DELETE",
        body: JSON.stringify({ runId: AUTHORING_RUN_ID }),
        keepalive: true,
      }),
    );

    stopAcknowledged.resolve(new Response(null, { status: 204 }));
    await pending;
    expect(reviewSignal.aborted).toBe(true);
  });

  it("fences the server before aborting when resetLocalData() runs", async () => {
    const { reviewStarted, stopAcknowledged, fetcher } =
      setupActiveExtendedRun();
    const pending = useOrb
      .getState()
      .run("Refine this scene", extendedConnection);
    const reviewSignal = await reviewStarted.promise;

    const resetDone = useOrb.getState().resetLocalData();
    await resetDone;

    expect(reviewSignal.aborted).toBe(false);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/generate/review",
      expect.objectContaining({
        method: "DELETE",
        body: JSON.stringify({ runId: AUTHORING_RUN_ID }),
        keepalive: true,
      }),
    );

    stopAcknowledged.resolve(new Response(null, { status: 204 }));
    await pending;
    expect(reviewSignal.aborted).toBe(true);
  });

  it("fences the server before aborting when load() opens another project", async () => {
    const { reviewStarted, stopAcknowledged, fetcher } =
      setupActiveExtendedRun();
    const pending = useOrb
      .getState()
      .run("Refine this scene", extendedConnection);
    const reviewSignal = await reviewStarted.promise;

    await useOrb.getState().load(sampleProject(12));

    expect(reviewSignal.aborted).toBe(false);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/generate/review",
      expect.objectContaining({
        method: "DELETE",
        body: JSON.stringify({ runId: AUTHORING_RUN_ID }),
        keepalive: true,
      }),
    );

    stopAcknowledged.resolve(new Response(null, { status: 204 }));
    await pending;
    expect(reviewSignal.aborted).toBe(true);
  });

  it("fences the server before aborting when a concurrent run() supersedes an active extended run", async () => {
    const { reviewStarted, stopAcknowledged, fetcher } =
      setupActiveExtendedRun();
    const firstRun = useOrb
      .getState()
      .run("Refine this scene", extendedConnection);
    const reviewSignal = await reviewStarted.promise;

    const secondRun = useOrb.getState().run("Paint the tree green", {
      provider: "free",
      model: "",
      key: "",
    });

    expect(reviewSignal.aborted).toBe(false);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/generate/review",
      expect.objectContaining({
        method: "DELETE",
        body: JSON.stringify({ runId: AUTHORING_RUN_ID }),
        keepalive: true,
      }),
    );

    await secondRun;
    expect(useOrb.getState().building).toBe(false);
    expect(useOrb.getState().project.entities[0]!.color).toBe("#33aa55");

    stopAcknowledged.resolve(new Response(null, { status: 204 }));
    await firstRun;
    expect(reviewSignal.aborted).toBe(true);
  });
});

describe("Bug #10: campaign run() rollback when failing before any stage commits", () => {
  it("rolls back optimistic project and restores landing phase when createCampaignFromPrompt fails before commit", async () => {
    const landingProject = blankProject();
    useOrb.setState({
      project: landingProject,
      phase: "landing",
      saved: false,
      building: false,
      error: "",
    });
    mocks.createCampaign.mockResolvedValueOnce({ status: "failed" });

    await useOrb
      .getState()
      .run("Make a three-level island campaign.", campaignConnection);

    const state = useOrb.getState();
    expect(mocks.createCampaign).toHaveBeenCalledOnce();
    expect(state.phase).toBe("landing");
    expect(state.building).toBe(false);
    expect(state.saved).toBe(false);
    expect(state.project.title).toBe(landingProject.title);
    expect(state.project.messages).toEqual([]);
    expect(state.project.revision).toBe(0);
    expect(state.error).toContain("could not be verified");
  });

  it("rolls back optimistic project and restores landing phase when createCampaignFromPrompt throws before commit", async () => {
    const landingProject = blankProject();
    useOrb.setState({
      project: landingProject,
      phase: "landing",
      saved: false,
      building: false,
      error: "",
    });
    mocks.createCampaign.mockRejectedValueOnce(Error("Network dropped"));

    await useOrb
      .getState()
      .run("Make a three-level island campaign.", campaignConnection);

    const state = useOrb.getState();
    expect(state.phase).toBe("landing");
    expect(state.building).toBe(false);
    expect(state.project.title).toBe(landingProject.title);
    expect(state.project.messages).toEqual([]);
    expect(state.error).toContain("interrupted");
  });

  it("rolls back optimistic user message and restores saved state and selection when editCampaignFromPrompt fails or throws before commit", async () => {
    const existing = sampleCampaignProject(5);
    await useOrb.getState().load(existing);
    await useOrb.getState().save();
    const campaignEditSelection = {
      projectId: existing.id,
      scope: { kind: "shared-asset" as const, id: "tree" },
    };
    useOrb.getState().set({ campaignEditSelection });
    const before = useOrb.getState().project;

    mocks.editCampaign.mockResolvedValueOnce({ status: "failed" });
    await useOrb.getState().run("Make the tree taller.", {
      ...campaignConnection,
      campaignScope: campaignEditSelection.scope,
    });

    let state = useOrb.getState();
    expect(state.project).toEqual(before);
    expect(state.project.messages).toHaveLength(1);
    expect(state.phase).toBe("editing");
    expect(state.saved).toBe(true);
    expect(state.selected).toBe("tree-0");
    expect(state.building).toBe(false);
    expect(state.error).toContain("could not be verified");

    mocks.editCampaign.mockRejectedValueOnce(Error("Transport lost"));
    await useOrb.getState().run("Make the tree even taller.", {
      ...campaignConnection,
      campaignScope: campaignEditSelection.scope,
    });

    state = useOrb.getState();
    expect(state.project).toEqual(before);
    expect(state.project.messages).toHaveLength(1);
    expect(state.phase).toBe("editing");
    expect(state.saved).toBe(true);
    expect(state.selected).toBe("tree-0");
    expect(state.error).toContain("interrupted");
  });

  it("keeps the committed stage and stays in editing phase when a campaign fails after committing stage 1", async () => {
    useOrb.setState({
      project: blankProject(),
      phase: "landing",
      saved: false,
      building: false,
      error: "",
    });
    mocks.createCampaign.mockImplementationOnce(async (input) => {
      const committedStage: Project = {
        ...input.project,
        revision: input.project.revision + 1,
        entities: fixtureEntities().slice(0, 1),
      };
      const ok = await input.commit({
        project: committedStage,
        expectedRevision: input.project.revision,
        operationId: "stage-1",
        signal: input.signal,
      });
      expect(ok).toBe(true);
      throw Error("Stage 2 exploded");
    });

    await useOrb
      .getState()
      .run("Make a three-level island campaign.", campaignConnection);

    const state = useOrb.getState();
    expect(state.phase).toBe("editing");
    expect(state.building).toBe(false);
    expect(state.project.revision).toBe(1);
    expect(state.project.entities).toHaveLength(1);
    expect(state.error).toContain("interrupted");
  });
});

describe("free campaign allowance at shared-pool capacity", () => {
  const freeConnection = { provider: "free" as const, model: "", key: "" };
  const capacityMessage =
    "Free building is at capacity today. It resets at 00:00 UTC (00:00 UTC). Connect a provider to keep building now.";

  function landing() {
    const landingProject = blankProject();
    useOrb.setState({
      project: landingProject,
      phase: "landing",
      saved: false,
      building: false,
      error: "",
      generationErrorCode: undefined,
    });
    return landingProject;
  }

  it("reports a capacity refusal at campaign start with its code", async () => {
    const landingProject = landing();
    mocks.createCampaign.mockRejectedValueOnce(
      Object.assign(new Error(capacityMessage), {
        code: "FREE_POOL_AT_CAPACITY",
        resetAt: "2030-01-02T00:00:00.000Z",
      }),
    );

    await useOrb
      .getState()
      .run("Make a three-level island campaign.", freeConnection);

    const state = useOrb.getState();
    expect(mocks.createCampaign).toHaveBeenCalledOnce();
    expect(state.generationErrorCode).toBe("FREE_POOL_AT_CAPACITY");
    expect(state.error).toBe(capacityMessage);
    expect(state.phase).toBe("landing");
    expect(state.project.title).toBe(landingProject.title);
  });

  it("says the shared pool ran out mid-campaign and keeps the verified levels", async () => {
    landing();
    mocks.createCampaign.mockResolvedValueOnce({
      status: "partial",
      calls: 1,
      freeAccess: Object.assign(new Error(capacityMessage), {
        code: "FREE_POOL_AT_CAPACITY",
        resetAt: "2030-01-02T00:00:00.000Z",
      }),
    });

    await useOrb
      .getState()
      .run("Make a three-level island campaign.", freeConnection);

    const state = useOrb.getState();
    expect(state.generationErrorCode).toBe("FREE_POOL_AT_CAPACITY");
    expect(state.error).toBe(
      `${capacityMessage} Your verified levels are playable.`,
    );
  });

  it("rolls back a campaign stopped at capacity before any level was verified", async () => {
    const landingProject = landing();
    mocks.createCampaign.mockResolvedValueOnce({
      status: "failed",
      calls: 1,
      freeAccess: Object.assign(new Error(capacityMessage), {
        code: "FREE_POOL_AT_CAPACITY",
      }),
    });

    await useOrb
      .getState()
      .run("Make a three-level island campaign.", freeConnection);

    const state = useOrb.getState();
    expect(state.generationErrorCode).toBe("FREE_POOL_AT_CAPACITY");
    expect(state.error).toBe(capacityMessage);
    expect(state.phase).toBe("landing");
    expect(state.project.title).toBe(landingProject.title);
  });
});

describe("Bug #11: redo() clears dangling selected entity ID", () => {
  it("clears selected when the selected entity does not exist in the redone project", () => {
    const entities = fixtureEntities().slice(0, 2);
    const keepId = entities[0]!.id;
    const removedId = entities[1]!.id;
    const current = projectSchema.parse({
      ...blankProject(),
      revision: 3,
      entities,
    });
    const futureProject = projectSchema.parse({
      ...current,
      revision: 4,
      entities: [entities[0]!],
    });

    useOrb.setState({
      project: current,
      history: [],
      future: [futureProject],
      selected: removedId,
      playing: false,
      readOnly: false,
      building: false,
      campaignEditSelection: undefined,
    });

    useOrb.getState().redo();

    expect(useOrb.getState().project.entities.map((e) => e.id)).toEqual([
      keepId,
    ]);
    expect(useOrb.getState().selected).toBeUndefined();
  });

  it("preserves selected when the selected entity still exists in the redone project", () => {
    const entities = fixtureEntities().slice(0, 2);
    const keepId = entities[0]!.id;
    const current = projectSchema.parse({
      ...blankProject(),
      revision: 3,
      entities,
    });
    const futureProject = projectSchema.parse({
      ...current,
      revision: 4,
      entities: [entities[0]!],
    });

    useOrb.setState({
      project: current,
      history: [],
      future: [futureProject],
      selected: keepId,
      playing: false,
      readOnly: false,
      building: false,
      campaignEditSelection: undefined,
    });

    useOrb.getState().redo();

    expect(useOrb.getState().selected).toBe(keepId);
  });

  it("preserves shared-asset campaignEditSelection handling on redo()", () => {
    const campaignProject = sampleCampaignProject(5);
    const redoneCampaign = projectSchema.parse({
      ...campaignProject,
      revision: 6,
    });
    const campaignEditSelection = {
      projectId: campaignProject.id,
      scope: { kind: "shared-asset" as const, id: "tree" },
    };

    useOrb.setState({
      project: campaignProject,
      history: [],
      future: [redoneCampaign],
      selected: "stale-entity-id",
      playing: false,
      readOnly: false,
      building: false,
      campaignEditSelection,
    });

    useOrb.getState().redo();

    expect(useOrb.getState().selected).toBe("tree-0");
  });
});

it("carries the exact promoted snapshot into the next same-revision cloud save and rejects a false receipt", async () => {
  const original = useOrb.getState().project;
  const remember = vi.fn(async () => true);
  const payloads: Array<{ project: Project; baseSnapshotToken: string }> = [];
  let forged = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url, init) => {
      const payload = JSON.parse(String(init?.body));
      payloads.push(payload);
      return Response.json({
        revision: payload.project.revision,
        snapshotToken: forged
          ? "f".repeat(64)
          : projectSnapshotToken(
              JSON.parse(
                JSON.stringify(committed(projectSchema.parse(payload.project))),
              ),
            ),
      });
    }),
  );
  const journal = createCloudGenerationJournal({
    accountId: "account",
    originProjectId: original.id,
    originBaseline: { revision: original.revision, snapshotToken: VALID_TOKEN },
    isAccountCurrent: () => true,
    setConflict: vi.fn(),
    rememberCloudBaseline: remember,
  });
  const first = {
    ...original,
    title: "First saved contract",
    revision: original.revision + 1,
  };
  useOrb.setState({ project: first });
  await journal.promoteVerified(first, new AbortController().signal);
  const second = { ...first, title: "Same revision with final build checks" };
  useOrb.setState({ project: second });
  await journal.promoteVerified(second, new AbortController().signal);
  expect(payloads[1].baseSnapshotToken).toBe(
    projectSnapshotToken(JSON.parse(JSON.stringify(committed(first)))),
  );
  expect(remember).toHaveBeenCalledTimes(2);
  forged = true;
  await expect(
    journal.promoteVerified(second, new AbortController().signal),
  ).rejects.toThrow("could not be synchronized");
  expect(remember).toHaveBeenCalledTimes(2);
});
