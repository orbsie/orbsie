import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  append: vi.fn(),
  cancel: vi.fn(),
  upload: vi.fn(),
  browserBuild: vi.fn(),
  db: new Map<string, unknown>(),
}));
vi.mock("../src/lib/cloud-generation-journal", () => ({
  appendCloudGenerationOperation: mocks.append,
  cancelCloudGenerationRun: mocks.cancel,
}));
vi.mock("../src/lib/cloud-generated-models", () => ({
  uploadCloudGeneratedModels: mocks.upload,
  downloadCloudGeneratedModels: async () => true,
}));
vi.mock("../src/lib/browser-modeling-connection", () => ({
  buildBrowserModel: mocks.browserBuild,
}));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(mocks.db.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    mocks.db.set(key, structuredClone(change(mocks.db.get(key))));
  },
}));
import { getExperienceMetrics } from "../src/lib/experience-metrics";
import { useOrb, type GenerationJournalConnection } from "../src/lib/store";
import {
  clearGenerationDiagnostics,
  readGenerationDiagnostics,
} from "../src/lib/generation-diagnostics-client";
import {
  applyOperation,
  commandSchema,
  blankProject,
  type Command,
  type Group,
  type Envelope,
} from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";
import {
  generationRunSchema,
  type GenerationRun,
} from "../src/lib/generation-journal";
let durable: GenerationRun;
let current: boolean;
const journal: GenerationJournalConnection = {
  isCurrent: () => current,
  begin: async (project, id, prompt, selected) =>
    (durable = {
      id,
      projectId: project.id,
      sequence: 0,
      state: "running",
      checkpoint: project,
      prompt,
      selected,
      baseRevision: project.revision,
      cloudBaselineCurrent: true,
    }),
};
const connection = { provider: "free" as const, model: "", key: "" };
const browserMetadata = {
  version: 1,
  sha256: "a".repeat(64),
  bytes: 32,
  source: "browser-manifold" as const,
  kernelVersion: "3.3.2",
  bounds: { min: [0, 0, 0], max: [1, 1, 1] },
  createdAt: "2026-09-08T00:00:00.000Z",
};
const browserJob = {
  backend: "browser-manifold" as const,
  recipe: {
    version: 1 as const,
    revision: 0,
    output: "box" as const,
    nodes: [
      {
        id: "box",
        kind: "box" as const,
        size: [2, 2, 2] as [number, number, number],
      },
    ],
  },
};
function accept(envelope: Envelope) {
  durable = generationRunSchema.parse({
    ...durable,
    sequence: envelope.sequence,
    state: envelope.command.type === "commit_revision" ? "complete" : "running",
    checkpoint: applyOperation(durable.checkpoint, envelope, {
      runId: durable.id,
      sequence: durable.sequence,
      seen: new Set(),
    }).project,
  });
  return durable;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function streamedGeneration() {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  const fetcher = vi.fn<typeof fetch>(
    async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            stream = controller;
          },
        }),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  return {
    async ready() {
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    },
    send(...records: unknown[]) {
      for (const record of records)
        stream.enqueue(encoder.encode(JSON.stringify(record) + "\n"));
    },
    close() {
      try {
        stream.close();
      } catch {}
    },
  };
}
const commitGeometry = {
  type: "commit_revision",
  message: "The assembly is ready.",
};
function reservation(id: string, color: string) {
  return {
    type: "reserve_entity",
    entity: { id, label: id, position: [0, 0, 0], color },
  };
}
function geometryFor(id: string, output = id) {
  return {
    type: "set_geometry",
    id,
    geometry: {
      kind: "generated",
      detail: "refined",
      job: {
        ...browserJob,
        recipe: {
          ...browserJob.recipe,
          output,
          nodes: [{ ...browserJob.recipe.nodes[0], id: output }],
        },
      },
    },
  };
}
function journalCommands() {
  return mocks.append.mock.calls.map(([envelope]) => {
    const { command } = envelope as Envelope;
    if (command.type === "reserve_entity")
      return `reserve:${command.entity.id}`;
    if (command.type === "set_geometry") return `geometry:${command.id}`;
    return command.type;
  });
}
function nextStreamTurn() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}
function relay(command: Command) {
  const fetcher = vi.fn<typeof fetch>(
    async () =>
      new Response(
        JSON.stringify(command) +
          '\n{"type":"commit_revision","message":"Done"}\n',
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
function change(): Command {
  return {
    type: "set_material",
    id: useOrb.getState().project.entities[0].id,
    color: "#ff66aa",
  };
}
beforeEach(() => {
  clearGenerationDiagnostics();
  current = true;
  mocks.db.clear();
  mocks.append.mockReset();
  mocks.cancel.mockReset().mockResolvedValue(undefined);
  mocks.upload.mockReset().mockResolvedValue(true);
  mocks.browserBuild.mockReset();
  vi.stubGlobal("Worker", class {});
  useOrb
    .getState()
    .load({ ...blankProject(), entities: [fixtureEntities()[0]] });
  mocks.append.mockImplementation(async (envelope: Envelope) =>
    accept(envelope),
  );
});
afterEach(() => {
  useOrb.getState().stop();
  vi.unstubAllGlobals();
});
it("does not apply an operation before its durable acknowledgement", async () => {
  const gate = deferred<GenerationRun>();
  mocks.append.mockImplementationOnce(async (envelope: Envelope) => {
    accept(envelope);
    return gate.promise;
  });
  const before = useOrb.getState().project.entities[0].color;
  relay(change());
  const run = useOrb.getState().run("Recolor", connection, journal);
  await vi.waitFor(() => expect(mocks.append).toHaveBeenCalledOnce());
  expect(useOrb.getState().project.entities[0].color).toBe(before);
  expect(
    getExperienceMetrics(useOrb.getState().project.id)[0].sceneUpdates,
  ).toEqual([]);
  gate.resolve(durable);
  await run;
  expect(useOrb.getState().project.entities[0].color).toBe("#ff66aa");
  expect(mocks.append).toHaveBeenCalledTimes(2);
  const [metrics] = getExperienceMetrics(useOrb.getState().project.id);
  expect(metrics.outcome).toBe("success");
  expect(metrics.milestones.generationComplete).not.toBeNull();
  expect(metrics.sceneUpdates).toHaveLength(1);
  expect(metrics.sceneUpdates[0].entityId).toBe(
    useOrb.getState().project.entities[0].id,
  );
  expect(metrics.sceneUpdates[0].drawnAt).toBeNull();
});

it.each([false, true])(
  "overlaps independent jobs and preserves journaling order (grouped: %s)",
  async (grouped) => {
    const group: Group = {
      id: "assembly",
      label: "Assembly",
      position: [2, 1, 0],
      scale: [1, 1, 1],
    };
    if (grouped) {
      const store = useOrb.getState();
      expect(await store.load({ ...store.project, groups: [group] })).toBe(
        true,
      );
    }
    const reserve = (id: string, color: string) => {
      const command = reservation(id, color);
      return grouped
        ? { ...command, entity: { ...command.entity, parentId: group.id } }
        : command;
    };
    const relay = streamedGeneration();
    const left = deferred<typeof browserMetadata>();
    const right = deferred<typeof browserMetadata>();
    const top = deferred<typeof browserMetadata>();
    const jobs = { left, right, top };
    const output = {
      left: browserMetadata,
      right: { ...browserMetadata, sha256: "b".repeat(64) },
      top: { ...browserMetadata, sha256: "c".repeat(64) },
    };
    mocks.browserBuild.mockImplementation(
      ({ output }: { output: keyof typeof jobs }) => jobs[output].promise,
    );

    const run = useOrb
      .getState()
      .run("Build three independent pieces", connection, journal);
    await relay.ready();
    const deadline = { timeout: 500 };
    try {
      relay.send(reserve("left", "#114488"), geometryFor("left"));
      await vi.waitFor(
        () => expect(mocks.browserBuild).toHaveBeenCalledTimes(1),
        deadline,
      );
      relay.send(reserve("right", "#882211"), geometryFor("right"));
      await vi.waitFor(
        () => expect(mocks.browserBuild).toHaveBeenCalledTimes(2),
        deadline,
      );
      expect(
        mocks.browserBuild.mock.calls.map(([recipe, options]) => [
          recipe.output,
          options.color,
          options.allowParallel,
        ]),
      ).toEqual([
        ["left", "#114488", true],
        ["right", "#882211", true],
      ]);

      relay.send(reserve("top", "#229944"), geometryFor("top"), commitGeometry);
      relay.close();
      await nextStreamTurn();
      expect(mocks.browserBuild).toHaveBeenCalledTimes(2);
      right.resolve(output.right);
      await Promise.resolve();
      expect(mocks.browserBuild).toHaveBeenCalledTimes(2);
      expect(journalCommands()).toEqual(["reserve:left"]);
      expect(mocks.upload).not.toHaveBeenCalled();

      left.resolve(output.left);
      await vi.waitFor(
        () => expect(mocks.browserBuild).toHaveBeenCalledTimes(3),
        deadline,
      );
      expect(journalCommands()).toEqual([
        "reserve:left",
        "geometry:left",
        "reserve:right",
        "geometry:right",
        "reserve:top",
      ]);
      top.resolve(output.top);
      await run;

      expect(journalCommands()).toEqual([
        "reserve:left",
        "geometry:left",
        "reserve:right",
        "geometry:right",
        "reserve:top",
        "geometry:top",
        "commit_revision",
      ]);
      expect(
        mocks.append.mock.calls.map(([envelope]) => envelope.sequence),
      ).toEqual([1, 2, 3, 4, 5, 6, 7]);
      const final = useOrb.getState().project;
      for (const [id, model] of Object.entries(output)) {
        expect(
          final.entities.find((entity) => entity.id === id)?.geometry,
        ).toMatchObject({ model });
      }
      expect(mocks.upload).toHaveBeenCalledTimes(3);
      expect(durable.state).toBe("complete");
      expect(useOrb.getState().saved).toBe(true);
    } finally {
      left.resolve(output.left);
      right.resolve(output.right);
      top.resolve(output.top);
      relay.close();
      await run;
    }
  },
);

it.each(["material change", "same-object geometry"])(
  "uses a %s as a barrier while another object is preparing",
  async (barrier) => {
    const relay = streamedGeneration();
    const first = deferred<typeof browserMetadata>();
    mocks.browserBuild
      .mockResolvedValue(browserMetadata)
      .mockReturnValueOnce(first.promise);
    const run = useOrb
      .getState()
      .run("Build the independent pieces", connection, journal);
    await relay.ready();
    try {
      relay.send(reservation("left", "#114488"), geometryFor("left"));
      await vi.waitFor(() => expect(mocks.browserBuild).toHaveBeenCalledOnce());
      if (barrier === "material change") {
        relay.send(reservation("right", "#882211"), {
          type: "set_material",
          id: "right",
          color: "#191919",
        });
      } else {
        relay.send(
          geometryFor("left", "replacement"),
          reservation("right", "#882211"),
        );
      }
      relay.send(geometryFor("right"), commitGeometry);
      relay.close();
      await nextStreamTurn();
      expect(mocks.browserBuild).toHaveBeenCalledOnce();
      expect(journalCommands()).toEqual(["reserve:left"]);
      first.resolve(browserMetadata);
      await run;
      const built = mocks.browserBuild.mock.calls.map(([recipe, options]) => [
        recipe.output,
        options.color,
      ]);
      if (barrier === "material change") {
        expect(built).toEqual([
          ["left", "#114488"],
          ["right", "#191919"],
        ]);
        expect(journalCommands()).toEqual([
          "reserve:left",
          "geometry:left",
          "reserve:right",
          "set_material",
          "geometry:right",
          "commit_revision",
        ]);
      } else {
        expect(built).toEqual([
          ["left", "#114488"],
          ["replacement", "#114488"],
          ["right", "#882211"],
        ]);
        expect(journalCommands()).toEqual([
          "reserve:left",
          "geometry:left",
          "geometry:left",
          "reserve:right",
          "geometry:right",
          "commit_revision",
        ]);
      }
    } finally {
      first.resolve(browserMetadata);
      relay.close();
      await run;
    }
  },
);

it.each([
  "stop",
  "account change",
  "world change",
  "early failure",
  "later failure",
])(
  "keeps the saved scene safe after %s with two preparations in flight",
  async (ending) => {
    const relay = streamedGeneration();
    const baseline = structuredClone(useOrb.getState().project);
    const left = deferred<typeof browserMetadata>();
    const right = deferred<typeof browserMetadata>();
    mocks.browserBuild
      .mockReturnValueOnce(left.promise)
      .mockReturnValueOnce(right.promise);
    // An account journal records the save each run starts from; objects kept
    // from a failed run build on that save.
    const accountJournal: GenerationJournalConnection = {
      ...journal,
      accountId: "account-1",
      checkpointBase: (started) => ({
        accountId: "account-1",
        baseRevision: started.baseRevision,
        baseSnapshotToken: "b".repeat(64),
      }),
    };
    const run = useOrb
      .getState()
      .run(
        "Build the independent pieces",
        connection,
        ending === "later failure" ? accountJournal : journal,
      );
    await relay.ready();
    try {
      relay.send(reservation("left", "#114488"), geometryFor("left"));
      await vi.waitFor(() => expect(mocks.browserBuild).toHaveBeenCalledOnce());
      relay.send(reservation("right", "#882211"), geometryFor("right"));
      await vi.waitFor(() =>
        expect(mocks.browserBuild).toHaveBeenCalledTimes(2),
      );
      const next = { ...baseline, id: "another-world", title: "Another world" };
      if (ending === "stop") useOrb.getState().stop();
      if (ending === "account change") current = false;
      if (ending === "world change") await useOrb.getState().load(next);
      if (ending === "early failure")
        left.reject(Error("The first mesh failed to build."));
      else if (ending === "later failure")
        right.reject(Error("The second mesh failed to build."));
      if (ending !== "early failure") left.resolve(browserMetadata);
      if (ending !== "later failure" && ending !== "early failure")
        right.resolve(browserMetadata);
      await run;

      if (ending === "later failure") {
        // The acknowledged, finished left piece is kept as one undoable
        // revision; the unfinished right reservation is dropped.
        const kept = useOrb.getState().project;
        expect(kept.revision).toBeGreaterThan(baseline.revision);
        expect(kept.entities.map(({ id }) => id)).toEqual([
          ...baseline.entities.map(({ id }) => id),
          "left",
        ]);
        expect(kept.entities.at(-1)?.stage).toBe("ready");
        expect(useOrb.getState().history.at(-1)).toEqual(baseline);
        expect(useOrb.getState().generationRecovery?.keptFinished).toBe(1);
        expect(
          useOrb.getState().draftHistory[kept.id]?.keptCloudBase,
        ).toMatchObject({
          accountId: "account-1",
          baseRevision: baseline.revision,
        });
      } else
        expect(useOrb.getState().project).toEqual(
          ending === "world change" ? next : baseline,
        );
      expect(
        mocks.browserBuild.mock.calls.map(
          ([, options]) => options.signal.aborted,
        ),
      ).toEqual([true, true]);
      expect(mocks.cancel).toHaveBeenCalled();
      if (ending === "later failure") {
        expect(journalCommands()).toEqual([
          "reserve:left",
          "geometry:left",
          "reserve:right",
        ]);
        expect(mocks.upload).toHaveBeenCalledOnce();
      } else {
        expect(journalCommands()).toEqual(["reserve:left"]);
        expect(mocks.upload).not.toHaveBeenCalled();
      }
    } finally {
      left.resolve(browserMetadata);
      right.resolve(browserMetadata);
      relay.close();
      await run;
    }
  },
);

it("rolls back the provisional reservation if an obsolete account sends another chunk", async () => {
  const relay = streamedGeneration();
  const baseline = structuredClone(useOrb.getState().project);
  const mesh = deferred<typeof browserMetadata>();
  mocks.browserBuild.mockReturnValueOnce(mesh.promise);
  const run = useOrb
    .getState()
    .run("Build the independent pieces", connection, journal);
  const finished = vi.fn();
  void run.then(finished);
  await relay.ready();
  try {
    relay.send(reservation("left", "#114488"), geometryFor("left"));
    await vi.waitFor(() => expect(mocks.browserBuild).toHaveBeenCalledOnce());
    current = false;
    relay.send(reservation("right", "#882211"));
    await vi.waitFor(() => expect(finished).toHaveBeenCalledOnce());
    expect(useOrb.getState().project).toEqual(baseline);
    expect(mocks.browserBuild.mock.calls[0][1].signal.aborted).toBe(true);
    expect(journalCommands()).toEqual(["reserve:left"]);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(readGenerationDiagnostics()[0]).toMatchObject({
      terminal: { reason: "stale-run" },
    });
  } finally {
    mesh.resolve(browserMetadata);
    relay.close();
    await run;
  }
});
it("keeps a lost-ACK checkpoint recoverable without applying or resending the operation", async () => {
  mocks.append.mockImplementationOnce(async (envelope: Envelope) => {
    accept(envelope);
    throw Error("Acknowledgement lost");
  });
  const before = useOrb.getState().project.entities[0].color;
  relay(change());
  await useOrb.getState().run("Recolor", connection, journal);
  expect(durable.sequence).toBe(1);
  expect(durable.checkpoint.entities[0].color).toBe("#ff66aa");
  expect(useOrb.getState().project.entities[0].color).toBe(before);
  expect(mocks.append).toHaveBeenCalledOnce();
  expect(useOrb.getState().building).toBe(false);
  expect(readGenerationDiagnostics()[0]).toMatchObject({
    kind: "generation",
    terminal: {
      reason: "completion-record-failure",
      failureCode: "host-unavailable",
    },
  });
});
it("keeps malformed cloud acknowledgements out of scene correction feedback", async () => {
  const checkpoint = structuredClone(useOrb.getState().project);
  mocks.append.mockImplementationOnce(async (envelope: Envelope) =>
    generationRunSchema.parse({ ...accept(envelope), sequence: "invalid" }),
  );
  const fetcher = relay(change());

  await useOrb.getState().run("Recolor", connection, journal);

  expect(fetcher).toHaveBeenCalledOnce();
  expect(useOrb.getState().generationRecovery).toEqual({
    projectId: checkpoint.id,
    prompt: "Recolor",
    checkpoint,
  });
  expect(useOrb.getState().error).toBe(
    "The scene completion could not be recorded. Your last working scene is safe.",
  );
});
it.each(["cancel", "account change"])(
  "suppresses local application after %s during an acknowledgement",
  async (reason) => {
    const gate = deferred<GenerationRun>();
    mocks.append.mockImplementationOnce(async (envelope: Envelope) => {
      accept(envelope);
      return gate.promise;
    });
    const before = useOrb.getState().project.entities[0].color;
    relay(change());
    const run = useOrb.getState().run("Recolor", connection, journal);
    await vi.waitFor(() => expect(mocks.append).toHaveBeenCalledOnce());
    if (reason === "cancel") useOrb.getState().stop();
    else current = false;
    gate.resolve(durable);
    await run;
    expect(useOrb.getState().project.entities[0].color).toBe(before);
    expect(mocks.append).toHaveBeenCalledOnce();
    expect(mocks.cancel).toHaveBeenCalled();
    expect(useOrb.getState().building).toBe(false);
  },
);
it("rejects a legacy modeling job before cloud acknowledgement or model upload", async () => {
  const legacyCommand = commandSchema.parse({
    type: "set_geometry",
    id: useOrb.getState().project.entities[0].id,
    geometry: {
      kind: "generated",
      detail: "refined",
      collision: "none",
      job: {
        version: 1,
        parts: [{ id: "box", shape: "box", color: "#ffffff" }],
      },
    },
  });
  const fetcher = relay(legacyCommand);
  const before = useOrb.getState().project.entities[0].geometry;
  await useOrb.getState().run("Build a box", connection, journal);
  expect(useOrb.getState().error).toBe(
    "The model returned a scene change that could not be applied. Your last working scene is safe.",
  );
  expect(useOrb.getState().project.entities[0].geometry).toEqual(before);
  expect(mocks.append).not.toHaveBeenCalled();
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(mocks.cancel).toHaveBeenCalled();
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({
    localModeling: false,
    browserModeling: true,
  });
});

it("uploads browser model bytes before durable acknowledgement", async () => {
  const gate = deferred<boolean>();
  mocks.upload.mockImplementationOnce(() => gate.promise);
  mocks.browserBuild.mockResolvedValueOnce(browserMetadata);
  const browserCommand = commandSchema.parse({
    type: "set_geometry",
    id: useOrb.getState().project.entities[0].id,
    geometry: {
      kind: "generated",
      detail: "refined",
      collision: "none",
      job: browserJob,
    },
  });
  const fetcher = relay(browserCommand);
  const before = useOrb.getState().project.entities[0].geometry;
  const run = useOrb.getState().run("Build a browser box", connection, journal);
  await vi.waitFor(() => expect(mocks.upload).toHaveBeenCalledOnce());
  expect(mocks.append).not.toHaveBeenCalled();
  expect(useOrb.getState().project.entities[0].geometry).toEqual(before);
  gate.resolve(true);
  await run;
  expect(mocks.browserBuild).toHaveBeenCalledOnce();
  expect(mocks.append.mock.calls[0][0].command.geometry.model).toEqual(
    browserMetadata,
  );
  expect(mocks.upload.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.append.mock.invocationCallOrder[0],
  );
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({
    localModeling: false,
    browserModeling: true,
  });
});

it.each(["stop", "stream error"])(
  "restores the previous committed geometry on %s during a coarse replacement",
  async (ending) => {
    const entityId = useOrb.getState().project.entities[0].id;
    const originalEntity = structuredClone(
      useOrb.getState().project.entities[0],
    );
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const encoder = new TextEncoder();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                stream = controller;
                controller.enqueue(
                  encoder.encode(
                    [
                      {
                        type: "set_geometry",
                        id: entityId,
                        geometry: { kind: "mushroom", detail: "refined" },
                      },
                      {
                        type: "set_geometry",
                        id: entityId,
                        geometry: { kind: "tree", detail: "coarse" },
                      },
                    ]
                      .map((command) => JSON.stringify(command))
                      .join("\n") + "\n",
                  ),
                );
              },
            }),
          ),
      ),
    );
    const run = useOrb
      .getState()
      .run("Refine this object", connection, journal);
    await vi.waitFor(() =>
      expect(useOrb.getState().project.entities[0].stage).toBe("coarse"),
    );
    if (ending === "stop") useOrb.getState().stop();
    stream.close();
    await run;
    const final = useOrb.getState().project.entities[0];
    expect(final.id).toBe(entityId);
    expect(final).toEqual(originalEntity);
    const [metrics] = getExperienceMetrics(useOrb.getState().project.id);
    expect(metrics.outcome).toBe(ending === "stop" ? "cancelled" : "error");
    expect(metrics.milestones.generationComplete).toBeNull();
    await useOrb.getState().save();
    expect((mocks.db.get("orbsie-draft") as any).project.entities[0]).toEqual(
      final,
    );
  },
);

