import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";

const state = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("../src/lib/server/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/server/auth")>()),
  database: state.database,
}));

import {
  admitAuthoringReview,
  AuthoringRunLedgerError,
  claimExtendedInitialRepair,
  claimInitialContinuation,
  completeAuthoringReview,
  completeInitialAuthoringRun,
  failAuthoringRun,
  FREE_AUTHORING_GLOBAL_UNITS,
  issueAuthoringRun,
  issueReviewOnlyAuthoringRun,
  readAuthoringRun,
} from "../src/lib/server/authoring-run-ledger";
import { withDatabaseTransaction } from "../src/lib/server/trial";

const binding = {
  identityHash: "a".repeat(64),
  projectId: "project-1",
  provider: "openrouter" as const,
  model: "openai/gpt-5.6-luna",
  effort: "medium" as const,
  requestFingerprint: "b".repeat(64),
};
const extendedBinding = {
  ...binding,
  provider: "gateway",
  reviewProfile: "extended",
} as const;

const archivedCandidateSelect =
  /^SELECT response FROM orbsie_extended_review_results\s+WHERE run_id=\$1 AND expires_at > clock_timestamp\(\)$/;

type ArchivedReview = {
  runId: string;
  expiresAt: Date;
  response: string;
};

function fakeDatabase(
  options: {
    failLedgerInsert?: boolean;
    expired?: boolean;
    rollbackFails?: boolean;
    onInitialSlotUpdate?: () => void;
  } = {},
) {
  let ledger: Record<string, unknown> | null = null;
  let trialUsage = new Map<string, number>();
  let archivedReviews: ArchivedReview[] = [];
  let snapshot: {
    ledger: Record<string, unknown> | null;
    trialUsage: Map<string, number>;
    archivedReviews: ArchivedReview[];
  } | null = null;
  let rolledBack = false;
  const query = vi.fn(async (text: string, params: unknown[] = []) => {
    if (text === "BEGIN") {
      snapshot = {
        ledger: ledger && { ...ledger },
        trialUsage: new Map(trialUsage),
        archivedReviews: [...archivedReviews],
      };
      return { rows: [] };
    }
    if (text === "COMMIT") {
      snapshot = null;
      return { rows: [] };
    }
    if (text === "ROLLBACK") {
      if (options.rollbackFails) throw Error("synthetic rollback failure");
      rolledBack = true;
      if (snapshot) {
        ledger = snapshot.ledger && { ...snapshot.ledger };
        trialUsage = new Map(snapshot.trialUsage);
        archivedReviews = snapshot.archivedReviews;
      }
      snapshot = null;
      return { rows: [] };
    }
    if (text.startsWith("SET LOCAL ")) return { rows: [] };
    if (/^(SAVEPOINT|RELEASE SAVEPOINT) \w+$/.test(text)) return { rows: [] };
    // The single synthetic run is never expired, so a free admission's
    // release of expired free runs finds none.
    if (text.includes("FOR UPDATE SKIP LOCKED") && text.includes("'free'"))
      return { rows: [] };
    if (text.startsWith("DELETE FROM orbsie_extended_review_results"))
      return { rows: [] };
    if (archivedCandidateSelect.test(text)) {
      return {
        rows: archivedReviews
          .filter(
            (row) =>
              row.runId === params[0] && row.expiresAt.getTime() > Date.now(),
          )
          .map(({ response }) => ({ response })),
      };
    }
    if (text.startsWith("INSERT INTO orbsie_extended_review_results")) {
      if (!ledger || ledger.run_id !== params[0])
        return { rowCount: 0, rows: [] };
      archivedReviews.push({
        runId: String(params[0]),
        expiresAt: ledger.expires_at as Date,
        response: String(params[5]),
      });
      return { rowCount: 1, rows: [] };
    }
    if (text.startsWith("INSERT INTO orbsie_trial_usage")) {
      const key = String(params[0]);
      if (!trialUsage.has(key)) trialUsage.set(key, 0);
      return { rows: [] };
    }
    if (text.startsWith("SELECT used FROM orbsie_trial_usage")) {
      const key = String(params[0]);
      return { rows: [{ used: trialUsage.get(key) ?? 0 }] };
    }
    if (text.startsWith("UPDATE orbsie_trial_usage")) {
      const keys = params[0] as string[];
      const units = Number(params[1]);
      const rows = keys.map((key) => {
        const next =
          (trialUsage.get(key) ?? 0) + (key.startsWith("global:") ? units : 1);
        trialUsage.set(key, next);
        return { bucket: key, used: next };
      });
      return { rows, rowCount: rows.length };
    }
    if (text.startsWith("INSERT INTO orbsie_authoring_runs")) {
      if (options.failLedgerInsert) throw Error("synthetic ledger failure");
      ledger = {
        run_id: String(params[0]),
        identity_hash: String(params[1]),
        project_id: String(params[2]),
        provider: String(params[3]),
        model: String(params[4]),
        effort: params[5] ?? null,
        request_fingerprint: String(params[6]),
        review_profile: params[12] ?? "standard",
        initial_revision: Number(params[7]),
        initial_scene_digest: String(params[8]),
        phase: "active",
        remaining_review_slots: Number(params[9]),
        phase_token_hash: String(params[10]),
        phase_token_expires_at: new Date(Date.now() + 900_000),
        completed_revision: null,
        completed_scene_digest: null,
        expires_at: new Date(Date.now() + 900_000),
      };
      return { rowCount: 1, rows: [{ expires_at: ledger.expires_at }] };
    }
    if (text.startsWith("SELECT run_id FROM orbsie_authoring_runs")) {
      return {
        rows:
          ledger?.run_id === params[0] && ledger?.review_profile === "extended"
            ? [{ run_id: ledger.run_id }]
            : [],
      };
    }
    if (
      text.includes("FROM orbsie_authoring_runs") &&
      text.includes("FOR UPDATE")
    ) {
      if (!ledger) return { rows: [] };
      return {
        rows: [
          {
            ...ledger,
            live: !options.expired,
            token_live: !options.expired && !!ledger.phase_token_hash,
          },
        ],
      };
    }
    if (
      text.includes("FROM orbsie_authoring_runs") &&
      text.includes("WHERE run_id=$1")
    ) {
      return ledger ? { rows: [{ ...ledger, live: true }] } : { rows: [] };
    }
    if (text.includes("SET phase='completed'")) {
      if (!ledger) return { rowCount: 0, rows: [] };
      ledger.phase = "completed";
      ledger.completed_revision = Number(params[1]);
      ledger.completed_scene_digest = String(params[2]);
      return { rowCount: 1, rows: [] };
    }
    if (text.includes("SET phase='failed'")) {
      if (!ledger) return { rowCount: 0, rows: [] };
      ledger.phase = "failed";
      ledger.phase_token_hash = null;
      return { rowCount: 1, rows: [] };
    }
    if (text.includes("SET remaining_review_slots=remaining_review_slots-1,")) {
      if (
        !ledger ||
        ledger.phase !== "active" ||
        (params[1] !== undefined && ledger.remaining_review_slots !== params[1])
      )
        return { rowCount: 0, rows: [] };
      ledger.remaining_review_slots = Number(ledger.remaining_review_slots) - 1;
      options.onInitialSlotUpdate?.();
      return {
        rowCount: 1,
        rows: [{ remaining_review_slots: ledger.remaining_review_slots }],
      };
    }
    if (
      text.includes(
        "SET phase=$2,remaining_review_slots=remaining_review_slots-1",
      )
    ) {
      if (!ledger) return { rowCount: 0, rows: [] };
      ledger.phase = String(params[1]);
      ledger.remaining_review_slots = Number(ledger.remaining_review_slots) - 1;
      ledger.phase_token_hash = String(params[2]);
      return { rowCount: 1, rows: [] };
    }
    if (text.includes("SET phase=$2,remaining_review_slots=$3,")) {
      if (!ledger) return { rowCount: 0, rows: [] };
      ledger.phase = String(params[1]);
      ledger.remaining_review_slots = Number(params[2]);
      ledger.completed_revision = Number(params[3]);
      ledger.completed_scene_digest = String(params[4]);
      if (params[6]) {
        ledger.phase_token_hash = null;
        ledger.phase_token_expires_at = null;
      }
      return { rowCount: 1, rows: [] };
    }
    throw Error(`Unhandled synthetic query: ${text}`);
  });
  const client = { query, release: vi.fn() };
  state.database.mockReturnValue({
    connect: vi.fn(async () => client),
    query,
    release: client.release,
  });
  return {
    query,
    release: client.release,
    get ledger() {
      return ledger;
    },
    get trialUsage() {
      return trialUsage;
    },
    get archivedReviews() {
      return archivedReviews;
    },
    get rolledBack() {
      return rolledBack;
    },
  };
}

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-authoring-secret");
});

