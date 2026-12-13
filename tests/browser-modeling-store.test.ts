import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  browserBuild: vi.fn(),
  proceduralEvaluate: vi.fn(),
  db: new Map<string, unknown>(),
}));

vi.mock("../src/lib/browser-modeling-connection", () => ({
  buildBrowserModel: mocks.browserBuild,
}));
vi.mock("../src/lib/browser-procedural-queue", () => ({
  evaluateBrowserProceduralInWorker: mocks.proceduralEvaluate,
}));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(mocks.db.get(key)),
  clear: async () => mocks.db.clear(),
  update: async (key: string, change: (value: unknown) => unknown) => {
    mocks.db.set(key, structuredClone(change(mocks.db.get(key))));
  },
}));

import { fixtureEntities } from "../src/lib/fixtures";
import { useOrb } from "../src/lib/store";
import { blankProject, commandSchema } from "../src/lib/protocol";
import { assertModelingCommand } from "../src/lib/modeling-policy";
import { BrowserModelAssetSizeBudgetError } from "../src/lib/browser-modeling-glb";
import { BrowserModelBuildError } from "../src/lib/browser-modeling-errors";
import { BrowserModelWorkerError } from "../src/lib/browser-modeling-queue";
import { readGenerationDiagnostics } from "../src/lib/generation-diagnostics-client";

const browserMetadata = {
  version: 1,
  sha256: "b".repeat(64),
  bytes: 1024,
  source: "browser-manifold" as const,
  kernelVersion: "3.3.2",
  bounds: {
    min: [-1, -1, -1] as [number, number, number],
    max: [1, 1, 1] as [number, number, number],
  },
  createdAt: "2026-09-08T00:00:00.000Z",
};
const browserJob = {
  backend: "browser-manifold" as const,
  recipe: {
    version: 1 as const,
    revision: 0,
    output: "box",
    nodes: [
      {
        id: "box",
        kind: "box" as const,
        size: [2, 2, 2] as [number, number, number],
      },
    ],
  },
};
const localJob = {
  version: 1 as const,
  parts: [{ id: "body", shape: "box" as const, color: "#ffffff" }],
};

beforeEach(() => {
  mocks.db.clear();
  vi.stubGlobal("Worker", class {});
  mocks.browserBuild.mockReset().mockResolvedValue(browserMetadata);
  mocks.proceduralEvaluate.mockReset();
  const project = { ...blankProject(), entities: [fixtureEntities()[0]] };
  useOrb.getState().load(project);
  useOrb.getState().set({
    selected: project.entities[0].id,
  });
});

afterEach(() => {
  useOrb.getState().stop();
  vi.unstubAllGlobals();
});