it("cancels acknowledged provisional updates after a transport drop and continues only on an explicit run", async () => {
  const entityId = useOrb.getState().project.entities[0].id;
  const committedProject = structuredClone(useOrb.getState().project);
  const committedEntity = structuredClone(committedProject.entities[0]);
  await useOrb.getState().save();

  let interruptedStream!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  const refined: Command = {
    type: "set_geometry",
    id: entityId,
    geometry: { kind: "mushroom", detail: "refined" },
  };
  const coarse: Command = {
    type: "set_geometry",
    id: entityId,
    geometry: { kind: "tree", detail: "coarse" },
  };
  const continuationEdit: Command = {
    type: "set_material",
    id: entityId,
    color: "#ff66aa",
  };
  const commit: Command = { type: "commit_revision", message: "Done" };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            interruptedStream = controller;
            controller.enqueue(
              encoder.encode(
                [refined, coarse]
                  .map((command) => JSON.stringify(command))
                  .join("\n") + "\n",
              ),
            );
          },
        }),
      ),
    )
    .mockResolvedValueOnce(
      new Response(
        [continuationEdit, commit]
          .map((command) => JSON.stringify(command))
          .join("\n") + "\n",
      ),
    );
  vi.stubGlobal("fetch", fetcher);

  const interruptedRun = useOrb
    .getState()
    .run("Refine this object", connection, journal);
  await vi.waitFor(() => {
    expect(useOrb.getState().project.entities[0].stage).toBe("coarse");
    expect(mocks.append).toHaveBeenCalledTimes(2);
  });
  interruptedStream.error(new TypeError("The connection was interrupted."));
  await interruptedRun;

  expect(fetcher).toHaveBeenCalledOnce();
  expect(
    mocks.append.mock.calls.map(([envelope]) => envelope.command.type),
  ).toEqual(["set_geometry", "set_geometry"]);
  expect(mocks.cancel).toHaveBeenCalledOnce();
  expect(mocks.cancel).toHaveBeenCalledWith(durable.id);
  expect(useOrb.getState().building).toBe(false);
  expect(useOrb.getState().project.entities[0]).toEqual(committedEntity);
  expect(useOrb.getState().project.entities[0].id).toBe(entityId);
  expect(useOrb.getState().generationRecovery).toEqual({
    projectId: committedProject.id,
    prompt: "Refine this object",
    checkpoint: committedProject,
  });
  expect(Object.keys(useOrb.getState().generationRecovery!)).toEqual([
    "projectId",
    "prompt",
    "checkpoint",
  ]);
  expect(useOrb.getState().error).toBe(
    "The provider response was interrupted. Your last working scene is safe.",
  );
  expect(readGenerationDiagnostics()[0]).toMatchObject({
    kind: "generation",
    terminal: { reason: "transport-error", failureCode: "transport" },
  });
  expect((mocks.db.get("orbsie-draft") as any).project).toEqual(
    committedProject,
  );

  await useOrb
    .getState()
    .run("Continue by recoloring this object", connection, journal);

  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(
    mocks.append.mock.calls.map(([envelope]) => envelope.command.type),
  ).toEqual([
    "set_geometry",
    "set_geometry",
    "set_material",
    "commit_revision",
  ]);
  expect(mocks.append.mock.calls[2][0].command).toEqual(continuationEdit);
  expect(mocks.append.mock.calls[3][0].command.type).toBe("commit_revision");
  expect(mocks.cancel).toHaveBeenCalledOnce();
  expect(useOrb.getState().project.entities[0].id).toBe(entityId);
  expect(useOrb.getState().project.entities[0].color).toBe("#ff66aa");
  expect(useOrb.getState().project.revision).toBe(
    committedProject.revision + 2,
  );
  expect(useOrb.getState().generationRecovery).toBeUndefined();
});

