import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("../src/lib/server/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/server/auth")>()),
  database: state.database,
}));

import {
  admitAuthoringReview,
  claimInitialContinuation,
  completeAuthoringReview,
  completeInitialAuthoringRun,
  failAuthoringRun,
  FREE_AUTHORING_GLOBAL_UNITS,
  issueAuthoringRun,
  issueReviewOnlyAuthoringRun,
} from "../src/lib/server/authoring-run-ledger";
import type { TrialIdentity } from "../src/lib/server/trial";
import { authoringLedgerDatabase } from "./fixtures/authoring-ledger-database";

const DAY = "2026-12-14";
const NEXT_DAY = "2026-12-15";
const visitorHash = "a".repeat(64);
const networkHash = "e".repeat(64);
const initialDigest = "c".repeat(64);
const completedDigest = "d".repeat(64);

const binding = {
  identityHash: visitorHash,
  projectId: "project-refund",
  provider: "free" as const,
  model: "gpt-6-astra",
  requestFingerprint: "b".repeat(64),
};

/** The shape trialIdentity returns: lifetime, network, shared, daily. */
function claimIdentity(day = DAY): TrialIdentity {
  return {
    identityHash: visitorHash,
    cookie: "orbsie_trial=synthetic",
    buckets: [
      { key: `visitor:${visitorHash}`, limit: 100 },
      { key: `network:${day}:${networkHash}`, limit: 100 },
      { key: `global:${day}`, limit: 100 },
      { key: `visitor:${day}:${visitorHash}`, limit: 10 },
    ],
  };
}

const keys = (identity: TrialIdentity) =>
  identity.buckets.map(({ key }) => key);
const personalKeys = (identity: TrialIdentity) =>
  keys(identity).filter((key) => !key.startsWith("global:"));

function install() {
  const database = authoringLedgerDatabase();
  state.database.mockReturnValue(database.pool);
  return database;
}

async function issueFree(trial = claimIdentity()) {
  const issued = await issueAuthoringRun({
    ...binding,
    trialIdentity: trial,
    initialRevision: 0,
    initialSceneDigest: initialDigest,
  });
  const initial = {
    ...binding,
    runId: issued.runId,
    phaseToken: issued.phaseToken,
    revision: 0,
    sceneBindingDigest: initialDigest,
  };
  return { issued, trial, initial };
}

/** Complete the initial phase and admit the first review, as the review route does. */
async function admitFirstReview(
  initial: Awaited<ReturnType<typeof issueFree>>["initial"],
) {
  await completeInitialAuthoringRun({
    ...initial,
    revision: 1,
    sceneBindingDigest: completedDigest,
  });
  const review = await admitAuthoringReview({
    ...binding,
    runId: initial.runId,
    reviewPhase: "review",
    expectedRevision: 1,
    expectedSceneBindingDigest: completedDigest,
  });
  return {
    ...binding,
    runId: initial.runId,
    phaseToken: review.phaseToken,
    revision: 1,
    sceneBindingDigest: completedDigest,
  };
}

function usageOf(database: ReturnType<typeof install>, list: string[]) {
  return Object.fromEntries(list.map((key) => [key, database.usage(key)]));
}

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-authoring-secret");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${DAY}T12:00:00.000Z`));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  state.database.mockReset();
});

