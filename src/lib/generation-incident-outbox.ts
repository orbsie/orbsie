import {
  currentGenerationIncident,
  GENERATION_INCIDENT_MAX_BYTES,
  GENERATION_INCIDENT_PATH,
  generationIncidentSchema,
  type GenerationIncident,
} from "./generation-incident";

export const GENERATION_INCIDENT_OUTBOX_KEY =
  "orbsie-generation-incident-outbox-v1";
const MAX_PENDING = 20;

export function createGenerationIncidentOutbox(
  storage: Storage | undefined,
  savedFailures: GenerationIncident[],
) {
  let pending: GenerationIncident[] = [];
  let storageAvailable = storage !== undefined;
  const attempted = new Set<string>();
  let flushing = false;

  function read(): GenerationIncident[] | undefined {
    if (!storageAvailable) return pending;
    try {
      const raw = storage!.getItem(GENERATION_INCIDENT_OUTBOX_KEY);
      if (raw === null) return undefined;
      if (raw.length > (GENERATION_INCIDENT_MAX_BYTES + 1) * MAX_PENDING)
        return [];
      const records: unknown = JSON.parse(raw);
      if (!Array.isArray(records)) return [];
      return records.slice(-MAX_PENDING).flatMap((item) => {
        const report = generationIncidentSchema.safeParse(item);
        return report.success &&
          currentGenerationIncident(report.data.startedAt)
          ? [report.data]
          : [];
      });
    } catch {
      storageAvailable = false;
      return pending;
    }
  }

  function write(reports: GenerationIncident[]) {
    pending = reports.slice(-MAX_PENDING);
    if (!storageAvailable) return;
    try {
      storage!.setItem(GENERATION_INCIDENT_OUTBOX_KEY, JSON.stringify(pending));
    } catch {
      storageAvailable = false;
    }
  }

  const existing = read();
  if (existing === undefined || !storageAvailable) write(savedFailures);
  else pending = existing;

  async function flush() {
    while (true) {
      const reports = read() ?? pending;
      const next = reports.find(({ runId }) => !attempted.has(runId));
      if (!next) return;
      attempted.add(next.runId);
      try {
        const response = await window.fetch(GENERATION_INCIDENT_PATH, {
          method: "POST",
          credentials: "same-origin",
          redirect: "error",
          referrerPolicy: "no-referrer",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(next),
          keepalive: true,
          signal: AbortSignal.timeout(8000),
        });
        if (
          response.status === 202 ||
          [400, 413, 415].includes(response.status)
        )
          write(
            (read() ?? pending).filter(({ runId }) => runId !== next.runId),
          );
        // The next app load can deliver still-pending reports after an outage.
      } catch {
        // Diagnostics must never interrupt, wait on, or retry generation.
      }
    }
  }

  function schedule() {
    if (flushing || typeof window.fetch !== "function") return;
    flushing = true;
    void Promise.resolve()
      .then(flush)
      .finally(() => {
        flushing = false;
      })
      .catch(() => undefined);
  }

  return {
    add(report: GenerationIncident) {
      const reports = read() ?? pending;
      if (!reports.some(({ runId }) => runId === report.runId))
        write([...reports, report]);
      for (const id of attempted)
        if (!pending.some(({ runId }) => id === runId)) attempted.delete(id);
      schedule();
    },
    schedule,
    clear() {
      write([]);
    },
  };
}
