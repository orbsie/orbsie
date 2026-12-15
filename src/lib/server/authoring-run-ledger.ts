import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import {
  parseAuthoringReviewResponse,
  type AuthoringReviewResponse,
} from "../authoring-review-response";
import {
  claimTrialInTransaction,
  refundTrialUnitsInTransaction,
  type TrialIdentity,
  trialRemainingFromCounts,
  withDatabaseTransaction,
} from "./trial";
import { database } from "./auth";
import {
  DEEPSEEK_REQUEST_DEADLINE_MS,
  isDeepSeekFlash1017,
} from "./deepseek-generation";
import { DEEPSEEK_FLASH_1017_MODEL } from "./free-provider-config";
import {
  AUTHORING_RUN_REVIEW_SLOTS,
  AUTHORING_RUN_REVIEW_SLOTS_BY_PROFILE,
  EXTENDED_AUTHORING_RUN_REVIEW_SLOTS,
  FREE_AUTHORING_GLOBAL_UNITS,
  MAX_EXTENDED_REVIEW_RESULT_BYTES,
  type AuthoringReviewProfile,
  isExtendedAuthoringProvider,
} from "./authoring-run-limits";

export const AUTHORING_RUN_TTL_MS = 15 * 60 * 1000;
export { AUTHORING_RUN_REVIEW_SLOTS, FREE_AUTHORING_GLOBAL_UNITS };
export type { AuthoringReviewProfile };

export type AuthoringProvider =
  "free" | "openrouter" | "openai" | "gateway" | "chatgpt";
// Provider catalogs may add values such as xhigh, minimal, or none. Keep the
// ledger bounded and catalog-admitted without narrowing that provider-owned set.
export type AuthoringEffort = string;
export type AuthoringReviewPhase = "review" | "final-review";
export type ExtendedAuthoringReplayMode = "restore" | "restart" | "inspect";

export type ReviewCandidateDigests = { before: string; after: string };

type ExtendedReviewReplayEntry = {
  phase: AuthoringReviewPhase;
  response: AuthoringReviewResponse;
};

export class AuthoringRunLedgerError extends Error {
  constructor(
    public readonly code:
      | "invalid-input"
      | "not-found"
      | "expired"
      | "binding-mismatch"
      | "token-mismatch"
      | "phase-conflict"
      | "review-in-progress"
      | "review-result-available"
      | "revision-mismatch",
    message: string,
  ) {
    super(message);
  }
}

export type AuthoringRunBinding = {
  identityHash: string;
  projectId: string;
  provider: AuthoringProvider;
  model: string;
  effort?: AuthoringEffort;
  requestFingerprint: string;
  reviewProfile?: AuthoringReviewProfile;
};

export type IssueAuthoringRunInput = AuthoringRunBinding & {
  initialRevision: number;
  initialSceneDigest: string;
  /** Present only for a free run; the caller must obtain it from trialIdentity. */
  trialIdentity?: TrialIdentity;
};

export type IssueReviewOnlyAuthoringRunInput = IssueAuthoringRunInput & {
  priorRunId: string;
  reclaimStaleReview?: boolean;
};

export type CompleteInitialAuthoringRunInput = AuthoringRunBinding & {
  runId: string;
  phaseToken: string;
  revision: number;
  sceneBindingDigest: string;
  nextDetachedReview?: { jobId: string; payload: string };
  signal?: AbortSignal;
};

export type FailAuthoringRunInput = CompleteInitialAuthoringRunInput & {
  /**
   * The TrialIdentity whose claim admitted this free run: the same object
   * passed to issueAuthoringRun, so its day-stamped bucket keys are exactly
   * the ones charged. Without it, unused shared units return to the shared
   * bucket of the day the run was created, and the prompt is never refunded.
   */
  trialIdentity?: TrialIdentity;
  /**
   * The provider failed before any accepted scene command reached the
   * visitor. Refunds the prompt only of an initial phase that never
   * completed, and only with the claim's trialIdentity.
   */
  providerFailedBeforeOutput?: boolean;
};

export type AuthoringRunFailure = {
  runId: string;
  phase: "failed";
  /** This failure returned the free run's prompt to its personal buckets. */
  promptRefunded: boolean;
  /** Shared daily units this failure returned. */
  sharedUnitsReturned: number;
  /** Free prompts left after a refund, counted like the run's admission. */
  trialRemaining?: number;
};

export type AdmitAuthoringReviewInput = AuthoringRunBinding & {
  runId: string;
  reviewPhase: AuthoringReviewPhase;
  expectedRevision: number;
  expectedSceneBindingDigest: string;
  detachedJobId?: string;
  expectedRemainingReviewSlots?: number;
  signal?: AbortSignal;
};

export type ResumeExtendedAuthoringRunInput = AuthoringRunBinding & {
  reviewProfile: "extended";
  runId: string;
  checkpointRevision: number;
  checkpointDigest: string;
  replayMode?: ExtendedAuthoringReplayMode;
  signal?: AbortSignal;
};

export type CompleteAuthoringReviewInput = AuthoringRunBinding & {
  runId: string;
  phaseToken: string;
  reviewPhase: AuthoringReviewPhase;
  revision: number;
  sceneBindingDigest: string;
  accepted: boolean;
  response?: AuthoringReviewResponse;
  candidateDigests?: ReviewCandidateDigests;
  nextDetachedReview?: { jobId: string; payload: string };
  signal?: AbortSignal;
};

type DetachedAuthoringJobHead = {
  runId: string;
  jobId: string;
  revision: number;
  digest: string;
  remainingReviewSlots: number;
};

export type DetachedAuthoringJob =
  | {
      kind: "ready";
      payload: string;
      binding: AuthoringRunBinding & {
        reviewProfile: "extended";
        provider: "openrouter";
      };
      remainingReviewSlots: number;
      revision: number;
      digest: string;
      expiresAt: number;
    }
  | { kind: "waiting" }
  | { kind: "finished" };

type LedgerRow = {
  run_id: string;
  identity_hash: string;
  project_id: string;
  provider: AuthoringProvider;
  model: string;
  effort: AuthoringEffort | null;
  request_fingerprint: string;
  review_profile: AuthoringReviewProfile;
  initial_revision: number;
  initial_scene_digest: string;
  phase:
    | "active"
    | "completed"
    | "reviewing"
    | "final-review"
    | "finalized"
    | "failed";
  remaining_review_slots: number;
  phase_token_hash: string | null;
  phase_token_expires_at: Date | string | null;
  completed_revision: number | null;
  completed_scene_digest: string | null;
  recovered_from_run_id: string | null;
  created_at: Date | string;
  extended_checkpoint_revision: number | null;
  extended_checkpoint_digest: string | null;
  extended_review_stale: boolean;
  detached_review_job_id: string | null;
  detached_review_pending_save: boolean;
  detached_review_save_due: boolean;
  expires_at: Date | string;
  live: boolean;
  token_live: boolean;
  stale_review?: boolean;
};
type RawLedgerRow = Omit<
  LedgerRow,
  | "initial_revision"
  | "remaining_review_slots"
  | "completed_revision"
  | "extended_checkpoint_revision"
> & {
  initial_revision: number | string;
  remaining_review_slots: number | string;
  completed_revision: number | string | null;
  extended_checkpoint_revision: number | string | null;
};

const HEX_DIGEST = /^[0-9a-f]{64}$/;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_MODEL = /^[\p{L}\p{N}._:/~+@-]{1,256}$/u;
const SAFE_EFFORT = /^[\p{L}\p{N}._:-]{1,32}$/u;
const RECOVERED_FROM_RUN_ID_UNIQUE_INDEX =
  "orbsie_authoring_runs_recovered_from_run_id_idx";
const PROVIDERS = new Set<AuthoringProvider>([
  "free",
  "openrouter",
  "openai",
  "gateway",
  "chatgpt",
]);
const REVIEW_TRANSACTION_OPTIONS = {
  acquireTimeoutMs: 5000,
  lockTimeoutMs: 5000,
  statementTimeoutMs: 10000,
} as const;
const MAX_INITIAL_CONTINUATIONS = 2;
// Regular reviews have 175 seconds of execution time. Leave room for the
// instance to release its phase before a reconnect rewinds the scene.
const EXTENDED_REVIEW_LEASE_SECONDS = 190;
const DEEPSEEK_EXTENDED_REVIEW_LEASE_SECONDS =
  Math.ceil(DEEPSEEK_REQUEST_DEADLINE_MS / 1000) + 10;
const EXPIRED_EXTENDED_REVIEW_CLEANUP_LIMIT = 32;
const MAX_DETACHED_REVIEW_PAYLOAD_BYTES = 768 * 1024;
const INITIAL_REVIEW_SAVE_WINDOW_SECONDS = 90;
// A free claim's bucket keys carry the UTC day of the visitor's identity,
// computed earlier in the same request (which lasts at most five minutes),
// while created_at is the database clock at the claim. This close to
// midnight, created_at cannot name the charged day, so nothing is returned.
const CLAIM_DAY_MARGIN_MS = 10 * 60 * 1000;
// Expired free runs whose unspent units one free admission returns. Each
// admission can leave at most one more expired run behind, so a small batch
// keeps up; the day bound keeps the scan on a narrow expires_at index range.
const EXPIRED_FREE_RUN_RELEASE_LIMIT = 8;
const NO_FREE_SETTLEMENT = {
  promptRefunded: false,
  sharedUnitsReturned: 0,
} as const;

type ExtendedReviewResultRow = {
  call_ordinal: number;
  review_phase: AuthoringReviewPhase;
  before_revision: string;
  before_digest: string;
  after_revision: string;
  after_digest: string;
  response: string;
};

