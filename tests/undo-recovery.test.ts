import { afterEach, beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ values: new Map<string, any>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(db.values.get(key)),
  set: async (key: string, value: unknown) => {
    db.values.set(key, structuredClone(value));
  },
  del: async (key: string) => {
    db.values.delete(key);
  },
  update: async (key: string, change: (value: unknown) => unknown) => {
    db.values.set(key, structuredClone(change(db.values.get(key))));
  },
  clear: async () => db.values.clear(),
}));
vi.mock("../src/lib/cloud-generation-journal", () => ({
  appendCloudGenerationOperation: vi.fn(),
  cancelCloudGenerationRun: vi.fn(async () => undefined),
}));

import { blankProject, type Project } from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";
import {
  isProjectEmptiedFrame,
  type InitialProjectFrameLifecycle,
} from "../src/lib/initial-project-frame";

let store: typeof import("../src/lib/store");
const orb = () => store.useOrb;

const encoder = new TextEncoder();
const line = (record: unknown) => encoder.encode(`${JSON.stringify(record)}\n`);
/** Serve one generation response, ending with an optional record. */
function relay(records: unknown[], final?: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              for (const record of records) controller.enqueue(line(record));
              if (final) controller.enqueue(line(final));
              controller.close();
            },
          }),
        ),
    ),
  );
}
function lantern(index: number) {
  const id = `lantern-${index}`;
  return [
    {
      type: "reserve_entity",
      entity: {
        id,
        label: `Lantern ${index}`,
        position: [index * 1.5 - 3, 0, 4],
        scale: [1, 1, 1],
        color: "#f2c46d",
        assetPolicy: "new-only",
      },
    },
    { type: "set_geometry", id, geometry: { kind: "rock", detail: "refined" } },
  ];
}
const lanterns = (count: number) =>
  Array.from({ length: count }, (_, index) => lantern(index)).flat();
const lateFailure = {
  error:
    "The model returned an invalid scene update. Your last working scene is safe.",
  failure: "parser-failure",
  code: "INVALID_SCENE_UPDATE",
  diagnostic: {
    operation: 7,
    finishReason: "stop",
    issues: [{ code: "too_big", path: ["game", "rules"] }],
  },
};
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
  vi.resetModules();
  store = await import("../src/lib/store");
}, 60_000);
afterEach(() => vi.unstubAllGlobals());

it("clears the failure with Undo after a kept partial failure, and Redo brings Continue building back", async () => {
  expect(await orb().getState().load(existingWorld())).toBe(true);
  relay(lanterns(3), lateFailure);
  await orb().getState().run("Build a night market with ten lanterns");
  const failed = orb().getState();
  expect(failed.error).toMatch(/^Kept 3 finished objects\./);
  const recovery = failed.generationRecovery!;
  expect(recovery.keptFinished).toBe(3);
  expect(recovery.checkpoint).toBe(failed.project);

  orb().getState().undo();
  let state = orb().getState();
  expect(state.project.entities).toHaveLength(1);
  // No stale red toast and no Continue building for objects that are gone.
  expect(state.error).toBe("");
  expect(state.generationErrorCode).toBeUndefined();
  expect(state.generationRecovery).toBeUndefined();
  expect(state.notice).toBe("Previous change restored.");

  orb().getState().redo();
  state = orb().getState();
  expect(state.project.entities).toHaveLength(4);
  expect(state.error).toBe("");
  // The kept objects come back with their offer, bound to the redone world.
  expect(state.generationRecovery).toEqual({
    ...recovery,
    checkpoint: state.project,
  });
  expect(state.notice).toBe(
    "Kept 3 finished objects. Continue building to finish the rest.",
  );

  // Continue building from the redone world finishes the kept build.
  relay([...lantern(3), { type: "commit_revision", message: "Done." }]);
  await orb().getState().run(state.generationRecovery!.prompt);
  state = orb().getState();
  expect(state.error).toBe("");
  expect(state.project.entities).toHaveLength(5);
  expect(state.generationRecovery).toBeUndefined();
});

it("adds no Undo step for a turn that changed only the conversation", async () => {
  expect(await orb().getState().load(existingWorld())).toBe(true);
  relay([...lantern(0), { type: "commit_revision", message: "One lantern." }]);
  await orb().getState().run("Add a lantern");
  const built = orb().getState();
  expect(built.history).toHaveLength(1);

  // An answer that changes nothing in the world.
  relay([{ type: "commit_revision", message: "The lantern is amber." }]);
  await orb().getState().run("What color is the lantern?");
  const answered = orb().getState();
  expect(answered.error).toBe("");
  expect(answered.project.messages.at(-1)?.text).toBe("The lantern is amber.");
  expect(answered.history).toHaveLength(1);
  expect(answered.history.at(-1)).toBe(built.history.at(-1));
  // Undo still reverses the lantern, named by its own request.
  expect(store.undoStepLabel(answered)).toBe("Add a lantern");
  orb().getState().undo();
  expect(orb().getState().project.entities).toHaveLength(1);
});

it("names and undoes the first build into an empty world with ground, then Redo restores it", async () => {
  relay([
    ...lanterns(2),
    { type: "commit_revision", message: "Two lanterns." },
  ]);
  await orb().getState().run("Build two lanterns");
  const built = orb().getState();
  expect(built.phase).toBe("editing");
  expect(built.project.entities).toHaveLength(2);
  expect(store.undoEmptiesWorld(built)).toBe(true);

  orb().getState().undo();
  const undone = orb().getState();
  expect(undone.project.entities).toEqual([]);
  // The world stays open (ground and parcel), with a clear note.
  expect(undone.phase).toBe("editing");
  expect(undone.project.environment).toEqual(built.project.environment);
  expect(undone.notice).toBe("First build undone. Redo brings it back.");
  expect(store.undoEmptiesWorld(undone)).toBe(false);
  expect(undone.future).toHaveLength(1);

  orb().getState().redo();
  expect(orb().getState().project.entities).toHaveLength(2);
});

it("frames the parcel again when an undo empties the open world, never during a build", () => {
  const built: InitialProjectFrameLifecycle = {
    projectId: "world",
    phase: "editing",
    building: false,
    entityCount: 2,
  };
  const empty = { ...built, entityCount: 0 };
  expect(isProjectEmptiedFrame(built, empty)).toBe(true);
  // A failed first build that kept nothing, an empty world opened, a world
  // that was already empty, or a still-running build keep their own view.
  expect(isProjectEmptiedFrame({ ...built, building: true }, empty)).toBe(
    false,
  );
  expect(isProjectEmptiedFrame({ ...built, projectId: "other" }, empty)).toBe(
    false,
  );
  expect(isProjectEmptiedFrame(empty, empty)).toBe(false);
  expect(isProjectEmptiedFrame(built, { ...empty, building: true })).toBe(
    false,
  );
  expect(isProjectEmptiedFrame(built, { ...empty, phase: "landing" })).toBe(
    false,
  );
});
