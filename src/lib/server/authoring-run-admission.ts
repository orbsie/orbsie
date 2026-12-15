import { createSceneBinding } from "../scene-binding";
import type { Project } from "../protocol";
import type { SceneBinding } from "../scene-binding";
import type { AuthoringReviewResponse } from "../authoring-review-response";
import {
  admitAuthoringReview,
  AUTHORING_RUN_REVIEW_SLOTS,
  completeInitialAuthoringRun,
  claimExtendedInitialRepair,
  claimInitialContinuation,
  completeAuthoringReview,
  extendedReviewLeaseActive,
  failAuthoringRun,
  hasReplayableExtendedReview,
  issueAuthoringRun,
  issueReviewOnlyAuthoringRun,
  readAuthoringRun,
  readReviewOnlyAuthoringRunForParent,
  resumeExtendedAuthoringRun,
  AuthoringRunLedgerError,
  type AuthoringReviewPhase,
  type AuthoringProvider,
  type AuthoringRunBinding,
  type AuthoringReviewProfile,
  type ExtendedAuthoringReplayMode,
  type ReviewCandidateDigests,
} from "./authoring-run-ledger";
import { HttpError } from "./auth";
import {
  authoringRequestFingerprint,
  resolveAuthoringRequestIdentity,
  type AuthoringOwnerSession,
} from "./authoring-run-identity";
import {
  TrialExhausted,
  trialRemaining as readTrialRemaining,
  type TrialIdentity,
} from "./trial";
import type {
  AuthoringLifecycleHooks,
  SceneFailureCause,
} from "../scene-binding";
import {
  EXTENDED_AUTHORING_RUN_REVIEW_SLOTS,
  isExtendedAuthoringProvider,
} from "./authoring-run-limits";

const AUTHORING_REVIEW_FLAG = "1";

export type InitialAuthoringAdmissionInput = {
  request: Request;
  project: Project;
  prompt: string;
  provider: AuthoringProvider;
  model: string;
  effort?: string;
  selected?: string;
  localModeling: boolean;
  browserModeling: boolean;
  reviewProfile?: AuthoringReviewProfile;
  signal: AbortSignal;
  trialIdentity?: TrialIdentity;
  /** Server-derived identity for linked providers; never read from JSON. */
  ownerSession?: AuthoringOwnerSession;
};

export type AuthoritativeSceneBinding = Pick<
  SceneBinding,
  "version" | "projectId" | "revision" | "digest"
>;

/** What a failed initial phase returned to the visitor's free allowance. */
export type InitialAuthoringFailureSettlement = {
  promptRefunded: boolean;
  /** Free prompts left after a refund; absent when nothing was refunded. */
  trialRemaining?: number;
};

export type InitialAuthoringAdmission = {
  runId: string;
  extendedDeadline?: number;
  claimInitialRepair?: (
    signal: AbortSignal,
  ) => Promise<false | { remainingReviewCalls: number }>;
  claimInitialContinuation?: (
    signal: AbortSignal,
  ) => Promise<false | { remainingReviewCalls: number }>;
  trialRemaining: number | null;
  trialCookie?: string;
  lifecycle: AuthoringLifecycleHooks;
  complete(
    binding: AuthoritativeSceneBinding,
    signal: AbortSignal,
    nextDetachedReview?: NonNullable<
      Parameters<typeof completeInitialAuthoringRun>[0]["nextDetachedReview"]
    >,
  ): Promise<void>;
  /**
   * Fail the initial phase once. Every caller, including the lifecycle hook,
   * shares the first call's write; later causes are ignored.
   */
  fail(error: unknown, cause?: SceneFailureCause): Promise<void>;
  /** The first failure's settlement; undefined while the phase has not failed. */
  failureSettlement(): Promise<InitialAuthoringFailureSettlement> | undefined;
};

export type AuthoringReviewAdmission = {
  runId: string;
  reviewPhase: AuthoringReviewPhase;
  remainingReviewSlots: number;
  seenCandidateDigests?: readonly string[];
  extendedDeadline?: number;
  extendedLeaseActive?: () => Promise<boolean>;
  canContinueDetached?: (
    binding: AuthoritativeSceneBinding,
    signal: AbortSignal,
  ) => Promise<boolean>;
  trialCookie?: string;
  complete(
    binding: AuthoritativeSceneBinding,
    accepted: boolean,
    signal: AbortSignal,
    response?: AuthoringReviewResponse,
    nextDetachedReview?: { jobId: string; payload: string },
    candidateDigests?: ReviewCandidateDigests,
  ): Promise<void>;
  fail(error: unknown): Promise<void>;
};

