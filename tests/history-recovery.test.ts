import { beforeEach, expect, it, vi } from "vitest";
import { blankProject, projectSchema } from "../src/lib/protocol";
const db = vi.hoisted(() => ({
  values: new Map<string, any>(),
  queue: Promise.resolve(),
  beforeGet: undefined as (() => Promise<void>) | undefined,
}));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => {
    await db.beforeGet?.();
    return structuredClone(db.values.get(key));
  },
  set: async (key: string, value: unknown) => {
    db.values.set(key, structuredClone(value));
  },
  clear: async () => {
    db.values.clear();
  },
  update: (key: string, change: (value: any) => any) => {
    db.queue = db.queue.then(() => {
      db.values.set(key, structuredClone(change(db.values.get(key))));
    });
    return db.queue;
  },
}));
let orb: typeof import("../src/lib/store").useOrb;
const reload = async () => {
  await db.queue;
  vi.resetModules();
  orb = (await import("../src/lib/store")).useOrb;
  await orb.getState().recover();
};
beforeEach(async () => {
  db.values.clear();
  db.queue = Promise.resolve();
  db.beforeGet = undefined;
  await reload();
});
it("bounds saved stacks and discards malformed, cross-project, and impossible future revisions", async () => {
  const project = { ...blankProject(), revision: 100 };
  const before = { ...project, title: "Valid before", revision: 99 };
  await orb.getState().load(project);
  orb.setState({
    history: Array.from({ length: 30 }, (_, i) => ({
      ...project,
      revision: i,
    })),
    future: Array.from({ length: 30 }, (_, i) => ({
      ...project,
      revision: i + 30,
    })),
  });
  await orb.getState().save();
  await reload();
  await orb.getState().load(orb.getState().recovered!);
  expect(orb.getState().history).toHaveLength(20);
  expect(orb.getState().history[0].revision).toBe(10);
  expect(orb.getState().future).toHaveLength(20);
  const records = db.values.get("orbsie-history");
  records[project.id].history = [blankProject(), { invalid: true }, before];
  records[project.id].future = [null, { ...project, revision: 101 }];
  db.values.set("orbsie-history", records);
  db.values.set("orbsie-library", {
    ...db.values.get("orbsie-library"),
    malformed: { invalid: true },
    wrongKey: before,
  });
  await reload();
  await orb.getState().load(orb.getState().recovered!);
  expect(orb.getState().history).toEqual([before]);
  expect(orb.getState().future).toEqual([]);
  expect(orb.getState().drafts).toHaveLength(1);
});
it("does not restore history onto a different snapshot with the same project ID and revision", async () => {
  const project = { ...blankProject(), revision: 2 };
  const before = { ...project, revision: 1 };
  await orb.getState().load(project);
  orb.setState({ history: [before] });
  await orb.getState().save();
  const cloud = { ...project, title: "Different cloud content" };
  db.values.set("orbsie-library", { [cloud.id]: cloud });
  db.values.set("orbsie-draft", { project: cloud });
  await reload();
  await orb.getState().load(orb.getState().recovered!);
  expect(orb.getState().project).toEqual(cloud);
  expect(orb.getState().history).toEqual([]);
  expect(orb.getState().future).toEqual([]);
});
it("does not replace recovered metadata when a different project opens during recovery", async () => {
  const project = { ...blankProject(), revision: 2 };
  db.values.set("orbsie-draft", {
    project,
    history: [{ ...project, revision: 1 }],
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  db.beforeGet = () => gate;
  const recovery = orb.getState().recover();
  const next = { ...blankProject(), title: "Selected while loading" };
  const opening = orb.getState().load(next);
  release();
  await Promise.all([recovery, opening]);
  expect(orb.getState().project).toEqual(next);
  expect(orb.getState().history).toEqual([]);
  expect(orb.getState().recovered).toBeUndefined();
});
it("keeps the latest selected world when history reads finish out of order", async () => {
  const first = { ...blankProject(), title: "First" };
  const latest = { ...blankProject(), title: "Latest" };
  db.values.set("orbsie-history", {
    [first.id]: {
      project: first,
      history: [{ ...first, revision: 0 }],
      future: [],
    },
    [latest.id]: {
      project: latest,
      history: [{ ...latest, revision: 0 }],
      future: [],
    },
  });
  let releaseFirst!: () => void;
  let releaseLatest!: () => void;
  let firstRead!: () => void;
  let latestRead!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const latestGate = new Promise<void>((resolve) => {
    releaseLatest = resolve;
  });
  const firstStarted = new Promise<void>((resolve) => {
    firstRead = resolve;
  });
  const latestStarted = new Promise<void>((resolve) => {
    latestRead = resolve;
  });
  let reads = 0;
  db.beforeGet = async () => {
    if (++reads === 1) {
      firstRead();
      await firstGate;
    } else if (reads === 2) {
      latestRead();
      await latestGate;
    }
  };
  const openingFirst = orb.getState().load(first);
  await firstStarted;
  const openingLatest = orb.getState().load(latest);
  await latestStarted;
  releaseLatest();
  await openingLatest;
  releaseFirst();
  await openingFirst;
  expect(orb.getState().project).toEqual(latest);
  expect(orb.getState().history).toEqual([{ ...latest, revision: 0 }]);
});
it("does not install stale history after a synchronous play load", async () => {
  const editing = { ...blankProject(), title: "Editing" };
  const playing = { ...blankProject(), title: "Playing" };
  db.values.set("orbsie-history", {
    [editing.id]: {
      project: editing,
      history: [{ ...editing, revision: 0 }],
      future: [],
    },
  });
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const readStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  db.beforeGet = async () => {
    started();
    await gate;
  };
  const opening = orb.getState().load(editing);
  await readStarted;
  await orb.getState().load(playing, true);
  release();
  await opening;
  expect(orb.getState().project).toEqual(playing);
  expect(orb.getState().history).toEqual([]);
});
it("does not install or save a cloud world cancelled during history recovery", async () => {
  const current = { ...blankProject(), title: "Current" };
  const cloud = { ...blankProject(), title: "Cloud" };
  const next = { ...blankProject(), title: "Next" };
  await orb.getState().load(current);
  await orb.getState().save();
  db.values.set("orbsie-history", {
    [cloud.id]: { project: cloud, history: [], future: [] },
  });
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const readStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  db.beforeGet = async () => {
    started();
    await gate;
  };
  const opening = orb.getState().loadCloud(cloud);
  await readStarted;
  orb.getState().set({ project: next });
  await orb.getState().save();
  release();
  expect(await opening).toBe(false);
  expect(orb.getState().project).toEqual(next);
  expect(db.values.get("orbsie-draft").project).toEqual(next);
});
it("cancels cloud recovery when its scope expires during history recovery", async () => {
  const current = { ...blankProject(), title: "Current" };
  const cloud = { ...blankProject(), title: "Cloud" };
  await orb.getState().load(current);
  await orb.getState().save();
  db.values.set("orbsie-history", {
    [cloud.id]: { project: cloud, history: [], future: [] },
  });
  let release!: () => void;
  let started!: () => void;
  let inScope = true;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const readStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  db.beforeGet = async () => {
    started();
    await gate;
  };
  const opening = orb.getState().loadCloud(cloud, () => inScope);
  await readStarted;
  inScope = false;
  release();
  expect(await opening).toBe(false);
  expect(orb.getState().project).toEqual(current);
  expect(db.values.get("orbsie-draft").project).toEqual(current);
});
it("invalidates a pending history read when local data is reset", async () => {
  const current = orb.getState().project;
  const openingProject = { ...blankProject(), title: "Opening" };
  db.values.set("orbsie-history", {
    [openingProject.id]: { project: openingProject, history: [], future: [] },
  });
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const readStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  db.beforeGet = async () => {
    started();
    await gate;
  };
  const opening = orb.getState().load(openingProject);
  await readStarted;
  const reset = orb.getState().resetLocalData();
  release();
  await Promise.all([opening, reset]);
  expect(orb.getState().project).toEqual(current);
  expect(orb.getState().history).toEqual([]);
});
it("does not persist history for a rejected stale library save", async () => {
  const project = { ...blankProject(), revision: 3 };
  await orb.getState().load(project);
  orb.setState({ history: [{ ...project, revision: 2 }] });
  await orb.getState().save();
  const record = structuredClone(db.values.get("orbsie-history")[project.id]);
  await orb.getState().load({ ...project, revision: 1 });
  orb.setState({ history: [{ ...project, revision: 0 }] });
  await orb.getState().save();
  expect(orb.getState().readOnly).toBe(true);
  expect(db.values.get("orbsie-history")[project.id]).toEqual(record);
});
it("restores undo and redo across fresh module reloads while revisions keep increasing", async () => {
  const before = { ...blankProject(), title: "Before", revision: 1 };
  const current = { ...before, title: "After", revision: 2 };
  await orb.getState().load(current);
  orb.setState({ history: [before] });
  await orb.getState().save();
  await reload();
  await orb.getState().load(orb.getState().recovered!);
  expect(orb.getState().history).toEqual([before]);
  orb.getState().undo();
  await orb.getState().save();
  expect(orb.getState().project).toMatchObject({
    title: "Before",
    revision: 3,
  });
  await reload();
  await orb.getState().load(orb.getState().recovered!);
  expect(orb.getState().future).toEqual([current]);
  orb.getState().redo();
  await orb.getState().save();
  expect(orb.getState().project).toMatchObject({ title: "After", revision: 4 });
  expect(orb.getState().readOnly).toBe(false);
});
it("recovers each project's own history when opening a saved library world", async () => {
  const a = { ...blankProject(), title: "A", revision: 2 };
  const b = { ...blankProject(), title: "B", revision: 2 };
  for (const project of [a, b]) {
    await orb.getState().load(project);
    orb.setState({
      history: [{ ...project, title: `${project.title} before`, revision: 1 }],
    });
    await orb.getState().save();
  }
  await reload();
  await orb.getState().loadDrafts();
  await orb
    .getState()
    .load(orb.getState().drafts.find((project) => project.id === a.id)!);
  expect(orb.getState().history[0]?.title).toBe("A before");
  await orb
    .getState()
    .load(orb.getState().drafts.find((project) => project.id === b.id)!);
  expect(orb.getState().history[0]?.title).toBe("B before");
});
it("retains history from the older single-draft record format", async () => {
  const project = { ...blankProject(), revision: 2 };
  const before = { ...project, revision: 1 };
  db.values.set("orbsie-draft", { project, history: [before] });
  await reload();
  await orb.getState().load(orb.getState().recovered!);
  expect(orb.getState().history).toEqual([before]);
  expect(orb.getState().future).toEqual([]);
});

const editedTree = "Make the tree taller";
async function editFixtureTree() {
  const { fixtureEntities } = await import("../src/lib/fixtures");
  const project = {
    ...blankProject(),
    revision: 1,
    entities: fixtureEntities().slice(0, 2),
    messages: [
      { role: "user" as const, text: "Build a sunny island" },
      { role: "assistant" as const, text: "Your island is alive!" },
    ],
  };
  await orb.getState().load(project);
  orb.getState().set({ selected: "tree-0" });
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(
      async () =>
        new Response(
          [
            { type: "set_transform", id: "tree-0", scale: [1.2, 2.4, 1.2] },
            { type: "commit_revision", message: "Done. The tree is taller." },
          ]
            .map((command) => JSON.stringify(command) + "\n")
            .join(""),
        ),
    ),
  );
  await orb.getState().run(editedTree);
  vi.unstubAllGlobals();
  return project;
}
it("keeps the conversation and the selection through undo and redo", async () => {
  const before = await editFixtureTree();
  const edited = orb.getState().project;
  expect(edited.entities[0].scale).toEqual([1.2, 2.4, 1.2]);
  const transcript = edited.messages;
  expect(transcript.map(({ text }) => text)).toContain(editedTree);
  const { undoStepLabel, redoStepLabel, historyNoteKind } =
    await import("../src/lib/store");
  const { authoringHistory } = await import("../src/lib/authoring-history");
  expect(undoStepLabel(orb.getState())).toBe(editedTree);

  orb.getState().undo();
  const undone = orb.getState();
  expect(undone.project.entities).toEqual(before.entities);
  // The transcript keeps the request, and a saved note records the undo.
  const undidNote = {
    role: "assistant" as const,
    text: `Undid “${editedTree}”.`,
  };
  expect(undone.project.messages).toEqual([...transcript, undidNote]);
  expect(historyNoteKind(undidNote)).toBe("undo");
  expect(undone.authoringActivity).toEqual([]);
  expect(JSON.stringify(undone.project)).not.toContain(
    "Waiting for a response",
  );
  expect(undone.selected).toBe("tree-0");
  expect(redoStepLabel(undone)).toBe(editedTree);
  // The model's recent conversation says the edit was reversed.
  expect(authoringHistory(undone.project, "Make it blue").at(-1)).toEqual(
    undidNote,
  );
  await orb.getState().save();
  expect(db.values.get("orbsie-library")[before.id].messages).toEqual([
    ...transcript,
    undidNote,
  ]);

  orb.getState().redo();
  const redone = orb.getState();
  expect(redone.project.entities).toEqual(edited.entities);
  expect(redone.project.messages).toEqual([
    ...transcript,
    undidNote,
    { role: "assistant", text: `Redid “${editedTree}”.` },
  ]);
  expect(redone.selected).toBe("tree-0");
  expect(undoStepLabel(redone)).toBe(editedTree);

  // A reload keeps both notes; Undo still names the change.
  await orb.getState().save();
  await orb
    .getState()
    .load(structuredClone(db.values.get("orbsie-library")[before.id]));
  expect(orb.getState().project.messages.slice(-2)).toEqual(
    redone.project.messages.slice(-2),
  );
});
it("names undo and redo steps from saved notes after a reload", async () => {
  const { undoStepLabel, redoStepLabel } = await import("../src/lib/store");
  const world = { ...blankProject(), revision: 3 };
  const note = (text: string) => ({
    ...world,
    messages: [
      { role: "user" as const, text: editedTree },
      { role: "assistant" as const, text: "Done." },
      { role: "assistant" as const, text },
    ],
  });
  // Restored stacks are new objects, so only the transcript can say.
  const restored = { history: [{ ...world }], future: [{ ...world }] };
  expect(
    redoStepLabel({ ...restored, project: note(`Undid “${editedTree}”.`) }),
  ).toBe(editedTree);
  expect(
    undoStepLabel({ ...restored, project: note(`Redid “${editedTree}”.`) }),
  ).toBe(editedTree);
  expect(
    redoStepLabel({ ...restored, project: note("Undid the last change.") }),
  ).toBeUndefined();
  expect(
    redoStepLabel({ ...restored, project: note(`Redid “${editedTree}”.`) }),
  ).toBeUndefined();
});
it("adds an undo note to a full transcript without passing the cap", async () => {
  await editFixtureTree();
  const full = Array.from({ length: 500 }, (_, index) => ({
    role: index % 2 ? ("assistant" as const) : ("user" as const),
    text: `Message ${index}`,
  }));
  orb
    .getState()
    .set({ project: { ...orb.getState().project, messages: full } });
  orb.getState().undo();
  const { messages } = orb.getState().project;
  expect(messages.length).toBeLessThanOrEqual(500);
  // The replaced transcript no longer names the request.
  expect(messages.at(-1)).toEqual({
    role: "assistant",
    text: "Undid the last change.",
  });
  expect(projectSchema.safeParse(orb.getState().project).success).toBe(true);
});
it("does not undo or redo while playing", async () => {
  await editFixtureTree();
  const edited = orb.getState().project;
  orb.getState().set({ playing: true });
  orb.getState().undo();
  expect(orb.getState().project).toBe(edited);
  expect(orb.getState().history).toHaveLength(1);
  orb.getState().set({ playing: false });
  orb.getState().undo();
  orb.getState().set({ playing: true });
  const undone = orb.getState().project;
  orb.getState().redo();
  expect(orb.getState().project).toBe(undone);
  expect(orb.getState().future).toHaveLength(1);
});
