import {
  generationCheckpointSchema,
  generationRunSchema,
  journalEnvelopeSchema,
  type GenerationRun,
} from "./generation-journal";
import type { Envelope, Project } from "./protocol";
import { resolveEditorCatalogForProjects } from "./editor-catalog";

export class GenerationJournalError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
async function readJournalResponse(response: Response) {
  const reader = response.body?.getReader();
  if (!reader)
    throw new GenerationJournalError(
      "Cloud recovery returned an empty response.",
    );
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    bytes = 0,
    done = false;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        done = true;
        text += decoder.decode();
        break;
      }
      bytes += next.value.byteLength;
      if (bytes > 1100 * 1024)
        throw new GenerationJournalError(
          "Cloud recovery exceeds its response budget.",
        );
      text += decoder.decode(next.value, { stream: true });
    }
    const result = JSON.parse(text);
    if (!response.ok)
      throw new GenerationJournalError(
        typeof result?.error === "string"
          ? result.error
          : "Cloud recovery is unavailable.",
        response.status,
      );
    return result;
  } finally {
    if (!done) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
async function readResponse(
  response: Response,
  signal?: AbortSignal,
): Promise<GenerationRun> {
  const run = (await readJournalResponse(response))?.run;
  await resolveEditorCatalogForProjects(
    [run?.checkpoint, run?.recoveryCheckpoint],
    signal,
  );
  return generationRunSchema.parse(run);
}
async function request(method: string, body: unknown, signal?: AbortSignal) {
  const response = await fetch("/api/generation-runs", {
    method,
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
      : AbortSignal.timeout(30000),
  });
  return readResponse(response, signal);
}
export async function startCloudGenerationRun(
  input: { runId: string; project: Project; prompt: string; selected?: string },
  signal?: AbortSignal,
) {
  const run = await request("POST", input, signal);
  if (
    run.id !== input.runId ||
    run.projectId !== input.project.id ||
    run.sequence !== 0 ||
    run.state !== "running"
  )
    throw new GenerationJournalError(
      "Cloud recovery returned a different generation run.",
    );
  return run;
}
/** Caller retries this exact envelope after a lost acknowledgement; never invent a new operation ID. */
export async function appendCloudGenerationOperation(
  envelope: Envelope,
  signal?: AbortSignal,
) {
  const operation = journalEnvelopeSchema.parse(envelope);
  const run = await request(
    "PUT",
    { runId: operation.runId, envelope: operation },
    signal,
  );
  if (
    run.id !== operation.runId ||
    run.projectId !== operation.projectId ||
    run.sequence !== operation.sequence
  )
    throw new GenerationJournalError(
      "Cloud recovery has advanced beyond this operation. Reopen its checkpoint before continuing.",
    );
  return run;
}
export async function readCloudGenerationRun(
  runId: string,
  signal?: AbortSignal,
) {
  const response = await fetch(
    `/api/generation-runs?runId=${encodeURIComponent(runId)}`,
    {
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
        : AbortSignal.timeout(30000),
    },
  );
  const run = await readResponse(response, signal);
  if (run.id !== runId)
    throw new GenerationJournalError(
      "Cloud recovery returned a different generation run.",
    );
  return run;
}

export async function readCloudGenerationCheckpoint(
  runId: string,
  sequence: number,
) {
  const params = new URLSearchParams({
    runId,
    checkpointSequence: String(sequence),
  });
  const signal = AbortSignal.timeout(30000);
  const response = await fetch(`/api/generation-runs?${params}`, {
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    signal,
  });
  const result = await readJournalResponse(response);
  await resolveEditorCatalogForProjects([result?.checkpoint], signal);
  const checkpoint = generationCheckpointSchema.parse(result);
  if (checkpoint.runId !== runId || checkpoint.sequence !== sequence)
    throw new GenerationJournalError(
      "Cloud recovery returned a different generation checkpoint.",
    );
  return checkpoint;
}
export async function cancelCloudGenerationRun(runId: string) {
  const run = await request("PATCH", { runId });
  if (run.id !== runId)
    throw new GenerationJournalError(
      "Cloud recovery returned a different generation run.",
    );
  return run;
}

export async function latestCloudGenerationRun(
  projectId: string,
  signal?: AbortSignal,
) {
  const response = await fetch(
    `/api/generation-runs?projectId=${encodeURIComponent(projectId)}`,
    {
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
        : AbortSignal.timeout(30000),
    },
  );
  const run = await readResponse(response, signal);
  if (run.projectId !== projectId)
    throw new GenerationJournalError(
      "Cloud recovery returned a different world.",
    );
  return run;
}

/** Recheck the durable baseline after settling the latest checkpoint. */
export async function settleCloudGenerationRecovery(run: GenerationRun) {
  const settled =
    run.state === "running"
      ? await cancelCloudGenerationRun(run.id)
      : await readCloudGenerationRun(run.id);
  if (
    settled.projectId !== run.projectId ||
    settled.checkpoint.id !== run.projectId
  )
    throw new GenerationJournalError(
      "Cloud recovery returned a different world.",
    );
  if (
    !settled.cloudBaselineCurrent ||
    settled.baseRevision !== run.baseRevision
  )
    throw new GenerationJournalError(
      "A newer cloud save exists. Open that version before recovering generation.",
    );
  if (settled.state === "running")
    throw new GenerationJournalError(
      "Generation is still running. Stop it before recovering.",
    );
  return settled;
}
