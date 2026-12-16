import { afterEach, beforeEach, expect, it, vi } from "vitest";

// One IndexedDB and one localStorage outlive a "reload" (a fresh store module).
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

import type { Project } from "../src/lib/protocol";
import {
  IN_FLIGHT_INDEX_KEY,
  IN_FLIGHT_KEY_PREFIX,
  trackInFlightBuild,
  type InFlightBuild,
} from "../src/lib/in-flight-build";

type Listener = () => void;
let storage: Map<string, string>;
let tabStorage: Map<string, string>;
let pageListeners: Map<string, Listener[]>;
let orb: typeof import("../src/lib/store").useOrb;
let store: typeof import("../src/lib/store");

/**
 * Web Locks shared by every page of the test browser. A page's locks go
 * when the page does (reload, close, crash), never while it lives.
 */
const locks = {
  held: new Map<string, number>(),
  waiting: new Set<() => void>(),
  page: 0,
  free(name: string, page: number) {
    if (locks.held.get(name) !== page) return;
    locks.held.delete(name);
    for (const wake of [...locks.waiting]) wake();
  },
  /** The page is gone: the browser lets go of its locks. */
  drop(page: number) {
    for (const [name, holder] of [...locks.held])
      if (holder === page) locks.free(name, page);
  },
  manager(page: number) {
    return {
      async request(
        name: string,
        options: unknown,
        callback?: (lock: unknown) => unknown,
      ) {
        const settings = (
          typeof options === "function" ? {} : (options ?? {})
        ) as { ifAvailable?: boolean; signal?: AbortSignal };
        const task = (typeof options === "function" ? options : callback) as (
          lock: unknown,
        ) => unknown;
        if (locks.held.has(name)) {
          if (settings.ifAvailable) return task(null);
          await new Promise<void>((resolve, reject) => {
            const wake = () => {
              if (locks.held.has(name)) return;
              locks.waiting.delete(wake);
              resolve();
            };
            settings.signal?.addEventListener("abort", () => {
              locks.waiting.delete(wake);
              reject(settings.signal!.reason);
            });
            locks.waiting.add(wake);
          });
        }
        locks.held.set(name, page);
        try {
          return await task({ name, mode: "exclusive" });
        } finally {
          locks.free(name, page);
        }
      },
    };
  },
};

function target(listeners: Map<string, Listener[]>) {
  return {
    addEventListener: (type: string, listener: Listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    removeEventListener: (type: string, listener: Listener) => {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((entry) => entry !== listener),
      );
    },
  };
}
/**
 * A fresh page: new store module, same IndexedDB, localStorage and (in the
 * same tab) sessionStorage. A reload or a closed tab fires pagehide on the
 * page it replaces; a crash does not. Either way that page's locks go. With
 * `alive`, the earlier page stays open in another tab and keeps its locks.
 */
async function openPage({ crash = false, alive = false } = {}) {
  if (!alive) {
    if (!crash) pagehide();
    locks.drop(locks.page);
  }
  const page = ++locks.page;
  pageListeners = new Map();
  vi.stubGlobal("window", target(pageListeners));
  vi.stubGlobal("document", {
    ...target(pageListeners),
    visibilityState: "visible",
  });
  vi.stubGlobal("navigator", {
    onLine: true,
    maxTouchPoints: 0,
    locks: locks.manager(page),
  });
  vi.resetModules();
  store = await import("../src/lib/store");
  orb = store.useOrb;
}
function pagehide() {
  for (const listener of pageListeners?.get("pagehide") ?? []) listener();
}
/** The page goes to the background, as before a tab is discarded. */
function hide() {
  (document as { visibilityState: string }).visibilityState = "hidden";
  for (const listener of pageListeners.get("visibilitychange") ?? [])
    listener();
}
const record = (id: string) =>
  db.values.get(`${IN_FLIGHT_KEY_PREFIX}${id}`) as InFlightBuild | undefined;
