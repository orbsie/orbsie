import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { readFile } from "node:fs/promises";
import type { AuthoringReviewResponse } from "../src/lib/authoring-review-response";

const state = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("../src/lib/server/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/server/auth")>()),
  database: state.database,
}));

import {
  abandonDetachedAuthoringJob,
  admitAuthoringReview,
  AuthoringRunLedgerError,
  completeAuthoringReview,
  completeInitialAuthoringRun,
  claimExtendedInitialRepair,
  claimInitialContinuation,
  extendedReviewLeaseActive,
  failAuthoringRun,
  FREE_AUTHORING_GLOBAL_UNITS,
  issueAuthoringRun,
  issueReviewOnlyAuthoringRun,
  readAuthoringRun,
  readDetachedAuthoringJob,
  readReviewOnlyAuthoringRunForParent,
  releaseExpiredFreeAuthoringRuns,
  resumeExtendedAuthoringRun,
  stopExtendedAuthoringRun,
  stopExtendedOpenRouterRuns,
} from "../src/lib/server/authoring-run-ledger";
import { TrialExhausted, trialRemaining } from "../src/lib/server/trial";

const url = process.env.ORBSIE_LEDGER_TEST_DATABASE_URL;
const pool = url ? new Pool({ connectionString: url, max: 8 }) : null;
const run = it.runIf(process.env.RUN_AUTHORING_LEDGER_DATABASE_TEST === "1");

function identity(prefix: string, globalLimit = 12) {
  const identityHash = "a".repeat(64);
  return {
    identityHash,
    cookie: "synthetic",
    buckets: [
      { key: `${prefix}:visitor`, limit: 3 },
      { key: `${prefix}:network`, limit: 3 },
      { key: `global:${prefix}`, limit: globalLimit },
    ],
  };
}

function binding(trialIdentity: ReturnType<typeof identity>) {
  return {
    identityHash: trialIdentity.identityHash,
    projectId: "project-ledger-test",
    provider: "free" as const,
    model: "openai/gpt-5.6-luna",
    effort: "xhigh",
    requestFingerprint: "b".repeat(64),
    trialIdentity,
    initialRevision: 0,
    initialSceneDigest: "c".repeat(64),
  };
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function extendedRecoveryFixture(
  provider: "gateway" | "openrouter" | "openai" = "gateway",
  identityHash = "a".repeat(64),
) {
  const extended = {
    identityHash,
    projectId: `extended-recovery-${randomUUID()}`,
    provider,
    model: provider === "openai" ? "gpt-6-astra" : "deepseek/model",
    requestFingerprint: "b".repeat(64),
    reviewProfile: "extended",
  } as const;
  const issued = await issueAuthoringRun({
    ...extended,
    initialRevision: 0,
    initialSceneDigest: "c".repeat(64),
  });
  const initialCheckpoint = { revision: 1, sceneBindingDigest: "d".repeat(64) };
  const binding = { ...extended, runId: issued.runId };
  const recovery = {
    ...binding,
    checkpointRevision: initialCheckpoint.revision,
    checkpointDigest: initialCheckpoint.sceneBindingDigest,
  };
  const complete = () =>
    completeInitialAuthoringRun({
      ...binding,
      ...initialCheckpoint,
      phaseToken: issued.phaseToken,
    });
  const admit = (
    reviewPhase: "review" | "final-review" = "review",
    before = initialCheckpoint,
  ) =>
    admitAuthoringReview({
      ...binding,
      reviewPhase,
      expectedRevision: before.revision,
      expectedSceneBindingDigest: before.sceneBindingDigest,
    });
  const cleanup = () =>
    pool!.query("DELETE FROM orbsie_authoring_runs WHERE project_id=$1", [
      extended.projectId,
    ]);
  return {
    extended,
    binding,
    issued,
    initialCheckpoint,
    recovery,
    complete,
    admit,
    cleanup,
  };
}

function archivedResponse(
  projectId: string,
  before: { revision: number; sceneBindingDigest: string },
  variant: "correction" | "accepted" | "partial",
  remainingCalls: number,
  digest = before.sceneBindingDigest,
): AuthoringReviewResponse {
  const correction = { type: "set_environment", sky: "#99bbdd" } as const;
  const corrections = variant === "correction" ? [correction] : [];
  const revision = before.revision + (corrections.length ? 2 : 0);
  const scope = "structural-only";
  return {
    review: {
      version: 1,
      projectId,
      reviewedRevision: before.revision,
      scope,
      verdict: variant === "accepted" ? "accept" : "revise",
      summary: "The sky was reviewed.",
      issues:
        variant === "accepted"
          ? []
          : [{ summary: "Check the sky.", entityIds: [] }],
      corrections,
    },
    corrections: corrections.length
      ? [
          ...corrections,
          { type: "commit_revision", message: "Review correction applied." },
        ]
      : [],
    binding: { revision, digest },
    revision,
    digest,
    scope,
    remainingCalls,
  };
}

async function completeArchivedReview(
  binding: Awaited<ReturnType<typeof extendedRecoveryFixture>>["binding"],
  admission: Awaited<ReturnType<typeof admitAuthoringReview>>,
  response: AuthoringReviewResponse,
  signal?: AbortSignal,
  nextDetachedReview?: { jobId: string; payload: string },
) {
  return completeAuthoringReview({
    ...binding,
    reviewPhase: admission.reviewPhase,
    phaseToken: admission.phaseToken,
    revision: response.revision,
    sceneBindingDigest: response.digest,
    accepted: response.review.verdict === "accept",
    response,
    signal,
    nextDetachedReview,
  });
}

beforeAll(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-authoring-secret");
  if (!pool) return;
  state.database.mockReturnValue(pool);
  await pool.query(await readFile("scripts/trial-schema.sql", "utf8"));
  await pool.query(await readFile("scripts/authoring-run-schema.sql", "utf8"));
});

async function holdNextCommitAcknowledgement() {
  if (!pool) throw Error("The PostgreSQL test pool is unavailable.");
  const gate = deferred<void>();
  const committed = deferred<void>();
  let hold = true;
  state.database.mockReturnValue({
    query: pool.query.bind(pool),
    connect: async () => {
      const client = await pool.connect();
      if (!hold) return client;
      hold = false;
      const query = client.query.bind(client) as (
        text: string,
        values?: unknown[],
      ) => Promise<unknown>;
      return new Proxy(client, {
        get(target, property, receiver) {
          if (property !== "query")
            return Reflect.get(target, property, receiver);
          return (text: string, values?: unknown[]) => {
            const result = query(text, values);
            if (text !== "COMMIT") return result;
            return result.then(async (value) => {
              committed.resolve();
              await gate.promise;
              return value;
            });
          };
        },
      });
    },
  });
  return {
    committed: committed.promise,
    release: () => gate.resolve(),
    restore: () => state.database.mockReturnValue(pool),
  };
}

afterAll(async () => {
  if (pool) await pool.end();
  vi.unstubAllEnvs();
});