it("keeps schema internals out of failed model updates and preserves finished entities", async () => {
  const before = structuredClone(useOrb.getState().project.entities);
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            type: "set_geometry",
            id: before[0].id,
            geometry: {
              kind: "generated",
              job: {
                backend: "browser-manifold",
                recipe: {
                  version: 1,
                  revision: 0,
                  output: "invalid",
                  nodes: [{ id: "invalid", kind: "unsupported-internal-node" }],
                },
              },
            },
          }) + "\n",
        ),
    ),
  );
  await useOrb.getState().run("Change the shape", connection);
  expect(useOrb.getState().error).toBe(
    "The model returned a scene change that could not be applied. Your last working scene is safe.",
  );
  expect(useOrb.getState().project.entities).toEqual(before);
  expect(useOrb.getState().building).toBe(false);
});

it("retains a free-provider 402 code and recovers the original prompt", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(
        {
          error:
            "Free generation is temporarily unavailable. Connect your provider to continue.",
          code: "FREE_PROVIDER_UNAVAILABLE",
        },
        { status: 402 },
      ),
    ),
  );

  await useOrb.getState().run("Add a tiny observatory", connection);

  expect(useOrb.getState().generationErrorCode).toBe(
    "FREE_PROVIDER_UNAVAILABLE",
  );
  expect(useOrb.getState().generationRecovery?.prompt).toBe(
    "Add a tiny observatory",
  );
  expect(useOrb.getState().project.entities).toEqual([fixtureEntities()[0]]);
});