function validateExtendedReviewResponse(
  raw: AuthoringReviewResponse,
  phase: AuthoringReviewPhase,
  projectId: string,
  before: AuthoringReviewResponse["binding"],
  after: AuthoringReviewResponse["binding"],
  remainingCalls: number,
) {
  if (
    raw.binding.revision !== after.revision ||
    raw.binding.digest !== after.digest ||
    raw.remainingCalls !== remainingCalls ||
    (remainingCalls === 0 && before.digest !== after.digest)
  )
    throw Error("Archived review response does not match its bindings.");
  // Provider execution validated every issue reference against the actual
  // scene. The archive stores commands and bindings, without the scene itself.
  const parsed = parseAuthoringReviewResponse(raw, {
    projectId,
    revision: before.revision,
    scope: raw.scope,
    phase,
    browserModeling: true,
    entityIds: null,
    expectedRemainingCalls: remainingCalls,
  });
  return { ...parsed, revision: after.revision, digest: after.digest };
}

async function readExtendedReviewReplay(
  client: PoolClient,
  row: LedgerRow,
  checkpointRevision: number,
  checkpointDigest: string,
) {
  const { rows } = await client.query<ExtendedReviewResultRow>(
    `SELECT call_ordinal,review_phase,before_revision,before_digest,
      after_revision,after_digest,response FROM orbsie_extended_review_results
      WHERE run_id=$1 AND expires_at > clock_timestamp()
      ORDER BY call_ordinal`,
    [row.run_id],
  );
  if (!rows.length) return undefined;

  const replay: ExtendedReviewReplayEntry[] = [];
  const spentCalls =
    EXTENDED_AUTHORING_RUN_REVIEW_SLOTS - row.remaining_review_slots;
  let revision = checkpointRevision;
  let digest = checkpointDigest;
  let terminal = false;
  try {
    for (const entry of rows) {
      if (
        terminal ||
        entry.call_ordinal > spentCalls ||
        Number(entry.before_revision) !== revision ||
        entry.before_digest !== digest
      )
        return undefined;
      const { candidateDigests: _privateDigests, ...raw } = JSON.parse(
        entry.response,
      ) as AuthoringReviewResponse & {
        candidateDigests?: ReviewCandidateDigests;
      };
      const after = {
        revision: Number(entry.after_revision),
        digest: entry.after_digest,
      };
      terminal =
        entry.review_phase === "final-review" ||
        raw.review.verdict === "accept" ||
        raw.stopReason === "repeated-candidate";
      const response = validateExtendedReviewResponse(
        raw,
        entry.review_phase,
        row.project_id,
        { revision, digest },
        after,
        terminal ? 0 : EXTENDED_AUTHORING_RUN_REVIEW_SLOTS - entry.call_ordinal,
      );
      replay.push({ phase: entry.review_phase, response });
      revision = after.revision;
      digest = after.digest;
    }
  } catch {
    return undefined;
  }
  if (
    terminal !== (row.phase === "finalized") ||
    revision !== row.completed_revision ||
    digest !== row.completed_scene_digest
  )
    return undefined;
  return replay;
}

async function readReviewCandidateDigests(client: PoolClient, runId: string) {
  const { rows } = await client.query<{ response: string }>(
    `SELECT response FROM orbsie_extended_review_results
      WHERE run_id=$1 AND expires_at > clock_timestamp()`,
    [runId],
  );
  const seen = new Set<string>();
  for (const { response } of rows) {
    let candidates: ReviewCandidateDigests | undefined;
    try {
      // The archive is text because provider JSON can contain escaped
      // characters PostgreSQL cannot represent in jsonb strings.
      candidates = JSON.parse(response)?.candidateDigests;
    } catch {
      continue;
    }
    for (const digest of [candidates?.before, candidates?.after])
      if (typeof digest === "string" && HEX_DIGEST.test(digest))
        seen.add(digest);
  }
  return [...seen];
}

function secret() {
  const value = process.env.BETTER_AUTH_SECRET;
  if (!value || value.length < 16)
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Authoring run signing is not configured.",
    );
  return value;
}

function tokenHash(value: string) {
  return createHmac("sha256", secret())
    .update(`orbsie-authoring-run-token:${value}`)
    .digest("hex");
}

function isToken(value: string) {
  return typeof value === "string" && value.length >= 32 && value.length <= 128;
}

function assertDigest(value: string, label: string) {
  if (!HEX_DIGEST.test(value))
    throw new AuthoringRunLedgerError("invalid-input", `${label} is invalid.`);
}

function assertBinding(value: AuthoringRunBinding) {
  assertDigest(value.identityHash, "identity");
  assertDigest(value.requestFingerprint, "request fingerprint");
  if (
    !value.projectId ||
    value.projectId.length > 80 ||
    /[\u0000-\u001f\u007f]/.test(value.projectId)
  )
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Project binding is invalid.",
    );
  if (!SAFE_MODEL.test(value.model))
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Model binding is invalid.",
    );
  if (!PROVIDERS.has(value.provider))
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Provider binding is invalid.",
    );
  if (value.effort !== undefined && !SAFE_EFFORT.test(value.effort))
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Reasoning effort is invalid.",
    );
  if (
    value.reviewProfile !== undefined &&
    value.reviewProfile !== "standard" &&
    value.reviewProfile !== "extended"
  )
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Review profile is invalid.",
    );
  if (
    value.reviewProfile === "extended" &&
    !isExtendedAuthoringProvider(value.provider)
  )
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Extended authoring review requires an OpenAI or OpenRouter connection.",
    );
}

function assertRevision(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new AuthoringRunLedgerError("invalid-input", `${label} is invalid.`);
}

function assertRunId(value: string) {
  if (!UUID.test(value))
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Run identifier is invalid.",
    );
}

function assertDetachedJobId(value: string) {
  if (typeof value !== "string" || !UUID.test(value))
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Detached review job identifier is invalid.",
    );
}

function assertDetachedReviewSlots(value: number) {
  if (
    !Number.isInteger(value) ||
    value < 1 ||
    value > EXTENDED_AUTHORING_RUN_REVIEW_SLOTS
  )
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Detached review budget is invalid.",
    );
}

function isRecoveredRunConflict(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const databaseError = error as { code?: unknown; constraint?: unknown };
  return (
    databaseError.code === "23505" &&
    databaseError.constraint === RECOVERED_FROM_RUN_ID_UNIQUE_INDEX
  );
}

function assertPrivateToken(value: string) {
  if (!isToken(value))
    throw new AuthoringRunLedgerError(
      "token-mismatch",
      "Authoring phase token is invalid.",
    );
}

function sameSecret(a: string | null, b: string) {
  if (!a) return false;
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

function errorForExpired(
  row: Pick<LedgerRow, "live" | "token_live" | "phase_token_hash">,
) {
  if (!row.live || (row.phase_token_hash && !row.token_live))
    return new AuthoringRunLedgerError("expired", "Authoring run has expired.");
  return null;
}

async function lockedRun(client: PoolClient, runId: string) {
  const result = await client.query<RawLedgerRow>(
    `SELECT run_id,identity_hash,project_id,provider,model,effort,request_fingerprint,
      review_profile,initial_revision,initial_scene_digest,phase,remaining_review_slots,
      phase_token_hash,phase_token_expires_at,completed_revision,completed_scene_digest,
      recovered_from_run_id,created_at,
      extended_checkpoint_revision,extended_checkpoint_digest,detached_review_job_id,
      detached_review_pending_save,
      (updated_at+$3 * interval '1 second' <= clock_timestamp()) AS detached_review_save_due,
      expires_at,expires_at > clock_timestamp() AS live,
      (phase_token_expires_at IS NOT NULL AND phase_token_expires_at > clock_timestamp()) AS token_live,
      (COALESCE(extended_review_lease_until, updated_at+$2 * interval '1 second') <= clock_timestamp()) AS extended_review_stale
      FROM orbsie_authoring_runs WHERE run_id=$1 FOR UPDATE`,
    [runId, EXTENDED_REVIEW_LEASE_SECONDS, INITIAL_REVIEW_SAVE_WINDOW_SECONDS],
  );
  const row = result.rows[0];
  if (!row)
    throw new AuthoringRunLedgerError(
      "not-found",
      "Authoring run was not found.",
    );
  const expired = errorForExpired(row);
  if (expired) throw expired;
  const initialRevision = Number(row.initial_revision);
  const remainingReviewSlots = Number(row.remaining_review_slots);
  const completedRevision =
    row.completed_revision === null ? null : Number(row.completed_revision);
  const extendedCheckpointRevision =
    row.extended_checkpoint_revision == null
      ? null
      : Number(row.extended_checkpoint_revision);
  if (
    !Number.isSafeInteger(initialRevision) ||
    !Number.isSafeInteger(remainingReviewSlots) ||
    (completedRevision !== null && !Number.isSafeInteger(completedRevision)) ||
    (extendedCheckpointRevision !== null &&
      !Number.isSafeInteger(extendedCheckpointRevision))
  )
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Authoring run revision is outside the supported range.",
    );
  return {
    ...row,
    initial_revision: initialRevision,
    remaining_review_slots: remainingReviewSlots,
    completed_revision: completedRevision,
    extended_checkpoint_revision: extendedCheckpointRevision,
  } satisfies LedgerRow;
}

function extendedReviewInFlight(row: LedgerRow) {
  return row.phase === "reviewing" || row.phase === "final-review";
}

function atInitialReviewCheckpoint(row: LedgerRow) {
  return (
    row.completed_revision !== null &&
    row.completed_revision === row.extended_checkpoint_revision &&
    row.completed_scene_digest === row.extended_checkpoint_digest
  );
}

function assertSameBinding(row: LedgerRow, input: AuthoringRunBinding) {
  if (
    row.identity_hash !== input.identityHash ||
    row.project_id !== input.projectId ||
    row.provider !== input.provider ||
    row.model !== input.model ||
    row.effort !== (input.effort ?? null) ||
    row.request_fingerprint !== input.requestFingerprint ||
    row.review_profile !== (input.reviewProfile ?? "standard")
  )
    throw new AuthoringRunLedgerError(
      "binding-mismatch",
      "Authoring run binding does not match.",
    );
}

