const deps = vi.hoisted(() => ({
  getAuth: vi.fn(),
  trialIdentity: vi.fn(),
  issue: vi.fn(),
  issueReviewOnly: vi.fn(),
  readRun: vi.fn(),
  readRecoveredRun: vi.fn(),
  resumeExtended: vi.fn(),
  trialRemaining: vi.fn(),
  complete: vi.fn(),
  claimContinuation: vi.fn(),
  fail: vi.fn(),
  admitReview: vi.fn(),
  completeReview: vi.fn(),
}));

vi.mock("../src/lib/server/auth", async () => ({
  ...(await vi.importActual("../src/lib/server/auth")),
  getAuth: deps.getAuth,
}));
vi.mock("../src/lib/server/trial", async () => ({
  ...(await vi.importActual("../src/lib/server/trial")),
  trialIdentity: deps.trialIdentity,
  trialRemaining: deps.trialRemaining,
}));
vi.mock("../src/lib/server/authoring-run-ledger", async () => ({
  ...(await vi.importActual("../src/lib/server/authoring-run-ledger")),
  issueAuthoringRun: deps.issue,
  issueReviewOnlyAuthoringRun: deps.issueReviewOnly,
  readAuthoringRun: deps.readRun,
  readReviewOnlyAuthoringRunForParent: deps.readRecoveredRun,
  resumeExtendedAuthoringRun: deps.resumeExtended,
  completeInitialAuthoringRun: deps.complete,
  claimInitialContinuation: deps.claimContinuation,
  failAuthoringRun: deps.fail,
  admitAuthoringReview: deps.admitReview,
  completeAuthoringReview: deps.completeReview,
}));

import { afterEach, expect, it, vi } from "vitest";
import { blankProject } from "../src/lib/protocol";
import { createSceneBinding } from "../src/lib/scene-binding";
import {
  authoringRequestFingerprint,
  resolveAuthoringRequestIdentity,
} from "../src/lib/server/authoring-run-identity";
import { TrialExhausted } from "../src/lib/server/trial";
import { AuthoringRunLedgerError } from "../src/lib/server/authoring-run-ledger";
import {
  admitExtendedAuthoringRecovery,
  admitReviewOnlyAuthoringRun,
  admitAuthoringReviewPhase,
  admitInitialAuthoringRun,
} from "../src/lib/server/authoring-run-admission";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

function input(provider: "gateway" | "free" = "gateway") {
  vi.stubEnv("ORBSIE_AUTHORING_REVIEW", "1");
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-secret-value");
  return {
    request: new Request("https://orbsie.test/api/generate"),
    project: blankProject(),
    prompt: "  Make   a garden  ",
    provider,
    model: "openai/gpt-5.6-luna",
    selected: undefined,
    localModeling: false,
    browserModeling: false,
    signal: new AbortController().signal,
    ...(provider === "free"
      ? {
          trialIdentity: {
            identityHash: "a".repeat(64),
            cookie: "orbsie_trial=synthetic",
            buckets: [],
          },
        }
      : {}),
  };
}

function setupIssue() {
  deps.issue.mockResolvedValue({
    runId: "11111111-1111-4111-8111-111111111111",
    phaseToken: "22222222-2222-4222-8222-222222222222",
    trialRemaining: null,
    expiresAt: new Date(),
  });
}

type RecoveryInput = Parameters<typeof admitReviewOnlyAuthoringRun>[0];

function recoveryInput(
  provider: "gateway" | "free" = "gateway",
): RecoveryInput {
  return {
    ...input(provider),
    priorRunId: "33333333-3333-4333-8333-333333333333",
    ...(provider === "gateway"
      ? { ownerSession: { ownerId: "owner-1", sessionId: "session-1" } }
      : {}),
  };
}

