import type { AuthoringReviewResponse } from "../authoring-review-response";
import type { Project } from "../protocol";
import {
  createGameplayGeometryDigest,
  createSceneBinding,
} from "../scene-binding";
import type { AuthoringReviewAdmission } from "./authoring-run-admission";
import type { AuthoringReviewPhase } from "./authoring-run-ledger";
import {
  EXTENDED_AUTHORING_RUN_REVIEW_SLOTS,
  MAX_EXTENDED_REVIEW_RESULT_BYTES,
} from "./authoring-run-limits";
import type { DetachedGameplayEvidence } from "./detached-gameplay-verification";
import type { SceneReviewExecutionResult } from "./scene-review-execution";

const MIN_REVIEW_TIME_MS = 20_000;

export function buildAuthoringReviewResponse(
  result: SceneReviewExecutionResult,
  phase: AuthoringReviewPhase,
  remainingReviewSlots: number,
): AuthoringReviewResponse {
  const { revision, digest } = result.binding;
  return {
    review: result.review,
    corrections: result.corrections,
    binding: { revision, digest },
    revision,
    digest,
    scope: result.review.scope,
    remainingCalls:
      phase === "final-review" || result.review.verdict === "accept"
        ? 0
        : remainingReviewSlots,
  };
}

export function watchExtendedReviewLease(
  leaseActive: () => Promise<boolean>,
  signal: AbortSignal,
) {
  const cancellation = new AbortController();
  const executionSignal = AbortSignal.any([signal, cancellation.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watching = true;
  const schedule = () => {
    if (!watching || executionSignal.aborted) return;
    timer = setTimeout(async () => {
      if (!watching || executionSignal.aborted) return;
      try {
        if (!(await leaseActive()) && watching) cancellation.abort();
      } catch {
        // Transient read failures leave the provider deadline and commit fence in force.
      }
      schedule();
    }, 3000);
  };
  schedule();
  return {
    signal: executionSignal,
    stop() {
      watching = false;
      clearTimeout(timer);
    },
  };
}

type DetachedReviewInput = {
  /** A completed and archived review result from this invocation. */
  initial: SceneReviewExecutionResult;
  remainingCalls: number;
  signal: AbortSignal;
  remainingTimeMs: () => number;
  verifyGameplay?: (
    project: Project,
    signal: AbortSignal,
  ) => Promise<DetachedGameplayEvidence | undefined>;
  admit: (
    project: Project,
    phase: AuthoringReviewPhase,
    signal: AbortSignal,
  ) => Promise<AuthoringReviewAdmission>;
  execute: (
    project: Project,
    phase: AuthoringReviewPhase,
    signal: AbortSignal,
    previous: SceneReviewExecutionResult,
    gameplay?: DetachedGameplayEvidence,
  ) => Promise<SceneReviewExecutionResult>;
};

type DetachedReviewOutcome = {
  reason:
    | "accepted"
    | "final-review"
    | "no-remaining-calls"
    | "cancelled"
    | "time-budget"
    | "unverified-candidate"
    | "admission-rejected"
    | "failed";
  completedPasses: number;
};

async function preparedCandidate(result: SceneReviewExecutionResult) {
  const { binding, corrections, geometryCheck, review } = result;
  if (geometryCheck?.status === "unavailable") return;
  if (
    !geometryCheck &&
    corrections.some(
      (command) =>
        command.type === "set_geometry" &&
        command.geometry.kind === "generated",
    )
  )
    return;
  const project = geometryCheck?.project ?? result.project;
  if (
    project.entities.some(
      ({ stage, geometry }) =>
        stage !== "ready" ||
        !geometry ||
        (geometry.kind === "generated" && !geometry.model),
    )
  )
    return;
  if (
    project.id !== binding.projectId ||
    project.id !== review.projectId ||
    project.revision !== binding.revision ||
    corrections.length < 2 ||
    corrections.at(-1)?.type !== "commit_revision" ||
    project.revision !== review.reviewedRevision + corrections.length
  )
    return;
  try {
    const candidateBinding = await createSceneBinding(project);
    if (
      candidateBinding.version === binding.version &&
      candidateBinding.digest === binding.digest
    )
      return project;
  } catch {
    // A snapshot that cannot be bound can still be handled by the editor.
  }
}

/** Review only the exact prepared snapshot of the most recent archived pass. */
export async function continueDetachedAuthoringReview({
  initial,
  remainingCalls,
  signal,
  remainingTimeMs,
  verifyGameplay,
  admit,
  execute,
}: DetachedReviewInput): Promise<DetachedReviewOutcome> {
  let completedPasses = 0;
  const finish = (reason: DetachedReviewOutcome["reason"]) => ({
    reason,
    completedPasses,
  });
  if (initial.review.verdict === "accept") return finish("accepted");
  if (
    !Number.isInteger(remainingCalls) ||
    remainingCalls < 1 ||
    remainingCalls >= EXTENDED_AUTHORING_RUN_REVIEW_SLOTS
  )
    return finish("no-remaining-calls");

  let previous = initial;
  for (let available = remainingCalls; available > 0; available -= 1) {
    if (signal.aborted) return finish("cancelled");
    if (remainingTimeMs() < MIN_REVIEW_TIME_MS) return finish("time-budget");
    const project = await preparedCandidate(previous);
    if (signal.aborted) return finish("cancelled");
    if (!project) return finish("unverified-candidate");
    if (remainingTimeMs() < MIN_REVIEW_TIME_MS) return finish("time-budget");

    let gameplay: DetachedGameplayEvidence | undefined;
    if (project.game) {
      try {
        gameplay = await verifyGameplay?.(project, signal);
      } catch {
        // An unavailable simulation leaves this candidate for the editor.
      }
      if (signal.aborted) return finish("cancelled");
      if (remainingTimeMs() < MIN_REVIEW_TIME_MS) return finish("time-budget");
      if (!gameplay) return finish("unverified-candidate");
    }

    const phase = available === 1 ? "final-review" : "review";
    let admission: AuthoringReviewAdmission | undefined;
    let leaseWatch: ReturnType<typeof watchExtendedReviewLease> | undefined;
    let leaseRevoked = false;
    try {
      admission = await admit(project, phase, signal);
      signal.throwIfAborted();
      const leaseActive = admission.extendedLeaseActive;
      if (
        admission.reviewPhase !== phase ||
        admission.remainingReviewSlots !== available - 1 ||
        !leaseActive
      )
        throw Error("The detached review admission is inconsistent.");
      if (!(await leaseActive())) {
        leaseRevoked = true;
        throw Error("The detached review lease is no longer active.");
      }
      signal.throwIfAborted();
      leaseWatch = watchExtendedReviewLease(leaseActive, signal);
      const passSignal = leaseWatch.signal;
      const result = gameplay
        ? await execute(project, phase, passSignal, previous, gameplay)
        : await execute(project, phase, passSignal, previous);
      passSignal.throwIfAborted();
      const accepted = result.review.verdict === "accept";
      if (project.game && !result.project.game)
        throw Error("The detached review removed the game program.");
      const response = buildAuthoringReviewResponse(
        result,
        phase,
        available - 1,
      );
      if (accepted && (project.game || result.project.game)) {
        if (
          !gameplay?.passed ||
          result.review.projectId !== project.id ||
          result.review.reviewedRevision !== project.revision ||
          result.project.id !== project.id ||
          result.project.revision !== project.revision ||
          result.project.seed !== project.seed ||
          result.binding.version !== previous.binding.version ||
          result.binding.projectId !== project.id ||
          result.binding.revision !== project.revision ||
          result.binding.digest !== previous.binding.digest ||
          result.corrections.length !== 0 ||
          (await createGameplayGeometryDigest(result.project)) !==
            gameplay.geometryDigest
        )
          throw Error(
            "The accepted candidate did not pass gameplay verification.",
          );
        response.gameplayVerificationDigest = gameplay.geometryDigest;
      }
      if (
        Buffer.byteLength(JSON.stringify(response)) >
        MAX_EXTENDED_REVIEW_RESULT_BYTES
      )
        throw Error("The detached review result is too large to archive.");
      // The ledger clears the lease at completion and fences the write itself.
      leaseWatch.stop();
      passSignal.throwIfAborted();
      await admission.complete(result.binding, accepted, passSignal, response);
      completedPasses += 1;
      if (accepted) return finish("accepted");
      if (phase === "final-review") return finish("final-review");
      previous = result;
    } catch (error) {
      leaseWatch?.stop();
      await admission?.fail(error).catch(() => undefined);
      if (leaseRevoked || signal.aborted || leaseWatch?.signal.aborted)
        return finish("cancelled");
      return finish(admission ? "failed" : "admission-rejected");
    }
  }
  return finish("no-remaining-calls");
}