describe("authoring run ledger PostgreSQL contention", () => {
  run(
    "admits direct OpenAI Standard and Extended runs without a sponsored reservation",
    async () => {
      const direct = {
        ...binding(identity("openai-standard")),
        provider: "openai" as const,
        model: "gpt-6-astra",
        projectId: `openai-standard-${randomUUID()}`,
      };
      const { trialIdentity: _trialIdentity, ...initial } = direct;
      const standard = await issueAuthoringRun(initial);
      const extended = await extendedRecoveryFixture("openai");
      try {
        expect(standard.trialRemaining).toBeNull();
        expect(extended.issued.trialRemaining).toBeNull();
        await expect(readAuthoringRun(standard.runId)).resolves.toMatchObject({
          provider: "openai",
          reviewProfile: "standard",
          remainingReviewSlots: 3,
        });
        await expect(
          claimInitialContinuation({
            ...extended.binding,
            phaseToken: extended.issued.phaseToken,
          }),
        ).resolves.toEqual({ remainingReviewCalls: 8 });
        await expect(
          completeInitialAuthoringRun({
            ...extended.binding,
            ...extended.initialCheckpoint,
            phaseToken: extended.issued.phaseToken,
            nextDetachedReview: {
              jobId: randomUUID(),
              payload: "synthetic-detached-checkpoint",
            },
          }),
        ).rejects.toMatchObject({ code: "invalid-input" });
        await extended.complete();
        await expect(
          admitAuthoringReview({
            ...extended.binding,
            provider: "openrouter",
            reviewPhase: "review",
            expectedRevision: extended.initialCheckpoint.revision,
            expectedSceneBindingDigest:
              extended.initialCheckpoint.sceneBindingDigest,
          }),
        ).rejects.toMatchObject({ code: "binding-mismatch" });
        const admission = await extended.admit();
        expect(admission.remainingReviewSlots).toBe(7);
        const response = archivedResponse(
          extended.binding.projectId,
          extended.initialCheckpoint,
          "accepted",
          0,
        );
        await completeArchivedReview(extended.binding, admission, response);
        await expect(
          resumeExtendedAuthoringRun({
            ...extended.recovery,
            replayMode: "restore",
          }),
        ).resolves.toMatchObject({
          remainingCalls: 0,
          replay: [{ phase: "review", response }],
        });
      } finally {
        await extended.cleanup();
        await pool!.query("DELETE FROM orbsie_authoring_runs WHERE run_id=$1", [
          standard.runId,
        ]);
      }
    },
  );

  run(
    "publishes a detached checkpoint with its archived response at commit",
    async () => {
      const {
        binding,
        issued,
        initialCheckpoint,
        recovery,
        complete,
        admit,
        cleanup,
      } = await extendedRecoveryFixture("openrouter");
      const nextJob = { jobId: randomUUID(), payload: "sealed checkpoint" };
      try {
        await complete();
        const first = await admit();
        const response = archivedResponse(
          binding.projectId,
          initialCheckpoint,
          "correction",
          first.remainingReviewSlots,
          "e".repeat(64),
        );
        await expect(
          readDetachedAuthoringJob(issued.runId, nextJob.jobId),
        ).resolves.toEqual({
          kind: "waiting",
        });
        await expect(
          completeArchivedReview(binding, first, response, undefined, {
            ...nextJob,
            payload: "😀".repeat(196_609),
          }),
        ).rejects.toMatchObject({ code: "invalid-input" });

        const lag = await holdNextCommitAcknowledgement();
        try {
          const finishing = completeArchivedReview(
            binding,
            first,
            response,
            undefined,
            nextJob,
          );
          await Promise.race([lag.committed, finishing]);
          await expect(
            readDetachedAuthoringJob(issued.runId, nextJob.jobId),
          ).resolves.toEqual({
            kind: "ready",
            payload: nextJob.payload,
            binding: {
              identityHash: binding.identityHash,
              projectId: binding.projectId,
              provider: binding.provider,
              model: binding.model,
              requestFingerprint: binding.requestFingerprint,
              reviewProfile: binding.reviewProfile,
            },
            remainingReviewSlots: first.remainingReviewSlots,
            revision: response.revision,
            digest: response.digest,
            expiresAt: issued.expiresAt.getTime(),
          });
          await expect(
            pool!.query(
              "SELECT call_ordinal FROM orbsie_extended_review_results WHERE run_id=$1",
              [issued.runId],
            ),
          ).resolves.toMatchObject({ rows: [{ call_ordinal: 1 }] });
          lag.release();
          await finishing;
        } finally {
          lag.release();
          lag.restore();
        }
        await expect(
          readDetachedAuthoringJob(issued.runId, randomUUID()),
        ).resolves.toEqual({ kind: "finished" });
        await expect(
          admit("review", {
            revision: response.revision,
            sceneBindingDigest: response.digest,
          }),
        ).rejects.toMatchObject({ code: "review-in-progress" });
        await expect(
          resumeExtendedAuthoringRun({ ...recovery, replayMode: "restore" }),
        ).rejects.toMatchObject({ code: "review-in-progress" });

        const head = {
          runId: issued.runId,
          jobId: nextJob.jobId,
          revision: response.revision,
          digest: response.digest,
          remainingReviewSlots: first.remainingReviewSlots,
        };
        await expect(
          abandonDetachedAuthoringJob({ ...head, revision: head.revision + 1 }),
        ).resolves.toBe(false);
        await expect(abandonDetachedAuthoringJob(head)).resolves.toBe(true);
        await expect(
          readDetachedAuthoringJob(issued.runId, nextJob.jobId),
        ).resolves.toEqual({
          kind: "finished",
        });
        await expect(
          resumeExtendedAuthoringRun({ ...recovery, replayMode: "restore" }),
        ).resolves.toMatchObject({
          remainingCalls: first.remainingReviewSlots,
          replay: [{ phase: "review", response }],
        });
      } finally {
        await cleanup();
      }
    },
  );

  run(
    "claims a matching detached checkpoint once and fences a stale spent review",
    async () => {
      const {
        binding,
        issued,
        initialCheckpoint,
        recovery,
        complete,
        admit,
        cleanup,
      } = await extendedRecoveryFixture("openrouter");
      const jobId = randomUUID();
      try {
        await complete();
        const first = await admit();
        const correction = archivedResponse(
          binding.projectId,
          initialCheckpoint,
          "correction",
          first.remainingReviewSlots,
          "e".repeat(64),
        );
        await completeArchivedReview(binding, first, correction, undefined, {
          jobId,
          payload: "sealed correction",
        });
        const claim = {
          ...binding,
          reviewPhase: "review",
          expectedRevision: correction.revision,
          expectedSceneBindingDigest: correction.digest,
          detachedJobId: jobId,
          expectedRemainingReviewSlots: first.remainingReviewSlots,
        } as const;
        await expect(
          admitAuthoringReview({
            ...claim,
            expectedRemainingReviewSlots:
              claim.expectedRemainingReviewSlots - 1,
          }),
        ).rejects.toMatchObject({ code: "phase-conflict" });

        const attempts = await Promise.allSettled([
          admitAuthoringReview(claim),
          admitAuthoringReview(claim),
        ]);
        expect(attempts.map(({ status }) => status).sort()).toEqual([
          "fulfilled",
          "rejected",
        ]);
        const admitted = attempts.find(
          (attempt) => attempt.status === "fulfilled",
        )!.value;
        await expect(
          readDetachedAuthoringJob(issued.runId, jobId),
        ).resolves.toEqual({
          kind: "waiting",
        });
        await expect(
          resumeExtendedAuthoringRun({ ...recovery, replayMode: "restart" }),
        ).rejects.toMatchObject({
          code: "review-in-progress",
        });
        await expect(
          abandonDetachedAuthoringJob({
            runId: issued.runId,
            jobId,
            revision: correction.revision,
            digest: correction.digest,
            remainingReviewSlots: admitted.remainingReviewSlots,
          }),
        ).resolves.toBe(false);

        await pool!.query(
          "UPDATE orbsie_authoring_runs SET extended_review_lease_until=clock_timestamp()-interval '1 second' WHERE run_id=$1",
          [issued.runId],
        );
        await expect(
          readDetachedAuthoringJob(issued.runId, jobId),
        ).resolves.toMatchObject({
          kind: "ready",
          payload: "sealed correction",
          revision: correction.revision,
          digest: correction.digest,
          remainingReviewSlots: admitted.remainingReviewSlots,
        });
        await expect(
          extendedReviewLeaseActive(issued.runId, admitted.phaseToken),
        ).resolves.toBe(false);
        const before = {
          revision: correction.revision,
          sceneBindingDigest: correction.digest,
        };
        const accepted = archivedResponse(
          binding.projectId,
          before,
          "accepted",
          0,
        );
        await expect(
          completeArchivedReview(binding, admitted, accepted),
        ).rejects.toMatchObject({ code: "token-mismatch" });
        const next = await admitAuthoringReview({
          ...claim,
          expectedRemainingReviewSlots: admitted.remainingReviewSlots,
        });
        expect(next.remainingReviewSlots).toBe(first.remainingReviewSlots - 2);
        const nextCorrection = archivedResponse(
          binding.projectId,
          before,
          "correction",
          next.remainingReviewSlots,
          "f".repeat(64),
        );
        await expect(
          completeArchivedReview(binding, next, nextCorrection, undefined, {
            jobId: randomUUID(),
            payload: "replacement job",
          }),
        ).rejects.toMatchObject({ code: "phase-conflict" });
        await completeArchivedReview(binding, next, nextCorrection, undefined, {
          jobId,
          payload: "sealed next correction",
        });
        await expect(
          readDetachedAuthoringJob(issued.runId, jobId),
        ).resolves.toMatchObject({
          kind: "ready",
          payload: "sealed next correction",
          revision: nextCorrection.revision,
          digest: nextCorrection.digest,
        });
        const last = await admitAuthoringReview({
          ...claim,
          expectedRevision: nextCorrection.revision,
          expectedSceneBindingDigest: nextCorrection.digest,
          expectedRemainingReviewSlots: next.remainingReviewSlots,
        });
        const terminal = archivedResponse(
          binding.projectId,
          {
            revision: nextCorrection.revision,
            sceneBindingDigest: nextCorrection.digest,
          },
          "accepted",
          0,
        );
        await completeArchivedReview(binding, last, terminal);
        await expect(
          readDetachedAuthoringJob(issued.runId, jobId),
        ).resolves.toEqual({
          kind: "finished",
        });
        await expect(
          resumeExtendedAuthoringRun({ ...recovery, replayMode: "restore" }),
        ).resolves.toMatchObject({
          remainingCalls: 0,
          replay: [
            { phase: "review", response: correction },
            { phase: "review", response: nextCorrection },
            { phase: "review", response: terminal },
          ],
        });
      } finally {
        await cleanup();
      }
    },
  );

  run(
    "clears an exhausted stale detached job and retains its last review archive",
    async () => {
      const {
        binding,
        issued,
        initialCheckpoint,
        recovery,
        complete,
        admit,
        cleanup,
      } = await extendedRecoveryFixture("openrouter");
      const jobId = randomUUID();
      try {
        await complete();
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET remaining_review_slots=2 WHERE run_id=$1",
          [issued.runId],
        );
        const first = await admit();
        const correction = archivedResponse(
          binding.projectId,
          initialCheckpoint,
          "correction",
          1,
          "e".repeat(64),
        );
        await completeArchivedReview(binding, first, correction, undefined, {
          jobId,
          payload: "sealed final input",
        });
        const final = await admitAuthoringReview({
          ...binding,
          reviewPhase: "final-review",
          expectedRevision: correction.revision,
          expectedSceneBindingDigest: correction.digest,
          detachedJobId: jobId,
          expectedRemainingReviewSlots: 1,
        });
        expect(final.remainingReviewSlots).toBe(0);
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET extended_review_lease_until=clock_timestamp()-interval '1 second' WHERE run_id=$1",
          [issued.runId],
        );
        await expect(
          readDetachedAuthoringJob(issued.runId, jobId),
        ).resolves.toEqual({
          kind: "finished",
        });
        await expect(
          extendedReviewLeaseActive(issued.runId, final.phaseToken),
        ).resolves.toBe(false);
        await expect(
          resumeExtendedAuthoringRun({ ...recovery, replayMode: "restore" }),
        ).resolves.toMatchObject({
          remainingCalls: 0,
          replay: [{ phase: "review", response: correction }],
        });
      } finally {
        await cleanup();
      }
    },
  );

  run(
    "clears detached jobs on restart, on Stop and on expiry cleanup",
    async () => {
      for (const action of ["restart", "stop", "expire"] as const) {
        const {
          binding,
          issued,
          initialCheckpoint,
          recovery,
          complete,
          admit,
          cleanup,
        } = await extendedRecoveryFixture("openrouter");
        const jobId = randomUUID();
        try {
          await complete();
          const first = await admit();
          const correction = archivedResponse(
            binding.projectId,
            initialCheckpoint,
            "correction",
            first.remainingReviewSlots,
            "e".repeat(64),
          );
          await completeArchivedReview(binding, first, correction, undefined, {
            jobId,
            payload: "sealed checkpoint",
          });
          const claim = {
            ...binding,
            reviewPhase: "review",
            expectedRevision: correction.revision,
            expectedSceneBindingDigest: correction.digest,
            detachedJobId: jobId,
            expectedRemainingReviewSlots: first.remainingReviewSlots,
          } as const;
          if (action === "restart") {
            await expect(
              resumeExtendedAuthoringRun({
                ...recovery,
                replayMode: "restart",
              }),
            ).resolves.toMatchObject({
              remainingCalls: first.remainingReviewSlots,
            });
            await expect(admitAuthoringReview(claim)).rejects.toMatchObject({
              code: "phase-conflict",
            });
            await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject(
              {
                completedRevision: initialCheckpoint.revision,
              },
            );
          } else if (action === "stop") {
            const running = await admitAuthoringReview(claim);
            await stopExtendedAuthoringRun(issued.runId, binding.identityHash);
            await expect(
              extendedReviewLeaseActive(issued.runId, running.phaseToken),
            ).resolves.toBe(false);
            await expect(
              completeArchivedReview(binding, running, correction),
            ).rejects.toMatchObject({
              code: "token-mismatch",
            });
            await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject(
              {
                phase: "failed",
                remainingReviewSlots: 0,
              },
            );
          } else {
            await pool!.query(
              "UPDATE orbsie_authoring_runs SET expires_at=clock_timestamp()-interval '1 second' WHERE run_id=$1",
              [issued.runId],
            );
            const later = await extendedRecoveryFixture("openrouter");
            await later.cleanup();
          }
          await expect(
            readDetachedAuthoringJob(issued.runId, jobId),
          ).resolves.toEqual({
            kind: "finished",
          });
          await expect(
            pool!.query(
              "SELECT detached_review_job_id,detached_review_payload FROM orbsie_authoring_runs WHERE run_id=$1",
              [issued.runId],
            ),
          ).resolves.toMatchObject({
            rows: [
              { detached_review_job_id: null, detached_review_payload: null },
            ],
          });
        } finally {
          await cleanup();
        }
      }
    },
  );

  run(
    "disconnect fences the owner's OpenRouter runs before and after a job is parked",
    async () => {
      const owner = "3".repeat(64);
      const [active, reviewing, parked, gateway, otherOwner] =
        await Promise.all([
          extendedRecoveryFixture("openrouter", owner),
          extendedRecoveryFixture("openrouter", owner),
          extendedRecoveryFixture("openrouter", owner),
          extendedRecoveryFixture("gateway", owner),
          extendedRecoveryFixture("openrouter", "4".repeat(64)),
        ]);
      const jobId = randomUUID();
      try {
        await reviewing.complete();
        const liveReview = await reviewing.admit();
        await parked.complete();
        const first = await parked.admit();
        const response = archivedResponse(
          parked.binding.projectId,
          parked.initialCheckpoint,
          "correction",
          first.remainingReviewSlots,
          "e".repeat(64),
        );
        await completeArchivedReview(
          parked.binding,
          first,
          response,
          undefined,
          {
            jobId,
            payload: "sealed checkpoint",
          },
        );

        await stopExtendedOpenRouterRuns(owner);
        await expect(active.complete()).rejects.toMatchObject({
          code: "token-mismatch",
        });
        await expect(
          extendedReviewLeaseActive(
            reviewing.issued.runId,
            liveReview.phaseToken,
          ),
        ).resolves.toBe(false);
        await expect(
          readDetachedAuthoringJob(parked.issued.runId, jobId),
        ).resolves.toEqual({
          kind: "finished",
        });
        const stopped = await pool!.query(
          `SELECT phase,remaining_review_slots,phase_token_hash,detached_review_payload
           FROM orbsie_authoring_runs WHERE run_id=ANY($1::uuid[])`,
          [[active.issued.runId, reviewing.issued.runId, parked.issued.runId]],
        );
        expect(stopped.rows).toHaveLength(3);
        for (const row of stopped.rows)
          expect(row).toEqual({
            phase: "failed",
            remaining_review_slots: 0,
            phase_token_hash: null,
            detached_review_payload: null,
          });
        await expect(gateway.complete()).resolves.toMatchObject({
          phase: "completed",
        });
        await expect(otherOwner.complete()).resolves.toMatchObject({
          phase: "completed",
        });
      } finally {
        await Promise.all(
          [active, reviewing, parked, gateway, otherOwner].map((run) =>
            run.cleanup(),
          ),
        );
      }
    },
  );

  run(
    "charges an OpenRouter Extended repair once and keeps the same budget during replay",
    async () => {
      const {
        binding,
        issued,
        initialCheckpoint,
        recovery,
        complete,
        admit,
        cleanup,
      } = await extendedRecoveryFixture("openrouter");
      const claim = { ...binding, phaseToken: issued.phaseToken };
      try {
        await expect(
          claimExtendedInitialRepair({ ...claim, phaseToken: randomUUID() }),
        ).rejects.toMatchObject({ code: "token-mismatch" });
        const admitted = await Promise.all([
          claimExtendedInitialRepair(claim),
          claimExtendedInitialRepair(claim),
        ]);
        expect(admitted.filter(Boolean)).toHaveLength(1);
        await complete();
        expect(await readAuthoringRun(issued.runId)).toMatchObject({
          phase: "completed",
          remainingReviewSlots: 8,
        });
        const first = await admit();
        expect(first.remainingReviewSlots).toBe(7);
        const corrected = archivedResponse(
          binding.projectId,
          initialCheckpoint,
          "correction",
          7,
          "e".repeat(64),
        );
        await completeArchivedReview(binding, first, corrected);
        await expect(
          resumeExtendedAuthoringRun({ ...recovery, replayMode: "restore" }),
        ).resolves.toMatchObject({
          remainingCalls: 7,
          replay: [{ phase: "review", response: corrected }],
          expiresAt: new Date(issued.expiresAt).getTime(),
        });
      } finally {
        await cleanup();
      }
    },
  );

  run(
    "limits concurrent free Standard continuations to the reserved balance and leaves a final review",
    async () => {
      const prefix = `ledger:initial-continuation:${randomUUID()}`;
      const trial = identity(prefix, FREE_AUTHORING_GLOBAL_UNITS);
      const initial = binding(trial);
      const issued = await issueAuthoringRun(initial);
      const claim = {
        ...initial,
        runId: issued.runId,
        phaseToken: issued.phaseToken,
      };
      try {
        const attempts = await Promise.all(
          Array.from({ length: 6 }, () => claimInitialContinuation(claim)),
        );
        expect(
          attempts
            .flatMap((result) => (result ? [result.remainingReviewCalls] : []))
            .sort(),
        ).toEqual([1, 2]);
        const usage = await pool!.query(
          "SELECT bucket,used FROM orbsie_trial_usage WHERE bucket = ANY($1::text[]) ORDER BY bucket",
          [trial.buckets.map(({ key }) => key)],
        );
        expect(usage.rows).toEqual([
          { bucket: `global:${prefix}`, used: FREE_AUTHORING_GLOBAL_UNITS },
          { bucket: `${prefix}:network`, used: 1 },
          { bucket: `${prefix}:visitor`, used: 1 },
        ]);

        const checkpoint = { revision: 1, sceneBindingDigest: "d".repeat(64) };
        await completeInitialAuthoringRun({ ...claim, ...checkpoint });
        const next = {
          ...claim,
          expectedRevision: checkpoint.revision,
          expectedSceneBindingDigest: checkpoint.sceneBindingDigest,
        };
        await expect(
          admitAuthoringReview({ ...next, reviewPhase: "review" }),
        ).rejects.toMatchObject({ code: "phase-conflict" });
        await expect(
          admitAuthoringReview({ ...next, reviewPhase: "final-review" }),
        ).resolves.toMatchObject({ remainingReviewSlots: 0 });
      } finally {
        await pool!.query("DELETE FROM orbsie_authoring_runs WHERE run_id=$1", [
          issued.runId,
        ]);
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket = ANY($1::text[])",
          [trial.buckets.map(({ key }) => key)],
        );
      }
    },
  );

  run(
    "counts an Extended repair against concurrent initial continuation claims",
    async () => {
      const { binding, issued, complete, admit, cleanup } =
        await extendedRecoveryFixture("openrouter");
      const claim = { ...binding, phaseToken: issued.phaseToken };
      try {
        await expect(claimExtendedInitialRepair(claim)).resolves.toBe(true);
        const attempts = await Promise.all(
          Array.from({ length: 6 }, () => claimInitialContinuation(claim)),
        );
        expect(attempts.filter(Boolean)).toEqual([{ remainingReviewCalls: 7 }]);
        await complete();
        await expect(admit()).resolves.toMatchObject({
          remainingReviewSlots: 6,
        });
      } finally {
        await cleanup();
      }
    },
  );

  run(
    "restores archived Extended corrections across spent gaps and retains an accepted verdict after a lost response",
    async () => {
      const {
        binding,
        issued,
        initialCheckpoint,
        recovery,
        complete,
        admit,
        cleanup,
      } = await extendedRecoveryFixture();
      const restore = { ...recovery, replayMode: "restore" as const };
      try {
        await complete();
        const first = archivedResponse(
          binding.projectId,
          initialCheckpoint,
          "correction",
          8,
          "e".repeat(64),
        );
        await completeArchivedReview(binding, await admit(), first);
        const candidate = {
          revision: first.revision,
          sceneBindingDigest: first.digest,
        };
        const failed = await admit("review", candidate);
        await failAuthoringRun({
          ...binding,
          ...candidate,
          phaseToken: failed.phaseToken,
        });

        await expect(resumeExtendedAuthoringRun(restore)).resolves.toEqual({
          runId: issued.runId,
          remainingCalls: 7,
          expiresAt: issued.expiresAt.getTime(),
          replay: [{ phase: "review", response: first }],
        });
        await expect(admit()).rejects.toMatchObject({
          code: "revision-mismatch",
        });

        const second = archivedResponse(
          binding.projectId,
          candidate,
          "correction",
          6,
          "f".repeat(64),
        );
        await completeArchivedReview(
          binding,
          await admit("review", candidate),
          second,
        );
        const next = {
          revision: second.revision,
          sceneBindingDigest: second.digest,
        };
        const interrupted = await admit("review", next);
        for (const replayMode of ["restore", "restart", undefined] as const) {
          await expect(
            resumeExtendedAuthoringRun({ ...recovery, replayMode }),
          ).rejects.toMatchObject({ code: "review-in-progress" });
        }
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET extended_review_lease_until=clock_timestamp()-interval '1 second' WHERE run_id=$1",
          [issued.runId],
        );
        await expect(
          resumeExtendedAuthoringRun(restore),
        ).resolves.toMatchObject({
          remainingCalls: 5,
          replay: [
            { phase: "review", response: first },
            { phase: "review", response: second },
          ],
        });
        const verdict = archivedResponse(
          binding.projectId,
          next,
          "accepted",
          0,
        );
        const admitted = await admit("review", next);
        await expect(
          completeArchivedReview(binding, interrupted, verdict),
        ).rejects.toMatchObject({ code: "token-mismatch" });

        const controller = new AbortController();
        const lag = await holdNextCommitAcknowledgement();
        try {
          const completion = completeArchivedReview(
            binding,
            admitted,
            verdict,
            controller.signal,
          );
          const cancelled = expect(completion).rejects.toThrow(
            "The response was lost.",
          );
          await lag.committed;
          controller.abort(Error("The response was lost."));
          lag.release();
          await cancelled;
        } finally {
          lag.release();
          lag.restore();
        }
        await expect(
          resumeExtendedAuthoringRun({
            ...restore,
            identityHash: "f".repeat(64),
          }),
        ).rejects.toMatchObject({ code: "binding-mismatch" });
        await expect(resumeExtendedAuthoringRun(restore)).resolves.toEqual({
          runId: issued.runId,
          remainingCalls: 0,
          expiresAt: issued.expiresAt.getTime(),
          replay: [
            { phase: "review", response: first },
            { phase: "review", response: second },
            { phase: "review", response: verdict },
          ],
        });
        await expect(
          resumeExtendedAuthoringRun({ ...recovery, replayMode: "restart" }),
        ).rejects.toMatchObject({ code: "phase-conflict" });
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "finalized",
          remainingReviewSlots: 0,
          completedRevision: next.revision,
        });
        await expect(
          pool!.query(
            "SELECT call_ordinal FROM orbsie_extended_review_results WHERE run_id=$1 ORDER BY call_ordinal",
            [issued.runId],
          ),
        ).resolves.toMatchObject({
          rows: [{ call_ordinal: 1 }, { call_ordinal: 3 }, { call_ordinal: 5 }],
        });
      } finally {
        await cleanup();
      }
    },
  );

  run(
    "rewinds incomplete archives or explicit Extended restarts with the same budget",
    async () => {
      const {
        binding,
        issued,
        initialCheckpoint,
        recovery,
        complete,
        admit,
        cleanup,
      } = await extendedRecoveryFixture();
      const recover = { ...recovery, replayMode: "restore" as const };
      try {
        await complete();
        const first = archivedResponse(
          binding.projectId,
          initialCheckpoint,
          "correction",
          8,
          "e".repeat(64),
        );
        await completeArchivedReview(binding, await admit(), first);
        const next = {
          revision: first.revision,
          sceneBindingDigest: first.digest,
        };
        const second = archivedResponse(
          binding.projectId,
          next,
          "correction",
          7,
          "f".repeat(64),
        );
        await completeArchivedReview(
          binding,
          await admit("review", next),
          second,
        );
        await pool!.query(
          "DELETE FROM orbsie_extended_review_results WHERE run_id=$1 AND call_ordinal=1",
          [issued.runId],
        );
        const original = {
          runId: issued.runId,
          expiresAt: issued.expiresAt.getTime(),
        };
        await expect(resumeExtendedAuthoringRun(recover)).resolves.toEqual({
          ...original,
          remainingCalls: 7,
        });
        const third = archivedResponse(
          binding.projectId,
          initialCheckpoint,
          "correction",
          6,
          "a".repeat(64),
        );
        await completeArchivedReview(binding, await admit(), third);
        await expect(resumeExtendedAuthoringRun(recover)).resolves.toEqual({
          ...original,
          remainingCalls: 6,
          replay: [{ phase: "review", response: third }],
        });
        await expect(
          resumeExtendedAuthoringRun({ ...recovery, replayMode: "restart" }),
        ).resolves.toEqual({ ...original, remainingCalls: 6 });
        await expect(resumeExtendedAuthoringRun(recover)).resolves.toEqual({
          ...original,
          remainingCalls: 6,
        });
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "completed",
          remainingReviewSlots: 6,
          completedRevision: initialCheckpoint.revision,
          completedSceneBindingDigest: initialCheckpoint.sceneBindingDigest,
        });
      } finally {
        await cleanup();
      }
    },
  );

  run(
    "restores a partial final Extended verdict and leaves spent runs without a terminal archive unavailable",
    async () => {
      const {
        binding,
        issued,
        recovery,
        initialCheckpoint,
        complete,
        admit,
        cleanup,
      } = await extendedRecoveryFixture();
      const restore = { ...recovery, replayMode: "restore" as const };
      try {
        await complete();
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET remaining_review_slots=1 WHERE run_id=$1",
          [issued.runId],
        );
        const final = await admit("final-review");
        await expect(resumeExtendedAuthoringRun(restore)).rejects.toMatchObject(
          {
            code: "review-in-progress",
          },
        );
        const partial = archivedResponse(
          binding.projectId,
          initialCheckpoint,
          "partial",
          0,
        );
        await completeArchivedReview(binding, final, partial);
        await expect(resumeExtendedAuthoringRun(restore)).resolves.toEqual({
          runId: issued.runId,
          expiresAt: issued.expiresAt.getTime(),
          remainingCalls: 0,
          replay: [{ phase: "final-review", response: partial }],
        });
        await pool!.query(
          "UPDATE orbsie_extended_review_results SET expires_at=clock_timestamp()-interval '1 second' WHERE run_id=$1",
          [issued.runId],
        );
        await expect(resumeExtendedAuthoringRun(restore)).rejects.toMatchObject(
          {
            code: "phase-conflict",
          },
        );
        const later = await extendedRecoveryFixture();
        try {
          await expect(
            pool!.query(
              "SELECT call_ordinal FROM orbsie_extended_review_results WHERE run_id=$1",
              [issued.runId],
            ),
          ).resolves.toMatchObject({ rows: [] });
        } finally {
          await later.cleanup();
        }
      } finally {
        await cleanup();
      }
    },
  );

  run(
    "rewinds completed and interrupted corrections to the same Extended checkpoint without refunding calls",
    async () => {
      const {
        extended,
        binding,
        issued,
        initialCheckpoint,
        recovery,
        complete,
        admit,
        cleanup,
      } = await extendedRecoveryFixture();
      const resumed = {
        runId: issued.runId,
        remainingCalls: 9,
        expiresAt: issued.expiresAt.getTime(),
      };
      try {
        await complete();
        await expect(resumeExtendedAuthoringRun(recovery)).resolves.toEqual(
          resumed,
        );

        const correction = await admit();
        const candidate = { revision: 2, sceneBindingDigest: "e".repeat(64) };
        const completion = {
          ...binding,
          ...candidate,
          reviewPhase: correction.reviewPhase,
          phaseToken: correction.phaseToken,
          accepted: false,
        };
        await completeAuthoringReview(completion);
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "completed",
          completedRevision: candidate.revision,
          completedSceneBindingDigest: candidate.sceneBindingDigest,
        });
        await expect(
          resumeExtendedAuthoringRun({
            ...recovery,
            checkpointRevision: candidate.revision,
            checkpointDigest: candidate.sceneBindingDigest,
          }),
        ).rejects.toMatchObject({ code: "binding-mismatch" });
        await expect(resumeExtendedAuthoringRun(recovery)).resolves.toEqual({
          ...resumed,
          remainingCalls: 8,
        });
        await expect(failAuthoringRun(completion)).rejects.toMatchObject({
          code: "token-mismatch",
        });

        const interrupted = await admit();
        await failAuthoringRun({
          ...binding,
          ...initialCheckpoint,
          phaseToken: interrupted.phaseToken,
        });
        const retries = await Promise.all([
          resumeExtendedAuthoringRun(recovery),
          resumeExtendedAuthoringRun(recovery),
        ]);
        expect(retries).toEqual(
          Array(2).fill({ ...resumed, remainingCalls: 7 }),
        );
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "completed",
          remainingReviewSlots: 7,
          completedRevision: initialCheckpoint.revision,
          completedSceneBindingDigest: initialCheckpoint.sceneBindingDigest,
        });
        await expect(
          pool!.query(
            "SELECT run_id FROM orbsie_authoring_runs WHERE project_id=$1",
            [extended.projectId],
          ),
        ).resolves.toMatchObject({ rows: [{ run_id: issued.runId }] });
      } finally {
        await cleanup();
      }
    },
  );

  run(
    "keeps a live Extended correction fenced and revokes its token only after its lease is stale",
    async () => {
      const {
        binding,
        issued,
        initialCheckpoint,
        recovery,
        complete,
        admit,
        cleanup,
      } = await extendedRecoveryFixture();
      try {
        await complete();
        const oldReview = await admit();
        await expect(
          resumeExtendedAuthoringRun(recovery),
        ).rejects.toMatchObject({ code: "review-in-progress" });
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "reviewing",
          remainingReviewSlots: 8,
        });
        const lease = await pool!.query(
          `SELECT EXTRACT(EPOCH FROM (extended_review_lease_until - updated_at))::float8 AS seconds
        FROM orbsie_authoring_runs WHERE run_id=$1`,
          [issued.runId],
        );
        expect(lease.rows[0].seconds).toBeGreaterThan(180);
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET extended_review_lease_until=clock_timestamp()-interval '1 second' WHERE run_id=$1",
          [issued.runId],
        );

        await expect(resumeExtendedAuthoringRun(recovery)).resolves.toEqual({
          runId: issued.runId,
          remainingCalls: 8,
          expiresAt: issued.expiresAt.getTime(),
        });
        const nextReview = await admit();
        expect(nextReview.remainingReviewSlots).toBe(7);
        await expect(
          completeAuthoringReview({
            ...binding,
            ...initialCheckpoint,
            reviewPhase: oldReview.reviewPhase,
            phaseToken: oldReview.phaseToken,
            accepted: true,
          }),
        ).rejects.toMatchObject({ code: "token-mismatch" });
      } finally {
        await cleanup();
      }
    },
  );

  run(
    "rejects Extended recovery with the wrong binding or a missing, finalized, spent, or expired checkpoint",
    async () => {
      const {
        extended,
        binding,
        issued,
        initialCheckpoint,
        recovery,
        complete,
        admit,
        cleanup,
      } = await extendedRecoveryFixture();
      try {
        await expect(
          resumeExtendedAuthoringRun(recovery),
        ).rejects.toMatchObject({ code: "binding-mismatch" });
        await complete();
        const standard = await issueAuthoringRun({
          ...extended,
          reviewProfile: "standard",
          initialRevision: 0,
          initialSceneDigest: "c".repeat(64),
        });
        for (const mismatch of [
          { checkpointRevision: 2 },
          { checkpointDigest: "e".repeat(64) },
          { identityHash: "d".repeat(64) },
          { requestFingerprint: "a".repeat(64) },
          { model: "different/model" },
          { runId: standard.runId },
        ]) {
          await expect(
            resumeExtendedAuthoringRun({ ...recovery, ...mismatch }),
          ).rejects.toMatchObject({ code: "binding-mismatch" });
        }

        await pool!.query(
          "UPDATE orbsie_authoring_runs SET remaining_review_slots=1 WHERE run_id=$1",
          [issued.runId],
        );
        const final = await admit("final-review");
        const completion = {
          ...binding,
          ...initialCheckpoint,
          reviewPhase: final.reviewPhase,
          phaseToken: final.phaseToken,
          accepted: false,
        };
        await expect(
          resumeExtendedAuthoringRun(recovery),
        ).rejects.toMatchObject({ code: "review-in-progress" });
        await completeAuthoringReview(completion);
        await expect(
          resumeExtendedAuthoringRun(recovery),
        ).rejects.toMatchObject({ code: "phase-conflict" });
        await failAuthoringRun(completion);
        await expect(
          resumeExtendedAuthoringRun(recovery),
        ).rejects.toMatchObject({ code: "phase-conflict" });
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET expires_at=clock_timestamp()-interval '1 second' WHERE run_id=$1",
          [issued.runId],
        );
        await expect(
          resumeExtendedAuthoringRun(recovery),
        ).rejects.toMatchObject({ code: "expired" });
      } finally {
        await cleanup();
      }
    },
  );

  run(
    "admits one correction and one verdict when concurrent callers race for the last extended slots",
    async () => {
      const sceneBindingDigest = "d".repeat(64);
      const extended = {
        identityHash: "a".repeat(64),
        projectId: "project-ledger-extended-test",
        provider: "gateway",
        model: "deepseek/model",
        requestFingerprint: "b".repeat(64),
        reviewProfile: "extended",
      } as const;
      const issued = await issueAuthoringRun({
        ...extended,
        initialRevision: 0,
        initialSceneDigest: sceneBindingDigest,
      });
      const binding = { ...extended, runId: issued.runId };
      const completed = { revision: 1, sceneBindingDigest };
      const admit = (reviewPhase: "review" | "final-review") =>
        admitAuthoringReview({
          ...binding,
          reviewPhase,
          expectedRevision: completed.revision,
          expectedSceneBindingDigest: completed.sceneBindingDigest,
        });
      const finish = (review: Awaited<ReturnType<typeof admit>>) =>
        completeAuthoringReview({
          ...binding,
          ...completed,
          reviewPhase: review.reviewPhase,
          phaseToken: review.phaseToken,
          accepted: false,
        });
      const race = async (reviewPhase: "review" | "final-review") => {
        const results = await Promise.allSettled(
          Array.from({ length: 4 }, () => admit(reviewPhase)),
        );
        const winners = results.filter(
          (result) => result.status === "fulfilled",
        );
        expect(winners).toHaveLength(1);
        const rejected = results.filter(
          (result) => result.status === "rejected",
        );
        for (const result of rejected) {
          expect(result.reason).toMatchObject({ code: "phase-conflict" });
        }
        return winners[0].value;
      };
      try {
        await completeInitialAuthoringRun({
          ...binding,
          ...completed,
          phaseToken: issued.phaseToken,
        });
        for (let correction = 0; correction < 7; correction += 1) {
          await finish(await admit("review"));
        }
        const lastCorrection = await race("review");
        expect(lastCorrection.remainingReviewSlots).toBe(1);
        await finish(lastCorrection);
        const verdict = await race("final-review");
        expect(verdict.remainingReviewSlots).toBe(0);
        expect(verdict.expiresAt).toEqual(issued.expiresAt);
        await expect(finish(lastCorrection)).rejects.toMatchObject({
          code: "token-mismatch",
        });
        await finish(verdict);
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "finalized",
          remainingReviewSlots: 0,
          reviewProfile: "extended",
        });
        await expect(
          issueReviewOnlyAuthoringRun({
            ...binding,
            reviewProfile: "standard",
            priorRunId: issued.runId,
            initialRevision: completed.revision,
            initialSceneDigest: completed.sceneBindingDigest,
          }),
        ).rejects.toMatchObject({ code: "binding-mismatch" });
      } finally {
        await pool!.query("DELETE FROM orbsie_authoring_runs WHERE run_id=$1", [
          issued.runId,
        ]);
      }
    },
    30000,
  );

  run(
    "charges one prompt and admits one concurrent run when only one full reservation fits",
    async () => {
      const prefix = `ledger:${Date.now()}:capacity`;
      const trial = identity(prefix, FREE_AUTHORING_GLOBAL_UNITS + 1);
      try {
        const results = await Promise.allSettled(
          Array.from({ length: 4 }, () => issueAuthoringRun(binding(trial))),
        );
        expect(
          results.filter((result) => result.status === "fulfilled"),
        ).toHaveLength(1);
        expect(
          results.filter(
            (result) =>
              result.status === "rejected" &&
              result.reason instanceof TrialExhausted,
          ),
        ).toHaveLength(3);
        const buckets = await pool!.query(
          "SELECT bucket,used FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2 ORDER BY bucket",
          [`${prefix}%`, `global:${prefix}`],
        );
        expect(buckets.rows).toEqual([
          { bucket: `global:${prefix}`, used: FREE_AUTHORING_GLOBAL_UNITS },
          { bucket: `${prefix}:network`, used: 1 },
          { bucket: `${prefix}:visitor`, used: 1 },
        ]);
        expect(await trialRemaining(trial, 1)).toBe(1);
        expect(await trialRemaining(trial, FREE_AUTHORING_GLOBAL_UNITS)).toBe(
          0,
        );
      } finally {
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE identity_hash=$1",
          ["a".repeat(64)],
        );
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "rolls back trial buckets when the ledger insert fails after reservation",
    async () => {
      const prefix = `ledger:${Date.now()}:rollback`;
      const trial = identity(prefix);
      await pool!.query(
        "CREATE OR REPLACE FUNCTION orbsie_test_fail_authoring_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.model = 'fail-ledger-insert' THEN RAISE EXCEPTION 'synthetic ledger insert failure'; END IF; RETURN NEW; END $$",
      );
      await pool!.query(
        "DROP TRIGGER IF EXISTS orbsie_test_fail_authoring_insert ON orbsie_authoring_runs",
      );
      await pool!.query(
        "CREATE TRIGGER orbsie_test_fail_authoring_insert BEFORE INSERT ON orbsie_authoring_runs FOR EACH ROW EXECUTE FUNCTION orbsie_test_fail_authoring_insert()",
      );
      try {
        await expect(
          issueAuthoringRun({
            ...binding(trial),
            model: "fail-ledger-insert",
          }),
        ).rejects.toThrow("synthetic ledger insert failure");
        const buckets = await pool!.query(
          "SELECT count(*)::int AS count FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
        expect(buckets.rows[0].count).toBe(0);
        const runs = await pool!.query(
          "SELECT count(*)::int AS count FROM orbsie_authoring_runs WHERE project_id=$1",
          ["project-ledger-test"],
        );
        expect(runs.rows[0].count).toBe(0);
      } finally {
        await pool!.query(
          "DROP TRIGGER IF EXISTS orbsie_test_fail_authoring_insert ON orbsie_authoring_runs",
        );
        await pool!.query(
          "DROP FUNCTION IF EXISTS orbsie_test_fail_authoring_insert()",
        );
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE identity_hash=$1",
          [trial.identityHash],
        );
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "persists correction and final verdict phases, while an accepted first review closes the run",
    async () => {
      const prefix = `ledger:${Date.now()}:final`;
      const trial = identity(prefix);
      const firstRun = await issueAuthoringRun(binding(trial));
      try {
        await completeInitialAuthoringRun({
          ...binding(trial),
          runId: firstRun.runId,
          phaseToken: firstRun.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        const review = await admitAuthoringReview({
          ...binding(trial),
          runId: firstRun.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await completeAuthoringReview({
          ...binding(trial),
          runId: firstRun.runId,
          phaseToken: review.phaseToken,
          reviewPhase: "review",
          revision: 2,
          sceneBindingDigest: "e".repeat(64),
          accepted: false,
        });
        const secondReview = await admitAuthoringReview({
          ...binding(trial),
          runId: firstRun.runId,
          reviewPhase: "review",
          expectedRevision: 2,
          expectedSceneBindingDigest: "e".repeat(64),
        });
        await completeAuthoringReview({
          ...binding(trial),
          runId: firstRun.runId,
          phaseToken: secondReview.phaseToken,
          reviewPhase: "review",
          revision: 2,
          sceneBindingDigest: "e".repeat(64),
          accepted: false,
        });
        const final = await admitAuthoringReview({
          ...binding(trial),
          runId: firstRun.runId,
          reviewPhase: "final-review",
          expectedRevision: 2,
          expectedSceneBindingDigest: "e".repeat(64),
        });
        await completeAuthoringReview({
          ...binding(trial),
          runId: firstRun.runId,
          phaseToken: final.phaseToken,
          reviewPhase: "final-review",
          revision: 2,
          sceneBindingDigest: "e".repeat(64),
          accepted: false,
        });
        await expect(
          admitAuthoringReview({
            ...binding(trial),
            runId: firstRun.runId,
            reviewPhase: "final-review",
            expectedRevision: 2,
            expectedSceneBindingDigest: "e".repeat(64),
          }),
        ).rejects.toMatchObject({ code: "phase-conflict" });
        await expect(readAuthoringRun(firstRun.runId)).resolves.toMatchObject({
          phase: "finalized",
          remainingReviewSlots: 0,
          completedRevision: 2,
        });

        const acceptedRun = await issueAuthoringRun(binding(trial));
        await completeInitialAuthoringRun({
          ...binding(trial),
          runId: acceptedRun.runId,
          phaseToken: acceptedRun.phaseToken,
          revision: 1,
          sceneBindingDigest: "f".repeat(64),
        });
        const acceptedReview = await admitAuthoringReview({
          ...binding(trial),
          runId: acceptedRun.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "f".repeat(64),
        });
        await completeAuthoringReview({
          ...binding(trial),
          runId: acceptedRun.runId,
          phaseToken: acceptedReview.phaseToken,
          reviewPhase: "review",
          revision: 1,
          sceneBindingDigest: "f".repeat(64),
          accepted: true,
        });
        await expect(
          readAuthoringRun(acceptedRun.runId),
        ).resolves.toMatchObject({
          phase: "finalized",
          remainingReviewSlots: 0,
        });
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE run_id=$1 OR run_id=$2",
          [firstRun.runId, acceptedRun.runId],
        );
      } finally {
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE identity_hash=$1",
          [trial.identityHash],
        );
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "locks a completed row so duplicate review admission has one winner and rejects stale bindings",
    async () => {
      const prefix = `ledger:${Date.now()}:review`;
      const trial = identity(prefix);
      const issued = await issueAuthoringRun(binding(trial));
      try {
        await completeInitialAuthoringRun({
          ...binding(trial),
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        const results = await Promise.allSettled(
          [0, 1].map(() =>
            admitAuthoringReview({
              ...binding(trial),
              runId: issued.runId,
              reviewPhase: "review",
              expectedRevision: 1,
              expectedSceneBindingDigest: "d".repeat(64),
            }),
          ),
        );
        expect(
          results.filter((result) => result.status === "fulfilled"),
        ).toHaveLength(1);
        expect(
          results.filter(
            (result) =>
              result.status === "rejected" &&
              result.reason instanceof AuthoringRunLedgerError &&
              result.reason.code === "phase-conflict",
          ),
        ).toHaveLength(1);
        await expect(
          admitAuthoringReview({
            ...binding(trial),
            model: "openai/other",
            runId: issued.runId,
            reviewPhase: "final-review",
            expectedRevision: 1,
            expectedSceneBindingDigest: "d".repeat(64),
          }),
        ).rejects.toMatchObject({ code: "binding-mismatch" });
      } finally {
        await pool!.query("DELETE FROM orbsie_authoring_runs WHERE run_id=$1", [
          issued.runId,
        ]);
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "rejects a full reservation when the shared daily bucket has insufficient units",
    async () => {
      const prefix = `ledger:${Date.now()}:small`;
      const trial = identity(prefix, FREE_AUTHORING_GLOBAL_UNITS - 1);
      try {
        await expect(issueAuthoringRun(binding(trial))).rejects.toBeInstanceOf(
          TrialExhausted,
        );
        const rows = await pool!.query(
          "SELECT count(*)::int AS count FROM orbsie_authoring_runs WHERE identity_hash=$1",
          [trial.identityHash],
        );
        expect(rows.rows[0].count).toBe(0);
      } finally {
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE identity_hash=$1",
          [trial.identityHash],
        );
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "cancellation while completion waits on a row lock leaves the run active and the initial fence cannot fail a newer review",
    async () => {
      const prefix = `ledger:${Date.now()}:cancel-fence`;
      const trial = identity(prefix, 30);
      const issued = await issueAuthoringRun(binding(trial));
      const holder = await pool!.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(
          "SELECT run_id FROM orbsie_authoring_runs WHERE run_id=$1 FOR UPDATE",
          [issued.runId],
        );
        const abort = new AbortController();
        const completion = completeInitialAuthoringRun({
          ...binding(trial),
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
          signal: abort.signal,
        });
        let lockObserved = false;
        for (let attempt = 0; attempt < 100 && !lockObserved; attempt++) {
          const waiting = await pool!.query<{ waiting: boolean }>(
            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND wait_event_type='Lock' AND state='active' AND query ILIKE '%orbsie_authoring_runs%') AS waiting",
          );
          lockObserved = waiting.rows[0]?.waiting === true;
          if (!lockObserved)
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        if (!lockObserved) {
          abort.abort(Error("synthetic cancellation"));
          await holder.query("ROLLBACK");
          await completion.catch(() => undefined);
          throw Error(
            "The completion transaction never reached row-lock wait.",
          );
        }
        abort.abort(Error("synthetic cancellation"));
        await holder.query("ROLLBACK");
        await expect(completion).rejects.toThrow("synthetic cancellation");
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "active",
        });

        const durable = await completeInitialAuthoringRun({
          ...binding(trial),
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        expect(durable.phase).toBe("completed");
        await failAuthoringRun({
          ...binding(trial),
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "failed",
        });

        const reviewed = await issueAuthoringRun(binding(trial));
        await completeInitialAuthoringRun({
          ...binding(trial),
          runId: reviewed.runId,
          phaseToken: reviewed.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        await admitAuthoringReview({
          ...binding(trial),
          runId: reviewed.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await expect(
          failAuthoringRun({
            ...binding(trial),
            runId: reviewed.runId,
            phaseToken: reviewed.phaseToken,
            revision: 1,
            sceneBindingDigest: "d".repeat(64),
          }),
        ).rejects.toMatchObject({ code: "token-mismatch" });
        await expect(readAuthoringRun(reviewed.runId)).resolves.toMatchObject({
          phase: "reviewing",
        });
      } finally {
        await holder.query("ROLLBACK").catch(() => undefined);
        holder.release();
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE identity_hash=$1",
          [trial.identityHash],
        );
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "cancellation while review admission waits on a row lock rolls back without admitting a call",
    async () => {
      const prefix = `ledger:${Date.now()}:review-admission-cancel`;
      const trial = identity(prefix, 30);
      const issued = await issueAuthoringRun(binding(trial));
      const holder = await pool!.connect();
      try {
        await completeInitialAuthoringRun({
          ...binding(trial),
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        await holder.query("BEGIN");
        await holder.query(
          "SELECT run_id FROM orbsie_authoring_runs WHERE run_id=$1 FOR UPDATE",
          [issued.runId],
        );
        const abort = new AbortController();
        const admission = admitAuthoringReview({
          ...binding(trial),
          runId: issued.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
          signal: abort.signal,
        });
        let lockObserved = false;
        for (let attempt = 0; attempt < 100 && !lockObserved; attempt++) {
          const waiting = await pool!.query<{ waiting: boolean }>(
            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND wait_event_type='Lock' AND state='active' AND query ILIKE '%orbsie_authoring_runs%') AS waiting",
          );
          lockObserved = waiting.rows[0]?.waiting === true;
          if (!lockObserved)
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        if (!lockObserved) {
          abort.abort(Error("synthetic review admission cancellation"));
          await holder.query("ROLLBACK");
          await admission.catch(() => undefined);
          throw Error("The review admission never reached row-lock wait.");
        }
        abort.abort(Error("synthetic review admission cancellation"));
        await holder.query("ROLLBACK");
        await expect(admission).rejects.toThrow(
          "synthetic review admission cancellation",
        );
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "completed",
          remainingReviewSlots: 3,
        });
        await expect(
          admitAuthoringReview({
            ...binding(trial),
            runId: issued.runId,
            reviewPhase: "review",
            expectedRevision: 1,
            expectedSceneBindingDigest: "d".repeat(64),
          }),
        ).resolves.toMatchObject({ reviewPhase: "review" });
      } finally {
        await holder.query("ROLLBACK").catch(() => undefined);
        holder.release();
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE identity_hash=$1",
          [trial.identityHash],
        );
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "cancellation while review completion waits on a row lock fails the exact admitted phase",
    async () => {
      const prefix = `ledger:${Date.now()}:review-complete-cancel`;
      const trial = identity(prefix, 30);
      const issued = await issueAuthoringRun(binding(trial));
      const holder = await pool!.connect();
      try {
        await completeInitialAuthoringRun({
          ...binding(trial),
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        const review = await admitAuthoringReview({
          ...binding(trial),
          runId: issued.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await holder.query("BEGIN");
        await holder.query(
          "SELECT run_id FROM orbsie_authoring_runs WHERE run_id=$1 FOR UPDATE",
          [issued.runId],
        );
        const abort = new AbortController();
        const completion = completeAuthoringReview({
          ...binding(trial),
          runId: issued.runId,
          phaseToken: review.phaseToken,
          reviewPhase: "review",
          revision: 2,
          sceneBindingDigest: "e".repeat(64),
          accepted: false,
          signal: abort.signal,
        });
        let lockObserved = false;
        for (let attempt = 0; attempt < 100 && !lockObserved; attempt++) {
          const waiting = await pool!.query<{ waiting: boolean }>(
            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND wait_event_type='Lock' AND state='active' AND query ILIKE '%orbsie_authoring_runs%') AS waiting",
          );
          lockObserved = waiting.rows[0]?.waiting === true;
          if (!lockObserved)
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        if (!lockObserved) {
          abort.abort(Error("synthetic review completion cancellation"));
          await holder.query("ROLLBACK");
          await completion.catch(() => undefined);
          throw Error("The review completion never reached row-lock wait.");
        }
        abort.abort(Error("synthetic review completion cancellation"));
        await holder.query("ROLLBACK");
        await expect(completion).rejects.toThrow(
          "synthetic review completion cancellation",
        );
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "failed",
        });
        await expect(
          admitAuthoringReview({
            ...binding(trial),
            runId: issued.runId,
            reviewPhase: "review",
            expectedRevision: 1,
            expectedSceneBindingDigest: "d".repeat(64),
          }),
        ).rejects.toMatchObject({ code: "phase-conflict" });
      } finally {
        await holder.query("ROLLBACK").catch(() => undefined);
        holder.release();
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE identity_hash=$1",
          [trial.identityHash],
        );
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "cancellation after a review COMMIT but before acknowledgement fails admission and both completion phases",
    async () => {
      const prefix = `ledger:${Date.now()}:review-commit-cancel`;
      const trial = identity(prefix, 60);
      const runIds: string[] = [];
      try {
        const prepared = async () => {
          const issued = await issueAuthoringRun(binding(trial));
          runIds.push(issued.runId);
          await completeInitialAuthoringRun({
            ...binding(trial),
            runId: issued.runId,
            phaseToken: issued.phaseToken,
            revision: 1,
            sceneBindingDigest: "d".repeat(64),
          });
          return issued;
        };
        const cancelAfterCommit = async (
          operation: (signal: AbortSignal) => Promise<unknown>,
          message: string,
        ) => {
          const held = await holdNextCommitAcknowledgement();
          const abort = new AbortController();
          try {
            const pending = operation(abort.signal);
            await held.committed;
            abort.abort(Error(message));
            held.release();
            await expect(pending).rejects.toThrow(message);
          } finally {
            held.release();
            held.restore();
          }
        };

        const admissionRun = await prepared();
        await cancelAfterCommit(
          (signal) =>
            admitAuthoringReview({
              ...binding(trial),
              runId: admissionRun.runId,
              reviewPhase: "review",
              expectedRevision: 1,
              expectedSceneBindingDigest: "d".repeat(64),
              signal,
            }),
          "synthetic admission COMMIT cancellation",
        );
        await expect(
          readAuthoringRun(admissionRun.runId),
        ).resolves.toMatchObject({ phase: "failed" });

        const correctionRun = await prepared();
        const correction = await admitAuthoringReview({
          ...binding(trial),
          runId: correctionRun.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await cancelAfterCommit(
          (signal) =>
            completeAuthoringReview({
              ...binding(trial),
              runId: correctionRun.runId,
              phaseToken: correction.phaseToken,
              reviewPhase: "review",
              revision: 2,
              sceneBindingDigest: "e".repeat(64),
              accepted: false,
              signal,
            }),
          "synthetic correction COMMIT cancellation",
        );
        await expect(
          readAuthoringRun(correctionRun.runId),
        ).resolves.toMatchObject({ phase: "failed" });

        const finalRun = await prepared();
        const first = await admitAuthoringReview({
          ...binding(trial),
          runId: finalRun.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await completeAuthoringReview({
          ...binding(trial),
          runId: finalRun.runId,
          phaseToken: first.phaseToken,
          reviewPhase: "review",
          revision: 2,
          sceneBindingDigest: "e".repeat(64),
          accepted: false,
        });
        const second = await admitAuthoringReview({
          ...binding(trial),
          runId: finalRun.runId,
          reviewPhase: "review",
          expectedRevision: 2,
          expectedSceneBindingDigest: "e".repeat(64),
        });
        await completeAuthoringReview({
          ...binding(trial),
          runId: finalRun.runId,
          phaseToken: second.phaseToken,
          reviewPhase: "review",
          revision: 2,
          sceneBindingDigest: "e".repeat(64),
          accepted: false,
        });
        const final = await admitAuthoringReview({
          ...binding(trial),
          runId: finalRun.runId,
          reviewPhase: "final-review",
          expectedRevision: 2,
          expectedSceneBindingDigest: "e".repeat(64),
        });
        await cancelAfterCommit(
          (signal) =>
            completeAuthoringReview({
              ...binding(trial),
              runId: finalRun.runId,
              phaseToken: final.phaseToken,
              reviewPhase: "final-review",
              revision: 2,
              sceneBindingDigest: "e".repeat(64),
              accepted: true,
              signal,
            }),
          "synthetic final COMMIT cancellation",
        );
        await expect(readAuthoringRun(finalRun.runId)).resolves.toMatchObject({
          phase: "failed",
        });
      } finally {
        state.database.mockReturnValue(pool);
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE identity_hash=$1",
          [trial.identityHash],
        );
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "expires review tokens and rejects replay after a retained completion fence",
    async () => {
      const prefix = `ledger:${Date.now()}:review-token-fence`;
      const trial = identity(prefix, 30);
      const issued = await issueAuthoringRun(binding(trial));
      try {
        await completeInitialAuthoringRun({
          ...binding(trial),
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        const expired = await admitAuthoringReview({
          ...binding(trial),
          runId: issued.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET phase_token_expires_at=clock_timestamp()-interval '1 second' WHERE run_id=$1",
          [issued.runId],
        );
        await expect(
          completeAuthoringReview({
            ...binding(trial),
            runId: issued.runId,
            phaseToken: expired.phaseToken,
            reviewPhase: "review",
            revision: 1,
            sceneBindingDigest: "d".repeat(64),
            accepted: true,
          }),
        ).rejects.toMatchObject({ code: "expired" });

        await pool!.query(
          "UPDATE orbsie_authoring_runs SET phase_token_expires_at=clock_timestamp()+interval '1 minute' WHERE run_id=$1",
          [issued.runId],
        );
        const replayRun = await issueAuthoringRun(binding(trial));
        await completeInitialAuthoringRun({
          ...binding(trial),
          runId: replayRun.runId,
          phaseToken: replayRun.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        const review = await admitAuthoringReview({
          ...binding(trial),
          runId: replayRun.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await completeAuthoringReview({
          ...binding(trial),
          runId: replayRun.runId,
          phaseToken: review.phaseToken,
          reviewPhase: "review",
          revision: 2,
          sceneBindingDigest: "e".repeat(64),
          accepted: false,
        });
        await expect(
          completeAuthoringReview({
            ...binding(trial),
            runId: replayRun.runId,
            phaseToken: review.phaseToken,
            reviewPhase: "review",
            revision: 2,
            sceneBindingDigest: "e".repeat(64),
            accepted: false,
          }),
        ).rejects.toMatchObject({ code: "phase-conflict" });
        await failAuthoringRun({
          ...binding(trial),
          runId: replayRun.runId,
          phaseToken: review.phaseToken,
          revision: 2,
          sceneBindingDigest: "e".repeat(64),
        });
      } finally {
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE identity_hash=$1",
          [trial.identityHash],
        );
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "issues review-only runs for an exact saved scene and charges one free trial unit",
    async () => {
      const prefix = `ledger:${Date.now()}:review-only`;
      const trial = identity(prefix, 2);
      const savedBinding = {
        ...binding(trial),
        requestFingerprint: "f".repeat(64),
        initialRevision: 7,
        initialSceneDigest: "d".repeat(64),
      };
      const firstRecovery = {
        ...savedBinding,
        priorRunId: randomUUID(),
      };
      const freshPriorRunId = randomUUID();
      const exhaustedPriorRunId = randomUUID();
      const runIds: string[] = [];
      try {
        const { trialIdentity: _trialIdentity, ...withoutTrial } =
          firstRecovery;
        await expect(
          issueReviewOnlyAuthoringRun(withoutTrial),
        ).rejects.toMatchObject({ code: "binding-mismatch" });
        const beforeClaim = await pool!.query(
          "SELECT count(*)::int AS count FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
        expect(beforeClaim.rows[0].count).toBe(0);

        const first = await issueReviewOnlyAuthoringRun(firstRecovery);
        runIds.push(first.runId);
        expect(first.trialRemaining).toBe(1);
        await expect(readAuthoringRun(first.runId)).resolves.toMatchObject({
          phase: "completed",
          initialRevision: 7,
          initialSceneDigest: "d".repeat(64),
          completedRevision: 7,
          completedSceneBindingDigest: "d".repeat(64),
          remainingReviewSlots: 3,
        });
        await expect(
          readReviewOnlyAuthoringRunForParent(firstRecovery.priorRunId),
        ).resolves.toMatchObject({
          runId: first.runId,
          identityHash: savedBinding.identityHash,
          projectId: savedBinding.projectId,
          provider: savedBinding.provider,
          model: savedBinding.model,
          effort: savedBinding.effort,
          requestFingerprint: savedBinding.requestFingerprint,
          phase: "completed",
          remainingReviewSlots: 3,
          completedRevision: 7,
          completedSceneBindingDigest: "d".repeat(64),
          live: true,
        });
        await expect(
          issueReviewOnlyAuthoringRun(firstRecovery),
        ).rejects.toMatchObject({ code: "phase-conflict" });
        const afterDuplicate = await pool!.query(
          "SELECT count(*)::int AS count FROM orbsie_authoring_runs WHERE recovered_from_run_id=$1",
          [firstRecovery.priorRunId],
        );
        expect(afterDuplicate.rows[0].count).toBe(1);
        const usageAfterDuplicate = await pool!.query(
          "SELECT bucket,used FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2 ORDER BY bucket",
          [`${prefix}%`, `global:${prefix}`],
        );
        expect(usageAfterDuplicate.rows).toEqual([
          { bucket: `global:${prefix}`, used: 1 },
          { bucket: `${prefix}:network`, used: 1 },
          { bucket: `${prefix}:visitor`, used: 1 },
        ]);

        await expect(
          admitAuthoringReview({
            ...savedBinding,
            runId: first.runId,
            reviewPhase: "review",
            expectedRevision: 6,
            expectedSceneBindingDigest: "d".repeat(64),
          }),
        ).rejects.toMatchObject({ code: "revision-mismatch" });
        await expect(
          admitAuthoringReview({
            ...savedBinding,
            runId: first.runId,
            reviewPhase: "review",
            expectedRevision: 7,
            expectedSceneBindingDigest: "e".repeat(64),
          }),
        ).rejects.toMatchObject({ code: "binding-mismatch" });
        await expect(
          admitAuthoringReview({
            ...savedBinding,
            runId: first.runId,
            reviewPhase: "final-review",
            expectedRevision: 7,
            expectedSceneBindingDigest: "d".repeat(64),
          }),
        ).rejects.toMatchObject({ code: "phase-conflict" });

        const firstReview = await admitAuthoringReview({
          ...savedBinding,
          runId: first.runId,
          reviewPhase: "review",
          expectedRevision: 7,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await completeAuthoringReview({
          ...savedBinding,
          runId: first.runId,
          phaseToken: firstReview.phaseToken,
          reviewPhase: "review",
          revision: 7,
          sceneBindingDigest: "d".repeat(64),
          accepted: false,
        });
        await expect(
          admitAuthoringReview({
            ...savedBinding,
            runId: first.runId,
            reviewPhase: "final-review",
            expectedRevision: 7,
            expectedSceneBindingDigest: "d".repeat(64),
          }),
        ).rejects.toMatchObject({ code: "phase-conflict" });

        const secondReview = await admitAuthoringReview({
          ...savedBinding,
          runId: first.runId,
          reviewPhase: "review",
          expectedRevision: 7,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await completeAuthoringReview({
          ...savedBinding,
          runId: first.runId,
          phaseToken: secondReview.phaseToken,
          reviewPhase: "review",
          revision: 7,
          sceneBindingDigest: "d".repeat(64),
          accepted: false,
        });
        const finalReview = await admitAuthoringReview({
          ...savedBinding,
          runId: first.runId,
          reviewPhase: "final-review",
          expectedRevision: 7,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await completeAuthoringReview({
          ...savedBinding,
          runId: first.runId,
          phaseToken: finalReview.phaseToken,
          reviewPhase: "final-review",
          revision: 7,
          sceneBindingDigest: "d".repeat(64),
          accepted: false,
        });

        const fresh = await issueReviewOnlyAuthoringRun({
          ...firstRecovery,
          priorRunId: freshPriorRunId,
        });
        runIds.push(fresh.runId);
        expect(fresh.runId).not.toBe(first.runId);
        expect(fresh.trialRemaining).toBe(0);
        await expect(readAuthoringRun(fresh.runId)).resolves.toMatchObject({
          phase: "completed",
          remainingReviewSlots: 3,
          completedRevision: 7,
          completedSceneBindingDigest: "d".repeat(64),
        });

        await expect(
          issueReviewOnlyAuthoringRun({
            ...firstRecovery,
            priorRunId: exhaustedPriorRunId,
          }),
        ).rejects.toBeInstanceOf(TrialExhausted);
        const persisted = await pool!.query(
          "SELECT count(*)::int AS count FROM orbsie_authoring_runs WHERE identity_hash=$1 AND project_id=$2 AND request_fingerprint=$3",
          [
            savedBinding.identityHash,
            savedBinding.projectId,
            savedBinding.requestFingerprint,
          ],
        );
        expect(persisted.rows[0].count).toBe(2);
        await expect(readAuthoringRun(fresh.runId)).resolves.toMatchObject({
          phase: "completed",
          remainingReviewSlots: 3,
        });
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET expires_at=clock_timestamp()-interval '1 second' WHERE run_id=$1",
          [fresh.runId],
        );
        await expect(
          readReviewOnlyAuthoringRunForParent(freshPriorRunId),
        ).resolves.toMatchObject({ runId: fresh.runId, live: false });
      } finally {
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE run_id = ANY($1::uuid[]) OR recovered_from_run_id = ANY($2::uuid[])",
          [
            runIds,
            [firstRecovery.priorRunId, freshPriorRunId, exhaustedPriorRunId],
          ],
        );
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "admits only one concurrent recovery per prior run and rolls back the duplicate free claim",
    async () => {
      const prefix = `ledger:${Date.now()}:review-only-concurrent`;
      const trial = identity(prefix, 5);
      const priorRunId = randomUUID();
      const recovery = { ...binding(trial), priorRunId };
      const runIds: string[] = [];
      try {
        const results = await Promise.allSettled([
          issueReviewOnlyAuthoringRun(recovery),
          issueReviewOnlyAuthoringRun(recovery),
        ]);
        const admitted = results.filter(
          (
            result,
          ): result is PromiseFulfilledResult<
            Awaited<ReturnType<typeof issueReviewOnlyAuthoringRun>>
          > => result.status === "fulfilled",
        );
        const rejected = results.filter(
          (result): result is PromiseRejectedResult =>
            result.status === "rejected",
        );
        expect(admitted).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        expect(rejected[0].reason).toMatchObject({ code: "phase-conflict" });
        runIds.push(admitted[0].value.runId);

        const persisted = await pool!.query(
          "SELECT count(*)::int AS count FROM orbsie_authoring_runs WHERE recovered_from_run_id=$1",
          [priorRunId],
        );
        expect(persisted.rows[0].count).toBe(1);
        await expect(
          readReviewOnlyAuthoringRunForParent(priorRunId),
        ).resolves.toMatchObject({
          runId: admitted[0].value.runId,
          phase: "completed",
          remainingReviewSlots: 3,
          live: true,
        });
        const buckets = await pool!.query(
          "SELECT bucket,used FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2 ORDER BY bucket",
          [`${prefix}%`, `global:${prefix}`],
        );
        expect(buckets.rows).toEqual([
          { bucket: `global:${prefix}`, used: 1 },
          { bucket: `${prefix}:network`, used: 1 },
          { bucket: `${prefix}:visitor`, used: 1 },
        ]);
      } finally {
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE recovered_from_run_id=$1 OR run_id = ANY($2::uuid[])",
          [priorRunId, runIds],
        );
        await pool!.query(
          "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket=$2",
          [`${prefix}%`, `global:${prefix}`],
        );
      }
    },
    30000,
  );

  run(
    "migrates a legacy slot check, preserves prior rows, and can rerun the schema",
    async () => {
      const schema = await readFile("scripts/authoring-run-schema.sql", "utf8");
      const client = await pool!.connect();
      try {
        await client.query("BEGIN");
        await client.query("CREATE SCHEMA orbsie_ledger_legacy_test");
        await client.query(
          "SET LOCAL search_path TO orbsie_ledger_legacy_test",
        );
        await client.query(`
          CREATE TABLE orbsie_authoring_runs (
            run_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            provider text NOT NULL, identity_hash text, created_at timestamptz,
            expires_at timestamptz, remaining_review_slots smallint NOT NULL DEFAULT 2,
            CONSTRAINT orbsie_authoring_runs_remaining_review_slots_check
              CHECK (remaining_review_slots BETWEEN 0 AND 2)
          );
          INSERT INTO orbsie_authoring_runs (provider, remaining_review_slots)
          VALUES ('gateway', 1);
        `);
        await client.query(schema);
        await client.query(schema);
        await client.query(
          "INSERT INTO orbsie_authoring_runs (provider, review_profile, remaining_review_slots) VALUES ('gateway', 'extended', 9)",
        );
        const rows = await client.query(
          "SELECT review_profile, remaining_review_slots FROM orbsie_authoring_runs ORDER BY remaining_review_slots",
        );
        expect(rows.rows).toEqual([
          { review_profile: "standard", remaining_review_slots: 1 },
          { review_profile: "extended", remaining_review_slots: 9 },
        ]);
        const index = await client.query(
          "SELECT to_regclass('orbsie_authoring_runs_recovered_from_run_id_idx')::text AS name",
        );
        expect(index.rows[0].name).toBe(
          "orbsie_authoring_runs_recovered_from_run_id_idx",
        );
        await expect(
          client.query(
            "INSERT INTO orbsie_authoring_runs (provider, remaining_review_slots) VALUES ('gateway', 9)",
          ),
        ).rejects.toMatchObject({
          constraint: "orbsie_authoring_runs_review_profile_check",
        });
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    },
    30000,
  );
});

describe("free authoring run failure settlement in PostgreSQL", () => {
  async function usage(keys: string[]) {
    const result = await pool!.query<{ bucket: string; used: number }>(
      "SELECT bucket,used FROM orbsie_trial_usage WHERE bucket = ANY($1::text[]) ORDER BY bucket",
      [keys],
    );
    return Object.fromEntries(result.rows.map((row) => [row.bucket, row.used]));
  }
  async function cleanup(prefix: string, extra: string[] = []) {
    await pool!.query("DELETE FROM orbsie_authoring_runs WHERE project_id=$1", [
      `refund-${prefix}`,
    ]);
    await pool!.query(
      "DELETE FROM orbsie_trial_usage WHERE bucket LIKE $1 OR bucket = ANY($2::text[])",
      [`${prefix}%`, [`global:${prefix}`, ...extra]],
    );
  }
  function freeRun(prefix: string) {
    const trial = identity(prefix);
    return {
      trial,
      keys: trial.buckets.map(({ key }) => key),
      run: { ...binding(trial), projectId: `refund-${prefix}` },
    };
  }
  /** Expire a run long enough ago to lead the expired-run release order. */
  async function expireRun(runId: string, createdAt: string) {
    await pool!.query(
      "UPDATE orbsie_authoring_runs SET created_at=$2, expires_at=clock_timestamp()-interval '23 hours' WHERE run_id=$1",
      [runId, createdAt],
    );
  }
  /**
   * Make the server reject the next statement equal to `text`, with a real
   * error that aborts the transaction, as a lock or statement timeout does.
   */
  function failNextStatementOnServer(text: string) {
    let armed = true;
    state.database.mockReturnValue({
      query: pool!.query.bind(pool),
      connect: async () => {
        const client = await pool!.connect();
        const query = client.query.bind(client) as (
          text: string,
          values?: unknown[],
        ) => Promise<unknown>;
        return new Proxy(client, {
          get(target, property, receiver) {
            if (property !== "query")
              return Reflect.get(target, property, receiver);
            return (statement: string, values?: unknown[]) => {
              if (!armed || statement !== text) return query(statement, values);
              armed = false;
              return query("SELECT 1/0");
            };
          },
        });
      },
    });
    return () => state.database.mockReturnValue(pool);
  }

  run(
    "refunds a provider failure before output exactly once when failures race a completion",
    async () => {
      const prefix = `ledger:${Date.now()}:refund-race`;
      const { trial, keys, run: freeBinding } = freeRun(prefix);
      try {
        const issued = await issueAuthoringRun(freeBinding);
        const initial = {
          ...freeBinding,
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 0,
          sceneBindingDigest: "c".repeat(64),
        };
        const fail = () =>
          failAuthoringRun({ ...initial, providerFailedBeforeOutput: true });
        const [first, completion, second] = await Promise.allSettled([
          fail(),
          completeInitialAuthoringRun({
            ...initial,
            revision: 1,
            sceneBindingDigest: "d".repeat(64),
          }),
          fail(),
        ]);
        const failures = [first, second].filter(
          (result) => result.status === "fulfilled",
        );
        expect(failures).toHaveLength(1);
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "failed",
          remainingReviewSlots: 0,
        });
        if (completion.status === "fulfilled") {
          // The visitor got a scene: only the three review units return.
          expect(failures[0]).toMatchObject({
            value: { promptRefunded: false, sharedUnitsReturned: 3 },
          });
          expect(await usage(keys)).toEqual({
            [`${prefix}:visitor`]: 1,
            [`${prefix}:network`]: 1,
            [`global:${prefix}`]: 1,
          });
        } else {
          expect(failures[0]).toMatchObject({
            value: {
              promptRefunded: true,
              sharedUnitsReturned: FREE_AUTHORING_GLOBAL_UNITS,
              trialRemaining: 3,
            },
          });
          expect(await usage(keys)).toEqual({
            [`${prefix}:visitor`]: 0,
            [`${prefix}:network`]: 0,
            [`global:${prefix}`]: 0,
          });
        }
        expect(await trialRemaining(trial, FREE_AUTHORING_GLOBAL_UNITS)).toBe(
          completion.status === "fulfilled" ? 2 : 3,
        );
      } finally {
        await cleanup(prefix);
      }
    },
    30000,
  );

  run(
    "keeps a non-provider failure charged and releases only unspent review units",
    async () => {
      const prefix = `ledger:${Date.now()}:refund-release`;
      const { keys, run: freeBinding } = freeRun(prefix);
      try {
        const issued = await issueAuthoringRun(freeBinding);
        const initial = {
          ...freeBinding,
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 0,
          sceneBindingDigest: "c".repeat(64),
        };
        await expect(claimInitialContinuation(initial)).resolves.toEqual({
          remainingReviewCalls: 2,
        });
        await expect(failAuthoringRun(initial)).resolves.toMatchObject({
          promptRefunded: false,
          sharedUnitsReturned: 2,
        });
        expect(await usage(keys)).toEqual({
          [`${prefix}:visitor`]: 1,
          [`${prefix}:network`]: 1,
          [`global:${prefix}`]: 2,
        });
        await expect(
          failAuthoringRun({ ...initial, providerFailedBeforeOutput: true }),
        ).rejects.toMatchObject({ code: "token-mismatch" });
        expect(await usage(keys)).toEqual({
          [`${prefix}:visitor`]: 1,
          [`${prefix}:network`]: 1,
          [`global:${prefix}`]: 2,
        });
      } finally {
        await cleanup(prefix);
      }
    },
    30000,
  );

  run(
    "returns a failed review's unused units to the shared bucket of the run's creation day",
    async () => {
      const prefix = `ledger:${Date.now()}:refund-claim-day`;
      const claimDay = "2001-02-03";
      const { keys, run: freeBinding } = freeRun(prefix);
      try {
        await pool!.query(
          "INSERT INTO orbsie_trial_usage (bucket, used) VALUES ($1, 5)",
          [`global:${claimDay}`],
        );
        const issued = await issueAuthoringRun(freeBinding);
        const initial = {
          ...freeBinding,
          runId: issued.runId,
          phaseToken: issued.phaseToken,
        };
        await completeInitialAuthoringRun({
          ...initial,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        const review = await admitAuthoringReview({
          ...freeBinding,
          runId: issued.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        // The review route has no claim identity; the row's creation day
        // names the shared bucket its claim charged.
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET created_at=$2 WHERE run_id=$1",
          [issued.runId, `${claimDay}T12:00:00Z`],
        );
        const { trialIdentity: _trial, ...withoutClaim } = freeBinding;
        await expect(
          failAuthoringRun({
            ...withoutClaim,
            runId: issued.runId,
            phaseToken: review.phaseToken,
            revision: 1,
            sceneBindingDigest: "d".repeat(64),
            providerFailedBeforeOutput: true,
          }),
        ).resolves.toMatchObject({
          promptRefunded: false,
          sharedUnitsReturned: 2,
        });
        expect(await usage([...keys, `global:${claimDay}`])).toEqual({
          [`${prefix}:visitor`]: 1,
          [`${prefix}:network`]: 1,
          [`global:${prefix}`]: FREE_AUTHORING_GLOBAL_UNITS,
          [`global:${claimDay}`]: 3,
        });
      } finally {
        await cleanup(prefix, [`global:${claimDay}`]);
      }
    },
    30000,
  );

  run(
    "returns a finalized run's unspent review units once to its creation day's shared bucket",
    async () => {
      const prefix = `ledger:${Date.now()}:refund-finalized`;
      const claimDay = "2001-02-03";
      const { run: freeBinding } = freeRun(prefix);
      try {
        await pool!.query(
          "INSERT INTO orbsie_trial_usage (bucket, used) VALUES ($1, 5)",
          [`global:${claimDay}`],
        );
        const issued = await issueAuthoringRun(freeBinding);
        await completeInitialAuthoringRun({
          ...freeBinding,
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        const review = await admitAuthoringReview({
          ...freeBinding,
          runId: issued.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET created_at=$2 WHERE run_id=$1",
          [issued.runId, `${claimDay}T12:00:00Z`],
        );
        const completion = {
          ...freeBinding,
          runId: issued.runId,
          phaseToken: review.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        };
        await expect(
          completeAuthoringReview({
            ...completion,
            reviewPhase: "review",
            accepted: true,
          }),
        ).resolves.toMatchObject({ phase: "finalized" });
        await expect(failAuthoringRun(completion)).resolves.toMatchObject({
          sharedUnitsReturned: 0,
        });
        expect(await usage([`global:${claimDay}`, `global:${prefix}`])).toEqual(
          {
            [`global:${claimDay}`]: 3,
            [`global:${prefix}`]: FREE_AUTHORING_GLOBAL_UNITS,
          },
        );
      } finally {
        await cleanup(prefix, [`global:${claimDay}`]);
      }
    },
    30000,
  );

  run(
    "returns nothing for a run created within ten minutes of UTC midnight",
    async () => {
      const prefix = `ledger:${Date.now()}:refund-midnight`;
      const { run: freeBinding } = freeRun(prefix);
      const days = ["2001-02-03", "2001-02-04"];
      try {
        for (const day of days)
          await pool!.query(
            "INSERT INTO orbsie_trial_usage (bucket, used) VALUES ($1, 5)",
            [`global:${day}`],
          );
        const issued = await issueAuthoringRun(freeBinding);
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET created_at=$2 WHERE run_id=$1",
          [issued.runId, "2001-02-04T00:05:00Z"],
        );
        const { trialIdentity: _trial, ...withoutClaim } = freeBinding;
        await expect(
          failAuthoringRun({
            ...withoutClaim,
            runId: issued.runId,
            phaseToken: issued.phaseToken,
            revision: 0,
            sceneBindingDigest: "c".repeat(64),
          }),
        ).resolves.toMatchObject({ sharedUnitsReturned: 0 });
        expect(await usage(days.map((day) => `global:${day}`))).toEqual({
          "global:2001-02-03": 5,
          "global:2001-02-04": 5,
        });
      } finally {
        await cleanup(
          prefix,
          days.map((day) => `global:${day}`),
        );
      }
    },
    30000,
  );

  run(
    "releases a stale review's unused units when recovery reclaims it",
    async () => {
      const prefix = `ledger:${Date.now()}:refund-stale`;
      const claimDay = "2001-02-03";
      const { trial, run: freeBinding } = freeRun(prefix);
      try {
        await pool!.query(
          "INSERT INTO orbsie_trial_usage (bucket, used) VALUES ($1, 5)",
          [`global:${claimDay}`],
        );
        const issued = await issueAuthoringRun(freeBinding);
        await completeInitialAuthoringRun({
          ...freeBinding,
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        await admitAuthoringReview({
          ...freeBinding,
          runId: issued.runId,
          reviewPhase: "review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
        });
        await pool!.query(
          "UPDATE orbsie_authoring_runs SET created_at=$2, updated_at=clock_timestamp()-interval '1 hour' WHERE run_id=$1",
          [issued.runId, `${claimDay}T12:00:00Z`],
        );
        const child = await issueReviewOnlyAuthoringRun({
          ...freeBinding,
          trialIdentity: trial,
          priorRunId: issued.runId,
          reclaimStaleReview: true,
          initialRevision: 1,
          initialSceneDigest: "d".repeat(64),
        });
        expect(child.trialRemaining).toBe(1);
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "failed",
          remainingReviewSlots: 0,
        });
        expect(
          await usage([
            `global:${claimDay}`,
            `global:${prefix}`,
            `${prefix}:visitor`,
          ]),
        ).toEqual({
          [`global:${claimDay}`]: 3,
          [`global:${prefix}`]: FREE_AUTHORING_GLOBAL_UNITS + 1,
          [`${prefix}:visitor`]: 2,
        });
      } finally {
        await pool!.query(
          "DELETE FROM orbsie_authoring_runs WHERE recovered_from_run_id IN (SELECT run_id FROM orbsie_authoring_runs WHERE project_id=$1)",
          [`refund-${prefix}`],
        );
        await cleanup(prefix, [`global:${claimDay}`]);
      }
    },
    30000,
  );

  run(
    "returns an expired free run's unused units once at the next free admission",
    async () => {
      const prefix = `ledger:${Date.now()}:refund-expired`;
      const claimDay = "2001-03-05";
      const { run: freeBinding } = freeRun(prefix);
      const next = freeRun(`${prefix}-next`);
      try {
        await pool!.query(
          "INSERT INTO orbsie_trial_usage (bucket, used) VALUES ($1, 5)",
          [`global:${claimDay}`],
        );
        const issued = await issueAuthoringRun(freeBinding);
        await completeInitialAuthoringRun({
          ...freeBinding,
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        });
        await expireRun(issued.runId, `${claimDay}T12:00:00Z`);

        await issueAuthoringRun(next.run);
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "completed",
          remainingReviewSlots: 0,
          live: false,
        });
        expect(await usage([`global:${claimDay}`])).toEqual({
          [`global:${claimDay}`]: 2,
        });

        await issueAuthoringRun(next.run);
        expect(
          await usage([`global:${claimDay}`, `global:${prefix}-next`]),
        ).toEqual({
          [`global:${claimDay}`]: 2,
          [`global:${prefix}-next`]: 2 * FREE_AUTHORING_GLOBAL_UNITS,
        });
      } finally {
        await cleanup(`${prefix}-next`);
        await cleanup(prefix, [`global:${claimDay}`]);
      }
    },
    30000,
  );

  run(
    "returns expired free reservations on request, once",
    async () => {
      const prefix = `ledger:${Date.now()}:refund-expired-request`;
      const claimDay = "2001-03-07";
      const { run: freeBinding } = freeRun(prefix);
      try {
        await pool!.query(
          "INSERT INTO orbsie_trial_usage (bucket, used) VALUES ($1, 5)",
          [`global:${claimDay}`],
        );
        const issued = await issueAuthoringRun(freeBinding);
        await expireRun(issued.runId, `${claimDay}T12:00:00Z`);

        // Other suites' expired runs may come back too; this one is first.
        await expect(
          releaseExpiredFreeAuthoringRuns(),
        ).resolves.toBeGreaterThanOrEqual(3);
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "active",
          remainingReviewSlots: 0,
        });
        expect(await usage([`global:${claimDay}`])).toEqual({
          [`global:${claimDay}`]: 2,
        });
        await releaseExpiredFreeAuthoringRuns();
        expect(await usage([`global:${claimDay}`])).toEqual({
          [`global:${claimDay}`]: 2,
        });
      } finally {
        await cleanup(prefix, [`global:${claimDay}`]);
      }
    },
    30000,
  );

  run(
    "commits a free failure whose refund fails and releases its units after expiry",
    async () => {
      const prefix = `ledger:${Date.now()}:refund-savepoint`;
      const claimDay = "2001-03-06";
      const { keys, run: freeBinding } = freeRun(prefix);
      const next = freeRun(`${prefix}-next`);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      let restore = () => {};
      try {
        await pool!.query(
          "INSERT INTO orbsie_trial_usage (bucket, used) VALUES ($1, 5)",
          [`global:${claimDay}`],
        );
        const issued = await issueAuthoringRun(freeBinding);
        restore = failNextStatementOnServer(
          "SELECT used FROM orbsie_trial_usage WHERE bucket=$1 FOR UPDATE",
        );
        await expect(
          failAuthoringRun({
            ...freeBinding,
            runId: issued.runId,
            phaseToken: issued.phaseToken,
            revision: 0,
            sceneBindingDigest: "c".repeat(64),
            providerFailedBeforeOutput: true,
          }),
        ).resolves.toMatchObject({
          phase: "failed",
          promptRefunded: false,
          sharedUnitsReturned: 0,
        });
        restore();
        expect(warn).toHaveBeenCalledWith(
          JSON.stringify({
            type: "free_authoring_units_unreturned",
            runId: issued.runId,
            code: "22012",
          }),
        );
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "failed",
          remainingReviewSlots: 3,
        });
        expect(await usage(keys)).toEqual({
          [`${prefix}:visitor`]: 1,
          [`${prefix}:network`]: 1,
          [`global:${prefix}`]: FREE_AUTHORING_GLOBAL_UNITS,
        });

        await expireRun(issued.runId, `${claimDay}T12:00:00Z`);
        await issueAuthoringRun(next.run);
        await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
          phase: "failed",
          remainingReviewSlots: 0,
        });
        expect(await usage([`global:${claimDay}`])).toEqual({
          [`global:${claimDay}`]: 2,
        });
      } finally {
        restore();
        warn.mockRestore();
        await cleanup(`${prefix}-next`);
        await cleanup(prefix, [`global:${claimDay}`]);
      }
    },
    30000,
  );
});