async function matchingPrior(value: RecoveryInput) {
  const scene = await createSceneBinding(value.project);
  const identity = await resolveAuthoringRequestIdentity({
    request: value.request,
    provider: value.provider,
    trialIdentity: value.trialIdentity,
    ownerSession: value.ownerSession,
  });
  return {
    runId: value.priorRunId,
    identityHash: identity.identityHash,
    projectId: value.project.id,
    provider: value.provider,
    model: value.model,
    effort: value.effort ?? null,
    requestFingerprint: authoringRequestFingerprint(value),
    initialRevision: scene.revision,
    initialSceneDigest: scene.digest,
    phase: "failed",
    remainingReviewSlots: 1,
    completedRevision: scene.revision,
    completedSceneBindingDigest: scene.digest,
    live: true,
  };
}

async function matchingRecoveredRun(value: RecoveryInput) {
  const prior = await matchingPrior(value);
  return {
    ...prior,
    runId: "55555555-5555-4555-8555-555555555555",
    phase: "completed",
    remainingReviewSlots: 3,
    live: true,
  };
}

it("uses the exact owner, Extended request fingerprint, and canonical checkpoint for recovery", async () => {
  const recovery = {
    ...recoveryInput(),
    selected: "tree",
    browserModeling: true,
  };
  vi.stubEnv("ORBSIE_EXTENDED_AUTHORING", "1");
  const scene = await createSceneBinding(recovery.project);
  const owner = await resolveAuthoringRequestIdentity(recovery);
  const resumed = {
    runId: recovery.priorRunId,
    remainingCalls: 7,
    expiresAt: 1_800_000_000_000,
  };
  const reviewProfile = "extended";
  deps.resumeExtended.mockResolvedValueOnce(resumed);

  await expect(admitExtendedAuthoringRecovery(recovery)).resolves.toEqual({
    ...resumed,
    trialRemaining: null,
  });
  expect(deps.resumeExtended).toHaveBeenCalledWith(
    expect.objectContaining({
      runId: recovery.priorRunId,
      identityHash: owner.identityHash,
      projectId: recovery.project.id,
      provider: recovery.provider,
      model: recovery.model,
      requestFingerprint: authoringRequestFingerprint({
        ...recovery,
        reviewProfile,
      }),
      reviewProfile,
      checkpointRevision: scene.revision,
      checkpointDigest: scene.digest,
      signal: recovery.signal,
    }),
  );
  expect(deps.issue).not.toHaveBeenCalled();
  expect(deps.issueReviewOnly).not.toHaveBeenCalled();
});

it.each([
  ["review-in-progress", 409],
  ["expired", 410],
  ["phase-conflict", 410],
  ["binding-mismatch", 410],
  ["not-found", 410],
] as const)(
  "reports Extended recovery ledger state %s safely",
  async (code, status) => {
    const recovery = recoveryInput();
    vi.stubEnv("ORBSIE_EXTENDED_AUTHORING", "1");
    deps.resumeExtended.mockRejectedValueOnce(
      new AuthoringRunLedgerError(code, "Private ledger detail"),
    );
    await expect(
      admitExtendedAuthoringRecovery(recovery),
    ).rejects.toMatchObject({
      status,
      message: expect.not.stringContaining("Private ledger detail"),
    });
  },
);

it("uses the signed visitor identity for anonymous linked API runs without charging free quota", async () => {
  setupIssue();
  deps.getAuth.mockReturnValue(null);
  deps.trialIdentity.mockReturnValue({
    identityHash: "b".repeat(64),
    cookie: "orbsie_trial=visitor",
    buckets: [],
  });
  const admission = await admitInitialAuthoringRun(input());
  expect(deps.trialIdentity).toHaveBeenCalledOnce();
  expect(deps.issue).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: "gateway",
      identityHash: "b".repeat(64),
    }),
  );
  expect(deps.issue.mock.calls[0][0]).not.toHaveProperty("trialIdentity");
  expect(admission.trialCookie).toBe("orbsie_trial=visitor");
});

it("uses an existing owner/session HMAC for linked API runs", async () => {
  setupIssue();
  deps.getAuth.mockReturnValue({
    api: {
      getSession: vi.fn(async () => ({
        user: { id: "owner-1" },
        session: { id: "session-1" },
      })),
    },
  });
  const admission = await admitInitialAuthoringRun(input());
  expect(deps.trialIdentity).not.toHaveBeenCalled();
  expect(deps.issue.mock.calls[0][0].identityHash).toMatch(/^[0-9a-f]{64}$/);
  expect(admission.trialCookie).toBeUndefined();
});