describe("internal authoring-run ledger", () => {
  it.each([
    { profile: "standard", initial: binding, remaining: [2, 1] },
    { profile: "extended", initial: extendedBinding, remaining: [8, 7] },
  ])(
    "spends at most two reserved $profile calls and retains the remaining review balance",
    async ({ initial, remaining }) => {
      fakeDatabase();
      const issued = await issueAuthoringRun({
        ...initial,
        initialRevision: 1,
        initialSceneDigest: "c".repeat(64),
      });
      const claim = {
        ...initial,
        runId: issued.runId,
        phaseToken: issued.phaseToken,
      };
      for (const remainingReviewCalls of remaining)
        await expect(claimInitialContinuation(claim)).resolves.toEqual({
          remainingReviewCalls,
        });
      await expect(claimInitialContinuation(claim)).resolves.toBe(false);
      const revision = 2;
      const sceneBindingDigest = "d".repeat(64);
      await completeInitialAuthoringRun({
        ...claim,
        revision,
        sceneBindingDigest,
      });
      const review = await admitAuthoringReview({
        ...claim,
        reviewPhase: remaining[1] === 1 ? "final-review" : "review",
        expectedRevision: revision,
        expectedSceneBindingDigest: sceneBindingDigest,
      });
      expect(review.remainingReviewSlots).toBe(remaining[1] - 1);
    },
  );

  it("counts a legacy Extended repair against the two initial continuation calls", async () => {
    fakeDatabase();
    const issued = await issueAuthoringRun({
      ...extendedBinding,
      initialRevision: 1,
      initialSceneDigest: "c".repeat(64),
    });
    const claim = {
      ...extendedBinding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
    };
    await expect(claimExtendedInitialRepair(claim)).resolves.toBe(true);
    await expect(claimExtendedInitialRepair(claim)).resolves.toBe(false);
    await expect(claimInitialContinuation(claim)).resolves.toEqual({
      remainingReviewCalls: 7,
    });
    await expect(claimInitialContinuation(claim)).resolves.toBe(false);
  });

  it("denies claims with the wrong binding, token, expired run, or a completed initial phase", async () => {
    const options = { expired: false };
    const database = fakeDatabase(options);
    const issued = await issueAuthoringRun({
      ...binding,
      initialRevision: 1,
      initialSceneDigest: "c".repeat(64),
    });
    const claim = {
      ...binding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
    };
    await expect(
      claimInitialContinuation({
        ...claim,
        requestFingerprint: "1".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "binding-mismatch" });
    await expect(
      claimInitialContinuation({
        ...claim,
        phaseToken: "wrong-token-that-is-long-enough-000000000000",
      }),
    ).rejects.toMatchObject({ code: "token-mismatch" });
    options.expired = true;
    await expect(claimInitialContinuation(claim)).rejects.toMatchObject({
      code: "expired",
    });
    options.expired = false;
    await completeInitialAuthoringRun({
      ...claim,
      revision: 2,
      sceneBindingDigest: "d".repeat(64),
    });
    await expect(claimInitialContinuation(claim)).resolves.toBe(false);
    expect(database.ledger?.remaining_review_slots).toBe(3);
  });

  it("rolls back a slot update when the claim aborts before commit", async () => {
    const controller = new AbortController();
    const cancellation = Error("Cancel the initial continuation");
    const database = fakeDatabase({
      onInitialSlotUpdate: () => controller.abort(cancellation),
    });
    const issued = await issueAuthoringRun({
      ...binding,
      initialRevision: 1,
      initialSceneDigest: "c".repeat(64),
    });
    const claim = {
      ...binding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
      signal: controller.signal,
    };
    await expect(claimInitialContinuation(claim)).rejects.toBe(cancellation);
    expect(database.rolledBack).toBe(true);
    expect(database.ledger?.remaining_review_slots).toBe(3);
    database.query.mockClear();
    await expect(claimInitialContinuation(claim)).rejects.toBe(cancellation);
    expect(database.query).not.toHaveBeenCalled();
  });

  it("fences initial completion, review admission, and finalization by phase token", async () => {
    const database = fakeDatabase();
    const issued = await issueAuthoringRun({
      ...binding,
      initialRevision: 1,
      initialSceneDigest: "c".repeat(64),
    });
    expect(database.ledger?.phase_token_hash).not.toBe(issued.phaseToken);
    expect(database.ledger?.remaining_review_slots).toBe(3);
    expect(database.ledger?.review_profile).toBe("standard");

    await expect(
      completeInitialAuthoringRun({
        ...binding,
        runId: issued.runId,
        phaseToken: "wrong-token-that-is-long-enough-000000000000",
        revision: 2,
        sceneBindingDigest: "d".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "token-mismatch" });
    await completeInitialAuthoringRun({
      ...binding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
      revision: 2,
      sceneBindingDigest: "d".repeat(64),
    });
    expect((await readAuthoringRun(issued.runId)).phase).toBe("completed");

    const first = await admitAuthoringReview({
      ...binding,
      runId: issued.runId,
      reviewPhase: "review",
      expectedRevision: 2,
      expectedSceneBindingDigest: "d".repeat(64),
    });
    expect(database.ledger?.remaining_review_slots).toBe(2);
    expect(first.seenCandidateDigests).toBeUndefined();
    await expect(
      completeAuthoringReview({
        ...binding,
        runId: issued.runId,
        phaseToken: first.phaseToken,
        reviewPhase: "unexpected" as unknown as "review",
        revision: 2,
        sceneBindingDigest: "d".repeat(64),
        accepted: "yes" as unknown as boolean,
      }),
    ).rejects.toMatchObject({ code: "invalid-input" });
    await expect(
      completeAuthoringReview({
        ...binding,
        runId: issued.runId,
        phaseToken: first.phaseToken,
        reviewPhase: "review",
        revision: 2,
        sceneBindingDigest: "d".repeat(64),
        accepted: "yes" as unknown as boolean,
      }),
    ).rejects.toMatchObject({ code: "invalid-input" });
    await expect(
      admitAuthoringReview({
        ...binding,
        runId: issued.runId,
        reviewPhase: "review",
        expectedRevision: 2,
        expectedSceneBindingDigest: "d".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "phase-conflict" });
    await expect(
      completeInitialAuthoringRun({
        ...binding,
        runId: issued.runId,
        phaseToken: issued.phaseToken,
        revision: 2,
        sceneBindingDigest: "d".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "token-mismatch" });
    await completeAuthoringReview({
      ...binding,
      runId: issued.runId,
      phaseToken: first.phaseToken,
      reviewPhase: "review",
      revision: 3,
      sceneBindingDigest: "e".repeat(64),
      accepted: false,
    });
    await expect(
      admitAuthoringReview({
        ...binding,
        runId: issued.runId,
        reviewPhase: "final-review",
        expectedRevision: 3,
        expectedSceneBindingDigest: "e".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "phase-conflict" });
    await expect(
      completeAuthoringReview({
        ...binding,
        runId: issued.runId,
        phaseToken: first.phaseToken,
        reviewPhase: "review",
        revision: 3,
        sceneBindingDigest: "e".repeat(64),
        accepted: false,
      }),
    ).rejects.toMatchObject({ code: "phase-conflict" });

    const second = await admitAuthoringReview({
      ...binding,
      runId: issued.runId,
      reviewPhase: "review",
      expectedRevision: 3,
      expectedSceneBindingDigest: "e".repeat(64),
    });
    expect(database.ledger?.remaining_review_slots).toBe(1);
    await expect(
      completeAuthoringReview({
        ...binding,
        runId: issued.runId,
        phaseToken: first.phaseToken,
        reviewPhase: "review",
        revision: 3,
        sceneBindingDigest: "e".repeat(64),
        accepted: false,
      }),
    ).rejects.toMatchObject({ code: "token-mismatch" });
    await completeAuthoringReview({
      ...binding,
      runId: issued.runId,
      phaseToken: second.phaseToken,
      reviewPhase: "review",
      revision: 4,
      sceneBindingDigest: "f".repeat(64),
      accepted: false,
    });
    await expect(
      admitAuthoringReview({
        ...binding,
        runId: issued.runId,
        reviewPhase: "review",
        expectedRevision: 4,
        expectedSceneBindingDigest: "f".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "phase-conflict" });
    const final = await admitAuthoringReview({
      ...binding,
      runId: issued.runId,
      reviewPhase: "final-review",
      expectedRevision: 4,
      expectedSceneBindingDigest: "f".repeat(64),
    });
    expect(database.ledger?.remaining_review_slots).toBe(0);
    await expect(
      failAuthoringRun({
        ...binding,
        runId: issued.runId,
        phaseToken: second.phaseToken,
        revision: 4,
        sceneBindingDigest: "f".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "token-mismatch" });
    expect((await readAuthoringRun(issued.runId)).phase).toBe("final-review");
    await completeAuthoringReview({
      ...binding,
      runId: issued.runId,
      phaseToken: final.phaseToken,
      reviewPhase: "final-review",
      revision: 4,
      sceneBindingDigest: "f".repeat(64),
      accepted: true,
    });
    await expect(
      admitAuthoringReview({
        ...binding,
        runId: issued.runId,
        reviewPhase: "final-review",
        expectedRevision: 4,
        expectedSceneBindingDigest: "f".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "phase-conflict" });
  });

  it.each([binding, extendedBinding])(
    "terminalizes an accepted first review for $provider",
    async (binding) => {
      const database = fakeDatabase();
      const issued = await issueAuthoringRun({
        ...binding,
        initialRevision: 1,
        initialSceneDigest: "c".repeat(64),
      });
      await completeInitialAuthoringRun({
        ...binding,
        runId: issued.runId,
        phaseToken: issued.phaseToken,
        revision: 1,
        sceneBindingDigest: "d".repeat(64),
      });
      const review = await admitAuthoringReview({
        ...binding,
        runId: issued.runId,
        reviewPhase: "review",
        expectedRevision: 1,
        expectedSceneBindingDigest: "d".repeat(64),
      });
      await completeAuthoringReview({
        ...binding,
        runId: issued.runId,
        phaseToken: review.phaseToken,
        reviewPhase: "review",
        revision: 1,
        sceneBindingDigest: "d".repeat(64),
        accepted: true,
      });
      expect(database.ledger?.phase).toBe("finalized");
      expect(database.ledger?.remaining_review_slots).toBe(0);
      await failAuthoringRun({
        ...binding,
        runId: issued.runId,
        phaseToken: review.phaseToken,
        revision: 1,
        sceneBindingDigest: "d".repeat(64),
      });
      expect(database.ledger?.phase).toBe("failed");
      await expect(
        failAuthoringRun({
          ...binding,
          runId: issued.runId,
          phaseToken: review.phaseToken,
          revision: 1,
          sceneBindingDigest: "d".repeat(64),
        }),
      ).rejects.toMatchObject({ code: "token-mismatch" });
      await expect(
        admitAuthoringReview({
          ...binding,
          runId: issued.runId,
          reviewPhase: "final-review",
          expectedRevision: 1,
          expectedSceneBindingDigest: "d".repeat(64),
        }),
      ).rejects.toMatchObject({ code: "phase-conflict" });
    },
  );

  it("reserves the ninth extended review for an immutable final verdict", async () => {
    const database = fakeDatabase();
    let revision = 1;
    let sceneBindingDigest = "1".repeat(64);
    const issued = await issueAuthoringRun({
      ...extendedBinding,
      initialRevision: revision,
      initialSceneDigest: sceneBindingDigest,
    });
    const runBinding = { ...extendedBinding, runId: issued.runId };
    await completeInitialAuthoringRun({
      ...runBinding,
      phaseToken: issued.phaseToken,
      revision,
      sceneBindingDigest,
    });
    await expect(readAuthoringRun(issued.runId)).resolves.toMatchObject({
      reviewProfile: "extended",
      remainingReviewSlots: 9,
    });
    const admit = (reviewPhase: "review" | "final-review") =>
      admitAuthoringReview({
        ...runBinding,
        reviewPhase,
        expectedRevision: revision,
        expectedSceneBindingDigest: sceneBindingDigest,
      });

    await expect(
      admitAuthoringReview({
        ...runBinding,
        reviewProfile: "standard",
        reviewPhase: "review",
        expectedRevision: revision,
        expectedSceneBindingDigest: sceneBindingDigest,
      }),
    ).rejects.toMatchObject({ code: "binding-mismatch" });
    let previousToken = issued.phaseToken;
    for (let correction = 1; correction <= 8; correction += 1) {
      await expect(admit("final-review")).rejects.toMatchObject({
        code: "phase-conflict",
      });
      const {
        phaseToken,
        remainingReviewSlots,
        expiresAt,
        seenCandidateDigests,
      } = await admit("review");
      expect(remainingReviewSlots).toBe(9 - correction);
      expect(expiresAt).toEqual(issued.expiresAt);
      expect(seenCandidateDigests).toEqual([]);
      revision += 1;
      sceneBindingDigest = revision.toString().repeat(64);
      const completion = {
        ...runBinding,
        reviewPhase: "review" as const,
        revision,
        sceneBindingDigest,
        accepted: false,
      };
      await expect(
        completeAuthoringReview({ ...completion, phaseToken: previousToken }),
      ).rejects.toMatchObject({ code: "token-mismatch" });
      await completeAuthoringReview({ ...completion, phaseToken });
      previousToken = phaseToken;
    }
    await expect(admit("review")).rejects.toMatchObject({
      code: "phase-conflict",
    });
    const final = await admit("final-review");
    expect(final.remainingReviewSlots).toBe(0);
    expect(final.expiresAt).toEqual(issued.expiresAt);
    expect(final.seenCandidateDigests).toBeUndefined();
    expect(
      database.query.mock.calls.filter(([sql]) =>
        archivedCandidateSelect.test(sql),
      ),
    ).toHaveLength(8);
    const verdict = {
      ...runBinding,
      phaseToken: final.phaseToken,
      reviewPhase: final.reviewPhase,
      revision,
      sceneBindingDigest,
      accepted: false,
    };
    await expect(
      completeAuthoringReview({ ...verdict, revision: revision + 1 }),
    ).rejects.toMatchObject({ code: "revision-mismatch" });
    await expect(completeAuthoringReview(verdict)).resolves.toMatchObject({
      phase: "finalized",
    });
    await expect(admit("final-review")).rejects.toMatchObject({
      code: "phase-conflict",
    });
  });

  it("uses only live candidate digests from the same run to forgo a repeated correction", async () => {
    const database = fakeDatabase();
    const initial = { revision: 1, digest: "1".repeat(64) };
    const corrected = { revision: 3, digest: "3".repeat(64) };
    const issued = await issueAuthoringRun({
      ...extendedBinding,
      initialRevision: 0,
      initialSceneDigest: "0".repeat(64),
    });
    const runBinding = { ...extendedBinding, runId: issued.runId };
    await completeInitialAuthoringRun({
      ...runBinding,
      phaseToken: issued.phaseToken,
      revision: initial.revision,
      sceneBindingDigest: initial.digest,
    });
    const admit = (scene: typeof initial) =>
      admitAuthoringReview({
        ...runBinding,
        reviewPhase: "review",
        expectedRevision: scene.revision,
        expectedSceneBindingDigest: scene.digest,
      });
    const first = await admit(initial);
    expect(first.seenCandidateDigests).toEqual([]);

    const originalCandidate = "a".repeat(64);
    const correctedCandidate = "b".repeat(64);
    const foreignCandidate = "c".repeat(64);
    const expiredCandidate = "d".repeat(64);
    const correction = { type: "set_environment", sky: "#99bbdd" } as const;
    const verdict = {
      version: 1 as const,
      projectId: runBinding.projectId,
      scope: "structural-only" as const,
      verdict: "revise" as const,
      summary: "The sky was reviewed.",
      issues: [{ summary: "Check the sky color.", entityIds: [] }],
    };
    await completeAuthoringReview({
      ...runBinding,
      phaseToken: first.phaseToken,
      reviewPhase: "review",
      revision: corrected.revision,
      sceneBindingDigest: corrected.digest,
      accepted: false,
      candidateDigests: {
        before: originalCandidate,
        after: correctedCandidate,
      },
      response: {
        ...corrected,
        binding: corrected,
        review: {
          ...verdict,
          reviewedRevision: initial.revision,
          corrections: [correction],
        },
        corrections: [
          correction,
          { type: "commit_revision", message: "Correct the sky." },
        ],
        scope: verdict.scope,
        remainingCalls: 8,
      },
    });
    database.archivedReviews.push(
      {
        runId: "00000000-0000-4000-8000-000000000000",
        expiresAt: issued.expiresAt,
        response: JSON.stringify({
          candidateDigests: { after: foreignCandidate },
        }),
      },
      {
        runId: issued.runId,
        expiresAt: new Date(0),
        response: JSON.stringify({
          candidateDigests: { after: expiredCandidate },
        }),
      },
    );

    const second = await admit(corrected);
    expect(second.seenCandidateDigests).toEqual([
      originalCandidate,
      correctedCandidate,
    ]);
    expect(second.remainingReviewSlots).toBe(7);
    const forgoCorrection = (proposedCandidate: string) =>
      completeAuthoringReview({
        ...runBinding,
        phaseToken: second.phaseToken,
        reviewPhase: "review",
        revision: corrected.revision,
        sceneBindingDigest: corrected.digest,
        accepted: false,
        candidateDigests: {
          before: correctedCandidate,
          after: proposedCandidate,
        },
        response: {
          ...corrected,
          binding: corrected,
          review: {
            ...verdict,
            reviewedRevision: corrected.revision,
            corrections: [],
          },
          corrections: [],
          scope: verdict.scope,
          remainingCalls: 0,
          stopReason: "repeated-candidate",
        },
      });
    for (const candidate of [foreignCandidate, expiredCandidate]) {
      await expect(forgoCorrection(candidate)).rejects.toMatchObject({
        code: "invalid-input",
        message: "The proposed scene does not repeat an archived candidate.",
      });
    }
    await expect(forgoCorrection(originalCandidate)).resolves.toMatchObject({
      phase: "finalized",
    });
    expect(database.ledger).toMatchObject({
      remaining_review_slots: 0,
      completed_revision: corrected.revision,
      completed_scene_digest: corrected.digest,
      expires_at: issued.expiresAt,
    });
  });

  it("rejects extended review for other providers and rejects standard recovery of an extended parent", async () => {
    const database = fakeDatabase();
    const issue = {
      ...extendedBinding,
      initialRevision: 0,
      initialSceneDigest: "c".repeat(64),
    };
    for (const provider of ["free", "chatgpt"] as const) {
      await expect(
        issueAuthoringRun({ ...issue, provider }),
      ).rejects.toMatchObject({ code: "invalid-input" });
    }
    expect(database.query).not.toHaveBeenCalled();
    const issued = await issueAuthoringRun(issue);
    await failAuthoringRun({
      ...extendedBinding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
      revision: issue.initialRevision,
      sceneBindingDigest: issue.initialSceneDigest,
    });
    const recovery = { ...issue, priorRunId: issued.runId };
    await expect(issueReviewOnlyAuthoringRun(recovery)).rejects.toMatchObject({
      code: "invalid-input",
    });
    await expect(
      issueReviewOnlyAuthoringRun({ ...recovery, reviewProfile: "standard" }),
    ).rejects.toMatchObject({ code: "binding-mismatch" });
    expect(database.ledger?.run_id).toBe(issued.runId);
    expect(database.trialUsage.size).toBe(0);
  });

  it("keeps the final review verdict-only", async () => {
    const database = fakeDatabase();
    const issued = await issueAuthoringRun({
      ...binding,
      initialRevision: 1,
      initialSceneDigest: "c".repeat(64),
    });
    await completeInitialAuthoringRun({
      ...binding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
      revision: 1,
      sceneBindingDigest: "d".repeat(64),
    });
    const first = await admitAuthoringReview({
      ...binding,
      runId: issued.runId,
      reviewPhase: "review",
      expectedRevision: 1,
      expectedSceneBindingDigest: "d".repeat(64),
    });
    await completeAuthoringReview({
      ...binding,
      runId: issued.runId,
      phaseToken: first.phaseToken,
      reviewPhase: "review",
      revision: 2,
      sceneBindingDigest: "e".repeat(64),
      accepted: false,
    });
    const second = await admitAuthoringReview({
      ...binding,
      runId: issued.runId,
      reviewPhase: "review",
      expectedRevision: 2,
      expectedSceneBindingDigest: "e".repeat(64),
    });
    await completeAuthoringReview({
      ...binding,
      runId: issued.runId,
      phaseToken: second.phaseToken,
      reviewPhase: "review",
      revision: 3,
      sceneBindingDigest: "f".repeat(64),
      accepted: false,
    });
    const final = await admitAuthoringReview({
      ...binding,
      runId: issued.runId,
      reviewPhase: "final-review",
      expectedRevision: 3,
      expectedSceneBindingDigest: "f".repeat(64),
    });
    await expect(
      completeAuthoringReview({
        ...binding,
        runId: issued.runId,
        phaseToken: final.phaseToken,
        reviewPhase: "final-review",
        revision: 4,
        sceneBindingDigest: "0".repeat(64),
        accepted: false,
      }),
    ).rejects.toMatchObject({ code: "revision-mismatch" });
    expect(database.ledger).toMatchObject({
      phase: "final-review",
      remaining_review_slots: 0,
      completed_revision: 3,
      completed_scene_digest: "f".repeat(64),
    });
  });

  it("rejects full binding and backwards-revision substitutions", async () => {
    const database = fakeDatabase();
    const issued = await issueAuthoringRun({
      ...binding,
      initialRevision: 4,
      initialSceneDigest: "c".repeat(64),
    });
    const mismatches = [
      { identityHash: "c".repeat(64) },
      { projectId: "other-project" },
      { provider: "gateway" as const },
      { model: "openai/other" },
      { effort: "low" },
      { requestFingerprint: "d".repeat(64) },
    ];
    for (const mismatch of mismatches)
      await expect(
        completeInitialAuthoringRun({
          ...binding,
          ...mismatch,
          runId: issued.runId,
          phaseToken: issued.phaseToken,
          revision: 4,
          sceneBindingDigest: "d".repeat(64),
        }),
      ).rejects.toMatchObject({ code: "binding-mismatch" });
    await completeInitialAuthoringRun({
      ...binding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
      revision: 4,
      sceneBindingDigest: "d".repeat(64),
    });
    await expect(
      admitAuthoringReview({
        ...binding,
        runId: issued.runId,
        reviewPhase: "review",
        expectedRevision: 4,
        expectedSceneBindingDigest: "c".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "binding-mismatch" });
    await expect(
      admitAuthoringReview({
        ...binding,
        runId: issued.runId,
        reviewPhase: "review",
        expectedRevision: 3,
        expectedSceneBindingDigest: "d".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "revision-mismatch" });
    expect(database.rolledBack).toBe(true);
  });

  it("rolls back the full free reservation when ledger insertion fails", async () => {
    const database = fakeDatabase({ failLedgerInsert: true });
    const trialIdentity = {
      identityHash: binding.identityHash,
      cookie: "synthetic",
      buckets: [
        { key: "visitor:test", limit: 3 },
        { key: "network:test", limit: 3 },
        { key: "global:test", limit: FREE_AUTHORING_GLOBAL_UNITS },
      ],
    };
    await expect(
      issueAuthoringRun({
        ...binding,
        provider: "free",
        trialIdentity,
        initialRevision: 0,
        initialSceneDigest: "c".repeat(64),
      }),
    ).rejects.toThrow("synthetic ledger failure");
    expect(database.rolledBack).toBe(true);
    expect([...database.trialUsage.values()]).toEqual([]);
  });

  it("does not accept a free run without the server trial identity", async () => {
    const database = fakeDatabase();
    await expect(
      issueAuthoringRun({
        ...binding,
        provider: "free",
        initialRevision: 0,
        initialSceneDigest: "c".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "binding-mismatch" });
    expect(database.query).not.toHaveBeenCalledWith("BEGIN");
  });

  it("rejects an explicitly empty effort before opening a transaction", async () => {
    const database = fakeDatabase();
    await expect(
      issueAuthoringRun({
        ...binding,
        effort: "",
        initialRevision: 0,
        initialSceneDigest: "c".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "invalid-input" });
    expect(database.query).not.toHaveBeenCalledWith("BEGIN");
  });

  it("permanently fails an incomplete initial phase and rejects review admission", async () => {
    const database = fakeDatabase();
    const issued = await issueAuthoringRun({
      ...binding,
      initialRevision: 0,
      initialSceneDigest: "c".repeat(64),
    });
    const failed = await failAuthoringRun({
      ...binding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
      revision: 0,
      sceneBindingDigest: "c".repeat(64),
    });
    expect(failed.phase).toBe("failed");
    expect(database.ledger?.phase).toBe("failed");
    await expect(
      admitAuthoringReview({
        ...binding,
        runId: issued.runId,
        reviewPhase: "review",
        expectedRevision: 0,
        expectedSceneBindingDigest: "c".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "phase-conflict" });
  });

  it.each([3, 2, 1])(
    "allows exact-token failure cleanup after completion with %i review slots",
    async (remainingSlots) => {
      const database = fakeDatabase();
      const issued = await issueAuthoringRun({
        ...binding,
        initialRevision: 0,
        initialSceneDigest: "c".repeat(64),
      });
      await completeInitialAuthoringRun({
        ...binding,
        runId: issued.runId,
        phaseToken: issued.phaseToken,
        revision: 0,
        sceneBindingDigest: "d".repeat(64),
      });

      let phaseToken = issued.phaseToken;
      let revision = 0;
      let sceneBindingDigest = "d".repeat(64);
      if (remainingSlots <= 2) {
        const firstReview = await admitAuthoringReview({
          ...binding,
          runId: issued.runId,
          reviewPhase: "review",
          expectedRevision: revision,
          expectedSceneBindingDigest: sceneBindingDigest,
        });
        phaseToken = firstReview.phaseToken;
        revision = 1;
        sceneBindingDigest = "e".repeat(64);
        await completeAuthoringReview({
          ...binding,
          runId: issued.runId,
          phaseToken,
          reviewPhase: "review",
          revision,
          sceneBindingDigest,
          accepted: false,
        });
      }
      if (remainingSlots <= 1) {
        const secondReview = await admitAuthoringReview({
          ...binding,
          runId: issued.runId,
          reviewPhase: "review",
          expectedRevision: revision,
          expectedSceneBindingDigest: sceneBindingDigest,
        });
        phaseToken = secondReview.phaseToken;
        revision = 2;
        sceneBindingDigest = "f".repeat(64);
        await completeAuthoringReview({
          ...binding,
          runId: issued.runId,
          phaseToken,
          reviewPhase: "review",
          revision,
          sceneBindingDigest,
          accepted: false,
        });
      }

      expect(database.ledger?.remaining_review_slots).toBe(remainingSlots);
      await expect(
        failAuthoringRun({
          ...binding,
          runId: issued.runId,
          phaseToken,
          revision,
          sceneBindingDigest,
        }),
      ).resolves.toMatchObject({ phase: "failed" });
      expect(database.ledger?.phase).toBe("failed");
      expect(database.ledger?.phase_token_hash).toBeNull();
    },
  );

  it("migrates the slot default and range without replacing unrelated checks", async () => {
    const schema = await readFile(
      new URL("../scripts/authoring-run-schema.sql", import.meta.url),
      "utf8",
    );
    expect(schema).toContain(
      "remaining_review_slots smallint NOT NULL DEFAULT 3",
    );
    expect(schema).toContain(
      "ALTER COLUMN remaining_review_slots SET DEFAULT 3",
    );
    expect(schema).toContain(
      "orbsie_authoring_runs_remaining_review_slots_check",
    );
    expect(schema).toContain(
      "checkremaining_review_slots>=0andremaining_review_slots<=2",
    );
    expect(schema).toContain("review_profile text NOT NULL DEFAULT 'standard'");
    expect(schema).toContain("remaining_review_slots BETWEEN 0 AND 3");
    expect(schema).toContain("remaining_review_slots BETWEEN 0 AND 9");
    expect(schema).toContain(
      "DROP CONSTRAINT orbsie_authoring_runs_remaining_review_slots_check",
    );
    expect(schema).toContain(
      "RAISE EXCEPTION 'Unexpected remaining_review_slots constraint definition'",
    );
  });

  it("retains the initial fence for cancellation after completion and replaces it on review admission", async () => {
    const database = fakeDatabase();
    const issued = await issueAuthoringRun({
      ...binding,
      initialRevision: 0,
      initialSceneDigest: "c".repeat(64),
    });
    await completeInitialAuthoringRun({
      ...binding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
      revision: 1,
      sceneBindingDigest: "d".repeat(64),
    });
    await failAuthoringRun({
      ...binding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
      revision: 1,
      sceneBindingDigest: "d".repeat(64),
    });
    expect(database.ledger?.phase).toBe("failed");

    const reviewed = await issueAuthoringRun({
      ...binding,
      initialRevision: 0,
      initialSceneDigest: "c".repeat(64),
    });
    await completeInitialAuthoringRun({
      ...binding,
      runId: reviewed.runId,
      phaseToken: reviewed.phaseToken,
      revision: 1,
      sceneBindingDigest: "d".repeat(64),
    });
    await admitAuthoringReview({
      ...binding,
      runId: reviewed.runId,
      reviewPhase: "review",
      expectedRevision: 1,
      expectedSceneBindingDigest: "d".repeat(64),
    });
    await expect(
      failAuthoringRun({
        ...binding,
        runId: reviewed.runId,
        phaseToken: reviewed.phaseToken,
        revision: 1,
        sceneBindingDigest: "d".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "token-mismatch" });
    expect(database.ledger?.phase).toBe("reviewing");
  });

  it("rejects a phase transition after the bounded run TTL", async () => {
    const database = fakeDatabase({ expired: true });
    const issued = await issueAuthoringRun({
      ...binding,
      initialRevision: 0,
      initialSceneDigest: "c".repeat(64),
    });
    await expect(
      completeInitialAuthoringRun({
        ...binding,
        runId: issued.runId,
        phaseToken: issued.phaseToken,
        revision: 0,
        sceneBindingDigest: "c".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "expired" });
    expect(database.ledger?.phase).toBe("active");
  });

  it("evicts a pooled client when rollback itself fails", async () => {
    const database = fakeDatabase({ rollbackFails: true });
    await expect(
      withDatabaseTransaction(async () => {
        throw Error("synthetic work failure");
      }),
    ).rejects.toThrow("synthetic work failure");
    expect(database.release).toHaveBeenCalledWith(
      expect.objectContaining({ message: "synthetic rollback failure" }),
    );
  });
});
