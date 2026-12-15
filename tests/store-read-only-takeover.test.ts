import { afterEach, beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ values: new Map<string, any>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(db.values.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    db.values.set(key, structuredClone(change(db.values.get(key))));
  },
  clear: async () => db.values.clear(),
}));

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