it("charges free review issuance through the ledger transaction once", async () => {
  setupIssue();
  deps.issue.mockResolvedValueOnce({
    runId: "11111111-1111-4111-8111-111111111111",
    phaseToken: "22222222-2222-4222-8222-222222222222",
    trialRemaining: 0,
    expiresAt: new Date(),
  });
  const admission = await admitInitialAuthoringRun(input("free"));
  expect(deps.issue).toHaveBeenCalledOnce();
  expect(deps.issue.mock.calls[0][0]).toMatchObject({
    provider: "free",
    trialIdentity: expect.objectContaining({ identityHash: "a".repeat(64) }),
  });
  expect(admission.trialRemaining).toBe(0);
});

it.each([
  { provider: "free", profile: "standard", remaining: 1 },
  { provider: "openrouter", profile: "extended", remaining: 7 },
] as const)(
  "exposes the private $profile continuation claim with the actual ledger balance",
  async ({ provider, profile, remaining }) => {
    setupIssue();
    const value = {
      ...input(provider === "free" ? "free" : "gateway"),
      provider,
      reviewProfile: profile,
      ownerSession: { ownerId: "owner-1", sessionId: "session-1" },
    };
    deps.claimContinuation
      .mockResolvedValueOnce({ remainingReviewCalls: remaining })
      .mockResolvedValueOnce(false);
    const admission = await admitInitialAuthoringRun(value);
    const signal = new AbortController().signal;
    await expect(admission.claimInitialContinuation!(signal)).resolves.toEqual({
      remainingReviewCalls: remaining,
    });
    await expect(admission.claimInitialContinuation!(signal)).resolves.toBe(
      false,
    );
    const {
      initialRevision: _revision,
      initialSceneDigest: _digest,
      trialIdentity: _trial,
      ...binding
    } = deps.issue.mock.calls[0][0];
    expect(deps.claimContinuation).toHaveBeenCalledWith({
      ...binding,
      runId: admission.runId,
      phaseToken: "22222222-2222-4222-8222-222222222222",
      signal: expect.any(AbortSignal),
    });
    expect(admission).not.toHaveProperty("phaseToken");
    await admission.complete(await createSceneBinding(value.project), signal);
    await expect(admission.claimInitialContinuation!(signal)).resolves.toBe(
      false,
    );
    expect(deps.claimContinuation).toHaveBeenCalledTimes(2);
  },
);

it("settles a free initial failure once with its claim identity and failure cause", async () => {
  setupIssue();
  const value = input("free");
  deps.fail.mockResolvedValue({
    runId: "11111111-1111-4111-8111-111111111111",
    phase: "failed",
    promptRefunded: true,
    sharedUnitsReturned: 4,
    trialRemaining: 7,
  });
  const admission = await admitInitialAuthoringRun(value);
  const provenance = new Map();
  const signal = new AbortController().signal;

  const settled = admission.lifecycle.onFailure!({
    project: value.project,
    provenance,
    error: Error("provider unavailable"),
    signal,
    providerFailedBeforeOutput: true,
  });
  const duplicate = admission.fail(Error("route catch"), {
    providerFailedBeforeOutput: false,
  });

  await settled;
  await duplicate;
  await expect(admission.failureSettlement()).resolves.toEqual({
    promptRefunded: true,
    trialRemaining: 7,
  });
  expect(deps.fail).toHaveBeenCalledOnce();
  expect(deps.fail.mock.calls[0][0]).toMatchObject({
    provider: "free",
    runId: "11111111-1111-4111-8111-111111111111",
    trialIdentity: value.trialIdentity,
    providerFailedBeforeOutput: true,
  });
});