function assertPhaseToken(row: LedgerRow, token: string) {
  assertPrivateToken(token);
  if (!sameSecret(row.phase_token_hash, tokenHash(token)) || !row.token_live)
    throw new AuthoringRunLedgerError(
      "token-mismatch",
      "Authoring phase token does not match.",
    );
}

function cancellationReason(signal: AbortSignal) {
  return signal.reason ?? Error("Generation cancelled.");
}

async function failCancelledReview(
  input: AuthoringRunBinding,
  runId: string,
  phaseToken: string,
  revision: number,
  sceneBindingDigest: string,
) {
  // The finishing token is intentionally passed to the independent cleanup
  // transaction. If a later phase has replaced it, this exact-token fence
  // rejects the stale cleanup and leaves the newer phase untouched.
  await failAuthoringRun({
    ...input,
    runId,
    phaseToken,
    revision,
    sceneBindingDigest,
  });
}

/** The UTC day whose shared bucket a free run's claim charged, when certain. */
function claimDay(createdAt: Date | string | null | undefined) {
  if (!createdAt) return undefined;
  const time = new Date(createdAt).getTime();
  if (!Number.isFinite(time)) return undefined;
  const day = new Date(time).toISOString().slice(0, 10);
  const sinceMidnight = time - Date.parse(`${day}T00:00:00.000Z`);
  return sinceMidnight >= CLAIM_DAY_MARGIN_MS &&
    sinceMidnight < 24 * 60 * 60 * 1000 - CLAIM_DAY_MARGIN_MS
    ? day
    : undefined;
}

/**
 * Shared units a free run reserved and has not spent. An issued run reserved
 * one unit per review slot on top of its initial call, and continuations and
 * reviews spend slots, so its unspent units are its remaining slots. A
 * review-only recovery run reserved a single unit, spent by its first review.
 */
function unusedReservedUnits(
  row: Pick<LedgerRow, "remaining_review_slots" | "recovered_from_run_id">,
) {
  const remaining = Math.min(
    Math.max(0, Number(row.remaining_review_slots)),
    AUTHORING_RUN_REVIEW_SLOTS,
  );
  return row.recovered_from_run_id == null
    ? remaining
    : Math.max(0, remaining - (AUTHORING_RUN_REVIEW_SLOTS - 1));
}

/**
 * Run work behind a savepoint and undo only that work if it fails, leaving
 * the rest of the transaction usable. Trial buckets are hot rows that every
 * claim locks; a lock or statement timeout there must not roll back the
 * phase transition or claim that shares the transaction.
 */
async function withSavepoint<T>(
  client: PoolClient,
  name: "orbsie_free_run_release" | "orbsie_expired_free_runs",
  work: () => Promise<T>,
  recover: (error: unknown) => T,
): Promise<T> {
  await client.query(`SAVEPOINT ${name}`);
  let result: T;
  try {
    result = await work();
  } catch (error) {
    await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
    await client.query(`RELEASE SAVEPOINT ${name}`);
    return recover(error);
  }
  await client.query(`RELEASE SAVEPOINT ${name}`);
  return result;
}

function warnUnreturnedFreeUnits(runId: string | null, error: unknown) {
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code: unknown }).code)
      : null;
  console.warn(
    JSON.stringify({ type: "free_authoring_units_unreturned", runId, code }),
  );
}

/**
 * Give back a free run's reservation once it can no longer be used: zero its
 * review slots and, in the same savepoint, return the shared units they held
 * (and the prompt, for a refundable failure). `row` is the run as locked
 * before its transition. Callers hold that row lock and have just fenced the
 * transition (a one-row phase UPDATE, or expiry), and the slot UPDATE is
 * fenced on the slots still stored, so this happens at most once per run: a
 * retry, a duplicate request or a racing completion finds the phase or slots
 * already changed. If a bucket cannot be locked or updated, only this step
 * rolls back. The transition still commits and nothing is refunded; stored
 * slots stay for the expired-run release, while units a transition already
 * zeroed (finalize) stay charged until the day ends.
 */
async function releaseFreeRunReservation(
  client: PoolClient,
  row: Pick<
    LedgerRow,
    | "run_id"
    | "phase"
    | "remaining_review_slots"
    | "recovered_from_run_id"
    | "created_at"
  >,
  claim: Pick<
    FailAuthoringRunInput,
    "trialIdentity" | "providerFailedBeforeOutput"
  > = {},
  storedSlots = row.remaining_review_slots,
): Promise<Omit<AuthoringRunFailure, "runId" | "phase">> {
  return withSavepoint(
    client,
    "orbsie_free_run_release",
    async () => {
      if (storedSlots > 0) {
        const released = await client.query(
          "UPDATE orbsie_authoring_runs SET remaining_review_slots=0 WHERE run_id=$1 AND provider='free' AND remaining_review_slots=$2",
          [row.run_id, storedSlots],
        );
        if (released.rowCount !== 1)
          throw new AuthoringRunLedgerError(
            "phase-conflict",
            "Free run review slots changed before release.",
          );
      }
      return settleTerminalFreeRun(client, row, claim);
    },
    (error) => {
      warnUnreturnedFreeUnits(row.run_id, error);
      return NO_FREE_SETTLEMENT;
    },
  );
}

/**
 * Return the unspent units of free runs that expired without a terminal
 * transition, such as a tab closed before review. Expiry is final (no
 * statement extends expires_at) and every live-run transition requires an
 * unexpired run, so these slots can never be spent. Rows another transaction
 * holds are skipped, never awaited. Units go to each run's creation day, as
 * for any release without a claim identity. A failure here never blocks the
 * caller's own claim. Resolves to the shared units returned.
 */
async function releaseExpiredFreeRuns(client: PoolClient) {
  return withSavepoint(
    client,
    "orbsie_expired_free_runs",
    async () => {
      const expired = await client.query<
        Pick<
          LedgerRow,
          "run_id" | "phase" | "recovered_from_run_id" | "created_at"
        > & { remaining_review_slots: number | string }
      >(
        `SELECT run_id,phase,remaining_review_slots,recovered_from_run_id,created_at
          FROM orbsie_authoring_runs
          WHERE provider='free' AND remaining_review_slots > 0
            AND expires_at <= statement_timestamp()
            AND expires_at > statement_timestamp() - interval '1 day'
          ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED`,
        [EXPIRED_FREE_RUN_RELEASE_LIMIT],
      );
      // Claim days never decrease with creation time, so releasing in that
      // order locks the shared buckets in sorted key order, all at or before
      // the day of the claim that follows.
      const runs = expired.rows
        .map((row) => ({
          ...row,
          remaining_review_slots: Number(row.remaining_review_slots),
        }))
        .sort(
          (a, b) =>
            new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
        );
      let returned = 0;
      for (const run of runs)
        returned += (await releaseFreeRunReservation(client, run))
          .sharedUnitsReturned;
      return returned;
    },
    (error) => {
      warnUnreturnedFreeUnits(null, error);
      return 0;
    },
  );
}

/**
 * Return expired free reservations outside an admission. The editor stops
 * sending free prompts once the shared pool looks full, so no admission would
 * release them then: free routes call this when only the pool is empty, and
 * check the allowance again if units came back. Never throws.
 */
export async function releaseExpiredFreeAuthoringRuns() {
  try {
    return await withDatabaseTransaction(releaseExpiredFreeRuns, {
      acquireTimeoutMs: 2000,
      lockTimeoutMs: 2000,
      statementTimeoutMs: 5000,
    });
  } catch (error) {
    warnUnreturnedFreeUnits(null, error);
    return 0;
  }
}

/**
 * The refund for a free run whose reservation is being released: its unspent
 * shared units, plus the prompt and initial unit for a refundable failure.
 */
async function settleTerminalFreeRun(
  client: PoolClient,
  row: Pick<
    LedgerRow,
    "phase" | "remaining_review_slots" | "recovered_from_run_id" | "created_at"
  >,
  claim: Pick<
    FailAuthoringRunInput,
    "trialIdentity" | "providerFailedBeforeOutput"
  > = {},
) {
  const unused = unusedReservedUnits(row);
  const identity = claim.trialIdentity;
  if (!identity) {
    const day = claimDay(row.created_at);
    const released =
      day && unused
        ? await refundTrialUnitsInTransaction(client, {
            global: { key: `global:${day}`, units: unused },
          })
        : undefined;
    return {
      promptRefunded: false,
      sharedUnitsReturned: released?.globalUnits ?? 0,
    };
  }
  // Only an initial phase that never completed can have failed before any
  // scene reached the visitor. Its claim identity names the exact buckets.
  const refundPrompt =
    claim.providerFailedBeforeOutput === true && row.phase === "active";
  const global = identity.buckets.find(({ key }) => key.startsWith("global:"));
  const units = (refundPrompt ? 1 : 0) + unused;
  const promptKeys = refundPrompt
    ? identity.buckets
        .filter(({ key }) => !key.startsWith("global:"))
        .map(({ key }) => key)
    : [];
  if (!promptKeys.length && !(global && units))
    return { promptRefunded: false, sharedUnitsReturned: 0 };
  const refunded = await refundTrialUnitsInTransaction(client, {
    promptKeys,
    ...(global && units ? { global: { key: global.key, units } } : {}),
  });
  return {
    promptRefunded: refunded.promptRefunded,
    sharedUnitsReturned: refunded.globalUnits,
    ...(refunded.promptRefunded
      ? {
          trialRemaining: trialRemainingFromCounts(
            identity,
            refunded.counts,
            FREE_AUTHORING_GLOBAL_UNITS,
          ),
        }
      : {}),
  };
}

