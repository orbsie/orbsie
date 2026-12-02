import { beforeEach, expect, it, vi } from "vitest";
import {
  compileCampaignPlan,
  toCampaignManifest,
} from "../src/lib/campaign-authoring-plan";
import type { CampaignClientInput } from "../src/lib/campaign-client";
import { campaignLevelProject } from "../src/lib/campaign-world";
import { fixtureEntities } from "../src/lib/fixtures";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import type { CampaignAuthoringResult } from "../src/lib/server/campaign-authoring";
import { useOrb } from "../src/lib/store";

const mocks = vi.hoisted(() => ({
  edit: vi.fn(),
  create: vi.fn(),
  resume:
    vi.fn<
      (input: CampaignClientInput) => Promise<CampaignAuthoringResult<unknown>>
    >(),
  persist: vi.fn(async () => true),
  drafts: new Map<string, unknown>(),
}));

vi.mock("../src/lib/campaign-client", () => ({
  createCampaignFromPrompt: mocks.create,
  editCampaignFromPrompt: mocks.edit,
  resumeCampaignFromProject: mocks.resume,
}));
vi.mock("../src/lib/local-build-checkpoint", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../src/lib/local-build-checkpoint")
  >()),
  persistLocalBuildCheckpoint: mocks.persist,
}));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(mocks.drafts.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) =>
    void mocks.drafts.set(key, structuredClone(change(mocks.drafts.get(key)))),
  del: async (key: string) => void mocks.drafts.delete(key),
}));

const plan = compileCampaignPlan({
  version: 1,
  levels: ["dock", "market", "house"].map((id) => ({
    id,
    label: id[0].toUpperCase() + id.slice(1),
    controller: "continuous",
    entry: "Start at the gate.",
    objectives: [{ id: "exit", description: "Find the exit." }],
    dependsOn: [],
    sharedAssetIds: ["tree"],
  })),
  startLevelId: "dock",
  transitions: [
    { id: "to-market", fromLevelId: "dock", toLevelId: "market" },
    { id: "to-house", fromLevelId: "market", toLevelId: "house" },
  ],
  finishLevelIds: ["house"],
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
const prompt = "Make a three-level campaign.";
const connection = {
  provider: "openrouter",
  model: "deepseek/test",
  key: "fixture-key",
};
const resumeConnection = { ...connection, campaignResume: true };

function partialCampaign() {
  return projectSchema.parse({
    ...blankProject(),
    revision: 11,
    entities: fixtureEntities().slice(0, 2),
    messages: [{ role: "user", text: prompt }],
    game: { rules: [], variables: [] },
    campaign: {
      status: "partial",
      plan,
      manifest: toCampaignManifest(plan),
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

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.drafts.clear();
  const state = useOrb.getState();
  await state.load(partialCampaign());
  await state.save();
});

it("keeps scoped authoring separate, and keeps the saved project and selection through failed resume admission", async () => {
  const initial = useOrb.getState();
  const campaignEditSelection = {
    projectId: initial.project.id,
    scope: { kind: "shared-asset", id: "tree" } as const,
  };
  initial.set({ campaignEditSelection });
  mocks.edit.mockResolvedValueOnce({ status: "failed" });
  await initial.run("Make this tree taller.", {
    ...connection,
    campaignScope: campaignEditSelection.scope,
  });
  expect(mocks.edit).toHaveBeenCalledOnce();
  expect(mocks.resume).not.toHaveBeenCalled();

  await initial.load(initial.project);
  expect(mocks.resume).not.toHaveBeenCalled();
  initial.set({ campaignEditSelection });
  const saved = useOrb.getState().project;
  mocks.resume.mockImplementationOnce(async (input) => {
    expect(input.project).toBe(saved);
    expect(input.prompt).toBe(prompt);
    expect(useOrb.getState()).toMatchObject({
      building: true,
      saved: true,
      selected: "tree-0",
    });
    return {
      status: "failed",
      revision: saved.revision,
      stages: [],
      elapsedMs: 1,
      calls: 0,
      failure: { reason: "admission" },
    };
  });
  await initial.run(prompt, resumeConnection);

  expect(mocks.resume).toHaveBeenCalledOnce();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(useOrb.getState()).toMatchObject({
    building: false,
    saved: true,
    campaignEditSelection,
    selected: "tree-0",
  });
  expect(useOrb.getState().project).toBe(saved);
  expect(useOrb.getState().error).toContain("could not start");
});

it("does not run a resume for an unsaved project or without verification for the opening level", async () => {
  const state = useOrb.getState();
  const project = state.project;
  state.set({ saved: false });
  await state.run(prompt, resumeConnection);
  state.set({
    project: {
      ...project,
      campaign: { ...project.campaign!, entryVerification: undefined },
    },
    saved: true,
  });
  await state.run(prompt, resumeConnection);
  expect(mocks.resume).not.toHaveBeenCalled();
  expect(mocks.edit).not.toHaveBeenCalled();
});

it("keeps play and the new checkpoint when a resumed run is stopped", async () => {
  const initial = useOrb.getState();
  const project = initial.project;
  const playback = {
    ownerProjectId: project.id,
    levelId: "dock",
    project: campaignLevelProject(project, "dock")!,
    attempt: 3,
    paused: true,
    onCheckpoint: vi.fn(),
    onWin: vi.fn(),
  };
  initial.set({ playing: true, campaignPlayback: playback, gameScore: 5 });
  const cancelled = Promise.withResolvers<CampaignAuthoringResult<unknown>>();
  const campaign = project.campaign!;
  const next: Project = {
    ...project,
    revision: project.revision + 1,
    campaign: {
      ...campaign,
      status: "building",
      levels: [
        {
          id: "market",
          revision: project.revision + 1,
          verification: campaign.entryVerification,
          scene: {
            entities: [],
            environment: project.environment,
            game: project.game!,
          },
        },
      ],
    },
  };
  mocks.resume.mockImplementationOnce(async (input) => {
    input.stageRequested?.(plan.levels[1]);
    const persisted = await input.commit({
      project: next,
      expectedRevision: project.revision,
      operationId: "market",
      signal: input.signal,
    });
    input.signal.addEventListener(
      "abort",
      () => {
        cancelled.resolve({
          status: "cancelled",
          revision: next.revision,
          stages: [],
          elapsedMs: 1,
          calls: 1,
        });
      },
      { once: true },
    );
    expect(persisted).toBe(true);
    return cancelled.promise;
  });

  const run = initial.run(prompt, resumeConnection);
  await vi.waitFor(() => expect(useOrb.getState().project).toEqual(next));
  expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
    "Building Market",
  );
  expect(useOrb.getState().campaignPlayback).toBe(playback);
  expect(useOrb.getState().gameScore).toBe(5);
  useOrb.getState().stop();
  await run;
  await vi.waitFor(() => expect(useOrb.getState().saved).toBe(true));

  const stopped = useOrb.getState();
  expect(stopped.project).toEqual({
    ...next,
    revision: next.revision + 1,
    campaign: { ...next.campaign, status: "partial" },
  });
  expect(stopped.campaignPlayback).toBe(playback);
  expect(stopped.building).toBe(false);
  expect(stopped.notice).toContain("Your verified levels are playable.");
  expect(stopped.authoringActivity.at(-1)).toMatchObject({
    kind: "cancelled",
    revision: stopped.project.revision,
  });
});
