import { createHash, createHmac, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { AUTHORING_RUN_TTL_MS } from "./authoring-run-ledger";
import { EXTENDED_AUTHORING_RUN_REVIEW_SLOTS } from "./authoring-run-limits";
import { getAuth, HttpError } from "./auth";
import { DEEPSEEK_REQUEST_DEADLINE_MS } from "./deepseek-generation";
import { trialIdentity, withDatabaseTransaction } from "./trial";

export const CAMPAIGN_RUN_CALL_LIMIT = 1 + EXTENDED_AUTHORING_RUN_REVIEW_SLOTS;
export const CAMPAIGN_RESUME_FINGERPRINT_PREFIX = "a1";
// Let the provider invocation time out before another stage can take its place.
const CLAIM_LEASE_MS = DEEPSEEK_REQUEST_DEADLINE_MS + 10_000;
const TRANSACTION_OPTIONS = {
  acquireTimeoutMs: 5000,
  lockTimeoutMs: 5000,
  statementTimeoutMs: 10000,
};
const DIGEST = /^[0-9a-f]{64}$/;
const MODEL = /^[\p{L}\p{N}._:/~+@-]{1,256}$/u;
const EFFORT = /^[\p{L}\p{N}._:-]{1,32}$/u;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CampaignProvider = "openrouter" | "openai";

/** Resolve the identity and request fingerprint server-side. */
export type CampaignRunBinding = {
  identityHash: string;
  projectId: string;
  provider?: CampaignProvider;
  model: string;
  effort?: string;
  baseRevision: number;
  baseDigest: string;
  requestFingerprint: string;
};

type CampaignRunInput = CampaignRunBinding & { runId: string };
type CampaignClaimInput = CampaignRunInput & { claimToken: string };
type CampaignInferenceStage = { levelIndex: number } & (
  | { stage: "generate"; repairAttempt?: never }
  | { stage: "repair"; repairAttempt: 1 | 2 }
);

type CampaignRunRow = {
  run_id: string;
  provider: CampaignProvider;
  model: string;
  effort: string | null;
  base_revision: string;
  base_digest: string;
  request_fingerprint: string;
  status: "active" | "finished" | "cancelled";
  used_calls: number;
  expires_at: Date;
  live: boolean;
};
type ClaimStatus = "active" | "completed" | "abandoned";

export class CampaignRunBudgetError extends Error {
  constructor(
    public readonly code:
      | "invalid-input"
      | "binding-mismatch"
      | "run-conflict"
      | "not-found"
      | "expired"
      | "closed"
      | "exhausted"
      | "in-flight"
      | "stage-conflict"
      | "claim-conflict",
    message: string,
  ) {
    super(message);
  }
}

function unavailableIdentity() {
  return new HttpError(
    503,
    "Your Orbsie campaign session could not be checked. Retry shortly.",
  );
}

function validIdentity(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 256 &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

/** Keep one allowance across an owner's authenticated sessions. Signed-out
 * users use the existing signed, HttpOnly visitor identity. */
export async function resolveCampaignRunIdentity(request: Request): Promise<{
  identityHash: string;
  trialCookie?: string;
}> {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 16) throw unavailableIdentity();
  let session: unknown;
  try {
    session = await getAuth()?.api.getSession({ headers: request.headers });
  } catch {
    throw unavailableIdentity();
  }
  if (session == null) {
    const visitor = trialIdentity(request);
    return { identityHash: visitor.identityHash, trialCookie: visitor.cookie };
  }
  if (typeof session !== "object") throw unavailableIdentity();
  const authenticated = session as {
    user?: { id?: unknown };
    session?: { id?: unknown };
  };
  const ownerId = authenticated.user?.id;
  if (!validIdentity(ownerId) || !validIdentity(authenticated.session?.id))
    throw unavailableIdentity();
  return {
    identityHash: createHmac("sha256", secret)
      .update(`orbsie-campaign-owner-v1:${ownerId}`)
      .digest("hex"),
  };
}

function validateBinding(input: CampaignRunBinding) {
  if (
    !DIGEST.test(input.identityHash) ||
    !DIGEST.test(input.baseDigest) ||
    !DIGEST.test(input.requestFingerprint) ||
    !input.projectId ||
    input.projectId.length > 80 ||
    /[\u0000-\u001f\u007f]/.test(input.projectId) ||
    (input.provider !== undefined &&
      input.provider !== "openrouter" &&
      input.provider !== "openai") ||
    !MODEL.test(input.model) ||
    (input.effort !== undefined && !EFFORT.test(input.effort)) ||
    !Number.isSafeInteger(input.baseRevision) ||
    input.baseRevision < 0
  )
    throw new CampaignRunBudgetError(
      "invalid-input",
      "Campaign run binding is invalid.",
    );
}

function validateRun(input: CampaignRunInput) {
  validateBinding(input);
  if (!UUID.test(input.runId))
    throw new CampaignRunBudgetError(
      "invalid-input",
      "Campaign run identifier is invalid.",
    );
}

function validateStage(input: CampaignInferenceStage) {
  if (
    !Number.isInteger(input.levelIndex) ||
    input.levelIndex < 0 ||
    input.levelIndex >= CAMPAIGN_RUN_CALL_LIMIT ||
    (input.stage === "generate" && input.repairAttempt !== undefined) ||
    (input.stage === "repair" &&
      input.repairAttempt !== 1 &&
      input.repairAttempt !== 2) ||
    (input.stage !== "generate" && input.stage !== "repair")
  )
    throw new CampaignRunBudgetError(
      "invalid-input",
      "Campaign stage is invalid.",
    );
  return input.repairAttempt ?? 0;
}

function assertBinding(row: CampaignRunRow, input: CampaignRunBinding) {
  if (
    row.provider !== (input.provider ?? "openrouter") ||
    row.model !== input.model ||
    row.effort !== (input.effort ?? null) ||
    Number(row.base_revision) !== input.baseRevision ||
    row.base_digest !== input.baseDigest ||
    row.request_fingerprint !== input.requestFingerprint
  )
    throw new CampaignRunBudgetError(
      "binding-mismatch",
      "Campaign run binding does not match.",
    );
}

function expired() {
  return new CampaignRunBudgetError("expired", "Campaign run has expired.");
}

function assertActive(row: CampaignRunRow) {
  if (!row.live) throw expired();
  if (row.status !== "active")
    throw new CampaignRunBudgetError(
      "closed",
      "Campaign run has already ended.",
    );
}

function budget(
  row: Pick<CampaignRunRow, "run_id" | "expires_at" | "used_calls">,
) {
  return {
    runId: row.run_id,
    expiresAt: row.expires_at,
    remainingCalls: CAMPAIGN_RUN_CALL_LIMIT - row.used_calls,
  };
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function lockedRun(client: PoolClient, input: CampaignRunInput) {
  const result = await client.query<CampaignRunRow>(
    `SELECT run_id, provider, model, effort, base_revision, base_digest, request_fingerprint,
       status, used_calls, expires_at, expires_at > clock_timestamp() AS live
     FROM orbsie_campaign_runs
     WHERE run_id=$1 AND identity_hash=$2 AND project_id=$3 FOR UPDATE`,
    [input.runId, input.identityHash, input.projectId],
  );
  const row = result.rows[0];
  if (!row)
    throw new CampaignRunBudgetError(
      "not-found",
      "Campaign run was not found.",
    );
  assertBinding(row, input);
  return row;
}

export async function startCampaignRunBudget(
  input: CampaignRunBinding & { signal?: AbortSignal },
) {
  validateBinding(input);
  const resume = input.requestFingerprint.startsWith(
    CAMPAIGN_RESUME_FINGERPRINT_PREFIX,
  );
  return withDatabaseTransaction(
    async (client) => {
      // Serialize starts across all models and base revisions for this project.
      // PostgreSQL holds the lock until the transaction commits or rolls back.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [
          JSON.stringify([
            "orbsie-campaign",
            input.identityHash,
            input.projectId,
          ]),
        ],
      );
      const existing = await client.query<CampaignRunRow>(
        `SELECT run_id, provider, model, effort, base_revision, base_digest, request_fingerprint,
        status, used_calls, expires_at, expires_at > clock_timestamp() AS live
       FROM orbsie_campaign_runs
       WHERE identity_hash=$1 AND project_id=$2 AND base_revision=$3
         AND base_digest=$4 AND request_fingerprint=$5`,
        [
          input.identityHash,
          input.projectId,
          input.baseRevision,
          input.baseDigest,
          input.requestFingerprint,
        ],
      );
      if (existing.rows[0]) {
        assertBinding(existing.rows[0], input);
        assertActive(existing.rows[0]);
        return budget(existing.rows[0]);
      }

      // An explicit resume can follow Stop. The same intent stays closed,
      // and an active allowance always blocks a second run.
      const occupied = await client.query(
        `SELECT 1 FROM orbsie_campaign_runs
       WHERE identity_hash=$1 AND project_id=$2 AND status <> 'finished'
         AND ($3::boolean = false OR status = 'active')
         AND expires_at > clock_timestamp() LIMIT 1`,
        [input.identityHash, input.projectId, resume],
      );
      if (occupied.rowCount)
        throw new CampaignRunBudgetError(
          "run-conflict",
          "This project already has a campaign build allowance.",
        );

      const inserted = await client.query<CampaignRunRow>(
        `INSERT INTO orbsie_campaign_runs (
        run_id, identity_hash, project_id, provider, model, effort, base_revision,
        base_digest, request_fingerprint, expires_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, clock_timestamp()+$10 * interval '1 millisecond')
       RETURNING run_id, expires_at, used_calls`,
        [
          randomUUID(),
          input.identityHash,
          input.projectId,
          input.provider ?? "openrouter",
          input.model,
          input.effort ?? null,
          input.baseRevision,
          input.baseDigest,
          input.requestFingerprint,
          AUTHORING_RUN_TTL_MS,
        ],
      );
      return budget(inserted.rows[0]);
    },
    { ...TRANSACTION_OPTIONS, signal: input.signal },
  );
}