function assertIssueAuthoringRunInput(input: IssueAuthoringRunInput) {
  assertBinding(input);
  assertRevision(input.initialRevision, "Initial revision");
  assertDigest(input.initialSceneDigest, "Initial scene digest");
  if (input.provider === "free") {
    if (
      !input.trialIdentity?.identityHash ||
      input.trialIdentity.identityHash !== input.identityHash
    )
      throw new AuthoringRunLedgerError(
        "binding-mismatch",
        "Free authoring runs require the server trial identity.",
      );
  } else if (input.trialIdentity) {
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "A trial identity is only valid for a free run.",
    );
  }
}

export async function issueAuthoringRun(input: IssueAuthoringRunInput) {
  assertIssueAuthoringRunInput(input);
  const reviewProfile = input.reviewProfile ?? "standard";
  const runId = randomUUID();
  const phaseToken = randomUUID();
  const result = await withDatabaseTransaction(async (client) => {
    if (reviewProfile === "extended") {
      await client.query(
        `UPDATE orbsie_authoring_runs AS expired
          SET detached_review_job_id=NULL,detached_review_payload=NULL,detached_review_pending_save=false
          FROM (SELECT run_id FROM orbsie_authoring_runs
            WHERE detached_review_job_id IS NOT NULL AND expires_at <= statement_timestamp()
            ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED) AS batch
          WHERE expired.run_id=batch.run_id`,
        [EXPIRED_EXTENDED_REVIEW_CLEANUP_LIMIT],
      );
      await client.query(
        `DELETE FROM orbsie_extended_review_results AS expired
          USING (SELECT run_id,call_ordinal FROM orbsie_extended_review_results
            WHERE expires_at <= statement_timestamp()
            ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED) AS batch
          WHERE expired.run_id=batch.run_id AND expired.call_ordinal=batch.call_ordinal`,
        [EXPIRED_EXTENDED_REVIEW_CLEANUP_LIMIT],
      );
    }
    // Release abandoned reservations first, so this claim can use them and
    // the run rows are locked before any trial bucket.
    if (input.provider === "free") await releaseExpiredFreeRuns(client);
    const trialRemaining =
      input.provider === "free"
        ? await claimTrialInTransaction(
            client,
            input.trialIdentity!,
            FREE_AUTHORING_GLOBAL_UNITS,
          )
        : null;
    const inserted = await client.query<{ expires_at: Date }>(
      "INSERT INTO orbsie_authoring_runs (run_id,identity_hash,project_id,provider,model,effort,request_fingerprint,initial_revision,initial_scene_digest,phase,remaining_review_slots,phase_token_hash,phase_token_expires_at,expires_at,review_profile) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active',$10,$11,clock_timestamp()+$12 * interval '1 minute',clock_timestamp()+$12 * interval '1 minute',$13) RETURNING expires_at",
      [
        runId,
        input.identityHash,
        input.projectId,
        input.provider,
        input.model,
        input.effort ?? null,
        input.requestFingerprint,
        input.initialRevision,
        input.initialSceneDigest,
        AUTHORING_RUN_REVIEW_SLOTS_BY_PROFILE[reviewProfile],
        tokenHash(phaseToken),
        AUTHORING_RUN_TTL_MS / 60_000,
        reviewProfile,
      ],
    );
    if (inserted.rowCount !== 1)
      throw new AuthoringRunLedgerError(
        "phase-conflict",
        "Authoring run could not be admitted.",
      );
    return { trialRemaining, expiresAt: inserted.rows[0].expires_at };
  });
  return {
    runId,
    phaseToken,
    trialRemaining: result.trialRemaining,
    expiresAt: result.expiresAt,
  };
}

/** Issue a completed review run for a scene that already exists in storage. */
export async function issueReviewOnlyAuthoringRun(
  input: IssueReviewOnlyAuthoringRunInput,
) {
  assertIssueAuthoringRunInput(input);
  if (input.reviewProfile === "extended")
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Extended authoring runs must resume in place.",
    );
  assertRunId(input.priorRunId);
  const runId = randomUUID();
  let result: { trialRemaining: number | null; expiresAt: Date };
  try {
    result = await withDatabaseTransaction(async (client) => {
      // Recovery callers validate the saved-scene binding. Fence the parent
      // profile here as well, even when the caller requests a standard child.
      const parent = await client.query(
        "SELECT run_id FROM orbsie_authoring_runs WHERE run_id=$1 AND review_profile='extended' FOR UPDATE",
        [input.priorRunId],
      );
      if (parent.rows.length > 0)
        throw new AuthoringRunLedgerError(
          "binding-mismatch",
          "Extended authoring runs must resume in place.",
        );
      if (input.reclaimStaleReview) {
        const stale = await client.query<
          Pick<
            LedgerRow,
            "phase" | "provider" | "recovered_from_run_id" | "created_at"
          > & { remaining_review_slots: number | string }
        >(
          "SELECT phase,provider,remaining_review_slots,recovered_from_run_id,created_at FROM orbsie_authoring_runs WHERE run_id=$1 FOR UPDATE",
          [input.priorRunId],
        );
        const reclaimed = await client.query(
          `UPDATE orbsie_authoring_runs
            SET phase='failed',failed_at=clock_timestamp(),phase_token_hash=NULL,phase_token_expires_at=NULL,updated_at=clock_timestamp()
            WHERE run_id=$1 AND review_profile='standard' AND phase IN ('reviewing','final-review')
              AND updated_at + CASE WHEN model=$2 THEN $4::integer ELSE $3::integer END * interval '1 second' <= clock_timestamp()`,
          [
            input.priorRunId,
            DEEPSEEK_FLASH_1017_MODEL,
            EXTENDED_REVIEW_LEASE_SECONDS,
            DEEPSEEK_EXTENDED_REVIEW_LEASE_SECONDS,
          ],
        );
        if (reclaimed.rowCount !== 1)
          throw new AuthoringRunLedgerError(
            "phase-conflict",
            "The stale authoring review changed before recovery.",
          );
        // Fenced by the one-row reclaim. This request's identity may carry a
        // later day than the stale claim, so the claim day comes from the
        // row. Releasing before the new claim keeps bucket locks sorted.
        const prior = stale.rows[0];
        if (prior?.provider === "free")
          await releaseFreeRunReservation(client, {
            run_id: input.priorRunId,
            phase: prior.phase,
            remaining_review_slots: Number(prior.remaining_review_slots),
            recovered_from_run_id: prior.recovered_from_run_id,
            created_at: prior.created_at,
          });
      }
      const trialRemaining =
        input.provider === "free"
          ? await claimTrialInTransaction(client, input.trialIdentity!, 1)
          : null;
      const inserted = await client.query<{ expires_at: Date }>(
        "INSERT INTO orbsie_authoring_runs (run_id,identity_hash,project_id,provider,model,effort,request_fingerprint,initial_revision,initial_scene_digest,phase,remaining_review_slots,completed_revision,completed_scene_digest,recovered_from_run_id,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'completed',$10,$8,$9,$11,clock_timestamp()+$12 * interval '1 minute') RETURNING expires_at",
        [
          runId,
          input.identityHash,
          input.projectId,
          input.provider,
          input.model,
          input.effort ?? null,
          input.requestFingerprint,
          input.initialRevision,
          input.initialSceneDigest,
          AUTHORING_RUN_REVIEW_SLOTS,
          input.priorRunId,
          AUTHORING_RUN_TTL_MS / 60_000,
        ],
      );
      if (inserted.rowCount !== 1)
        throw new AuthoringRunLedgerError(
          "phase-conflict",
          "Review-only authoring run could not be admitted.",
        );
      return { trialRemaining, expiresAt: inserted.rows[0].expires_at };
    });
  } catch (error) {
    if (isRecoveredRunConflict(error))
      throw new AuthoringRunLedgerError(
        "phase-conflict",
        "Review-only authoring run was already recovered.",
      );
    throw error;
  }
  return {
    runId,
    trialRemaining: result.trialRemaining,
    expiresAt: result.expiresAt,
  };
}

/** Spend a reserved call while the initial authoring phase still owns the run. */
export async function claimInitialContinuation(
  input: AuthoringRunBinding & {
    runId: string;
    phaseToken: string;
    signal?: AbortSignal;
  },
): Promise<false | { remainingReviewCalls: number }> {
  assertBinding(input);
  assertRunId(input.runId);
  assertPrivateToken(input.phaseToken);
  input.signal?.throwIfAborted();

  const claim = await withDatabaseTransaction(
    async (client) => {
      const row = await lockedRun(client, input.runId);
      input.signal?.throwIfAborted();
      assertSameBinding(row, input);
      assertPhaseToken(row, input.phaseToken);
      const reserved =
        AUTHORING_RUN_REVIEW_SLOTS_BY_PROFILE[row.review_profile];
      // A legacy initial repair already reduced this balance under the same lock.
      const minimumRemaining = Math.max(
        1,
        reserved - MAX_INITIAL_CONTINUATIONS,
      );
      if (
        row.phase !== "active" ||
        row.remaining_review_slots <= minimumRemaining
      )
        return false as const;

      const updated = await client.query<{ remaining_review_slots: number }>(
        `UPDATE orbsie_authoring_runs SET remaining_review_slots=remaining_review_slots-1,
          updated_at=clock_timestamp()
          WHERE run_id=$1 AND phase='active' AND remaining_review_slots=$2
            AND expires_at > clock_timestamp() AND phase_token_expires_at > clock_timestamp()
          RETURNING remaining_review_slots`,
        [input.runId, row.remaining_review_slots],
      );
      return updated.rowCount === 1
        ? { remainingReviewCalls: updated.rows[0].remaining_review_slots }
        : (false as const);
    },
    { ...REVIEW_TRANSACTION_OPTIONS, signal: input.signal },
  );
  input.signal?.throwIfAborted();
  return claim;
}