function relay(job: unknown) {
  const command = commandSchema.parse({
    type: "set_geometry",
    id: useOrb.getState().project.entities[0].id,
    geometry: { kind: "generated", detail: "refined", job },
  });
  const fetcher = vi.fn<typeof fetch>(
    async () =>
      new Response(
        JSON.stringify(command) +
          '\n{"type":"commit_revision","message":"Built in browser"}\n',
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

const proceduralSource = {
  version: 1 as const,
  language: "quickjs" as const,
  seed: 7,
  code: `({version:1,revision:0,output:"box",nodes:[{id:"box",kind:"box",size:[2,2,2]}]})`,
};
const proceduralRecipe = browserJob.recipe;

function relayProcedural(source = proceduralSource) {
  const command = {
    type: "set_geometry" as const,
    id: useOrb.getState().project.entities[0].id,
    geometry: {
      kind: "generated" as const,
      detail: "refined" as const,
      job: { backend: "browser-procedural" as const, source },
    },
  };
  const fetcher = vi.fn<typeof fetch>(
    async () =>
      new Response(
        JSON.stringify(command) +
          '\n{"type":"commit_revision","message":"Built procedurally"}\n',
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

it("accepts a browser-manifold recipe without a Blender companion", async () => {
  const fetcher = relay(browserJob);
  await useOrb.getState().run("Build this browser model");
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({
    browserModeling: true,
    localModeling: false,
  });
  expect(mocks.browserBuild).toHaveBeenCalledOnce();
  expect(mocks.browserBuild.mock.calls[0][0]).toEqual(browserJob.recipe);
  expect(mocks.browserBuild.mock.calls[0][1]).toMatchObject({
    color: "#6d9d58",
  });
  expect(useOrb.getState().project.entities[0].geometry).toMatchObject({
    kind: "generated",
    model: browserMetadata,
  });
});

it("carries a bounded browser build rejection into the next correction request", async () => {
  const original = structuredClone(
    useOrb.getState().project.entities[0].geometry,
  );
  mocks.browserBuild.mockRejectedValueOnce(
    new Error(
      "[browser-modeling-kernel] node compose contains touching or overlapping solids.",
    ),
  );
  relay(browserJob);
  await useOrb.getState().run("Build the selected shape");

  expect(useOrb.getState().project.entities[0].geometry).toEqual(original);
  expect(useOrb.getState().error).toBe(
    "The generated geometry could not be built. Your last working scene is safe.",
  );
  expect(useOrb.getState().modelingFeedback).toEqual({
    version: 1,
    projectId: useOrb.getState().project.id,
    entityId: useOrb.getState().project.entities[0].id,
    backend: "browser-manifold",
    nodeId: "compose",
    error:
      "[browser-modeling-kernel] node compose contains touching or overlapping solids.",
    recipe: browserJob.recipe,
  });

  const corrected = relay(browserJob);
  await useOrb.getState().run("Fix the rejected shape and continue");
  expect(
    JSON.parse(String(corrected.mock.calls[0][1]?.body)).modelingFeedback,
  ).toEqual({
    version: 1,
    projectId: useOrb.getState().project.id,
    entityId: useOrb.getState().project.entities[0].id,
    backend: "browser-manifold",
    nodeId: "compose",
    error:
      "[browser-modeling-kernel] node compose contains touching or overlapping solids.",
    recipe: browserJob.recipe,
  });
  expect(useOrb.getState().modelingFeedback).toBeUndefined();
});

it("reports asset budget failures with a typed reason and retains the editable geometry", async () => {
  const scene = useOrb.getState().project;
  const failure = new BrowserModelAssetSizeBudgetError();
  failure.message = "Private fixture geometry detail";
  mocks.browserBuild.mockRejectedValueOnce(failure);
  relay(browserJob);

  await useOrb.getState().run("Build the selected shape");

  expect(useOrb.getState().project).toEqual(scene);
  expect(useOrb.getState().error).toContain(
    "more geometry than one object can save",
  );
  const diagnostic = readGenerationDiagnostics().findLast(
    (entry) => entry.kind === "generation",
  );
  expect(diagnostic).toMatchObject({
    terminal: {
      reason: "parser-failure",
      sceneFailure: {
        commandType: "set_geometry",
        operation: 1,
        protocolSubreason: "generated-asset-size-budget",
      },
    },
  });
  expect(JSON.stringify(diagnostic)).not.toContain(failure.message);
});

it.each([
  [
    new BrowserModelBuildError(
      { stage: "asset-bake", code: "mesh-workload" },
      new Error("Private recipe detail"),
    ),
    { stage: "asset-bake", code: "mesh-workload" },
  ],
  [
    new BrowserModelWorkerError("timeout", "Private worker detail"),
    { stage: "manifold-worker", code: "timeout" },
  ],
])(
  "records a safe stage and code for a prepared model failure",
  async (rejection, modelingFailure) => {
    const baseline = useOrb.getState().project;
    mocks.browserBuild.mockRejectedValueOnce(rejection);
    relay(browserJob);
    await useOrb.getState().run("Build the selected shape");
    expect(useOrb.getState().project).toEqual(baseline);
    const report = readGenerationDiagnostics().findLast(
      (entry) => entry.kind === "generation",
    );
    expect(report?.terminal).toMatchObject({
      reason: "parser-failure",
      sceneFailure: {
        commandType: "set_geometry",
        operation: 1,
        modelingFailure,
      },
    });
    expect(JSON.stringify(report)).not.toContain(rejection.message);
    expect(JSON.stringify(report)).not.toContain(
      JSON.stringify(browserJob.recipe),
    );
  },
);

it("retains sanitized paths when baked model metadata fails validation", async () => {
  mocks.browserBuild.mockResolvedValueOnce({
    ...browserMetadata,
    sha256: "PRIVATE_INVALID_HASH",
  });
  relay(browserJob);
  await useOrb.getState().run("Build the selected shape");
  const report = readGenerationDiagnostics().findLast(
    (entry) => entry.kind === "generation",
  );
  expect(report?.terminal?.sceneFailure).toMatchObject({
    commandType: "set_geometry",
    modelingFailure: { stage: "command-schema", code: "validation" },
    issues: expect.arrayContaining([
      expect.objectContaining({ path: ["geometry", "model", "sha256"] }),
    ]),
  });
  expect(JSON.stringify(report)).not.toContain("PRIVATE_INVALID_HASH");
});

it("does not leak feedback when loading another project or resetting local data", async () => {
  mocks.browserBuild.mockRejectedValueOnce(new Error("node box failed"));
  relay(browserJob);
  await useOrb.getState().run("Fail in project A");
  expect(useOrb.getState().modelingFeedback?.projectId).toBe(
    useOrb.getState().project.id,
  );

  const projectB = {
    ...blankProject(),
    id: "project-b",
    entities: [fixtureEntities()[1]],
  };
  await useOrb.getState().load(projectB);
  expect(useOrb.getState().modelingFeedback).toBeUndefined();

  mocks.browserBuild.mockRejectedValueOnce(new Error("node box failed"));
  relay(browserJob);
  await useOrb.getState().run("Fail in project B");
  expect(useOrb.getState().modelingFeedback?.projectId).toBe("project-b");
  await useOrb.getState().resetLocalData();
  expect(useOrb.getState().modelingFeedback).toBeUndefined();
});

it("clears feedback when the current project is replaced or its failed entity is removed", async () => {
  mocks.browserBuild.mockRejectedValueOnce(new Error("node box failed"));
  relay(browserJob);
  await useOrb.getState().run("Fail before replacing the entity");
  const project = useOrb.getState().project;
  expect(useOrb.getState().modelingFeedback).toBeDefined();
  useOrb.getState().set({
    project: { ...project, entities: [] },
  });
  expect(useOrb.getState().modelingFeedback).toBeUndefined();
});

it("executes procedural source, hashes it, and commits only the canonical browser job", async () => {
  mocks.proceduralEvaluate.mockResolvedValue(proceduralRecipe);
  const fetcher = relayProcedural();
  await useOrb.getState().run("Build this procedural browser model");
  expect(fetcher).toHaveBeenCalledOnce();
  expect(mocks.proceduralEvaluate).toHaveBeenCalledWith(
    proceduralSource,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(mocks.browserBuild).toHaveBeenCalledWith(
    proceduralRecipe,
    expect.objectContaining({ color: "#6d9d58" }),
  );
  const geometry = useOrb.getState().project.entities[0].geometry;
  expect(geometry).toMatchObject({
    kind: "generated",
    job: {
      backend: "browser-manifold",
      recipe: proceduralRecipe,
      authoring: {
        source: proceduralSource,
        sourceHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
    },
    model: browserMetadata,
  });
  expect(JSON.stringify(geometry)).not.toContain("browser-procedural");
});

it("preserves the last good geometry when procedural evaluation rejects", async () => {
  mocks.proceduralEvaluate.mockRejectedValue(new Error("invalid recipe"));
  const original = structuredClone(
    useOrb.getState().project.entities[0].geometry,
  );
  relayProcedural();
  await useOrb.getState().run("Try a malformed procedural model");
  expect(useOrb.getState().project.entities[0].geometry).toEqual(original);
  expect(mocks.browserBuild).not.toHaveBeenCalled();
});

it("loads retained procedural authoring metadata without re-running QuickJS", async () => {
  const saved = structuredClone(useOrb.getState().project);
  saved.entities[0] = {
    ...saved.entities[0],
    stage: "ready",
    geometry: {
      kind: "generated",
      collision: "none",
      detail: "refined",
      job: {
        backend: "browser-manifold",
        recipe: proceduralRecipe,
        authoring: {
          source: proceduralSource,
          sourceHash: "a".repeat(64),
        },
      },
      model: { ...browserMetadata, version: 1 as const },
    },
  };
  await useOrb.getState().load(saved);
  expect(useOrb.getState().project.entities[0].geometry).toMatchObject({
    job: {
      backend: "browser-manifold",
      authoring: { source: proceduralSource },
    },
  });
  expect(mocks.proceduralEvaluate).not.toHaveBeenCalled();
  expect(mocks.browserBuild).not.toHaveBeenCalled();
});

it("cancels procedural evaluation without committing a partial source job", async () => {
  let finish!: (recipe: typeof proceduralRecipe) => void;
  mocks.proceduralEvaluate.mockImplementation(
    () => new Promise((resolve) => (finish = resolve)),
  );
  const original = structuredClone(
    useOrb.getState().project.entities[0].geometry,
  );
  relayProcedural();
  const running = useOrb.getState().run("Start a slow procedural model");
  await vi.waitFor(() =>
    expect(mocks.proceduralEvaluate).toHaveBeenCalledOnce(),
  );
  useOrb.getState().stop();
  finish(proceduralRecipe);
  await running;
  expect(useOrb.getState().project.entities[0].geometry).toEqual(original);
  expect(mocks.browserBuild).not.toHaveBeenCalled();
});

it("keeps the previous geometry when a browser build resolves after cancellation", async () => {
  let finish!: (metadata: typeof browserMetadata) => void;
  mocks.browserBuild.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  relay(browserJob);
  const original = structuredClone(
    useOrb.getState().project.entities[0].geometry,
  );
  const running = useOrb.getState().run("Build this browser model");
  await vi.waitFor(() => expect(mocks.browserBuild).toHaveBeenCalledOnce());
  useOrb.getState().stop();
  finish(browserMetadata);
  await running;
  expect(useOrb.getState().project.entities[0].geometry).toEqual(original);
});

it("ignores a browser build that resolves after loading another project", async () => {
  let finish!: (metadata: typeof browserMetadata) => void;
  let buildSignal: AbortSignal | undefined;
  mocks.browserBuild.mockImplementation((_recipe, options) => {
    buildSignal = options.signal;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  relay(browserJob);
  const running = useOrb.getState().run("Build this browser model");
  await vi.waitFor(() => expect(mocks.browserBuild).toHaveBeenCalledOnce());
  const outgoingProject = useOrb.getState().project;
  const loaded = {
    ...blankProject(),
    id: "loaded-world",
    entities: [fixtureEntities()[1]],
  };
  const readHistoryFor = useOrb.getState().readHistoryFor;
  let resumeHistory!: () => void;
  let historyReadStarted!: () => void;
  const historyRead = new Promise<void>((resolve) => {
    historyReadStarted = resolve;
  });
  const waitForHistory = new Promise<void>((resolve) => {
    resumeHistory = resolve;
  });
  useOrb.setState({
    readHistoryFor: async () => {
      historyReadStarted();
      await waitForHistory;
      return undefined;
    },
  });
  let loading: Promise<boolean> | undefined;
  let buildFinished = false;
  try {
    loading = useOrb.getState().load(loaded);
    await historyRead;
    expect(buildSignal?.aborted).toBe(true);

    // The builder ignores cancellation. Its late result must not apply while
    // load is still waiting for local history.
    finish(browserMetadata);
    buildFinished = true;
    await running;
    expect(useOrb.getState().project).toBe(outgoingProject);

    resumeHistory();
    await expect(loading).resolves.toBe(true);
    expect(useOrb.getState().project.id).toBe(loaded.id);
    expect(useOrb.getState().project.entities).toEqual(loaded.entities);
  } finally {
    resumeHistory();
    if (!buildFinished) {
      finish(browserMetadata);
      await running;
    }
    if (loading) await loading;
    useOrb.setState({ readHistoryFor });
  }
});

it("keeps the newer run when an older browser build resolves late", async () => {
  const oldMetadata = browserMetadata;
  const newMetadata = { ...browserMetadata, sha256: "d".repeat(64) };
  const finishes: ((metadata: typeof browserMetadata) => void)[] = [];
  mocks.browserBuild.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishes.push(resolve);
      }),
  );
  relay(browserJob);
  const oldRun = useOrb.getState().run("Build the first browser model");
  await vi.waitFor(() => expect(mocks.browserBuild).toHaveBeenCalledOnce());
  relay(browserJob);
  const newRun = useOrb.getState().run("Build the newer browser model");
  await vi.waitFor(() => expect(mocks.browserBuild).toHaveBeenCalledTimes(2));
  finishes[0](oldMetadata);
  await Promise.resolve();
  finishes[1](newMetadata);
  await Promise.all([oldRun, newRun]);
  expect(useOrb.getState().project.entities[0].geometry).toMatchObject({
    model: newMetadata,
  });
});

it("rejects legacy jobs without invoking an external builder", async () => {
  relay(localJob);
  await useOrb.getState().run("Build this local model");
  expect(useOrb.getState().error).toBe(
    "The model returned a scene change that could not be applied. Your last working scene is safe.",
  );
  expect(mocks.browserBuild).not.toHaveBeenCalled();
});

it("rejects browser metadata attached to a legacy job and Blender metadata attached to a browser job", () => {
  expect(() =>
    commandSchema.parse({
      type: "set_geometry",
      id: "tree-0",
      geometry: {
        kind: "generated",
        detail: "refined",
        job: localJob,
        model: browserMetadata,
      },
    }),
  ).toThrow("local-blender");
  expect(() =>
    commandSchema.parse({
      type: "set_geometry",
      id: "tree-0",
      geometry: {
        kind: "generated",
        detail: "refined",
        job: browserJob,
        model: {
          ...browserMetadata,
          source: "local-blender",
          blenderVersion: "4.0.2",
          kernelVersion: undefined,
        },
      },
    }),
  ).toThrow("browser-manifold");
});

it("rejects provider-supplied browser identities and coarse browser jobs", () => {
  const withModel = commandSchema.parse({
    type: "set_geometry",
    id: "tree-0",
    geometry: {
      kind: "generated",
      detail: "refined",
      job: browserJob,
      model: browserMetadata,
    },
  });
  expect(() => assertModelingCommand(withModel, false, true)).toThrow(
    "browser builder",
  );
  const coarse = commandSchema.parse({
    type: "set_geometry",
    id: "tree-0",
    geometry: { kind: "generated", detail: "coarse", job: browserJob },
  });
  expect(() => assertModelingCommand(coarse, false, true)).toThrow("refined");
  expect(() => assertModelingCommand(coarse, false)).toThrow("unavailable");
});
