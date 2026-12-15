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

const skips = (unresolved: { commandType: string; dependsOn?: string }[]) => ({
  type: "scene_command_skips",
  version: 1,
  unresolved,
});
const rules = {
  type: "set_game",
  game: {
    variables: [],
    rules: [
      {
        id: "touch-tree",
        trigger: { type: "collision", entityId: "tree-0" },
        conditions: [],
        actions: [{ type: "win" }],
      },
    ],
  },
};

function response(records: unknown[], headers?: Record<string, string>) {
  return new Response(
    records.map((record) => JSON.stringify(record)).join("\n") + "\n",
    { headers },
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
    push(skips([{ commandType: "set_game" }]));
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

  it("reports nothing missing when the server resolved every skip", async () => {
    const recolor = { ...skippedRules, commandType: "set_material" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response([recolor, update, skips([]), commit])),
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

  it("does not let an applied command of the same type hide a skip", async () => {
    // The skipped recolor targeted another object; tree-0's recolor applied.
    const recolor = { ...skippedRules, commandType: "set_material" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        response([
          recolor,
          update,
          skips([{ commandType: "set_material" }]),
          commit,
        ]),
      ),
    );

    await useOrb.getState().run("Recolor the tree", connection);

    const state = useOrb.getState();
    expect(state.authoringActivity.at(-1)).toMatchObject({
      kind: "failed",
      message:
        "Scene saved. Not applied: a material change. Everything else is saved; ask Orbsie again to add what’s missing.",
    });
  });

  it("reports a repaired compound game add-on as applied (P6)", async () => {
    const system = { ...skippedRules, commandType: "build_game_system" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response([update, system, rules, skips([]), commit])),
    );

    await useOrb.getState().run("Recolor the tree", connection);

    const state = useOrb.getState();
    expect(state.error).toBeFalsy();
    expect(state.project.game).toBeTruthy();
    expect(
      state.project.messages.some(({ text }) => text.includes("Not applied")),
    ).toBe(false);
    // Only the new, unverified game keeps the run open; nothing is missing.
    expect(state.authoringActivity.at(-1)?.message).toBe(
      "Game scene saved. Gameplay still needs verification.",
    );
  });

  it("commits a review-bound standard run with a skipped add-on (P5)", async () => {
    const fetcher = vi.fn(async (url: string) =>
      url === "/api/generate"
        ? response(
            [
              update,
              skippedRules,
              skips([{ commandType: "set_game" }]),
              commit,
            ],
            {
              "X-Orbsie-Authoring-Run-Id":
                "11111111-1111-4111-8111-111111111111",
            },
          )
        : Response.json({ error: "unavailable" }, { status: 503 }),
    );
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree and add rules", {
      ...connection,
      authoringReview: true,
    } as never);

    const state = useOrb.getState();
    // The commit is kept; only the (unavailable) review is left unfinished,
    // and the skipped add-on is reported like on every other path.
    const notApplied =
      "Not applied: the game rules. Everything else is saved; ask Orbsie again to add what’s missing.";
    expect(state.project.revision).toBe(before.revision + 2);
    expect(state.project.entities[0].color).toBe(update.color);
    expect(state.error).toBe(
      `Scene saved, but review could not finish. Your world is safe. ${notApplied}`,
    );
    expect(state.authoringActivity.at(-1)?.message).toBe(
      `Scene saved, but review could not finish. ${notApplied}`,
    );
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "/api/generate",
      "/api/generate/review",
    ]);
  });

  it("keeps the Not applied line when a review-bound run cannot start its review", async () => {
    const fetcher = vi.fn(async () =>
      response([
        update,
        skippedRules,
        skips([{ commandType: "set_game" }]),
        commit,
      ]),
    );
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree and add rules", {
      ...connection,
      authoringReview: true,
    } as never);

    const state = useOrb.getState();
    expect(state.project.revision).toBe(before.revision + 2);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(state.authoringActivity.at(-1)?.message).toBe(
      "Scene saved, but review could not finish. Not applied: the game rules. Everything else is saved; ask Orbsie again to add what’s missing.",
    );
  });

  it("treats a skip summary without any skipped command as a failed stream", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response([update, skips([]), commit])),
    );

    await useOrb.getState().run("Recolor the tree", connection);

    const state = useOrb.getState();
    expect(state.error).toBeTruthy();
    expect(state.project.revision).not.toBe(before.revision + 2);
  });

  it.each([
    { label: "rejected", dependsOn: undefined },
    { label: "skipped with a level layout", dependsOn: "build_level_layout" },
  ])(
    "reports game rules $label once for a game request",
    async ({ dependsOn }) => {
      const records = dependsOn
        ? [
            update,
            { ...skippedRules, commandType: "build_level_layout" },
            { ...skippedRules, failure: "dependency-rejected", dependsOn },
            skips([
              { commandType: "build_level_layout" },
              { commandType: "set_game", dependsOn },
            ]),
            commit,
          ]
        : [update, skippedRules, skips([{ commandType: "set_game" }]), commit];
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => response(records)),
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
        dependsOn
          ? "Scene saved. Not applied: a connected level layout and the game rules. Everything else is saved; ask Orbsie again to add what’s missing."
          : "Scene saved. Not applied: the game rules. Everything else is saved; ask Orbsie again to add what’s missing.",
      ]);
      expect(replies.join("\n")).not.toContain("still needs gameplay rules");
      expect(state.authoringActivity.at(-1)?.kind).toBe("failed");
    },
  );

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
