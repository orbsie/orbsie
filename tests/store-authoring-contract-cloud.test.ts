import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  database: new Map<string, unknown>(),
  append: vi.fn(),
  cancel: vi.fn(),
  persist: vi.fn(),
}));

vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(mocks.database.get(key)),
  update: async (key: string, update: (value: unknown) => unknown) => {
    mocks.database.set(key, structuredClone(update(mocks.database.get(key))));
  },
}));
vi.mock("../src/lib/cloud-generation-journal", () => ({
  appendCloudGenerationOperation: mocks.append,
  cancelCloudGenerationRun: mocks.cancel,
}));
vi.mock("../src/lib/local-build-checkpoint", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../src/lib/local-build-checkpoint")
  >()),
  persistLocalBuildCheckpoint: mocks.persist,
}));

import { compileAuthoringPlan } from "../src/lib/authoring-plan";
import { evaluateAuthoringContract } from "../src/lib/authoring-contract";
import {
  clearGenerationDiagnostics,
  readGenerationDiagnostics,
} from "../src/lib/generation-diagnostics-client";
import {
  generationRunSchema,
  type GenerationRun,
} from "../src/lib/generation-journal";
import {
  applyOperation,
  blankProject,
  projectSchema,
  type Envelope,
  type Project,
} from "../src/lib/protocol";
import { useOrb, type GenerationJournalConnection } from "../src/lib/store";
import {
  assertCloudBuildResume,
  type LocalBuildResume,
  type LocalBuildDraft,
} from "../src/lib/local-build-checkpoint";

const connection = {
  provider: "openrouter" as const,
  model: "openai/gpt-6-luna",
  key: "synthetic-fixture",
  authoringPlan: true,
};

function platformPlan(partial = false) {
  return compileAuthoringPlan(
    {
      type: "authoring_plan",
      version: 1,
      intent: "object",
      design: { purpose: "An editable platform", scale: "One metre wide" },
      requirements: [
        {
          id: "width",
          kind: "entity-dimensions",
          target: "platform",
          axis: "x",
          min: 0.99,
          max: 1.01,
        },
        ...(partial
          ? [
              {
                id: "silhouette",
                kind: "visual",
                summary: "A crisp silhouette",
              },
            ]
          : []),
      ],
      steps: [
        {
          id: "build",
          summary: "Build the platform",
          targets: ["platform"],
          dependsOn: [],
          requirements: partial ? ["width", "silhouette"] : ["width"],
        },
      ],
    },
    [],
  );
}

