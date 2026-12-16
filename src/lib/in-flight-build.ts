import { del, get, set } from "idb-keyval";
import { z } from "zod";
import { keptCloudBaseSchema } from "./kept-draft";

/**
 * A build that has started but is not saved yet.
 *
 * The record is written when a request is sent and updated as objects finish,
 * so a reload, a closed tab or a discarded background tab does not lose the
 * request or the objects already built. It stands on its own: it lives under
 * its own IndexedDB key (one per world, never inside the saved project
 * format), and a small localStorage index names the worlds with one, written
 * synchronously so even a page that dies right after the request knows it
 * minted that world here.
 */
export const IN_FLIGHT_KEY_PREFIX = "orbsie-in-flight:";
export const IN_FLIGHT_INDEX_KEY = "orbsie-in-flight";
/** At most one write per this interval while objects finish. */
export const IN_FLIGHT_SAVE_INTERVAL_MS = 1500;
/** Records this old are dropped instead of offered. */
export const IN_FLIGHT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const INDEX_LIMIT = 8;

const projectId = z.string().regex(/^[\w-]{1,80}$/);
export const inFlightBuildSchema = z.strictObject({
  version: z.literal(1),
  projectId,
  runId: z.string().min(1).max(80),
  /** The user's own words, shown in the composer. */
  request: z.string().min(1).max(4000),
  /** The instruction that continues the kept objects. */
  continuation: z.string().min(1).max(4000),
  /** The request itself continued kept objects from an earlier build. */
  continuing: z.literal(true).optional(),
  startedAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  /** The world's revision before the request. */
  baseRevision: z.number().int().nonnegative(),
  /** The world before the request, kept only when it was empty. */
  before: z.unknown().optional(),
  /** Objects the build finished; `project` keeps them. */
  finished: z.number().int().nonnegative(),
  /** The finished part of the build, checked again when it is restored. */
  project: z.unknown().optional(),
  cloudBase: keptCloudBaseSchema.optional(),
  /** The page that ran the build, which held the world's writer lease. */
  tab: z.string().min(1).max(80).optional(),
  /** The browser tab that page lived in (kept across its reloads). */
  tabSession: z.string().min(1).max(80).optional(),
});
export type InFlightBuild = z.infer<typeof inFlightBuildSchema>;

type IndexEntry = { projectId: string; startedAt: number; tabSession?: string };
const indexSchema = z.array(
  z.object({
    projectId,
    startedAt: z.number().int().nonnegative(),
    tabSession: z.string().max(80).optional(),
  }),
);

function storage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function readIndex(): IndexEntry[] {
  try {
    const parsed = indexSchema.safeParse(
      JSON.parse(storage()?.getItem(IN_FLIGHT_INDEX_KEY) ?? "[]"),
    );
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function writeIndex(entries: IndexEntry[]) {
  try {
    const store = storage();
    if (!store) return;
    if (entries.length) {
      store.setItem(
        IN_FLIGHT_INDEX_KEY,
        JSON.stringify(entries.slice(0, INDEX_LIMIT)),
      );
    } else store.removeItem(IN_FLIGHT_INDEX_KEY);
  } catch {
    /* Storage can be full or disabled; the IndexedDB record still helps. */
  }
}

/** Worlds this device started a build for that has not been saved, newest first. */
export function pendingInFlightWorlds(now = Date.now()) {
  return readIndex()
    .filter(({ startedAt }) => now - startedAt < IN_FLIGHT_MAX_AGE_MS)
    .sort((left, right) => right.startedAt - left.startedAt)
    .map(({ projectId }) => projectId);
}

/** Whether this device started an unsaved build for the world. */
export function hasInFlightBuild(id: string) {
  return readIndex().some((entry) => entry.projectId === id);
}

function key(id: string) {
  return `${IN_FLIGHT_KEY_PREFIX}${id}`;
}

/**
 * Write the record. The index is updated synchronously and the IndexedDB
 * put is requested before this returns to the event loop, so it is safe to
 * call from pagehide.
 */
export function writeInFlightBuild(record: InFlightBuild): Promise<void> {
  const index = readIndex().filter(
    (entry) => entry.projectId !== record.projectId,
  );
  writeIndex([
    {
      projectId: record.projectId,
      startedAt: record.startedAt,
      ...(record.tabSession && { tabSession: record.tabSession }),
    },
    ...index,
  ]);
  try {
    return set(key(record.projectId), record).catch(() => undefined);
  } catch {
    return Promise.resolve();
  }
}

export async function readInFlightBuild(
  id: string,
  now = Date.now(),
): Promise<InFlightBuild | undefined> {
  let value: unknown;
  try {
    value = await get(key(id));
  } catch {
    return undefined;
  }
  const parsed = inFlightBuildSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.projectId !== id ||
    now - parsed.data.startedAt >= IN_FLIGHT_MAX_AGE_MS
  )
    return undefined;
  return parsed.data;
}

/** Forget the world's record: its build was saved, or nothing is left to offer. */
export function clearInFlightBuild(id: string): Promise<void> {
  const index = readIndex();
  if (index.some((entry) => entry.projectId === id))
    writeIndex(index.filter((entry) => entry.projectId !== id));
  try {
    return del(key(id)).catch(() => undefined);
  } catch {
    return Promise.resolve();
  }
}

/**
 * Worlds whose records a new request from this browser tab supersedes: the
 * tab's earlier records for other worlds (a failed first build's, say). The
 * tab already showed their outcome, and the planet must not offer an old
 * request later.
 */
export function supersededInFlightWorlds(id: string, tabSession?: string) {
  if (!tabSession) return [];
  return readIndex()
    .filter(
      (entry) => entry.projectId !== id && entry.tabSession === tabSession,
    )
    .map(({ projectId }) => projectId);
}

/** Drop index entries and records past their age. */
export function pruneInFlightBuilds(now = Date.now()) {
  const index = readIndex();
  const stale = index.filter(
    ({ startedAt }) => now - startedAt >= IN_FLIGHT_MAX_AGE_MS,
  );
  if (!stale.length) return;
  writeIndex(index.filter((entry) => !stale.includes(entry)));
  for (const entry of stale) void clearInFlightBuild(entry.projectId);
}

export type InFlightKeep = {
  project: unknown;
  finished: number;
  continuation: string;
  cloudBase?: InFlightBuild["cloudBase"];
};

type IdleHandle = { cancel: () => void };
/** Listen when the target can; returns the function that stops listening. */
function listen(
  target:
    Pick<EventTarget, "addEventListener" | "removeEventListener"> | undefined,
  type: string,
  listener: () => void,
) {
  try {
    if (typeof target?.addEventListener !== "function") return () => {};
    target.addEventListener(type, listener);
  } catch {
    return () => {};
  }
  return () => {
    try {
      target.removeEventListener?.(type, listener);
    } catch {
      /* Nothing more to stop. */
    }
  };
}
function idle(task: () => void): IdleHandle {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(task, { timeout: 1000 });
    return { cancel: () => cancelIdleCallback(handle) };
  }
  const handle = setTimeout(task, 0);
  return { cancel: () => clearTimeout(handle) };
}