/** An Extended run may spend one of its remaining calls repairing its initial draft. */
export async function claimExtendedInitialRepair(
  input: AuthoringRunBinding & {
    runId: string;
    phaseToken: string;
    signal?: AbortSignal;
  },
) {
  assertBinding(input);
  assertRunId(input.runId);
  assertPrivateToken(input.phaseToken);
  if (input.reviewProfile !== "extended")
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Extended profile is required.",
    );
  return withDatabaseTransaction(
    async (client) => {
      input.signal?.throwIfAborted();
      const row = await lockedRun(client, input.runId);
      assertSameBinding(row, input);
      assertPhaseToken(row, input.phaseToken);
      if (
        row.phase !== "active" ||
        row.remaining_review_slots !== EXTENDED_AUTHORING_RUN_REVIEW_SLOTS
      )
        return false;
      const result = await client.query(
        `UPDATE orbsie_authoring_runs SET remaining_review_slots=remaining_review_slots-1,
        updated_at=clock_timestamp()
        WHERE run_id=$1 AND phase='active' AND expires_at > clock_timestamp()`,
        [input.runId],
      );
      return result.rowCount === 1;
    },
    { ...REVIEW_TRANSACTION_OPTIONS, signal: input.signal },
  );
}

export async function completeInitialAuthoringRun(
  input: CompleteInitialAuthoringRunInput,
) {
  assertBinding(input);
  assertRunId(input.runId);
  assertPrivateToken(input.phaseToken);
  assertRevision(input.revision, "Completed revision");
  assertDigest(input.sceneBindingDigest, "Scene binding digest");
  const next = input.nextDetachedReview;
  if (next) {
    assertDetachedJobId(next.jobId);
    if (
      input.reviewProfile !== "extended" ||
      input.provider !== "openrouter" ||
      !next.payload ||
      Buffer.byteLength(next.payload) > MAX_DETACHED_REVIEW_PAYLOAD_BYTES
    )
      throw new AuthoringRunLedgerError(
        "invalid-input",
        "The initial detached review checkpoint is invalid.",
      );
  }
  return withDatabaseTransaction(
    async (client) => {
      if (input.signal?.aborted)
        throw input.signal.reason ?? Error("Generation cancelled.");
      const row = await lockedRun(client, input.runId);
      if (input.signal?.aborted)
        throw input.signal.reason ?? Error("Generation cancelled.");
      assertSameBinding(row, input);
      assertPhaseToken(row, input.phaseToken);
      if (row.phase !== "active")
        throw new AuthoringRunLedgerError(
          "phase-conflict",
          "The initial authoring phase is no longer active.",
        );
      if (input.revision < row.initial_revision)
        throw new AuthoringRunLedgerError(
          "revision-mismatch",
          "The completed revision moved backwards.",
        );
      if (input.signal?.aborted)
        throw input.signal.reason ?? Error("Generation cancelled.");
      const updated = await client.query(
        `UPDATE orbsie_authoring_runs SET phase='completed',completed_revision=$2,completed_scene_digest=$3,
          extended_checkpoint_revision=CASE WHEN review_profile='extended' THEN $2::bigint END,
          extended_checkpoint_digest=CASE WHEN review_profile='extended' THEN $3::text END,
          detached_review_job_id=$4,detached_review_payload=$5,
          detached_review_pending_save=($4::uuid IS NOT NULL),
          updated_at=clock_timestamp() WHERE run_id=$1 AND phase='active' AND expires_at > clock_timestamp()`,
        [
          input.runId,
          input.revision,
          input.sceneBindingDigest,
          next?.jobId ?? null,
          next?.payload ?? null,
        ],
      );
      if (updated.rowCount !== 1)
        throw new AuthoringRunLedgerError(
          "phase-conflict",
          "The initial authoring phase changed before completion.",
        );
      return {
        runId: input.runId,
        phase: "completed" as const,
        revision: input.revision,
      };
    },
    {
      signal: input.signal,
      acquireTimeoutMs: 5000,
      lockTimeoutMs: 5000,
      statementTimeoutMs: 10000,
    },
  );
}

/** Release the initial queue job only when the editor has saved its recovery checkpoint. */
export async function confirmInitialDetachedReview(input: {
  runId: string;
  identityHash: string;
  projectId: string;
  revision: number;
  digest: string;
  signal: AbortSignal;
}) {
  assertRunId(input.runId);
  assertDigest(input.identityHash, "Authoring owner digest");
  assertRevision(input.revision, "Saved scene revision");
  assertDigest(input.digest, "Saved scene binding digest");
  const result = await withDatabaseTransaction(
    (client) =>
      client.query(
        `UPDATE orbsie_authoring_runs SET detached_review_pending_save=false,updated_at=clock_timestamp()
        WHERE run_id=$1 AND identity_hash=$2 AND project_id=$3 AND completed_revision=$4
        AND completed_scene_digest=$5 AND extended_checkpoint_revision=$4 AND extended_checkpoint_digest=$5
        AND detached_review_pending_save AND detached_review_job_id IS NOT NULL AND phase='completed'
        AND expires_at > clock_timestamp() AND updated_at+$6 * interval '1 second' > clock_timestamp()`,
        [
          input.runId,
          input.identityHash,
          input.projectId,
          input.revision,
          input.digest,
          INITIAL_REVIEW_SAVE_WINDOW_SECONDS,
        ],
      ),
    { ...REVIEW_TRANSACTION_OPTIONS, signal: input.signal },
  );
  return result.rowCount === 1;
}

/** Keep detached continuations reachable from the original saved checkpoint. */
export async function hasReplayableExtendedReview(
  input: AuthoringRunBinding & {
    runId: string;
    revision: number;
    sceneBindingDigest: string;
    signal: AbortSignal;
  },
) {
  assertBinding(input);
  assertRunId(input.runId);
  assertRevision(input.revision, "Completed review revision");
  assertDigest(
    input.sceneBindingDigest,
    "Completed review scene binding digest",
  );
  if (input.reviewProfile !== "extended") return false;
  return withDatabaseTransaction(
    async (client) => {
      input.signal.throwIfAborted();
      const row = await lockedRun(client, input.runId);
      input.signal.throwIfAborted();
      assertSameBinding(row, input);
      if (
        row.phase !== "completed" ||
        row.remaining_review_slots < 1 ||
        row.completed_revision !== input.revision ||
        row.completed_scene_digest !== input.sceneBindingDigest ||
        row.extended_checkpoint_revision === null ||
        row.extended_checkpoint_digest === null
      )
        return false;
      const replay = await readExtendedReviewReplay(
        client,
        row,
        row.extended_checkpoint_revision,
        row.extended_checkpoint_digest,
      );
      return Boolean(replay?.length);
    },
    { ...REVIEW_TRANSACTION_OPTIONS, signal: input.signal },
  );
}

/** Recover an Extended review without reissuing the run or its spent calls. */
export async function resumeExtendedAuthoringRun(
  input: ResumeExtendedAuthoringRunInput,
) {
  assertBinding(input);
  if (input.reviewProfile !== "extended")
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Extended profile is required.",
    );
  assertRunId(input.runId);
  assertRevision(input.checkpointRevision, "Extended checkpoint revision");
  assertDigest(input.checkpointDigest, "Extended checkpoint digest");
  return withDatabaseTransaction(
    async (client) => {
      const row = await lockedRun(client, input.runId);
      if (input.signal?.aborted) throw cancellationReason(input.signal);
      assertSameBinding(row, input);
      if (
        row.extended_checkpoint_revision !== input.checkpointRevision ||
        row.extended_checkpoint_digest !== input.checkpointDigest
      )
        throw new AuthoringRunLedgerError(
          "binding-mismatch",
          "Extended build checkpoint does not match.",
        );
      const reviewing = extendedReviewInFlight(row);
      if (
        (reviewing && !row.extended_review_stale) ||
        (row.detached_review_job_id && input.replayMode !== "restart")
      )
        throw new AuthoringRunLedgerError(
          "review-in-progress",
          "A review is still running.",
        );

      const replay =
        input.replayMode === "restore" || input.replayMode === "inspect"
          ? await readExtendedReviewReplay(
              client,
              row,
              input.checkpointRevision,
              input.checkpointDigest,
            )
          : undefined;
      const recovered = {
        runId: row.run_id,
        remainingCalls: row.remaining_review_slots,
        expiresAt: new Date(row.expires_at).getTime(),
        ...(replay ? { replay } : {}),
      };
      if (input.replayMode === "inspect") {
        if (row.phase === "finalized" && replay) return recovered;
        throw new AuthoringRunLedgerError(
          "phase-conflict",
          "A finished extended review is unavailable.",
        );
      }
      if (
        replay &&
        (row.phase === "finalized" ||
          (row.phase === "completed" && row.remaining_review_slots === 0))
      )
        return recovered;
      if (
        row.remaining_review_slots <= 0 ||
        (row.phase !== "completed" && row.phase !== "failed" && !reviewing)
      )
        throw new AuthoringRunLedgerError(
          "phase-conflict",
          "The extended build has no recoverable review phase.",
        );

      if (!replay)
        await client.query(
          "DELETE FROM orbsie_extended_review_results WHERE run_id=$1",
          [row.run_id],
        );
      const updated = await client.query(
        `UPDATE orbsie_authoring_runs SET phase='completed',
          completed_revision=CASE WHEN $2 THEN completed_revision ELSE extended_checkpoint_revision END,
          completed_scene_digest=CASE WHEN $2 THEN completed_scene_digest ELSE extended_checkpoint_digest END,
          phase_token_hash=NULL,phase_token_expires_at=NULL,extended_review_lease_until=NULL,
          detached_review_job_id=NULL,detached_review_payload=NULL,detached_review_pending_save=false,
          failed_at=NULL,updated_at=clock_timestamp()
          WHERE run_id=$1 AND expires_at > clock_timestamp()`,
        [input.runId, Boolean(replay)],
      );
      if (updated.rowCount !== 1)
        throw new AuthoringRunLedgerError(
          "expired",
          "Authoring run has expired.",
        );
      return recovered;
    },
    { ...REVIEW_TRANSACTION_OPTIONS, signal: input.signal },
  );
}