function stubGeneration(records: readonly unknown[]) {
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () =>
      new Response(
        records.map((record) => JSON.stringify(record)).join("\n") + "\n",
        { headers: { "Content-Type": "application/x-ndjson" } },
      ),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function accountJournal(rejectPromotion: boolean) {
  let acknowledged: GenerationRun;
  let cloudSnapshot: Project | undefined;
  let localAtPromotion: Project | undefined;
  const journal = {
    isCurrent: () => true,
    begin: vi.fn(
      async (
        project: Project,
        id: string,
        prompt: string,
        selected?: string,
      ) => {
        acknowledged = generationRunSchema.parse({
          id,
          projectId: project.id,
          sequence: 0,
          state: "running",
          checkpoint: project,
          baseRevision: project.revision,
          cloudBaselineCurrent: true,
          prompt,
          selected,
        });
        cloudSnapshot = structuredClone(project);
        return acknowledged;
      },
    ),
    promoteVerified: vi.fn(async (project: Project, signal: AbortSignal) => {
      signal.throwIfAborted();
      localAtPromotion = (
        mocks.database.get("orbsie-draft") as { project?: Project } | undefined
      )?.project;
      if (rejectPromotion) throw Error("Fixture account CAS failed.");
      cloudSnapshot = structuredClone(project);
    }),
  } satisfies GenerationJournalConnection;
  mocks.append.mockImplementation(async (envelope: Envelope) => {
    const result = applyOperation(acknowledged.checkpoint, envelope, {
      runId: acknowledged.id,
      sequence: acknowledged.sequence,
      seen: new Set(),
    });
    acknowledged = generationRunSchema.parse({
      ...acknowledged,
      sequence: result.cursor.sequence,
      checkpoint: result.project,
      state:
        envelope.command.type === "commit_revision" ? "complete" : "running",
    });
    return acknowledged;
  });
  return {
    journal,
    checkpoint: () => acknowledged,
    cloud: () => cloudSnapshot,
    local: () => localAtPromotion,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.database.clear();
  mocks.append.mockReset();
  mocks.cancel.mockReset().mockResolvedValue(undefined);
  mocks.persist
    .mockReset()
    .mockImplementation(
      async (
        _previous,
        next: LocalBuildDraft,
        signal: AbortSignal,
        isCurrent: () => boolean,
      ) => {
        if (signal.aborted || !isCurrent()) return false;
        mocks.database.set("orbsie-draft", structuredClone(next));
        mocks.database.set("orbsie-history", {
          [next.project.id]: structuredClone(next),
        });
        mocks.database.set("orbsie-library", {
          [next.project.id]: structuredClone(next.project),
        });
        return true;
      },
    );
  clearGenerationDiagnostics();
});

afterEach(() => {
  useOrb.getState().stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("cloud authoring contract persistence", () => {
  function interruptedAccountBuild() {
    const plan = platformPlan(true);
    const project = projectSchema.parse({
      ...blankProject(),
      revision: 2,
      entities: [
        {
          id: "platform",
          label: "Platform",
          position: [0, 0, 0],
          geometry: { kind: "platform", detail: "refined" },
          stage: "ready",
        },
      ],
    });
    project.authoring = {
      plan,
      progress: evaluateAuthoringContract(plan, project),
    };
    const resume = {
      version: 1,
      runId: crypto.randomUUID(),
      sequence: 2,
      prompt: "Build a platform. Make the platform silhouette crisp.",
      plan,
      completedStepIds: ["build"],
      remainingRequirementIds: ["silhouette"],
      cloud: {
        accountId: "fixture-owner",
        baseRevision: 0,
        baseSnapshotToken: "a".repeat(64),
      },
    } satisfies LocalBuildResume;
    return { project, resume };
  }

  it.each(["an allowance refusal", "a lost response"])(
    "keeps the same account checkpoint after reload and %s",
    async (interruption) => {
      const { project, resume } = interruptedAccountBuild();
      mocks.database.set("orbsie-history", {
        [project.id]: { project, buildResume: resume, history: [], future: [] },
      });
      await useOrb.getState().load(project);
      const restored = useOrb.getState().generationRecovery!;
      expect(restored.cloudBuildResume).toMatchObject({
        runId: resume.runId,
        sequence: resume.sequence,
        cloud: resume.cloud,
      });
      const fetch = vi.fn(async () => {
        if (interruption === "a lost response")
          throw Error("Fixture connection lost.");
        return Response.json(
          { error: "No allowance remains", code: "FREE_LIMIT_REACHED" },
          { status: 429 },
        );
      });
      vi.stubGlobal("fetch", fetch);
      const { journal } = accountJournal(false);
      const runConnection = { ...connection, authoringCheckpoints: true };
      await useOrb.getState().run(restored.prompt, runConnection, {
        ...journal,
        accountId: "different-owner",
        checkpointBase: () => resume.cloud,
      });
      expect(journal.begin).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
      const run = useOrb.getState().run(restored.prompt, runConnection, {
        ...journal,
        accountId: resume.cloud.accountId,
        checkpointBase: () => resume.cloud,
      });
      await vi.advanceTimersByTimeAsync(1500);
      expect(await run).toBeUndefined();
      expect(journal.begin).toHaveBeenCalledTimes(1);
      expect(journal.begin.mock.calls[0][0]).toEqual(project);
      expect(journal.begin.mock.calls[0][3]).toBeUndefined();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(useOrb.getState().project).toEqual(project);
      expect(useOrb.getState().generationRecovery?.cloudBuildResume).toEqual(
        restored.cloudBuildResume,
      );
    },
  );

  it("saves an acknowledged account milestone while rolling back a damaged detail record", async () => {
    await useOrb.getState().load(blankProject());
    const { resume } = interruptedAccountBuild();
    const { journal, checkpoint } = accountJournal(false);
    const fetch = stubGeneration([
      resume.plan,
      {
        type: "reserve_entity",
        entity: { id: "platform", label: "Platform", position: [0, 0, 0] },
      },
      {
        type: "set_geometry",
        id: "platform",
        geometry: { kind: "platform", detail: "refined" },
      },
      { type: "authoring_step", version: 1, stepId: "build" },
      {
        type: "reserve_entity",
        entity: {
          id: "provisional",
          label: "Provisional",
          position: [3, 0, 0],
        },
      },
      { error: "Fixture connection lost.", failure: "stream-error" },
    ]);
    const build = useOrb.getState().run(
      "Build a one-metre platform",
      {
        ...connection,
        authoringCheckpoints: true,
      },
      {
        ...journal,
        accountId: resume.cloud.accountId,
        checkpointBase: () => resume.cloud,
      },
    );
    await vi.advanceTimersByTimeAsync(1500);
    expect(await build).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(journal.promoteVerified).not.toHaveBeenCalled();
    expect(checkpoint().checkpoint.entities.map(({ id }) => id)).toEqual([
      "platform",
      "provisional",
    ]);
    const checked = useOrb.getState().project;
    expect(checked.entities.map(({ id }) => id)).toEqual(["platform"]);
    expect(
      useOrb.getState().generationRecovery?.cloudBuildResume,
    ).toMatchObject({
      runId: checkpoint().id,
      cloud: resume.cloud,
      sequence: 2,
    });
    expect(mocks.persist).toHaveBeenCalledTimes(1);
    await useOrb.getState().load(checked);
    expect(
      useOrb.getState().generationRecovery?.cloudBuildResume,
    ).toMatchObject({
      runId: checkpoint().id,
      cloud: resume.cloud,
      sequence: 2,
    });
  });

  it("refuses a stale account token, another journal run, or a superseding completed run", () => {
    const { project, resume } = interruptedAccountBuild();
    const account = resume.cloud.accountId;
    const baseline = {
      revision: 0,
      snapshotToken: resume.cloud.baseSnapshotToken,
    };
    const run = generationRunSchema.parse({
      id: resume.runId,
      projectId: project.id,
      sequence: 2,
      state: "interrupted",
      checkpoint: project,
      prompt: resume.prompt,
      baseRevision: 0,
      cloudBaselineCurrent: true,
    });
    expect(() =>
      assertCloudBuildResume(resume, project, account, baseline, run),
    ).not.toThrow();
    expect(() =>
      assertCloudBuildResume(
        resume,
        project,
        account,
        { ...baseline, snapshotToken: "b".repeat(64) },
        run,
      ),
    ).toThrow();
    expect(() =>
      assertCloudBuildResume(resume, project, account, baseline, {
        ...run,
        id: crypto.randomUUID(),
      }),
    ).toThrow();
    expect(() =>
      assertCloudBuildResume(resume, project, account, baseline, {
        ...run,
        state: "complete",
      }),
    ).toThrow();
    expect(() =>
      assertCloudBuildResume(
        { ...resume, finalPartial: true },
        project,
        account,
        baseline,
        { ...run, state: "complete" },
      ),
    ).not.toThrow();
  });

  it.each(["verified", "partial", "cloud-failure"] as const)(
    "preserves the local final build and reports a %s cloud outcome",
    async (outcome) => {
      await useOrb.getState().load(blankProject());
      const plan = platformPlan(outcome === "partial");
      const fetch = stubGeneration([
        plan,
        {
          type: "reserve_entity",
          entity: { id: "platform", label: "Platform", position: [0, 0, 0] },
        },
        {
          type: "set_geometry",
          id: "platform",
          geometry: { kind: "platform", detail: "refined" },
        },
        { type: "commit_revision", message: "The platform is ready." },
      ]);
      const { journal, checkpoint, cloud, local } = accountJournal(
        outcome === "cloud-failure",
      );
      const run = useOrb
        .getState()
        .run("Build a one-metre platform", connection, journal);
      await vi.advanceTimersByTimeAsync(1_500);
      const result = await run;

      const state = useOrb.getState();
      const project = state.project;
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(journal.begin).toHaveBeenCalledTimes(1);
      expect(
        mocks.append.mock.calls.map(([envelope]) => envelope.command.type),
      ).toEqual(["reserve_entity", "set_geometry", "commit_revision"]);
      expect(mocks.cancel).not.toHaveBeenCalled();
      expect(checkpoint()).toMatchObject({ sequence: 3, state: "complete" });
      expect(checkpoint().checkpoint.entities).toEqual(project.entities);
      expect(checkpoint().checkpoint.authoring).toBeUndefined();
      expect(project.authoring).toMatchObject({
        plan,
        progress: {
          revision: project.revision,
          status: outcome === "partial" ? "partial" : "verified",
          results: expect.arrayContaining([
            {
              requirementId: "width",
              status: "verified",
              observed: { meters: 1 },
            },
          ]),
        },
      });
      expect(journal.promoteVerified).toHaveBeenCalledExactlyOnceWith(
        project,
        expect.any(AbortSignal),
      );
      expect(local()).toEqual(project);
      expect(mocks.database.get("orbsie-draft")).toMatchObject({ project });
      expect(state.saved).toBe(true);
      expect(state.building).toBe(false);
      const diagnostic = readGenerationDiagnostics().find(
        (entry) => entry.kind === "generation",
      );
      if (outcome === "cloud-failure") {
        expect(result).toBeUndefined();
        expect(cloud()?.authoring).toBeUndefined();
        expect(state.generationRecovery).toBeUndefined();
        expect(state.authoringActivity.at(-1)).toMatchObject({
          kind: "failed",
          message: expect.stringMatching(/cloud|account/i),
        });
        expect(diagnostic).toMatchObject({
          terminal: { reason: "completion-record-failure" },
        });
      } else {
        expect(cloud()).toEqual(project);
        expect(diagnostic).toMatchObject({ terminal: { reason: "completed" } });
        if (outcome === "verified")
          expect(result).toEqual({
            projectId: project.id,
            revision: project.revision,
          });
        else {
          expect(result).toBeUndefined();
          expect(state.generationRecovery?.localBuildCheckpoint).toBe(true);
        }
      }
    },
  );

  it("promotes a revised contract after acknowledging a selected edit against its original plan", async () => {
    const priorPlan = platformPlan();
    const before = projectSchema.parse({
      ...blankProject(),
      revision: 8,
      entities: [
        {
          id: "platform",
          label: "Platform",
          position: [0, 0, 0],
          scale: [1, 1, 1],
          color: "#226633",
          stage: "ready",
          geometry: { kind: "platform" },
        },
      ],
    });
    const plan = {
      ...priorPlan,
      requirements: [
        ...priorPlan.requirements,
        {
          id: "finish",
          kind: "entity-material",
          target: "platform",
          color: "#226633",
        } as const,
      ],
      steps: priorPlan.steps.map((step) => ({
        ...step,
        requirements: [...step.requirements, "finish"],
      })),
    };
    await useOrb.getState().load({
      ...before,
      authoring: { plan, progress: evaluateAuthoringContract(plan, before) },
    });
    const color = "#224488";
    const proposal = {
      ...priorPlan,
      requirements: [
        { id: "repaint", kind: "entity-material", target: "platform", color },
      ],
      steps: priorPlan.steps.map((step) => ({
        ...step,
        requirements: ["repaint"],
      })),
    };
    const fetch = stubGeneration([
      proposal,
      { type: "set_material", id: "platform", color },
      { type: "commit_revision", message: "Paint applied." },
    ]);
    const { journal, checkpoint, cloud } = accountJournal(false);
    const run = useOrb
      .getState()
      .run("Paint this blue", connection, journal, undefined, "platform");
    await vi.advanceTimersByTimeAsync(1_500);
    const result = await run;

    const finalized = useOrb.getState().project;
    expect(result).toEqual({
      projectId: before.id,
      revision: before.revision + 2,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(checkpoint().checkpoint.authoring).toEqual({ plan });
    expect(checkpoint().checkpoint.entities).toEqual(finalized.entities);
    expect(cloud()).toEqual(finalized);
    expect(cloud()?.authoring).toMatchObject({
      plan: {
        ...plan,
        requirements: [
          plan.requirements[0],
          { id: "finish", kind: "entity-material", target: "platform", color },
        ],
      },
      progress: { revision: finalized.revision, status: "verified" },
    });
  });
});
