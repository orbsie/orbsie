import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ values: new Map<string, any>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(db.values.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    db.values.set(key, structuredClone(change(db.values.get(key))));
  },
  clear: async () => db.values.clear(),
}));
const journalMocks = vi.hoisted(() => ({
  append: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("../src/lib/cloud-generation-journal", () => ({
  appendCloudGenerationOperation: journalMocks.append,
  cancelCloudGenerationRun: journalMocks.cancel,
}));

import {
  applyOperation,
  blankProject,
  type Envelope,
  type Project,
} from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";
import {
  generationRunSchema,
  type GenerationRun,
} from "../src/lib/generation-journal";
import { keepFinishedWork } from "../src/lib/kept-draft";

let orb: typeof import("../src/lib/store").useOrb;

const encoder = new TextEncoder();
const line = (record: unknown) => encoder.encode(`${JSON.stringify(record)}\n`);

function reserve(id: string) {
  return {
    type: "reserve_entity",
    entity: {
      id,
      label: `Lantern ${id}`,
      position: [Number(id.replace(/\D/g, "")) * 1.5 - 6, 0, 3],
      scale: [1, 1, 1],
      color: "#f2c46d",
      assetPolicy: "new-only",
    },
  };
}
function shape(id: string) {
  return {
    type: "set_geometry",
    id,
    geometry: { kind: "rock", detail: "refined" },
  };
}
function finished(count: number, prefix = "lantern") {
  return Array.from({ length: count }, (_, index) => [
    reserve(`${prefix}-${index}`),
    shape(`${prefix}-${index}`),
  ]).flat();
}
const rejectedGame = {
  error:
    "The model returned an invalid scene update. Your last working scene is safe.",
  failure: "parser-failure",
  code: "INVALID_SCENE_UPDATE",
  diagnostic: {
    operation: 21,
    finishReason: "stop",
    issues: [{ code: "too_big", path: ["game", "rules"] }],
  },
};

/** Serve one NDJSON relay, then end it with a record, a read error or EOF. */
function relay(
  records: unknown[],
  ending: "record" | "read-error" | "eof" = "eof",
  final?: unknown,
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              for (const record of records) controller.enqueue(line(record));
              if (ending === "record") {
                controller.enqueue(line(final));
                controller.close();
              } else if (ending === "eof") controller.close();
            },
            // Erroring in start() would discard the queued records.
            pull(controller) {
              if (ending === "read-error")
                controller.error(new TypeError("network connection lost"));
            },
          }),
        ),
    ),
  );
}

function existingWorld(): Project {
  return {
    ...blankProject(),
    title: "Night market",
    revision: 3,
    entities: [{ ...fixtureEntities()[0], stage: "ready" }],
    messages: [
      { role: "user", text: "Plant a friendly tree" },
      { role: "assistant", text: "A friendly tree is ready." },
    ],
  };
}

beforeEach(async () => {
  db.values.clear();
  vi.unstubAllGlobals();
  journalMocks.append.mockReset();
  journalMocks.cancel.mockReset().mockResolvedValue(undefined);
  vi.resetModules();
  orb = (await import("../src/lib/store")).useOrb;
}, 60_000);