export async function failAuthoringRun(
  input: FailAuthoringRunInput,
): Promise<AuthoringRunFailure> {
  assertBinding(input);
  assertRunId(input.runId);
  assertPrivateToken(input.phaseToken);
  if (
    input.trialIdentity &&
    input.trialIdentity.identityHash !== input.identityHash
  )
    throw new AuthoringRunLedgerError(
      "binding-mismatch",
      "The trial identity does not own this authoring run.",
    );
  return withDatabaseTransaction(
    async (client) => {
      const row = await lockedRun(client, input.runId);
      assertSameBinding(row, input);
      assertPhaseToken(row, input.phaseToken);
      if (
        !["active", "reviewing", "final-review", "finalized"].includes(
          row.phase,
        ) &&
        !(row.phase === "completed" && row.remaining_review_slots > 0)
      )
        throw new AuthoringRunLedgerError(
          "phase-conflict",
          "The authoring phase cannot be failed now.",
        );
      const updated = await client.query(
        `UPDATE orbsie_authoring_runs SET phase='failed',failed_at=clock_timestamp(),
          phase_token_hash=NULL,phase_token_expires_at=NULL,extended_review_lease_until=NULL,
          detached_review_job_id=NULL,detached_review_payload=NULL,detached_review_pending_save=false,updated_at=clock_timestamp()
          WHERE run_id=$1 AND phase=$2 AND expires_at > clock_timestamp()`,
        [input.runId, row.phase],
      );
      if (updated.rowCount !== 1)
        throw new AuthoringRunLedgerError(
          "phase-conflict",
          "Authoring phase changed before failure.",
        );
      // The one-row transition above fences the release to once per run.
      const settlement =
        row.provider === "free"
          ? await releaseFreeRunReservation(client, row, input)
          : NO_FREE_SETTLEMENT;
      return { runId: input.runId, phase: "failed" as const, ...settlement };
    },
    {
      acquireTimeoutMs: 5000,
      lockTimeoutMs: 5000,
      statementTimeoutMs: 10000,
    },
  );
}

/** Check the private lease before and during a detached provider call. */
export async function extendedReviewLeaseActive(
  runId: string,
  phaseToken: string,
) {
  assertRunId(runId);
  assertPrivateToken(phaseToken);
  const result = await databaseQuery(
    `SELECT 1 FROM orbsie_authoring_runs WHERE run_id=$1
      AND review_profile='extended' AND phase IN ('reviewing','final-review')
      AND phase_token_hash=$2 AND phase_token_expires_at > clock_timestamp()
      AND expires_at > clock_timestamp()`,
    [runId, tokenHash(phaseToken)],
  );
  return result.rowCount === 1;
}

/** Explicit Stop seals this run and fences any in-flight review result. */
export async function stopExtendedAuthoringRun(
  runId: string,
  identityHash: string,
) {
  assertRunId(runId);
  await stopExtendedRuns(identityHash, runId);
}

/** Disconnect fences every live Extended OpenRouter run for this owner. */
export async function stopExtendedOpenRouterRuns(identityHash: string) {
  await stopExtendedRuns(identityHash);
}

async function stopExtendedRuns(identityHash: string, runId?: string) {
  assertDigest(identityHash, "Authoring owner digest");
  await withDatabaseTransaction(
    (client) =>
      client.query(
        `UPDATE orbsie_authoring_runs SET phase='failed',remaining_review_slots=0,
        failed_at=clock_timestamp(),phase_token_hash=NULL,phase_token_expires_at=NULL,
        extended_review_lease_until=NULL,detached_review_job_id=NULL,detached_review_payload=NULL,detached_review_pending_save=false,
        updated_at=clock_timestamp()
        WHERE identity_hash=$1 AND review_profile='extended'
        AND (run_id=$2 OR ($2::uuid IS NULL AND provider='openrouter'))
        AND (phase <> 'failed' OR remaining_review_slots > 0 OR detached_review_job_id IS NOT NULL)
        AND phase <> 'finalized' AND expires_at > clock_timestamp()`,
        [identityHash, runId ?? null],
      ),
    REVIEW_TRANSACTION_OPTIONS,
  );
}

async function clearDetachedReviewCheckpoint(
  client: PoolClient,
  runId: string,
  jobId: string,
) {
  await client.query(
    `UPDATE orbsie_authoring_runs SET detached_review_job_id=NULL,detached_review_payload=NULL,detached_review_pending_save=false
      WHERE run_id=$1 AND detached_review_job_id=$2`,
    [runId, jobId],
  );
}

