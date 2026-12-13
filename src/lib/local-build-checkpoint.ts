import { createStore } from "idb-keyval";
import { z } from "zod";
import { authoringPlanSchema } from "./authoring-plan";
import { computeProjectSnapshotToken } from "./cloud-save-continuation";
import {
  recoveredGenerationProject,
  type GenerationCheckpoint,
  type GenerationRun,
} from "./generation-journal";
import type { Project } from "./protocol";

const checkpointId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const snapshotToken = z.string().regex(/^[a-f0-9]{64}$/);
const cloudBuildBindingSchema = z.strictObject({
  accountId: z.string().min(1).max(256),
  baseRevision: z.number().int().nonnegative(),
  baseSnapshotToken: snapshotToken,
});
const pendingAccountSaveSchema = z.strictObject({
  cloud: cloudBuildBindingSchema,
  sourceRunId: z.uuid(),
  sourceSequence: z.number().int().min(1).max(250),
  localSnapshotToken: snapshotToken,
});
export const localBuildResumeSchema = z
  .strictObject({
    version: z.literal(1),
    runId: z.uuid(),
    sequence: z.number().int().min(1).max(250),
    prompt: z.string().min(1).max(4000),
    selected: z
      .string()
      .regex(/^[\w-]{1,80}$/)
      .optional(),
    plan: authoringPlanSchema,
    completedStepIds: z.array(checkpointId).max(12),
    remainingRequirementIds: z.array(checkpointId).max(12),
    finalPartial: z.literal(true).optional(),
    cloud: cloudBuildBindingSchema.optional(),
    pendingAccountSave: pendingAccountSaveSchema.optional(),
  })
  .refine(
    ({ pendingAccountSave, finalPartial, cloud }) =>
      !pendingAccountSave || (finalPartial && !cloud),
  )
  .refine((resume) =>
    resume.finalPartial
      ? resume.remainingRequirementIds.length > 0
      : resume.completedStepIds.length > 0,
  );

export type LocalBuildResume = z.infer<typeof localBuildResumeSchema>;
export type CloudBuildBinding = NonNullable<LocalBuildResume["cloud"]>;
export type PendingAccountBuildSave = z.infer<typeof pendingAccountSaveSchema>;
export type CloudBuildResume = Pick<
  LocalBuildResume,
  "runId" | "sequence" | "finalPartial"
> & {
  cloud: CloudBuildBinding;
};
export type LocalBuildDraft = {
  project: Project;
  history: Project[];
  future: Project[];
  buildResume: LocalBuildResume;
};

function localSnapshotToken(project: Project) {
  return computeProjectSnapshotToken(JSON.parse(JSON.stringify(project)));
}

/** An accepted preview can be saved through the original account CAS without claiming a journal cursor for it. */
export async function preparePendingAccountBuildSave(
  project: Project,
  source: GenerationRun,
  cloud: CloudBuildBinding,
): Promise<PendingAccountBuildSave | undefined> {
  if (
    source.state !== "complete" ||
    source.selected !== undefined ||
    !source.cloudBaselineCurrent ||
    source.baseRevision !== cloud.baseRevision ||
    source.projectId !== project.id ||
    source.checkpoint.id !== project.id ||
    source.checkpoint.revision !== source.baseRevision + source.sequence ||
    project.revision <= source.checkpoint.revision
  )
    return;
  return pendingAccountSaveSchema.parse({
    cloud,
    sourceRunId: source.id,
    sourceSequence: source.sequence,
    localSnapshotToken: await localSnapshotToken(project),
  });
}

export async function assertPendingAccountBuildSnapshot(
  save: PendingAccountBuildSave,
  project: Project,
  accountId: string,
) {
  if (
    save.cloud.accountId !== accountId ||
    (await localSnapshotToken(project)) !== save.localSnapshotToken
  )
    throw Error(
      "The corrected build no longer matches its saved account draft.",
    );
}

export function assertPendingAccountBuildBase(
  save: PendingAccountBuildSave,
  project: Pick<Project, "id" | "revision">,
  remote: { revision: number; snapshotToken: string },
  run: GenerationRun,
) {
  if (
    save.cloud.baseRevision !== remote.revision ||
    save.cloud.baseSnapshotToken !== remote.snapshotToken ||
    run.state !== "complete" ||
    run.selected !== undefined ||
    !run.cloudBaselineCurrent ||
    run.baseRevision !== remote.revision ||
    run.id !== save.sourceRunId ||
    run.sequence !== save.sourceSequence ||
    run.projectId !== project.id ||
    run.checkpoint.id !== project.id ||
    run.checkpoint.revision !== remote.revision + run.sequence ||
    project.revision <= run.checkpoint.revision
  )
    throw Error(
      "This build’s account checkpoint changed. Open the latest account world before continuing.",
    );
}

/** Admit a resume only from the same account save and its original journal run. */
export function assertCloudBuildResume(
  resume: CloudBuildResume,
  project: Pick<Project, "id" | "revision">,
  accountId: string,
  remote: { revision: number; snapshotToken: string },
  run: GenerationRun,
) {
  if (
    resume.cloud.accountId !== accountId ||
    resume.cloud.baseRevision !== remote.revision ||
    resume.cloud.baseSnapshotToken !== remote.snapshotToken ||
    !run.cloudBaselineCurrent ||
    run.baseRevision !== remote.revision ||
    run.id !== resume.runId ||
    run.selected !== undefined ||
    run.projectId !== project.id ||
    run.checkpoint.id !== project.id ||
    project.revision !== remote.revision + resume.sequence ||
    run.sequence < resume.sequence ||
    run.checkpoint.revision < project.revision ||
    (run.state === "complete" &&
      run.sequence === resume.sequence &&
      !resume.finalPartial)
  )
    throw Error(
      "This build’s account checkpoint changed. Open the latest account world before continuing.",
    );
}

