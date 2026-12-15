import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ values: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(db.values.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    db.values.set(key, structuredClone(change(db.values.get(key))));
  },
  clear: async () => db.values.clear(),
}));
vi.mock("../src/lib/cloud-generation-journal", () => ({
  appendCloudGenerationOperation: vi.fn(),
  cancelCloudGenerationRun: vi.fn(async () => undefined),
}));

/**
 * Every record spends the slice, so the stream yields before each one; each
 * yield notes how many objects the scene held when it gave the frame back.
 */
const slicing = vi.hoisted(() => ({
  seen: [] as number[],
  onYield: undefined as undefined | ((count: number) => void),
  objects: (): number => 0,
}));
vi.mock("../src/lib/main-thread-yield", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/main-thread-yield")>()),
  RECORD_APPLY_SLICE_MS: 0,
  yieldToNextFrame: async () => {
    const count = slicing.objects();
    slicing.seen.push(count);
    slicing.onYield?.(slicing.seen.length);
  },
}));

import { fixtureCommands } from "../src/lib/fixtures";

let orb: typeof import("../src/lib/store").useOrb;

/** The whole fixture stream in one network chunk, as a buffered relay sends it. */
function burst(records: unknown[]) {
  const body = records.map((record) => `${JSON.stringify(record)}\n`).join("");
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(body));
              controller.close();
            },
          }),
        ),
    ),
  );
}

beforeEach(async () => {
  db.values.clear();
  vi.unstubAllGlobals();
  slicing.seen = [];
  slicing.onYield = undefined;
  vi.resetModules();
  ({ useOrb: orb } = await import("../src/lib/store"));
  slicing.objects = () => orb.getState().project.entities.length;
}, 60_000);

it("applies a buffered stream in slices, giving frames back between records", async () => {
  const records = [...fixtureCommands()];
  burst(records);

  await orb.getState().run("A floating island");

  const state = orb.getState();
  expect(state.building).toBe(false);
  expect(state.error).toBeFalsy();
  expect(state.project.entities).toHaveLength(14);
  expect(state.project.entities.every(({ stage }) => stage === "ready")).toBe(
    true,
  );
  // One yield before every record of the single chunk, with the scene
  // growing between them: the burst was not applied in one task. Two more
  // follow the last record, a commit: one after its save, and one before
  // the finished build renders, so neither runs in a save's task.
  expect(slicing.seen).toHaveLength(records.length + 2);
  expect(slicing.seen.slice(-3)).toEqual([14, 14, 14]);
  expect(slicing.seen[0]).toBe(0);
  for (let index = 1; index < slicing.seen.length; index++)
    expect(slicing.seen[index]).toBeGreaterThanOrEqual(slicing.seen[index - 1]);
  // Three records (seed, coarse, refined) per object.
  expect(slicing.seen.slice(0, 7)).toEqual([0, 1, 1, 1, 2, 2, 2]);
});

it("stops applying a buffered stream when the build is stopped between slices", async () => {
  const records = [...fixtureCommands()];
  burst(records);
  slicing.onYield = (count) => {
    if (count === 5) orb.getState().stop();
  };

  await orb.getState().run("A floating island");

  // No record after the stop was applied, and none was waited for.
  expect(slicing.seen).toHaveLength(5);
  const state = orb.getState();
  expect(state.building).toBe(false);
  expect(state.project.entities.length).toBeLessThanOrEqual(2);
});