/** Resolve a queue wake against the ledger before spending another review slot. */
export async function readDetachedAuthoringJob(
  runId: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<DetachedAuthoringJob> {
  if (!UUID.test(runId) || !UUID.test(jobId)) return { kind: "finished" };
  return withDatabaseTransaction(
    async (client) => {
      let row: LedgerRow;
      try {
        row = await lockedRun(client, runId);
      } catch (error) {
        if (!(error instanceof AuthoringRunLedgerError)) throw error;
        if (error.code === "not-found") return { kind: "finished" };
        if (error.code !== "expired" && error.code !== "invalid-input")
          throw error;
        await clearDetachedReviewCheckpoint(client, runId, jobId);
        return { kind: "finished" };
      }
      signal?.throwIfAborted();
      if (row.provider !== "openrouter" || row.review_profile !== "extended")
        return { kind: "finished" };

      const reviewing = extendedReviewInFlight(row);
      if (row.detached_review_job_id !== jobId.toLowerCase()) {
        // The first wake can arrive before the first archive commits a job ID.
        return !row.detached_review_job_id &&
          (row.phase === "reviewing" || row.phase === "active") &&
          row.token_live &&
          !row.extended_review_stale
          ? { kind: "waiting" }
          : { kind: "finished" };
      }
      if (reviewing && !row.extended_review_stale) return { kind: "waiting" };
      if (row.detached_review_pending_save) {
        if (!row.detached_review_save_due) return { kind: "waiting" };
        await clearDetachedReviewCheckpoint(client, runId, jobId);
        return { kind: "finished" };
      }

      if (reviewing) {
        // Admission already spent the slot. Keep its input checkpoint, and
        // revoke the old token before another wake can claim the next slot.
        const reclaimed = await client.query(
          `UPDATE orbsie_authoring_runs SET phase='completed',
            phase_token_hash=NULL,phase_token_expires_at=NULL,extended_review_lease_until=NULL,
            detached_review_job_id=CASE WHEN remaining_review_slots > 0 THEN detached_review_job_id END,
            detached_review_payload=CASE WHEN remaining_review_slots > 0 THEN detached_review_payload END,
            updated_at=clock_timestamp()
            WHERE run_id=$1 AND expires_at > clock_timestamp()`,
          [runId],
        );
        if (reclaimed.rowCount !== 1 || row.remaining_review_slots === 0)
          return { kind: "finished" };
      }
      if (
        row.remaining_review_slots < 1 ||
        row.completed_revision === null ||
        !row.completed_scene_digest ||
        (!reviewing && row.phase !== "completed")
      ) {
        await clearDetachedReviewCheckpoint(client, runId, jobId);
        return { kind: "finished" };
      }

      const { rows } = await client.query<{ payload: string }>(
        `SELECT run.detached_review_payload AS payload
          FROM orbsie_authoring_runs AS run
          LEFT JOIN LATERAL (
            SELECT after_revision,after_digest,expires_at
            FROM orbsie_extended_review_results
            WHERE run_id=run.run_id ORDER BY call_ordinal DESC LIMIT 1
          ) AS archive ON true
          WHERE run.run_id=$1 AND (
            (archive.after_revision=run.completed_revision AND archive.after_digest=run.completed_scene_digest
              AND archive.expires_at > clock_timestamp())
            OR (archive.after_revision IS NULL AND $2::boolean))
            AND run.expires_at > clock_timestamp()`,
        [runId, atInitialReviewCheckpoint(row)],
      );
      if (!rows[0]?.payload) {
        await clearDetachedReviewCheckpoint(client, runId, jobId);
        return { kind: "finished" };
      }
      return {
        kind: "ready",
        payload: rows[0].payload,
        binding: {
          identityHash: row.identity_hash,
          projectId: row.project_id,
          provider: "openrouter",
          model: row.model,
          ...(row.effort === null ? {} : { effort: row.effort }),
          requestFingerprint: row.request_fingerprint,
          reviewProfile: "extended",
        },
        remainingReviewSlots: row.remaining_review_slots,
        revision: row.completed_revision,
        digest: row.completed_scene_digest,
        expiresAt: new Date(row.expires_at).getTime(),
      };
    },
    { ...REVIEW_TRANSACTION_OPTIONS, signal },
  );
}

/** Drop an unusable ready job while keeping its archived result for recovery. */
export async function abandonDetachedAuthoringJob(
  head: DetachedAuthoringJobHead,
  signal?: AbortSignal,
) {
  assertRunId(head.runId);
  assertDetachedJobId(head.jobId);
  assertRevision(head.revision, "Detached review revision");
  assertDigest(head.digest, "Detached review digest");
  assertDetachedReviewSlots(head.remainingReviewSlots);
  const result = await withDatabaseTransaction(
    (client) =>
      client.query(
        `UPDATE orbsie_authoring_runs SET detached_review_job_id=NULL,detached_review_payload=NULL,detached_review_pending_save=false,
          updated_at=clock_timestamp()
          WHERE run_id=$1 AND detached_review_job_id=$2 AND phase='completed'
          AND completed_revision=$3 AND completed_scene_digest=$4
          AND remaining_review_slots=$5 AND expires_at > clock_timestamp()`,
        [
          head.runId,
          head.jobId,
          head.revision,
          head.digest,
          head.remainingReviewSlots,
        ],
      ),
    { ...REVIEW_TRANSACTION_OPTIONS, signal },
  );
  return result.rowCount === 1;
}

export async function admitAuthoringReview(input: AdmitAuthoringReviewInput) {
  assertBinding(input);
  assertRunId(input.runId);
  if (input.reviewPhase !== "review" && input.reviewPhase !== "final-review")
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Review phase is invalid.",
    );
  assertRevision(input.expectedRevision, "Expected revision");
  assertDigest(
    input.expectedSceneBindingDigest,
    "Expected scene binding digest",
  );
  if (
    input.detachedJobId !== undefined ||
    input.expectedRemainingReviewSlots !== undefined
  ) {
    if (
      input.detachedJobId === undefined ||
      input.expectedRemainingReviewSlots === undefined ||
      input.reviewProfile !== "extended" ||
      input.provider !== "openrouter"
    )
      throw new AuthoringRunLedgerError(
        "invalid-input",
        "Detached review admission requires its OpenRouter Extended job and budget.",
      );
    assertDetachedJobId(input.detachedJobId);
    assertDetachedReviewSlots(input.expectedRemainingReviewSlots);
  }
  const detachedJobId = input.detachedJobId?.toLowerCase();
  const phaseToken = randomUUID();
  let cancellationCleanupAttempted = false;
  try {
    const result = await withDatabaseTransaction(
      async (client) => {
        if (input.signal?.aborted) throw cancellationReason(input.signal);
        const row = await lockedRun(client, input.runId);
        if (input.signal?.aborted) throw cancellationReason(input.signal);
        assertSameBinding(row, input);
        if (
          detachedJobId === undefined &&
          row.review_profile === "extended" &&
          row.provider === "openrouter" &&
          row.phase === "finalized" &&
          row.extended_checkpoint_revision === input.expectedRevision &&
          row.extended_checkpoint_digest === input.expectedSceneBindingDigest &&
          (await readExtendedReviewReplay(
            client,
            row,
            input.expectedRevision,
            input.expectedSceneBindingDigest,
          ))
        )
          throw new AuthoringRunLedgerError(
            "review-result-available",
            "A finished review is ready to restore.",
          );
        const foregroundClaimsInitialJob = Boolean(
          row.detached_review_job_id &&
          detachedJobId === undefined &&
          row.phase === "completed" &&
          atInitialReviewCheckpoint(row),
        );
        if (
          row.detached_review_job_id &&
          detachedJobId === undefined &&
          !foregroundClaimsInitialJob
        )
          throw new AuthoringRunLedgerError(
            "review-in-progress",
            "A review is still running.",
          );
        if (
          detachedJobId !== undefined &&
          (row.detached_review_job_id !== detachedJobId ||
            row.detached_review_pending_save ||
            row.remaining_review_slots !== input.expectedRemainingReviewSlots)
        )
          throw new AuthoringRunLedgerError(
            "phase-conflict",
            "The detached review checkpoint changed before admission.",
          );
        if (row.phase !== "completed")
          throw new AuthoringRunLedgerError(
            "phase-conflict",
            "The authoring run is already in a review phase or is terminal.",
          );
        if (row.completed_revision !== input.expectedRevision)
          throw new AuthoringRunLedgerError(
            "revision-mismatch",
            "Review revision is stale.",
          );
        if (row.completed_scene_digest !== input.expectedSceneBindingDigest)
          throw new AuthoringRunLedgerError(
            "binding-mismatch",
            "Review scene binding is stale.",
          );
        const expectedSlots = row.remaining_review_slots;
        const reviewSlotsAllowed =
          input.reviewPhase === "review"
            ? expectedSlots > 1
            : expectedSlots === 1;
        if (!reviewSlotsAllowed)
          throw new AuthoringRunLedgerError(
            "phase-conflict",
            "This review phase has already been consumed.",
          );
        const seenCandidateDigests =
          row.review_profile === "extended" && input.reviewPhase === "review"
            ? await readReviewCandidateDigests(client, input.runId)
            : undefined;
        const nextPhase =
          input.reviewPhase === "review" ? "reviewing" : "final-review";
        if (input.signal?.aborted) throw cancellationReason(input.signal);
        const updated = await client.query(
          `UPDATE orbsie_authoring_runs SET phase=$2,remaining_review_slots=remaining_review_slots-1,
            phase_token_hash=$3,phase_token_expires_at=LEAST(expires_at,clock_timestamp()+$5 * interval '1 minute'),
            extended_review_lease_until=CASE WHEN review_profile='extended'
              THEN clock_timestamp()+$6 * interval '1 second' END,
            detached_review_job_id=CASE WHEN NOT $7::boolean THEN detached_review_job_id END,
            detached_review_payload=CASE WHEN NOT $7::boolean THEN detached_review_payload END,
            detached_review_pending_save=CASE WHEN $7::boolean THEN false ELSE detached_review_pending_save END,
            updated_at=clock_timestamp()
            WHERE run_id=$1 AND phase='completed' AND remaining_review_slots=$4 AND expires_at > clock_timestamp()`,
          [
            input.runId,
            nextPhase,
            tokenHash(phaseToken),
            expectedSlots,
            AUTHORING_RUN_TTL_MS / 60_000,
            input.provider === "openrouter" &&
            isDeepSeekFlash1017(input.provider, input.model)
              ? DEEPSEEK_EXTENDED_REVIEW_LEASE_SECONDS
              : EXTENDED_REVIEW_LEASE_SECONDS,
            foregroundClaimsInitialJob,
          ],
        );
        if (updated.rowCount !== 1)
          throw new AuthoringRunLedgerError(
            "phase-conflict",
            "Review admission changed before commit.",
          );
        return {
          runId: input.runId,
          reviewPhase: input.reviewPhase,
          phaseToken,
          remainingReviewSlots: expectedSlots - 1,
          expiresAt: new Date(row.expires_at),
          seenCandidateDigests,
        };
      },
      { ...REVIEW_TRANSACTION_OPTIONS, signal: input.signal },
    );
    if (input.signal?.aborted && !cancellationCleanupAttempted) {
      cancellationCleanupAttempted = true;
      try {
        await failCancelledReview(
          input,
          input.runId,
          phaseToken,
          input.expectedRevision,
          input.expectedSceneBindingDigest,
        );
      } catch {
        // Preserve cancellation while the exact-token fence prevents stale
        // cleanup from touching a newer phase.
      }
      throw cancellationReason(input.signal);
    }
    return result;
  } catch (error) {
    if (input.signal?.aborted && !cancellationCleanupAttempted) {
      cancellationCleanupAttempted = true;
      try {
        await failCancelledReview(
          input,
          input.runId,
          phaseToken,
          input.expectedRevision,
          input.expectedSceneBindingDigest,
        );
      } catch {
        // The transaction may have rolled back, or a newer phase may already
        // own the token. Either outcome must preserve the original cancel.
      }
      throw cancellationReason(input.signal);
    }
    throw error;
  }
}

