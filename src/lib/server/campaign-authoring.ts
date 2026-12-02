import { z } from "zod";
import {
  campaignPlanSchema,
  compileCampaignPlan,
  previewCampaignFollowUp,
  type CampaignFollowUpScope,
  type CampaignLevelPlan,
  type CampaignPlan,
} from "../campaign-authoring-plan";
import { EXTENDED_AUTHORING_RUN_REVIEW_SLOTS } from "./authoring-run-limits";

export {
  campaignPlanSchema,
  classifyBuildScope,
  compileCampaignPlan,
  previewCampaignFollowUp,
  toCampaignManifest,
} from "../campaign-authoring-plan";
export type {
  BuildScope,
  CampaignFollowUpScope,
  CampaignLevelPlan,
  CampaignPlan,
} from "../campaign-authoring-plan";

export const CAMPAIGN_CALL_LIMIT = 1 + EXTENDED_AUTHORING_RUN_REVIEW_SLOTS;
export const CAMPAIGN_TIME_LIMIT_MS = 15 * 60_000;
const MAX_WITNESS_LENGTH = 12_000;

export type CampaignWitness = { passed: boolean; witness: string };
export type CampaignVerificationFailure = {
  phase: "level" | "campaign";
  levelId?: string;
  witness: string;
};

export type CampaignProofStage<T> = {
  levelId: string;
  candidate: T;
  witness: string;
};

export type CampaignVerifiedStage<T> = CampaignProofStage<T> & {
  revision: number;
};

type CampaignAuthority = {
  runId: string;
  expectedRevision: number;
  signal: AbortSignal;
};

type InferenceContext = CampaignAuthority & {
  prompt: string;
  callNumber: number;
};

export type CampaignInferenceRequest<T> = InferenceContext &
  (
    | { kind: "initial"; level?: undefined; plan?: undefined }
    | { kind: "level"; level: CampaignLevelPlan; plan: CampaignPlan }
    | {
        kind: "repair";
        level: CampaignLevelPlan;
        plan: CampaignPlan;
        candidate: T;
        failure: CampaignVerificationFailure;
      }
  );

type CampaignCommit =
  { status: "committed"; revision: number } | { status: "stale" };

export type CampaignStageEvent = {
  type: "campaign-stage-committed";
  runId: string;
  levelId: string;
  label: string;
  revision: number;
  witness: string;
  elapsedMs: number;
};

export type CampaignAuthoringInput<T> = {
  runId: string;
  prompt: string;
  initialRevision: number;
  signal: AbortSignal;
  /** The saved plan and playable prefix, replayed by the adapter at the current head. */
  resume?: { plan: CampaignPlan; stages: readonly CampaignVerifiedStage<T>[] };
  /** Server-side limits can narrow the allowance for an admitted credential. */
  maxCalls?: number;
  deadlineMs?: number;
  /** Compare the run head and claim exactly one authenticated provider call. */
  admitInference: (
    request: CampaignInferenceRequest<T>,
  ) => Promise<"admitted" | "denied" | "stale">;
  /** One provider call. The initial response must include the plan and level one. */
  infer: (
    request: CampaignInferenceRequest<T>,
  ) => Promise<{ plan?: unknown; candidate: T }>;
  verifyLevel: (
    request: CampaignAuthority & {
      level: CampaignLevelPlan;
      plan: CampaignPlan;
      candidate: T;
      previousStages: readonly CampaignVerifiedStage<T>[];
    },
  ) => Promise<CampaignWitness>;
  verifyCampaign: (
    request: CampaignAuthority & {
      plan: CampaignPlan;
      stages: readonly CampaignProofStage<T>[];
    },
  ) => Promise<CampaignWitness & { levelId?: string }>;
  /** Atomically fence cancellation, deduplicate operationId, and advance the head. */
  commitLevel: (
    request: CampaignAuthority & {
      operationId: string;
      level: CampaignLevelPlan;
      plan: CampaignPlan;
      candidate: T;
      witness: string;
    },
  ) => Promise<CampaignCommit>;
  /** Make the ending available only after the chained witness passes. */
  commitCompletion: (
    request: CampaignAuthority & {
      operationId: string;
      plan: CampaignPlan;
      stages: readonly CampaignVerifiedStage<T>[];
      witness: string;
    },
  ) => Promise<CampaignCommit>;
  /** Send a committed checkpoint. The editor determines when it is painted. */
  publishStage?: (
    event: CampaignStageEvent,
    signal: AbortSignal,
  ) => Promise<void> | void;
};

