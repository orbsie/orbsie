import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ values: new Map<string, any>() }));

vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(db.values.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    db.values.set(key, structuredClone(change(db.values.get(key))));
  },
}));

import { blankProject, type Command, type Project } from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";

let orb: typeof import("../src/lib/store").useOrb;

function island(): Project {
  return { ...blankProject(), revision: 3, entities: fixtureEntities() };
}

function ndjson(lines: unknown[]) {
  return new Response(lines.map((line) => JSON.stringify(line)).join("\n"));
}

beforeEach(async () => {
  db.values.clear();
  vi.unstubAllGlobals();
  vi.resetModules();
  orb = (await import("../src/lib/store")).useOrb;
  await orb.getState().recover();
});

const slower: Command = {
  type: "set_behavior",
  id: "platform-1",
  behavior: { type: "move", speed: 0.3, amplitude: 0.8, axis: "x" },
};

it("asks to reword a request when the model changes movement it was not asked to", async () => {
  const project = island();
  await orb.getState().load(project);
  await orb.getState().save();
  orb.getState().set({ selected: "platform-1" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ndjson([
        { type: "set_material", id: "platform-1", color: "#ed99b5" },
        slower,
        { type: "commit_revision", message: "Done." },
      ]),
    ),
  );

  await orb.getState().run("Make it pink");

  const failed = orb.getState();
  expect(failed.project).toEqual(project);
  expect(failed.error).toBe(
    "This edit was limited to the object’s look, so I didn’t change how it moves.",
  );
  expect(failed.generationRecovery).toMatchObject({
    prompt: "Make it pink",
    selected: "platform-1",
    editRequest: true,
  });
});

it("explains a server refusal of an unrequested movement change the same way", async () => {
  const project = island();
  await orb.getState().load(project);
  await orb.getState().save();
  orb.getState().set({ selected: "platform-1" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ndjson([
        {
          error: "The model returned a scene change that could not be applied.",
          failure: "parser-failure",
          code: "INVALID_SCENE_PROTOCOL",
          diagnostic: {
            operation: 1,
            finishReason: "stop",
            issues: [],
            protocolSubreason: "edit-scope-rejected",
            commandType: "set_behavior",
          },
        },
      ]),
    ),
  );

  await orb.getState().run("Make it bigger");

  const failed = orb.getState();
  expect(failed.error).toBe(
    "This edit didn’t ask to change how the object moves, so I left its movement as it was.",
  );
  expect(failed.generationRecovery?.editRequest).toBe(true);
});

it("keeps Try again for other refused edits", async () => {
  const project = island();
  await orb.getState().load(project);
  await orb.getState().save();
  orb.getState().set({ selected: "platform-1" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ndjson([
        { type: "set_material", id: "platform-0", color: "#ed99b5" },
        { type: "commit_revision", message: "Done." },
      ]),
    ),
  );

  await orb.getState().run("Make it pink");

  expect(orb.getState().error).toMatch(/outside the selection/);
  expect(orb.getState().generationRecovery).toBeDefined();
  expect(orb.getState().generationRecovery?.editRequest).toBeUndefined();
});