export type ReviewOnlyAuthoringAdmission = {
  runId: string;
  trialRemaining: number | null;
  trialCookie?: string;
};

type ReviewRecoveryInput = Omit<
  InitialAuthoringAdmissionInput,
  "reviewProfile"
> & {
  priorRunId: string;
};

export function authoringReviewConfigured() {
  return process.env.ORBSIE_AUTHORING_REVIEW === AUTHORING_REVIEW_FLAG;
}

export function extendedAuthoringConfigured() {
  return (
    authoringReviewConfigured() && process.env.ORBSIE_EXTENDED_AUTHORING === "1"
  );
}

export function readAuthoringReviewProfile(
  request: Request,
  provider: AuthoringProvider,
  enabled: boolean,
) {
  const requested = request.headers.get("X-Orbsie-Authoring-Profile");
  if (requested === null) return undefined;
  if (
    requested !== "extended" ||
    !isExtendedAuthoringProvider(provider) ||
    !enabled ||
    !extendedAuthoringConfigured()
  )
    throw new HttpError(
      400,
      "Extended builds require an OpenAI or OpenRouter connection and available extended review.",
    );
  return requested;
}

function cancellationError(signal: AbortSignal) {
  return signal.reason instanceof Error
    ? signal.reason
    : Error("Generation cancelled.");
}

function invalidRecoveryError() {
  return new HttpError(409, "This failed review can no longer be recovered.");
}

async function readReviewSceneBinding(project: Project) {
  try {
    return await createSceneBinding(project);
  } catch {
    throw new HttpError(400, "The reviewed scene is invalid.");
  }
}

export async function admitExtendedAuthoringRecovery(
  input: ReviewRecoveryInput & { replayMode?: ExtendedAuthoringReplayMode },
) {
  if (
    !isExtendedAuthoringProvider(input.provider) ||
    !extendedAuthoringConfigured()
  )
    throw new HttpError(
      400,
      "Extended builds require an OpenRouter or AI Gateway connection and available extended review.",
    );
  if (input.signal.aborted) throw cancellationError(input.signal);

  const checkpoint = await readReviewSceneBinding(input.project);
  const linked = await resolveAuthoringRequestIdentity(input);
  if (input.signal.aborted) throw cancellationError(input.signal);
  const reviewProfile = "extended";
  try {
    const resumed = await resumeExtendedAuthoringRun({
      runId: input.priorRunId,
      identityHash: linked.identityHash,
      projectId: input.project.id,
      provider: input.provider,
      model: input.model,
      effort: input.effort,
      requestFingerprint: authoringRequestFingerprint({
        ...input,
        reviewProfile,
      }),
      reviewProfile,
      checkpointRevision: checkpoint.revision,
      checkpointDigest: checkpoint.digest,
      ...(input.replayMode ? { replayMode: input.replayMode } : {}),
      signal: input.signal,
    });
    return {
      ...resumed,
      trialRemaining: null,
      ...(linked.trialCookie ? { trialCookie: linked.trialCookie } : {}),
    };
  } catch (error) {
    if (error instanceof AuthoringRunLedgerError) {
      if (error.code === "review-in-progress")
        throw new HttpError(
          409,
          "A review is still running. Try resuming the extended build shortly.",
        );
      throw new HttpError(
        410,
        input.replayMode === "inspect" && error.code === "phase-conflict"
          ? "This build has no finished review to restore. Reconnect OpenRouter to resume it."
          : error.code === "expired"
            ? "The extended build reached its time limit."
            : "This extended build can no longer be resumed.",
      );
    }
    throw error;
  }
}

/** Admit a fresh review run only when its failed predecessor matches the
 * exact saved scene and request that the caller is trying to recover. */