/** Admission commits the charge before the route may start the provider call. */
export async function claimCampaignInference(
  input: CampaignRunInput & CampaignInferenceStage & { signal?: AbortSignal },
) {
  validateRun(input);
  const stageOrdinal = validateStage(input);
  return withDatabaseTransaction(
    async (client) => {
      const row = await lockedRun(client, input);
      assertActive(row);
      if (row.used_calls >= CAMPAIGN_RUN_CALL_LIMIT)
        throw new CampaignRunBudgetError(
          "exhausted",
          "Campaign inference allowance has been used.",
        );

      await client.query(
        `UPDATE orbsie_campaign_inference_claims SET status='abandoned'
       WHERE run_id=$1 AND status='active' AND lease_expires_at <= clock_timestamp()`,
        [row.run_id],
      );
      const claims = await client.query<{
        level_index: number;
        stage_ordinal: number;
        status: ClaimStatus;
      }>(
        "SELECT level_index, stage_ordinal, status FROM orbsie_campaign_inference_claims WHERE run_id=$1",
        [row.run_id],
      );
      if (claims.rows.some((claim) => claim.status === "active"))
        throw new CampaignRunBudgetError(
          "in-flight",
          "A campaign stage is already building.",
        );
      const stagesForLevel = claims.rows.filter(
        (claim) => claim.level_index === input.levelIndex,
      );
      if (
        stagesForLevel.some((claim) => claim.stage_ordinal === stageOrdinal) ||
        (stageOrdinal > 0 &&
          !stagesForLevel.some(
            (claim) => claim.stage_ordinal === stageOrdinal - 1,
          ))
      )
        throw new CampaignRunBudgetError(
          "stage-conflict",
          "Campaign stage has already been claimed or is out of order.",
        );

      const charged = await client.query<CampaignRunRow>(
        `UPDATE orbsie_campaign_runs SET used_calls=used_calls+1
       WHERE run_id=$1 AND expires_at > clock_timestamp()
       RETURNING run_id, expires_at, used_calls`,
        [row.run_id],
      );
      if (!charged.rows[0]) throw expired();
      const chargedRow = charged.rows[0];
      const claimToken = randomUUID();
      await client.query(
        `INSERT INTO orbsie_campaign_inference_claims (
        run_id, call_ordinal, level_index, stage_ordinal, token_hash, lease_expires_at
       ) VALUES ($1, $2, $3, $4, $5, LEAST($6, clock_timestamp()+$7 * interval '1 millisecond'))`,
        [
          row.run_id,
          chargedRow.used_calls,
          input.levelIndex,
          stageOrdinal,
          tokenHash(claimToken),
          row.expires_at,
          CLAIM_LEASE_MS,
        ],
      );
      return {
        ...budget(chargedRow),
        claimToken,
        callOrdinal: chargedRow.used_calls,
      };
    },
    { ...TRANSACTION_OPTIONS, signal: input.signal },
  );
}