it("commits streamed asset metadata without a second catalog request", async () => {
  const asset = {
    id: "editor.fixture.live-catalog-model",
    path: "/models/editor-fixture/live-catalog-model.glb",
    sizeBytes: 2048,
    sha256: "a".repeat(64),
    bounds: { min: [-1, 0, -1], max: [1, 3, 1] },
    tags: [],
  };
  const initial = useOrb.getState().project;
  const id = initial.entities[0].id;
  const geometry = { kind: "asset", assetId: asset.id };
  const records = [
    { type: "catalog_playback", version: 1, asset },
    { type: "set_geometry", id, geometry },
    { type: "commit_revision", message: "Ready." },
  ];
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    if (input !== "/api/generate")
      throw Error("Catalog transport unavailable.");
    return new Response(
      records.map((entry) => JSON.stringify(entry)).join("\n") + "\n",
    );
  });
  vi.stubGlobal("fetch", fetcher);

  await useOrb.getState().run("Use the catalog model.", connection, journal);

  expect(fetcher).toHaveBeenCalledOnce();
  expect(useOrb.getState().project).toMatchObject({
    revision: initial.revision + 2,
    entities: [{ id, geometry }],
  });
  expect(durable.state).toBe("complete");
  expect(useOrb.getState().error).toBe("");
});
