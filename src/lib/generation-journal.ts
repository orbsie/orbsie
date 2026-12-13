import { z } from "zod";
import { committed, envelopeSchema, projectSchema } from "./protocol";

export const generationRunStateSchema = z.enum([
  "running",
  "complete",
  "cancelled",
  "interrupted",
]);
export const generationRunSchema = z
  .object({
    id: z.string().min(1).max(80),
    projectId: z.string().min(1).max(80),
    sequence: z.number().int().min(0).max(256),
    state: generationRunStateSchema,
    checkpoint: projectSchema,
    recoveryCheckpoint: projectSchema.optional(),
    prompt: z.string().min(1).max(4000),
    selected: z.string().max(80).optional(),
    baseRevision: z.number().int().nonnegative(),
    cloudBaselineCurrent: z.boolean(),
  })
  .superRefine((run, context) => {
    const recovery = run.recoveryCheckpoint;
    const stagedSelection =
      run.state === "running" &&
      run.selected !== undefined &&
      recovery?.revision === run.baseRevision &&
      run.checkpoint.revision >= run.baseRevision;
    if (
      recovery &&
      (recovery.id !== run.checkpoint.id ||
        (!stagedSelection && recovery.revision !== run.checkpoint.revision) ||
        recovery.entities.some((entity) => entity.stage !== "ready"))
    )
      context.addIssue({
        code: "custom",
        path: ["recoveryCheckpoint"],
        message:
          "Recovery must be a ready snapshot of the same project revision.",
      });
  });
export type GenerationRun = z.infer<typeof generationRunSchema>;

export const generationCheckpointSequenceSchema = z
  .number()
  .int()
  .min(1)
  .max(256);
export const generationCheckpointSchema = z
  .strictObject({
    runId: z.uuid(),
    projectId: z.string().min(1).max(80),
    sequence: generationCheckpointSequenceSchema,
    baseRevision: z.number().int().nonnegative(),
    baseSnapshotToken: z.string().regex(/^[a-f0-9]{64}$/),
    checkpoint: projectSchema,
  })
  .refine(
    ({ projectId, sequence, baseRevision, checkpoint }) =>
      checkpoint.id === projectId &&
      checkpoint.revision === baseRevision + sequence &&
      checkpoint.entities.every(({ stage }) => stage === "ready"),
  );
export type GenerationCheckpoint = z.infer<typeof generationCheckpointSchema>;

/** Restore the original edit scope without exceeding the provider prompt limit. */
export function recoveredGenerationProject(run: GenerationRun) {
  return run.recoveryCheckpoint ?? committed(run.checkpoint);
}

export function recoveredGenerationInput(run: GenerationRun) {
  const project = recoveredGenerationProject(run);
  const retrySelectionFromStart =
    run.selected !== undefined && project.revision === run.baseRevision;
  const continuation = `Continue this request from the recovered world. Preserve completed objects and finish only what remains: ${run.prompt}`;
  return {
    prompt:
      run.state === "complete"
        ? ""
        : !retrySelectionFromStart && continuation.length <= 4000
          ? continuation
          : run.prompt,
    selected: [...project.entities, ...(project.groups ?? [])].some(
      ({ id }) => id === run.selected,
    )
      ? run.selected
      : undefined,
  };
}
export const journalEnvelopeSchema = envelopeSchema.extend({
  projectId: z.string().min(1).max(80),
  runId: z.string().min(1).max(80),
  operationId: z.string().min(1).max(80),
  sequence: z.number().int().min(1).max(256),
});