type FailureReason =
  | "budget"
  | "deadline"
  | "cancelled"
  | "stale"
  | "admission"
  | "inference"
  | "invalid-plan"
  | "verification"
  | "persistence"
  | "publication";

type CampaignAuthoringFailure = {
  reason: FailureReason;
  verification?: CampaignVerificationFailure;
};

export type CampaignAuthoringResult<T> = {
  status: "complete" | "partial" | "failed" | "cancelled" | "stale";
  plan?: CampaignPlan;
  stages: readonly CampaignVerifiedStage<T>[];
  revision: number;
  calls: number;
  elapsedMs: number;
  firstStageElapsedMs?: number;
  failure?: CampaignAuthoringFailure;
};

class CampaignStopped extends Error {
  constructor(readonly failure: CampaignAuthoringFailure) {
    super(failure.reason);
  }
}

function boundedLimit(value: number | undefined, max: number) {
  if (value === undefined) return max;
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError("Campaign limits must be nonnegative integers.");
  return Math.min(value, max);
}

const planJSONSchema = JSON.stringify(z.toJSONSchema(campaignPlanSchema));

function initialPrompt(prompt: string) {
  return `${prompt}\n\nCAMPAIGN FIRST CALL: Propose the complete campaign plan and build only its first playable level in this same response. Plan the actual level route and measurable objectives before drafting the scene. Use unique stable IDs, one outgoing transition per nonfinal level, and dependencies on earlier route levels. Define carried module IDs and editable shared assets once. Produce a runtime verification trace for controls, the objective, any gates or loss, and restart.\nCAMPAIGN PLAN SCHEMA: ${planJSONSchema}`;
}

function levelPrompt(
  originalPrompt: string,
  plan: CampaignPlan,
  level: CampaignLevelPlan,
  failure?: CampaignVerificationFailure,
) {
  const levelIndex = plan.levels.indexOf(level);
  const priorLevels = plan.levels.slice(0, levelIndex);
  const context = {
    level,
    entries: plan.transitions.filter(({ toLevelId }) => toLevelId === level.id),
    exits: plan.transitions.filter(
      ({ fromLevelId }) => fromLevelId === level.id,
    ),
    isFinish: plan.finishLevelIds.includes(level.id),
    carry: plan.carry,
    sharedAssets: plan.sharedAssets
      .filter(({ id }) => level.sharedAssetIds.includes(id))
      .map((asset) => ({
        ...asset,
        reuse: priorLevels.some(({ sharedAssetIds }) =>
          sharedAssetIds.includes(asset.id),
        ),
      })),
  };
  const instruction = failure
    ? `Repair only the failure measured by this witness and regenerate the affected verification trace. Keep the approved plan, stable IDs, carry rules, shared assets and all other levels intact.\nFAILED WITNESS: ${JSON.stringify(failure)}`
    : "Build only this level and verify its controls, objective, transitions, gates, loss and restart as applicable. Keep the approved route and match carried module IDs and types on both sides of each transition. Reuse existing shared assets by ID and prioritize editable hero assets.";
  return `${originalPrompt}\n\n${instruction}\nAPPROVED LEVEL CONTEXT: ${JSON.stringify(context)}`;
}

function witnessText(result: CampaignWitness) {
  const witness = result.witness.trim().slice(0, MAX_WITNESS_LENGTH);
  if (!witness && result.passed)
    throw new CampaignStopped({ reason: "verification" });
  return witness;
}

/** Read operations can stop promptly. A write must settle to report the actual head. */
function untilAborted<T>(work: () => Promise<T> | T, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    signal.throwIfAborted();
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return work();
      })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/** The adapter owns authentication, storage CAS, runtime checks and stream transport. */
