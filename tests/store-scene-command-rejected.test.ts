import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const local = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  clear: async () => local.clear(),
  del: async (key: string) => local.delete(key),
  get: async (key: string) => structuredClone(local.get(key)),
  set: async (key: string, value: unknown) =>
    local.set(key, structuredClone(value)),
  update: async (key: string, change: (value: unknown) => unknown) =>
    local.set(key, structuredClone(change(local.get(key)))),
}));
vi.mock("../src/lib/scene-review-observations-client", () => ({
  collectAuthoringReviewEvidence: vi.fn(async () => ({})),
}));

import { fixtureEntities } from "../src/lib/fixtures";
import { blankProject, type Project } from "../src/lib/protocol";
import { useOrb } from "../src/lib/store";

const connection = {
  provider: "openrouter" as const,
  model: "openai/gpt-6-astra",
  key: "synthetic-test-key",
};
const update = {
  type: "set_material",
  id: "tree-0",
  color: "#339966",
} as const;
const commit = { type: "commit_revision", message: "Recolored." } as const;
const skippedRules = {
  type: "scene_command_rejected",
  version: 1,
  operation: 2,
  commandType: "set_game",
  failure: "rejected",
  diagnostic: {
    code: "INVALID_SCENE_UPDATE",
    operation: 2,
    issues: [],
    application: { reason: "missing-game-entity" },
  },
};

function response(records: unknown[]) {
  return new Response(
    records.map((record) => JSON.stringify(record)).join("\n") + "\n",
  );
}

let before: Project;
beforeEach(async () => {
  local.clear();
  before = {
    ...blankProject(),
    revision: 7,
    entities: [fixtureEntities()[0], fixtureEntities()[1]],
  };
  await useOrb.getState().load(before);
  await useOrb.getState().save();
  useOrb.getState().set({ selected: undefined });
});
afterEach(() => vi.unstubAllGlobals());

describe("skipped add-on records", () => {
  it("keeps every applied change and reports what was not applied", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const encoder = new TextEncoder();
    const push = (record: unknown) =>
      controller.enqueue(encoder.encode(JSON.stringify(record) + "\n"));
    const fetcher = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(value) {
              controller = value;
            },
          }),
        ),
    );
    vi.stubGlobal("fetch", fetcher);

    const building = useOrb
      .getState()
      .run("Recolor the tree and add rules", connection);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    push(update);
    push(skippedRules);
    // Activity updates are throttled to one every two seconds.
    await vi.waitFor(
      () =>
        expect(useOrb.getState().authoringActivity.at(-1)).toMatchObject({
          kind: "waiting",
          message: "Couldn’t add the game rules; keeping everything else…",
        }),
      { timeout: 5_000 },
    );
    expect(useOrb.getState().project.entities[0].color).toBe(update.color);
    push(commit);
    controller.close();
    await building;

    const state = useOrb.getState();
    expect(state.error).toBeFalsy();
    expect(state.project.revision).toBe(before.revision + 2);
    expect(state.project.entities[0].color).toBe(update.color);
    expect(state.project.entities[1]).toEqual(before.entities[1]);
    // Saved, but reported as partial with the next step.
    expect(state.authoringActivity.at(-1)).toMatchObject({
      kind: "failed",
      message:
        "Scene saved. Not applied: the game rules. Everything else is saved; ask Orbsie again to add what’s missing.",
    });
  });

  it("clears the notice when a later command applies the same add-on", async () => {
    const recolor = { ...skippedRules, commandType: "set_material" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response([recolor, update, commit])),
    );

    await useOrb.getState().run("Recolor the tree", connection);

    const state = useOrb.getState();
    expect(state.error).toBeFalsy();
    expect(state.project.entities[0].color).toBe(update.color);
    expect(state.authoringActivity.at(-1)?.message).not.toContain(
      "Not applied",
    );
    expect(state.authoringActivity.at(-1)?.kind).not.toBe("failed");
  });

  it("reports skipped game rules once for a game request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response([update, skippedRules, commit])),
    );

    await useOrb
      .getState()
      .run("Make a game where I collect the trees", connection);

    const state = useOrb.getState();
    expect(state.error).toBeFalsy();
    expect(state.project.entities[0].color).toBe(update.color);
    const replies = state.project.messages
      .filter(({ role }) => role === "assistant")
      .map(({ text }) => text);
    expect(replies.filter((text) => text.includes("Not applied"))).toEqual([
      "Scene saved. Not applied: the game rules. Everything else is saved; ask Orbsie again to add what’s missing.",
    ]);
    expect(replies.join("\n")).not.toContain("still needs gameplay rules");
    expect(state.authoringActivity.at(-1)?.kind).toBe("failed");
  });

  it("treats a malformed skipped record as a failed stream", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        response([
          update,
          { ...skippedRules, commandType: "drop_tables" },
          commit,
        ]),
      ),
    );

    await useOrb.getState().run("Recolor the tree", connection);

    const state = useOrb.getState();
    expect(state.error).toBeTruthy();
    expect(state.project.revision).not.toBe(before.revision + 2);
  });
});
