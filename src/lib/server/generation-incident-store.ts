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

export async function storeGenerationIncident(
  identity: ReturnType<typeof trialIdentity>,
  report: GenerationIncident,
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

      const existing = await client.query(
        "SELECT 1 FROM public.orbsie_generation_incidents WHERE run_id = $1",
        [report.runId],
      );
      if (existing.rowCount) return "accepted";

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
       VALUES ($1, $2, $3, $4, $5, $6)`,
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
    { acquireTimeoutMs: 1000, lockTimeoutMs: 500, statementTimeoutMs: 2000 },
  );
}