it.each([
  { cause: undefined, expected: false },
  { cause: { providerFailedBeforeOutput: false }, expected: false },
  { cause: { providerFailedBeforeOutput: true }, expected: true },
])(
  "forwards providerFailedBeforeOutput=$expected and never a linked identity",
  async ({ cause, expected }) => {
    setupIssue();
    deps.fail.mockResolvedValue({ phase: "failed" });
    const free = await admitInitialAuthoringRun(input("free"));
    await free.fail(Error("failed"), cause);
    expect(deps.fail.mock.calls[0][0].providerFailedBeforeOutput).toBe(
      expected,
    );

    const linked = await admitInitialAuthoringRun({
      ...input("gateway"),
      ownerSession: { ownerId: "owner-1", sessionId: "session-1" },
    });
    await linked.fail(Error("failed"), cause);
    expect(deps.fail.mock.calls[1][0]).not.toHaveProperty("trialIdentity");
  },
);

it("reports no refund when the ledger failure write fails", async () => {
  setupIssue();
  deps.fail.mockRejectedValue(Error("database unavailable"));
  const admission = await admitInitialAuthoringRun(input("free"));
  expect(admission.failureSettlement()).toBeUndefined();
  await admission.fail(Error("provider"), { providerFailedBeforeOutput: true });
  await expect(admission.failureSettlement()).resolves.toEqual({
    promptRefunded: false,
  });
});

it("passes no claim identity when a free review fails", async () => {
  deps.admitReview.mockResolvedValue({
    runId: "11111111-1111-4111-8111-111111111111",
    reviewPhase: "review",
    phaseToken: "22222222-2222-4222-8222-222222222222",
    remainingReviewSlots: 2,
  });
  deps.fail.mockResolvedValue({ phase: "failed" });
  const value = input("free");
  deps.trialIdentity.mockReturnValue(value.trialIdentity);
  const admission = await admitAuthoringReviewPhase({
    ...value,
    runId: "11111111-1111-4111-8111-111111111111",
    reviewPhase: "review",
  });
  await admission.fail(Error("review provider failed"));
  expect(deps.fail).toHaveBeenCalledOnce();
  expect(deps.fail.mock.calls[0][0]).not.toHaveProperty("trialIdentity");
  expect(deps.fail.mock.calls[0][0]).not.toHaveProperty(
    "providerFailedBeforeOutput",
  );
});

it("fences a continuation against cancellation of the original generation request", async () => {
  setupIssue();
  const controller = new AbortController();
  const cancellation = Error("Cancel the generation request");
  const admission = await admitInitialAuthoringRun({
    ...input("free"),
    signal: controller.signal,
  });
  deps.claimContinuation.mockImplementationOnce(
    async ({ signal }: { signal: AbortSignal }) => {
      expect(signal.aborted).toBe(false);
      controller.abort(cancellation);
      expect(signal.aborted).toBe(true);
      return { remainingReviewCalls: 2 };
    },
  );
  const signal = new AbortController().signal;
  await expect(admission.claimInitialContinuation!(signal)).rejects.toBe(
    cancellation,
  );
  await expect(admission.claimInitialContinuation!(signal)).rejects.toBe(
    cancellation,
  );
  expect(deps.claimContinuation).toHaveBeenCalledOnce();
});

it("retains one exact-token failure fence after review completion", async () => {
  deps.admitReview.mockResolvedValue({
    runId: "11111111-1111-4111-8111-111111111111",
    reviewPhase: "review",
    phaseToken: "22222222-2222-4222-8222-222222222222",
    remainingReviewSlots: 1,
  });
  deps.completeReview.mockResolvedValue({ phase: "completed" });
  deps.fail.mockResolvedValue({ phase: "failed" });
  const project = blankProject();
  const admission = await admitAuthoringReviewPhase({
    ...input(),
    provider: "chatgpt",
    runId: "11111111-1111-4111-8111-111111111111",
    reviewPhase: "review",
    ownerSession: { ownerId: "owner-1", sessionId: "session-1" },
    project,
  });
  const binding = {
    version: 1 as const,
    projectId: project.id,
    revision: project.revision,
    digest: "a".repeat(64),
  };
  await admission.complete(binding, false, new AbortController().signal);
  await admission.fail(Error("release failed"));
  await admission.fail(Error("late duplicate"));
  expect(deps.completeReview).toHaveBeenCalledOnce();
  expect(deps.fail).toHaveBeenCalledOnce();
  expect(deps.fail).toHaveBeenCalledWith(
    expect.objectContaining({
      runId: "11111111-1111-4111-8111-111111111111",
      phaseToken: "22222222-2222-4222-8222-222222222222",
      revision: project.revision,
      sceneBindingDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    }),
  );
});