export async function runCampaignAuthoring<T>(
  input: CampaignAuthoringInput<T>,
): Promise<CampaignAuthoringResult<T>> {
  const maxCalls = boundedLimit(input.maxCalls, CAMPAIGN_CALL_LIMIT);
  const deadlineMs = boundedLimit(input.deadlineMs, CAMPAIGN_TIME_LIMIT_MS);
  const started = performance.now();
  const signal = AbortSignal.any([
    input.signal,
    AbortSignal.timeout(deadlineMs),
  ]);
  const stages: CampaignVerifiedStage<T>[] = [];
  let firstStageElapsedMs: number | undefined;
  let calls = 0;
  let revision = input.initialRevision;
  let plan: CampaignPlan | undefined;
  let phase: FailureReason = "admission";
  let pendingFailure: CampaignVerificationFailure | undefined;

  const elapsed = () => Math.round(performance.now() - started);
  const stop = (reason: FailureReason): never => {
    throw new CampaignStopped({ reason, verification: pendingFailure });
  };
  const check = () => {
    if (input.signal.aborted) stop("cancelled");
    if (signal.aborted || performance.now() - started >= deadlineMs)
      stop("deadline");
  };
  const authority = () => ({
    runId: input.runId,
    expectedRevision: revision,
    signal,
  });
  const observeCommit = (receipt: CampaignCommit) => {
    if (receipt.status === "stale") return stop("stale");
    if (!Number.isSafeInteger(receipt.revision) || receipt.revision <= revision)
      return stop("persistence");
    revision = receipt.revision;
  };
  const call = async (
    request: CampaignInferenceRequest<T>,
    reserve: number,
  ) => {
    check();
    if (calls + reserve >= maxCalls) stop("budget");
    phase = "admission";
    const admitted = await untilAborted(
      () => input.admitInference(request),
      signal,
    );
    if (admitted === "stale") stop("stale");
    if (admitted !== "admitted") stop("admission");
    check();
    calls += 1;
    phase = "inference";
    const response = await untilAborted(() => input.infer(request), signal);
    check();
    return response;
  };
  const buildRequest = (prompt: string): InferenceContext => ({
    ...authority(),
    prompt,
    callNumber: calls + 1,
  });
  const verifyLevel = async (
    level: CampaignLevelPlan,
    plan: CampaignPlan,
    candidate: T,
  ) => {
    phase = "verification";
    const previousStages = stages.slice(0, plan.levels.indexOf(level));
    const result = await untilAborted(
      () =>
        input.verifyLevel({
          ...authority(),
          level,
          plan,
          candidate,
          previousStages,
        }),
      signal,
    );
    check();
    return { passed: result.passed, witness: witnessText(result) };
  };
  const repair = async (
    level: CampaignLevelPlan,
    plan: CampaignPlan,
    candidate: T,
    failure: CampaignVerificationFailure,
    reserve: number,
  ) => {
    pendingFailure = failure;
    if (!failure.witness) return stop("verification");
    const response = await call(
      {
        ...buildRequest(levelPrompt(input.prompt, plan, level, failure)),
        kind: "repair",
        level,
        plan,
        candidate,
        failure,
      },
      reserve,
    );
    return response.candidate;
  };
  const commitStage = async (
    level: CampaignLevelPlan,
    plan: CampaignPlan,
    candidate: T,
    witness: string,
    replacementIndex?: number,
  ) => {
    check();
    phase = "persistence";
    const operation =
      replacementIndex === undefined ? "level" : "verified-repair";
    observeCommit(
      await input.commitLevel({
        ...authority(),
        operationId: `${input.runId}:${operation}:${level.id}`,
        level,
        plan,
        candidate,
        witness,
      }),
    );
    const stage = { levelId: level.id, candidate, witness, revision };
    if (replacementIndex === undefined) stages.push(stage);
    else stages[replacementIndex] = stage;
    const elapsedMs = elapsed();
    firstStageElapsedMs ??= elapsedMs;
    check();
    phase = "publication";
    await untilAborted(
      () =>
        input.publishStage?.(
          {
            type: "campaign-stage-committed",
            runId: input.runId,
            levelId: level.id,
            label: level.label,
            revision,
            witness,
            elapsedMs,
          },
          signal,
        ),
      signal,
    );
    check();
  };
  const verifyCampaign = async (
    plan: CampaignPlan,
    candidates: readonly CampaignProofStage<T>[],
  ) => {
    phase = "verification";
    const result = await untilAborted(
      () =>
        input.verifyCampaign({
          ...authority(),
          plan,
          stages: candidates,
        }),
      signal,
    );
    check();
    return { ...result, witness: witnessText(result) };
  };

  try {
    const initial = input.resume
      ? undefined
      : await call(
          {
            ...buildRequest(initialPrompt(input.prompt)),
            kind: "initial",
          },
          0,
        );
    phase = "invalid-plan";
    const acceptedPlan = compileCampaignPlan(
      input.resume ? input.resume.plan : initial?.plan,
    );
    if (input.resume) {
      const savedStages = input.resume.stages;
      if (
        !Number.isSafeInteger(revision) ||
        revision < 0 ||
        savedStages.length === 0 ||
        savedStages.length >= acceptedPlan.levels.length
      )
        stop("invalid-plan");
      for (const [index, stage] of savedStages.entries()) {
        if (
          stage?.levelId !== acceptedPlan.levels[index].id ||
          !Number.isSafeInteger(stage.revision) ||
          stage.revision < 0 ||
          stage.revision > revision ||
          typeof stage.witness !== "string" ||
          !stage.witness.trim() ||
          stage.witness.length > MAX_WITNESS_LENGTH
        )
          stop("invalid-plan");
      }
      stages.push(...savedStages);
    }
    plan = acceptedPlan;
    const prefixLength = stages.length;
    for (
      let index = prefixLength;
      index < acceptedPlan.levels.length;
      index++
    ) {
      const level = acceptedPlan.levels[index];
      pendingFailure = undefined;
      let candidate =
        index === 0 && initial
          ? initial.candidate
          : (
              await call(
                {
                  ...buildRequest(
                    levelPrompt(input.prompt, acceptedPlan, level),
                  ),
                  kind: "level",
                  level,
                  plan: acceptedPlan,
                },
                0,
              )
            ).candidate;
      let proof = await verifyLevel(level, acceptedPlan, candidate);
      if (!proof.passed) {
        candidate = await repair(
          level,
          acceptedPlan,
          candidate,
          {
            phase: "level",
            levelId: level.id,
            witness: proof.witness,
          },
          acceptedPlan.levels.length - index - 1,
        );
        proof = await verifyLevel(level, acceptedPlan, candidate);
        if (!proof.passed) {
          pendingFailure = {
            phase: "level",
            levelId: level.id,
            witness: proof.witness,
          };
          stop("verification");
        }
      }
      pendingFailure = undefined;
      await commitStage(level, acceptedPlan, candidate, proof.witness);
    }

    let journey = await verifyCampaign(acceptedPlan, stages.slice());
    if (!journey.passed) {
      const index = acceptedPlan.levels.findIndex(
        ({ id }) => id === journey.levelId,
      );
      pendingFailure = {
        phase: "campaign",
        levelId: journey.levelId,
        witness: journey.witness,
      };
      if (index < prefixLength) stop("verification");
      const level = acceptedPlan.levels[index];
      const candidate = await repair(
        level,
        acceptedPlan,
        stages[index].candidate,
        pendingFailure,
        0,
      );
      const proof = await verifyLevel(level, acceptedPlan, candidate);
      if (!proof.passed) {
        pendingFailure = {
          phase: "level",
          levelId: level.id,
          witness: proof.witness,
        };
        stop("verification");
      }
      const proposed: CampaignProofStage<T>[] = stages.slice();
      proposed[index] = {
        levelId: level.id,
        candidate,
        witness: proof.witness,
      };
      journey = await verifyCampaign(acceptedPlan, proposed);
      if (!journey.passed) {
        pendingFailure = {
          phase: "campaign",
          levelId: journey.levelId,
          witness: journey.witness,
        };
        stop("verification");
      }
      pendingFailure = undefined;
      await commitStage(level, acceptedPlan, candidate, proof.witness, index);
    }

    check();
    phase = "persistence";
    observeCommit(
      await input.commitCompletion({
        ...authority(),
        operationId: `${input.runId}:complete`,
        plan: acceptedPlan,
        stages: stages.slice(),
        witness: journey.witness,
      }),
    );
    return {
      status: "complete",
      plan,
      stages,
      revision,
      calls,
      elapsedMs: elapsed(),
      firstStageElapsedMs,
    };
  } catch (error) {
    let failure = {
      reason: phase,
      verification: pendingFailure,
    } as CampaignAuthoringFailure;
    if (error instanceof CampaignStopped) failure = error.failure;
    else if (input.signal.aborted) failure.reason = "cancelled";
    else if (signal.aborted) failure.reason = "deadline";
    const status =
      failure.reason === "cancelled" || failure.reason === "stale"
        ? failure.reason
        : stages.length > 0
          ? "partial"
          : "failed";
    return {
      status,
      plan,
      stages,
      revision,
      calls,
      elapsedMs: elapsed(),
      firstStageElapsedMs,
      failure,
    };
  }
}