it("keeps 10 finished objects after a late error record as one undoable revision", async () => {
  const world = existingWorld();
  expect(await orb.getState().load(world)).toBe(true);
  const before = orb.getState().project;
  relay(finished(10), "record", rejectedGame);

  await orb.getState().run("Build a night market with ten lanterns");

  const state = orb.getState();
  const lanterns = state.project.entities.filter(({ id }) =>
    id.startsWith("lantern-"),
  );
  expect(lanterns).toHaveLength(10);
  expect(lanterns.every(({ stage }) => stage === "ready")).toBe(true);
  expect(state.project.entities).toHaveLength(11);
  expect(state.project.revision).toBeGreaterThan(before.revision);
  expect(state.history.at(-1)).toEqual(before);
  expect(state.future).toEqual([]);
  expect(state.building).toBe(false);
  expect(state.phase).toBe("editing");
  expect(state.saved).toBe(true);
  // The prompt stays in the conversation with an honest assistant reply.
  expect(state.project.messages.slice(-2)).toEqual([
    { role: "user", text: "Build a night market with ten lanterns" },
    {
      role: "assistant",
      text: "Kept 10 finished objects. The rest of this build did not finish.",
    },
  ]);
  expect(state.error).toMatch(/^Kept 10 finished objects\. /);
  expect(state.error).not.toContain("last working scene");
  expect(state.generationRecovery).toEqual(
    expect.objectContaining({
      projectId: world.id,
      keptFinished: 10,
      checkpoint: state.project,
      prompt: expect.stringContaining(
        "finish only what remains: Build a night market with ten lanterns",
      ),
    }),
  );
  expect(state.failedAuthoringAttempt).toBeUndefined();
  expect(state.authoringActivity.at(-1)).toEqual(
    expect.objectContaining({
      kind: "failed",
      message:
        "Kept 10 finished objects. The rest of this build did not finish.",
      revision: state.project.revision,
    }),
  );
  // The kept draft is the saved world on this device.
  expect(db.values.get("orbsie-library")[world.id]).toEqual(state.project);

  orb.getState().undo();
  expect(orb.getState().project.entities).toEqual(before.entities);
  expect(orb.getState().project.messages).toEqual(before.messages);
  expect(orb.getState().project.revision).toBeGreaterThan(
    state.project.revision,
  );
});

it("keeps six finished objects after a read error and drops unfinished seeds", async () => {
  expect(await orb.getState().load(existingWorld())).toBe(true);
  relay([...finished(6), reserve("lantern-6")], "read-error");

  await orb.getState().run("Line the path with lanterns");

  const state = orb.getState();
  const lanterns = state.project.entities.filter(({ id }) =>
    id.startsWith("lantern-"),
  );
  expect(lanterns.map(({ id }) => id)).toEqual([
    "lantern-0",
    "lantern-1",
    "lantern-2",
    "lantern-3",
    "lantern-4",
    "lantern-5",
  ]);
  expect(state.project.entities.every(({ stage }) => stage === "ready")).toBe(
    true,
  );
  expect(state.generationRecovery?.keptFinished).toBe(6);
  expect(state.error).toMatch(/^Kept 6 finished objects\./);
});

it("ends a failing first build from landing in editing with the kept objects", async () => {
  expect(orb.getState().phase).toBe("landing");
  relay(finished(3), "record", rejectedGame);

  await orb.getState().run("A lantern market by the sea");

  const state = orb.getState();
  expect(state.phase).toBe("editing");
  expect(state.project.entities.map(({ id }) => id)).toEqual([
    "lantern-0",
    "lantern-1",
    "lantern-2",
  ]);
  expect(state.project.title).toBe("A lantern market by the sea");
  expect(state.history.at(-1)?.entities).toEqual([]);
  expect(state.history.at(-1)?.id).toBe(state.project.id);
  expect(state.generationRecovery?.keptFinished).toBe(3);
});

it("keeps the legacy restore when nothing finished", async () => {
  const world = existingWorld();
  expect(await orb.getState().load(world)).toBe(true);
  const before = orb.getState().project;
  relay([reserve("lantern-0"), reserve("lantern-1")], "record", rejectedGame);

  await orb.getState().run("Add two lanterns");

  const state = orb.getState();
  expect(state.project).toEqual(before);
  expect(state.history).toEqual([]);
  expect(state.generationRecovery).toEqual(
    expect.objectContaining({ prompt: "Add two lanterns", checkpoint: before }),
  );
  expect(state.generationRecovery?.keptFinished).toBeUndefined();
  expect(state.failedAuthoringAttempt?.recovery.prompt).toBe(
    "Add two lanterns",
  );
  expect(state.error).toContain("Your last working scene is safe.");
});

it("keeps finished objects when the build pauses at the output limit", async () => {
  expect(await orb.getState().load(existingWorld())).toBe(true);
  relay(
    [
      ...finished(4),
      { type: "generation_compaction", version: 1, attempt: 1 },
      ...finished(1, "stall"),
      { type: "generation_continuation_paused", version: 1, attempts: 1 },
    ],
    "record",
    {
      failure: "output-limit",
      error: "The model reached its output limit before finishing.",
      code: "TRUNCATED_SCENE_STREAM",
      diagnostic: { operation: 11, finishReason: "length", issues: [] },
    },
  );

  await orb.getState().run("Fill the market with stalls");

  const state = orb.getState();
  expect(state.generationRecovery).toEqual(
    expect.objectContaining({ keptFinished: 5, pausedAtOutputLimit: true }),
  );
  expect(state.error).toBe("");
  expect(state.notice).toBe(
    "Build paused at the output limit. Kept 5 finished objects. Continue building when you’re ready.",
  );
  expect(state.authoringActivity.at(-1)?.kind).toBe("paused");
});

