import { z } from "zod";
import {
  parseAuthoringEntityUpdate,
  summarizeAuthoringUpdates,
} from "./authoring-activity-summary";

export const AUTHORING_ACTIVITY_LIMIT = 18;
export const AUTHORING_ACTIVITY_INTERVAL_MS = 2_000;
export const AUTHORING_NOTES_HEADER = "X-Orbsie-Authoring-Notes";
export const AUTHORING_NOTE_LIMIT = 9;
export const authoringNoteSchema = z.strictObject({
  type: z.literal("authoring_note"),
  version: z.literal(1),
  message: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069<>]+$/u),
});

export function isAuthoringNoteRecord(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    "type" in value &&
    value.type === "authoring_note"
  );
}

export type AuthoringActivityKind =
  | "waiting"
  | "continuing"
  | "planning"
  | "constructing"
  | "preparing"
  | "review-stage"
  | "applied"
  | "completed"
  | "paused"
  | "cancelled"
  | "failed";

export type AuthoringActivity = {
  id: string;
  runId: string;
  projectId: string;
  revision: number;
  kind: AuthoringActivityKind;
  message: string;
  entityId?: string;
  at: number;
};

export type AuthoringActivityDraft = Omit<AuthoringActivity, "id" | "at">;

type ActivityEntity = { id: string };
const activityEntities = new WeakMap<AuthoringActivityDraft, object>();
const entityIdentities = new WeakMap<ActivityEntity, object>();

export function withAuthoringActivityEntity<T extends AuthoringActivityDraft>(
  activity: T,
  entity: ActivityEntity,
): T {
  const identity = entityIdentities.get(entity) ?? {};
  entityIdentities.set(entity, identity);
  const targeted = { ...activity, entityId: entity.id };
  activityEntities.set(targeted, identity);
  return targeted;
}

/** Carry targets across an applied operation for entities that still exist. */
export function retainAuthoringActivityEntities(
  previous: readonly ActivityEntity[],
  next: readonly ActivityEntity[],
) {
  if (previous === next) return;
  const identities = new Map<string, object>();
  for (const entity of previous) {
    const identity = entityIdentities.get(entity);
    if (identity) identities.set(entity.id, identity);
  }
  if (!identities.size) return;
  for (const entity of next) {
    const identity = identities.get(entity.id);
    if (identity) entityIdentities.set(entity, identity);
  }
}

export function authoringActivityEntity<T extends ActivityEntity>(
  activity: AuthoringActivityDraft,
  project: { id: string; revision: number; entities: readonly T[] },
): T | undefined {
  if (activity.projectId !== project.id || activity.revision > project.revision)
    return;
  const identity = activityEntities.get(activity);
  if (!identity) return;
  return project.entities.find(
    (entity) =>
      entity.id === activity.entityId &&
      entityIdentities.get(entity) === identity,
  );
}

type ActivityTimer = ReturnType<typeof globalThis.setTimeout>;
type ActivityScheduler = {
  now?: () => number;
  setTimeout?: (callback: () => void, delay: number) => ActivityTimer;
  clearTimeout?: (timer: ActivityTimer) => void;
};

const terminalActivityKinds = new Set<AuthoringActivityKind>([
  "completed",
  "paused",
  "cancelled",
  "failed",
]);

// A window rarely holds more than a few dozen updates; keep it bounded.
const PENDING_ACTIVITY_LIMIT = 256;

/**
 * The one line a window of updates shows. A latest update that names no
 * object (the world rules, a test, the final commit) is the current state and
 * is shown as it is. Updates that name several objects become one summary
 * without an object link; updates about one object keep its latest update.
 */
export function coalesceAuthoringActivity(
  events: readonly AuthoringActivityDraft[],
): AuthoringActivityDraft | undefined {
  const latest = events.at(-1);
  if (!latest || !parseAuthoringEntityUpdate(latest.message)) return latest;
  const message = summarizeAuthoringUpdates(
    events.flatMap((event) => {
      const update = parseAuthoringEntityUpdate(event.message);
      return update ? [{ ...update, entityId: event.entityId }] : [];
    }),
  );
  if (!message) return latest;
  return {
    runId: latest.runId,
    projectId: latest.projectId,
    revision: latest.revision,
    kind: latest.kind,
    message,
  };
}