/** Complete one internal review phase before a later final admission. */
export async function completeAuthoringReview(
  input: CompleteAuthoringReviewInput,
) {
  assertBinding(input);
  assertRunId(input.runId);
  assertPrivateToken(input.phaseToken);
  if (input.reviewPhase !== "review" && input.reviewPhase !== "final-review")
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Review phase is invalid.",
    );
  if (typeof input.accepted !== "boolean")
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Review verdict is invalid.",
    );
  assertRevision(input.revision, "Review revision");
  assertDigest(input.sceneBindingDigest, "Review scene binding digest");
  if (input.candidateDigests) {
    assertDigest(input.candidateDigests.before, "Reviewed candidate digest");
    assertDigest(input.candidateDigests.after, "Proposed candidate digest");
  }
  const nextJob = input.nextDetachedReview;
  if (nextJob) {
    assertDetachedJobId(nextJob.jobId);
    if (
      typeof nextJob.payload !== "string" ||
      !nextJob.payload.length ||
      Buffer.byteLength(nextJob.payload) > MAX_DETACHED_REVIEW_PAYLOAD_BYTES ||
      nextJob.payload.includes("\0")
    )
      throw new AuthoringRunLedgerError(
        "invalid-input",
        "Detached review checkpoint is invalid.",
      );
  }
  const nextJobId = nextJob?.jobId.toLowerCase();
  let cancellationCleanupAttempted = false;
  try {
    const result = await withDatabaseTransaction(
      async (client) => {
        if (input.signal?.aborted) throw cancellationReason(input.signal);
        const row = await lockedRun(client, input.runId);
        if (input.signal?.aborted) throw cancellationReason(input.signal);
        assertSameBinding(row, input);
        assertPhaseToken(row, input.phaseToken);
        const expectedPhase =
          input.reviewPhase === "review" ? "reviewing" : "final-review";
        if (row.phase !== expectedPhase)
          throw new AuthoringRunLedgerError(
            "phase-conflict",
            "Review phase is no longer active.",
          );
        if (
          row.completed_revision !== null &&
          input.revision < row.completed_revision
        )
          throw new AuthoringRunLedgerError(
            "revision-mismatch",
            "Review revision moved backwards.",
          );
        const sameCompletedScene =
          input.revision === row.completed_revision &&
          input.sceneBindingDigest === row.completed_scene_digest;
        if (input.reviewPhase === "final-review" && !sameCompletedScene)
          throw new AuthoringRunLedgerError(
            "revision-mismatch",
            "The final review cannot mutate the reviewed scene.",
          );
        if (
          input.reviewPhase === "review" &&
          input.accepted &&
          !sameCompletedScene
        )
          throw new AuthoringRunLedgerError(
            "revision-mismatch",
            "An accepted review cannot mutate the reviewed scene.",
          );
        const stopped = input.response?.stopReason === "repeated-candidate";
        if (
          stopped &&
          (row.review_profile !== "extended" ||
            input.reviewPhase !== "review" ||
            input.accepted ||
            !sameCompletedScene ||
            !input.candidateDigests)
        )
          throw new AuthoringRunLedgerError(
            "invalid-input",
            "A repeated correction must keep the reviewed scene.",
          );
        if (
          stopped &&
          input.candidateDigests &&
          input.candidateDigests.before !== input.candidateDigests.after &&
          !(await readReviewCandidateDigests(client, input.runId)).includes(
            input.candidateDigests.after,
          )
        )
          throw new AuthoringRunLedgerError(
            "invalid-input",
            "The proposed scene does not repeat an archived candidate.",
          );
        const terminal =
          input.reviewPhase === "final-review" ||
          stopped ||
          (input.reviewPhase === "review" && input.accepted);
        const nextPhase = terminal ? "finalized" : "completed";
        const nextSlots = terminal ? 0 : row.remaining_review_slots;
        const response =
          row.review_profile === "extended" ? input.response : undefined;
        const serialized =
          response &&
          JSON.stringify({
            ...response,
            ...(input.candidateDigests
              ? { candidateDigests: input.candidateDigests }
              : {}),
          });
        const archive =
          serialized !== undefined &&
          Buffer.byteLength(serialized) <= MAX_EXTENDED_REVIEW_RESULT_BYTES;
        if (nextJobId !== undefined) {
          if (
            !archive ||
            terminal ||
            nextSlots < 1 ||
            row.provider !== "openrouter"
          )
            throw new AuthoringRunLedgerError(
              "invalid-input",
              "A detached review requires a nonterminal OpenRouter Extended archive.",
            );
          if (
            row.detached_review_job_id !== null &&
            row.detached_review_job_id !== nextJobId
          )
            throw new AuthoringRunLedgerError(
              "phase-conflict",
              "The detached review job cannot be replaced.",
            );
        }
        if (response && archive) {
          if (
            (response.review.verdict === "accept") !== input.accepted ||
            row.completed_revision === null ||
            row.completed_scene_digest === null
          )
            throw new AuthoringRunLedgerError(
              "invalid-input",
              "The review result cannot be archived.",
            );
          validateExtendedReviewResponse(
            response,
            input.reviewPhase,
            row.project_id,
            {
              revision: row.completed_revision,
              digest: row.completed_scene_digest,
            },
            { revision: input.revision, digest: input.sceneBindingDigest },
            nextSlots,
          );
          const ordinal =
            EXTENDED_AUTHORING_RUN_REVIEW_SLOTS - row.remaining_review_slots;
          await client.query(
            `INSERT INTO orbsie_extended_review_results
              (run_id,call_ordinal,review_phase,before_revision,before_digest,
               after_revision,after_digest,response,expires_at)
              SELECT run_id,$2,$3,completed_revision,completed_scene_digest,$4,$5,$6,expires_at
              FROM orbsie_authoring_runs WHERE run_id=$1`,
            [
              input.runId,
              ordinal,
              input.reviewPhase,
              input.revision,
              input.sceneBindingDigest,
              serialized,
            ],
          );
        }
        if (input.signal?.aborted) throw cancellationReason(input.signal);
        // A committed archive is the recovery record even if the HTTP reply
        // is lost. Clear its token so post-commit failure cannot undo it.
        const updated = await client.query(
          `UPDATE orbsie_authoring_runs SET phase=$2,remaining_review_slots=$3,
            completed_revision=$4,completed_scene_digest=$5,extended_review_lease_until=NULL,
            phase_token_hash=CASE WHEN $7 THEN NULL ELSE phase_token_hash END,
            phase_token_expires_at=CASE WHEN $7 THEN NULL ELSE phase_token_expires_at END,
            detached_review_job_id=$8,detached_review_payload=$9,detached_review_pending_save=false,
            updated_at=clock_timestamp() WHERE run_id=$1 AND phase=$6 AND expires_at > clock_timestamp()`,
          [
            input.runId,
            nextPhase,
            nextSlots,
            input.revision,
            input.sceneBindingDigest,
            expectedPhase,
            archive,
            nextJobId ?? null,
            nextJob?.payload ?? null,
          ],
        );
        if (updated.rowCount !== 1)
          throw new AuthoringRunLedgerError(
            "phase-conflict",
            "Review phase changed before completion.",
          );
        // A finalized free run returns the units its slots still reserved,
        // once, in this transaction. A finalized row must hold zero slots
        // (a schema CHECK), so the transition above already zeroed them.
        if (terminal && row.provider === "free")
          await releaseFreeRunReservation(client, row, {}, 0);
        return {
          runId: input.runId,
          phase: nextPhase as "completed" | "finalized",
        };
      },
      { ...REVIEW_TRANSACTION_OPTIONS, signal: input.signal },
    );
    if (input.signal?.aborted && !cancellationCleanupAttempted) {
      cancellationCleanupAttempted = true;
      try {
        await failCancelledReview(
          input,
          input.runId,
          input.phaseToken,
          input.revision,
          input.sceneBindingDigest,
        );
      } catch {
        // Preserve cancellation while the exact-token fence prevents stale
        // cleanup from touching a newer phase.
      }
      throw cancellationReason(input.signal);
    }
    return result;
  } catch (error) {
    if (input.signal?.aborted && !cancellationCleanupAttempted) {
      cancellationCleanupAttempted = true;
      try {
        await failCancelledReview(
          input,
          input.runId,
          input.phaseToken,
          input.revision,
          input.sceneBindingDigest,
        );
      } catch {
        // The update may have rolled back, or a newer phase may already own
        // the token. Either outcome must preserve the original cancel.
      }
      throw cancellationReason(input.signal);
    }
    throw error;
  }
}

export async function readAuthoringRun(runId: string) {
  assertRunId(runId);
  const result = await databaseQuery<RawLedgerRow>(
    `SELECT run_id,identity_hash,project_id,provider,model,effort,request_fingerprint,review_profile,initial_revision,initial_scene_digest,phase,remaining_review_slots,completed_revision,completed_scene_digest,expires_at,expires_at > clock_timestamp() AS live,
      (phase IN ('reviewing','final-review') AND updated_at + (CASE WHEN model=$2 THEN $4::integer ELSE $3::integer END) * interval '1 second' <= clock_timestamp()) AS stale_review
      FROM orbsie_authoring_runs WHERE run_id=$1`,
    [
      runId,
      DEEPSEEK_FLASH_1017_MODEL,
      EXTENDED_REVIEW_LEASE_SECONDS,
      DEEPSEEK_EXTENDED_REVIEW_LEASE_SECONDS,
    ],
  );
  const row = result.rows[0];
  if (!row)
    throw new AuthoringRunLedgerError(
      "not-found",
      "Authoring run was not found.",
    );
  const initialRevision = Number(row.initial_revision);
  const remainingReviewSlots = Number(row.remaining_review_slots);
  const completedRevision =
    row.completed_revision === null ? null : Number(row.completed_revision);
  if (
    !Number.isSafeInteger(initialRevision) ||
    !Number.isSafeInteger(remainingReviewSlots) ||
    (completedRevision !== null && !Number.isSafeInteger(completedRevision))
  )
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Authoring run revision is outside the supported range.",
    );
  return {
    runId: row.run_id,
    identityHash: row.identity_hash,
    projectId: row.project_id,
    provider: row.provider,
    model: row.model,
    effort: row.effort,
    requestFingerprint: row.request_fingerprint,
    reviewProfile: row.review_profile,
    initialRevision,
    initialSceneDigest: row.initial_scene_digest,
    phase: row.phase,
    remainingReviewSlots,
    completedRevision,
    completedSceneBindingDigest: row.completed_scene_digest,
    live: row.live,
    ...(row.stale_review ? { staleReview: true as const } : {}),
  };
}

/** Read the unique review-only child issued for a failed parent, if any. */
export async function readReviewOnlyAuthoringRunForParent(priorRunId: string) {
  assertRunId(priorRunId);
  const result = await databaseQuery<RawLedgerRow>(
    "SELECT run_id,identity_hash,project_id,provider,model,effort,request_fingerprint,review_profile,initial_revision,initial_scene_digest,phase,remaining_review_slots,completed_revision,completed_scene_digest,expires_at,expires_at > clock_timestamp() AS live FROM orbsie_authoring_runs WHERE recovered_from_run_id=$1",
    [priorRunId],
  );
  const row = result.rows[0];
  if (!row) return null;
  const initialRevision = Number(row.initial_revision);
  const remainingReviewSlots = Number(row.remaining_review_slots);
  const completedRevision =
    row.completed_revision === null ? null : Number(row.completed_revision);
  if (
    !Number.isSafeInteger(initialRevision) ||
    !Number.isSafeInteger(remainingReviewSlots) ||
    (completedRevision !== null && !Number.isSafeInteger(completedRevision))
  )
    throw new AuthoringRunLedgerError(
      "invalid-input",
      "Authoring run revision is outside the supported range.",
    );
  return {
    runId: row.run_id,
    identityHash: row.identity_hash,
    projectId: row.project_id,
    provider: row.provider,
    model: row.model,
    effort: row.effort,
    requestFingerprint: row.request_fingerprint,
    reviewProfile: row.review_profile,
    initialRevision,
    initialSceneDigest: row.initial_scene_digest,
    phase: row.phase,
    remainingReviewSlots,
    completedRevision,
    completedSceneBindingDigest: row.completed_scene_digest,
    live: row.live,
  };
}

async function databaseQuery<T extends QueryResultRow>(
  text: string,
  values: unknown[],
) {
  // Keep metadata reads outside the transaction helper so they never hold a
  // row lock. All mutations above use the shared transaction primitive.
  return database().query<T>(text, values);
}