export type CampaignFollowUpRequest = CampaignAuthority & {
  scope: CampaignFollowUpScope;
  affectedLevelIds: readonly string[];
  prompt: string;
};

export type CampaignFollowUpInput<T> = Omit<
  CampaignFollowUpRequest,
  "affectedLevelIds"
> & {
  plan: CampaignPlan;
  currentRevision: number;
  sharedMemberLevelIds?: readonly string[];
  deadlineMs?: number;
  admitInference: (
    request: CampaignFollowUpRequest,
  ) => Promise<"admitted" | "denied" | "stale">;
  infer: (request: CampaignFollowUpRequest) => Promise<T>;
  /** Verify the proposed change and its effect on every affected instance. */
  verify: (
    request: CampaignFollowUpRequest & { candidate: T },
  ) => Promise<CampaignWitness>;
  /** Atomically restrict the write to the previewed scope and compare the revision. */
  commit: (
    request: CampaignFollowUpRequest & {
      operationId: string;
      candidate: T;
      witness: string;
    },
  ) => Promise<CampaignCommit>;
};

/** Run one authorized, verified follow-up against an exact previewed revision. */
export async function runCampaignFollowUp<T>(input: CampaignFollowUpInput<T>) {
  const preview = previewCampaignFollowUp(
    input.plan,
    input.scope,
    input.expectedRevision,
    input.currentRevision,
    input.sharedMemberLevelIds,
  );
  if (preview.status !== "ready")
    return { status: preview.status, calls: 0 } as const;
  const deadlineMs = boundedLimit(input.deadlineMs, CAMPAIGN_TIME_LIMIT_MS);
  const started = performance.now();
  const signal = AbortSignal.any([
    input.signal,
    AbortSignal.timeout(deadlineMs),
  ]);
  const check = () => {
    signal.throwIfAborted();
    if (performance.now() - started >= deadlineMs)
      throw new CampaignStopped({ reason: "deadline" });
  };
  const { scope, affectedLevelIds, expectedRevision } = preview;
  const request: CampaignFollowUpRequest = {
    runId: input.runId,
    expectedRevision,
    scope,
    affectedLevelIds,
    prompt: `${input.prompt}\n\nCAMPAIGN EDIT: Revise only the selected ${scope.kind} ${scope.id}. Affected levels: ${affectedLevelIds.join(", ")}. Preserve other scenes, instances and the campaign route.`,
    signal,
  };
  let calls = 0;
  let reason: FailureReason = "admission";
  try {
    check();
    const admitted = await untilAborted(
      () => input.admitInference(request),
      signal,
    );
    check();
    if (admitted === "stale") return { status: "stale", calls } as const;
    if (admitted !== "admitted")
      return { status: "failed", reason, calls } as const;
    reason = "inference";
    calls += 1;
    const candidate = await untilAborted(() => input.infer(request), signal);
    check();
    reason = "verification";
    const result = await untilAborted(
      () => input.verify({ ...request, candidate }),
      signal,
    );
    check();
    const witness = witnessText(result);
    if (!result.passed)
      return { status: "failed", reason, witness, calls } as const;
    reason = "persistence";
    const receipt = await input.commit({
      ...request,
      operationId: `${input.runId}:edit:${scope.kind}:${scope.id}`,
      candidate,
      witness,
    });
    if (receipt.status === "stale") return { status: "stale", calls } as const;
    if (
      !Number.isSafeInteger(receipt.revision) ||
      receipt.revision <= expectedRevision
    )
      return { status: "failed", reason, calls } as const;
    return {
      status: "committed",
      revision: receipt.revision,
      affectedLevelIds,
      calls,
    } as const;
  } catch (error) {
    if (input.signal.aborted) return { status: "cancelled", calls } as const;
    if (error instanceof CampaignStopped) reason = error.failure.reason;
    else if (signal.aborted) reason = "deadline";
    return { status: "failed", reason, calls } as const;
  }
}