/**
 * Publish the first update immediately; later updates of a run collect for
 * up to two seconds and publish as one coalesced line.
 */
export function createAuthoringActivityThrottle(
  publish: (event: AuthoringActivityDraft) => void,
  scheduler: ActivityScheduler = {},
) {
  const now = scheduler.now ?? Date.now;
  const schedule =
    scheduler.setTimeout ??
    ((callback: () => void, delay: number) =>
      globalThis.setTimeout(callback, delay));
  const cancel =
    scheduler.clearTimeout ??
    ((timer: ActivityTimer) => globalThis.clearTimeout(timer));
  let lastPublishedAt: number | undefined;
  let pending: { event: AuthoringActivityDraft; isCurrent?: () => boolean }[] =
    [];
  let timer: ActivityTimer | undefined;
  let generation = 0;

  const emit = (event: AuthoringActivityDraft) => {
    lastPublishedAt = now();
    publish(event);
  };
  const flush = (expectedGeneration: number) => {
    if (expectedGeneration !== generation) return;
    timer = undefined;
    if (!pending.length) return;
    const remaining = Math.max(
      0,
      AUTHORING_ACTIVITY_INTERVAL_MS - (now() - (lastPublishedAt ?? 0)),
    );
    if (remaining > 0) {
      timer = schedule(() => flush(expectedGeneration), remaining);
      return;
    }
    const burst = pending;
    pending = [];
    const event = coalesceAuthoringActivity(
      burst.flatMap(({ event, isCurrent }) =>
        !isCurrent || isCurrent() ? [event] : [],
      ),
    );
    if (event) emit(event);
  };
  const schedulePending = () => {
    if (timer !== undefined) return;
    const expectedGeneration = generation;
    const remaining = Math.max(
      0,
      AUTHORING_ACTIVITY_INTERVAL_MS -
        (now() - (lastPublishedAt ?? Number.NEGATIVE_INFINITY)),
    );
    timer = schedule(() => flush(expectedGeneration), remaining);
  };

  return {
    publish(event: AuthoringActivityDraft, isCurrent?: () => boolean) {
      if (isCurrent && !isCurrent()) return;
      if (event.kind === "planning") {
        publish(event);
        return;
      }
      if (
        terminalActivityKinds.has(event.kind) ||
        event.kind === "continuing" ||
        event.kind === "review-stage"
      ) {
        pending = [];
        if (timer !== undefined) {
          cancel(timer);
          timer = undefined;
        }
        emit(event);
        return;
      }
      const current = now();
      if (
        lastPublishedAt === undefined ||
        current - lastPublishedAt >= AUTHORING_ACTIVITY_INTERVAL_MS
      ) {
        pending = [];
        emit(event);
      } else {
        pending.push({ event, isCurrent });
        if (pending.length > PENDING_ACTIVITY_LIMIT) pending.shift();
        schedulePending();
      }
    },
    clear() {
      generation += 1;
      pending = [];
      if (timer !== undefined) cancel(timer);
      timer = undefined;
      lastPublishedAt = undefined;
    },
  };
}

export function appendAuthoringActivity(
  current: readonly AuthoringActivity[],
  event: AuthoringActivity,
): AuthoringActivity[] {
  const next = current.some((entry) => entry.id === event.id)
    ? [...current]
    : [...current, event];
  return next.slice(-AUTHORING_ACTIVITY_LIMIT);
}

export function authoringEntityLabel(label: string | undefined): string {
  const cleaned = (label ?? "new object")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "new object";
  return cleaned.length > 48 ? `${cleaned.slice(0, 48).trimEnd()}…` : cleaned;
}

/** Keep review findings readable and bounded before adding them to a project. */
export function authoringReviewIssueSummary(summary: string): string {
  const cleaned = summary
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "A scene issue remains.";
  const characters = Array.from(cleaned);
  if (characters.length <= 180) return cleaned;
  return `${characters.slice(0, 179).join("").trimEnd()}…`;
}

export function latestAuthoringActivity(
  events: readonly AuthoringActivity[],
): AuthoringActivity | undefined {
  return events.at(-1);
}