it("continues a kept draft as a whole-world edit, not a fresh rebuild", async () => {
  expect(await orb.getState().load(existingWorld())).toBe(true);
  relay(finished(2), "record", rejectedGame);
  await orb.getState().run("Make Lantern lantern-0 glow and add more lanterns");
  const recovery = orb.getState().generationRecovery!;
  expect(recovery.keptFinished).toBe(2);

  const fetcher = vi.fn(
    async () =>
      new Response(
        `${JSON.stringify(reserve("lantern-9"))}\n${JSON.stringify(shape("lantern-9"))}\n${JSON.stringify({ type: "commit_revision", message: "Finished the market." })}\n`,
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await orb.getState().run(recovery.prompt);
  expect(result).toEqual(
    expect.objectContaining({ projectId: orb.getState().project.id }),
  );
  const body = JSON.parse(
    (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1]
      .body as string,
  );
  expect(body.selected).toBeUndefined();
  expect(body.project.entities.map(({ id }: { id: string }) => id)).toEqual(
    expect.arrayContaining(["lantern-0", "lantern-1"]),
  );
  expect(orb.getState().generationRecovery).toBeUndefined();
  expect(
    orb.getState().project.entities.some(({ id }) => id === "lantern-9"),
  ).toBe(true);
});

it("keeps only acknowledged operations for a journaled run", async () => {
  expect(await orb.getState().load(existingWorld())).toBe(true);
  let durable!: GenerationRun;
  journalMocks.append.mockImplementation(async (envelope: Envelope) => {
    if (envelope.sequence === 5) throw Error("Cloud recovery is unavailable.");
    durable = generationRunSchema.parse({
      ...durable,
      sequence: envelope.sequence,
      state: "running",
      checkpoint: applyOperation(durable.checkpoint, envelope, {
        runId: durable.id,
        sequence: durable.sequence,
        seen: new Set(),
      }).project,
    });
    return durable;
  });
  relay(finished(4), "eof");

  await orb.getState().run(
    "Add lanterns",
    { provider: "free", model: "", key: "" },
    {
      isCurrent: () => true,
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
    },
  );

  const state = orb.getState();
  expect(journalMocks.append).toHaveBeenCalledTimes(5);
  expect(
    state.project.entities
      .filter(({ id }) => id.startsWith("lantern-"))
      .map(({ id }) => id),
  ).toEqual(["lantern-0", "lantern-1"]);
  expect(state.generationRecovery?.keptFinished).toBe(2);
  expect(state.project.revision).toBe(durable.checkpoint.revision);
});

it("removes unfinished seeds and anything attached to them", () => {
  const before = existingWorld();
  const working: Project = {
    ...before,
    revision: before.revision + 3,
    entities: [
      ...before.entities,
      {
        id: "stall",
        label: "Stall",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#aa7744",
        stage: "seed",
      },
      {
        id: "stall-sign",
        label: "Sign",
        position: [0, 1, 0],
        scale: [1, 1, 1],
        color: "#ffffff",
        stage: "ready",
        geometry: {
          kind: "decal",
          detail: "refined",
          targetId: "stall",
          shape: "rectangle",
          width: 1,
          height: 0.5,
        },
      },
      {
        id: "crate",
        label: "Crate",
        position: [2, 0, 0],
        scale: [1, 1, 1],
        color: "#aa7744",
        stage: "ready",
        geometry: { kind: "rock", detail: "refined" },
      },
    ],
  };
  const kept = keepFinishedWork(working, before, (count) => `Kept ${count}.`);
  expect(kept?.finished).toBe(1);
  expect(kept?.project.entities.map(({ id }) => id)).toEqual([
    before.entities[0].id,
    "crate",
  ]);
  expect(kept?.project.messages.at(-1)).toEqual({
    role: "assistant",
    text: "Kept 1.",
  });
  expect(keepFinishedWork(before, before)).toBeUndefined();
});