describe("free authoring-run failure settlement", () => {
  it("charges one prompt to every personal bucket and four shared units at issue", async () => {
    const database = install();
    const { trial } = await issueFree();
    expect(usageOf(database, keys(trial))).toEqual({
      [`visitor:${visitorHash}`]: 1,
      [`network:${DAY}:${networkHash}`]: 1,
      [`global:${DAY}`]: FREE_AUTHORING_GLOBAL_UNITS,
      [`visitor:${DAY}:${visitorHash}`]: 1,
    });
  });

  it("refunds the prompt and all four shared units exactly once for a provider failure before output", async () => {
    const database = install();
    const { trial, initial } = await issueFree();

    const failure = await failAuthoringRun({
      ...initial,
      trialIdentity: trial,
      providerFailedBeforeOutput: true,
    });

    expect(failure).toMatchObject({
      phase: "failed",
      promptRefunded: true,
      sharedUnitsReturned: FREE_AUTHORING_GLOBAL_UNITS,
      // The tightest personal cap is the 10-prompt daily visitor bucket.
      trialRemaining: 10,
    });
    expect(usageOf(database, keys(trial))).toEqual(
      Object.fromEntries(keys(trial).map((key) => [key, 0])),
    );
    expect(database.run(initial.runId)).toMatchObject({
      phase: "failed",
      remaining_review_slots: 0,
    });

    // A retried failure is fenced by the run's phase and token.
    await expect(
      failAuthoringRun({
        ...initial,
        trialIdentity: trial,
        providerFailedBeforeOutput: true,
      }),
    ).rejects.toMatchObject({
      code: expect.stringMatching(/^(token-mismatch|phase-conflict)$/),
    });
    expect(usageOf(database, keys(trial))).toEqual(
      Object.fromEntries(keys(trial).map((key) => [key, 0])),
    );
  });

  it("keeps the prompt when completion wins the race, and refunds once when the failure wins", async () => {
    // Completion first: the visitor received a scene, so only unused review
    // units return; the duplicate failure is fenced.
    let database = install();
    let run = await issueFree();
    let outcomes: PromiseSettledResult<unknown>[] = await Promise.allSettled([
      completeInitialAuthoringRun({
        ...run.initial,
        revision: 1,
        sceneBindingDigest: completedDigest,
      }),
      failAuthoringRun({
        ...run.initial,
        trialIdentity: run.trial,
        providerFailedBeforeOutput: true,
      }),
      failAuthoringRun({
        ...run.initial,
        trialIdentity: run.trial,
        providerFailedBeforeOutput: true,
      }),
    ]);
    expect(outcomes.map(({ status }) => status)).toEqual([
      "fulfilled",
      "fulfilled",
      "rejected",
    ]);
    expect(outcomes[1]).toMatchObject({
      value: { promptRefunded: false, sharedUnitsReturned: 3 },
    });
    expect(usageOf(database, keys(run.trial))).toEqual({
      [`visitor:${visitorHash}`]: 1,
      [`network:${DAY}:${networkHash}`]: 1,
      [`global:${DAY}`]: 1,
      [`visitor:${DAY}:${visitorHash}`]: 1,
    });

    // Failure first: one refund; the late completion and retry change nothing.
    database = install();
    run = await issueFree();
    outcomes = await Promise.allSettled([
      failAuthoringRun({
        ...run.initial,
        trialIdentity: run.trial,
        providerFailedBeforeOutput: true,
      }),
      completeInitialAuthoringRun({
        ...run.initial,
        revision: 1,
        sceneBindingDigest: completedDigest,
      }),
      failAuthoringRun({
        ...run.initial,
        trialIdentity: run.trial,
        providerFailedBeforeOutput: true,
      }),
    ]);
    expect(outcomes.map(({ status }) => status)).toEqual([
      "fulfilled",
      "rejected",
      "rejected",
    ]);
    expect(usageOf(database, keys(run.trial))).toEqual(
      Object.fromEntries(keys(run.trial).map((key) => [key, 0])),
    );
    expect(database.run(run.initial.runId)?.phase).toBe("failed");
  });

  it.each([
    { cause: "deadline", providerFailedBeforeOutput: false },
    { cause: "cancellation", providerFailedBeforeOutput: undefined },
    { cause: "invalid model output", providerFailedBeforeOutput: false },
  ])(
    "keeps the prompt charged for a $cause and releases the unused review units",
    async ({ providerFailedBeforeOutput }) => {
      const database = install();
      const { trial, initial } = await issueFree();

      const failure = await failAuthoringRun({
        ...initial,
        trialIdentity: trial,
        ...(providerFailedBeforeOutput === undefined
          ? {}
          : { providerFailedBeforeOutput }),
      });

      expect(failure).toMatchObject({
        promptRefunded: false,
        sharedUnitsReturned: 3,
      });
      expect(usageOf(database, keys(trial))).toEqual({
        [`visitor:${visitorHash}`]: 1,
        [`network:${DAY}:${networkHash}`]: 1,
        [`global:${DAY}`]: 1,
        [`visitor:${DAY}:${visitorHash}`]: 1,
      });
    },
  );

  it("releases only review units that were never spent on continuations", async () => {
    const database = install();
    const { trial, initial } = await issueFree();
    await expect(claimInitialContinuation(initial)).resolves.toEqual({
      remainingReviewCalls: 2,
    });

    await failAuthoringRun({ ...initial, trialIdentity: trial });
    expect(database.usage(`global:${DAY}`)).toBe(2);

    // A refunded failure returns the initial unit too, never the spent one.
    const second = install();
    const run = await issueFree();
    await claimInitialContinuation(run.initial);
    const failure = await failAuthoringRun({
      ...run.initial,
      trialIdentity: run.trial,
      providerFailedBeforeOutput: true,
    });
    expect(failure).toMatchObject({
      promptRefunded: true,
      sharedUnitsReturned: 3,
    });
    expect(second.usage(`global:${DAY}`)).toBe(1);
    expect(usageOf(second, personalKeys(run.trial))).toEqual(
      Object.fromEntries(personalKeys(run.trial).map((key) => [key, 0])),
    );
  });

  it("keeps the prompt for a failure after accepted output and releases the unused review units", async () => {
    const database = install();
    const { trial, initial } = await issueFree();
    const review = await admitFirstReview(initial);

    // A review request has no claim identity and its scene already reached
    // the visitor; even a provider failure keeps the prompt charged.
    const failure = await failAuthoringRun({
      ...review,
      providerFailedBeforeOutput: true,
    });

    expect(failure).toMatchObject({
      promptRefunded: false,
      sharedUnitsReturned: 2,
    });
    expect(usageOf(database, keys(trial))).toEqual({
      [`visitor:${visitorHash}`]: 1,
      [`network:${DAY}:${networkHash}`]: 1,
      [`global:${DAY}`]: 2,
      [`visitor:${DAY}:${visitorHash}`]: 1,
    });
  });

  it("returns a finalized run's unspent review units exactly once", async () => {
    const database = install();
    const { trial, initial } = await issueFree();
    const review = await admitFirstReview(initial);
    expect(database.usage(`global:${DAY}`)).toBe(4);

    await expect(
      completeAuthoringReview({
        ...review,
        reviewPhase: "review",
        accepted: true,
      }),
    ).resolves.toMatchObject({ phase: "finalized" });
    expect(database.run(initial.runId)).toMatchObject({
      phase: "finalized",
      remaining_review_slots: 0,
    });
    // The initial call and the one review were spent; two never were.
    expect(database.usage(`global:${DAY}`)).toBe(2);

    // A compensating failure after finalize finds nothing left to return.
    await expect(failAuthoringRun(review)).resolves.toMatchObject({
      promptRefunded: false,
      sharedUnitsReturned: 0,
    });
    expect(usageOf(database, keys(trial))).toEqual({
      [`visitor:${visitorHash}`]: 1,
      [`network:${DAY}:${networkHash}`]: 1,
      [`global:${DAY}`]: 2,
      [`visitor:${DAY}:${visitorHash}`]: 1,
    });
  });

  it("keeps the reservation of a review that leaves slots for another pass", async () => {
    const database = install();
    const { initial } = await issueFree();
    const review = await admitFirstReview(initial);

    await expect(
      completeAuthoringReview({
        ...review,
        reviewPhase: "review",
        revision: 2,
        sceneBindingDigest: "e".repeat(64),
        accepted: false,
      }),
    ).resolves.toMatchObject({ phase: "completed" });

    expect(database.run(initial.runId)?.remaining_review_slots).toBe(2);
    expect(database.usage(`global:${DAY}`)).toBe(4);
  });

  it("never refunds the prompt of a completed initial phase", async () => {
    const database = install();
    const { trial, initial } = await issueFree();
    await completeInitialAuthoringRun({
      ...initial,
      revision: 1,
      sceneBindingDigest: completedDigest,
    });

    const failure = await failAuthoringRun({
      ...initial,
      trialIdentity: trial,
      providerFailedBeforeOutput: true,
    });

    expect(failure).toMatchObject({
      promptRefunded: false,
      sharedUnitsReturned: 3,
    });
    expect(usageOf(database, personalKeys(trial))).toEqual(
      Object.fromEntries(personalKeys(trial).map((key) => [key, 1])),
    );
  });

  describe("a UTC day rollover between claim and failure", () => {
    function seedNextDay(database: ReturnType<typeof install>) {
      const next = keys(claimIdentity(NEXT_DAY)).filter(
        (key) => key !== `visitor:${visitorHash}`,
      );
      for (const key of next) database.setUsage(key, 5);
      return next;
    }
    function touched(database: ReturnType<typeof install>, key: string) {
      return database.statements.some(({ params }) =>
        params.some((value) =>
          Array.isArray(value) ? value.includes(key) : value === key,
        ),
      );
    }

    it("refunds the claim day's buckets and never the new day's", async () => {
      const database = install();
      vi.setSystemTime(new Date(`${DAY}T23:59:30.000Z`));
      const { trial, initial } = await issueFree();
      const nextDay = seedNextDay(database);
      vi.setSystemTime(new Date(`${NEXT_DAY}T00:00:30.000Z`));

      const failure = await failAuthoringRun({
        ...initial,
        trialIdentity: trial,
        providerFailedBeforeOutput: true,
      });

      expect(failure).toMatchObject({ promptRefunded: true });
      expect(usageOf(database, keys(trial))).toEqual(
        Object.fromEntries(keys(trial).map((key) => [key, 0])),
      );
      for (const key of nextDay) {
        expect(database.usage(key)).toBe(5);
        expect(touched(database, key)).toBe(false);
      }
    });

    it("returns a review run's unused units to the claim day's shared bucket", async () => {
      const database = install();
      vi.setSystemTime(new Date(`${DAY}T23:49:00.000Z`));
      const { initial } = await issueFree();
      const review = await admitFirstReview(initial);
      const nextDay = seedNextDay(database);
      vi.setSystemTime(new Date(`${NEXT_DAY}T00:02:00.000Z`));

      const failure = await failAuthoringRun(review);

      expect(failure).toMatchObject({ sharedUnitsReturned: 2 });
      expect(database.usage(`global:${DAY}`)).toBe(2);
      for (const key of nextDay) {
        expect(database.usage(key)).toBe(5);
        expect(touched(database, key)).toBe(false);
      }
    });

    it.each([
      { createdAt: `${NEXT_DAY}T00:05:00.000Z`, claimDay: DAY, returned: 0 },
      { createdAt: `${NEXT_DAY}T00:09:59.999Z`, claimDay: DAY, returned: 0 },
      { createdAt: `${DAY}T23:55:00.000Z`, claimDay: DAY, returned: 0 },
      {
        createdAt: `${NEXT_DAY}T00:10:00.000Z`,
        claimDay: NEXT_DAY,
        returned: 2,
      },
    ])(
      "returns $returned units for a run created at $createdAt, near midnight",
      async ({ createdAt, claimDay, returned }) => {
        const database = install();
        // Near midnight the row's creation time cannot tell which day the
        // visitor's identity (computed earlier in the request) charged.
        vi.setSystemTime(new Date(createdAt));
        const { initial } = await issueFree(claimIdentity(claimDay));
        const review = await admitFirstReview(initial);
        for (const day of [DAY, NEXT_DAY])
          if (day !== claimDay) database.setUsage(`global:${day}`, 5);
        vi.setSystemTime(new Date(new Date(createdAt).getTime() + 5 * 60_000));

        const failure = await failAuthoringRun(review);

        expect(failure.sharedUnitsReturned).toBe(returned);
        expect(database.usage(`global:${claimDay}`)).toBe(4 - returned);
        for (const day of [DAY, NEXT_DAY])
          if (day !== claimDay) expect(database.usage(`global:${day}`)).toBe(5);
      },
    );
  });

  it("locks the run first and then every bucket in sorted key order", async () => {
    const database = install();
    const { trial, initial } = await issueFree();
    const claimLocks = database.bucketLocks();
    const before = database.statements.length;

    await failAuthoringRun({
      ...initial,
      trialIdentity: trial,
      providerFailedBeforeOutput: true,
    });

    const sorted = [...keys(trial)].sort((a, b) => a.localeCompare(b));
    // The identity lists buckets in display order, not lock order.
    expect(keys(trial)).not.toEqual(sorted);
    expect(claimLocks).toEqual(sorted);
    const failure = database.statements.slice(before);
    const locks = failure.filter(
      ({ text }) =>
        text ===
        "SELECT used FROM orbsie_trial_usage WHERE bucket=$1 FOR UPDATE",
    );
    expect(locks.map(({ params }) => params[0])).toEqual(sorted);
    const runLock = failure.findIndex(
      ({ text }) =>
        text.startsWith("SELECT run_id,identity_hash") &&
        text.endsWith("FOR UPDATE"),
    );
    const firstBucket = failure.indexOf(locks[0]);
    const transition = failure.findIndex(({ text }) =>
      text.startsWith("UPDATE orbsie_authoring_runs SET phase='failed'"),
    );
    expect(runLock).toBeGreaterThanOrEqual(0);
    expect(transition).toBeGreaterThan(runLock);
    expect(firstBucket).toBeGreaterThan(transition);
  });

  it("skips the prompt refund when a personal bucket was reset, but still returns shared units", async () => {
    const database = install();
    const { trial, initial } = await issueFree();
    database.deleteUsage(`visitor:${DAY}:${visitorHash}`);

    const failure = await failAuthoringRun({
      ...initial,
      trialIdentity: trial,
      providerFailedBeforeOutput: true,
    });

    expect(failure).toMatchObject({
      promptRefunded: false,
      sharedUnitsReturned: 4,
    });
    expect(database.usage(`visitor:${visitorHash}`)).toBe(1);
    expect(database.usage(`network:${DAY}:${networkHash}`)).toBe(1);
    expect(database.usage(`visitor:${DAY}:${visitorHash}`)).toBeUndefined();
    expect(database.usage(`global:${DAY}`)).toBe(0);
  });

  it("returns nothing to a shared bucket that no longer holds the run's units", async () => {
    const database = install();
    const { trial, initial } = await issueFree();
    database.setUsage(`global:${DAY}`, 2);

    const failure = await failAuthoringRun({
      ...initial,
      trialIdentity: trial,
    });

    expect(failure).toMatchObject({ sharedUnitsReturned: 0 });
    expect(database.usage(`global:${DAY}`)).toBe(2);
  });

  it("releases a stale review's unused units when recovery reclaims it", async () => {
    const database = install();
    const { trial, initial } = await issueFree();
    await admitFirstReview(initial);
    database.run(initial.runId)!.updated_at = new Date(Date.now() - 600_000);

    const child = await issueReviewOnlyAuthoringRun({
      ...binding,
      trialIdentity: trial,
      priorRunId: initial.runId,
      reclaimStaleReview: true,
      initialRevision: 1,
      initialSceneDigest: completedDigest,
    });

    expect(database.run(initial.runId)).toMatchObject({
      phase: "failed",
      remaining_review_slots: 0,
    });
    // 4 reserved - 2 unused + 1 for the recovery child's own claim.
    expect(database.usage(`global:${DAY}`)).toBe(3);
    expect(database.usage(`visitor:${DAY}:${visitorHash}`)).toBe(2);
    expect(child.runId).not.toBe(initial.runId);
    const locks = database.bucketLocks().slice(4);
    expect(locks).toEqual([...locks].sort((a, b) => a.localeCompare(b)));
  });

  it("spends a recovery child's single reserved unit on its first review", async () => {
    const database = install();
    const { trial, initial } = await issueFree();
    await completeInitialAuthoringRun({
      ...initial,
      revision: 1,
      sceneBindingDigest: completedDigest,
    });
    await failAuthoringRun({ ...initial, trialIdentity: trial });
    expect(database.usage(`global:${DAY}`)).toBe(1);

    const child = await issueReviewOnlyAuthoringRun({
      ...binding,
      trialIdentity: trial,
      priorRunId: initial.runId,
      initialRevision: 1,
      initialSceneDigest: completedDigest,
    });
    expect(database.usage(`global:${DAY}`)).toBe(2);
    const review = await admitAuthoringReview({
      ...binding,
      runId: child.runId,
      reviewPhase: "review",
      expectedRevision: 1,
      expectedSceneBindingDigest: completedDigest,
    });

    const failure = await failAuthoringRun({
      ...binding,
      runId: child.runId,
      phaseToken: review.phaseToken,
      revision: 1,
      sceneBindingDigest: completedDigest,
    });

    expect(failure).toMatchObject({
      promptRefunded: false,
      sharedUnitsReturned: 0,
    });
    expect(database.usage(`global:${DAY}`)).toBe(2);
  });

  it("never touches trial buckets for a linked-provider run", async () => {
    const database = install();
    const linked = { ...binding, provider: "openrouter" as const };
    const issued = await issueAuthoringRun({
      ...linked,
      initialRevision: 0,
      initialSceneDigest: initialDigest,
    });

    const failure = await failAuthoringRun({
      ...linked,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
      revision: 0,
      sceneBindingDigest: initialDigest,
      providerFailedBeforeOutput: true,
    });

    expect(failure).toMatchObject({
      promptRefunded: false,
      sharedUnitsReturned: 0,
    });
    expect(
      database.statements.some(({ text }) =>
        text.includes("orbsie_trial_usage"),
      ),
    ).toBe(false);
    expect(database.run(issued.runId)?.remaining_review_slots).toBe(3);
  });

  it("rejects a claim identity that belongs to another visitor before any write", async () => {
    const database = install();
    const { initial } = await issueFree();
    const other = { ...claimIdentity(), identityHash: "f".repeat(64) };
    const before = database.usageSnapshot();

    await expect(
      failAuthoringRun({
        ...initial,
        trialIdentity: other,
        providerFailedBeforeOutput: true,
      }),
    ).rejects.toMatchObject({ code: "binding-mismatch" });
    expect(database.usageSnapshot()).toEqual(before);
    expect(database.run(initial.runId)?.phase).toBe("active");
  });
});
