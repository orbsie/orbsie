import { afterEach, beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ values: new Map<string, any>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(db.values.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    db.values.set(key, structuredClone(change(db.values.get(key))));
  },
  clear: async () => db.values.clear(),
}));

import { compileAuthoringPlan } from "../src/lib/authoring-plan";
import { blankProject, type Project } from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";

type Listener = (event: {
  key: string | null;
  newValue: string | null;
}) => void;
let orb: typeof import("../src/lib/store").useOrb;
let storage: Map<string, string>;
let storageListeners: Listener[];

const leaseKey = (id: string) => `orbsie-writer:${id}`;
const owner = (id: string) =>
  (JSON.parse(storage.get(leaseKey(id)) ?? "null") as { owner: string } | null)
    ?.owner;

/** Another tab writes the shared lease; this tab hears a storage event. */
function otherTab(id: string, action: "claim" | "release") {
  const key = leaseKey(id);
  const newValue =
    action === "claim"
      ? JSON.stringify({ owner: "other-tab", expiresAt: Date.now() + 45_000 })
      : null;
  if (newValue) storage.set(key, newValue);
  else storage.delete(key);
  for (const listener of storageListeners) listener({ key, newValue });
}

function world(): Project {
  return {
    ...blankProject(),
    title: "Shared garden",
    revision: 2,
    entities: [{ ...fixtureEntities()[0], stage: "ready" }],
  };
}

beforeEach(async () => {
  db.values.clear();
  storage = new Map();
  storageListeners = [];
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal("window", {
    addEventListener: (type: string, listener: Listener) => {
      if (type === "storage") storageListeners.push(listener);
    },
  });
  vi.resetModules();
  orb = (await import("../src/lib/store")).useOrb;
}, 60_000);
afterEach(() => {
  vi.unstubAllGlobals();
});

it("turns read-only when another tab takes the world and takes it back on request", async () => {
  const project = world();
  expect(await orb.getState().load(project)).toBe(true);
  await orb.getState().save();
  const tab = owner(project.id);
  expect(tab).toBeDefined();

  otherTab(project.id, "claim");
  expect(orb.getState().readOnly).toBe(true);
  // The other tab saves a newer revision of the same world on this device.
  const edited = { ...project, title: "Edited elsewhere", revision: 5 };
  db.values.set("orbsie-library", { [project.id]: edited });

  const result = await orb.getState().run("Add a pond");
  expect(result).toEqual({ rejected: "lease" });
  expect(orb.getState().project.messages).toEqual([]);

  expect(await orb.getState().takeOverWorld()).toBe(true);
  const state = orb.getState();
  expect(state.readOnly).toBe(false);
  expect(state.project).toEqual(edited);
  expect(state.saved).toBe(true);
  expect(state.notice).toBe("You can edit this world here now.");
  expect(owner(project.id)).toBe(tab);
});

it("opens a world held by another tab as a neutral notice, not an error", async () => {
  const project = world();
  otherTab(project.id, "claim");
  expect(await orb.getState().load(project)).toBe(true);
  const state = orb.getState();
  expect(state.readOnly).toBe(true);
  // A second tab is a normal state: the banner offers Edit here instead.
  expect(state.error).toBe("");
  expect(state.notice).toBe(
    "This world is open in another tab. Choose Edit here instead to make changes in this tab.",
  );
});

it("reports another tab taking the world over as a notice", async () => {
  const project = world();
  expect(await orb.getState().load(project)).toBe(true);
  await orb.getState().save();
  otherTab(project.id, "claim");
  const state = orb.getState();
  expect(state.readOnly).toBe(true);
  expect(state.error).toBe("");
  expect(state.notice).toMatch(/^Another tab took over this world\./);
});

it("offers open build requirements as a neutral notice, not an error", async () => {
  const base = world();
  const id = base.entities[0].id;
  const plan = compileAuthoringPlan(
    {
      type: "authoring_plan",
      version: 1,
      intent: "object",
      design: { purpose: "A garden bed" },
      requirements: [{ id: "bed-ready", kind: "ready-entities", targets: [id] }],
      steps: [
        {
          id: "bed",
          summary: "Plant the bed",
          targets: [id],
          dependsOn: [],
          requirements: ["bed-ready"],
        },
      ],
    },
    [id],
  );
  expect(await orb.getState().load({ ...base, authoring: { plan } })).toBe(
    true,
  );
  const state = orb.getState();
  expect(state.readOnly).toBe(false);
  expect(state.error).toBe("");
  expect(state.notice).toBe(
    "Some build requirements are still open. Continue when you’re ready.",
  );
});

it("clears the last world's read-only notice when a writable world opens", async () => {
  const held = world();
  otherTab(held.id, "claim");
  expect(await orb.getState().load(held)).toBe(true);
  expect(orb.getState().notice).toMatch(/^This world is open in another tab\./);
  // Back to planet, then a different world this tab can edit.
  orb.getState().set({ phase: "landing" });
  const next = { ...world(), id: "other-world", title: "Quiet pond" };
  expect(await orb.getState().load(next)).toBe(true);
  const state = orb.getState();
  expect(state.readOnly).toBe(false);
  expect(state.error).toBe("");
  expect(state.notice).toBe("");
});

it("keeps a notice that loading did not set", async () => {
  orb.getState().set({ notice: "Previous change restored." });
  expect(await orb.getState().load(world())).toBe(true);
  expect(orb.getState().notice).toBe("Previous change restored.");
});