const index = () =>
  JSON.parse(storage.get(IN_FLIGHT_INDEX_KEY) ?? "[]") as {
    projectId: string;
  }[];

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
/** A generation response the test feeds record by record. */
function openStream() {
  const encoder = new TextEncoder();
  const stream: { controller?: ReadableStreamDefaultController<Uint8Array> } =
    {};
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              stream.controller = controller;
            },
          }),
        ),
    ),
  );
  return {
    started: () => stream.controller !== undefined,
    send: (...records: unknown[]) => {
      for (const entry of records)
        stream.controller!.enqueue(
          encoder.encode(`${JSON.stringify(entry)}\n`),
        );
    },
    end: () => stream.controller!.close(),
  };
}
const readyLanterns = (project: Project) =>
  project.entities.filter(
    ({ id, stage }) => id.startsWith("lantern-") && stage === "ready",
  ).length;

const stubStorage = (values: Map<string, string>) => ({
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
});
beforeEach(async () => {
  db.values.clear();
  locks.held.clear();
  locks.waiting.clear();
  storage = new Map();
  tabStorage = new Map();
  pageListeners = new Map();
  vi.stubGlobal("localStorage", stubStorage(storage));
  vi.stubGlobal("sessionStorage", stubStorage(tabStorage));
  await openPage();
}, 60_000);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("writes at most once per interval, only when an object finished, and at once on pagehide", () => {
  vi.useFakeTimers();
  let now = 10_000;
  let ready = 0;
  let active = true;
  const writes: InFlightBuild[] = [];
  const initial: InFlightBuild = {
    version: 1,
    projectId: "world-1",
    runId: "run-1",
    request: "Build a lantern market",
    continuation: "Continue … Build a lantern market",
    startedAt: now,
    updatedAt: now,
    baseRevision: 0,
    finished: 0,
  };
  const keep = vi.fn(() =>
    ready
      ? { project: { ready }, finished: ready, continuation: "go on" }
      : undefined,
  );
  const tracker = trackInFlightBuild({
    record: initial,
    signature: () => String(ready),
    keep,
    active: () => active,
    write: async (next) => {
      writes.push(next);
    },
    now: () => now,
    schedule: (task) => {
      task();
      return { cancel: () => {} };
    },
  });
  // Store updates that finish nothing write nothing.
  tracker.changed();
  now += 1500;
  vi.advanceTimersByTime(1500);
  expect(writes).toHaveLength(0);
  expect(keep).not.toHaveBeenCalled();

  // Three objects finish in a burst: one write, not three.
  ready = 1;
  tracker.changed();
  ready = 2;
  tracker.changed();
  ready = 3;
  tracker.changed();
  now += 1500;
  vi.advanceTimersByTime(1500);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ finished: 3, continuation: "go on" });

  // The next write waits for the interval even when an object finishes now.
  ready = 4;
  tracker.changed();
  now += 1000;
  vi.advanceTimersByTime(1000);
  expect(writes).toHaveLength(1);
  // pagehide does not wait.
  pagehide();
  expect(writes).toHaveLength(2);
  expect(writes[1].finished).toBe(4);
  vi.advanceTimersByTime(1000);
  expect(writes).toHaveLength(2);

  // A build that is no longer running stops tracking.
  active = false;
  ready = 5;
  tracker.changed();
  vi.advanceTimersByTime(1500);
  expect(writes).toHaveLength(2);
  expect(pageListeners.get("pagehide")).toEqual([]);
});