export async function admitReviewOnlyAuthoringRun(
  input: ReviewRecoveryInput,
): Promise<ReviewOnlyAuthoringAdmission> {
  if (!authoringReviewConfigured())
    throw new HttpError(
      503,
      "Authoring review is temporarily unavailable. Retry shortly.",
    );
  if (input.signal.aborted) throw cancellationError(input.signal);

  const expectedBinding = await readReviewSceneBinding(input.project);
  if (input.signal.aborted) throw cancellationError(input.signal);

  const linked = await resolveAuthoringRequestIdentity({
    request: input.request,
    provider: input.provider,
    trialIdentity: input.trialIdentity,
    ownerSession: input.ownerSession,
  });
  if (input.signal.aborted) throw cancellationError(input.signal);
  const binding: AuthoringRunBinding = {
    identityHash: linked.identityHash,
    projectId: input.project.id,
    provider: input.provider,
    model: input.model,
    ...(input.effort === undefined ? {} : { effort: input.effort }),
    requestFingerprint: authoringRequestFingerprint(input),
  };

  let prior: Awaited<ReturnType<typeof readAuthoringRun>>;
  try {
    prior = await readAuthoringRun(input.priorRunId);
  } catch (error) {
    if (
      error instanceof AuthoringRunLedgerError &&
      (error.code === "not-found" || error.code === "invalid-input")
    )
      throw invalidRecoveryError();
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      503,
      "Authoring review is temporarily unavailable. Retry shortly.",
    );
  }
  if (input.signal.aborted) throw cancellationError(input.signal);

  const reclaimStaleReview =
    (prior.phase === "reviewing" || prior.phase === "final-review") &&
    prior.staleReview === true;
  if (
    (prior.phase !== "failed" && !reclaimStaleReview) ||
    prior.reviewProfile === "extended" ||
    prior.completedRevision === null ||
    prior.completedSceneBindingDigest === null ||
    prior.identityHash !== binding.identityHash ||
    prior.projectId !== binding.projectId ||
    prior.provider !== binding.provider ||
    prior.model !== binding.model ||
    prior.effort !== (binding.effort ?? null) ||
    prior.requestFingerprint !== binding.requestFingerprint ||
    prior.completedRevision !== expectedBinding.revision ||
    prior.completedSceneBindingDigest !== expectedBinding.digest
  )
    throw invalidRecoveryError();
  if (input.signal.aborted) throw cancellationError(input.signal);

  let issued: Awaited<ReturnType<typeof issueReviewOnlyAuthoringRun>>;
  try {
    issued = await issueReviewOnlyAuthoringRun({
      ...binding,
      priorRunId: input.priorRunId,
      initialRevision: expectedBinding.revision,
      initialSceneDigest: expectedBinding.digest,
      ...(reclaimStaleReview ? { reclaimStaleReview: true } : {}),
      ...(input.provider === "free"
        ? { trialIdentity: input.trialIdentity }
        : {}),
    });
  } catch (error) {
    // A true new claim exhaustion remains a 429. A concurrent duplicate may
    // exhaust after its winner has already created the reusable child.
    const freeTrialExhausted =
      input.provider === "free" && error instanceof TrialExhausted;
    const duplicateConflict =
      error instanceof AuthoringRunLedgerError &&
      error.code === "phase-conflict";
    if (error instanceof HttpError && !freeTrialExhausted) throw error;
    if (duplicateConflict || freeTrialExhausted) {
      if (input.signal.aborted) throw cancellationError(input.signal);
      let recovered: Awaited<
        ReturnType<typeof readReviewOnlyAuthoringRunForParent>
      >;
      try {
        recovered = await readReviewOnlyAuthoringRunForParent(input.priorRunId);
      } catch {
        throw new HttpError(
          503,
          "Authoring review is temporarily unavailable. Retry shortly.",
        );
      }
      if (input.signal.aborted) throw cancellationError(input.signal);
      if (!recovered && freeTrialExhausted) throw error;
      if (
        !recovered ||
        !recovered.live ||
        recovered.phase !== "completed" ||
        recovered.remainingReviewSlots !== AUTHORING_RUN_REVIEW_SLOTS ||
        recovered.identityHash !== binding.identityHash ||
        recovered.projectId !== binding.projectId ||
        recovered.provider !== binding.provider ||
        recovered.model !== binding.model ||
        recovered.effort !== (binding.effort ?? null) ||
        recovered.requestFingerprint !== binding.requestFingerprint ||
        recovered.initialRevision !== expectedBinding.revision ||
        recovered.initialSceneDigest !== expectedBinding.digest ||
        recovered.completedRevision !== expectedBinding.revision ||
        recovered.completedSceneBindingDigest !== expectedBinding.digest
      )
        throw invalidRecoveryError();

      let remaining: number | null = null;
      if (input.provider === "free") {
        if (
          !linked.trialIdentity ||
          linked.trialIdentity.identityHash !== binding.identityHash
        )
          throw invalidRecoveryError();
        try {
          // The original claim already succeeded. Report the current balance,
          // including zero, without attempting another claim.
          remaining = await readTrialRemaining(linked.trialIdentity);
        } catch {
          throw new HttpError(
            503,
            "Authoring review is temporarily unavailable. Retry shortly.",
          );
        }
      }
      return {
        runId: recovered.runId,
        trialRemaining: remaining,
        ...(linked.trialCookie ? { trialCookie: linked.trialCookie } : {}),
      };
    }
    if (error instanceof HttpError) throw error;
    if (
      error instanceof AuthoringRunLedgerError &&
      error.code === "invalid-input"
    )
      throw new HttpError(400, "The review request is invalid.");
    throw new HttpError(
      503,
      "Authoring review is temporarily unavailable. Retry shortly.",
    );
  }

  return {
    runId: issued.runId,
    trialRemaining: issued.trialRemaining,
    ...(linked.trialCookie ? { trialCookie: linked.trialCookie } : {}),
  };
}

