import { beforeEach, expect, it, vi } from "vitest";
// What save() wrote at cd212766, the release before saves yielded to the
// next frame: the input worlds, the pinned savedAt and every record.
import saved from "./fixtures/local-save-records-cd212766.json";

const db = vi.hoisted(() => ({ values: new Map<string, unknown>() }));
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
}));
vi.mock("../src/lib/cloud-generation-journal", () => ({
  appendCloudGenerationOperation: vi.fn(),
  cancelCloudGenerationRun: vi.fn(async () => undefined),
}));

import { useOrb } from "../src/lib/store";
import { blankProject, type Project } from "../src/lib/protocol";
import { fixtureCommands } from "../src/lib/fixtures";

const records = saved.records as Record<string, unknown>;
const { before, after, other } = saved.input as unknown as Record<
  "before" | "after" | "other",
  Project
>;
const draft = records["orbsie-draft"] as {
  project: Project;
  history: Project[];
  future: Project[];
  savedAt: number;
};
const bytes = (value: unknown) => JSON.stringify(value);

beforeEach(() => {
  db.values.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useOrb.setState({
    project: blankProject(),
    phase: "landing",
    building: false,
    saved: false,
    readOnly: false,
    recovered: undefined,
    drafts: [],
    draftHistory: {},
    history: [],
    future: [],
  });
});

it("opens a world saved by the earlier release, with its history", async () => {
  for (const [key, value] of Object.entries(records))
    db.values.set(key, structuredClone(value));

  await useOrb.getState().recover();
  expect(bytes(useOrb.getState().recovered)).toBe(bytes(draft.project));
  await useOrb.getState().loadDrafts();
  expect(
    useOrb
      .getState()
      .drafts.map(({ id }) => id)
      .sort(),
  ).toEqual([after.id, other.id].sort());
  const history = await useOrb.getState().readHistoryFor(draft.project);
  expect(bytes(history?.history)).toBe(bytes(draft.history));

  await useOrb.getState().load(useOrb.getState().recovered!);
  const state = useOrb.getState();
  expect(bytes(state.project)).toBe(bytes(draft.project));
  expect(bytes(state.history)).toBe(bytes(draft.history));
  expect(state.future).toEqual([]);
  expect(state.saved).toBe(true);
});

it("writes the earlier release's bytes, so that release opens new saves", async () => {
  vi.spyOn(Date, "now").mockReturnValue(saved.savedAt);
  db.values.set("orbsie-library", { [other.id]: other });
  db.values.set("orbsie-history", {
    [other.id]: { project: other, history: [], future: [] },
  });

  await useOrb.getState().load(after);
  useOrb.setState({ history: [before], future: [] });
  await useOrb.getState().save();

  expect(useOrb.getState().saved).toBe(true);
  expect([...db.values.keys()]).toEqual(Object.keys(records));
  for (const [key, value] of Object.entries(records))
    expect(bytes(db.values.get(key))).toBe(bytes(value));
});

it("saves a finished build in the same records, and reopens it", async () => {
  const body = [...fixtureCommands()]
    .map((record) => `${JSON.stringify(record)}\n`)
    .join("");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body)),
  );

  await useOrb.getState().run("A floating island");

  const built = useOrb.getState();
  expect(built.building).toBe(false);
  expect(built.saved).toBe(true);
  expect(built.project.entities).toHaveLength(14);
  const written = db.values.get("orbsie-draft") as typeof draft;
  expect(Object.keys(written)).toEqual(Object.keys(draft));
  expect(Object.keys(db.values.get("orbsie-history") as object)).toEqual([
    built.project.id,
  ]);
  expect(
    bytes(
      (db.values.get("orbsie-library") as Record<string, Project>)[
        built.project.id
      ],
    ),
  ).toBe(bytes(written.project));

  useOrb.setState({ recovered: undefined, drafts: [], draftHistory: {} });
  await useOrb.getState().recover();
  expect(bytes(useOrb.getState().recovered)).toBe(bytes(written.project));
  await useOrb.getState().load(useOrb.getState().recovered!);
  expect(bytes(useOrb.getState().project)).toBe(bytes(written.project));
  expect(useOrb.getState().project).toEqual(built.project);
  expect(useOrb.getState().saved).toBe(true);
});