it("admits a fresh review only for the exact failed scene and request", async () => {
  const value = recoveryInput();
  const prior = await matchingPrior(value);
  deps.readRun.mockResolvedValue(prior);
  deps.issueReviewOnly.mockResolvedValue({
    runId: "44444444-4444-4444-8444-444444444444",
    trialRemaining: null,
    expiresAt: new Date(),
  });

  const admitted = await admitReviewOnlyAuthoringRun(value);

  expect(deps.readRun).toHaveBeenCalledWith(value.priorRunId);
  expect(deps.issueReviewOnly).toHaveBeenCalledWith({
    identityHash: prior.identityHash,
    projectId: value.project.id,
    provider: value.provider,
    model: value.model,
    requestFingerprint: prior.requestFingerprint,
    priorRunId: value.priorRunId,
    initialRevision: prior.completedRevision,
    initialSceneDigest: prior.completedSceneBindingDigest,
  });
  expect(admitted).toEqual({
    runId: "44444444-4444-4444-8444-444444444444",
    trialRemaining: null,
  });
  expect(admitted).not.toHaveProperty("phaseToken");
});

it("rejects a stale scene without issuing or claiming a review run", async () => {
  const value = recoveryInput("free");
  const prior = await matchingPrior(value);
  deps.readRun.mockResolvedValue({
    ...prior,
    completedSceneBindingDigest: "b".repeat(64),
  });

  await expect(admitReviewOnlyAuthoringRun(value)).rejects.toMatchObject({
    status: 409,
    message: "This failed review can no longer be recovered.",
  });
  expect(deps.issueReviewOnly).not.toHaveBeenCalled();
});

it("rejects a different identity, provider, or prompt with the same safe error", async () => {
  for (const mismatch of ["identity", "provider", "prompt"] as const) {
    const value = recoveryInput();
    const prior = await matchingPrior(value);
    deps.readRun.mockResolvedValue({
      ...prior,
      ...(mismatch === "identity" ? { identityHash: "c".repeat(64) } : {}),
      ...(mismatch === "provider" ? { provider: "chatgpt" } : {}),
    });
    const current =
      mismatch === "prompt"
        ? { ...value, prompt: "A different request" }
        : value;

    await expect(admitReviewOnlyAuthoringRun(current)).rejects.toMatchObject({
      status: 409,
      message: "This failed review can no longer be recovered.",
    });
    expect(deps.issueReviewOnly).not.toHaveBeenCalled();
    deps.readRun.mockReset();
  }
});

it.each(["active", "reviewing", "final-review", "finalized"] as const)(
  "rejects a %s prior run without issuing a replacement",
  async (phase) => {
    const value = recoveryInput();
    deps.readRun.mockResolvedValue({ ...(await matchingPrior(value)), phase });

    await expect(admitReviewOnlyAuthoringRun(value)).rejects.toMatchObject({
      status: 409,
    });
    expect(deps.issueReviewOnly).not.toHaveBeenCalled();
  },
);

it.each(["reviewing", "final-review"] as const)(
  "reclaims a stale stranded %s prior run on recovery",
  async (phase) => {
    const value = recoveryInput();
    const prior = await matchingPrior(value);
    deps.readRun.mockResolvedValue({
      ...prior,
      phase,
      staleReview: true,
    });
    deps.issueReviewOnly.mockResolvedValue({
      runId: "44444444-4444-4444-8444-444444444444",
      trialRemaining: null,
      expiresAt: new Date(),
    });

    const admitted = await admitReviewOnlyAuthoringRun(value);

    expect(deps.issueReviewOnly).toHaveBeenCalledWith(
      expect.objectContaining({
        priorRunId: value.priorRunId,
        reclaimStaleReview: true,
      }),
    );
    expect(admitted).toEqual({
      runId: "44444444-4444-4444-8444-444444444444",
      trialRemaining: null,
    });
  },
);