it("reports a save that finds the world taken as a neutral notice", async () => {
  const project = world();
  expect(await orb.getState().load(project)).toBe(true);
  // Both tabs opened the world at nearly the same time: the other tab's
  // lease landed without a storage event reaching this tab.
  storage.set(
    leaseKey(project.id),
    JSON.stringify({ owner: "other-tab", expiresAt: Date.now() + 45_000 }),
  );
  await orb.getState().save();
  const state = orb.getState();
  expect(state.readOnly).toBe(true);
  expect(state.error).toBe("");
  expect(state.notice).toBe(
    "This world is open in another tab. Choose Edit here instead to make changes in this tab.",
  );
});

it("reclaims the world when the other tab releases it", async () => {
  const project = world();
  expect(await orb.getState().load(project)).toBe(true);
  await orb.getState().save();
  otherTab(project.id, "claim");
  expect(orb.getState().readOnly).toBe(true);

  otherTab(project.id, "release");
  await vi.waitFor(() => expect(orb.getState().readOnly).toBe(false));
  expect(owner(project.id)).toBeDefined();
  expect(owner(project.id)).not.toBe("other-tab");
});

it("does not take over while the other tab still holds the lease unless forced", async () => {
  const project = world();
  expect(await orb.getState().load(project)).toBe(true);
  otherTab(project.id, "claim");
  expect(await orb.getState().takeOverWorld(false)).toBe(false);
  expect(orb.getState().readOnly).toBe(true);
  expect(owner(project.id)).toBe("other-tab");
});

it("reclaims the other tab's saved edits, not this tab's unsaved memory", async () => {
  const project = world();
  expect(await orb.getState().load(project)).toBe(true);
  await orb.getState().save();
  // Unsaved work at a higher revision is left in this tab's memory.
  const unsaved = {
    ...project,
    revision: 30,
    entities: [
      ...project.entities,
      {
        ...fixtureEntities()[0],
        id: "unsaved-partial",
        position: [3, 0, 3] as [number, number, number],
        stage: "ready" as const,
      },
    ],
  };
  orb.setState({ project: unsaved });
  otherTab(project.id, "claim");
  expect(orb.getState().readOnly).toBe(true);
  // The other tab saves fewer revisions, then closes.
  const edited = { ...project, title: "Edited in the other tab", revision: 5 };
  db.values.set("orbsie-library", { [project.id]: edited });
  storage.delete(leaseKey(project.id));

  expect(await orb.getState().takeOverWorld(false)).toBe(true);
  expect(orb.getState().project).toEqual(edited);
  await orb.getState().save();
  expect(db.values.get("orbsie-library")[project.id]).toEqual(edited);
  // The unsaved work is kept as its own world instead of being lost.
  const copies = Object.values(
    db.values.get("orbsie-library") as Record<string, Project>,
  ).filter(({ id }) => id !== project.id);
  expect(copies).toHaveLength(1);
  expect(copies[0]).toEqual({
    ...unsaved,
    id: copies[0].id,
    title: "Shared garden (local recovery)",
  });
  expect(orb.getState().notice).toBe(
    "You can edit this world here now. Unsaved changes from this tab were kept as “Shared garden (local recovery)”.",
  );
});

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

it("returns a build that loses the world mid-run to the saved world and keeps its finished objects apart", async () => {
  const project = world();
  expect(await orb.getState().load(project)).toBe(true);
  await orb.getState().save();
  const saved = orb.getState().project;
  const encoder = new TextEncoder();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              stream = controller;
            },
          }),
        ),
    ),
  );
  const send = (...records: unknown[]) => {
    for (const record of records)
      stream.enqueue(encoder.encode(`${JSON.stringify(record)}\n`));
  };

  const generation = orb.getState().run("Add three lanterns");
  // An edit first tries a scene capture for up to 1.5 s.
  await vi.waitFor(() => expect(stream).toBeDefined(), { timeout: 5_000 });
  send(...lantern(0), ...lantern(1), ...lantern(2));
  await vi.waitFor(
    () =>
      expect(
        orb
          .getState()
          .project.entities.filter(
            ({ id, stage }) => id.startsWith("lantern-") && stage === "ready",
          ),
      ).toHaveLength(3),
    { timeout: 10_000 },
  );
  // Another tab chooses "Edit here instead" while this build is running.
  otherTab(project.id, "claim");
  expect(orb.getState().readOnly).toBe(true);
  send(lantern(3)[0]);
  await generation;

  const state = orb.getState();
  expect(state.building).toBe(false);
  expect(state.readOnly).toBe(true);
  // No unsaved, newer revision stays in memory.
  expect(state.project).toEqual(saved);
  const library = db.values.get("orbsie-library") as Record<string, Project>;
  expect(library[project.id]).toEqual(saved);
  const copies = Object.values(library).filter(({ title }) =>
    title.endsWith(" (local recovery)"),
  );
  expect(copies).toHaveLength(1);
  expect(copies[0].id).not.toBe(project.id);
  expect(
    copies[0].entities
      .filter(({ id }) => id.startsWith("lantern-"))
      .map(({ id }) => id),
  ).toEqual(["lantern-0", "lantern-1", "lantern-2"]);
  expect(state.notice).toBe(
    "Kept 3 finished objects. They were saved on this device as “Shared garden (local recovery)”.",
  );
  expect(state.drafts.some(({ id }) => id === copies[0].id)).toBe(true);

  // The other tab saves its edit and closes; this tab reclaims that edit.
  const edited = {
    ...saved,
    title: "Edited elsewhere",
    revision: saved.revision + 1,
  };
  db.values.set("orbsie-library", { ...library, [project.id]: edited });
  otherTab(project.id, "release");
  await vi.waitFor(() => expect(orb.getState().readOnly).toBe(false));
  expect(orb.getState().project).toEqual(edited);
  await orb.getState().save();
  expect(db.values.get("orbsie-library")[project.id]).toEqual(edited);
});