it("brings a first build back after a reload with Continue building, and clears the record when it finishes", async () => {
  const prompt = "Build a lantern market";
  const stream = openStream();
  void orb.getState().run(prompt);
  await vi.waitFor(() => expect(stream.started()).toBe(true));
  const id = orb.getState().project.id;
  // The request is kept the moment it is sent.
  expect(record(id)).toMatchObject({
    projectId: id,
    request: prompt,
    finished: 0,
    baseRevision: 0,
  });
  expect(index().map(({ projectId }) => projectId)).toEqual([id]);

  stream.send(...lantern(0), ...lantern(1), ...lantern(2), lantern(3)[0]);
  await vi.waitFor(() => expect(readyLanterns(orb.getState().project)).toBe(3));
  // The page goes away: the record is written at once.
  pagehide();
  await vi.waitFor(() => expect(record(id)?.finished).toBe(3));
  expect((record(id)!.project as Project).entities.map(({ id }) => id)).toEqual(
    ["lantern-0", "lantern-1", "lantern-2"],
  );
  // Nothing was saved the usual way: without the record the world is gone.
  expect(db.values.get("orbsie-library")).toBeUndefined();

  // Reload: the session link opens the kept objects.
  await openPage();
  expect(await orb.getState().openLocalOrb(id, () => true)).toBe(false);
  const restored = await orb.getState().restoreInFlightBuild(id, () => true);
  expect(restored).toEqual({ kind: "world", request: prompt });
  let state = orb.getState();
  expect(state.phase).toBe("editing");
  expect(state.project.id).toBe(id);
  expect(readyLanterns(state.project)).toBe(3);
  expect(state.project.entities).toHaveLength(3);
  expect(state.generationRecovery).toMatchObject({
    projectId: id,
    keptFinished: 3,
    prompt: expect.stringContaining(`finish only what remains: ${prompt}`),
  });
  expect(state.generationRecovery!.checkpoint).toBe(state.project);
  expect(state.notice).toBe(
    "Your build was interrupted. Kept 3 finished objects. Continue building to finish it.",
  );
  expect(state.error).toBe("");
  // Undo returns to the empty world the build started from.
  expect(state.history.map(({ entities }) => entities.length)).toEqual([0]);
  // The kept world is saved on this device, and the record stays for it.
  expect(db.values.get("orbsie-library")[id]).toEqual(state.project);
  expect(record(id)?.finished).toBe(3);

  // A second reload still offers Continue building.
  await openPage();
  expect(await orb.getState().openLocalOrb(id, () => true)).toBe(true);
  expect(await orb.getState().restoreInFlightBuild(id, () => true)).toEqual({
    kind: "world",
    request: prompt,
  });
  state = orb.getState();
  expect(state.generationRecovery?.keptFinished).toBe(3);
  expect(state.generationRecovery?.checkpoint).toBe(state.project);

  // Continue building finishes the world and clears the record.
  const rest = openStream();
  const continued = orb.getState().run(state.generationRecovery!.prompt);
  await vi.waitFor(() => expect(rest.started()).toBe(true), {
    timeout: 5_000,
  });
  rest.send(...lantern(3), ...lantern(4), {
    type: "commit_revision",
    message: "Five lanterns light the market.",
  });
  rest.end();
  await continued;
  state = orb.getState();
  expect(state.building).toBe(false);
  expect(readyLanterns(state.project)).toBe(5);
  expect(state.saved).toBe(true);
  await vi.waitFor(() => expect(record(id)).toBeUndefined());
  expect(index()).toEqual([]);

  // A reload after a completed build offers nothing.
  await openPage();
  expect(await orb.getState().openLocalOrb(id, () => true)).toBe(true);
  expect(
    await orb.getState().restoreInFlightBuild(id, () => true),
  ).toBeUndefined();
  expect(orb.getState().generationRecovery).toBeUndefined();
});

it("gives the request back when a first build is interrupted before anything finished", async () => {
  const prompt = "Build a quiet pond";
  const stream = openStream();
  void orb.getState().run(prompt);
  await vi.waitFor(() => expect(stream.started()).toBe(true));
  const id = orb.getState().project.id;
  stream.send(lantern(0)[0]);
  pagehide();

  await openPage();
  expect(await orb.getState().openLocalOrb(id, () => true)).toBe(false);
  expect(await orb.getState().restoreInFlightBuild(id, () => true)).toEqual({
    kind: "prompt",
    request: prompt,
  });
  expect(orb.getState().phase).toBe("landing");
  expect(orb.getState().notice).toMatch(/Your request is back/);
  await vi.waitFor(() => expect(record(id)).toBeUndefined());
  expect(index()).toEqual([]);
});

