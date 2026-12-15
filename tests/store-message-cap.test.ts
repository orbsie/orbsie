import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ values: new Map<string, any>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(db.values.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    db.values.set(key, structuredClone(change(db.values.get(key))));
  },
  clear: async () => db.values.clear(),
}));

import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";
import {
  compactProjectMessages,
  isMessageSummary,
  PROJECT_MESSAGE_CAP,
} from "../src/lib/kept-draft";

let orb: typeof import("../src/lib/store").useOrb;

function longLivedWorld(count: number): Project {
  return projectSchema.parse({
    ...blankProject(),
    title: "Long-lived garden",
    revision: count,
    entities: [{ ...fixtureEntities()[0], stage: "ready" }],
    messages: Array.from({ length: count }, (_, index) =>
      index % 2 === 0
        ? { role: "user", text: `Request ${index / 2 + 1}` }
        : { role: "assistant", text: `Reply ${(index + 1) / 2}` },
    ),
  });
}

function relayEdit(id: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          [
            { type: "set_material", id, color: "#ff66aa" },
            { type: "commit_revision", message: "The tree is pink now." },
          ]
            .map((record) => JSON.stringify(record))
            .join("\n") + "\n",
        ),
    ),
  );
}

beforeEach(async () => {
  db.values.clear();
  vi.unstubAllGlobals();
  vi.resetModules();
  orb = (await import("../src/lib/store")).useOrb;
}, 60_000);

it.each([498, 499, 500])(
  "keeps a world with %i messages editable",
  async (count) => {
    const world = longLivedWorld(count);
    expect(await orb.getState().load(world)).toBe(true);
    relayEdit(world.entities[0].id);

    const result = await orb.getState().run("Make the tree pink");

    const state = orb.getState();
    expect(state.error).toBe("");
    expect(result).toEqual({
      projectId: world.id,
      revision: state.project.revision,
    });
    expect(state.project.entities[0].color).toBe("#ff66aa");
    const messages = state.project.messages;
    expect(messages.length).toBeLessThanOrEqual(PROJECT_MESSAGE_CAP);
    expect(messages.filter(isMessageSummary)).toHaveLength(1);
    expect(messages[0].text).toMatch(
      new RegExp(
        `^Earlier conversation \\(${count - 400} messages\\) summarized\\.`,
      ),
    );
    expect(messages.slice(-2)).toEqual([
      { role: "user", text: "Make the tree pink" },
      { role: "assistant", text: "The tree is pink now." },
    ]);
    // The newest 400 earlier messages stay verbatim.
    expect(messages.slice(1, -2)).toEqual(world.messages.slice(-400));
    // The saved world still parses under the unchanged schema cap.
    expect(projectSchema.safeParse(state.project).success).toBe(true);
    expect(state.history.at(-1)?.messages[0]).toEqual(messages[0]);
  },
);

it("leaves short transcripts untouched", () => {
  const world = longLivedWorld(40);
  expect(compactProjectMessages(world)).toBe(world);
});

it("folds an earlier summary into one summary entry", () => {
  const once = compactProjectMessages(longLivedWorld(500));
  expect(once.messages).toHaveLength(401);
  const grown = projectSchema.parse({
    ...once,
    messages: [
      ...once.messages,
      ...Array.from({ length: 98 }, (_, index) => ({
        role: index % 2 ? "assistant" : "user",
        text: `Later ${index}`,
      })),
    ],
  });
  const twice = compactProjectMessages(grown);
  expect(twice.messages).toHaveLength(401);
  expect(twice.messages.filter(isMessageSummary)).toHaveLength(1);
  // 100 originally folded + 98 newly folded (the old summary is absorbed).
  expect(twice.messages[0].text).toMatch(
    /^Earlier conversation \(198 messages\) summarized\./,
  );
  expect(twice.messages[0].text.length).toBeLessThanOrEqual(5000);
});