/** Resolve the ready account scene at the local cursor, even if the journal advanced. */
export async function cloudBuildRecoveryProject(
  resume: CloudBuildResume,
  project: Project,
  run: GenerationRun,
  readCheckpoint: (
    runId: string,
    sequence: number,
  ) => Promise<GenerationCheckpoint>,
) {
  const checkpoint =
    run.sequence === resume.sequence
      ? recoveredGenerationProject(run)
      : await readCheckpoint(resume.runId, resume.sequence).then((proof) => {
          if (
            proof.runId !== resume.runId ||
            proof.sequence !== resume.sequence ||
            proof.projectId !== project.id ||
            proof.baseRevision !== resume.cloud.baseRevision ||
            proof.baseSnapshotToken !== resume.cloud.baseSnapshotToken
          )
            throw Error(
              "The saved build no longer matches its account checkpoint.",
            );
          return proof.checkpoint;
        });
  if (checkpoint.id !== project.id || checkpoint.revision !== project.revision)
    throw Error("The saved build no longer matches its account checkpoint.");
  // The editor adds its transcript and verification records after acknowledgement.
  const sceneToken = ({
    messages: _messages,
    authoring: _authoring,
    ...scene
  }: Project) => computeProjectSnapshotToken(JSON.parse(JSON.stringify(scene)));
  const [savedToken, accountToken] = await Promise.all([
    sceneToken(project),
    sceneToken(checkpoint),
  ]);
  if (savedToken !== accountToken)
    throw Error("The saved build no longer matches its account checkpoint.");
  return checkpoint;
}

export function localBuildContinuation(resume: LocalBuildResume) {
  const done = new Set(resume.completedStepIds);
  const remaining = resume.plan.steps.filter(({ id }) => !done.has(id));
  const prefix =
    "Continue this partially built scene. Preserve the saved work and complete the outstanding parts of the original request.";
  const outstanding = new Set(resume.remainingRequirementIds);
  const targets = resume.finalPartial
    ? [
        ...new Set(
          resume.plan.requirements.flatMap((entry) =>
            entry.kind === "ready-entities" && outstanding.has(entry.id)
              ? entry.targets
              : [],
          ),
        ),
      ]
    : [];
  const detail = remaining.length
    ? ` Remaining plan steps: ${remaining.map(({ summary }) => summary).join(" / ")}.`
    : "";
  const targetDetail = targets.length
    ? ` Keep these planned entity IDs when finishing their geometry: ${targets.join(", ")}.`
    : "";
  return `${prefix}${detail}${targetDetail}\n\n${resume.prompt}`
    .slice(0, 4000)
    .trimEnd();
}

let useStore: ReturnType<typeof createStore> | undefined;

/** The library, undo history, current draft and resume cursor advance together. */
export function persistLocalBuildCheckpoint(
  previous: Project,
  next: Omit<LocalBuildDraft, "buildResume"> & {
    buildResume?: LocalBuildResume;
  },
  signal: AbortSignal,
  isCurrent: () => boolean,
) {
  useStore ??= createStore("keyval-store", "keyval");
  return useStore(
    "readwrite",
    (store) =>
      new Promise<boolean>((resolve, reject) => {
        const tx = store.transaction;
        let saved = false;
        const cancel = () => {
          try {
            tx.abort();
          } catch {
            /* A completed transaction is already durable. */
          }
        };
        tx.oncomplete = () => {
          signal.removeEventListener("abort", cancel);
          resolve(saved);
        };
        tx.onabort = () => {
          signal.removeEventListener("abort", cancel);
          if (signal.aborted) resolve(false);
          else
            reject(
              tx.error ?? Error("The local checkpoint could not be saved."),
            );
        };
        signal.addEventListener("abort", cancel, { once: true });
        if (signal.aborted) return cancel();
        if (!isCurrent()) return;

        const library = store.get("orbsie-library");
        const history = store.get("orbsie-history");
        const finish = () => {
          if (
            library.readyState !== "done" ||
            history.readyState !== "done" ||
            !isCurrent()
          )
            return;
          const worlds = (library.result ?? {}) as Record<string, Project>;
          const records = (history.result ?? {}) as Record<
            string,
            { project?: Project }
          >;
          const matches = (project: Project | undefined) =>
            !project ||
            project.revision < previous.revision ||
            (project.revision === previous.revision &&
              JSON.stringify(project) === JSON.stringify(previous));
          if (
            !matches(worlds[next.project.id]) ||
            !matches(records[next.project.id]?.project)
          )
            return;
          store.put(
            { ...worlds, [next.project.id]: next.project },
            "orbsie-library",
          );
          store.put({ ...records, [next.project.id]: next }, "orbsie-history");
          store.put({ ...next, savedAt: Date.now() }, "orbsie-draft");
          saved = true;
        };
        library.onsuccess = finish;
        history.onsuccess = finish;
      }),
  );
}