/**
 * Keep the record up to date while a build runs.
 *
 * `changed` is called on every store update and does no work beyond arming
 * a timer. At most once per IN_FLIGHT_SAVE_INTERVAL_MS, in idle time, the
 * tracker asks `signature` whether another object finished and, only then,
 * `keep` for the finished part, and writes it. pagehide, a hidden page and
 * a frozen page write at once, since a discarded tab never comes back to
 * idle time.
 */
export function trackInFlightBuild(options: {
  record: InFlightBuild;
  /** Cheap: changes when an object finishes. */
  signature: () => string;
  /** The finished part of the build, or nothing to keep. */
  keep: () => InFlightKeep | undefined;
  /** Whether the build is still running and unsaved. */
  active: () => boolean;
  write?: (record: InFlightBuild) => Promise<void>;
  now?: () => number;
  intervalMs?: number;
  schedule?: (task: () => void) => IdleHandle;
  /**
   * Measurement probe: how long keeping the finished part took on the main
   * thread. The IndexedDB copy runs in a later microtask of the same task,
   * so a check pairs `at` with long tasks to cover it.
   */
  probe?: { at: number; ms: number; finished: number }[];
}) {
  const write = options.write ?? writeInFlightBuild;
  const now = options.now ?? Date.now;
  const interval = options.intervalMs ?? IN_FLIGHT_SAVE_INTERVAL_MS;
  const schedule = options.schedule ?? idle;
  let record = options.record;
  let lastSignature = options.signature();
  let lastWriteAt = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: IdleHandle | undefined;
  let disposed = false;

  const writeNow = () => {
    if (disposed) return;
    if (!options.active()) return dispose();
    const signature = options.signature();
    if (signature === lastSignature) return;
    const startedAt =
      typeof performance === "undefined" ? 0 : performance.now();
    const kept = options.keep();
    lastSignature = signature;
    if (!kept || kept.finished <= record.finished) return;
    lastWriteAt = now();
    record = {
      ...record,
      updatedAt: lastWriteAt,
      finished: kept.finished,
      project: kept.project,
      continuation: kept.continuation,
      ...(kept.cloudBase ? { cloudBase: kept.cloudBase } : {}),
    };
    void write(record);
    if (options.probe && typeof performance !== "undefined")
      options.probe.push({
        at: startedAt,
        ms: performance.now() - startedAt,
        finished: kept.finished,
      });
  };
  const changed = () => {
    if (disposed || timer || pending) return;
    timer = setTimeout(
      () => {
        timer = undefined;
        if (disposed) return;
        let ran = false;
        const handle = schedule(() => {
          ran = true;
          pending = undefined;
          writeNow();
        });
        if (!ran) pending = handle;
      },
      Math.max(0, lastWriteAt + interval - now()),
    );
  };
  const flush = () => {
    if (disposed) return;
    if (timer) clearTimeout(timer);
    pending?.cancel();
    timer = undefined;
    pending = undefined;
    writeNow();
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") flush();
  };
  const removers = [
    listen(
      typeof window === "undefined" ? undefined : window,
      "pagehide",
      flush,
    ),
    listen(
      typeof document === "undefined" ? undefined : document,
      "visibilitychange",
      onVisibility,
    ),
    listen(
      typeof document === "undefined" ? undefined : document,
      "freeze",
      flush,
    ),
  ];
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (timer) clearTimeout(timer);
    pending?.cancel();
    timer = undefined;
    pending = undefined;
    for (const remove of removers) remove();
  }
  return { changed, flush, dispose };
}