it("knows a build started here even when the page closed before its record was written", async () => {
  storage.set(
    IN_FLIGHT_INDEX_KEY,
    JSON.stringify([{ projectId: "lost-world", startedAt: Date.now() }]),
  );
  expect(
    await orb.getState().restoreInFlightBuild("lost-world", () => true),
  ).toEqual({ kind: "interrupted" });
  expect(index()).toEqual([]);
  // A world that was never started here is not claimed.
  expect(
    await orb.getState().restoreInFlightBuild("someone-else", () => true),
  ).toBeUndefined();
});

it("offers an interrupted build on the planet and keeps it among this device's worlds", async () => {
  const prompt = "Build a lantern market";
  const stream = openStream();
  void orb.getState().run(prompt);
  await vi.waitFor(() => expect(stream.started()).toBe(true));
  const id = orb.getState().project.id;
  stream.send(...lantern(0), ...lantern(1));
  await vi.waitFor(() => expect(readyLanterns(orb.getState().project)).toBe(2));
  pagehide();
  await vi.waitFor(() => expect(record(id)?.finished).toBe(2));

  // The home page, without the session link.
  await openPage();
  await orb.getState().recover();
  expect(await orb.getState().offerPendingInFlightBuild(() => true)).toEqual({
    kind: "world",
    request: prompt,
  });
  const kept = orb.getState().recovered!;
  expect(kept.id).toBe(id);
  expect(readyLanterns(kept)).toBe(2);
  expect(db.values.get("orbsie-library")[id]).toEqual(kept);
  // Resume opens it with Continue building.
  expect(await orb.getState().load(kept)).toBe(true);
  expect(await orb.getState().restoreInFlightBuild(id, () => true)).toEqual({
    kind: "world",
    request: prompt,
  });
  expect(orb.getState().generationRecovery?.keptFinished).toBe(2);
});

it("brings a build back after the tab crashed or was discarded, taking back the lease its dead page held", async () => {
  const prompt = "Build a lantern market";
  const stream = openStream();
  void orb.getState().run(prompt);
  await vi.waitFor(() => expect(stream.started()).toBe(true));
  const id = orb.getState().project.id;
  stream.send(...lantern(0), ...lantern(1), ...lantern(2));
  await vi.waitFor(() => expect(readyLanterns(orb.getState().project)).toBe(3));
  // Hidden first: the record is written before the page is discarded.
  hide();
  await vi.waitFor(() => expect(record(id)?.finished).toBe(3));
  expect(storage.has(`orbsie-writer:${id}`)).toBe(true);

  await openPage({ crash: true });
  expect(await orb.getState().restoreInFlightBuild(id, () => true)).toEqual({
    kind: "world",
    request: prompt,
  });
  const state = orb.getState();
  expect(state.readOnly).toBe(false);
  expect(readyLanterns(state.project)).toBe(3);
  expect(state.generationRecovery?.keptFinished).toBe(3);
  expect(db.values.get("orbsie-library")[id]).toEqual(state.project);

  // Another tab (its own session) never takes a live world this way.
  tabStorage.clear();
  await openPage({ alive: true });
  expect(await orb.getState().openLocalOrb(id, () => true)).toBe(true);
  expect(orb.getState().readOnly).toBe(true);
  expect(await orb.getState().restoreInFlightBuild(id, () => true)).toEqual({
    kind: "elsewhere",
  });
  expect(orb.getState().readOnly).toBe(true);
  expect(record(id)?.finished).toBe(3);

  // A holder that no longer answers (its page crashed in another tab) is
  // taken over, and the build is offered again.
  storage.set(
    `orbsie-writer:${id}`,
    JSON.stringify({ owner: "crashed-page", expiresAt: Date.now() + 45_000 }),
  );
  tabStorage.clear();
  locks.held.clear();
  await openPage({ crash: true });
  expect(await orb.getState().openLocalOrb(id, () => true)).toBe(true);
  expect(orb.getState().readOnly).toBe(true);
  expect(await orb.getState().restoreInFlightBuild(id, () => true)).toEqual({
    kind: "world",
    request: prompt,
  });
  expect(orb.getState().readOnly).toBe(false);
  expect(orb.getState().generationRecovery?.keptFinished).toBe(3);
});

