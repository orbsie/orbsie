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
/** First wait after a failed delivery; each further failure doubles it. */
export const GENERATION_INCIDENT_RETRY_BASE_MS = 4_000;
const RETRY_MAX_MS = 120_000;
/** Deliveries retried in one app session; the next app load starts over. */
export const GENERATION_INCIDENT_SESSION_RETRIES = 4;

export function createGenerationIncidentOutbox(
  storage: Storage | undefined,
  savedFailures: GenerationIncident[],
) {
  let pending: GenerationIncident[] = [];
  let storageAvailable = storage !== undefined;
  const attempted = new Set<string>();
  let flushing = false;
  // A failed delivery waits before the next one instead of sending the rest
  // of the queue straight into the same outage.
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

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

  function backOff(runId: string) {
    failures += 1;
    if (failures > GENERATION_INCIDENT_SESSION_RETRIES) return;
    // Retry this report later in the session, after a jittered wait.
    attempted.delete(runId);
    const wait = Math.min(
      RETRY_MAX_MS,
      GENERATION_INCIDENT_RETRY_BASE_MS * 2 ** (failures - 1),
    );
    retryTimer = setTimeout(
      () => {
        retryTimer = undefined;
        schedule();
      },
      Math.round(wait * (0.75 + Math.random() * 0.5)),
    );
  }

  async function flush() {
    while (!disposed) {
      const reports = read() ?? pending;
      const next = reports.find(({ runId }) => !attempted.has(runId));
      if (!next) return;
      attempted.add(next.runId);
      let status: number | undefined;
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
        status = response.status;
      } catch {
        // Diagnostics must never interrupt, wait on, or retry generation.
      }
      if (status === 202 || (status && [400, 413, 415].includes(status))) {
        failures = 0;
        write((read() ?? pending).filter(({ runId }) => runId !== next.runId));
        continue;
      }
      // Over quota: the next app load can deliver it. A network failure or
      // server error is retried after a backoff. Either way, stop this pass.
      if (status !== 429) backOff(next.runId);
      return;
    }
  }

  function schedule() {
    if (
      disposed ||
      flushing ||
      retryTimer !== undefined ||
      typeof window.fetch !== "function"
    )
      return;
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
    /** Stop delivering; a replacement outbox owns the queue now. */
    dispose() {
      disposed = true;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      retryTimer = undefined;
    },
  };
}