async function settleClaim(
  input: CampaignClaimInput,
  status: "completed" | "abandoned",
) {
  validateRun(input);
  if (!UUID.test(input.claimToken))
    throw new CampaignRunBudgetError(
      "invalid-input",
      "Campaign claim token is invalid.",
    );
  return withDatabaseTransaction(async (client) => {
    const row = await lockedRun(client, input);
    if (status === "completed") assertActive(row);
    const settled = await client.query(
      `UPDATE orbsie_campaign_inference_claims SET status=$3
       WHERE run_id=$1 AND token_hash=$2 AND (
         status=$3 OR (status='active' AND ($3='abandoned' OR lease_expires_at > clock_timestamp()))
       )`,
      [row.run_id, tokenHash(input.claimToken), status],
    );
    if (!settled.rowCount)
      throw new CampaignRunBudgetError(
        "claim-conflict",
        "Campaign claim cannot be settled.",
      );
    return budget(row);
  }, TRANSACTION_OPTIONS);
}

export function completeCampaignInference(input: CampaignClaimInput) {
  return settleClaim(input, "completed");
}

export function abandonCampaignInference(input: CampaignClaimInput) {
  return settleClaim(input, "abandoned");
}

/** The caller has verified the required stages and confirmed terminal success. */
export async function finishCampaignRunBudget(
  input: CampaignRunInput & {
    followUp?: boolean;
    resumeLevelIndices?: readonly number[];
  },
) {
  validateRun(input);
  return withDatabaseTransaction(async (client) => {
    const row = await lockedRun(client, input);
    if (row.status === "finished") return budget(row);
    assertActive(row);
    const resume = row.request_fingerprint.startsWith(
      CAMPAIGN_RESUME_FINGERPRINT_PREFIX,
    );
    const required = input.resumeLevelIndices;
    if (
      (resume && (input.followUp || !required?.length)) ||
      (!resume && required !== undefined)
    )
      throw new CampaignRunBudgetError(
        "invalid-input",
        "The campaign completion does not match its admitted purpose.",
      );
    const progress = await client.query<{
      level_index: number;
      status: ClaimStatus;
    }>(
      "SELECT level_index, status FROM orbsie_campaign_inference_claims WHERE run_id=$1",
      [row.run_id],
    );
    if (progress.rows.some((claim) => claim.status === "active"))
      throw new CampaignRunBudgetError(
        "in-flight",
        "A campaign stage is still building.",
      );
    const completedLevels = new Set(
      progress.rows
        .filter((claim) => claim.status === "completed")
        .map((claim) => claim.level_index),
    );
    if (
      required
        ? required.some((levelIndex) => !completedLevels.has(levelIndex))
        : completedLevels.size < (input.followUp ? 1 : 2)
    )
      throw new CampaignRunBudgetError(
        "stage-conflict",
        "Campaign needs all required provider stages to be settled.",
      );
    const finished = await client.query(
      `UPDATE orbsie_campaign_runs SET status='finished'
       WHERE run_id=$1 AND expires_at > clock_timestamp()`,
      [row.run_id],
    );
    if (!finished.rowCount) throw expired();
    return budget(row);
  }, TRANSACTION_OPTIONS);
}

export async function cancelCampaignRunBudget(input: CampaignRunInput) {
  validateRun(input);
  return withDatabaseTransaction(async (client) => {
    const row = await lockedRun(client, input);
    if (row.status === "finished")
      throw new CampaignRunBudgetError(
        "closed",
        "Campaign run has already ended.",
      );
    await client.query(
      `UPDATE orbsie_campaign_inference_claims SET status='abandoned'
       WHERE run_id=$1 AND status='active'`,
      [row.run_id],
    );
    await client.query(
      "UPDATE orbsie_campaign_runs SET status='cancelled' WHERE run_id=$1",
      [row.run_id],
    );
    return budget(row);
  }, TRANSACTION_OPTIONS);
}