it("lets a new request from the same tab supersede an earlier world's record", async () => {
  const first = openStream();
  void orb.getState().run("Build a quiet pond");
  await vi.waitFor(() => expect(first.started()).toBe(true));
  const failedId = orb.getState().project.id;
  expect(record(failedId)?.request).toBe("Build a quiet pond");

  // The tab moves on to a new world (the first build ended without a save).
  await openPage();
  const second = openStream();
  void orb.getState().run("Build a lantern market");
  await vi.waitFor(() => expect(second.started()).toBe(true));
  const id = orb.getState().project.id;
  expect(id).not.toBe(failedId);
  await vi.waitFor(() => expect(record(failedId)).toBeUndefined());
  expect(index().map(({ projectId }) => projectId)).toEqual([id]);

  // Another tab's record is left alone.
  tabStorage.clear();
  await openPage();
  const third = openStream();
  void orb.getState().run("Build a sunny meadow");
  await vi.waitFor(() => expect(third.started()).toBe(true));
  expect(record(id)?.request).toBe("Build a lantern market");
  expect(index()).toHaveLength(2);
});

const liveBuildLocks = () =>
  [...locks.held.keys()].filter((name) =>
    name.startsWith("orbsie-live-build:"),
  );

it("leaves a build that still runs alone in a duplicated tab, whose tab session matches", async () => {
  const prompt = "Build a lantern market";
  const stream = openStream();
  const running = orb.getState().run(prompt);
  await vi.waitFor(() => expect(stream.started()).toBe(true));
  const builder = orb;
  const id = builder.getState().project.id;
  stream.send(...lantern(0), ...lantern(1), ...lantern(2));
  await vi.waitFor(() =>
    expect(readyLanterns(builder.getState().project)).toBe(3),
  );
  hide();
  await vi.waitFor(() => expect(record(id)?.finished).toBe(3));
  const lease = storage.get(`orbsie-writer:${id}`);
  expect(liveBuildLocks()).toEqual([`orbsie-live-build:${id}`]);

  // Chrome's Duplicate tab copies sessionStorage and opens the session link
  // while the original page keeps building.
  await openPage({ alive: true });
  expect(await orb.getState().openLocalOrb(id, () => true)).toBe(false);
  expect(await orb.getState().restoreInFlightBuild(id, () => true)).toEqual({
    kind: "elsewhere",
  });
  expect(orb.getState().notice).toBe(store.IN_FLIGHT_ELSEWHERE_NOTICE);
  expect(orb.getState().generationRecovery).toBeUndefined();
  // Its record, lease and world are untouched.
  expect(storage.get(`orbsie-writer:${id}`)).toBe(lease);
  expect(record(id)?.finished).toBe(3);
  expect(index().map(({ projectId }) => projectId)).toEqual([id]);
  expect(db.values.get("orbsie-library")).toBeUndefined();

  // The original never noticed, and finishes its build.
  expect(builder.getState().readOnly).toBe(false);
  expect(builder.getState().building).toBe(true);
  stream.send(...lantern(3), {
    type: "commit_revision",
    message: "Four lanterns light the market.",
  });
  stream.end();
  await running;
  expect(builder.getState().error).toBe("");
  expect(readyLanterns(builder.getState().project)).toBe(4);
  await vi.waitFor(() => expect(record(id)).toBeUndefined());
  expect(liveBuildLocks()).toEqual([]);
}, 30_000);

