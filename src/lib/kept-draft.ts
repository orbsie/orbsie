import { z } from "zod";
import { withoutStaleAuthoringProgress } from "./authoring-contract";
import type { GenerationRun } from "./generation-journal";
import { committed, projectSchema, type Project } from "./protocol";

/** The saved project schema caps the transcript at this many messages. */
export const PROJECT_MESSAGE_CAP = 500;
/**
 * A turn appends a user prompt, a commit or recovery message, and a few
 * bounded status lines (review findings, gameplay and build-check results).
 * Compact before a run whenever the transcript could otherwise reach the cap.
 */
export const PROJECT_MESSAGE_TURN_RESERVE = 8;
/** Newest messages kept verbatim when an old transcript is compacted. */
export const PROJECT_MESSAGE_KEEP = 400;
const SUMMARY_PREFIX = "Earlier conversation (";
const SUMMARY_PATTERN =
  /^Earlier conversation \((\d+) messages?\) summarized\./;
const MESSAGE_TEXT_LIMIT = 5000;

export type KeptDraft = {
  /** A ready-only, schema-valid snapshot of the interrupted run. */
  project: Project;
  /** Objects the run finished (ready now, not ready before the run). */
  finished: number;
};

export function keptObjectsCopy(finished: number) {
  return `Kept ${finished} finished object${finished === 1 ? "" : "s"}.`;
}

/**
 * The account save a signed-in run started from. Its kept draft holds only
 * operations the journal acknowledged on top of that save, so the next run may
 * continue from it while that save and run are still the latest.
 */
export const keptCloudBaseSchema = z.strictObject({
  runId: z.string().min(1).max(80),
  accountId: z.string().min(1).max(256),
  baseRevision: z.number().int().nonnegative(),
  baseSnapshotToken: z.string().regex(/^[a-f0-9]{64}$/),
});
export type KeptCloudBase = z.infer<typeof keptCloudBaseSchema>;

/** Admit a kept draft as the cloud baseline only from its own run and save. */
export function assertKeptDraftCloudBase(
  kept: KeptCloudBase,
  project: Pick<Project, "id" | "revision">,
  accountId: string,
  remote: { revision: number; snapshotToken: string },
  run: GenerationRun,
) {
  if (
    kept.accountId !== accountId ||
    kept.baseRevision !== remote.revision ||
    kept.baseSnapshotToken !== remote.snapshotToken ||
    run.id !== kept.runId ||
    run.projectId !== project.id ||
    run.state === "running" ||
    run.selected !== undefined ||
    !run.cloudBaselineCurrent ||
    run.baseRevision !== remote.revision ||
    project.revision <= remote.revision
  )
    throw Error(
      "The kept objects no longer follow your latest account save. Open the latest account world before continuing.",
    );
}

/** Objects the run finished: ready now, and not ready before it started. */
function finishedEntities(draft: Project, before: Project) {
  const ready = new Set(
    before.entities.flatMap(({ id, stage }) => (stage === "ready" ? [id] : [])),
  );
  return draft.entities.filter(
    ({ id, stage }) => stage === "ready" && !ready.has(id),
  ).length;
}

/**
 * Keep the validated work of an interrupted run.
 *
 * Entities still at the seed or coarse stage are removed (or restored to their
 * ready pre-run version), and surface decals on a removed entity are dropped
 * before the snapshot is parsed again. (Catalog attachments always need a
 * ready parent, so none can hang from a removed entity.) The result keeps the
 * working revision, which is always newer than `before`. Game rules that name
 * a removed entity fall back to the game from before the run. Nothing is kept
 * when the run did not finish at least one object, or when the snapshot cannot
 * be made valid.
 */
export function keepFinishedWork(
  working: Project,
  before: Project,
  message?: string | ((finished: number) => string),
): KeptDraft | undefined {
  if (working.id !== before.id || working.revision <= before.revision) return;
  const settle = (source: Project) => {
    try {
      // Authoring progress belongs to an earlier revision, so the kept draft
      // never claims the request is complete.
      return withoutStaleAuthoringProgress(committed(source, before));
    } catch {
      return undefined;
    }
  };
  // Game rules that name an unfinished object cannot be kept; the game
  // returns to its version from before the run and the objects stay.
  const draft = settle(working) ?? settle(withGameFrom(working, before));
  if (!draft) return;
  const finished = finishedEntities(draft, before);
  if (!finished) return;
  const text = (
    typeof message === "function" ? message(finished) : message
  )?.slice(0, MESSAGE_TEXT_LIMIT);
  const parsed = projectSchema.safeParse(
    text && draft.messages.length < PROJECT_MESSAGE_CAP
      ? {
          ...draft,
          messages: [...draft.messages, { role: "assistant", text }],
        }
      : draft,
  );
  if (!parsed.success) return;
  return { project: parsed.data, finished };
}

function withGameFrom(working: Project, before: Project): Project {
  const { game: _game, ...scene } = working;
  return before.game ? { ...scene, game: before.game } : scene;
}

function summarizedCount(message: Project["messages"][number] | undefined) {
  if (message?.role !== "assistant" || !message.text.startsWith(SUMMARY_PREFIX))
    return;
  const count = Number(SUMMARY_PATTERN.exec(message.text)?.[1]);
  return Number.isSafeInteger(count) && count > 0 ? count : undefined;
}

/**
 * Keep long-lived worlds editable: fold the oldest messages into one summary
 * entry before a run whenever the turn could push the transcript past the
 * schema cap. Old saves still parse because the cap itself is unchanged.
 */
export function compactProjectMessages(project: Project): Project {
  const messages = project.messages;
  if (
    messages.length + PROJECT_MESSAGE_TURN_RESERVE <= PROJECT_MESSAGE_CAP ||
    messages.length <= PROJECT_MESSAGE_KEEP
  )
    return project;
  const folded = messages.slice(0, messages.length - PROJECT_MESSAGE_KEEP);
  const kept = messages.slice(-PROJECT_MESSAGE_KEEP);
  const previous = summarizedCount(folded[0]);
  const total = folded.length - (previous ? 1 : 0) + (previous ?? 0);
  const requests = folded
    .filter(({ role }) => role === "user")
    .map(({ text }) => text.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(-12)
    .map((text) => `“${text.length > 160 ? `${text.slice(0, 160)}…` : text}”`);
  const summary = [
    `${SUMMARY_PREFIX}${total} message${total === 1 ? "" : "s"}) summarized.`,
    requests.length ? `Earlier requests: ${requests.join("; ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, MESSAGE_TEXT_LIMIT);
  return {
    ...project,
    messages: [{ role: "assistant", text: summary }, ...kept],
  };
}

export function isMessageSummary(message: Project["messages"][number]) {
  return summarizedCount(message) !== undefined;
}