it("charges one free claim atomically after validating the prior run", async () => {
  const value = recoveryInput("free");
  deps.readRun.mockResolvedValue(await matchingPrior(value));
  deps.issueReviewOnly.mockResolvedValue({
    runId: "44444444-4444-4444-8444-444444444444",
    trialRemaining: 2,
    expiresAt: new Date(),
  });

  const admitted = await admitReviewOnlyAuthoringRun(value);

  expect(deps.issueReviewOnly).toHaveBeenCalledOnce();
  expect(deps.issueReviewOnly.mock.calls[0][0]).toMatchObject({
    provider: "free",
    trialIdentity: expect.objectContaining({ identityHash: "a".repeat(64) }),
    initialRevision: value.project.revision,
  });
  expect(admitted).toEqual({
    runId: "44444444-4444-4444-8444-444444444444",
    trialRemaining: 2,
    trialCookie: "orbsie_trial=synthetic",
  });
});

it("preserves free trial exhaustion as an HTTP 429", async () => {
  const value = recoveryInput("free");
  deps.readRun.mockResolvedValue(await matchingPrior(value));
  deps.issueReviewOnly.mockRejectedValue(new TrialExhausted());

  await expect(admitReviewOnlyAuthoringRun(value)).rejects.toMatchObject({
    status: 429,
  });
});

it("maps a duplicate recovery conflict to a safe HTTP 409", async () => {
  const value = recoveryInput();
  deps.readRun.mockResolvedValue(await matchingPrior(value));
  deps.issueReviewOnly.mockRejectedValue(
    new AuthoringRunLedgerError(
      "phase-conflict",
      "The stored error must not be exposed.",
    ),
  );

  await expect(admitReviewOnlyAuthoringRun(value)).rejects.toMatchObject({
    status: 409,
    message: "This failed review can no longer be recovered.",
  });
});

it("returns the existing unexpired review run after a duplicate conflict", async () => {
  const value = recoveryInput();
  deps.readRun.mockResolvedValue(await matchingPrior(value));
  deps.issueReviewOnly.mockRejectedValue(
    new AuthoringRunLedgerError("phase-conflict", "Duplicate recovery."),
  );
  deps.readRecoveredRun.mockResolvedValue(await matchingRecoveredRun(value));

  await expect(admitReviewOnlyAuthoringRun(value)).resolves.toEqual({
    runId: "55555555-5555-4555-8555-555555555555",
    trialRemaining: null,
  });
  expect(deps.issueReviewOnly).toHaveBeenCalledOnce();
  expect(deps.readRecoveredRun).toHaveBeenCalledWith(value.priorRunId);
});

it.each([
  ["identity", { identityHash: "c".repeat(64) }],
  ["project", { projectId: "another-project" }],
  ["provider", { provider: "chatgpt" }],
  ["model", { model: "another/model" }],
  ["effort", { effort: "minimal" }],
  ["fingerprint", { requestFingerprint: "d".repeat(64) }],
  ["initial revision", { initialRevision: 4 }],
  ["initial digest", { initialSceneDigest: "e".repeat(64) }],
  ["completed revision", { completedRevision: 4 }],
  ["completed digest", { completedSceneBindingDigest: "e".repeat(64) }],
] as const)(
  "rejects a duplicate recovery with a different %s",
  async (_label, mismatch) => {
    const value = recoveryInput();
    deps.readRun.mockResolvedValue(await matchingPrior(value));
    deps.issueReviewOnly.mockRejectedValue(
      new AuthoringRunLedgerError("phase-conflict", "Duplicate recovery."),
    );
    deps.readRecoveredRun.mockResolvedValue({
      ...(await matchingRecoveredRun(value)),
      ...mismatch,
    });

    await expect(admitReviewOnlyAuthoringRun(value)).rejects.toMatchObject({
      status: 409,
      message: "This failed review can no longer be recovered.",
    });
    expect(deps.trialRemaining).not.toHaveBeenCalled();
  },
);