it.each([0, 2])(
  "leaves a running build alone when the planet opens in another tab (%i finished)",
  async (finished) => {
    const prompt = "Build a lantern market";
    const stream = openStream();
    void orb.getState().run(prompt);
    await vi.waitFor(() => expect(stream.started()).toBe(true));
    const builder = orb;
    const builderPage = locks.page;
    const id = builder.getState().project.id;
    if (finished) {
      stream.send(...lantern(0), ...lantern(1));
      await vi.waitFor(() =>
        expect(readyLanterns(builder.getState().project)).toBe(finished),
      );
      hide();
    }
    await vi.waitFor(() => expect(record(id)?.finished).toBe(finished));

    // The home page in a second tab, while the first one builds.
    tabStorage.clear();
    await openPage({ alive: true });
    await orb.getState().recover();
    const notice = orb.getState().notice;
    expect(
      await orb.getState().offerPendingInFlightBuild(() => true),
    ).toBeUndefined();
    expect(orb.getState().notice).toBe(notice);
    expect(orb.getState().recovered).toBeUndefined();
    expect(record(id)).toMatchObject({ request: prompt, finished });
    expect(index().map(({ projectId }) => projectId)).toEqual([id]);
    expect(db.values.get("orbsie-library")).toBeUndefined();
    expect(builder.getState().building).toBe(true);
    expect(builder.getState().readOnly).toBe(false);

    // Once the building page is gone, its build is offered.
    locks.drop(builderPage);
    tabStorage.clear();
    await openPage({ alive: true });
    await orb.getState().recover();
    expect(await orb.getState().offerPendingInFlightBuild(() => true)).toEqual({
      kind: finished ? "world" : "prompt",
      request: prompt,
    });
  },
  30_000,
);

it("keeps the record and the link when the catalog cannot be reached during a restore", async () => {
  const prompt = "Build a lantern market";
  const stream = openStream();
  void orb.getState().run(prompt);
  await vi.waitFor(() => expect(stream.started()).toBe(true));
  const id = orb.getState().project.id;
  stream.send(...lantern(0), ...lantern(1), ...lantern(2));
  await vi.waitFor(() => expect(readyLanterns(orb.getState().project)).toBe(3));
  pagehide();
  await vi.waitFor(() => expect(record(id)?.finished).toBe(3));

  // Offline after the reload: the catalog lookup fails.
  vi.doMock("../src/lib/editor-catalog", async (importOriginal) => {
    const actual =
      await importOriginal<typeof import("../src/lib/editor-catalog")>();
    return {
      ...actual,
      resolveEditorCatalogForProjects: async () => {
        throw new actual.EditorCatalogLookupError(TypeError("offline"));
      },
    };
  });
  try {
    await openPage();
    expect(await orb.getState().restoreInFlightBuild(id, () => true)).toEqual({
      kind: "retry",
    });
  } finally {
    vi.doUnmock("../src/lib/editor-catalog");
  }
  expect(orb.getState().error).toBe(store.IN_FLIGHT_RETRY_ERROR);
  expect(orb.getState().notice).not.toMatch(/before anything finished/);
  expect(record(id)?.finished).toBe(3);
  expect(index().map(({ projectId }) => projectId)).toEqual([id]);
  expect(db.values.get("orbsie-library")).toBeUndefined();

  // Back online, the next reload restores the kept objects.
  await openPage();
  expect(await orb.getState().restoreInFlightBuild(id, () => true)).toEqual({
    kind: "world",
    request: prompt,
  });
  expect(readyLanterns(orb.getState().project)).toBe(3);
});

it("clears the record of a build this tab showed failing with nothing kept", async () => {
  const prompt = "Build a quiet pond";
  const stream = openStream();
  const running = orb.getState().run(prompt);
  await vi.waitFor(() => expect(stream.started()).toBe(true));
  const id = orb.getState().project.id;
  expect(record(id)?.request).toBe(prompt);
  // The stream ends before any object finished.
  stream.send(lantern(0)[0]);
  stream.end();
  await running;
  expect(orb.getState().building).toBe(false);
  expect(orb.getState().error).not.toBe("");
  await vi.waitFor(() => expect(record(id)).toBeUndefined());
  expect(index()).toEqual([]);
  expect(liveBuildLocks()).toEqual([]);

  // A later visit from any tab offers nothing.
  tabStorage.clear();
  await openPage();
  await orb.getState().recover();
  expect(
    await orb.getState().offerPendingInFlightBuild(() => true),
  ).toBeUndefined();
  expect(orb.getState().notice ?? "").not.toMatch(/before anything finished/);
});
