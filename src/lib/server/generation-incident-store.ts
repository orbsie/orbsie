import {
  GENERATION_INCIDENT_RETENTION_DAYS,
  type GenerationIncident,
} from "../generation-incident";
import { trialIdentity, withDatabaseTransaction } from "./trial";

export const GENERATION_INCIDENT_LIMITS = {
  perVisitorPerDay: 12,
  perNetworkPerDay: 40,
  totalPerDay: 2000,
  totalRetained: 8000,
} as const;

// All writers acquire this separate advisory lock before counting or inserting.
// The storage cap and individual quotas therefore apply across running instances.
const GENERATION_INCIDENT_LOCK = 793625011;

/**
 * The browser posts its queued reports as soon as the app loads, so the first
 * one usually reaches a fresh function instance. That instance opens its
 * first database connection (TLS, authentication and, after idle, the
 * database compute resuming), which took longer than the old 1 s acquire
 * budget: production answered 503 to the first post of a page load and 202
 * to the ones right behind it on the now-warm pool. 4 s covers a cold
 * connection and still fits the route's 10 s limit.
 */
export const GENERATION_INCIDENT_ACQUIRE_TIMEOUT_MS = 4000;
// One retry, only after a fast connection failure (such as a pooled
// connection that closed while the instance was idle), within this budget.
const RETRY_WITHIN_MS = 3000;

const CONNECTION_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "57P01",
  "57P02",
  "57P03",
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
]);

/** A failure of the database connection itself, not of a statement. */
export function isTransientIncidentStoreError(error: unknown) {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && CONNECTION_ERROR_CODES.has(code)) return true;
  return /^(?:Connection terminated|Client has encountered a connection error|Database connection acquisition timed out)/.test(
    error.message,
  );
}

export async function storeGenerationIncident(
  identity: ReturnType<typeof trialIdentity>,
  report: GenerationIncident,
) {
  const started = Date.now();
  try {
    return await storeOnce(
      identity,
      report,
      GENERATION_INCIDENT_ACQUIRE_TIMEOUT_MS,
    );
  } catch (error) {
    const elapsed = Date.now() - started;
    if (!isTransientIncidentStoreError(error) || elapsed >= RETRY_WITHIN_MS)
      throw error;
    // The insert is idempotent on run_id, so a retry never duplicates a report.
    return storeOnce(identity, report, RETRY_WITHIN_MS);
  }
}

async function storeOnce(
  identity: ReturnType<typeof trialIdentity>,
  report: GenerationIncident,
  acquireTimeoutMs: number,
) {
  const networkKey = identity.buckets.find(({ key }) =>
    key.startsWith("network:"),
  )?.key;
  // trialIdentity provides an HMAC of the trusted deployment IP as its suffix.
  // Strip the trial's calendar day so a rolling limit spans midnight.
  const networkHash = networkKey?.split(":").at(-1);
  if (!networkHash) throw Error("Diagnostics network identity is unavailable.");

  return withDatabaseTransaction(
    async (client) => {
      await client.query("SELECT pg_advisory_xact_lock($1)", [
        GENERATION_INCIDENT_LOCK,
      ]);
      await client.query(
        "DELETE FROM public.orbsie_generation_incidents WHERE received_at < now() - ($1 * interval '1 day')",
        [GENERATION_INCIDENT_RETENTION_DAYS],
      );

      const result = await client.query<{
        total: number;
        recent: number;
        visitor: number;
        network: number;
      }>(
        `SELECT count(*)::integer AS total,
         count(*) FILTER (WHERE received_at >= now() - interval '1 day')::integer AS recent,
         count(*) FILTER (WHERE received_at >= now() - interval '1 day' AND visitor_hash = $1)::integer AS visitor,
         count(*) FILTER (WHERE received_at >= now() - interval '1 day' AND network_hash = $2)::integer AS network
       FROM public.orbsie_generation_incidents`,
        [identity.identityHash, networkHash],
      );
      const { total, recent, visitor, network } = result.rows[0];
      const limits = GENERATION_INCIDENT_LIMITS;
      if (
        total >= limits.totalRetained ||
        recent >= limits.totalPerDay ||
        visitor >= limits.perVisitorPerDay ||
        network >= limits.perNetworkPerDay
      )
        return "limited";

      await client.query(
        `INSERT INTO public.orbsie_generation_incidents
         (run_id, request_id, session_id, visitor_hash, network_hash, report)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (run_id) DO NOTHING`,
        [
          report.runId,
          report.requestId ?? null,
          report.sessionId ?? null,
          identity.identityHash,
          networkHash,
          JSON.stringify(report),
        ],
      );
      return "accepted";
    },
    { acquireTimeoutMs, lockTimeoutMs: 500, statementTimeoutMs: 2000 },
  );
}