it.each([
  ["expired", { live: false }],
  ["consumed", { remainingReviewSlots: 2 }],
  ["reviewing", { phase: "reviewing" }],
  ["finalized", { phase: "finalized" }],
  ["failed", { phase: "failed" }],
] as const)(
  "does not reuse an %s duplicate recovery",
  async (_label, invalidState) => {
    const value = recoveryInput();
    deps.readRun.mockResolvedValue(await matchingPrior(value));
    deps.issueReviewOnly.mockRejectedValue(
      new AuthoringRunLedgerError("phase-conflict", "Duplicate recovery."),
    );
    deps.readRecoveredRun.mockResolvedValue({
      ...(await matchingRecoveredRun(value)),
      ...invalidState,
    });

    await expect(admitReviewOnlyAuthoringRun(value)).rejects.toMatchObject({
      status: 409,
      message: "This failed review can no longer be recovered.",
    });
  },
);

it("returns a zero free balance on retry without making another claim", async () => {
  const value = recoveryInput("free");
  deps.readRun.mockResolvedValue(await matchingPrior(value));
  deps.issueReviewOnly.mockRejectedValue(new TrialExhausted());
  deps.readRecoveredRun.mockResolvedValue(await matchingRecoveredRun(value));
  deps.trialRemaining.mockResolvedValue(0);

  await expect(admitReviewOnlyAuthoringRun(value)).resolves.toEqual({
    runId: "55555555-5555-4555-8555-555555555555",
    trialRemaining: 0,
    trialCookie: "orbsie_trial=synthetic",
  });
  expect(deps.issueReviewOnly).toHaveBeenCalledOnce();
  expect(deps.trialRemaining).toHaveBeenCalledOnce();
  expect(deps.trialRemaining).toHaveBeenCalledWith(value.trialIdentity);
});

it("returns the same child from concurrent admission retries", async () => {
  const value = recoveryInput("free");
  const prior = await matchingPrior(value);
  const recovered = await matchingRecoveredRun(value);
  deps.readRun.mockResolvedValue(prior);
  deps.readRecoveredRun.mockResolvedValue(recovered);
  let attempts = 0;
  deps.issueReviewOnly.mockImplementation(async () => {
    attempts += 1;
    if (attempts === 1)
      return {
        runId: recovered.runId,
        trialRemaining: 2,
        expiresAt: new Date(),
      };
    throw new AuthoringRunLedgerError("phase-conflict", "Duplicate recovery.");
  });
  deps.trialRemaining.mockResolvedValue(2);

  const results = await Promise.all([
    admitReviewOnlyAuthoringRun(value),
    admitReviewOnlyAuthoringRun(value),
  ]);

  expect(results.map((result) => result.runId)).toEqual([
    recovered.runId,
    recovered.runId,
  ]);
  expect(deps.issueReviewOnly).toHaveBeenCalledTimes(2);
  expect(deps.trialRemaining).toHaveBeenCalledOnce();
});

it("does not read or issue a prior run after cancellation", async () => {
  const value = recoveryInput();
  const controller = new AbortController();
  controller.abort();

  await expect(
    admitReviewOnlyAuthoringRun({ ...value, signal: controller.signal }),
  ).rejects.toThrow();
  expect(deps.readRun).not.toHaveBeenCalled();
  expect(deps.issueReviewOnly).not.toHaveBeenCalled();

  const duringRead = recoveryInput();
  const readController = new AbortController();
  const prior = await matchingPrior({
    ...duringRead,
    signal: readController.signal,
  });
  deps.readRun.mockImplementation(async () => {
    readController.abort();
    return prior;
  });
  await expect(
    admitReviewOnlyAuthoringRun({
      ...duringRead,
      signal: readController.signal,
    }),
  ).rejects.toThrow();
  expect(deps.issueReviewOnly).not.toHaveBeenCalled();
});