/**
 * Admit the initial authoring phase before inference. The returned hooks keep
 * all phase tokens private and bind completion to the validated scene binding
 * produced by the generation adapter.
 */
export async function admitInitialAuthoringRun(
  input: InitialAuthoringAdmissionInput,
): Promise<InitialAuthoringAdmission> {
  if (!authoringReviewConfigured())
    throw new HttpError(
      503,
      "Authoring review is temporarily unavailable. Retry shortly.",
    );
  if (input.signal.aborted) throw cancellationError(input.signal);

  const initialBinding = await createSceneBinding(input.project);
  const linked = await resolveAuthoringRequestIdentity({
    request: input.request,
    provider: input.provider,
    trialIdentity: input.trialIdentity,
    ownerSession: input.ownerSession,
  });
  const identityHash = linked.identityHash;
  if (!identityHash)
    throw new HttpError(
      503,
      "Authoring review is temporarily unavailable. Retry shortly.",
    );

  const binding: AuthoringRunBinding = {
    identityHash,
    projectId: input.project.id,
    provider: input.provider,
    model: input.model,
    ...(input.effort === undefined ? {} : { effort: input.effort }),
    requestFingerprint: authoringRequestFingerprint(input),
    ...(input.reviewProfile === "extended"
      ? { reviewProfile: "extended" }
      : {}),
  };
  let issued: Awaited<ReturnType<typeof issueAuthoringRun>>;
  try {
    issued = await issueAuthoringRun({
      ...binding,
      initialRevision: input.project.revision,
      initialSceneDigest: initialBinding.digest,
      ...(input.provider === "free"
        ? { trialIdentity: input.trialIdentity }
        : {}),
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      503,
      "Authoring review is temporarily unavailable. Retry shortly.",
    );
  }
  let terminal: "active" | "completed" | "failed" = "active";
  let failurePromise: Promise<InitialAuthoringFailureSettlement> | undefined;
  const initialFailure = async (
    _error: unknown,
    cause?: SceneFailureCause,
  ): Promise<void> => {
    if (terminal === "completed" || terminal === "failed") {
      await failurePromise;
      return;
    }
    terminal = "failed";
    failurePromise = failAuthoringRun({
      ...binding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
      revision: input.project.revision,
      sceneBindingDigest: initialBinding.digest,
      // The claim's own identity names the exact buckets it charged, even
      // if the UTC day has changed since.
      ...(input.provider === "free" && input.trialIdentity
        ? { trialIdentity: input.trialIdentity }
        : {}),
      providerFailedBeforeOutput: cause?.providerFailedBeforeOutput === true,
    }).then(
      (failure): InitialAuthoringFailureSettlement => ({
        promptRefunded: failure?.promptRefunded === true,
        ...(failure?.promptRefunded && failure.trialRemaining !== undefined
          ? { trialRemaining: failure.trialRemaining }
          : {}),
      }),
      () => ({ promptRefunded: false }),
    );
    await failurePromise;
  };
  const complete = async (
    completedBinding: AuthoritativeSceneBinding,
    signal: AbortSignal,
    nextDetachedReview?: Parameters<
      typeof completeInitialAuthoringRun
    >[0]["nextDetachedReview"],
  ) => {
    if (terminal !== "active" || signal.aborted)
      throw cancellationError(signal);
    if (
      completedBinding.version !== initialBinding.version ||
      completedBinding.projectId !== input.project.id ||
      !Number.isSafeInteger(completedBinding.revision) ||
      completedBinding.revision < input.project.revision ||
      !/^[a-f0-9]{64}$/.test(completedBinding.digest)
    )
      throw Error("The completed scene binding is invalid.");
    await completeInitialAuthoringRun({
      ...binding,
      runId: issued.runId,
      phaseToken: issued.phaseToken,
      revision: completedBinding.revision,
      sceneBindingDigest: completedBinding.digest,
      signal,
      ...(nextDetachedReview ? { nextDetachedReview } : {}),
    });
    if (signal.aborted || terminal !== "active")
      throw cancellationError(signal);
    terminal = "completed";
  };
  const lifecycle: AuthoringLifecycleHooks = {
    onComplete: ({ binding: completedBinding, signal }) =>
      complete(completedBinding, signal),
    onFailure: ({ error, providerFailedBeforeOutput }) =>
      initialFailure(error, { providerFailedBeforeOutput }),
  };
  if (input.signal.aborted) {
    await initialFailure(cancellationError(input.signal));
    throw cancellationError(input.signal);
  }
  return {
    runId: issued.runId,
    claimInitialContinuation: async (signal) => {
      const claimSignal = AbortSignal.any([input.signal, signal]);
      claimSignal.throwIfAborted();
      if (terminal !== "active") return false;
      const claim = await claimInitialContinuation({
        ...binding,
        runId: issued.runId,
        phaseToken: issued.phaseToken,
        signal: claimSignal,
      });
      claimSignal.throwIfAborted();
      return terminal === "active" ? claim : false;
    },
    ...(input.reviewProfile === "extended"
      ? {
          extendedDeadline: new Date(issued.expiresAt).getTime(),
          claimInitialRepair: async (signal: AbortSignal) =>
            (await claimExtendedInitialRepair({
              ...binding,
              runId: issued.runId,
              phaseToken: issued.phaseToken,
              signal,
            }))
              ? {
                  remainingReviewCalls: EXTENDED_AUTHORING_RUN_REVIEW_SLOTS - 1,
                }
              : (false as const),
        }
      : {}),
    trialRemaining: issued.trialRemaining,
    ...(linked.trialCookie ? { trialCookie: linked.trialCookie } : {}),
    lifecycle,
    complete,
    fail: initialFailure,
    failureSettlement: () => failurePromise,
  };
}

/**
 * Reconstruct the initial server binding and atomically admit exactly one
 * review slot. The private phase token remains inside these completion hooks.
 */
export async function admitAuthoringReviewPhase(input: {
  request: Request;
  project: Project;
  prompt: string;
  provider: AuthoringProvider;
  model: string;
  effort?: string;
  selected?: string;
  localModeling: boolean;
  browserModeling: boolean;
  runId: string;
  reviewPhase: AuthoringReviewPhase;
  reviewProfile?: AuthoringReviewProfile;
  signal: AbortSignal;
  trialIdentity?: TrialIdentity;
  ownerSession?: AuthoringOwnerSession;
}): Promise<AuthoringReviewAdmission> {
  if (!authoringReviewConfigured())
    throw new HttpError(
      503,
      "Authoring review is temporarily unavailable. Retry shortly.",
    );
  if (input.signal.aborted) throw cancellationError(input.signal);

  const expectedBinding = await readReviewSceneBinding(input.project);
  const linked = await resolveAuthoringRequestIdentity({
    request: input.request,
    provider: input.provider,
    trialIdentity: input.trialIdentity,
    ownerSession: input.ownerSession,
  });
  const binding: AuthoringRunBinding = {
    identityHash: linked.identityHash,
    projectId: input.project.id,
    provider: input.provider,
    model: input.model,
    ...(input.effort === undefined ? {} : { effort: input.effort }),
    requestFingerprint: authoringRequestFingerprint(input),
    ...(input.reviewProfile === "extended"
      ? { reviewProfile: "extended" }
      : {}),
  };
  return admitBoundAuthoringReview({
    binding,
    expectedBinding,
    runId: input.runId,
    reviewPhase: input.reviewPhase,
    signal: input.signal,
    trialCookie: linked.trialCookie,
  });
}

/** Admit a pass with authority read from the locked server-side run ledger. */
export async function admitBoundAuthoringReview(input: {
  binding: AuthoringRunBinding;
  expectedBinding: AuthoritativeSceneBinding;
  runId: string;
  reviewPhase: AuthoringReviewPhase;
  signal: AbortSignal;
  trialCookie?: string;
  detachedJobId?: string;
  expectedRemainingReviewSlots?: number;
}): Promise<AuthoringReviewAdmission> {
  const { binding, expectedBinding } = input;
  const admitted = await admitAuthoringReview({
    ...binding,
    runId: input.runId,
    reviewPhase: input.reviewPhase,
    expectedRevision: expectedBinding.revision,
    expectedSceneBindingDigest: expectedBinding.digest,
    signal: input.signal,
    ...(input.detachedJobId
      ? {
          detachedJobId: input.detachedJobId,
          expectedRemainingReviewSlots: input.expectedRemainingReviewSlots,
        }
      : {}),
  });

  let terminal: "active" | "completed" | "failed" = "active";
  let failurePromise: Promise<void> | undefined;
  let failureCompensationAvailable = false;
  const fail = async (_error: unknown) => {
    if (terminal === "failed") return failurePromise;
    if (terminal === "completed" && !failureCompensationAvailable)
      return failurePromise;
    failureCompensationAvailable = false;
    terminal = "failed";
    failurePromise = failAuthoringRun({
      ...binding,
      runId: admitted.runId,
      phaseToken: admitted.phaseToken,
      revision: expectedBinding.revision,
      sceneBindingDigest: expectedBinding.digest,
    }).then(
      () => undefined,
      () => undefined,
    );
    return failurePromise;
  };
  const complete = async (
    completedBinding: AuthoritativeSceneBinding,
    accepted: boolean,
    signal: AbortSignal,
    response?: AuthoringReviewResponse,
    nextDetachedReview?: { jobId: string; payload: string },
    candidateDigests?: ReviewCandidateDigests,
  ) => {
    if (terminal !== "active" || signal.aborted)
      throw cancellationError(signal);
    if (
      completedBinding.version !== expectedBinding.version ||
      completedBinding.projectId !== binding.projectId ||
      !Number.isSafeInteger(completedBinding.revision) ||
      completedBinding.revision < expectedBinding.revision ||
      !/^[a-f0-9]{64}$/.test(completedBinding.digest)
    )
      throw Error("The completed scene binding is invalid.");
    await completeAuthoringReview({
      ...binding,
      runId: admitted.runId,
      phaseToken: admitted.phaseToken,
      reviewPhase: input.reviewPhase,
      revision: completedBinding.revision,
      sceneBindingDigest: completedBinding.digest,
      accepted,
      signal,
      ...(response ? { response } : {}),
      ...(nextDetachedReview ? { nextDetachedReview } : {}),
      ...(candidateDigests ? { candidateDigests } : {}),
    });
    if (signal.aborted || terminal !== "active")
      throw cancellationError(signal);
    terminal = "completed";
    failureCompensationAvailable = true;
  };
  if (input.signal.aborted) {
    await fail(cancellationError(input.signal));
    throw cancellationError(input.signal);
  }
  return {
    runId: admitted.runId,
    ...(binding.reviewProfile === "extended"
      ? {
          extendedDeadline: new Date(admitted.expiresAt).getTime(),
          extendedLeaseActive: () =>
            extendedReviewLeaseActive(admitted.runId, admitted.phaseToken),
          canContinueDetached: (
            completedBinding: AuthoritativeSceneBinding,
            signal: AbortSignal,
          ) =>
            hasReplayableExtendedReview({
              ...binding,
              runId: admitted.runId,
              revision: completedBinding.revision,
              sceneBindingDigest: completedBinding.digest,
              signal,
            }),
        }
      : {}),
    reviewPhase: input.reviewPhase,
    remainingReviewSlots: admitted.remainingReviewSlots,
    ...(admitted.seenCandidateDigests
      ? { seenCandidateDigests: admitted.seenCandidateDigests }
      : {}),
    ...(input.trialCookie ? { trialCookie: input.trialCookie } : {}),
    complete,
    fail,
  };
}
