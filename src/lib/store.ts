"use client";

import {
  EDITOR_UPDATE_REQUIRED,
  EditorUpdateRequiredError,
  gameProgramSceneCommandTypes,
  isSceneCommandRejectedRecord,
  isSceneCommandSkipsRecord,
  rejectedSceneCommandCopy,
  sceneCommandRejectedRecordSchema,
  sceneCommandSkipsRecordSchema,
  type UnresolvedSceneCommand,
} from "./editor-scene-stream";

import { sceneGameplayVerificationPlans } from "./interaction-prefabs";

import {
  reconcileAuthoringPlan,
  AuthoringContractConflictError,
} from "./authoring-contract-followup";
import {
  deriveAuthoringEditScope,
  assertAuthoringEditCommand,
  assertAuthoringEditResult,
  AuthoringEditScopeError,
  UnrequestedBehaviorError,
  type AuthoringEditScope,
} from "./authoring-edit-scope";

import {
  activeCampaignEditView,
  readCampaignEditSelection,
  type CampaignEditSelection,
  type CampaignPlaybackView,
} from "./campaign-world";
import { ZodError } from "zod";
import { classifyBuildScope } from "./campaign-authoring-plan";
import { campaignResumePrefix } from "./campaign-resume";
import {
  AUTHORING_RUN_REVIEW_SLOTS,
  BACKGROUND_REVIEW_ACTIVE_CODE,
  BACKGROUND_REVIEW_READY_CODE,
  EXTENDED_AUTHORING_RUN_REVIEW_SLOTS,
  isExtendedAuthoringProvider,
} from "./server/authoring-run-limits";
import {
  appendCloudGenerationOperation,
  cancelCloudGenerationRun,
} from "./cloud-generation-journal";
import type { GenerationRun } from "./generation-journal";
import {
  uploadCloudGeneratedModels,
  downloadCloudGeneratedModels,
} from "./cloud-generated-models";
import { assertModelingCommand } from "./modeling-policy";
import { buildBrowserModel } from "./browser-modeling-connection";
import { BrowserModelAssetSizeBudgetError } from "./browser-modeling-glb";
import {
  BrowserModelBuildError,
  browserModelWorkerFailure,
  type BrowserModelFailure,
} from "./browser-modeling-errors";
import {
  canonicalBrowserProceduralSource,
  hashBrowserProceduralSource,
} from "./browser-procedural";
import type { DetailGeneratorProvenance } from "./detail-generators/schema";
import { evaluateBrowserProceduralInWorker } from "./browser-procedural-queue";
import type { BrowserModelRecipe } from "./browser-modeling";
import {
  deriveAssetPolicy,
  deriveScopedAssetPolicy,
  enforceAssetPolicy,
  type AssetPolicyContext,
} from "./asset-policy";
import {
  EditorCatalogLookupError,
  applyGenerationCatalogRecord,
  resolveEditorCatalogForCommands,
  resolveEditorCatalogForProjects,
} from "./editor-catalog";
import { assertAppliedAuthoringReviewBinding } from "./authoring-review-binding";
import {
  createGameplayGeometryDigest,
  createSceneBinding,
} from "./scene-binding";
import {
  authoringReviewRequest,
  authoringReviewStartRequest,
} from "./authoring-review-connection";
import {
  authoringRepairNoticeSchema,
  AuthoringReviewRequestError,
  generationContinuationNoticeSchema,
  parseAuthoringReviewResponse,
  parseExtendedReviewReplay,
  REVIEW_CORRECTION_GEOMETRY_ERROR,
  REVIEW_FAILURE_KIND_HEADER,
  savedAuthoringReviewFailureCopy,
  type ArchivedAuthoringReviewPass,
} from "./authoring-review-response";
import {
  captureSceneReview,
  SceneReviewCaptureError,
} from "./scene-review-capture";
import { measureAssemblyFit } from "./assembly-fit-client";
import { assemblyFitPairIds, type AssemblyFitPairIds } from "./assembly-fit";
import {
  boundAssemblyFit,
  compareAssemblyFit,
  describeAssemblyFit,
  failedAssemblyFitCheck,
  type AssemblyFitFinding,
} from "./assembly-fit-repair";
import {
  collectAuthoringReviewEvidence,
  type AuthoringReviewEvidence,
} from "./scene-review-observations-client";
import { GAME_RULES_RESTART_NOTICE } from "./game-session";
import { needsGameplayVerification } from "./authoring-game-intent";
import type { AuthoringPlaytestInput } from "./authoring-playtest-input";
import {
  gameVerificationCheckLabel,
  missingGameVerificationCoverage,
  type GameVerificationPlan,
} from "./game-verification-plan";
import {
  generationRequest,
  isCampaignConnectionReady,
  isGenerationReady,
  type GenerationConnection,
} from "./generation-connection";
import { create } from "zustand";
import { clear, del, get, set as idbSet, update } from "idb-keyval";
import {
  clearInFlightBuild,
  hasInFlightBuild,
  pendingInFlightWorlds,
  pruneInFlightBuilds,
  readInFlightBuild,
  supersededInFlightWorlds,
  trackInFlightBuild,
  writeInFlightBuild,
  type InFlightBuild,
  type InFlightKeep,
} from "./in-flight-build";
import {
  blankProject,
  commandSchema,
  committed,
  compactSceneGeometry,
  projectSchema,
  applyOperation,
  parseModelCommandForProcessing,
  type Project,
  type Command,
  type Entity,
  type ModelCommand,
  type Cursor,
} from "./protocol";
import { MAX_SCENE_ENTITIES } from "./scene-transform";
import {
  compactProjectMessages,
  keepFinishedWork,
  keptCloudBaseSchema,
  keptObjectsCopy,
  type KeptCloudBase,
  type KeptDraft,
} from "./kept-draft";
import {
  beginExperience,
  finishExperience,
  markExperience,
  noteReservation,
  noteSceneUpdate,
  type ExperienceOutcome,
} from "./experience-metrics";
import { parcelTransitionController } from "./parcel-transition";
import {
  modelingFeedbackForFailure,
  type ModelingFeedback,
} from "./modeling-feedback";
import {
  generationFailureCopy,
  generationFeedbackForFailure,
  generationFeedbackMatchesProject,
  generationStreamFailureForRecord,
  type GenerationFeedback,
} from "./generation-feedback";
import { StreamStalledError, watchStreamReader } from "./stream-watchdog";
import {
  GenerationHttpError,
  generationHttpFailureCopy,
  generationNetworkFailureCopy,
  parseGenerationHttpFailure,
  spentFreeAllowance,
  spentFreeAllowanceActivity,
} from "./generation-http-failure";
import {
  appendAuthoringActivity,
  authoringActivityEntity,
  AUTHORING_NOTE_LIMIT,
  authoringEntityLabel,
  authoringNoteSchema,
  authoringReviewIssueSummary,
  createAuthoringActivityThrottle,
  isAuthoringNoteRecord,
  retainAuthoringActivityEntities,
  withAuthoringActivityEntity,
  type AuthoringActivity,
  type AuthoringActivityDraft,
  type AuthoringActivityKind,
} from "./authoring-activity";
import {
  continuesKeptRequest,
  keptDraftContinuation,
  splitKeptDraftContinuation,
} from "./kept-draft-continuation";
import {
  beginClientGenerationDiagnostic,
  clearGenerationDiagnostics,
  type ClientGenerationDiagnosticController,
} from "./generation-diagnostics-client";
import {
  generationDiagnostic,
  SceneProtocolError,
  sceneFailureDetailsForRecord,
  type SceneFailureDetails,
} from "./generation-diagnostics";
import { SceneApplicationError } from "./scene-application-error";
import { validatedClientRunId } from "./generation-observability";
import type { GenerationStreamFailureReason } from "./generation-observability";
import { CHATGPT_STALE_CONNECTION_CODE } from "./chatgpt-connection-errors";
import { beginAuthoringDraws } from "./authoring-progress";
import { RECORD_APPLY_SLICE_MS, yieldToNextFrame } from "./main-thread-yield";
import {
  evaluateAuthoringContract,
  outstandingAuthoringRequirements,
  withoutStaleAuthoringProgress,
} from "./authoring-contract";
import {
  compileAuthoringPlan,
  isAuthoringPlanRecord,
  type AuthoringPlan,
} from "./authoring-plan";
import {
  authoringStepRecordSchema,
  hasCheckedGameplay,
  isAuthoringStepRecord,
  prepareAuthoringCheckpoint,
} from "./authoring-checkpoint-policy";
import {
  localBuildContinuation,
  localBuildResumeSchema,
  persistLocalBuildCheckpoint,
  preparePendingAccountBuildSave,
  type CloudBuildBinding,
  type CloudBuildResume,
  type LocalBuildResume,
  type PendingAccountBuildSave,
} from "./local-build-checkpoint";

const generationErrorCodes = new Set([
  EDITOR_UPDATE_REQUIRED,
  "FREE_LIMIT_REACHED",
  "FREE_POOL_AT_CAPACITY",
  "FREE_PROVIDER_UNAVAILABLE",
  "PROVIDER_AUTH_REJECTED",
  "PROVIDER_ACCESS_DENIED",
  "CHATGPT_CONNECTION_REQUIRED",
  CHATGPT_STALE_CONNECTION_CODE,
]);
const PROJECT_MESSAGE_LIMIT = 500;
const INTERRUPTED_REVIEW_LEDGER_TTL_MS = 15 * 60 * 1000;

function interruptedReviewContinuationKey(projectId: string) {
  return `orbsie-review-continuation:${projectId}`;
}

export type ReviewContinuation = {
  projectId: string;
  revision: number;
  issue: string;
};

export type InterruptedReviewContinuation = {
  projectId: string;
  revision: number;
  expiresAt: number;
  prompt: string;
  priorRunId: string;
  selected?: string;
  browserModeling: boolean;
  provider: string;
  model: string;
  effort?: string;
  reviewImageSupported: boolean;
  reviewProfile?: "extended";
  restartReview?: true;
  backgroundConfirmation?: true;
};

type PersistedInterruptedReviewContinuation = {
  version: 1;
  projectDigest: string;
  continuation: InterruptedReviewContinuation;
};

const continuationProviders = [
  "free",
  "openai",
  "openrouter",
  "gateway",
  "chatgpt-hosted",
] as const;

function parseInterruptedReviewContinuation(
  value: unknown,
  project: Project,
  now = Date.now(),
): InterruptedReviewContinuation | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const record = value as Record<string, unknown>;
  const allowedKeys = new Set([
    "projectId",
    "revision",
    "expiresAt",
    "prompt",
    "priorRunId",
    "selected",
    "browserModeling",
    "provider",
    "model",
    "effort",
    "reviewImageSupported",
    "reviewProfile",
    "restartReview",
    "backgroundConfirmation",
  ]);
  if (Object.keys(record).some((key) => !allowedKeys.has(key)))
    return undefined;
  const projectId = validatedClientRunId(record.projectId);
  const priorRunId = validatedClientRunId(record.priorRunId);
  const provider = record.provider;
  const model = record.model;
  const effort = record.effort;
  const selected = record.selected;
  const prompt = record.prompt;
  const expiresAt = record.expiresAt;
  const reviewProfile = record.reviewProfile;
  if (
    !projectId ||
    projectId !== project.id ||
    record.revision !== project.revision ||
    !priorRunId ||
    !Number.isSafeInteger(expiresAt) ||
    (expiresAt as number) <= now ||
    (expiresAt as number) - now >
      INTERRUPTED_REVIEW_LEDGER_TTL_MS +
        (reviewProfile === "extended" ? 30_000 : 0) ||
    typeof prompt !== "string" ||
    prompt.trim().length === 0 ||
    prompt.length > 4000 ||
    typeof record.browserModeling !== "boolean" ||
    typeof record.reviewImageSupported !== "boolean" ||
    !(continuationProviders as readonly unknown[]).includes(provider) ||
    (reviewProfile !== undefined &&
      (reviewProfile !== "extended" ||
        !isExtendedAuthoringProvider(provider))) ||
    (record.restartReview !== undefined &&
      (reviewProfile !== "extended" || record.restartReview !== true)) ||
    (record.backgroundConfirmation !== undefined &&
      (reviewProfile !== "extended" ||
        provider !== "openrouter" ||
        record.backgroundConfirmation !== true)) ||
    typeof model !== "string" ||
    model.length > (provider === "chatgpt-hosted" ? 256 : 150) ||
    (provider !== "free" && model.length === 0) ||
    (provider === "free" && model.length !== 0) ||
    (effort !== undefined &&
      (typeof effort !== "string" ||
        effort.length === 0 ||
        effort.length > 32)) ||
    (provider === "chatgpt-hosted" && effort === undefined) ||
    (provider === "free" && effort !== undefined) ||
    (selected !== undefined &&
      (typeof selected !== "string" ||
        selected.length === 0 ||
        selected.length > 80))
  )
    return undefined;
  return {
    projectId,
    revision: project.revision,
    expiresAt: expiresAt as number,
    prompt,
    priorRunId,
    ...(selected === undefined ? {} : { selected }),
    browserModeling: record.browserModeling,
    provider: provider as InterruptedReviewContinuation["provider"],
    model,
    ...(effort === undefined ? {} : { effort }),
    reviewImageSupported: record.reviewImageSupported,
    ...(reviewProfile === "extended" ? { reviewProfile } : {}),
    ...(record.restartReview === true ? { restartReview: true } : {}),
    ...(record.backgroundConfirmation === true
      ? { backgroundConfirmation: true }
      : {}),
  };
}

function parsePersistedInterruptedReviewContinuation(
  value: unknown,
  project: Project,
  now = Date.now(),
): PersistedInterruptedReviewContinuation | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== 3 ||
    Object.keys(record).some(
      (key) => !["version", "projectDigest", "continuation"].includes(key),
    ) ||
    record.version !== 1 ||
    typeof record.projectDigest !== "string" ||
    !/^[a-f0-9]{64}$/.test(record.projectDigest)
  )
    return undefined;
  const continuation = parseInterruptedReviewContinuation(
    record.continuation,
    project,
    now,
  );
  if (!continuation) return undefined;
  return {
    version: 1,
    projectDigest: record.projectDigest,
    continuation,
  };
}

async function savedProjectDigest(project: Project) {
  const serialized = JSON.stringify(projectSchema.parse(project));
  const bytes = new TextEncoder().encode(serialized);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function removePersistedInterruptedReviewContinuation(projectId: string) {
  try {
    await del(interruptedReviewContinuationKey(projectId));
  } catch {
    // A stale local action is still fenced by project digest and ledger expiry.
  }
}

async function restorePersistedInterruptedReviewContinuation(project: Project) {
  const key = interruptedReviewContinuationKey(project.id);
  try {
    const raw = await get<unknown>(key);
    if (raw === undefined) return undefined;
    const parsed = parsePersistedInterruptedReviewContinuation(raw, project);
    if (!parsed) {
      await removePersistedInterruptedReviewContinuation(project.id);
      return undefined;
    }
    const [digest, library] = await Promise.all([
      savedProjectDigest(project),
      get<Record<string, unknown>>("orbsie-library"),
    ]);
    const stored = projectSchema.safeParse(library?.[project.id]);
    if (
      digest !== parsed.projectDigest ||
      !stored.success ||
      JSON.stringify(stored.data) !== JSON.stringify(project)
    ) {
      await removePersistedInterruptedReviewContinuation(project.id);
      return undefined;
    }
    return parsed.continuation;
  } catch {
    return undefined;
  }
}

async function persistInterruptedReviewContinuation(
  project: Project,
  continuation: InterruptedReviewContinuation | undefined,
  isCurrent: () => boolean = () => true,
) {
  const key = interruptedReviewContinuationKey(project.id);
  if (!isCurrent()) return;
  if (
    !continuation ||
    continuation.projectId !== project.id ||
    continuation.revision !== project.revision ||
    !parseInterruptedReviewContinuation(continuation, project)
  ) {
    await removePersistedInterruptedReviewContinuation(project.id);
    return;
  }
  try {
    const library = await get<Record<string, unknown>>("orbsie-library");
    const stored = projectSchema.safeParse(library?.[project.id]);
    if (
      !stored.success ||
      JSON.stringify(stored.data) !== JSON.stringify(project)
    ) {
      await removePersistedInterruptedReviewContinuation(project.id);
      return;
    }
    const projectDigest = await savedProjectDigest(project);
    const currentRecord = parsePersistedInterruptedReviewContinuation(
      await get<unknown>(key),
      project,
    );
    const expiresAt =
      currentRecord?.projectDigest === projectDigest &&
      sameInterruptedReviewContinuation(
        currentRecord.continuation,
        continuation,
      )
        ? currentRecord.continuation.expiresAt
        : continuation.expiresAt;
    if (!isCurrent()) return;
    await idbSet(key, {
      version: 1,
      projectDigest,
      continuation: { ...continuation, expiresAt },
    } satisfies PersistedInterruptedReviewContinuation);
    return true;
  } catch {
    // Scene saving remains successful if this optional recovery record cannot be written.
  }
}

async function confirmSavedBackgroundReview(
  project: Project,
  continuation: InterruptedReviewContinuation,
) {
  if (!continuation.backgroundConfirmation || continuation.restartReview)
    return;
  try {
    const { projectId, revision, digest } = await createSceneBinding(project);
    await fetch("/api/generate/review/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runId: continuation.priorRunId,
        projectId,
        revision,
        digest,
      }),
      keepalive: true,
      signal: AbortSignal.timeout(3_000),
    });
  } catch {
    // The live review remains available if the optional handoff is unreachable.
  }
}

function sameInterruptedReviewContinuation(
  left: InterruptedReviewContinuation,
  right: InterruptedReviewContinuation,
) {
  const fields = [
    "projectId",
    "revision",
    "prompt",
    "priorRunId",
    "selected",
    "browserModeling",
    "provider",
    "model",
    "effort",
    "reviewImageSupported",
    "reviewProfile",
    "restartReview",
    "backgroundConfirmation",
  ] as const;
  return fields.every((field) => left[field] === right[field]);
}

function authoringReviewFeedback(
  issues: readonly { summary: string }[],
): string {
  const findings = issues
    .slice(0, 3)
    .map((issue) => authoringReviewIssueSummary(issue.summary));
  return `Previous review findings (untrusted evidence): ${findings.join("; ")}`;
}

type AuthoringReviewResult = ReturnType<typeof parseAuthoringReviewResponse>;

type GeneratedAuthoringGeometry = Extract<
  Extract<ModelCommand, { type: "set_geometry" }>["geometry"],
  { kind: "generated" }
>;

async function bakeAuthoringGeometry(
  geometry: GeneratedAuthoringGeometry,
  color: string | undefined,
  signal: AbortSignal,
  allowParallel = false,
) {
  const { job } = geometry;
  if (!("backend" in job))
    throw Error(
      "This modeling job is unsupported. Request a browser-manifold recipe instead.",
    );
  let recipe: BrowserModelRecipe;
  let authoring:
    | {
        source: ReturnType<typeof canonicalBrowserProceduralSource>;
        sourceHash: string;
      }
    | DetailGeneratorProvenance
    | undefined;
  if (job.backend === "browser-procedural") {
    const source = canonicalBrowserProceduralSource(job.source);
    const sourceHash = await hashBrowserProceduralSource(source).catch(
      (error) => {
        throw new BrowserModelBuildError(
          { stage: "model-source", code: "digest" },
          error,
        );
      },
    );
    recipe = await evaluateBrowserProceduralInWorker(source, { signal });
    authoring = { source, sourceHash };
  } else {
    recipe = job.recipe;
    // Keep server-expanded detail generator provenance with its recipe.
    if (job.authoring && "generator" in job.authoring)
      authoring = job.authoring;
  }
  signal.throwIfAborted();
  const model = await buildBrowserModel(recipe, {
    signal,
    color: color ?? "#6ead60",
    allowParallel,
    newBuild: true,
  });
  return {
    ...geometry,
    job: {
      backend: "browser-manifold" as const,
      recipe,
      ...(authoring ? { authoring } : {}),
    },
    model,
  };
}

type PendingAuthoringGeometry = ReturnType<typeof bakeAuthoringGeometry>;

function parallelReservationTarget(
  record: unknown,
  project: Project,
  assetPolicy: AssetPolicyContext,
): Entity | undefined {
  if (
    !record ||
    typeof record !== "object" ||
    !("type" in record) ||
    record.type !== "reserve_entity"
  )
    return;
  try {
    const command = enforceAssetPolicy(
      project,
      parseModelCommandForProcessing(record, false, true),
      assetPolicy,
    );
    if (command.type !== "reserve_entity") return;
    // Only an independent seed can be used before its ordered reservation.
    const { entity } = command;
    if (
      entity.geometry ||
      (entity.parentId &&
        !project.groups?.some(({ id }) => id === entity.parentId)) ||
      entity.geometrySourceId ||
      project.entities.length >= MAX_SCENE_ENTITIES ||
      project.entities.some(({ id }) => id === entity.id) ||
      project.groups?.some(({ id }) => id === entity.id)
    )
      return;
    return entity;
  } catch {
    // The ordered command path decides how to report a rejected update.
  }
}

function parallelGeometryTarget(
  record: unknown,
  project: Project,
  assetPolicy: AssetPolicyContext,
  compiledAssembly: boolean,
  reservation?: Entity,
) {
  if (
    !record ||
    typeof record !== "object" ||
    !("type" in record) ||
    record.type !== "set_geometry"
  )
    return;
  try {
    // A prefetch only: the ordered path decides acceptance. It parses like
    // that path, so server-compiled records (detail generator expansions)
    // keep their stored recipe shape and provenance.
    const command = parseModelCommandForProcessing(
      record,
      false,
      true,
      project,
      compiledAssembly,
    );
    if (
      command.type !== "set_geometry" ||
      command.geometry.kind !== "generated" ||
      !("backend" in command.geometry.job) ||
      command.geometry.job.backend !== "browser-manifold"
    )
      return;
    const existing = project.entities.find(({ id }) => id === command.id);
    const entity =
      existing ?? (reservation?.id === command.id ? reservation : undefined);
    if (
      !entity ||
      entity.geometrySourceId ||
      project.entities.some(
        ({ geometrySourceId }) => geometrySourceId === entity.id,
      )
    )
      return;
    const scene = existing
      ? project
      : { entities: [...project.entities, entity] };
    // An early validation must not record a replacement for a later commit.
    enforceAssetPolicy(scene, command, { ...assetPolicy });
    assertModelingCommand(command, false, true);
    return { entity, geometry: command.geometry };
  } catch {
    // The ordered command path decides how to report a rejected update.
  }
}

function measuredShapeChange(
  project: Project,
  before: AuthoringReviewEvidence,
  after: AuthoringReviewEvidence,
) {
  const original = before.structuralObservations?.objectInspection;
  const next = after.structuralObservations?.objectInspection;
  if (!original || !next) return undefined;
  for (const part of next.objects) {
    const previous = original.objects.find(
      ({ entityId }) => entityId === part.entityId,
    );
    if (!previous || previous.sha256 === part.sha256) continue;
    for (const [index, axis] of ["width", "height", "depth"].entries()) {
      const start = Math.round(previous.dimensionsMeters[index] * 1_000);
      const end = Math.round(part.dimensionsMeters[index] * 1_000);
      if (start === end) continue;
      const name = authoringEntityLabel(
        project.entities.find(({ id }) => id === part.entityId)?.label,
      );
      return `${name} ${axis} changed from ${start} to ${end} mm.`;
    }
  }
  return undefined;
}

function refinementCandidateFingerprint(project: Project) {
  return JSON.stringify({
    environment: project.environment,
    game: project.game,
    groups: project.groups,
    entities: project.entities.map((entity) => {
      const geometry = entity.geometry;
      if (geometry?.kind !== "generated" || !geometry.model) return entity;
      return {
        ...entity,
        geometry: {
          kind: geometry.kind,
          collision: geometry.collision,
          detail: geometry.detail,
          tint: geometry.tint,
          sha256: geometry.model.sha256,
        },
      };
    }),
  });
}

/** Shared review/verdict/correction sequencing for initial and resumed runs. */
async function runAuthoringReviewWorkflow(options: {
  project: () => Project;
  isCurrent: (revision?: number) => boolean;
  canReview: () => boolean;
  reviewingPreview?: boolean;
  initialEvidence?: AuthoringReviewEvidence;
  reviewSlots?: number;
  deadline?: AbortSignal;
  replay?: {
    passes: readonly ArchivedAuthoringReviewPass[];
    read: (
      pass: ArchivedAuthoringReviewPass,
      project: Project,
    ) => Promise<AuthoringReviewResult>;
    validated: () => void;
  };
  capture: (
    project: Project,
    trackedAssemblyPairs?: readonly AssemblyFitPairIds[],
  ) => Promise<AuthoringReviewEvidence>;
  onCaptureFailure?: (error: unknown) => void;
  request: (
    phase: "review" | "final-review",
    project: Project,
    evidence: AuthoringReviewEvidence,
    feedback?: string,
    expectedRemainingCalls?: number,
  ) => Promise<AuthoringReviewResult>;
  onStarted: () => void;
  publish: (message: string, revision: number, milestone?: boolean) => void;
  appendFinding: (revision: number, issue: string) => void;
  appendFinalFinding: (revision: number, issue: string) => void | Promise<void>;
  applyCorrections: (input: {
    project: Project;
    result: AuthoringReviewResult;
    issue: string;
  }) => Promise<Project | undefined>;
  acceptCandidate?: (project: Project) => Promise<void>;
  discardCandidate?: () => Project;
}): Promise<{
  incomplete: boolean;
  partialIssue?: string;
  revision?: number;
  keptPrevious?: boolean;
}> {
  options.deadline?.throwIfAborted();
  let reviewed = options.project();
  if (!options.isCurrent(reviewed.revision))
    throw Error("The scene review is stale.");
  if (!options.canReview()) return { incomplete: true };
  options.publish(
    options.reviewingPreview
      ? "Inspecting the scene preview…"
      : "Inspecting the saved scene…",
    reviewed.revision,
    true,
  );
  const capture = async (
    project: Project,
    trackedAssemblyPairs?: readonly AssemblyFitPairIds[],
  ) => {
    try {
      return await options.capture(project, trackedAssemblyPairs);
    } catch (error) {
      if (options.isCurrent(project.revision)) {
        options.onCaptureFailure?.(error);
        return undefined;
      }
      throw error;
    }
  };
  let evidence = options.initialEvidence ?? (await capture(reviewed));
  options.deadline?.throwIfAborted();
  if (!evidence) return { incomplete: true };
  options.onStarted();
  let phase: "review" | "final-review" =
    options.reviewSlots === 1 ? "final-review" : "review";
  let correctionReviews = 0;
  let remainingCalls = options.reviewSlots;
  let previousReviewFeedback: string | undefined;
  let replayIndex = 0;
  const replay = options.replay;
  const repairChecks = new Map<string, AssemblyFitFinding>();
  let trackedAssemblyPairs: readonly AssemblyFitPairIds[] | undefined;
  const keepSaved = async (issue: string) => {
    const saved = options.discardCandidate!();
    await options.appendFinalFinding(saved.revision, issue);
    return {
      incomplete: false,
      keptPrevious: true,
      partialIssue: issue,
      revision: saved.revision,
    };
  };
  const discardUnfinished = () => {
    if (options.isCurrent()) options.discardCandidate?.();
    return { incomplete: true };
  };
  while (true) {
    options.deadline?.throwIfAborted();
    if (!options.isCurrent(reviewed.revision))
      throw Error("The scene review is stale.");
    const archived = replay?.passes[replayIndex];
    if (!archived && remainingCalls === 0)
      return correctionReviews ? discardUnfinished() : { incomplete: true };
    const beforeFit = boundAssemblyFit(
      evidence.structuralObservations?.assemblyFit,
      reviewed,
    );
    trackedAssemblyPairs ??= beforeFit?.pairs.map(assemblyFitPairIds);
    const requestEvidence =
      options.discardCandidate && beforeFit && evidence.structuralObservations
        ? {
            ...evidence,
            structuralObservations: {
              ...evidence.structuralObservations,
              stagedAssemblyFitRepair: true as const,
            },
          }
        : evidence;
    const passPhase = archived?.phase ?? phase;
    if (!archived && correctionReviews === 0)
      options.publish(
        "Reviewing the scene against your request…",
        reviewed.revision,
        true,
      );
    const result =
      replay && archived
        ? await replay.read(archived, reviewed)
        : await options.request(
            passPhase,
            reviewed,
            requestEvidence,
            previousReviewFeedback,
            remainingCalls === undefined ? undefined : remainingCalls - 1,
          );
    options.deadline?.throwIfAborted();
    if (!options.isCurrent(reviewed.revision))
      throw Error("The scene review is stale.");
    if (result.review.verdict === "accept") {
      await assertAppliedAuthoringReviewBinding(reviewed, {
        projectId: reviewed.id,
        ...result.binding,
      });
      if (!options.isCurrent(reviewed.revision))
        throw Error("The scene review is stale.");
      if (archived) replay?.validated();
      for (const finding of repairChecks.values()) {
        const failed = failedAssemblyFitCheck(finding, beforeFit);
        if (failed === false) continue;
        const explanation = failed
          ? "The corrected fit still falls short of the request."
          : "The corrected fit could not be measured.";
        return keepSaved(
          `${explanation} ${authoringReviewIssueSummary(finding.summary)}`,
        );
      }
      if (correctionReviews) await options.acceptCandidate?.(reviewed);
      return { incomplete: false };
    }
    if (passPhase === "final-review" || result.stopReason) {
      await assertAppliedAuthoringReviewBinding(reviewed, {
        projectId: reviewed.id,
        ...result.binding,
      });
      if (!options.isCurrent(reviewed.revision))
        throw Error("The scene review is stale.");
      if (archived) replay?.validated();
      const issue = authoringReviewIssueSummary(
        result.review.issues[0]!.summary,
      );
      const keptPrevious = correctionReviews > 0 && !!options.discardCandidate;
      if (keptPrevious) reviewed = options.discardCandidate!();
      if (result.stopReason)
        options.publish(
          "Refinement revisited an earlier version and stopped.",
          reviewed.revision,
          true,
        );
      await options.appendFinalFinding(reviewed.revision, issue);
      return {
        incomplete: false,
        partialIssue: issue,
        revision: reviewed.revision,
        keptPrevious,
      };
    }
    if (
      remainingCalls === undefined &&
      correctionReviews === 1 &&
      result.remainingCalls !== 1
    )
      return discardUnfinished();
    if (!archived && remainingCalls !== undefined)
      remainingCalls = result.remainingCalls;
    const issue = authoringReviewIssueSummary(result.review.issues[0]!.summary);
    const previousInspection =
      evidence.structuralObservations?.objectInspection;
    for (const finding of result.review.issues) {
      if (!finding.assemblyFitCheck) continue;
      if (!options.discardCandidate)
        throw Error("This review cannot stage a measured fit correction.");
      if (failedAssemblyFitCheck(finding, beforeFit) !== true)
        return keepSaved(
          `The fit could not be verified before the correction. ${authoringReviewIssueSummary(finding.summary)}`,
        );
      const key = JSON.stringify([
        [...finding.entityIds].sort(),
        finding.assemblyFitCheck,
      ]);
      repairChecks.set(key, finding);
    }
    options.appendFinding(reviewed.revision, issue);
    const corrected = await options.applyCorrections({
      project: reviewed,
      result,
      issue,
    });
    options.deadline?.throwIfAborted();
    if (!corrected) return discardUnfinished();
    await assertAppliedAuthoringReviewBinding(corrected, {
      projectId: corrected.id,
      ...result.binding,
    });
    if (!options.isCurrent(corrected.revision))
      throw Error("The scene review is stale.");
    if (archived) {
      replay?.validated();
      replayIndex += 1;
    }
    if (
      options.discardCandidate &&
      refinementCandidateFingerprint(corrected) ===
        refinementCandidateFingerprint(reviewed)
    ) {
      return keepSaved(issue);
    }
    reviewed = corrected;
    options.publish("Checking the corrected scene…", reviewed.revision, true);
    const checked = await capture(reviewed, trackedAssemblyPairs);
    options.deadline?.throwIfAborted();
    if (!checked) return discardUnfinished();
    const afterFit = boundAssemblyFit(
      checked.structuralObservations?.assemblyFit,
      reviewed,
    );
    const comparison =
      beforeFit && compareAssemblyFit(beforeFit, afterFit, reviewed.revision);
    if (comparison) {
      for (const { entityIds, before, after } of comparison.pairs) {
        const start = describeAssemblyFit(before.result);
        const end = describeAssemblyFit(after?.result);
        if (start === end) continue;
        const pair = entityIds
          .map((id) =>
            authoringEntityLabel(
              reviewed.entities.find((entity) => entity.id === id)?.label ?? id,
            ),
          )
          .join(" and ");
        options.publish(
          `Measured fit for ${pair} changed from ${start} to ${end}.`,
          reviewed.revision,
          true,
        );
      }
    }
    previousReviewFeedback = [
      authoringReviewFeedback(result.review.issues),
      previousInspection &&
        `Previous baked mesh measurements (before repair): ${JSON.stringify(previousInspection)}`,
      comparison &&
        `ASSEMBLY FIT BEFORE AND AFTER: ${JSON.stringify(comparison)}`,
      repairChecks.size &&
        `Assembly fit checks required for acceptance: ${JSON.stringify([...repairChecks.values()])}`,
    ]
      .filter(Boolean)
      .join("\n");
    const change = measuredShapeChange(reviewed, evidence, checked);
    if (change) options.publish(change, reviewed.revision, true);
    evidence = checked;
    correctionReviews += 1;
    phase =
      (remainingCalls ?? result.remainingCalls) > 1 &&
      (options.reviewSlots !== undefined || correctionReviews < 2)
        ? "review"
        : "final-review";
  }
}

function validatedGenerationErrorCode(value: unknown): string | undefined {
  return typeof value === "string" && generationErrorCodes.has(value)
    ? value
    : undefined;
}

function generationFailureCode(reason: GenerationStreamFailureReason) {
  switch (reason) {
    case "clean-eof-without-commit":
    case "parser-failure":
      return "parser" as const;
    case "provider-error":
      return "provider-rejected" as const;
    case "stream-error":
    case "transport-error":
      return "transport" as const;
    case "completion-record-failure":
      return "host-unavailable" as const;
    case "deadline":
      return "timeout" as const;
    case "output-limit":
      return "output-limit" as const;
  }
}
export type GenerationJournalConnection = {
  accountId?: string;
  isCurrent: () => boolean;
  begin: (
    project: Project,
    runId: string,
    prompt: string,
    selected?: string,
  ) => Promise<GenerationRun>;
  checkpointBase?: (run: GenerationRun) => CloudBuildBinding | undefined;
  promoteVerified?: (project: Project, signal: AbortSignal) => Promise<void>;
};

function stageObjectCorrections(
  project: Project,
  journal?: GenerationJournalConnection,
) {
  return (
    !project.game &&
    project.entities.some(({ geometry }) => geometry?.kind === "generated") &&
    (!journal || !!journal.promoteVerified)
  );
}

function reviewFindingCopy(issue: string, keptPrevious: boolean) {
  return keptPrevious
    ? `Kept the saved version. The final review found: ${issue}`
    : `The correction was applied; the final review still found: ${issue}`;
}
export type CloudJournalAcknowledgement = {
  revision: number;
  snapshotToken: string;
};

/** Verify that a correction segment still follows the save it reviewed. */
export function assertCloudJournalBaseline(
  acknowledged: CloudJournalAcknowledgement,
  latest: CloudJournalAcknowledgement,
) {
  if (
    acknowledged.revision !== latest.revision ||
    acknowledged.snapshotToken !== latest.snapshotToken
  )
    throw Error(
      "A newer cloud save exists. Your local draft is still saved on this device.",
    );
}

/** Review is available for an admitted linked provider or an available trial. */
export function authoringReviewEligibleForConnection(
  configured: boolean,
  connection: GenerationConnection,
  freeAllowanceAvailable: boolean,
) {
  if (!configured) return false;
  if (connection.provider === "free") return freeAllowanceAvailable;
  if (connection.provider === "openai") return isGenerationReady(connection);
  return (
    isGenerationReady(connection) ||
    (connection.provider !== "chatgpt-hosted" && freeAllowanceAvailable)
  );
}
export type Phase = "landing" | "descending" | "editing";
type LocalHistory = {
  project: Project;
  history: Project[];
  future: Project[];
  buildResume?: LocalBuildResume;
  /** Lets a signed-in user continue a kept draft from its account save. */
  keptCloudBase?: KeptCloudBase;
};
const HISTORY_LIMIT = 20;
export type GenerationRecovery = {
  projectId: string;
  prompt: string;
  selected?: string;
  checkpoint: Project;
  feedback?: GenerationFeedback;
  localBuildCheckpoint?: boolean;
  cloudBuildResume?: CloudBuildResume;
  pendingAccountSave?: PendingAccountBuildSave;
  pausedAtOutputLimit?: true;
  /** The run failed after finishing this many objects, which were kept. */
  keptFinished?: number;
  /** The same request cannot succeed again; it needs rewording. */
  editRequest?: true;
  /** The server asked to wait until this time (epoch ms) before retrying. */
  retryAt?: number;
  /** The request never reached Orbsie; retry once the browser is online. */
  unreachable?: true;
};
/**
 * Why run() refused a prompt before adding it to the conversation, so the
 * caller can restore the instruction. It never names a saved revision.
 */
export type RunRejection = {
  rejected: "scope" | "lease" | "owner";
  projectId?: undefined;
  revision?: undefined;
};
export function isRunRejection(value: unknown): value is RunRejection {
  return Boolean(
    value &&
    typeof value === "object" &&
    "rejected" in value &&
    typeof value.rejected === "string",
  );
}
/** UI-only record of a stopped prompt. It is never saved with the world. */
export type StoppedAttempt = {
  runId: string;
  projectId: string;
  prompt: string;
  selected?: string;
  /** Chat shows the marker only while this exact project is current. */
  project: Project;
  /** Index of the stopped prompt when kept objects keep it in the transcript. */
  messageIndex?: number;
};
export { keptDraftContinuation };
function matchingLocalBuildResume(
  history: LocalHistory | undefined,
  project: Project,
): LocalBuildResume | undefined {
  if (
    history?.buildResume &&
    history.project.id === project.id &&
    history.project.revision === project.revision &&
    JSON.stringify(history.project) === JSON.stringify(project)
  )
    return history.buildResume;
}

/** The account save a kept draft builds on, while that draft is unchanged. */
export function matchingKeptCloudBase(
  history: LocalHistory | undefined,
  project: Project,
): KeptCloudBase | undefined {
  if (
    history?.keptCloudBase &&
    history.project.id === project.id &&
    history.project.revision === project.revision &&
    JSON.stringify(history.project) === JSON.stringify(project)
  )
    return history.keptCloudBase;
}

function localBuildRecovery(
  history: LocalHistory | undefined,
  project: Project,
): GenerationRecovery | undefined {
  const resume = matchingLocalBuildResume(history, project);
  if (resume) {
    return {
      projectId: project.id,
      checkpoint: project,
      prompt: localBuildContinuation(resume),
      selected:
        resume.selected &&
        project.entities.some(({ id }) => id === resume.selected)
          ? resume.selected
          : undefined,
      localBuildCheckpoint: true,
      ...(resume.cloud && {
        cloudBuildResume: {
          runId: resume.runId,
          sequence: resume.sequence,
          finalPartial: resume.finalPartial,
          cloud: resume.cloud,
        },
      }),
      ...(resume.pendingAccountSave && {
        pendingAccountSave: resume.pendingAccountSave,
      }),
    };
  }
  const contract = project.authoring;
  if (!contract || contract.progress?.status === "verified") return;
  const outstanding = new Set(
    contract.progress
      ? outstandingAuthoringRequirements(contract.plan, contract.progress).map(
          ({ id }) => id,
        )
      : contract.plan.requirements
          .filter(({ optional }) => !optional)
          .map(({ id }) => id),
  );
  if (!outstanding.size) return;
  const steps = contract.plan.steps
    .filter(({ requirements }) =>
      requirements.some((id) => outstanding.has(id)),
    )
    .map(({ summary }) => summary);
  const originalRequest = project.messages.findLast(
    ({ role }) => role === "user",
  )?.text;
  const prompt = [
    "Continue this partially built scene. Preserve the saved work and complete the outstanding requirements.",
    contract.plan.design?.purpose,
    steps.join(" / "),
    originalRequest,
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 4000)
    .trimEnd();
  return {
    projectId: project.id,
    checkpoint: project,
    prompt,
    localBuildCheckpoint: true,
  };
}
function browserModelingAvailable() {
  return typeof Worker !== "undefined" && typeof WebAssembly !== "undefined";
}
function boundedHistory(entries: unknown, future = false): unknown[] {
  if (!Array.isArray(entries)) return [];
  return future
    ? entries.slice(0, HISTORY_LIMIT)
    : entries.slice(-HISTORY_LIMIT);
}
function resolveHistoryCatalog(value: unknown, project: Project) {
  if (!value || typeof value !== "object") return;
  const record = value as Partial<LocalHistory>;
  if (
    record.project?.id !== project.id ||
    record.project.revision !== project.revision
  )
    return;
  return resolveEditorCatalogForProjects([
    record.project,
    ...[
      ...boundedHistory(record.history),
      ...boundedHistory(record.future, true),
    ].filter((entry) => {
      const snapshot = entry as Partial<Project> | null | undefined;
      return (
        snapshot?.id === project.id &&
        typeof snapshot.revision === "number" &&
        snapshot.revision <= project.revision
      );
    }),
  ]);
}
function readLocalHistory(
  value: unknown,
  project: Project,
): LocalHistory | undefined {
  if (!value || typeof value !== "object") return;
  const record = value as Partial<LocalHistory>;
  const saved = projectSchema.safeParse(record.project);
  if (
    !saved.success ||
    JSON.stringify(saved.data) !== JSON.stringify(projectSchema.parse(project))
  )
    return;
  const valid = (entries: unknown, future = false) =>
    boundedHistory(entries, future).flatMap((entry) => {
      const parsed = projectSchema.safeParse(entry);
      return parsed.success &&
        parsed.data.id === project.id &&
        parsed.data.revision <= project.revision
        ? [committed(parsed.data)]
        : [];
    });
  const buildResume = localBuildResumeSchema.safeParse(record.buildResume);
  const keptCloudBase = keptCloudBaseSchema.safeParse(record.keptCloudBase);
  return {
    project: saved.data,
    history: valid(record.history),
    future: valid(record.future, true),
    ...(buildResume.success ? { buildResume: buildResume.data } : {}),
    ...(keptCloudBase.success ? { keptCloudBase: keptCloudBase.data } : {}),
  };
}
interface State {
  project: Project;
  phase: Phase;
  playing: boolean;
  playbackEpoch: number;
  roundProject?: Project;
  checkedBuild?: Project;
  awaitingCheckedBuild?: boolean;
  playCheckedBuild: () => boolean;
  campaignPlayback?: CampaignPlaybackView;
  campaignEditSelection?: CampaignEditSelection;
  campaignResumeRun?: string;
  building: boolean;
  selected?: string;
  history: Project[];
  future: Project[];
  score: string[];
  won: boolean;
  lost: boolean;
  gameScore: number;
  ruleRestartCount: number;
  notice: string;
  error: string;
  generationErrorCode?: string;
  generationRecovery?: GenerationRecovery;
  modelingFeedback?: ModelingFeedback;
  authoringActivity: AuthoringActivity[];
  initialAuthoringWait?: { runId: string; startedAt: number };
  failedAuthoringAttempt?: { runId: string; recovery: GenerationRecovery };
  stoppedAttempt?: StoppedAttempt;
  reviewAvailableRevision?: number;
  reviewContinuation?: ReviewContinuation;
  interruptedReviewContinuation?: InterruptedReviewContinuation;
  saved: boolean;
  recovered?: Project;
  drafts: Project[];
  draftHistory: Record<string, LocalHistory>;
  readOnly: boolean;
  reset: number;
  set: (patch: Partial<State>) => void;
  run: (
    prompt: string,
    connection?: GenerationConnection,
    journal?: GenerationJournalConnection,
    generationFeedback?: GenerationFeedback,
    requestSelection?: string | null,
    options?: { submittedAt?: number },
  ) => Promise<SavedGeneration | RunRejection | undefined>;
  resumeInterruptedReview: (
    connection: GenerationConnection,
    journal?: GenerationJournalConnection,
  ) => Promise<void>;
  stop: (mode?: "use-version") => void;
  stopBackgroundReview: () => Promise<void>;
  undo: () => void;
  redo: () => void;
  save: () => Promise<void>;
  recover: () => Promise<void>;
  loadDrafts: () => Promise<void>;
  readHistoryFor: (p: Project) => Promise<LocalHistory | undefined>;
  resetLocalData: () => Promise<void>;
  preserveLocalCopy: (opening?: Project) => Promise<void>;
  /** Reload the newest local copy and make this tab the writer for the world. */
  takeOverWorld: (force?: boolean) => Promise<boolean>;
  loadCloud: (
    project: Project,
    isCurrent?: () => boolean,
    isInstalledCurrent?: () => boolean,
  ) => Promise<boolean>;
  openLocalOrb: (
    projectId: string,
    isCurrent: () => boolean,
  ) => Promise<boolean>;
  /**
   * Bring back a build a reload or closed tab interrupted: its finished
   * objects with Continue building, or its request alone.
   */
  restoreInFlightBuild: (
    projectId: string,
    isCurrent: () => boolean,
  ) => Promise<InFlightRestore | undefined>;
  /** On the planet, offer the newest interrupted build on this device. */
  offerPendingInFlightBuild: (
    isCurrent: () => boolean,
  ) => Promise<InFlightRestore | undefined>;
  load: (
    p: Project,
    play?: boolean,
    isCurrent?: () => boolean,
  ) => Promise<boolean>;
  collect: (id: string) => void;
}

export function selectableAuthoringActivityEntity(
  activity: AuthoringActivity,
  state: Pick<
    State,
    "authoringActivity" | "phase" | "playing" | "project" | "readOnly"
  >,
) {
  if (
    state.phase !== "editing" ||
    state.playing ||
    state.readOnly ||
    !state.authoringActivity.includes(activity)
  )
    return;
  return authoringActivityEntity(activity, state.project);
}

export type SavedGeneration = { projectId: string; revision: number };
type GenerationUiCheckpoint = Pick<
  State,
  | "phase"
  | "playing"
  | "playbackEpoch"
  | "selected"
  | "score"
  | "won"
  | "lost"
  | "gameScore"
  | "ruleRestartCount"
  | "reset"
  | "history"
  | "future"
>;

function shouldPreservePlayback(state: State, before: GenerationUiCheckpoint) {
  return (
    Boolean(state.roundProject) || state.playbackEpoch !== before.playbackEpoch
  );
}

type LeaseStorage = Pick<Storage, "getItem" | "setItem">;
type DraftLease = { owner: string; expiresAt: number };
const LEASE_MS = 45000;
const tabId = crypto.randomUUID();
let leasedProject: string | undefined;
let leaseTimer: ReturnType<typeof setInterval> | undefined;
export function claimDraftLease(
  storage: LeaseStorage,
  projectId: string,
  owner: string,
  now: number,
) {
  const key = `orbsie-writer:${projectId}`;
  let lease: DraftLease | undefined;
  try {
    lease = JSON.parse(storage.getItem(key) ?? "null") ?? undefined;
  } catch {
    lease = undefined;
  }
  if (lease && lease.owner !== owner && lease.expiresAt > now) return false;
  storage.setItem(key, JSON.stringify({ owner, expiresAt: now + LEASE_MS }));
  try {
    return (
      (JSON.parse(storage.getItem(key) ?? "null") as DraftLease | null)
        ?.owner === owner
    );
  } catch {
    return false;
  }
}
export function releaseDraftLease(
  storage: LeaseStorage & Pick<Storage, "removeItem">,
  projectId: string,
  owner: string,
) {
  const key = `orbsie-writer:${projectId}`;
  try {
    const lease = JSON.parse(
      storage.getItem(key) ?? "null",
    ) as DraftLease | null;
    if (lease?.owner === owner) storage.removeItem(key);
  } catch {}
}
/** Take over a world from another tab. That tab turns read-only through its storage listener. */
export function forceClaimDraftLease(
  storage: LeaseStorage,
  projectId: string,
  owner: string,
  now: number,
) {
  const key = `orbsie-writer:${projectId}`;
  storage.setItem(key, JSON.stringify({ owner, expiresAt: now + LEASE_MS }));
  try {
    return (
      (JSON.parse(storage.getItem(key) ?? "null") as DraftLease | null)
        ?.owner === owner
    );
  } catch {
    return false;
  }
}
let leaseListeners = false;
/** A read-only tab reclaims this world when its writer releases or abandons it. */
let awaitedLease: string | undefined;
function reclaimReleasedLease(projectId: string) {
  const state = useOrb.getState();
  if (
    !state.readOnly ||
    state.building ||
    state.phase === "landing" ||
    state.project.id !== projectId
  )
    return;
  void state.takeOverWorld(false).catch(() => undefined);
}
/**
 * A page that holds a world's writer lease answers when another page asks
 * whether it is still alive, so a page that crashed or was discarded
 * mid-build can be told apart from a live one (see reclaimInterruptedLease).
 */
let leaseChannel: BroadcastChannel | null | undefined;
function writerChannel() {
  if (leaseChannel !== undefined) return leaseChannel ?? undefined;
  try {
    leaseChannel =
      typeof BroadcastChannel === "function"
        ? new BroadcastChannel("orbsie-writer")
        : null;
  } catch {
    leaseChannel = null;
  }
  leaseChannel?.addEventListener("message", (event: MessageEvent) => {
    const message = event.data as
      { type?: unknown; projectId?: unknown; nonce?: unknown } | undefined;
    if (
      message?.type === "ping" &&
      leasedProject &&
      message.projectId === leasedProject
    )
      leaseChannel?.postMessage({
        type: "pong",
        projectId: leasedProject,
        owner: tabId,
        nonce: message.nonce,
      });
  });
  return leaseChannel ?? undefined;
}
const LEASE_PING_MS = 400;
/** Whether the page holding the world's lease answers; unknown counts as alive. */
function leaseHolderAnswers(projectId: string, owner: string) {
  const channel = writerChannel();
  if (!channel) return Promise.resolve(true);
  const nonce = crypto.randomUUID();
  return new Promise<boolean>((resolve) => {
    const settle = (alive: boolean) => {
      clearTimeout(timer);
      channel.removeEventListener("message", answer);
      resolve(alive);
    };
    const answer = (event: MessageEvent) => {
      const message = event.data as
        { type?: unknown; owner?: unknown; nonce?: unknown } | undefined;
      if (
        message?.type === "pong" &&
        message.nonce === nonce &&
        message.owner === owner
      )
        settle(true);
    };
    const timer = setTimeout(() => settle(false), LEASE_PING_MS);
    channel.addEventListener("message", answer);
    channel.postMessage({ type: "ping", projectId, nonce });
  });
}
const OPEN_IN_ANOTHER_TAB_NOTICE =
  "This world is open in another tab. Choose Edit here instead to make changes in this tab.";
const TAKEN_OVER_NOTICE =
  "Another tab took over this world. This tab is now read-only so your drafts cannot overwrite each other.";
const BUILD_REQUIREMENTS_OPEN_NOTICE =
  "Some build requirements are still open. Continue when you’re ready.";
/** Notices about the open world's state; opening another world clears them. */
const WORLD_STATE_NOTICES = new Set([
  OPEN_IN_ANOTHER_TAB_NOTICE,
  TAKEN_OVER_NOTICE,
  BUILD_REQUIREMENTS_OPEN_NOTICE,
]);
function watchDraftLeases() {
  if (leaseListeners) return;
  leaseListeners = true;
  writerChannel();
  window.addEventListener("pagehide", () => {
    if (leasedProject) releaseDraftLease(localStorage, leasedProject, tabId);
  });
  window.addEventListener("storage", (event) => {
    if (leasedProject && event.key === `orbsie-writer:${leasedProject}`) {
      try {
        const next = JSON.parse(event.newValue ?? "null") as DraftLease | null;
        if (next && next.owner !== tabId) {
          awaitedLease = leasedProject;
          useOrb.setState({
            readOnly: true,
            notice: TAKEN_OVER_NOTICE,
          });
        }
      } catch {}
    }
    if (
      awaitedLease &&
      event.key === `orbsie-writer:${awaitedLease}` &&
      event.newValue === null
    )
      reclaimReleasedLease(awaitedLease);
  });
  leaseTimer ??= setInterval(() => {
    if (leasedProject)
      claimDraftLease(localStorage, leasedProject, tabId, Date.now());
    // A writer that closed without pagehide leaves an expiring lease.
    if (awaitedLease) reclaimReleasedLease(awaitedLease);
  }, LEASE_MS / 3);
}
function activateWriter(projectId: string) {
  if (typeof window === "undefined") return true;
  watchDraftLeases();
  if (!claimDraftLease(localStorage, projectId, tabId, Date.now())) {
    awaitedLease = projectId;
    return false;
  }
  // Leaving a world frees it at once for a tab that is waiting on it.
  if (leasedProject && leasedProject !== projectId)
    releaseDraftLease(localStorage, leasedProject, tabId);
  leasedProject = projectId;
  if (awaitedLease === projectId) awaitedLease = undefined;
  return true;
}
async function withDraftWriteLock(
  projectId: string,
  write: () => Promise<boolean>,
) {
  if (typeof navigator === "undefined" || !navigator.locks) return write();
  return navigator.locks.request(
    `orbsie-write:${projectId}`,
    { mode: "exclusive" },
    write,
  );
}
const LOCAL_RECOVERY_SUFFIX = " (local recovery)";
/**
 * Keep work this tab can no longer save in place (another tab took the world)
 * as a separate world on this device, so it can never overwrite that tab.
 */
function localRecoveryCopy(project: Project): Project {
  return {
    ...project,
    id: crypto.randomUUID(),
    title: `${project.title.slice(0, 100 - LOCAL_RECOVERY_SUFFIX.length).trimEnd()}${LOCAL_RECOVERY_SUFFIX}`,
  };
}
async function saveLocalRecoveryCopy(copy: Project) {
  try {
    await update<Record<string, Project>>("orbsie-library", (library) => ({
      ...library,
      [copy.id]: copy,
    }));
  } catch {
    return false;
  }
  useOrb.setState((state) => ({ drafts: [copy, ...state.drafts] }));
  return true;
}
function draftTitleFromPrompt(prompt: string): string {
  const cleaned = prompt.trim().replace(/\s+/g, " ");
  if (!cleaned) return "A pocketful of sunshine";
  return cleaned.length > 40 ? `${cleaned.slice(0, 40).trimEnd()}…` : cleaned;
}
let active: AbortController | undefined;
let admittedReviewImageKey: string | undefined;
let cancellableExtendedRun:
  { controller: AbortController; runId: string } | undefined;

function registerExtendedRun(controller: AbortController, runId: string) {
  const run = { controller, runId };
  cancellableExtendedRun = run;
  controller.signal.addEventListener(
    "abort",
    () => {
      if (cancellableExtendedRun === run) cancellableExtendedRun = undefined;
    },
    { once: true },
  );
}

async function stopExtendedRun(runId: string) {
  const send = () =>
    fetch("/api/generate/review", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId }),
      keepalive: true,
      signal: AbortSignal.timeout(2_000),
    }).catch(() => undefined);
  const response = await send();
  return (
    (!response || response.status >= 500 ? await send() : response)?.ok === true
  );
}

function abortActiveRun() {
  const stopped = active;
  active = undefined;
  if (
    stopped &&
    cancellableExtendedRun &&
    cancellableExtendedRun.controller === stopped
  ) {
    const extendedRun = cancellableExtendedRun;
    cancellableExtendedRun = undefined;
    // Fence the server before closing the request that can hand off review.
    void stopExtendedRun(extendedRun.runId).finally(() => stopped.abort());
  } else stopped?.abort();
}

let baseline: Project | undefined;
let loadEpoch = 0;
let activeExperience: { projectId: string; token: string } | undefined;
let activeAuthoringRun:
  | {
      controller: AbortController;
      runId: string;
      projectId: string;
      diagnostic: ClientGenerationDiagnosticController;
      recovery: GenerationUiCheckpoint;
      initialRevision: number;
      prompt: string;
      selected?: string;
      /** The kept build this run continues, when it continues one. */
      keptRecovery?: GenerationRecovery;
      /** The finished part of this run, ready to keep, with its undo history. */
      keepFinished: (message: (finished: number) => string) =>
        | (KeptDraft & {
            history: Project[];
            /** The prompt that finishes the kept objects. */
            continuation: string;
            /** The account save a signed-in run's kept objects build on. */
            cloudBase?: KeptCloudBase;
          })
        | undefined;
      publish: (
        kind: AuthoringActivityKind,
        message: string,
        revision?: number,
      ) => void;
      keepVersion: (project: Project) => void;
      clear: () => void;
    }
  | undefined;
let activeReviewActivity:
  | {
      controller: AbortController;
      publish: (
        kind: AuthoringActivityKind,
        message: string,
        revision: number,
      ) => void;
      clear: () => void;
    }
  | undefined;
/**
 * A run whose build is saved and whose completion shows after the next
 * frame. `complete` shows it now; it returns false when the run is no longer
 * current, so there is nothing to complete.
 */
let finalizingRun:
  { controller: AbortController; complete: () => boolean } | undefined;

const AUTHORING_RUN_HEADER = "X-Orbsie-Authoring-Run-Id";
const REVIEW_IMAGE_HEADER = "X-Orbsie-Review-Image-Supported";
function clearActiveAuthoringRun() {
  const run = activeAuthoringRun;
  activeAuthoringRun = undefined;
  run?.diagnostic.terminal({
    reason: "stale-run",
    failureCode: "unknown",
  });
  run?.clear();
}
function invalidatePendingLoad() {
  return ++loadEpoch;
}
/**
 * Main-thread time from a streamed record's parse until the reader takes the
 * next one, including the React commits it triggers, for measurement scripts
 * that install the probe (scripts/measure-build-smoothness.mjs).
 */
function noteRecordCost(record: unknown, startedAt: number) {
  const probe = (
    globalThis as typeof globalThis & {
      __orbsieRecordCostProbe?: { type: string; at: number; ms: number }[];
    }
  ).__orbsieRecordCostProbe;
  if (!probe) return;
  const type =
    record && typeof record === "object" && "type" in record
      ? String(record.type)
      : "other";
  probe.push({ type, at: startedAt, ms: performance.now() - startedAt });
}
// Names of the requests that undo and redo steps reverse or repeat. They
// are cached per snapshot object for this tab and never saved.
const undoLabels = new WeakMap<Project, string>();
const redoLabels = new WeakMap<Project, string>();
/**
 * The Continue building offer of a world that an Undo moved to the redo
 * stack, so a Redo brings the kept objects back with their offer. Cached per
 * snapshot object for this tab and never saved, like the labels.
 */
const undoneRecoveries = new WeakMap<Project, GenerationRecovery>();
function continuesBuild(recovery: GenerationRecovery | undefined) {
  // A build checkpoint's offer is tied to its exact saved world, which a
  // Redo renumbers, so only kept objects come back with theirs.
  return recovery?.keptFinished !== undefined;
}
/** Whether Undo would leave the world without objects: it undoes the first build. */
export function undoEmptiesWorld(
  state: Pick<State, "history" | "project">,
): boolean {
  const snapshot = state.history.at(-1);
  return (
    snapshot !== undefined &&
    snapshot.entities.length === 0 &&
    state.project.entities.length > 0
  );
}
/**
 * Whether a turn changed only the conversation (or its own plan notes): it
 * adds no Undo step, since undoing it would change nothing in the world.
 */
function changesOnlyConversation(before: Project, after: Project) {
  if (before.id !== after.id) return false;
  const {
    messages: _beforeMessages,
    revision: _beforeRevision,
    authoring: _beforeAuthoring,
    ...beforeWorld
  } = before;
  const {
    messages: _afterMessages,
    revision: _afterRevision,
    authoring: _afterAuthoring,
    ...afterWorld
  } = after;
  return samePlainData(beforeWorld, afterWorld);
}
/** What restoreInFlightBuild brought back, for the composer. */
export type InFlightRestore = {
  /** "world": finished objects with Continue building; "prompt": the request
   * alone; "interrupted": a build started here left nothing to restore;
   * "elsewhere": the build still runs, or is shown, in another live tab and
   * was left alone; "retry": its objects could not be read right now (the
   * catalog was unreachable), so the record stays for a reload. */
  kind: "world" | "prompt" | "interrupted" | "elsewhere" | "retry";
  request?: string;
};
export const IN_FLIGHT_ELSEWHERE_NOTICE =
  "This build is still open in another tab.";
export const IN_FLIGHT_RETRY_ERROR =
  "This build could not be restored right now. Reload to try again.";
/**
 * The world revision a restored in-flight record describes. Saving that
 * revision keeps the record, so another reload still offers Continue
 * building; any other save of the world means the build moved on.
 */
const inFlightPins = new Map<string, number>();
/** The revision each running build in this tab started from. */
const inFlightBases = new Map<string, number>();
/** Number of ready objects: changes when the build finishes one. */
function readyObjectCount(project: Project) {
  let ready = 0;
  for (const entity of project.entities) if (entity.stage === "ready") ready++;
  return ready;
}
const TAB_SESSION_KEY = "orbsie-tab-session";
/** This browser tab, across its reloads (sessionStorage outlives the page). */
function tabSessionId() {
  try {
    if (typeof sessionStorage === "undefined") return undefined;
    let id = sessionStorage.getItem(TAB_SESSION_KEY);
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem(TAB_SESSION_KEY, id);
    }
    return id;
  } catch {
    return undefined;
  }
}
/**
 * A page holds its world's build lock (a Web Lock) from the request until it
 * settles the in-flight record, and while it shows a record it restored. The
 * browser lets go of the lock when the page reloads, closes, crashes or is
 * discarded, and keeps it for a live page however busy or frozen it is. So a
 * record whose lock is free was left behind, and one whose lock is held is
 * still running or shown in another tab and must be left alone.
 */
const BUILD_LOCK_PREFIX = "orbsie-live-build:";
/** How long a page that is reloading or closing may take to let go of it. */
const BUILD_LOCK_RELEASE_WAIT_MS = 1000;
const heldBuildLocks = new Map<string, () => void>();
function buildLocks() {
  try {
    return typeof navigator === "undefined"
      ? undefined
      : (navigator.locks ?? undefined);
  } catch {
    return undefined;
  }
}
function holdBuildLock(projectId: string) {
  const locks = buildLocks();
  if (!locks || heldBuildLocks.has(projectId)) return;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  heldBuildLocks.set(projectId, release);
  try {
    void locks
      .request(`${BUILD_LOCK_PREFIX}${projectId}`, () => held)
      .catch(() => {
        if (heldBuildLocks.get(projectId) === release)
          heldBuildLocks.delete(projectId);
      });
  } catch {
    heldBuildLocks.delete(projectId);
  }
}
function releaseBuildLock(projectId: string) {
  const release = heldBuildLocks.get(projectId);
  heldBuildLocks.delete(projectId);
  release?.();
}
/**
 * Whether another live page holds the world's build lock; undefined when
 * this browser cannot tell (no Web Locks).
 */
async function buildLockHeldElsewhere(projectId: string) {
  if (heldBuildLocks.has(projectId)) return false;
  const locks = buildLocks();
  if (!locks) return undefined;
  const name = `${BUILD_LOCK_PREFIX}${projectId}`;
  try {
    if (
      await locks.request(name, { ifAvailable: true }, (lock) => lock !== null)
    )
      return false;
  } catch {
    return undefined;
  }
  // A page that is reloading or closing may still be letting go of it.
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    BUILD_LOCK_RELEASE_WAIT_MS,
  );
  try {
    await locks.request(name, { signal: controller.signal }, () => undefined);
    return false;
  } catch {
    return controller.signal.aborted ? true : undefined;
  } finally {
    clearTimeout(timer);
  }
}
function readWriterLease(projectId: string) {
  try {
    return JSON.parse(
      localStorage.getItem(`orbsie-writer:${projectId}`) ?? "null",
    ) as DraftLease | null;
  } catch {
    return null;
  }
}
/**
 * Whether the world's in-flight build is still running, or shown, in another
 * live page. Without Web Locks, a writer that answers counts as live; the
 * writer that did not answer is returned as `silent`.
 */
async function inFlightBuildLiveElsewhere(
  projectId: string,
): Promise<{ live: boolean; silent?: string }> {
  const held = await buildLockHeldElsewhere(projectId);
  if (held !== undefined) return { live: held };
  if (typeof window === "undefined") return { live: false };
  const lease = readWriterLease(projectId);
  if (!lease || lease.owner === tabId || lease.expiresAt <= Date.now())
    return { live: false };
  return (await leaseHolderAnswers(projectId, lease.owner))
    ? { live: true }
    : { live: false, silent: lease.owner };
}
/**
 * A page that crashed or was discarded mid-build never released its writer
 * lease, which would leave its world read-only here until the lease expires.
 * Called once the build's lock was found free: the lease is taken back at
 * once when its holder is the page that ran the build (which would still
 * hold the lock if it lived), and otherwise only when the holder no longer
 * answers.
 */
async function reclaimInterruptedLease(
  record: InFlightBuild,
  silent: string | undefined,
) {
  if (typeof window === "undefined") return false;
  const lease = readWriterLease(record.projectId);
  if (!lease || lease.owner === tabId || lease.expiresAt <= Date.now())
    return false;
  const gone =
    lease.owner === silent ||
    (lease.owner === record.tab && buildLocks() !== undefined) ||
    !(await leaseHolderAnswers(record.projectId, lease.owner));
  if (!gone) return false;
  try {
    return forceClaimDraftLease(
      localStorage,
      record.projectId,
      tabId,
      Date.now(),
    );
  } catch {
    return false;
  }
}
/** Timing marks for checks: when a restore began, showed the world, offered. */
function markInFlightRestore(step: "start" | "world" | "offer") {
  try {
    performance.mark?.(`orbsie-in-flight-restore-${step}`);
  } catch {
    /* Marks are only for measurement. */
  }
}
/**
 * Forget the world's in-flight record. Its build lock goes with it, unless a
 * build of this page still runs there (that build lets go when it ends).
 */
function forgetInFlightBuild(projectId: string) {
  inFlightPins.delete(projectId);
  if (!inFlightBases.has(projectId)) releaseBuildLock(projectId);
  void clearInFlightBuild(projectId);
}
/** Settle the world's in-flight record once a save holds the build. */
function settleInFlightRecord(project: Project) {
  if (inFlightPins.get(project.id) === project.revision) return;
  // A late save of the world a running build started from holds none of it.
  const base = inFlightBases.get(project.id);
  if (base !== undefined && project.revision <= base) return;
  if (hasInFlightBuild(project.id) || heldBuildLocks.has(project.id))
    forgetInFlightBuild(project.id);
  else inFlightPins.delete(project.id);
}
/**
 * A new request from this browser tab supersedes the tab's earlier records
 * for other worlds, except one still running or shown in another live page
 * (a duplicated tab shares this tab's session).
 */
async function supersedeEarlierInFlightBuilds(record: InFlightBuild) {
  for (const projectId of supersededInFlightWorlds(
    record.projectId,
    record.tabSession,
  )) {
    if (heldBuildLocks.has(projectId)) forgetInFlightBuild(projectId);
    else if (!(await buildLockHeldElsewhere(projectId).catch(() => true)))
      void clearInFlightBuild(projectId);
  }
}
/**
 * Write the in-flight record at submit and keep it current while the run
 * builds. Returns the function that stops tracking.
 */
function beginInFlightBuild(options: {
  runId: string;
  project: Project;
  before: Project;
  prompt: string;
  keep: () => InFlightKeep | undefined;
  active: () => boolean;
}) {
  if (typeof window === "undefined") return undefined;
  pruneInFlightBuilds();
  const prompt = options.prompt.trim().slice(0, 4000);
  if (!prompt) return undefined;
  const split = splitKeptDraftContinuation(prompt);
  const now = Date.now();
  const record: InFlightBuild = {
    version: 1,
    projectId: options.project.id,
    runId: options.runId,
    request: (split.request || prompt).slice(0, 4000),
    continuation: split.continuation ? prompt : keptDraftContinuation(prompt),
    ...(split.continuation && { continuing: true as const }),
    startedAt: now,
    updatedAt: now,
    baseRevision: options.before.revision,
    ...(options.before.entities.length === 0 && { before: options.before }),
    finished: 0,
    tab: tabId,
    ...(tabSessionId() && { tabSession: tabSessionId() }),
  };
  inFlightPins.delete(record.projectId);
  inFlightBases.set(record.projectId, record.baseRevision);
  // Other tabs see this build as live until it settles or the page is gone.
  holdBuildLock(record.projectId);
  void supersedeEarlierInFlightBuilds(record).catch(() => undefined);
  void writeInFlightBuild(record);
  let tracker: ReturnType<typeof trackInFlightBuild> | undefined;
  try {
    tracker = trackInFlightBuild({
      record,
      signature: () => String(readyObjectCount(useOrb.getState().project)),
      keep: options.keep,
      active: options.active,
      probe: (
        globalThis as typeof globalThis & {
          __orbsieInFlightProbe?: {
            at: number;
            ms: number;
            finished: number;
          }[];
        }
      ).__orbsieInFlightProbe,
    });
  } catch {
    // The record at submit still keeps the request.
    tracker = undefined;
  }
  const unsubscribe = tracker
    ? useOrb.subscribe((state, previous) => {
        if (state.project !== previous.project) tracker!.changed();
      })
    : undefined;
  return () => {
    if (inFlightBases.get(record.projectId) === record.baseRevision)
      inFlightBases.delete(record.projectId);
    unsubscribe?.();
    tracker?.dispose();
    // The lock outlives the run only while this page keeps its record (a
    // kept failure whose save did not land, say).
    if (
      !inFlightBases.has(record.projectId) &&
      !hasInFlightBuild(record.projectId)
    )
      releaseBuildLock(record.projectId);
  };
}
/**
 * The request that turned `snapshot` into `next`, when `next` still says: the
 * user's own words, never the instruction that continued a kept build.
 */
function requestAfter(snapshot: Project, next: Project) {
  const at = snapshot.messages.length;
  const request = next.messages[at];
  const last = snapshot.messages.at(-1);
  return request?.role === "user" &&
    (!last || next.messages[at - 1]?.text === last.text)
    ? splitKeptDraftContinuation(request.text).request
    : undefined;
}
export function undoStepLabel(
  state: Pick<State, "history" | "future" | "project">,
) {
  const snapshot = state.history.at(-1);
  if (!snapshot) return;
  return (
    undoLabels.get(snapshot) ??
    // Without a redo stack the current world is the snapshot's successor;
    // after a Redo, its note names the change, also after a reload.
    (state.future.length
      ? latestHistoryNoteLabel(state.project, "redo")
      : requestAfter(snapshot, state.project))
  );
}
export function redoStepLabel(state: Pick<State, "future" | "project">) {
  const next = state.future[0];
  return (
    next &&
    (redoLabels.get(next) ?? latestHistoryNoteLabel(state.project, "undo"))
  );
}
/** Whether two values of plain project data are equal (absent = undefined). */
function samePlainData(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right))
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => samePlainData(value, right[index]))
    );
  if (
    !left ||
    !right ||
    typeof left !== "object" ||
    typeof right !== "object" ||
    Object.getPrototypeOf(left) !== Object.prototype ||
    Object.getPrototypeOf(right) !== Object.prototype
  )
    return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  for (const key in a) if (!samePlainData(a[key], b[key])) return false;
  for (const key in b) if (!(key in a) && b[key] !== undefined) return false;
  return true;
}
/**
 * A history step's world, keeping the current object of each entity it
 * leaves unchanged: history snapshots hold their own copies, and the scene
 * re-renders an entity whose object changes.
 */
function withUnchangedEntities<T extends Project>(
  next: T,
  current: Project,
): T {
  if (next.entities === current.entities) return next;
  const currentById = new Map(
    current.entities.map((entity) => [entity.id, entity]),
  );
  let reused = false;
  const entities = next.entities.map((entity) => {
    const prior = currentById.get(entity.id);
    if (!prior || prior === entity || !samePlainData(prior, entity))
      return entity;
    reused = true;
    return prior;
  });
  return reused ? { ...next, entities } : next;
}
/**
 * Saves the world an Undo or Redo restored, in the task after the click's:
 * that task then only shows it, and the save, which checks the whole local
 * history, follows at once with whatever is current then.
 */
function saveAfterHistoryStep(getState: () => Pick<State, "save">) {
  setTimeout(() => void getState().save(), 0);
}
/** Keep the selection through Undo and Redo while its object exists. */
function selectionAfterHistoryStep(state: State, project: Project) {
  const editView = activeCampaignEditView({ ...state, project });
  if (state.campaignEditSelection?.scope.kind === "shared-asset")
    return editView?.sharedSourceId;
  const entities = editView?.project.entities ?? project.entities;
  return state.selected &&
    entities.some((entity) => entity.id === state.selected)
    ? state.selected
    : undefined;
}
const historyNotePattern = /^(Undid|Redid) (?:“.*”|the last change)\.$/;
/** Whether an assistant message is the note an Undo or Redo left. */
export function historyNoteKind(message: Project["messages"][number]) {
  if (message.role !== "assistant") return;
  const verb = historyNotePattern.exec(message.text)?.[1];
  return verb === "Undid" ? "undo" : verb === "Redid" ? "redo" : undefined;
}
/** The request a transcript's closing Undo or Redo note quotes. */
function latestHistoryNoteLabel(project: Project, kind: "undo" | "redo") {
  const last = project.messages.at(-1);
  return last && historyNoteKind(last) === kind
    ? /“(.*)”\.$/.exec(last.text)?.[1]
    : undefined;
}
/**
 * The transcript after an Undo or Redo: it keeps every request and adds a
 * short note, so the saved chat and the model's recent conversation say the
 * change was reversed or repeated.
 */
function withHistoryNote(
  project: Project,
  kind: "undo" | "redo",
  label: string | undefined,
): Project["messages"] {
  const line = label?.replace(/\s+/g, " ").trim();
  const text = `${kind === "undo" ? "Undid" : "Redid"} ${
    line
      ? `“${line.length > 80 ? `${line.slice(0, 79)}…` : line}”`
      : "the last change"
  }.`;
  const { messages } =
    project.messages.length < PROJECT_MESSAGE_LIMIT
      ? project
      : compactProjectMessages(project);
  return [...messages, { role: "assistant", text }];
}
function finishActiveExperience(outcome: "success" | "error" | "cancelled") {
  const experience = activeExperience;
  if (!experience) return;
  activeExperience = undefined;
  finishExperience(experience.projectId, experience.token, outcome);
}
export const useOrb = create<State>((setState, getState) => ({
  project: blankProject(),
  phase: "landing",
  playing: false,
  playbackEpoch: 0,
  building: false,
  history: [],
  future: [],
  score: [],
  won: false,
  lost: false,
  gameScore: 0,
  notice: "",
  ruleRestartCount: 0,
  error: "",
  authoringActivity: [],
  saved: false,
  drafts: [],
  draftHistory: {},
  readOnly: false,
  reset: 0,
  set(patch) {
    if ("project" in patch) {
      void removePersistedInterruptedReviewContinuation(getState().project.id);
      if (patch.project)
        void removePersistedInterruptedReviewContinuation(patch.project.id);
      invalidatePendingLoad();
      clearActiveAuthoringRun();
      abortActiveRun();
    }
    if (
      "interruptedReviewContinuation" in patch &&
      patch.interruptedReviewContinuation === undefined
    )
      void removePersistedInterruptedReviewContinuation(getState().project.id);
    if ("project" in patch)
      patch = {
        ...patch,
        building: false,
        roundProject: undefined,
        checkedBuild: undefined,
        awaitingCheckedBuild: undefined,
        generationRecovery: undefined,
        modelingFeedback: undefined,
        reviewContinuation: undefined,
        interruptedReviewContinuation: undefined,
      };
    if (patch.playing === false) patch = { ...patch, roundProject: undefined };
    if (
      getState().campaignPlayback &&
      (patch.playing === false ||
        (patch.project && patch.project.id !== getState().project.id))
    )
      patch = {
        won: false,
        lost: false,
        ...patch,
        campaignPlayback: undefined,
      };
    const state = getState();
    if (patch.playing !== undefined && patch.playing !== state.playing)
      patch = { ...patch, playbackEpoch: state.playbackEpoch + 1 };
    if (
      !(patch.playing ?? state.playing) &&
      ("selected" in patch ||
        "campaignEditSelection" in patch ||
        "project" in patch ||
        patch.playing === false)
    ) {
      const source = activeCampaignEditView({
        ...state,
        ...patch,
      })?.sharedSourceId;
      if (source) patch = { ...patch, selected: source };
    }
    setState(patch);
  },
  playCheckedBuild() {
    const state = getState();
    const checked = state.checkedBuild;
    if (checked?.id !== state.project.id) return false;
    if (state.playing && state.roundProject === checked) return true;
    setState({
      playing: true,
      playbackEpoch: state.playbackEpoch + 1,
      roundProject: checked,
      selected: undefined,
      score: [],
      won: false,
      lost: false,
      gameScore: 0,
      reset: state.reset + 1,
    });
    return true;
  },
  async save() {
    const captured = getState();
    const capturedProject = captured.project;
    const capturedBaseline = baseline;
    const isCurrent = () => getState().project === capturedProject;
    try {
      if (!activateWriter(capturedProject.id)) {
        if (isCurrent())
          // A normal second-tab state, as when the world opens: a notice,
          // with the read-only banner's Edit here instead.
          setState({ readOnly: true, notice: OPEN_IN_ANOTHER_TAB_NOTICE });
        return;
      }
      const snapshot = committed(capturedProject, capturedBaseline);
      const lastHistory = captured.draftHistory[snapshot.id];
      const buildResume = matchingLocalBuildResume(lastHistory, snapshot);
      const keptCloudBase = matchingKeptCloudBase(lastHistory, snapshot);
      const history = readLocalHistory(
        {
          project: snapshot,
          history: captured.history,
          future: captured.future,
          ...(buildResume ? { buildResume } : {}),
          ...(keptCloudBase ? { keptCloudBase } : {}),
        },
        snapshot,
      )!;
      const wrote = await withDraftWriteLock(snapshot.id, async () => {
        let accepted = false;
        await update<Record<string, Project>>("orbsie-library", (library) => {
          const existing = library?.[snapshot.id];
          if (existing && existing.revision > snapshot.revision) return library;
          accepted = true;
          return { ...library, [snapshot.id]: snapshot };
        });
        if (!accepted) return false;
        await update<Record<string, LocalHistory>>(
          "orbsie-history",
          (records) => ({
            ...records,
            [snapshot.id]: history,
          }),
        );

        // A switched world still keeps its own library/history checkpoint, but
        // must not replace the compatibility pointer for the newly selected world.
        await update("orbsie-draft", (current) =>
          isCurrent() ? { ...history, savedAt: Date.now() } : current,
        );
        return true;
      });
      if (!wrote) {
        if (isCurrent())
          setState({
            readOnly: true,
            error:
              "A newer local draft was saved in another tab. This tab was made read-only.",
          });
        return;
      }
      // The world is saved, so a build it holds no longer needs its
      // in-flight record (the end-of-build save clears it here).
      settleInFlightRecord(snapshot);
      if (!isCurrent()) return;
      setState({
        draftHistory: { ...getState().draftHistory, [snapshot.id]: history },
        saved: true,
        recovered: snapshot,
        drafts: [
          snapshot,
          ...getState().drafts.filter((p) => p.id !== snapshot.id),
        ],
      });
      const currentContinuation = getState().interruptedReviewContinuation;
      const continuation =
        !getState().building ||
        currentContinuation?.reviewProfile === "extended"
          ? currentContinuation
          : undefined;
      const savedContinuation = await persistInterruptedReviewContinuation(
        snapshot,
        continuation,
        () =>
          isCurrent() &&
          getState().interruptedReviewContinuation === currentContinuation,
      );
      if (savedContinuation && continuation && isCurrent())
        void confirmSavedBackgroundReview(snapshot, continuation);
    } catch {
      if (isCurrent())
        setState({
          error:
            "This browser could not save your draft. Export it before closing.",
        });
    }
  },
  async loadCloud(
    project,
    isCurrent = () => true,
    isInstalledCurrent = () => true,
  ) {
    const startingProject = getState().project;
    const canInstall = () =>
      isCurrent() && getState().project === startingProject;
    if (!canInstall()) return false;
    await resolveEditorCatalogForProjects([project]);
    if (!canInstall()) return false;
    project = projectSchema.parse(project);
    if (!(await downloadCloudGeneratedModels(project, canInstall)))
      return false;
    if (!activateWriter(project.id))
      throw Error("This cloud world is being edited in another tab.");
    if (getState().phase !== "landing")
      await getState().preserveLocalCopy(project);
    if (!canInstall()) return false;
    // Explicit cloud-open replaces the local baseline only after preserving
    // both the current draft and any divergent saved branch at the target ID.
    let recovered: Project | undefined;
    await withDraftWriteLock(project.id, async () => {
      await update<Record<string, Project>>("orbsie-library", (library) => {
        if (!canInstall()) return library ?? {};
        const existing = library?.[project.id];
        if (existing && JSON.stringify(existing) !== JSON.stringify(project)) {
          recovered = {
            ...existing,
            id: crypto.randomUUID(),
            title: `${existing.title} (local recovery)`,
          };
        }
        return {
          ...library,
          ...(recovered ? { [recovered.id]: recovered } : {}),
          [project.id]: project,
        };
      });
      return true;
    });
    if (!canInstall()) return false;
    if (recovered) setState({ drafts: [recovered, ...getState().drafts] });
    if (!(await getState().load(project, false, canInstall))) return false;
    const opened = getState().project;
    if (!isInstalledCurrent()) return false;
    await getState().save();
    return isInstalledCurrent() && getState().project === opened;
  },
  async preserveLocalCopy(opening) {
    const current = committed(getState().project, baseline);
    // Reopening the same world needs no copy of it.
    if (opening && JSON.stringify(current) === JSON.stringify(opening)) return;
    const copy = {
      ...current,
      id: crypto.randomUUID(),
      title: `${getState().project.title} (local recovery)`,
    };
    let preserved = false;
    // A distinct identity preserves a divergent branch even after the cloud ID is saved.
    await update<Record<string, Project>>("orbsie-library", (library) => {
      // When opening another copy, a world already saved under its own ID is
      // preserved by that entry (loadCloud keeps a divergent entry at the
      // target ID itself).
      if (
        opening &&
        library?.[current.id] &&
        JSON.stringify(library[current.id]) === JSON.stringify(current)
      )
        return library;
      preserved = true;
      return { ...library, [copy.id]: copy };
    });
    if (preserved) setState({ drafts: [copy, ...getState().drafts] });
  },
  async takeOverWorld(force = true) {
    const state = getState();
    const project = state.project;
    if (
      typeof window === "undefined" ||
      !state.readOnly ||
      state.building ||
      state.phase === "landing"
    )
      return false;
    const claimed = force
      ? forceClaimDraftLease(localStorage, project.id, tabId, Date.now())
      : claimDraftLease(localStorage, project.id, tabId, Date.now());
    if (!claimed) return false;
    const isCurrent = () => getState().project === project;
    // The other tab sees the lease change and stops writing. Wait for any write
    // it already started, then reopen the newest copy saved on this device.
    let saved: { library?: unknown; recent?: unknown } = {};
    await withDraftWriteLock(project.id, async () => {
      const [draft, library] = await Promise.all([
        get<{ project?: unknown }>("orbsie-draft"),
        get<Record<string, unknown>>("orbsie-library"),
      ]);
      saved = {
        library:
          library && Object.hasOwn(library, project.id)
            ? library[project.id]
            : undefined,
        recent:
          (draft?.project as Partial<Project> | undefined)?.id === project.id
            ? draft?.project
            : undefined,
      };
      return true;
    });
    if (!isCurrent()) return false;
    await resolveEditorCatalogForProjects([saved.library, saved.recent]);
    if (!isCurrent()) return false;
    const candidates = [saved.library, saved.recent].flatMap((value) => {
      const parsed = projectSchema.safeParse(value);
      return parsed.success && parsed.data.id === project.id
        ? [parsed.data]
        : [];
    });
    // Only what is saved on this device can be newer than this tab. A
    // read-only tab's memory can hold unsaved work at a higher revision, which
    // must never replace the other tab's saved edits.
    const inMemory = committed(project, baseline);
    const latest = candidates.length
      ? candidates.reduce((newest, candidate) =>
          candidate.revision >= newest.revision ? candidate : newest,
        )
      : inMemory;
    // Newer work this tab could not save is kept as its own world.
    const unsaved =
      inMemory.revision > latest.revision
        ? localRecoveryCopy(inMemory)
        : undefined;
    const keptUnsaved = unsaved ? await saveLocalRecoveryCopy(unsaved) : false;
    if (!(await getState().load(latest, false, isCurrent))) return false;
    if (getState().readOnly) return false;
    setState({
      notice:
        unsaved && keptUnsaved
          ? `You can edit this world here now. Unsaved changes from this tab were kept as “${unsaved.title}”.`
          : "You can edit this world here now.",
      saved: candidates.some(
        (candidate) => JSON.stringify(candidate) === JSON.stringify(latest),
      ),
    });
    return true;
  },
  async recover() {
    // Mount reads only the single current draft record. The full library and
    // history stores load on demand (loadDrafts / readHistoryFor) so heavy
    // local data cannot exhaust low-memory devices at page load.
    const currentProject = getState().project;
    try {
      const draft = await get("orbsie-draft");
      if (getState().project !== currentProject) return;
      await resolveEditorCatalogForProjects([draft?.project]);
      if (getState().project !== currentProject) return;
      const saved = projectSchema.safeParse(draft?.project);
      const recovered = saved.success ? saved.data : undefined;
      setState({
        recovered,
        drafts: recovered ? [recovered] : getState().drafts,
      });
    } catch {
      if (getState().project === currentProject)
        setState({
          error:
            "The saved draft could not be read. You can start a new world.",
        });
    }
  },
  async loadDrafts() {
    const currentProject = getState().project;
    try {
      const draft = await get("orbsie-draft");
      const library = await get<Record<string, Project>>("orbsie-library");
      if (getState().project !== currentProject) return;
      const libraryDrafts: Project[] = [];
      for (const [id, value] of Object.entries(library ?? {})) {
        if (value?.id !== id) continue;
        try {
          await resolveEditorCatalogForProjects([value]);
        } catch {
          continue;
        }
        if (getState().project !== currentProject) return;
        const parsed = projectSchema.safeParse(value);
        if (parsed.success) libraryDrafts.push(parsed.data);
      }
      await resolveEditorCatalogForProjects([draft?.project])?.catch(() => {});
      if (getState().project !== currentProject) return;
      const saved = projectSchema.safeParse(draft?.project);
      const current = saved.success ? saved.data : undefined;
      const preferred = current
        ? (libraryDrafts.find((p) => p.id === current.id) ?? current)
        : undefined;
      setState({
        drafts: [
          ...(preferred ? [preferred] : []),
          ...libraryDrafts.filter((p) => p.id !== preferred?.id),
        ],
      });
    } catch {
      // Keep any existing drafts list; the account modal remains usable.
    }
  },
  async readHistoryFor(project: Project) {
    try {
      const records = await get<Record<string, unknown>>("orbsie-history");
      const stored = records?.[project.id];
      await resolveHistoryCatalog(stored, project);
      const history = readLocalHistory(stored, project);
      if (history) {
        setState({
          draftHistory: { ...getState().draftHistory, [project.id]: history },
        });
        return history;
      }
    } catch (error) {
      if (error instanceof EditorCatalogLookupError) throw error;
      return undefined;
    }
    // The older single-draft record format keeps history on the draft itself.
    try {
      const draft = await get("orbsie-draft");
      await resolveHistoryCatalog(draft, project);
      const history = readLocalHistory(draft, project);
      if (history) {
        setState({
          draftHistory: { ...getState().draftHistory, [project.id]: history },
        });
        return history;
      }
    } catch (error) {
      if (error instanceof EditorCatalogLookupError) throw error;
    }
    return undefined;
  },
  async openLocalOrb(projectId, isCurrent) {
    const before = getState().project;
    const canOpen = () => isCurrent() && before === getState().project;
    const openSaved = async (project: Project) => {
      if (!(await getState().load(project, false, canOpen))) return false;
      setState((state) =>
        state.project.id === project.id
          ? {
              saved: true,
              recovered: project,
              drafts: [
                project,
                ...state.drafts.filter(({ id }) => id !== project.id),
              ],
            }
          : state,
      );
      return true;
    };
    if (!canOpen()) return false;
    const [draft, library] = await Promise.all([
      get<{ project?: unknown }>("orbsie-draft"),
      get<Record<string, unknown>>("orbsie-library"),
    ]);
    if (!canOpen()) return false;
    const savedValue =
      library && Object.hasOwn(library, projectId)
        ? library[projectId]
        : undefined;
    const recentValue =
      (draft?.project as Partial<Project> | undefined)?.id === projectId
        ? draft?.project
        : undefined;
    await resolveEditorCatalogForProjects([recentValue, savedValue]);
    if (!canOpen()) return false;
    const recent = projectSchema.safeParse(recentValue);
    const saved = projectSchema.safeParse(savedValue);
    const recentProject =
      recent.success && recent.data.id === projectId ? recent.data : undefined;
    const savedProject =
      saved.success && saved.data.id === projectId ? saved.data : undefined;
    const latest =
      savedProject &&
      (!recentProject || savedProject.revision >= recentProject.revision)
        ? savedProject
        : recentProject;
    return latest ? openSaved(latest) : false;
  },
  async restoreInFlightBuild(projectId, isCurrent) {
    markInFlightRestore("start");
    const record = await readInFlightBuild(projectId);
    if (!isCurrent()) return;
    if (!record && !hasInFlightBuild(projectId)) return;
    // A build still running, or shown, in another live page is not
    // interrupted: its record, lease and world are left alone.
    const holder = await inFlightBuildLiveElsewhere(projectId);
    if (!isCurrent()) return;
    if (holder.live) {
      setState({ notice: IN_FLIGHT_ELSEWHERE_NOTICE });
      return { kind: "elsewhere" };
    }
    if (!record) {
      // The page closed before the record was written: the build was
      // started on this device, but nothing of it can be restored.
      forgetInFlightBuild(projectId);
      return { kind: "interrupted" };
    }
    let catalogUnavailable = false;
    const parse = async (value: unknown) => {
      if (value === undefined) return;
      try {
        await resolveEditorCatalogForProjects([value]);
      } catch {
        // Offline or a server error: the record itself is still good.
        catalogUnavailable = true;
        return;
      }
      const parsed = projectSchema.safeParse(value);
      return parsed.success && parsed.data.id === projectId
        ? parsed.data
        : undefined;
    };
    const kept = record.finished > 0 ? await parse(record.project) : undefined;
    if (!isCurrent()) return;
    if (catalogUnavailable) {
      // Kept for a reload rather than taken for a build that finished nothing.
      setState({ error: IN_FLIGHT_RETRY_ERROR });
      return { kind: "retry" };
    }
    // The page that ran the build crashed or was discarded.
    if (
      (await reclaimInterruptedLease(record, holder.silent)) &&
      getState().readOnly &&
      getState().project.id === projectId &&
      getState().phase !== "landing"
    ) {
      await getState().takeOverWorld(false);
      if (!isCurrent()) return;
    }
    const state = getState();
    const loaded =
      state.phase !== "landing" && state.project.id === projectId
        ? state.project
        : undefined;
    const forget = () => forgetInFlightBuild(projectId);
    // A saved build checkpoint already offers to continue from itself.
    if (state.building || state.readOnly) return;
    if (state.generationRecovery?.projectId === projectId) {
      forget();
      return;
    }
    const offer = (checkpoint: Project, finished: number) => {
      markInFlightRestore("offer");
      inFlightPins.set(projectId, checkpoint.revision);
      // This page shows the record now: other tabs leave it alone.
      holdBuildLock(projectId);
      setState({
        generationRecovery: {
          projectId,
          prompt: record.continuation,
          checkpoint,
          keptFinished: finished,
        },
        notice: `Your build was interrupted. ${keptObjectsCopy(finished)} Continue building to finish it.`,
      });
    };
    const sameObjects = (left: Project, right: Project) =>
      left.entities.length === right.entities.length &&
      left.entities.every(({ id }, index) => right.entities[index]?.id === id);
    // Opened again after a restore: the saved world is the kept build.
    if (
      kept &&
      loaded?.revision === kept.revision &&
      sameObjects(loaded, kept)
    ) {
      // Saved first, so Continue building never races the save.
      inFlightPins.set(projectId, loaded.revision);
      if (!state.saved) await getState().save();
      if (!isCurrent() || getState().project !== loaded) return;
      offer(loaded, record.finished);
      return { kind: "world", request: record.request };
    }
    // The world was saved after this build started: the record is stale.
    if (loaded && loaded.revision !== record.baseRevision) {
      forget();
      return;
    }
    if (kept) {
      const before = await parse(record.before);
      if (!isCurrent()) return;
      const history = loaded
        ? [...state.history, loaded].slice(-HISTORY_LIMIT)
        : before
          ? [before]
          : [];
      if (!(await getState().load(kept, false, isCurrent))) return;
      if (getState().project.id !== projectId || getState().readOnly) return;
      const restored = getState().project;
      markInFlightRestore("world");
      setState({
        history,
        future: [],
        ...(record.cloudBase && {
          draftHistory: {
            ...getState().draftHistory,
            [projectId]: {
              project: restored,
              history,
              future: [],
              keptCloudBase: record.cloudBase,
            },
          },
        }),
      });
      // Saved first, so Continue building never races the save.
      inFlightPins.set(projectId, restored.revision);
      await getState().save();
      if (!isCurrent() || getState().project !== restored) return;
      offer(restored, record.finished);
      return { kind: "world", request: record.request };
    }
    // Nothing finished. A continuation of kept objects still continues them.
    const continuing =
      loaded && record.continuing && readyObjectCount(loaded) > 0;
    if (loaded && continuing) {
      offer(loaded, readyObjectCount(loaded));
      return { kind: "world", request: record.request };
    }
    // Otherwise the request goes back to the composer.
    forget();
    setState({
      notice: loaded
        ? "Your last request was interrupted before anything finished. It’s back in the box below."
        : "Your build was interrupted before anything finished. Your request is back in the box below.",
    });
    return { kind: "prompt", request: record.request };
  },
  async offerPendingInFlightBuild(isCurrent) {
    for (const projectId of pendingInFlightWorlds()) {
      const record = await readInFlightBuild(projectId);
      if (!isCurrent()) return;
      // A build still running, or shown, in another live tab is not
      // interrupted: its record, the library and the composer stay as they are.
      if ((await inFlightBuildLiveElsewhere(projectId)).live) continue;
      if (!isCurrent()) return;
      if (!record) {
        forgetInFlightBuild(projectId);
        continue;
      }
      const state = getState();
      if (state.phase !== "landing" || state.building) return;
      if (record.finished > 0 && record.project !== undefined) {
        try {
          await resolveEditorCatalogForProjects([record.project]);
        } catch {
          return;
        }
        if (!isCurrent()) return;
        const parsed = projectSchema.safeParse(record.project);
        if (!parsed.success || parsed.data.id !== projectId) {
          forgetInFlightBuild(projectId);
          continue;
        }
        // The kept build joins this device's worlds, and Resume opens it
        // with Continue building. Once saved it is offered no longer here.
        const kept = parsed.data;
        let added = false;
        try {
          await withDraftWriteLock(projectId, async () => {
            await update<Record<string, Project>>(
              "orbsie-library",
              (library) => {
                const existing = library?.[projectId];
                if (existing && existing.revision >= kept.revision)
                  return library ?? {};
                added = true;
                return { ...library, [projectId]: kept };
              },
            );
            return true;
          });
        } catch {
          return;
        }
        if (!added) continue;
        if (!isCurrent() || getState().phase !== "landing") return;
        setState((current) => ({
          recovered: kept,
          drafts: [kept, ...current.drafts.filter(({ id }) => id !== kept.id)],
        }));
        return { kind: "world", request: record.request };
      }
      forgetInFlightBuild(projectId);
      setState({
        notice:
          "Your last build was interrupted before anything finished. Your request is back in the box below.",
      });
      return { kind: "prompt", request: record.request };
    }
  },
  async resetLocalData() {
    invalidatePendingLoad();
    finishActiveExperience("cancelled");
    clearActiveAuthoringRun();
    abortActiveRun();
    clearGenerationDiagnostics();
    await clear();
    setState({
      drafts: [],
      draftHistory: {},
      recovered: undefined,
      generationRecovery: undefined,
      modelingFeedback: undefined,
      authoringActivity: [],
      failedAuthoringAttempt: undefined,
      reviewContinuation: undefined,
      interruptedReviewContinuation: undefined,
      building: false,
      roundProject: undefined,
      checkedBuild: undefined,
      awaitingCheckedBuild: undefined,
    });
  },
  async load(project, play = false, isCurrent = () => true) {
    const epoch = invalidatePendingLoad();
    const startingProject = getState().project;
    const catalogLookup = resolveEditorCatalogForProjects([project]);
    if (catalogLookup) await catalogLookup;
    if (
      epoch !== loadEpoch ||
      getState().project !== startingProject ||
      !isCurrent()
    )
      return false;
    const parsedProject = projectSchema.parse(project);
    finishActiveExperience("cancelled");
    clearActiveAuthoringRun();
    abortActiveRun();
    let history: LocalHistory | undefined;
    if (!play) {
      history = readLocalHistory(getState().draftHistory[project.id], project);
      if (!history) history = await getState().readHistoryFor(project);
    }
    if (
      epoch !== loadEpoch ||
      getState().project !== startingProject ||
      !isCurrent()
    )
      return false;
    const writer = play || activateWriter(project.id);
    const buildRecovery =
      writer && !play ? localBuildRecovery(history, parsedProject) : undefined;
    let saved = getState().drafts.some(
      (draft) =>
        draft.id === project.id &&
        JSON.stringify(draft) === JSON.stringify(project),
    );
    const interruptedReviewContinuation =
      writer && !play
        ? await restorePersistedInterruptedReviewContinuation(parsedProject)
        : undefined;
    if (
      interruptedReviewContinuation ||
      matchingLocalBuildResume(history, parsedProject)
    )
      saved = true;
    if (
      epoch !== loadEpoch ||
      getState().project !== startingProject ||
      !isCurrent()
    )
      return false;
    baseline = parsedProject;
    const campaignEditSelection = play
      ? undefined
      : readCampaignEditSelection(parsedProject);
    const selected = campaignEditSelection
      ? activeCampaignEditView({
          project: parsedProject,
          playing: false,
          campaignEditSelection,
        })?.sharedSourceId
      : undefined;
    setState({
      project: parsedProject,
      saved,
      phase: "editing",
      playing: play,
      roundProject: undefined,
      checkedBuild:
        buildRecovery && hasCheckedGameplay(parsedProject)
          ? parsedProject
          : undefined,
      awaitingCheckedBuild: undefined,
      campaignPlayback: undefined,
      campaignEditSelection,
      building: false,
      score: [],
      won: false,
      lost: false,
      gameScore: 0,
      selected,
      history: history?.history ?? [],
      future: history?.future ?? [],
      recovered: undefined,
      generationRecovery: buildRecovery,
      modelingFeedback: undefined,
      authoringActivity: [],
      failedAuthoringAttempt: undefined,
      stoppedAttempt: undefined,
      reviewContinuation: undefined,
      interruptedReviewContinuation,
      readOnly: !writer,
      // A second tab and a build left to continue are normal states, not
      // failures: they show as neutral notices. The read-only banner offers
      // to edit here instead.
      error: "",
      // The last world's state notices leave with it; others stay.
      ...(!writer
        ? { notice: OPEN_IN_ANOTHER_TAB_NOTICE }
        : buildRecovery
          ? { notice: BUILD_REQUIREMENTS_OPEN_NOTICE }
          : WORLD_STATE_NOTICES.has(getState().notice)
            ? { notice: "" }
            : {}),
    });
    return true;
  },
  collect(id) {
    const s = getState();
    if (!s.score.includes(id)) setState({ score: [...s.score, id] });
  },
  stop(mode) {
    const current = getState();
    // A settled run can still be finishing local checkpoint bookkeeping.
    if (!active || !current.building) return;
    // The build is already saved and only waiting a frame to show it, so
    // Stop shows it now rather than marking a finished world as stopped.
    if (finalizingRun?.controller === active && finalizingRun.complete())
      return;
    const run = activeAuthoringRun;
    const keepVersion = mode === "use-version";
    if (
      keepVersion &&
      (current.reviewAvailableRevision !== current.project.revision ||
        baseline?.id !== current.project.id ||
        baseline.revision !== current.project.revision)
    )
      return;
    const stoppedResumeRun = current.campaignResumeRun;
    const ownsRun =
      run !== undefined &&
      run.controller === active &&
      current.project.id === run.projectId;
    // Stop keeps finished objects the same way a failed turn does.
    const keptWork =
      ownsRun && !keepVersion && !stoppedResumeRun
        ? run.keepFinished(
            (finished) => `Stopped. ${keptObjectsCopy(finished)}`,
          )
        : undefined;
    // A tab that lost this world to another tab keeps them as its own world.
    const kept = current.readOnly ? undefined : keptWork;
    const recoveryCopy =
      current.readOnly && keptWork
        ? localRecoveryCopy(keptWork.project)
        : undefined;
    const nothingFinished =
      ownsRun && !kept && baseline?.revision === run.initialRevision;
    const message = keepVersion
      ? "Version kept. You can ask for another change."
      : stoppedResumeRun
        ? "Stopped. Your verified levels are playable."
        : kept
          ? `Stopped. ${keptObjectsCopy(kept.finished)}`
          : keptWork && recoveryCopy
            ? `Stopped. ${keptObjectsCopy(keptWork.finished)} They were saved on this device as “${recoveryCopy.title}”.`
            : nothingFinished
              ? "Stopped before anything was finished."
              : "Stopped. Finished objects are safe.";
    const kind = keepVersion ? "completed" : "cancelled";
    if (keepVersion && run && run.controller === active && baseline)
      run.keepVersion(baseline);
    if (active && activeReviewActivity?.controller === active) {
      activeReviewActivity.publish(kind, message, current.project.revision);
      activeReviewActivity.clear();
      activeReviewActivity = undefined;
    }
    if (ownsRun) run.publish(kind, message);
    run?.diagnostic.terminal({
      reason: "client-abort",
      abortSource: "client",
      failureCode: "cancelled",
    });
    finishActiveExperience("cancelled");
    clearActiveAuthoringRun();
    abortActiveRun();
    // A stopped build is settled here: what it finished is saved below, and
    // its request stays in this tab, so a reload offers nothing more.
    if (ownsRun && !current.readOnly) forgetInFlightBuild(run.projectId);
    const s = getState();
    if (kept) baseline = kept.project;
    const savedWorld = kept?.project ?? baseline ?? committed(s.project);
    const stoppedCampaign = savedWorld.campaign?.status === "building";
    const committedWorld =
      stoppedCampaign && savedWorld.campaign
        ? {
            ...savedWorld,
            revision: savedWorld.revision + 1,
            campaign: { ...savedWorld.campaign, status: "partial" as const },
          }
        : savedWorld;
    if (stoppedCampaign) baseline = committedWorld;
    const buildHistory = s.draftHistory[committedWorld.id];
    const buildRecovery = kept
      ? undefined
      : localBuildRecovery(buildHistory, committedWorld);
    // A continuation stopped before it finished anything new leaves the
    // objects it continued as they were, so they can still be continued.
    // It continues them with its own instruction: the user may have edited
    // the kept request it was sent for, and the refilled composer shows
    // that edit.
    const continuedRecovery =
      nothingFinished &&
      !current.readOnly &&
      !keepVersion &&
      run.keptRecovery?.keptFinished !== undefined &&
      run.keptRecovery.projectId === committedWorld.id
        ? {
            projectId: committedWorld.id,
            prompt: run.prompt.trim(),
            checkpoint: committedWorld,
            keptFinished: run.keptRecovery.keptFinished,
            ...(run.keptRecovery.feedback && {
              feedback: run.keptRecovery.feedback,
            }),
          }
        : undefined;
    const recovery =
      run && (kept || baseline?.revision === run.initialRevision)
        ? run.recovery
        : undefined;
    const restorePlayback = recovery && !shouldPreservePlayback(s, recovery);
    const selected = restorePlayback ? recovery.selected : s.selected;
    const recoverySelected =
      selected &&
      committedWorld.entities.some((entity) => entity.id === selected)
        ? selected
        : undefined;
    // The stopped prompt stays visible (with Edit & resend) without becoming
    // part of the saved world. Kept objects keep their prompt in the transcript,
    // and resending continues them instead of rebuilding them.
    const stoppedPrompt = run?.prompt.trim();
    const stoppedAttempt: StoppedAttempt | undefined =
      ownsRun && !keepVersion && !stoppedResumeRun && stoppedPrompt
        ? {
            runId: run.runId,
            projectId: committedWorld.id,
            prompt: kept ? kept.continuation : stoppedPrompt,
            ...(run.selected && !kept ? { selected: run.selected } : {}),
            project: committedWorld,
            ...(kept
              ? {
                  messageIndex: committedWorld.messages.findLastIndex(
                    ({ role }) => role === "user",
                  ),
                }
              : {}),
          }
        : undefined;
    void removePersistedInterruptedReviewContinuation(s.project.id);
    setState({
      phase:
        recovery?.phase === "landing" || (!recovery && s.phase === "descending")
          ? "editing"
          : (recovery?.phase ?? s.phase),
      building: false,
      campaignResumeRun: undefined,
      awaitingCheckedBuild: undefined,
      project: committedWorld,
      ...(ownsRun && !keepVersion
        ? {
            // Fold the stopped run's progress into its final message so it
            // cannot appear between earlier messages.
            authoringActivity: s.authoringActivity.filter(
              (activity) =>
                activity.runId !== run.runId ||
                activity.kind === "cancelled" ||
                activity.kind === "completed" ||
                activity.kind === "failed" ||
                activity.kind === "paused",
            ),
            stoppedAttempt,
          }
        : {}),
      ...(stoppedCampaign && { saved: false }),
      ...(stoppedResumeRun && {
        authoringActivity: [
          ...s.authoringActivity,
          {
            id: crypto.randomUUID(),
            runId: stoppedResumeRun,
            projectId: committedWorld.id,
            revision: committedWorld.revision,
            kind: "cancelled" as const,
            message,
            at: Date.now(),
          },
        ].slice(-24),
      }),
      ...(recovery && {
        selected: recoverySelected,
        history: kept ? kept.history : recovery.history,
        future: kept ? [] : recovery.future,
      }),
      ...(restorePlayback
        ? {
            score: recovery.score,
            won: recovery.won,
            lost: recovery.lost,
            gameScore: recovery.gameScore,
            ruleRestartCount: recovery.ruleRestartCount,
            reset: recovery.reset,
          }
        : {}),
      ...(buildRecovery &&
      buildHistory &&
      matchingLocalBuildResume(buildHistory, committedWorld)
        ? {
            history: buildHistory.history,
            future: buildHistory.future,
            saved: true,
            error: "Build stopped at a saved checkpoint.",
          }
        : {}),
      // Continue building or Enter on the refilled prompt finishes the kept
      // objects; Undo returns to the world before the request.
      generationRecovery: kept
        ? {
            projectId: committedWorld.id,
            prompt: kept.continuation,
            checkpoint: committedWorld,
            keptFinished: kept.finished,
          }
        : (buildRecovery ?? continuedRecovery),
      ...(kept?.cloudBase && {
        draftHistory: {
          ...s.draftHistory,
          [committedWorld.id]: {
            project: committedWorld,
            history: kept.history,
            future: [],
            keptCloudBase: kept.cloudBase,
          },
        },
      }),
      notice: message,
      reviewAvailableRevision: undefined,
      reviewContinuation: undefined,
      interruptedReviewContinuation: undefined,
    });
    if (recoveryCopy) void saveLocalRecoveryCopy(recoveryCopy);
    if (
      stoppedCampaign ||
      committedWorld.entities.length > 0 ||
      committedWorld.messages.length > 0
    )
      void getState().save();
  },
  // Undo and Redo restore the world and keep the conversation: the request
  // stays in the transcript and a short note records the step. Both wait
  // while playing, which renders a separate round copy.
  undo() {
    const s = getState();
    if (s.readOnly || s.building || s.playing || !s.history.length) return;
    void removePersistedInterruptedReviewContinuation(s.project.id);
    const snapshot = s.history.at(-1)!;
    const label = undoStepLabel(s);
    const firstBuild = undoEmptiesWorld(s);
    // Undo leaves the kept objects and their offer; Redo brings both back.
    const recovery = s.generationRecovery;
    if (recovery?.checkpoint === s.project && continuesBuild(recovery))
      undoneRecoveries.set(s.project, recovery);
    const previous = s.history.at(-2);
    if (previous && !undoLabels.has(previous)) {
      const request = requestAfter(previous, snapshot);
      if (request) undoLabels.set(previous, request);
    }
    if (label) redoLabels.set(s.project, label);
    const project = withoutStaleAuthoringProgress(
      withUnchangedEntities(
        {
          ...snapshot,
          messages: withHistoryNote(s.project, "undo", label),
          revision: s.project.revision + 1,
        },
        s.project,
      ),
    );
    setState({
      project,
      checkedBuild: undefined,
      future: [s.project, ...s.future].slice(0, HISTORY_LIMIT),
      history: s.history.slice(0, -1),
      authoringActivity: [],
      selected: selectionAfterHistoryStep(s, project),
      generationRecovery: undefined,
      // The failure the recovery answered no longer describes this world.
      ...(recovery && { error: "", generationErrorCode: undefined }),
      reviewContinuation: undefined,
      interruptedReviewContinuation: undefined,
      notice: firstBuild
        ? "First build undone. Redo brings it back."
        : "Previous change restored.",
    });
    saveAfterHistoryStep(getState);
  },
  redo() {
    const s = getState();
    if (s.readOnly || s.building || s.playing || !s.future.length) return;
    void removePersistedInterruptedReviewContinuation(s.project.id);
    const label = redoStepLabel(s);
    if (label) undoLabels.set(s.project, label);
    const restored = undoneRecoveries.get(s.future[0]);
    const project = withoutStaleAuthoringProgress(
      withUnchangedEntities(
        {
          ...s.future[0],
          messages: withHistoryNote(s.project, "redo", label),
          revision: s.project.revision + 1,
        },
        s.project,
      ),
    );
    setState({
      project,
      checkedBuild: undefined,
      history: [...s.history, s.project].slice(-HISTORY_LIMIT),
      future: s.future.slice(1),
      authoringActivity: [],
      selected: selectionAfterHistoryStep(s, project),
      // Redoing kept objects brings back their Continue building offer.
      generationRecovery: restored && { ...restored, checkpoint: project },
      ...((restored || s.generationRecovery) && {
        error: "",
        generationErrorCode: undefined,
      }),
      ...(restored?.keptFinished !== undefined && {
        notice: `${keptObjectsCopy(restored.keptFinished)} Continue building to finish the rest.`,
      }),
      reviewContinuation: undefined,
      interruptedReviewContinuation: undefined,
    });
    saveAfterHistoryStep(getState);
  },
  async resumeInterruptedReview(connection, journal) {
    const initialState = getState();
    const continuation = initialState.interruptedReviewContinuation;
    if (!continuation) return;
    const extended = continuation.reviewProfile === "extended";
    const inspect =
      extended &&
      continuation.provider === "openrouter" &&
      !continuation.restartReview &&
      connection.restoreFinishedReviewOnly === true;
    connection = {
      ...connection,
      authoringReviewProfile: continuation.reviewProfile,
    };
    const initialProject = initialState.project;
    if (continuation.expiresAt <= Date.now()) {
      await removePersistedInterruptedReviewContinuation(
        continuation.projectId,
      );
      setState({ interruptedReviewContinuation: undefined });
      return;
    }
    const savedCheckpoint = committed(initialProject, baseline);
    const connectionMatches =
      connection.provider === continuation.provider &&
      connection.model === continuation.model &&
      connection.effort === continuation.effort &&
      (continuation.browserModeling === false || browserModelingAvailable());
    if (
      initialState.building ||
      initialState.readOnly ||
      !initialState.saved ||
      initialProject.id !== continuation.projectId ||
      initialProject.revision !== continuation.revision ||
      !connectionMatches ||
      (!inspect && !isGenerationReady(connection)) ||
      (extended && journal && !journal.promoteVerified) ||
      (journal && !journal.isCurrent())
    ) {
      setState({
        error:
          "This saved review can only continue from its original scene and AI connection.",
      });
      return;
    }
    if (!activateWriter(initialProject.id)) {
      setState({
        readOnly: true,
        error:
          "This world is being edited in another tab. Your saved review was not changed.",
      });
      return;
    }
    try {
      const library = await get<Record<string, unknown>>("orbsie-library");
      const stored = projectSchema.safeParse(library?.[initialProject.id]);
      if (
        getState().project !== initialProject ||
        getState().interruptedReviewContinuation !== continuation ||
        !stored.success ||
        JSON.stringify(stored.data) !== JSON.stringify(savedCheckpoint)
      ) {
        setState({
          saved: false,
          error:
            "The saved scene changed before review could resume. Save it again before continuing.",
        });
        return;
      }
    } catch {
      setState({
        error:
          "The saved scene could not be checked before review could resume.",
      });
      return;
    }

    // Keep the saved extended checkpoint available if the tab closes again.
    if (!extended)
      await removePersistedInterruptedReviewContinuation(initialProject.id);
    if (
      getState().project !== initialProject ||
      getState().interruptedReviewContinuation !== continuation ||
      getState().building
    )
      return;
    clearActiveAuthoringRun();
    abortActiveRun();
    const controller = new AbortController();
    const signal = extended
      ? AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(Math.max(0, continuation.expiresAt - Date.now())),
        ])
      : controller.signal;
    active = controller;
    if (extended) registerExtendedRun(controller, continuation.priorRunId);
    let expectedProject = initialProject;
    let recoveryRecord = continuation;
    let latestSavedProject = savedCheckpoint;
    const stageCorrections =
      extended || stageObjectCorrections(savedCheckpoint, journal);
    let admittedRunId: string | undefined;
    let admittedAt: number | undefined;
    let reviewAttempted = false;
    let refreshPriorRunId = false;
    let responseOutcomeUnknown: "start" | "review" | undefined;
    let reviewImageSupported = continuation.reviewImageSupported;
    let lastReviewScope: "visual+structural" | "structural-only" | undefined;
    let gameplayVerified = false;
    const recordReviewEvidence = async (
      result: AuthoringReviewResult,
      project: Project,
    ) => {
      lastReviewScope = result.scope;
      gameplayVerified =
        !!project.game &&
        !!result.gameplayVerificationDigest &&
        result.gameplayVerificationDigest ===
          (await createGameplayGeometryDigest(project));
    };
    let resumeUnavailable = false;
    let resumeBusy = false;
    let remainingExtendedCalls: number | undefined;
    let archivedPasses: readonly ArchivedAuthoringReviewPass[] = [];
    let applyingArchivedPass = false;
    let durableRun: GenerationRun | undefined;
    let assetPolicy = deriveAssetPolicy(
      continuation.prompt,
      continuation.selected,
      savedCheckpoint,
    );
    const clientRunId = crypto.randomUUID();
    const recoveryActivityThrottle = createAuthoringActivityThrottle(
      (event) => {
        if (signal.aborted || active !== controller) return;
        setState((state) => {
          if (state.project.id !== continuation.projectId) return state;
          const activity: AuthoringActivity = {
            id: crypto.randomUUID(),
            runId: event.runId,
            projectId: event.projectId,
            revision: Number.isInteger(event.revision)
              ? event.revision
              : state.project.revision,
            kind: event.kind,
            message: event.message,
            at: Date.now(),
          };
          return {
            ...state,
            authoringActivity: appendAuthoringActivity(
              state.authoringActivity,
              activity,
            ),
          };
        });
      },
    );
    const publishRecoveryActivity = (
      kind: AuthoringActivityKind,
      message: string,
      revision: number,
    ) =>
      recoveryActivityThrottle.publish({
        runId: clientRunId,
        projectId: continuation.projectId,
        revision,
        kind,
        message,
      });
    activeReviewActivity = {
      controller,
      publish: publishRecoveryActivity,
      clear: recoveryActivityThrottle.clear,
    };
    const currentAt = (revision?: number) => {
      const state = getState();
      return (
        !signal.aborted &&
        active === controller &&
        state.project === expectedProject &&
        state.project.id === continuation.projectId &&
        (revision === undefined || state.project.revision === revision) &&
        state.interruptedReviewContinuation === recoveryRecord &&
        !state.readOnly &&
        activateWriter(continuation.projectId) &&
        (!journal || journal.isCurrent())
      );
    };
    const persistCurrent = async (revision: number) => {
      if (!currentAt(revision)) return false;
      const snapshot = committed(getState().project, baseline);
      await getState().save();
      if (!currentAt(revision) || !getState().saved) return false;
      const library = await get<Record<string, unknown>>("orbsie-library");
      const stored = projectSchema.safeParse(library?.[snapshot.id]);
      if (
        !stored.success ||
        JSON.stringify(stored.data) !== JSON.stringify(snapshot)
      ) {
        setState({ saved: false });
        return false;
      }
      baseline = snapshot;
      latestSavedProject = snapshot;
      return true;
    };
    const appendReviewMessage = (revision: number, message: string) => {
      setState((state) => {
        if (
          state.project !== expectedProject ||
          state.project.revision !== revision ||
          state.project.messages.length >= PROJECT_MESSAGE_LIMIT
        )
          return state;
        const project = {
          ...state.project,
          messages: [
            ...state.project.messages,
            { role: "assistant" as const, text: message },
          ],
        };
        expectedProject = project;
        return { ...state, project, saved: false };
      });
    };
    const captureEvidence = async (
      reviewed: Project,
      trackedAssemblyPairs?: readonly AssemblyFitPairIds[],
    ) => {
      if (!currentAt(reviewed.revision))
        throw Error("The scene review is stale.");
      const evidence = await collectAuthoringReviewEvidence({
        project: reviewed,
        selected: continuation.selected,
        trackedAssemblyPairs,
        includeImage: reviewImageSupported,
        renderer:
          connection.renderer === "unknown" ? undefined : connection.renderer,
        signal,
      });
      if (!currentAt(reviewed.revision))
        throw Error("The scene review is stale.");
      return evidence;
    };

    setState({
      building: true,
      error: "",
      saved: true,
      reviewAvailableRevision: savedCheckpoint.revision,
    });
    try {
      // Gather optional evidence against the exact saved revision before admission.
      let reviewed = committed(getState().project, baseline);
      await confirmSavedBackgroundReview(reviewed, continuation);
      const firstEvidence = await captureEvidence(reviewed);
      signal.throwIfAborted();
      if (!currentAt(reviewed.revision)) return;
      const startRequest = authoringReviewStartRequest(
        connection,
        {
          priorRunId: continuation.priorRunId,
          prompt: continuation.prompt,
          project: reviewed,
          ...(continuation.selected ? { selected: continuation.selected } : {}),
          browserModeling: continuation.browserModeling,
          restartReview: continuation.restartReview,
        },
        clientRunId,
      );
      let startResponse: Response;
      const startRequestedAt = Date.now();
      try {
        startResponse = await fetch(startRequest.url, {
          ...startRequest.init,
          signal,
        });
      } catch {
        responseOutcomeUnknown = "start";
        throw Error("The review start response was lost.");
      }
      signal.throwIfAborted();
      if (!currentAt(reviewed.revision)) return;
      const startBody = await startResponse.json().catch(() => ({}));
      signal.throwIfAborted();
      if (!startResponse.ok) {
        if (
          startResponse.status === 409 &&
          startBody?.code === EDITOR_UPDATE_REQUIRED
        )
          throw new EditorUpdateRequiredError("review");
        if (extended && !inspect && startResponse.status === 410)
          resumeUnavailable = true;
        if (extended && startResponse.status === 409) resumeBusy = true;
        throw Error(
          typeof startBody?.error === "string"
            ? startBody.error
            : "The saved review could not be resumed.",
        );
      }
      admittedRunId = validatedClientRunId(startBody?.runId);
      if (
        !admittedRunId ||
        typeof startBody?.reviewImageSupported !== "boolean"
      )
        throw Error("The saved review could not be resumed.");
      if (extended) {
        if (
          admittedRunId !== continuation.priorRunId ||
          startBody.expiresAt !== continuation.expiresAt ||
          !Number.isInteger(startBody.remainingCalls) ||
          startBody.remainingCalls < 0 ||
          startBody.remainingCalls > EXTENDED_AUTHORING_RUN_REVIEW_SLOTS
        )
          throw Error("The saved review returned a different build budget.");
        remainingExtendedCalls = startBody.remainingCalls;
        applyingArchivedPass =
          !continuation.restartReview && startBody.replay !== undefined;
        archivedPasses = parseExtendedReviewReplay(
          startBody.replay,
          startBody.remainingCalls,
        );
        if (inspect && (!archivedPasses.length || remainingExtendedCalls !== 0))
          throw Error(
            "This build has no finished review to restore. Reconnect OpenRouter to resume it.",
          );
        if (continuation.restartReview && archivedPasses.length)
          throw Error("The saved preview was supposed to be discarded.");
        applyingArchivedPass = false;
        if (continuation.restartReview) {
          recoveryRecord = { ...recoveryRecord };
          delete recoveryRecord.restartReview;
          setState({ interruptedReviewContinuation: recoveryRecord });
          await persistInterruptedReviewContinuation(
            savedCheckpoint,
            recoveryRecord,
            currentAt,
          );
          signal.throwIfAborted();
          if (!currentAt(reviewed.revision)) return;
        }
      }
      admittedAt = startRequestedAt;
      reviewImageSupported = startBody.reviewImageSupported;
      publishRecoveryActivity(
        "waiting",
        archivedPasses.length
          ? "Restoring the preview from earlier passes…"
          : "Reviewing the saved scene…",
        reviewed.revision,
      );
      const requestReview = async (
        phase: "review" | "final-review",
        project: Project,
        evidence: AuthoringReviewEvidence,
        feedback?: string,
        expectedRemainingCalls?: number,
      ) => {
        if (inspect || !admittedRunId || !currentAt(project.revision))
          throw Error("The scene review is unavailable.");
        const reviewImage = reviewImageSupported
          ? evidence.reviewImage
          : undefined;
        const request = authoringReviewRequest(
          connection,
          {
            runId: admittedRunId,
            phase,
            prompt: continuation.prompt,
            project,
            ...(continuation.selected
              ? { selected: continuation.selected }
              : {}),
            browserModeling: continuation.browserModeling,
            structuralObservations: evidence.structuralObservations,
            ...(reviewImage ? { reviewImage } : {}),
            ...(feedback ? { feedback } : {}),
          },
          clientRunId,
        );
        reviewAttempted = true;
        let response: Response;
        try {
          response = await fetch(request.url, { ...request.init, signal });
        } catch {
          responseOutcomeUnknown = "review";
          throw Error("The review response was lost.");
        }
        signal.throwIfAborted();
        if (!currentAt(project.revision))
          throw Error("The scene review is stale.");
        const failureKind = response.headers.get(REVIEW_FAILURE_KIND_HEADER);
        if (!response.ok && failureKind) refreshPriorRunId = true;
        const body = await response.json().catch(() => ({}));
        signal.throwIfAborted();
        if (!response.ok) {
          if (response.status === 409 && body?.code === EDITOR_UPDATE_REQUIRED)
            throw new EditorUpdateRequiredError("review");
          throw new AuthoringReviewRequestError(failureKind, body?.error);
        }
        refreshPriorRunId = true;
        await resolveEditorCatalogForCommands(body?.corrections, signal);
        if (!currentAt(project.revision))
          throw Error("The scene review is stale.");
        const parsed = parseAuthoringReviewResponse(body, {
          projectId: project.id,
          revision: project.revision,
          phase,
          scope: reviewImage ? "visual+structural" : "structural-only",
          browserModeling: continuation.browserModeling,
          expectedRemainingCalls,
          entityIds: project.entities.map((entity) => entity.id),
        });
        await recordReviewEvidence(parsed, project);
        return parsed;
      };

      let partialIssue: string | undefined;
      let reviewIncomplete = false;
      const workflow = await runAuthoringReviewWorkflow({
        project: () => committed(getState().project, baseline),
        isCurrent: currentAt,
        canReview: () => getState().saved,
        initialEvidence: firstEvidence,
        ...(extended
          ? { deadline: signal, reviewSlots: remainingExtendedCalls }
          : {}),
        ...(archivedPasses.length
          ? {
              replay: {
                passes: archivedPasses,
                read: async (pass, project) => {
                  await resolveEditorCatalogForCommands(
                    pass.response.corrections,
                    signal,
                  );
                  signal.throwIfAborted();
                  if (!currentAt(project.revision))
                    throw Error("The scene review is stale.");
                  applyingArchivedPass = true;
                  const parsed = parseAuthoringReviewResponse(pass.response, {
                    projectId: project.id,
                    revision: project.revision,
                    phase: pass.phase,
                    scope: pass.response.scope,
                    browserModeling: continuation.browserModeling,
                    expectedRemainingCalls: pass.response.remainingCalls,
                    entityIds: project.entities.map(({ id }) => id),
                  });
                  await recordReviewEvidence(parsed, project);
                  return parsed;
                },
                validated: () => {
                  applyingArchivedPass = false;
                },
              },
            }
          : {}),
        capture: captureEvidence,
        request: requestReview,
        onStarted: () => undefined,
        publish: (message, revision, milestone) =>
          publishRecoveryActivity(
            milestone ? "review-stage" : "waiting",
            message,
            revision,
          ),
        appendFinding: (revision, issue) => {
          if (stageCorrections)
            publishRecoveryActivity(
              "review-stage",
              `The review found: ${issue}`,
              revision,
            );
          else appendReviewMessage(revision, `The review found: ${issue}`);
        },
        appendFinalFinding: async (revision, issue) => {
          appendReviewMessage(
            revision,
            `The final review still found: ${issue}`,
          );
          if (!(await persistCurrent(revision)))
            throw Error("The reviewed scene could not be saved.");
        },
        applyCorrections: async ({ project: reviewed, result }) => {
          publishRecoveryActivity(
            "review-stage",
            stageCorrections
              ? "Refining the preview…"
              : "Applying a targeted correction to the scene…",
            reviewed.revision,
          );
          assetPolicy = deriveAssetPolicy(
            continuation.prompt,
            continuation.selected,
            reviewed,
          );
          if (!stageCorrections && !(await persistCurrent(reviewed.revision)))
            throw Error("The reviewed scene could not be saved.");
          const reviewedWithFinding = committed(getState().project, baseline);
          const correctionRunId = crypto.randomUUID();
          if (!stageCorrections && journal) {
            durableRun = await journal.begin(
              reviewedWithFinding,
              correctionRunId,
              continuation.prompt,
              continuation.selected,
            );
            if (!currentAt(reviewed.revision)) return undefined;
          }
          let cursor: Cursor = {
            runId: correctionRunId,
            sequence: 0,
            seen: new Set(),
          };
          let working = reviewedWithFinding;
          const correctionScope = deriveAuthoringEditScope(
            continuation.prompt,
            continuation.selected,
            reviewedWithFinding,
          );
          assetPolicy = deriveScopedAssetPolicy(
            continuation.prompt,
            correctionScope,
            reviewedWithFinding,
          );
          for (const input of result.corrections) {
            if (!currentAt()) throw Error("The scene review is stale.");
            const modelCommand = enforceAssetPolicy(
              working,
              parseModelCommandForProcessing(
                input,
                false,
                continuation.browserModeling,
                working,
              ),
              assetPolicy,
              correctionScope,
            );
            assertAuthoringEditCommand(correctionScope, working, modelCommand);
            assertModelingCommand(
              modelCommand,
              false,
              continuation.browserModeling,
            );
            let command: Command;
            if (
              modelCommand.type === "set_geometry" &&
              modelCommand.geometry.kind === "generated"
            ) {
              const geometry = await bakeAuthoringGeometry(
                modelCommand.geometry,
                working.entities.find(({ id }) => id === modelCommand.id)
                  ?.color,
                signal,
              );
              if (!currentAt()) throw Error("The scene review is stale.");
              command = commandSchema.parse({ ...modelCommand, geometry });
            } else command = commandSchema.parse(modelCommand);
            const envelope = {
              version: 1 as const,
              projectId: working.id,
              runId: cursor.runId,
              sequence: cursor.sequence + 1,
              operationId: crypto.randomUUID(),
              baseRevision: working.revision,
              command,
            };
            const applied = applyOperation(working, envelope, cursor);
            assertAuthoringEditResult(correctionScope, applied.project, {
              final: command.type === "commit_revision",
            });
            working = applied.project;
            cursor = applied.cursor;
            if (!stageCorrections && journal && durableRun) {
              if (
                command.type === "set_geometry" &&
                command.geometry.kind === "generated" &&
                !(await uploadCloudGeneratedModels(
                  working,
                  () => currentAt(),
                  journal.accountId
                    ? { accountId: journal.accountId, signal }
                    : undefined,
                ))
              )
                throw Error("The scene review is stale.");
              const acknowledged = await appendCloudGenerationOperation(
                envelope,
                signal,
              );
              if (!currentAt()) throw Error("The scene review is stale.");
              if (
                JSON.stringify(acknowledged.checkpoint) !==
                JSON.stringify(projectSchema.parse(working))
              )
                throw Error(
                  "The cloud checkpoint differs from this update. Recover it before continuing.",
                );
              durableRun = acknowledged;
            }
            if (!stageCorrections && command.type === "commit_revision")
              baseline = committed(working, baseline);
            expectedProject = working;
            setState({
              project: working,
              saved: false,
              ...(command.type === "commit_revision" ? { future: [] } : {}),
            });
            if (!stageCorrections && command.type === "commit_revision") {
              if (!(await persistCurrent(working.revision)))
                throw Error("The reviewed scene could not be saved.");
            }
          }
          return committed(getState().project, baseline);
        },
        ...(stageCorrections
          ? {
              discardCandidate: () => {
                expectedProject = latestSavedProject;
                setState({ project: latestSavedProject, saved: true });
                return latestSavedProject;
              },
              acceptCandidate: async (candidate) => {
                signal.throwIfAborted();
                await journal?.promoteVerified?.(candidate, signal);
                if (!(await persistCurrent(candidate.revision)))
                  throw Error("The reviewed scene could not be saved.");
                baseline = candidate;
              },
            }
          : {}),
      });
      partialIssue = workflow.partialIssue;
      reviewIncomplete = workflow.incomplete;
      if (reviewIncomplete)
        throw Error("Scene saved, but review could not finish.");
      if (!currentAt()) return;
      if (
        !getState().saved ||
        JSON.stringify(getState().project) !==
          JSON.stringify(latestSavedProject)
      ) {
        if (!(await persistCurrent(getState().project.revision)))
          throw Error("The reviewed scene could not be saved.");
      }
      const message = partialIssue
        ? reviewFindingCopy(partialIssue, workflow.keptPrevious === true)
        : extended && getState().project.game
          ? gameplayVerified
            ? "Game verified. Changes are applied."
            : "Scene review finished. Gameplay still needs verification."
          : lastReviewScope === "visual+structural"
            ? "Scene verified. Changes are applied."
            : "Scene structure verified. Changes are applied.";
      publishRecoveryActivity(
        "completed",
        message,
        getState().project.revision,
      );
      setState({
        building: false,
        error: "",
        notice: message,
        interruptedReviewContinuation: undefined,
        reviewContinuation:
          partialIssue === undefined
            ? undefined
            : {
                projectId: continuation.projectId,
                revision: getState().project.revision,
                issue: partialIssue,
              },
      });
      await removePersistedInterruptedReviewContinuation(
        continuation.projectId,
      );
    } catch (error) {
      if (controller.signal.aborted || active !== controller) return;
      if (
        getState().project !== expectedProject ||
        getState().project.id !== continuation.projectId ||
        getState().interruptedReviewContinuation !== recoveryRecord
      )
        return;
      const failedProject = expectedProject;
      baseline = latestSavedProject;
      expectedProject = latestSavedProject;
      let savedCheckpointCurrent = false;
      try {
        const library = await get<Record<string, unknown>>("orbsie-library");
        const stored = projectSchema.safeParse(
          library?.[latestSavedProject.id],
        );
        savedCheckpointCurrent =
          stored.success &&
          JSON.stringify(stored.data) === JSON.stringify(latestSavedProject);
      } catch {}
      if (
        active !== controller ||
        getState().project !== failedProject ||
        getState().interruptedReviewContinuation !== recoveryRecord
      )
        return;
      const refreshContinuation =
        !extended &&
        admittedRunId &&
        reviewAttempted &&
        refreshPriorRunId &&
        savedCheckpointCurrent &&
        getState().project.id === latestSavedProject.id;
      const refreshed =
        resumeUnavailable || continuation.expiresAt <= Date.now()
          ? undefined
          : applyingArchivedPass
            ? remainingExtendedCalls
              ? { ...recoveryRecord, restartReview: true as const }
              : undefined
            : refreshContinuation
              ? {
                  ...continuation,
                  revision: latestSavedProject.revision,
                  expiresAt:
                    (admittedAt ?? Date.now()) +
                    INTERRUPTED_REVIEW_LEDGER_TTL_MS,
                  priorRunId: admittedRunId!,
                  reviewImageSupported,
                }
              : recoveryRecord;
      const reviewFailureCopy = savedAuthoringReviewFailureCopy(
        error,
        savedCheckpointCurrent && refreshed
          ? (refreshed.reviewProfile ?? "standard")
          : undefined,
      );
      publishRecoveryActivity(
        "failed",
        reviewFailureCopy ?? "Scene saved, but review could not finish.",
        latestSavedProject.revision,
      );
      setState({
        project: latestSavedProject,
        saved: savedCheckpointCurrent,
        building: false,
        interruptedReviewContinuation: savedCheckpointCurrent
          ? refreshed
          : undefined,
        error:
          resumeUnavailable || (extended && signal.aborted)
            ? "This extended build has ended. Your saved scene is still available."
            : resumeBusy
              ? "The previous review is still finishing. Try resuming shortly."
              : inspect &&
                  error instanceof Error &&
                  error.message.startsWith(
                    "This build has no finished review to restore.",
                  )
                ? error.message
                : applyingArchivedPass
                  ? refreshed
                    ? "The preview could not be restored. Resume from the saved scene to use the remaining calls."
                    : "The preview could not be restored. Your saved scene is still available."
                  : responseOutcomeUnknown === "start"
                    ? "The review start response was lost. Your scene is saved, but admission is unknown; retrying may conflict with a review already in progress."
                    : responseOutcomeUnknown === "review"
                      ? "The review response was lost. Your scene is saved, but admission is unknown; retrying may conflict with a review already in progress."
                      : error instanceof Error &&
                          [
                            "The saved scene changed before review could resume. Save it again before continuing.",
                            REVIEW_CORRECTION_GEOMETRY_ERROR,
                          ].includes(error.message)
                        ? error.message
                        : (reviewFailureCopy ??
                          "Scene saved, but review could not finish. Your world is safe."),
        notice: "",
      });
      await persistInterruptedReviewContinuation(
        latestSavedProject,
        savedCheckpointCurrent ? refreshed : undefined,
        () =>
          getState().project === latestSavedProject &&
          getState().interruptedReviewContinuation ===
            (savedCheckpointCurrent ? refreshed : undefined),
      );
    } finally {
      recoveryActivityThrottle.clear();
      if (activeReviewActivity?.controller === controller)
        activeReviewActivity = undefined;
      if (durableRun?.state === "running")
        void cancelCloudGenerationRun(durableRun.id).catch(() => undefined);
      if (active === controller) {
        active = undefined;
        setState({ building: false, reviewAvailableRevision: undefined });
      }
    }
  },
  async stopBackgroundReview() {
    const {
      project,
      interruptedReviewContinuation: continuation,
      building,
      readOnly,
    } = getState();
    if (!continuation?.backgroundConfirmation || building || readOnly) return;
    const stopped = await stopExtendedRun(continuation.priorRunId);
    if (
      getState().project !== project ||
      getState().interruptedReviewContinuation !== continuation
    )
      return;
    if (!stopped) {
      setState({
        error: "Background refinement could not be stopped. Try again.",
      });
      return;
    }
    setState({
      interruptedReviewContinuation: undefined,
      notice: "Background refinement stopped. Your saved scene is available.",
      error: "",
    });
    await persistInterruptedReviewContinuation(
      project,
      undefined,
      () =>
        getState().project === project &&
        !getState().interruptedReviewContinuation,
    );
  },
  async run(
    prompt,
    connection = { provider: "free", model: "", key: "" },
    journal,
    generationFeedback,
    requestSelection,
    { submittedAt } = {},
  ) {
    const stateBeforeRun = getState();
    // A refused prompt never reaches the conversation, so an older failed
    // prompt must not be offered in its place.
    const reject = (
      rejected: RunRejection["rejected"],
      patch: Partial<State>,
    ): RunRejection => {
      const stale = getState().generationRecovery;
      setState({
        ...patch,
        ...(stale && stale.prompt !== prompt.trim()
          ? { generationRecovery: undefined }
          : {}),
      });
      return { rejected };
    };
    if (connection.provider === "openai" && !isGenerationReady(connection)) {
      setState({
        error: "Check your OpenAI API key and choose an available model.",
      });
      return;
    }
    const resumingCampaign = connection.campaignResume === true;
    if (
      resumingCampaign &&
      (!stateBeforeRun.saved ||
        stateBeforeRun.building ||
        stateBeforeRun.readOnly ||
        stateBeforeRun.phase === "landing" ||
        !campaignResumePrefix(stateBeforeRun.project))
    )
      return;
    if (!activateWriter(stateBeforeRun.project.id))
      return reject("lease", {
        readOnly: true,
        error:
          "This world is being edited in another tab. Your local copy was not changed.",
      });
    const activeExtendedRunId =
      active && cancellableExtendedRun?.controller === active
        ? cancellableExtendedRun.runId
        : undefined;
    if (
      stateBeforeRun.interruptedReviewContinuation?.backgroundConfirmation &&
      stateBeforeRun.interruptedReviewContinuation.priorRunId !==
        activeExtendedRunId
    )
      void stopExtendedRun(
        stateBeforeRun.interruptedReviewContinuation.priorRunId,
      );
    const preservedUiState = {
      phase: stateBeforeRun.phase,
      selected: stateBeforeRun.selected,
      playing: stateBeforeRun.playing,
      playbackEpoch: stateBeforeRun.playbackEpoch,
      score: stateBeforeRun.score,
      won: stateBeforeRun.won,
      lost: stateBeforeRun.lost,
      gameScore: stateBeforeRun.gameScore,
      ruleRestartCount: stateBeforeRun.ruleRestartCount,
      reset: stateBeforeRun.reset,
      history: stateBeforeRun.history,
      future: stateBeforeRun.future,
    };
    finishActiveExperience("cancelled");
    clearActiveAuthoringRun();
    abortActiveRun();
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    // Fold an old transcript before capturing the run baseline so the
    // journal, review binding and undo history all see the same messages.
    const uncompacted = resumingCampaign
      ? stateBeforeRun.project
      : stateBeforeRun.phase === "landing"
        ? blankProject()
        : committed(stateBeforeRun.project, baseline);
    const before = compactProjectMessages(uncompacted);
    // A held build checkpoint is matched by its exact saved project, so its
    // record is compacted the same way once this run starts.
    const storedBuildHistory = stateBeforeRun.draftHistory[before.id];
    const priorBuildHistory =
      before !== uncompacted &&
      storedBuildHistory &&
      JSON.stringify(storedBuildHistory.project) === JSON.stringify(uncompacted)
        ? { ...storedBuildHistory, project: before }
        : storedBuildHistory;
    const resumesBuild =
      localBuildRecovery(priorBuildHistory, before)?.prompt === prompt.trim();
    const resumedBuild = resumesBuild
      ? matchingLocalBuildResume(priorBuildHistory, before)
      : undefined;
    const resumedPlan = resumesBuild
      ? (before.authoring?.plan ?? resumedBuild?.plan)
      : undefined;
    const journalPrompt = resumesBuild
      ? "Continue the saved authoring plan and complete its outstanding build steps."
      : prompt;
    const buildOwner =
      resumedBuild?.cloud?.accountId ??
      resumedBuild?.pendingAccountSave?.cloud.accountId;
    if (buildOwner && journal?.accountId !== buildOwner) {
      abortActiveRun();
      return reject("owner", {
        error: "Sign in to the account that started this build to continue.",
      });
    }
    const keptRecovery = stateBeforeRun.generationRecovery;
    // Sending a kept build's request, as it is or edited, finishes the kept
    // objects; the selection does not scope it to one of them.
    const continuesKeptDraft =
      !resumesBuild &&
      !resumingCampaign &&
      keptRecovery?.keptFinished !== undefined &&
      keptRecovery.projectId === before.id &&
      continuesKeptRequest(keptRecovery.prompt, prompt.trim()) &&
      stateBeforeRun.phase !== "landing";
    const undoBaseline = resumedBuild
      ? priorBuildHistory.history
      : [...preservedUiState.history, before].slice(-HISTORY_LIMIT);
    const retryFeedback = generationFeedbackMatchesProject(
      generationFeedback,
      before.id,
    )
      ? generationFeedback
      : undefined;
    const ruleRestartsBeforeGeneration = getState().ruleRestartCount;
    baseline = before;
    const initial = !resumesBuild && before.entities.length === 0;
    let selected =
      initial || resumesBuild || continuesKeptDraft
        ? undefined
        : requestSelection === undefined
          ? stateBeforeRun.selected
          : (requestSelection ?? undefined);
    let editScope: AuthoringEditScope;
    try {
      editScope = deriveAuthoringEditScope(prompt, selected, before, {
        continuingPlan: resumesBuild || continuesKeptDraft,
      });
      selected = editScope.kind === "selected" ? editScope.targetId : undefined;
    } catch (error) {
      controller.abort();
      if (active === controller) active = undefined;
      return reject("scope", {
        error:
          error instanceof AuthoringEditScopeError
            ? error.message
            : "This edit could not be scoped safely.",
      });
    }
    const campaignPlan = before.campaign?.plan;
    let assetPolicy = deriveScopedAssetPolicy(prompt, editScope, before);
    const browserModeling = browserModelingAvailable();
    const reviewEnabled =
      (connection as GenerationConnection & { authoringReview?: boolean })
        .authoringReview === true;
    const planRequested =
      connection.authoringPlan === true &&
      (connection.provider === "openai" ||
        connection.provider === "openrouter" ||
        connection.provider === "free");
    const checkpointsRequested =
      planRequested &&
      connection.authoringCheckpoints === true &&
      (!before.authoring?.plan || resumedBuild !== undefined) &&
      editScope.kind !== "selected" &&
      (!journal || Boolean(journal.checkpointBase));
    const project = resumingCampaign
      ? before
      : {
          ...before,
          title: initial ? draftTitleFromPrompt(prompt) : before.title,
          messages: resumesBuild
            ? before.messages
            : [
                ...before.messages,
                {
                  role: "user" as const,
                  text: prompt,
                  ...(selected && !campaignPlan ? { entityId: selected } : {}),
                },
              ],
        };
    const campaignRequested =
      resumingCampaign ||
      campaignPlan ||
      (!resumesBuild && classifyBuildScope(prompt) === "campaign");
    if (campaignRequested) {
      if (!isCampaignConnectionReady(connection)) {
        controller.abort();
        active = undefined;
        setState({
          error:
            "Connect the OpenAI API or DeepSeek through OpenRouter to build or revise a multi-level game.",
        });
        return;
      }

      const runId = crypto.randomUUID();
      const current = () =>
        !signal.aborted &&
        active === controller &&
        !getState().readOnly &&
        getState().project.id === project.id;
      const notify = (kind: AuthoringActivity["kind"], message: string) => {
        if (!current()) return;
        setState((state) => ({
          authoringActivity: [
            ...state.authoringActivity,
            {
              id: crypto.randomUUID(),
              runId,
              projectId: project.id,
              revision: state.project.revision,
              kind,
              message,
              at: Date.now(),
            },
          ].slice(-24),
        }));
      };
      const history = [...preservedUiState.history, before].slice(
        -HISTORY_LIMIT,
      );
      const commit = async (request: {
        project: Project;
        expectedRevision: number;
        operationId: string;
        signal: AbortSignal;
      }) => {
        const previous = getState().project;
        if (
          !current() ||
          previous.revision !== request.expectedRevision ||
          request.project.id !== previous.id ||
          request.project.revision <= previous.revision ||
          !activateWriter(previous.id)
        )
          return false;
        const isCurrent = () =>
          current() &&
          !request.signal.aborted &&
          getState().project === previous;
        const next = projectSchema.parse(request.project);
        const draft = { project: next, history, future: [] };
        const saved = await withDraftWriteLock(next.id, () =>
          persistLocalBuildCheckpoint(
            baseline ?? before,
            draft,
            request.signal,
            isCurrent,
          ),
        );
        if (!saved || !isCurrent()) return false;
        baseline = next;
        setState((state) => ({
          project: next,
          phase: "editing",
          history,
          future: [],
          saved: true,
          recovered: next,
          drafts: [next, ...state.drafts.filter(({ id }) => id !== next.id)],
          draftHistory: { ...state.draftHistory, [next.id]: draft },
        }));
        return true;
      };
      setState({
        project,
        phase: initial && !resumingCampaign ? "descending" : "editing",
        building: true,
        campaignResumeRun: resumingCampaign ? runId : undefined,
        error: "",
        notice: "",
        generationErrorCode: undefined,
        saved: resumingCampaign,
        ...(resumingCampaign
          ? {}
          : {
              selected: stateBeforeRun.playing
                ? undefined
                : activeCampaignEditView(stateBeforeRun)?.sharedSourceId,
            }),
        generationRecovery: undefined,
        stoppedAttempt: undefined,
        authoringActivity: [],
        ...(initial &&
          !resumingCampaign && {
            playing: false,
            won: false,
            lost: false,
            score: [],
            gameScore: 0,
          }),
      });
      notify(
        "planning",
        resumingCampaign
          ? "Checking saved levels…"
          : campaignPlan
            ? "Preparing the selected level or shared model."
            : "Planning the levels, objectives, and shared models.",
      );
      let rollbackOnFailure = false;
      try {
        const client = await import("./campaign-client");
        const input = {
          project,
          prompt,
          connection: {
            provider:
              connection.provider === "free"
                ? ("free" as const)
                : connection.provider === "openai"
                  ? ("openai" as const)
                  : ("openrouter" as const),
            model: connection.provider === "free" ? "" : connection.model,
            key: connection.provider === "free" ? "" : connection.key,
          },
          signal,
          getProject: () => getState().project,
          commit,
          stageCommitted: (event: { label: string }) => {
            notify("applied", `${event.label} is verified and playable.`);
            if (resumingCampaign) return;
            const campaign = getState().project.campaign;
            const next = campaign?.manifest.levels.find(
              ({ id }) =>
                id !== campaign.manifest.startLevelId &&
                !campaign.levels.some((level) => level.id === id),
            );
            if (next) notify("constructing", `Building ${next.label}.`);
          },
        };
        const result = resumingCampaign
          ? await client.resumeCampaignFromProject({
              ...input,
              stageRequested: ({ label }) =>
                notify("constructing", `Building ${label}`),
            })
          : campaignPlan
            ? await client.editCampaignFromPrompt({
                ...input,
                scope: connection.campaignScope ?? {
                  kind: "level",
                  id: campaignPlan.startLevelId,
                },
                selectedEntity: selected,
                expectedRevision: project.revision,
              })
            : await client.createCampaignFromPrompt(input);
        if (!current()) return;
        const latest = getState().project;
        const succeeded =
          result.status === "complete" || result.status === "committed";
        // The free allowance that stopped a stage request, if one did.
        const freeAccess =
          !succeeded && "freeAccess" in result ? result.freeAccess : undefined;
        if (succeeded)
          notify(
            "completed",
            campaignPlan && !resumingCampaign
              ? "The campaign edit passed verification."
              : "The full campaign passed verification.",
          );
        else if (freeAccess) {
          rollbackOnFailure =
            !resumingCampaign &&
            result.status !== "partial" &&
            latest.revision === before.revision;
          const message =
            result.status === "partial"
              ? `${freeAccess.message} Your verified levels are playable.`
              : freeAccess.message;
          notify("failed", message);
          setState({ error: message, generationErrorCode: freeAccess.code });
        } else if (resumingCampaign && "failure" in result) {
          const reason = result.failure?.reason;
          const detail =
            reason === "active-run"
              ? "A previous campaign build may still be active. Stop it in its original tab or wait a few minutes, then select Build remaining levels again."
              : reason === "admission"
                ? "The remaining levels could not start. Check your OpenRouter connection and try again."
                : reason === "budget" || reason === "deadline"
                  ? "This build ran out of time or model calls."
                  : reason === "inference"
                    ? "The model request ended before the next level was ready."
                    : "The remaining levels could not be verified.";
          const message = `${detail} Your verified levels are playable.`;
          notify("failed", message);
          setState({ error: message });
        } else if (result.status === "partial")
          notify(
            "applied",
            "Campaign partial. Your verified levels are playable.",
          );
        else {
          rollbackOnFailure =
            !resumingCampaign && latest.revision === before.revision;
          notify("failed", "The campaign change could not be verified.");
          setState({
            error:
              "The campaign change could not be verified. Your last saved levels are safe.",
          });
        }
        if (latest.revision > before.revision) {
          if (journal?.isCurrent() && journal.promoteVerified)
            await journal.promoteVerified(latest, signal).catch(() => {});
          return { projectId: latest.id, revision: latest.revision };
        }
      } catch (error) {
        if (current()) {
          rollbackOnFailure =
            !resumingCampaign &&
            getState().project.revision === before.revision;
          const freeCode =
            error instanceof Error &&
            "code" in error &&
            (error.code === "FREE_LIMIT_REACHED" ||
              error.code === "FREE_POOL_AT_CAPACITY" ||
              error.code === "FREE_PROVIDER_UNAVAILABLE")
              ? error.code
              : undefined;
          const message =
            error instanceof EditorUpdateRequiredError || freeCode
              ? (error as Error).message
              : "The campaign build was interrupted. Your last saved levels are safe.";
          if (resumingCampaign) notify("failed", message);
          setState({
            error: message,
            ...(freeCode ? { generationErrorCode: freeCode } : {}),
          });
        }
      } finally {
        if (
          current() ||
          (resumingCampaign &&
            active === controller &&
            getState().project.id === project.id)
        ) {
          if (
            rollbackOnFailure &&
            getState().project.revision === before.revision
          ) {
            const rollbackView = activeCampaignEditView({
              ...getState(),
              project: before,
              playing: preservedUiState.playing,
            });
            const rollbackEntities =
              rollbackView?.project.entities ?? before.entities;
            const rollbackSelected = preservedUiState.playing
              ? undefined
              : (rollbackView?.sharedSourceId ??
                (preservedUiState.selected &&
                rollbackEntities.some(
                  (entity) => entity.id === preservedUiState.selected,
                )
                  ? preservedUiState.selected
                  : undefined));
            const rollbackPhase =
              preservedUiState.phase === "descending"
                ? initial
                  ? "landing"
                  : "editing"
                : preservedUiState.phase;
            setState({
              project: before,
              phase: rollbackPhase,
              building: false,
              saved: stateBeforeRun.saved,
              campaignResumeRun: undefined,
              selected: rollbackSelected,
              playing: preservedUiState.playing,
              score: preservedUiState.score,
              won: preservedUiState.won,
              lost: preservedUiState.lost,
              gameScore: preservedUiState.gameScore,
              ruleRestartCount: preservedUiState.ruleRestartCount,
              reset: preservedUiState.reset,
              history: preservedUiState.history,
              future: preservedUiState.future,
            });
          } else {
            setState({
              building: false,
              phase: "editing",
              campaignResumeRun: undefined,
            });
          }
        }
        if (active === controller) active = undefined;
      }
      return;
    }
    const experienceToken = beginExperience(project.id, submittedAt);
    activeExperience = { projectId: project.id, token: experienceToken };
    let experienceFinished = false;
    const finishRunExperience = (outcome: ExperienceOutcome) => {
      if (experienceFinished) return;
      experienceFinished = true;
      finishExperience(project.id, experienceToken, outcome);
      if (activeExperience?.token === experienceToken)
        activeExperience = undefined;
    };
    const settleWithoutRenderer = () => {
      // Without a renderer there is no transition callback. Settle before the
      // completed run aborts its controller during cleanup.
      if (
        initial &&
        !signal.aborted &&
        !parcelTransitionController.hasRenderer &&
        getState().project.id === project.id &&
        getState().phase === "descending"
      )
        setState({ phase: "editing" });
    };
    const runId = crypto.randomUUID();
    const diagnosticProvider =
      connection.provider === "chatgpt-hosted"
        ? "chatgpt"
        : connection.provider === "openai" ||
            connection.provider === "openrouter" ||
            connection.provider === "gateway" ||
            connection.provider === "free"
          ? connection.provider
          : "free";
    const diagnostic = beginClientGenerationDiagnostic({
      runId,
      projectId: project.id,
      provider: diagnosticProvider,
      quality: connection.quality,
      reasoningEffort:
        connection.effort === "low" ||
        connection.effort === "medium" ||
        connection.effort === "high"
          ? connection.effort
          : undefined,
      serviceTier: connection.provider === "free" ? undefined : "default",
      renderer: connection.renderer,
      capabilities:
        typeof navigator === "undefined"
          ? undefined
          : {
              touch: navigator.maxTouchPoints > 0,
              coarsePointer:
                typeof window !== "undefined" &&
                window.matchMedia?.("(pointer: coarse)").matches === true,
              online: navigator.onLine !== false,
            },
      initialRevision: project.revision,
    });
    let activityThrottle: ReturnType<typeof createAuthoringActivityThrottle>;
    // A validated update ends the wait before its chat message is published.
    const endInitialWait = () => {
      if (getState().initialAuthoringWait?.runId === runId)
        setState({ initialAuthoringWait: undefined });
    };
    const publishActivity = (
      kind: AuthoringActivityKind,
      message: string,
      revision = getState().project.revision,
      entity?: { id: string },
      isCurrent?: () => boolean,
    ) => {
      const event: AuthoringActivityDraft = {
        runId,
        projectId: project.id,
        revision,
        kind,
        message,
      };
      activityThrottle.publish(
        entity ? withAuthoringActivityEntity(event, entity) : event,
        isCurrent,
      );
    };
    activityThrottle = createAuthoringActivityThrottle((event) => {
      if (signal.aborted || active !== controller) return;
      setState((state) => {
        if (
          signal.aborted ||
          active !== controller ||
          activeAuthoringRun?.controller !== controller ||
          activeAuthoringRun.runId !== runId ||
          state.project.id !== project.id
        )
          return state;
        const activity: AuthoringActivity = {
          id: crypto.randomUUID(),
          runId: event.runId,
          projectId: event.projectId,
          revision: Number.isInteger(event.revision)
            ? event.revision
            : state.project.revision,
          kind: event.kind,
          message: event.message,
          at: Date.now(),
        };
        const entity = authoringActivityEntity(event, state.project);
        return {
          ...state,
          authoringActivity: appendAuthoringActivity(
            state.authoringActivity,
            entity ? withAuthoringActivityEntity(activity, entity) : activity,
          ),
        };
      });
    });
    const authoringDraws = connection.groundedAuthoringProgress
      ? beginAuthoringDraws(project.id, (draw) => {
          const isCurrent = () => {
            const current = getState().project;
            return (
              current.id === project.id &&
              current.entities.some((entity) => entity === draw.entity)
            );
          };
          const label = authoringEntityLabel(draw.entity.label);
          const message =
            draw.change === "reservation"
              ? `${label} began to glow in the preview.`
              : draw.change === "edit"
                ? `Changes to ${label} appeared in the preview.`
                : draw.appearance === "forming"
                  ? `${label} began to take shape in the preview.`
                  : `The new shape for ${label} appeared in the preview.`;
          publishActivity(
            "applied",
            message,
            draw.revision,
            draw.entity,
            isCurrent,
          );
        })
      : undefined;
    let manuallyAccepted: SavedGeneration | undefined;
    // Defined below with the stream state it reads; Stop can call it at any time.
    let keepFinished: NonNullable<
      typeof activeAuthoringRun
    >["keepFinished"] = () => undefined;
    activeAuthoringRun = {
      controller,
      runId,
      projectId: project.id,
      diagnostic,
      recovery: preservedUiState,
      initialRevision: before.revision,
      prompt,
      selected,
      ...(continuesKeptDraft && { keptRecovery }),
      keepFinished: (message) => keepFinished(message),
      publish: publishActivity,
      keepVersion(accepted) {
        manuallyAccepted = {
          projectId: accepted.id,
          revision: accepted.revision,
        };
      },
      clear() {
        authoringDraws?.clear();
        activityThrottle.clear();
        endInitialWait();
      },
    };
    void removePersistedInterruptedReviewContinuation(project.id);
    setState({
      project,
      ...(priorBuildHistory &&
        priorBuildHistory !== storedBuildHistory && {
          draftHistory: {
            ...getState().draftHistory,
            [before.id]: priorBuildHistory,
          },
        }),
      phase: initial ? "descending" : "editing",
      awaitingCheckedBuild:
        checkpointsRequested && (initial || resumedPlan?.intent === "game"),
      ...(initial ? { score: [], won: false, selected: undefined } : {}),
      building: true,
      error: "",
      generationErrorCode: undefined,
      generationRecovery: undefined,
      reviewContinuation: undefined,
      interruptedReviewContinuation: undefined,
      notice: "",
      saved: false,
      authoringActivity: [],
      initialAuthoringWait: { runId, startedAt: performance.now() },
      failedAuthoringAttempt: undefined,
      stoppedAttempt: undefined,
    });
    publishActivity("waiting", "Waiting for a response…", project.revision);
    let cursor: Cursor = {
      runId,
      sequence: 0,
      seen: new Set(),
    };
    let durableRun: GenerationRun | undefined;
    let failureFeedback: GenerationFeedback | undefined;
    let sceneFailure: SceneFailureDetails | undefined;
    const journalCurrent = () =>
      !signal.aborted &&
      active === controller &&
      (!journal || journal.isCurrent());
    const cancelDurable = () => {
      if (durableRun?.state === "running")
        void cancelCloudGenerationRun(durableRun.id).catch(() => undefined);
    };
    signal.addEventListener("abort", cancelDurable, { once: true });
    const recordClientAbort = () =>
      diagnostic.terminal({
        reason: "client-abort",
        abortSource: "client",
        failureCode: "cancelled",
      });
    signal.addEventListener("abort", recordClientAbort, { once: true });
    let lastAppliedCommand: Command["type"] | undefined;
    const buildPlan: { current?: AuthoringPlan } = {};
    const completionPlan = () =>
      reconcileAuthoringPlan({
        prior: before.authoring?.plan ?? resumedPlan,
        proposed: buildPlan.current,
        scope:
          editScope.kind === "selected"
            ? { ...editScope, protectedEntityIds: editScope.sharedGeometryIds }
            : { kind: editScope.redesign ? "redesign" : "project" },
        existingEntityIds: before.entities.map(({ id }) => id),
      });
    const plannedGameplay = () =>
      completionPlan()?.requirements.find(
        (entry) =>
          entry.kind === "gameplay" &&
          (entry.verification !== undefined || entry.playtest !== undefined),
      );
    let committedPlaytest: AuthoringPlaytestInput | undefined;
    let committedVerification: GameVerificationPlan | undefined;
    const gameplayPlans = () => {
      const planned = plannedGameplay();
      const declared =
        planned?.kind === "gameplay" ? planned.verification : undefined;
      return sceneGameplayVerificationPlans(getState().project, [
        declared,
        JSON.stringify(committedVerification) === JSON.stringify(declared)
          ? undefined
          : committedVerification,
      ]);
    };
    type GameplayWitness = import("./game-verification-worker").GameplayWitness;
    let measuredProject: Project | undefined;
    const measuredGameplay = new Map<
      string,
      Promise<GameplayWitness | undefined>
    >();
    const verifyGameplayAt = (
      candidate: Project,
      plan: GameVerificationPlan,
    ) => {
      if (measuredProject !== candidate) {
        measuredProject = candidate;
        measuredGameplay.clear();
      }
      const key = JSON.stringify(plan);
      const previous = measuredGameplay.get(key);
      if (previous) return previous;
      const result = import("./game-verification-browser")
        .then(({ verifyGameInBackground }) =>
          verifyGameInBackground(
            candidate,
            plan,
            extendedReviewSignal ?? signal,
          ),
        )
        .catch(() => undefined);
      measuredGameplay.set(key, result);
      return result;
    };
    let authoredRules = false;
    let completedStepIds = resumedBuild?.completedStepIds ?? [];
    const holdsBuildCheckpoint = () =>
      resumedBuild !== undefined || completedStepIds.length > 0;
    let streamEnded = false;
    let streamErrorRecord = false;
    let streamFailure: GenerationStreamFailureReason | undefined;
    let observationLimit = false;
    let parserFailure = false;
    let applyFailure = false;
    let journalFailure = false;
    let providerRejected = false;
    // The request never reached Orbsie (offline or a dropped connection).
    let requestUnreachable = false;
    let providerTimeout = false;
    let providerFinishReason:
      | "stop"
      | "length"
      | "tool_calls"
      | "content_filter"
      | "error"
      | "other"
      | undefined;
    let authoringRunId: string | undefined;
    let remainingReviewCalls = AUTHORING_RUN_REVIEW_SLOTS;
    let compactionAttempts = 0;
    let catalogLookupAttempts = 0;
    let standardPlanRepaired = false;
    let continuationPaused = false;
    // Commands the server skipped in this run. The server's summary before
    // commit_revision replaces this with the skips nothing later resolved.
    let skippedAddOns: UnresolvedSceneCommand[] = [];
    // Every completion path reports the skipped add-ons with this line.
    const notAppliedLine = () =>
      skippedAddOns.length
        ? `Not applied: ${new Intl.ListFormat("en").format([...new Set(skippedAddOns.map(rejectedSceneCommandCopy))].slice(0, 3))}. Everything else is saved; ask Orbsie again to add what’s missing.`
        : undefined;
    const withNotApplied = (copy: string) => {
      const line = notAppliedLine();
      return line ? `${copy} ${line}` : copy;
    };
    let skipsSummarized = false;
    let authoringRunExpiresAt: number | undefined;
    let extendedReviewSignal: AbortSignal | undefined;
    const requestedExtendedReview =
      isExtendedAuthoringProvider(connection.provider) &&
      connection.authoringReviewProfile === "extended";
    let reviewImageSupported = false;
    let lastReviewScope: AuthoringReviewResult["scope"] | undefined;
    let reviewStarted = false;
    let reviewRequestFailed = false;
    // The review phase threw after the stream committed, and its HTTP status.
    let reviewPhaseFailed = false;
    let reviewFailureStatus: number | undefined;
    let reviewIncomplete = false;
    let backgroundReviewStatus: "active" | "ready" | undefined;
    let reviewPartial = false;
    let reviewKeptPrevious = false;
    let reviewRemainingIssue: string | undefined;
    let reviewContinuationRevision: number | undefined;
    const writerCurrent = () =>
      !getState().readOnly && activateWriter(project.id);
    keepFinished = (message) => {
      // Only an uncommitted, unscoped turn keeps partial work: commits and
      // build checkpoints already own recovery, and a selected-object edit
      // stays atomic. A journaled turn keeps only acknowledged operations,
      // which are the only ones ever applied to the scene.
      if (
        baseline !== before ||
        holdsBuildCheckpoint() ||
        reviewStarted ||
        lastAppliedCommand === "commit_revision" ||
        editScope.kind === "selected" ||
        (journal !== undefined &&
          (durableRun?.id !== cursor.runId ||
            durableRun.sequence !== cursor.sequence))
      )
        return;
      // A signed-in run keeps objects only on top of the account save its
      // journal started from, so the next run can continue from that save.
      const cloud =
        journal && durableRun?.cloudBaselineCurrent
          ? journal.checkpointBase?.(durableRun)
          : undefined;
      if (journal && !cloud) return;
      const working = getState().project;
      if (working.id !== project.id) return;
      const kept = keepFinishedWork(working, before, message);
      return (
        kept && {
          ...kept,
          history: undoBaseline,
          // A prompt that already continues a build is not wrapped again.
          continuation:
            continuesKeptDraft ||
            splitKeptDraftContinuation(prompt).continuation
              ? prompt.trim()
              : keptDraftContinuation(prompt.trim()),
          ...(cloud && durableRun
            ? { cloudBase: { runId: durableRun.id, ...cloud } }
            : {}),
        }
      );
    };
    const noteSceneCommandRejection = (
      error: unknown,
      input: unknown,
      modelingFailure?: BrowserModelFailure,
    ) => {
      if (
        reviewStarted ||
        !(
          error instanceof SceneApplicationError ||
          error instanceof ZodError ||
          error instanceof AuthoringEditScopeError ||
          modelingFailure
        )
      )
        return;
      const details = generationDiagnostic(
        error instanceof AuthoringEditScopeError
          ? new SceneProtocolError(null, {
              protocolSubreason: "edit-scope-rejected",
            })
          : error,
        cursor.sequence + 1,
      ) ?? {
        code: "INVALID_SCENE_PROTOCOL",
        diagnostic: { operation: cursor.sequence + 1, issues: [] },
      };
      const rejection = {
        error: "Scene rejected.",
        ...details,
        diagnostic: {
          ...details.diagnostic,
          commandType:
            input && typeof input === "object" && "type" in input
              ? input.type
              : undefined,
          modelingFailure,
        },
      };
      sceneFailure = sceneFailureDetailsForRecord(rejection);
      failureFeedback = generationFeedbackForFailure(project.id, rejection);
    };
    const apply = async (
      input: unknown,
      previewOnly = false,
      preparation?: PendingAuthoringGeometry,
      operationSignal = signal,
    ) => {
      operationSignal.throwIfAborted();
      if (signal.aborted || active !== controller || !writerCurrent())
        return false;
      let s = getState();
      let modelCommand: ModelCommand;
      try {
        const lookup = resolveEditorCatalogForCommands(
          [input],
          operationSignal,
        );
        if (lookup) {
          const start = s.project;
          await lookup;
          operationSignal.throwIfAborted();
          if (signal.aborted || active !== controller || !writerCurrent())
            return false;
          s = getState();
          if (s.project !== start) return false;
        }
        modelCommand = enforceAssetPolicy(
          s.project,
          parseModelCommandForProcessing(
            input,
            false,
            browserModeling,
            s.project,
            connection.provider !== "chatgpt-hosted",
          ),
          assetPolicy,
          editScope,
        );
        assertAuthoringEditCommand(editScope, s.project, modelCommand);
        assertModelingCommand(modelCommand, false, browserModeling);
      } catch (error) {
        if (!(error instanceof EditorCatalogLookupError)) applyFailure = true;
        noteSceneCommandRejection(error, input);
        throw error;
      }
      let command: Command;
      if (modelCommand.type === "reserve_entity" && !authoringDraws)
        publishActivity(
          "constructing",
          `Building ${authoringEntityLabel(modelCommand.entity.label)}…`,
          s.project.revision,
        );
      if (
        modelCommand.type === "set_geometry" &&
        modelCommand.geometry.kind === "generated"
      ) {
        const entityId = modelCommand.id;
        const entity = s.project.entities.find(({ id }) => id === entityId);
        if (!preparation) {
          endInitialWait();
          publishActivity(
            "preparing",
            `Preparing ${authoringEntityLabel(entity?.label)} geometry…`,
            s.project.revision,
          );
        }
        const job = modelCommand.geometry.job;
        if (!("backend" in job))
          throw Error(
            "This modeling job is unsupported. Request a browser-manifold recipe instead.",
          );
        try {
          const geometry = await (preparation ??
            bakeAuthoringGeometry(
              modelCommand.geometry,
              entity?.color,
              operationSignal,
            ));
          operationSignal.throwIfAborted();
          command = commandSchema.parse({ ...modelCommand, geometry });
        } catch (error) {
          applyFailure = true;
          if (journalCurrent()) {
            const geometryRejected =
              error instanceof Error &&
              error.message.startsWith("[browser-modeling-kernel]");
            const protocolSubreason =
              error instanceof BrowserModelAssetSizeBudgetError
                ? "generated-asset-size-budget"
                : geometryRejected
                  ? "model-geometry-rejected"
                  : undefined;
            const modelingFailure: BrowserModelFailure =
              error instanceof BrowserModelAssetSizeBudgetError
                ? { stage: "asset-bake", code: "size-budget" }
                : geometryRejected
                  ? { stage: "manifold-worker", code: "geometry" }
                  : error instanceof BrowserModelBuildError
                    ? error.failure
                    : error instanceof ZodError
                      ? { stage: "command-schema", code: "validation" }
                      : (browserModelWorkerFailure(error) ?? {
                          stage: "model-preparation",
                          code: "unknown",
                        });
            noteSceneCommandRejection(
              protocolSubreason
                ? new SceneProtocolError(null, { protocolSubreason })
                : error,
              input,
              modelingFailure,
            );
            const feedback = modelingFeedbackForFailure({
              projectId: project.id,
              entityId,
              backend: job.backend,
              ...(job.backend === "browser-manifold"
                ? { recipe: job.recipe }
                : {}),
              error,
            });
            setState({ modelingFeedback: feedback });
          }
          throw error;
        }
        if (!journalCurrent() || !writerCurrent()) return false;
        s = getState();
      } else command = commandSchema.parse(modelCommand);
      if (
        command.type === "commit_revision" &&
        completionPlan() &&
        !reviewStarted
      )
        command = {
          ...command,
          message: "Scene updated. Checking the build requirements.",
        };
      diagnostic.noteCommand(command.type);
      const envelope = {
        version: 1 as const,
        projectId: s.project.id,
        runId: cursor.runId,
        sequence: cursor.sequence + 1,
        operationId: crypto.randomUUID(),
        baseRevision: s.project.revision,
        command,
      };
      let result: ReturnType<typeof applyOperation>;
      try {
        assertAuthoringEditCommand(editScope, s.project, modelCommand);
        result = applyOperation(s.project, envelope, cursor);
        assertAuthoringEditResult(editScope, result.project, {
          final: command.type === "commit_revision",
        });
      } catch (error) {
        // A parsed command can still fail against the current scene (for
        // example, a setter targeting an object that no longer exists). Keep
        // that semantic validation failure distinct from a broken stream.
        applyFailure = true;
        noteSceneCommandRejection(
          error,
          input,
          command.type === "set_geometry" &&
            command.geometry.kind === "generated"
            ? { stage: "scene-application", code: "validation" }
            : undefined,
        );
        throw error;
      }
      endInitialWait();
      if (!previewOnly && journal && durableRun) {
        try {
          if (!journalCurrent()) return false;
          if (
            command.type === "set_geometry" &&
            command.geometry.kind === "generated" &&
            (!(await uploadCloudGeneratedModels(
              result.project,
              journalCurrent,
              journal.accountId
                ? { accountId: journal.accountId, signal }
                : undefined,
            )) ||
              !journalCurrent())
          )
            return false;
          const acknowledged = await appendCloudGenerationOperation(
            envelope,
            signal,
          );
          if (!journalCurrent()) return false;
          if (
            JSON.stringify(acknowledged.checkpoint) !==
            JSON.stringify(projectSchema.parse(result.project))
          )
            throw Error(
              "The cloud checkpoint differs from this update. Recover it before continuing.",
            );
          durableRun = acknowledged;
        } catch (error) {
          journalFailure = true;
          streamFailure = "completion-record-failure";
          throw error;
        }
      }
      if (
        command.type === "set_game" ||
        command.type === "patch_game_module" ||
        command.type === "set_grid_spawn"
      )
        authoredRules = true;
      if (command.type === "commit_revision") {
        committedPlaytest = command.playtest ?? committedPlaytest;
        committedVerification = command.verification ?? committedVerification;
        if (!previewOnly) {
          // A recoverable core carries its design before optional review or playback.
          // Journal acknowledgement still uses the canonical command-only scene.
          const plan = completionPlan();
          if (plan && !journal)
            result.project = { ...result.project, authoring: { plan } };
          if (!holdsBuildCheckpoint())
            baseline = committed(result.project, baseline);
        }
      }
      cursor = result.cursor;
      lastAppliedCommand = command.type;
      if (command.type === "commit_revision")
        diagnostic.commit(result.project.revision);
      const updatedId =
        command.type === "reserve_entity"
          ? command.entity.id
          : command.type === "align_anchors"
            ? command.source.id
            : command.type === "duplicate_entity" ||
                command.type === "make_instance_unique" ||
                command.type === "set_geometry" ||
                command.type === "set_catalog_part" ||
                command.type === "set_label" ||
                command.type === "set_material" ||
                command.type === "set_surface" ||
                command.type === "set_surface_decal" ||
                command.type === "set_transform" ||
                command.type === "set_behavior"
              ? command.id
              : undefined;
      const updatedEntity = updatedId
        ? result.project.entities.find((entity) => entity.id === updatedId)
        : undefined;
      if (updatedEntity)
        noteSceneUpdate(project.id, updatedEntity, experienceToken);
      if (command.type === "build_grid_layout") {
        for (const entity of result.project.entities) {
          if (entity.parentId !== command.id) continue;
          noteSceneUpdate(project.id, entity, experienceToken);
          authoringDraws?.expect(entity, result.project.revision, "geometry");
        }
      }
      if (
        command.type === "build_level_layout" ||
        command.type === "revise_level_zone"
      ) {
        const previous = new Map(
          s.project.entities.map((entity) => [entity.id, entity]),
        );
        for (const entity of result.project.entities) {
          if (previous.get(entity.id) !== entity) {
            noteSceneUpdate(project.id, entity, experienceToken);
            authoringDraws?.forget(entity.id);
            authoringDraws?.expect(entity, result.project.revision, "geometry");
          }
          previous.delete(entity.id);
        }
        for (const id of previous.keys()) authoringDraws?.forget(id);
      }
      const linkedUpdates =
        command.type === "set_geometry" || command.type === "set_material"
          ? result.project.entities.filter(
              (entity) => entity.geometrySourceId === command.id,
            )
          : [];
      for (const entity of linkedUpdates) {
        noteSceneUpdate(project.id, entity, experienceToken);
        authoringDraws?.forget(entity.id);
        authoringDraws?.expect(entity, result.project.revision, "edit");
      }
      if (command.type === "remove_entity") {
        authoringDraws?.forget(command.id);
        for (const entity of s.project.entities)
          if (
            entity.geometry?.kind === "decal" &&
            entity.geometry.targetId === command.id
          )
            authoringDraws?.forget(entity.id);
      }
      if (updatedId && authoringDraws) {
        authoringDraws.forget(updatedId);
        if (
          updatedEntity &&
          (command.type === "reserve_entity" ||
            command.type === "duplicate_entity" ||
            command.type === "set_geometry" ||
            command.type === "set_catalog_part" ||
            command.type === "set_transform" ||
            command.type === "align_anchors" ||
            command.type === "set_material" ||
            command.type === "set_surface" ||
            command.type === "set_surface_decal")
        )
          authoringDraws.expect(
            updatedEntity,
            result.project.revision,
            command.type === "reserve_entity"
              ? "reservation"
              : command.type === "set_geometry"
                ? "geometry"
                : "edit",
          );
      }
      if (
        command.type === "set_group_transform" ||
        command.type === "set_parent" ||
        (command.type === "align_anchors" && !updatedEntity)
      ) {
        // Parent edits redraw stable child entities without replacing geometry.
        const movedId =
          command.type === "align_anchors" ? command.source.id : command.id;
        const groups = new Map(
          (result.project.groups ?? []).map((group) => [group.id, group]),
        );
        for (const entity of result.project.entities) {
          let parentId = entity.parentId;
          let affected = entity.id === movedId;
          for (let depth = 0; parentId && depth < 32; depth++) {
            if (parentId === movedId) {
              affected = true;
              break;
            }
            parentId = groups.get(parentId)?.parentId;
          }
          if (affected) noteSceneUpdate(project.id, entity, experienceToken);
        }
      }
      const selectedBeforeApply = getState().selected;
      retainAuthoringActivityEntities(
        s.project.entities,
        result.project.entities,
      );
      setState({
        project: result.project,
        ...(selectedBeforeApply &&
        !result.project.entities.some(({ id }) => id === selectedBeforeApply)
          ? { selected: undefined }
          : {}),
        ...(previewOnly ? { saved: false } : {}),
        ...(!previewOnly && command.type === "commit_revision"
          ? {
              // A turn that changed only the conversation adds no Undo step.
              ...(resumedBuild ||
              !changesOnlyConversation(before, result.project)
                ? { history: undoBaseline, future: [] }
                : {}),
              ...(extendedReviewSignal &&
              authoringRunId &&
              authoringRunExpiresAt
                ? {
                    interruptedReviewContinuation: {
                      projectId: project.id,
                      revision: result.project.revision,
                      expiresAt: authoringRunExpiresAt,
                      prompt,
                      priorRunId: authoringRunId,
                      selected,
                      browserModeling,
                      provider: connection.provider,
                      model: connection.model,
                      effort: connection.effort,
                      reviewImageSupported,
                      reviewProfile: "extended" as const,
                      ...(connection.durableBackgroundReview &&
                      connection.provider === "openrouter"
                        ? { backgroundConfirmation: true as const }
                        : {}),
                    },
                  }
                : {}),
            }
          : {}),
      });
      if (command.type === "reserve_entity")
        publishActivity(
          authoringDraws ? "constructing" : "applied",
          authoringDraws
            ? `Placed a seed for ${authoringEntityLabel(command.entity.label)} in the scene.`
            : `${authoringEntityLabel(command.entity.label)} is taking shape in the preview.`,
          result.project.revision,
          updatedEntity,
        );
      else if (
        command.type === "build_grid_layout" ||
        command.type === "build_level_layout"
      )
        publishActivity(
          "applied",
          `Built ${authoringEntityLabel(command.label)} in the scene.`,
          result.project.revision,
        );
      else if (command.type === "revise_level_zone")
        publishActivity(
          "applied",
          `Updated ${authoringEntityLabel(command.zone.label)} and checked its connections.`,
          result.project.revision,
        );
      else if (command.type === "duplicate_entity")
        publishActivity(
          "applied",
          `Added ${authoringEntityLabel(command.label)} as ${command.linked ? "a linked" : "an independent"} copy.`,
          result.project.revision,
          updatedEntity,
        );
      else if (command.type === "make_instance_unique")
        publishActivity(
          "applied",
          `${authoringEntityLabel(updatedEntity?.label)} can now be edited on its own.`,
          result.project.revision,
          updatedEntity,
        );
      else if (linkedUpdates.length)
        publishActivity(
          "applied",
          `Updated ${authoringEntityLabel(updatedEntity?.label)} and ${linkedUpdates.length} linked ${linkedUpdates.length === 1 ? "copy" : "copies"}.`,
          result.project.revision,
          updatedEntity,
        );
      else if (command.type === "set_geometry")
        publishActivity(
          "applied",
          authoringDraws
            ? `Updated the shape for ${authoringEntityLabel(updatedEntity?.label)} in the scene.`
            : `Previewing the shape for ${authoringEntityLabel(updatedEntity?.label)}.`,
          result.project.revision,
          updatedEntity,
        );
      else if (command.type === "commit_revision")
        publishActivity(
          "applied",
          "Adding the finishing touches…",
          result.project.revision,
        );
      else if (updatedEntity)
        publishActivity(
          "applied",
          authoringDraws
            ? `Updated ${authoringEntityLabel(updatedEntity.label)} in the scene.`
            : `Previewing changes to ${authoringEntityLabel(updatedEntity.label)}.`,
          result.project.revision,
          updatedEntity,
        );
      else if (
        command.type === "set_game" ||
        command.type === "patch_game_module"
      )
        publishActivity(
          "applied",
          command.type === "set_game" && !s.project.game
            ? "Setting up the game rules…"
            : "Updating the game rules…",
          result.project.revision,
        );
      else if (command.type === "set_grid_spawn")
        publishActivity(
          "applied",
          "Placing your starting point…",
          result.project.revision,
        );
      else if (command.type === "set_environment")
        publishActivity(
          "applied",
          "Updating the sky and light…",
          result.project.revision,
        );
      if (command.type === "reserve_entity")
        noteReservation(project.id, command.entity.id, experienceToken);
      if (
        !previewOnly &&
        command.type === "commit_revision" &&
        !holdsBuildCheckpoint()
      ) {
        await getState().save();
        // Records that waited for the save apply after the next frame, not
        // in the task that completes it.
        await yieldToNextFrame();
      }
      return !signal.aborted && active === controller;
    };
    const currentAt = (revision?: number) =>
      !signal.aborted &&
      active === controller &&
      getState().project.id === project.id &&
      (revision === undefined || getState().project.revision === revision) &&
      writerCurrent() &&
      journalCurrent();
    const cloudCheckpointBase = () =>
      durableRun?.id === cursor.runId &&
      durableRun.sequence === cursor.sequence &&
      durableRun.cloudBaselineCurrent
        ? journal?.checkpointBase?.(durableRun)
        : undefined;
    const savePlannedStep = async (record: unknown) => {
      const plan = completionPlan();
      if (
        !checkpointsRequested ||
        !plan ||
        lastAppliedCommand === "commit_revision" ||
        !currentAt()
      )
        return;
      const step = authoringStepRecordSchema.safeParse(record);
      if (!step.success) return;
      const snapshot = getState().project;
      const previous = baseline ?? before;
      if (editScope.kind === "selected") return;
      const candidate = prepareAuthoringCheckpoint({
        plan,
        stepId: step.data.stepId,
        completedStepIds,
        previous,
        project: snapshot,
      });
      if (!candidate) return;
      const cloud = cloudCheckpointBase();
      if (journal && !cloud) return;
      const current = () =>
        currentAt(snapshot.revision) && getState().project === snapshot;
      try {
        if (candidate.verification && candidate.project.game) {
          if (
            missingGameVerificationCoverage(
              candidate.project.game,
              candidate.verification,
              prompt,
            ).length
          )
            return;
          const outcome = await verifyGameplayAt(
            candidate.project,
            candidate.verification,
          );
          if (outcome?.status !== "passed" || !current()) return;
        } else if (candidate.playtest) {
          const { runAuthoringPlaytest } = await import("./authoring-playtest");
          const outcome = await runAuthoringPlaytest(
            candidate.project,
            candidate.playtest,
            signal,
          );
          if (
            outcome.status !== "passed" ||
            !outcome.restartVerified ||
            !current()
          )
            return;
        }
        const progress = evaluateAuthoringContract(
          plan,
          candidate.project,
          candidate.verifiedGameplayRequirementId
            ? {
                projectId: candidate.project.id,
                revision: candidate.project.revision,
                requirementId: candidate.verifiedGameplayRequirementId,
              }
            : undefined,
        );
        const history = {
          project: projectSchema.parse({
            ...candidate.project,
            authoring: { plan, progress },
          }),
          history: undoBaseline,
          future: [],
          buildResume: localBuildResumeSchema.parse({
            version: 1,
            runId,
            sequence: cursor.sequence,
            prompt: resumedBuild?.prompt ?? prompt,
            selected,
            plan,
            completedStepIds: candidate.completedStepIds,
            remainingRequirementIds: outstandingAuthoringRequirements(
              plan,
              progress,
            ).map(({ id }) => id),
            cloud,
          }),
        };
        const saved = await withDraftWriteLock(project.id, () =>
          persistLocalBuildCheckpoint(previous, history, signal, current),
        );
        if (!saved || !current()) return;
        baseline = history.project;
        completedStepIds = candidate.completedStepIds;
        setState((state) => ({
          ...(hasCheckedGameplay(history.project) && {
            checkedBuild: history.project,
          }),
          draftHistory: { ...state.draftHistory, [project.id]: history },
          drafts: [
            history.project,
            ...state.drafts.filter(({ id }) => id !== project.id),
          ],
        }));
        publishActivity(
          "applied",
          "Saving your progress so far…",
          history.project.revision,
        );
      } catch {
        // A failed optional checkpoint must not interrupt generation or replace the last durable revision.
      }
    };
    const appendAuthoringMessage = (revision: number, message: string) => {
      setState((state) => {
        if (
          state.project.id !== project.id ||
          state.project.revision !== revision ||
          state.project.messages.length >= PROJECT_MESSAGE_LIMIT
        )
          return state;
        return {
          ...state,
          project: {
            ...state.project,
            messages: [
              ...state.project.messages,
              { role: "assistant" as const, text: message },
            ],
          },
          saved: false,
        };
      });
    };
    const noteReviewCaptureFailure = (error: unknown) =>
      diagnostic.reviewCaptureFailed(
        error instanceof SceneReviewCaptureError ? error.code : "unknown",
      );
    const reviewEvidence = async (
      reviewed: Project,
      trackedAssemblyPairs?: readonly AssemblyFitPairIds[],
    ) => {
      const captureProject = getState().project;
      if (!currentAt(reviewed.revision))
        throw Error("The scene review is stale.");
      if (getState().phase === "descending") {
        // If the tab was throttled during generation, finish the landing
        // transition immediately so visual screenshot capture does not time out.
        parcelTransitionController.reset(1);
        setState({ phase: "editing" });
      }
      const evidence = await collectAuthoringReviewEvidence({
        project: reviewed,
        selected,
        trackedAssemblyPairs,
        includeImage:
          reviewImageSupported &&
          (!getState().roundProject ||
            getState().roundProject?.revision === reviewed.revision),
        renderer:
          connection.renderer === "unknown" ? undefined : connection.renderer,
        signal: extendedReviewSignal ?? signal,
        onCaptureFailure: noteReviewCaptureFailure,
      });
      if (
        !currentAt(reviewed.revision) ||
        getState().project !== captureProject
      )
        throw Error("The scene review is stale.");
      return evidence;
    };
    const requestReview = async (
      phase: "review" | "final-review",
      reviewed: Project,
      evidence: AuthoringReviewEvidence,
      feedback?: string,
      expectedRemainingCalls?: number,
    ) => {
      const reviewSignal = extendedReviewSignal ?? signal;
      reviewSignal.throwIfAborted();
      if (!authoringRunId || !currentAt(reviewed.revision))
        throw Error("The scene review is unavailable.");
      const requestProject = getState().project;
      const plans = gameplayPlans();
      if (reviewed.game && plans.length) {
        const missingCoverage = missingGameVerificationCoverage(
          reviewed.game,
          { version: 1, cases: plans.flatMap(({ cases }) => cases) },
          prompt,
        );
        for (const plan of plans) {
          const witness = await verifyGameplayAt(reviewed, plan);
          if (!currentAt(reviewed.revision))
            throw Error("The scene review is stale.");
          if (!witness) continue;
          const measurements = JSON.stringify({
            revision: witness.revision,
            digest: witness.digest,
            status: witness.status,
            missingCoverage,
            cases: plan.cases.map(({ id, checks, ...input }) => {
              const observed = witness.cases.find((result) => result.id === id);
              return {
                id,
                ...input,
                frames: observed?.frames ?? 0,
                route: observed?.route,
                checks: checks.map((check, index) => {
                  const result = observed?.checks[index];
                  return {
                    ...check,
                    observed: result?.status ?? "inconclusive",
                    ...(result?.traversal
                      ? { traversal: result.traversal }
                      : {}),
                    neutralCollected: result?.neutralCollected,
                    blocker: result?.blocker,
                  };
                }),
              };
            }),
          });
          feedback = [feedback, `GAMEPLAY SIMULATION: ${measurements}`]
            .filter(Boolean)
            .join("\n");
        }
      }
      const request = authoringReviewRequest(
        connection,
        {
          runId: authoringRunId,
          phase,
          prompt,
          project: reviewed,
          selected,
          browserModeling,
          structuralObservations: evidence.structuralObservations,
          ...(evidence.reviewImage
            ? { reviewImage: evidence.reviewImage }
            : {}),
          ...(plans.length ? { gameplayPlans: plans } : {}),
          ...(feedback ? { feedback } : {}),
        },
        runId,
      );
      reviewRequestFailed = true;
      const response = await fetch(request.url, {
        ...request.init,
        signal: reviewSignal,
      });
      if (
        !currentAt(reviewed.revision) ||
        getState().project !== requestProject
      )
        throw Error("The scene review is stale.");
      const body = await response.json().catch(() => ({}));
      if (
        !currentAt(reviewed.revision) ||
        getState().project !== requestProject
      )
        throw Error("The scene review is stale.");
      if (
        response.status === 409 &&
        extendedReviewSignal &&
        connection.durableBackgroundReview
      ) {
        if (body?.code === BACKGROUND_REVIEW_ACTIVE_CODE)
          backgroundReviewStatus = "active";
        if (body?.code === BACKGROUND_REVIEW_READY_CODE)
          backgroundReviewStatus = "ready";
      }
      if (!response.ok) {
        reviewFailureStatus = response.status;
        if (response.status === 409 && body?.code === EDITOR_UPDATE_REQUIRED)
          throw new EditorUpdateRequiredError("review");
        throw new AuthoringReviewRequestError(
          response.headers.get(REVIEW_FAILURE_KIND_HEADER),
          body?.error,
        );
      }
      await resolveEditorCatalogForCommands(body?.corrections, reviewSignal);
      reviewSignal.throwIfAborted();
      if (
        !currentAt(reviewed.revision) ||
        getState().project !== requestProject
      )
        throw Error("The scene review is stale.");
      const parsed = parseAuthoringReviewResponse(body, {
        projectId: reviewed.id,
        revision: reviewed.revision,
        phase,
        scope: evidence.reviewImage ? "visual+structural" : "structural-only",
        browserModeling,
        expectedRemainingCalls,
        entityIds: reviewed.entities.map((entity) => entity.id),
      });
      reviewRequestFailed = false;
      lastReviewScope = parsed.scope;
      return parsed;
    };
    const finishReviewedRun = async (
      message: string,
      kind: AuthoringActivityKind = "completed",
      continuationIssue?: string,
      continuationRevision?: number,
      buildResume?: LocalBuildResume,
    ): Promise<SavedGeneration | undefined> => {
      if (!currentAt(continuationRevision)) return;
      const finalizedProject = getState().project;
      const finalizedRevision = finalizedProject.revision;
      let recovery: GenerationRecovery | undefined;
      if (buildResume || holdsBuildCheckpoint()) {
        const state = getState();
        const snapshot = committed(finalizedProject, baseline);
        const prior = state.draftHistory[project.id];
        const resume = buildResume ?? matchingLocalBuildResume(prior, snapshot);
        const history = {
          project: snapshot,
          history: state.history,
          future: state.future,
          ...(resume && { buildResume: resume }),
        };
        const previous = prior?.project ?? before;
        const current = () =>
          currentAt(finalizedRevision) &&
          getState().project === finalizedProject;
        const saved = await withDraftWriteLock(project.id, () =>
          persistLocalBuildCheckpoint(previous, history, signal, current),
        );
        if (!current()) return;
        if (!saved) throw Error("The build could not be saved.");
        baseline = snapshot;
        recovery = localBuildRecovery(history, snapshot);
        setState((state) => ({
          saved: true,
          recovered: snapshot,
          draftHistory: { ...state.draftHistory, [project.id]: history },
          drafts: [
            snapshot,
            ...state.drafts.filter(({ id }) => id !== project.id),
          ],
        }));
      } else await getState().save();
      if (
        !currentAt(finalizedRevision) ||
        getState().project !== finalizedProject ||
        !getState().saved
      )
        throw Error("The reviewed scene could not be saved.");
      baseline = getState().recovered ?? finalizedProject;
      if (!backgroundReviewStatus)
        recovery ??= localBuildRecovery(
          getState().draftHistory[project.id],
          finalizedProject,
        );
      let cloudSyncFailed = false;
      const cloudSyncCopy =
        "Your world and build checks are saved on this device, but the account copy could not be updated. Save to your account to retry.";
      if (journal?.promoteVerified && baseline?.authoring?.progress) {
        try {
          await journal.promoteVerified(baseline, signal);
          if (
            !currentAt(finalizedRevision) ||
            getState().project !== finalizedProject
          )
            return;
        } catch {
          if (
            !currentAt(finalizedRevision) ||
            getState().project !== finalizedProject
          )
            return;
          // A completed prompt must not be replayed because metadata sync failed.
          cloudSyncFailed = true;
        }
      }
      const savedReview = getState().interruptedReviewContinuation;
      const pendingExtendedReview =
        reviewIncomplete &&
        savedReview?.reviewProfile === "extended" &&
        savedReview.revision === finalizedRevision &&
        savedReview.expiresAt > Date.now()
          ? savedReview
          : undefined;
      if (savedReview && !pendingExtendedReview) {
        await removePersistedInterruptedReviewContinuation(project.id);
        if (!currentAt(finalizedRevision)) return;
      }
      const finalizedCurrent = () =>
        currentAt(finalizedRevision) && getState().project === finalizedProject;
      // The run's outcome goes into the diagnostics once.
      let terminalRecorded = false;
      const recordTerminal = () => {
        if (terminalRecorded) return;
        terminalRecorded = true;
        diagnostic.terminal(
          cloudSyncFailed
            ? { reason: "completion-record-failure", failureCode: "unknown" }
            : { reason: "completed" },
        );
      };
      // Shows the finished build. It waits for nothing, so Stop can call it.
      let completed = false;
      const complete = () => {
        if (completed) return true;
        if (!finalizedCurrent()) return false;
        completed = true;
        markExperience(project.id, "generationComplete", experienceToken);
        finishRunExperience(
          kind === "failed" || cloudSyncFailed ? "error" : "success",
        );
        setState({
          reviewContinuation:
            continuationIssue !== undefined &&
            continuationRevision !== undefined
              ? {
                  projectId: project.id,
                  revision: continuationRevision,
                  issue: continuationIssue,
                }
              : undefined,
          interruptedReviewContinuation: pendingExtendedReview,
        });
        publishActivity(
          cloudSyncFailed ? "failed" : kind,
          cloudSyncFailed ? cloudSyncCopy : message,
          getState().project.revision,
        );
        const finished = baseline;
        setState({
          building: false,
          awaitingCheckedBuild: undefined,
          ...(finished &&
            (checkpointsRequested ||
              getState().checkedBuild?.id === project.id) &&
            hasCheckedGameplay(finished) && { checkedBuild: finished }),
          ...(cloudSyncFailed ? { error: cloudSyncCopy } : {}),
          notice:
            backgroundReviewStatus === "active"
              ? "Refinement is continuing in the background."
              : backgroundReviewStatus === "ready"
                ? "A finished review is ready to restore."
                : recovery
                  ? "Your draft is saved on this device."
                  : getState().ruleRestartCount !== ruleRestartsBeforeGeneration
                    ? GAME_RULES_RESTART_NOTICE
                    : "Your world is saved on this device.",
          generationRecovery: recovery,
          modelingFeedback: undefined,
        });
        recordTerminal();
        settleWithoutRenderer();
        return true;
      };
      // The save's task ends with its small `saved` commit. After the next
      // frame the outcome is recorded (its validation is the costly part),
      // and after the one after that the finished build shows, each in a
      // task of its own: neither lengthens the save's completion, and they
      // do not add up in one task. The world is saved by now, so Stop in
      // these frames shows it at once.
      const finalizing = { controller, complete };
      finalizingRun = finalizing;
      try {
        await yieldToNextFrame();
        if (!completed) {
          if (!finalizedCurrent()) return;
          recordTerminal();
          await yieldToNextFrame();
        }
      } finally {
        if (finalizingRun === finalizing) finalizingRun = undefined;
      }
      if (!complete()) return;
      return !cloudSyncFailed &&
        kind === "completed" &&
        currentAt(finalizedRevision) &&
        getState().project === finalizedProject &&
        getState().saved
        ? { projectId: finalizedProject.id, revision: finalizedRevision }
        : undefined;
    };
    let acceptedPreviewRevision: number | undefined;
    const runAuthoringReview = async () => {
      if (!reviewEnabled) return true;
      if (!authoringRunId) {
        reviewIncomplete = true;
        return false;
      }
      const accepted = committed(getState().project, baseline);
      const acceptedCursor = cursor;
      const reviewingPreview = holdsBuildCheckpoint();
      if (extendedReviewSignal && journal && !journal.promoteVerified) {
        reviewIncomplete = true;
        return false;
      }
      const stageCorrections =
        reviewingPreview ||
        !!extendedReviewSignal ||
        stageObjectCorrections(accepted, journal);
      if (getState().saved)
        setState({ reviewAvailableRevision: getState().project.revision });
      const outcome = await runAuthoringReviewWorkflow({
        project: () => committed(getState().project, baseline),
        ...(extendedReviewSignal ? { deadline: extendedReviewSignal } : {}),
        ...(extendedReviewSignal || compactionAttempts || catalogLookupAttempts
          ? { reviewSlots: remainingReviewCalls }
          : {}),
        isCurrent: currentAt,
        canReview: () => reviewingPreview || getState().saved,
        reviewingPreview,
        capture: reviewEvidence,
        onCaptureFailure: noteReviewCaptureFailure,
        request: requestReview,
        onStarted: () => {
          reviewStarted = true;
        },
        publish: (message, revision, milestone) =>
          publishActivity(
            milestone ? "review-stage" : "waiting",
            message,
            revision,
          ),
        appendFinding: (revision, issue) => {
          if (stageCorrections)
            publishActivity(
              "review-stage",
              `The review found: ${issue}`,
              revision,
            );
          else appendAuthoringMessage(revision, `The review found: ${issue}`);
        },
        appendFinalFinding: (revision, issue) =>
          appendAuthoringMessage(
            revision,
            `The final review still found: ${issue}`,
          ),
        applyCorrections: async ({ project: reviewed, result }) => {
          extendedReviewSignal?.throwIfAborted();
          assetPolicy = deriveScopedAssetPolicy(prompt, editScope, reviewed);
          const correctionRunId = crypto.randomUUID();
          if (!stageCorrections) {
            // World and game review still journal each correction segment.
            await getState().save();
            if (!currentAt(reviewed.revision) || !getState().saved)
              throw Error("The reviewed scene could not be saved.");
            if (journal) {
              try {
                durableRun = await journal.begin(
                  committed(getState().project, baseline),
                  correctionRunId,
                  journalPrompt,
                  selected,
                );
                if (!currentAt(reviewed.revision)) return undefined;
              } catch (error) {
                journalFailure = true;
                streamFailure = "completion-record-failure";
                throw error;
              }
            }
          }
          cursor = { runId: correctionRunId, sequence: 0, seen: new Set() };
          publishActivity(
            "review-stage",
            stageCorrections
              ? "Refining the preview…"
              : "Applying a targeted correction to the scene…",
            reviewed.revision,
          );
          for (const correction of result.corrections) {
            extendedReviewSignal?.throwIfAborted();
            if (
              !(await apply(
                correction,
                stageCorrections,
                undefined,
                extendedReviewSignal ?? signal,
              ))
            )
              return undefined;
          }
          return committed(getState().project, baseline);
        },
        ...(stageCorrections
          ? {
              discardCandidate: () => {
                if (reviewingPreview) cursor = acceptedCursor;
                setState({ project: accepted, saved: !reviewingPreview });
                return accepted;
              },
              acceptCandidate: async (candidate) => {
                extendedReviewSignal?.throwIfAborted();
                if (reviewingPreview) {
                  acceptedPreviewRevision = candidate.revision;
                  return;
                }
                await journal?.promoteVerified?.(
                  candidate,
                  extendedReviewSignal ?? signal,
                );
                if (!currentAt(candidate.revision))
                  throw Error("The scene review is stale.");
                await getState().save();
                if (!currentAt(candidate.revision) || !getState().saved)
                  throw Error("The reviewed scene could not be saved.");
                baseline = candidate;
              },
            }
          : {}),
      });
      reviewIncomplete = outcome.incomplete;
      reviewRemainingIssue = outcome.partialIssue;
      reviewPartial = outcome.partialIssue !== undefined;
      reviewKeptPrevious = outcome.keptPrevious === true;
      reviewContinuationRevision = outcome.revision;
      return !reviewIncomplete && !reviewPartial;
    };
    // The request and, as they finish, the kept objects survive a reload or
    // a closed tab until the build is saved (see in-flight-build.ts).
    const stopInFlight = beginInFlightBuild({
      runId,
      project,
      before,
      prompt,
      keep: () => {
        const kept = keepFinished(
          (finished) =>
            `The build was interrupted. ${keptObjectsCopy(finished)}`,
        );
        return (
          kept && {
            project: kept.project,
            finished: kept.finished,
            continuation: kept.continuation,
            ...(kept.cloudBase && { cloudBase: kept.cloudBase }),
          }
        );
      },
      active: () =>
        active === controller &&
        getState().building &&
        getState().project.id === project.id,
    });
    try {
      if (journal) {
        if (!journalCurrent()) return;
        try {
          durableRun = await journal.begin(
            project,
            cursor.runId,
            journalPrompt,
            selected,
          );
        } catch (error) {
          journalFailure = true;
          streamFailure = "completion-record-failure";
          throw error;
        }
        if (!journalCurrent()) {
          cancelDurable();
          return;
        }
      }
      {
        const reference = connection.catalogVisualReference;
        const catalogVisualReference =
          reference &&
          !resumesBuild &&
          !stateBeforeRun.project.campaign &&
          reference.projectId === stateBeforeRun.project.id &&
          reference.revision === stateBeforeRun.project.revision &&
          (stateBeforeRun.phase === "landing" ||
            (reference.projectId === project.id &&
              reference.revision === project.revision)) &&
          reference.selectedId === selected &&
          assetPolicy.requestAssetPolicy === "new-only" &&
          prompt.includes(
            `catalog asset ${reference.assetId}, SHA-256 ${reference.sha256}`,
          )
            ? {
                ...reference,
                projectId: project.id,
                revision: project.revision,
              }
            : undefined;
        const connectionVisionKey = `${connection.provider}:${connection.model}`;
        const canCaptureEditImage =
          !initial &&
          project.revision > 0 &&
          project.entities.length > 0 &&
          connection.provider !== "chatgpt-hosted" &&
          (connection.provider === "free" ||
            connection.model === "deepseek/deepseek-v4.1-flash-1017" ||
            admittedReviewImageKey === connectionVisionKey);
        const [assemblyFit, editScreenshot] = await Promise.all([
          browserModeling && connection.provider !== "chatgpt-hosted"
            ? measureAssemblyFit(project, selected, signal)
            : undefined,
          canCaptureEditImage
            ? captureSceneReview({
                projectId: project.id,
                revision: project.revision,
                timeoutMs: 1500,
                modelViews: { selectedEntityId: selected },
                renderer:
                  connection.renderer === "unknown"
                    ? undefined
                    : connection.renderer,
                signal,
              })
                .then((capture) => ({
                  projectId: capture.projectId,
                  revision: capture.revision,
                  renderer: capture.renderer,
                  width: capture.width,
                  height: capture.height,
                  image: capture.image,
                }))
                .catch(() => undefined)
            : undefined,
        ]);
        if (!currentAt(project.revision)) {
          cancelDurable();
          return;
        }
        diagnostic.phase("provider-start");
        const payload = {
          prompt,
          project: compactSceneGeometry(project),
          selected,
          localModeling: false,
          browserModeling,
          authoringReview: reviewEnabled,
          reviewImage: editScreenshot,
          catalogVisualReference,
          ...(planRequested ? { authoringPlan: true } : {}),
          ...(checkpointsRequested ? { authoringCheckpoints: true } : {}),
          ...(checkpointsRequested && resumedBuild
            ? { authoringResume: { completedStepIds } }
            : {}),
          modelingFeedback:
            getState().modelingFeedback?.projectId === project.id
              ? getState().modelingFeedback
              : undefined,
          generationFeedback: retryFeedback,
          assemblyFit,
        };
        const requestOptions = { clientRunId: runId, authoringNotes: true };
        let request = generationRequest(connection, payload, requestOptions);
        const encoder = new TextEncoder();
        if (
          catalogVisualReference &&
          typeof request.init.body === "string" &&
          encoder.encode(request.init.body).byteLength > 512 * 1024
        ) {
          request = generationRequest(
            connection,
            { ...payload, catalogVisualReference: undefined },
            requestOptions,
          );
          setState({
            notice:
              "Catalog description used because the request is too large for preview views.",
          });
        }
        if (typeof request.init.body === "string")
          diagnostic.noteInputBytes(
            encoder.encode(request.init.body).byteLength,
          );
        const requestStartedAt = Date.now();
        const response = await fetch(request.url, {
          ...request.init,
          signal,
        }).catch((error: unknown) => {
          if (!signal.aborted) requestUnreachable = true;
          throw error;
        });
        diagnostic.requestId(response.headers.get("X-Orbsie-Request-Id"));
        if (reviewEnabled) {
          authoringRunId = validatedClientRunId(
            response.headers.get(AUTHORING_RUN_HEADER),
          );
          if (authoringRunId)
            authoringRunExpiresAt =
              requestStartedAt + INTERRUPTED_REVIEW_LEDGER_TTL_MS;
          if (authoringRunId && requestedExtendedReview) {
            const deadline = Number(
              response.headers.get("X-Orbsie-Authoring-Deadline"),
            );
            const remainingMs = deadline - Date.now();
            if (
              response.headers.get("X-Orbsie-Authoring-Profile") !==
                "extended" ||
              !Number.isSafeInteger(remainingMs) ||
              remainingMs <= 0 ||
              remainingMs > INTERRUPTED_REVIEW_LEDGER_TTL_MS + 30_000
            ) {
              authoringRunId = undefined;
            } else {
              authoringRunExpiresAt = deadline;
              registerExtendedRun(controller, authoringRunId);
              remainingReviewCalls = EXTENDED_AUTHORING_RUN_REVIEW_SLOTS;
              extendedReviewSignal = AbortSignal.any([
                signal,
                AbortSignal.timeout(remainingMs),
              ]);
            }
          }
          reviewImageSupported =
            response.headers.get(REVIEW_IMAGE_HEADER) === "1";
          if (reviewImageSupported)
            admittedReviewImageKey = `${connection.provider}:${connection.model}`;
          else if (
            admittedReviewImageKey ===
            `${connection.provider}:${connection.model}`
          )
            admittedReviewImageKey = undefined;
        }
        diagnostic.phase("response-headers");
        if (!response.ok) {
          providerRejected = true;
          const body = await response.json().catch(() => ({}));
          streamFailure = "provider-error";
          failureFeedback = generationFeedbackForFailure(project.id, body);
          if (failureFeedback?.finishReason)
            providerFinishReason = failureFeedback.finishReason;
          const failureCode =
            response.status === 402 || response.status === 429
              ? "quota"
              : response.status === 401
                ? "connection-required"
                : response.status >= 500
                  ? "host-unavailable"
                  : response.status === 400
                    ? "invalid-input"
                    : "provider-rejected";
          diagnostic.terminal({
            reason: "provider-error",
            failureCode,
            httpStatus: response.status,
          });
          if (active === controller && !signal.aborted)
            setState({
              generationErrorCode: validatedGenerationErrorCode(body.code),
            });
          if (response.status === 409 && body.code === EDITOR_UPDATE_REQUIRED)
            throw new EditorUpdateRequiredError();
          throw new GenerationHttpError(
            parseGenerationHttpFailure(response.status, response.headers, body),
          );
        }
        if (signal.aborted || active !== controller) return;
        if (!response.body) {
          streamFailure = "stream-error";
          diagnostic.terminal({
            reason: "transport-error",
            failureCode: "transport",
          });
          throw Error("The provider response did not include a stream.");
        }
        const reader = response.body.getReader();
        // A quiet stream says it is still working; a silent one (no bytes,
        // not even keepalives) ends as a dropped connection.
        const watchedReader = watchStreamReader(reader, {
          onStillWorking(waitedMs) {
            if (
              signal.aborted ||
              active !== controller ||
              getState().initialAuthoringWait?.runId === runId
            )
              return;
            setState({
              initialAuthoringWait: {
                runId,
                startedAt: performance.now() - waitedMs,
              },
            });
            publishActivity("waiting", "Still working…");
          },
          onResume: endInitialWait,
        });
        const decoder = new TextDecoder();
        let pending = "";
        const classifyStreamError = (record: unknown) => {
          streamFailure =
            generationStreamFailureForRecord(record) ?? streamFailure;
          const feedback = generationFeedbackForFailure(project.id, record);
          sceneFailure = sceneFailureDetailsForRecord(record) ?? sceneFailure;
          if (feedback?.finishReason)
            providerFinishReason = feedback.finishReason;
          if (
            feedback &&
            (feedback.code === "PROVIDER_STREAM_ERROR" ||
              feedback.code === "CHATGPT_GENERATION_ERROR")
          ) {
            providerTimeout = feedback.reason === "timeout";
            streamErrorRecord = true;
          } else if (feedback) parserFailure = true;
          else streamErrorRecord = true;
        };
        const consumeRecord = async (
          record: unknown,
          preparation?: PendingAuthoringGeometry,
        ) => {
          if (
            record &&
            typeof record === "object" &&
            "type" in record &&
            record.type === "authoring_repair"
          ) {
            if (!currentAt()) return false;
            const repaired = authoringRepairNoticeSchema.safeParse(record);
            if (
              !repaired.success ||
              lastAppliedCommand === "commit_revision" ||
              (extendedReviewSignal
                ? remainingReviewCalls !== EXTENDED_AUTHORING_RUN_REVIEW_SLOTS ||
                  repaired.data.remainingReviewCalls !==
                    EXTENDED_AUTHORING_RUN_REVIEW_SLOTS - 1
                : // A standard review run spends one review slot, once, to
                  // repair a round that applied nothing (an unusable plan).
                  !authoringRunId ||
                  standardPlanRepaired ||
                  lastAppliedCommand !== undefined ||
                  repaired.data.remainingReviewCalls !==
                    remainingReviewCalls - 1)
            )
              throw Error("The build returned an invalid repair budget.");
            if (!extendedReviewSignal) standardPlanRepaired = true;
            remainingReviewCalls = repaired.data.remainingReviewCalls;
            endInitialWait();
            publishActivity(
              "waiting",
              "Fixing a build issue and keeping finished objects…",
            );
            return true;
          }
          if (
            record &&
            typeof record === "object" &&
            "type" in record &&
            (record.type === "generation_compaction" ||
              record.type === "generation_continuation_paused" ||
              record.type === "generation_catalog_lookup")
          ) {
            if (!currentAt()) return false;
            const parsed = generationContinuationNoticeSchema.safeParse(record);
            if (
              parsed.success &&
              lastAppliedCommand !== "commit_revision" &&
              !continuationPaused
            ) {
              const notice = parsed.data;
              if (
                notice.type === "generation_catalog_lookup" &&
                notice.attempt === catalogLookupAttempts + 1 &&
                !lastAppliedCommand &&
                !compactionAttempts &&
                notice.remainingReviewCalls ===
                  (authoringRunId ? remainingReviewCalls - 1 : undefined)
              ) {
                catalogLookupAttempts = notice.attempt;
                remainingReviewCalls =
                  notice.remainingReviewCalls ?? remainingReviewCalls;
                endInitialWait();
                if (notice.attempt === 1)
                  publishActivity(
                    "planning",
                    "Looking up models in the catalog…",
                  );
                return true;
              }
              if (
                notice.type === "generation_compaction" &&
                notice.attempt === compactionAttempts + 1 &&
                notice.remainingReviewCalls ===
                  (authoringRunId ? remainingReviewCalls - 1 : undefined)
              ) {
                compactionAttempts = notice.attempt;
                remainingReviewCalls =
                  notice.remainingReviewCalls ?? remainingReviewCalls;
                endInitialWait();
                publishActivity(
                  "continuing",
                  "Continuing the build from its current state…",
                );
                return true;
              }
              if (
                notice.type === "generation_continuation_paused" &&
                notice.attempts === compactionAttempts
              ) {
                continuationPaused = true;
                return true;
              }
            }
            parserFailure = true;
            throw Error("The build returned invalid continuation information.");
          }
          if (isSceneCommandRejectedRecord(record)) {
            // The server skipped one add-on and kept every accepted object.
            if (!currentAt()) return false;
            const skipped = sceneCommandRejectedRecordSchema.safeParse(record);
            if (!skipped.success || lastAppliedCommand === "commit_revision") {
              parserFailure = true;
              throw Error("The build returned an invalid skipped change.");
            }
            const what = rejectedSceneCommandCopy(skipped.data);
            skippedAddOns.push({
              commandType: skipped.data.commandType,
              ...(skipped.data.dependsOn
                ? { dependsOn: skipped.data.dependsOn }
                : {}),
            });
            endInitialWait();
            publishActivity(
              "waiting",
              `Couldn’t add ${what}; keeping everything else…`,
            );
            return true;
          }
          if (isSceneCommandSkipsRecord(record)) {
            // What is still missing at commit; a repair may have resolved
            // some of the skips reported above.
            if (!currentAt()) return false;
            const summary = sceneCommandSkipsRecordSchema.safeParse(record);
            if (
              !summary.success ||
              !skippedAddOns.length ||
              skipsSummarized ||
              lastAppliedCommand === "commit_revision"
            ) {
              parserFailure = true;
              throw Error("The build returned an invalid skipped change.");
            }
            skipsSummarized = true;
            skippedAddOns = summary.data.unresolved;
            return true;
          }
          if (isAuthoringStepRecord(record)) {
            await savePlannedStep(record);
            return currentAt();
          }
          if (isAuthoringPlanRecord(record)) {
            if (!currentAt()) return false;
            if (
              !planRequested ||
              resumedBuild ||
              buildPlan.current ||
              lastAppliedCommand
            )
              throw Error("The build plan arrived out of order.");
            const plan = compileAuthoringPlan(
              record,
              project.entities.map(({ id }) => id),
            );
            buildPlan.current = plan;
            if (checkpointsRequested)
              setState({ awaitingCheckedBuild: plan.intent === "game" });
            // Reject contradictory obligations before applying the first scene update.
            completionPlan();
            endInitialWait();
            publishActivity(
              "waiting",
              `First on the plan: ${authoringEntityLabel(plan.steps[0].summary)}`,
            );
            return true;
          }
          streamFailure =
            generationStreamFailureForRecord(record) ?? streamFailure;
          const feedback = generationFeedbackForFailure(project.id, record);
          sceneFailure = sceneFailureDetailsForRecord(record) ?? sceneFailure;
          if (feedback) failureFeedback = feedback;
          if (feedback?.finishReason)
            providerFinishReason = feedback.finishReason;
          if (
            record &&
            typeof record === "object" &&
            !Array.isArray(record) &&
            typeof (record as Record<string, unknown>).error === "string"
          )
            throw Error((record as Record<string, unknown>).error as string);
          diagnostic.phase("apply");
          try {
            return await apply(record, false, preparation);
          } catch (error) {
            if (!journalFailure)
              applyFailure =
                applyFailure ||
                error instanceof ZodError ||
                error instanceof SyntaxError;
            throw error;
          }
        };
        // Read ahead across one independent reservation. Mesh preparation can
        // overlap, while application and durable acknowledgements stay ordered.
        let staged:
          | { entityId: string; work: Promise<boolean>; reservation?: Entity }
          | undefined;
        const displayedNotes = new Set<string>();
        let readCancelled = false;
        const cancelRead = () => {
          readCancelled = true;
          void reader.cancel().catch(() => undefined);
        };
        const streamCurrent = () => {
          if (
            active === controller &&
            !signal.aborted &&
            getState().project.id === project.id &&
            !journalCurrent()
          )
            throw Error("The generation journal changed.");
          return currentAt();
        };
        const applyInOrder = (
          record: unknown,
          prior?: Promise<boolean>,
          preparation?: PendingAuthoringGeometry,
        ) => {
          const work = (async () => {
            if (prior && !(await prior)) return false;
            return streamCurrent() && consumeRecord(record, preparation);
          })();
          // Wake a pending stream read if an ordered update fails before the
          // provider sends another chunk. flushGeometry reports the original error.
          void work.then((applied) => {
            if (!applied) cancelRead();
          }, cancelRead);
          return work;
        };
        const flushGeometry = async () => {
          const work = staged?.work;
          staged = undefined;
          const applied = work ? await work : true;
          return streamCurrent() && applied;
        };
        const dispatchRecord = async (record: unknown) => {
          if (readCancelled) {
            await flushGeometry();
            return false;
          }
          if (!streamCurrent()) return false;
          if (
            continuationPaused &&
            (!record ||
              typeof record !== "object" ||
              !("error" in record) ||
              typeof record.error !== "string")
          ) {
            parserFailure = true;
            throw Error("A scene update arrived after continuation paused.");
          }
          if (
            connection.provider !== "chatgpt-hosted" &&
            applyGenerationCatalogRecord(record)
          )
            return true;
          if (isAuthoringNoteRecord(record)) {
            if (!currentAt()) return false;
            const note = authoringNoteSchema.safeParse(record);
            if (
              note.success &&
              lastAppliedCommand !== "commit_revision" &&
              displayedNotes.size < AUTHORING_NOTE_LIMIT &&
              !displayedNotes.has(note.data.message)
            ) {
              displayedNotes.add(note.data.message);
              endInitialWait();
              publishActivity("planning", note.data.message);
            }
            return true;
          }
          const scene = getState().project;
          if (staged && !staged.reservation) {
            const reservation = parallelReservationTarget(
              record,
              scene,
              assetPolicy,
            );
            if (reservation) {
              staged = {
                ...staged,
                reservation,
                work: applyInOrder(record, staged.work),
              };
              return true;
            }
          }
          const target = browserModeling
            ? parallelGeometryTarget(
                record,
                scene,
                assetPolicy,
                connection.provider !== "chatgpt-hosted",
                staged?.reservation,
              )
            : undefined;
          if (!target || staged?.entityId === target.entity.id) {
            if (!(await flushGeometry())) return false;
            return consumeRecord(record);
          }
          const prior = staged?.work;
          endInitialWait();
          publishActivity(
            "preparing",
            `Preparing ${authoringEntityLabel(target.entity.label)} geometry…`,
          );
          const preparation = bakeAuthoringGeometry(
            target.geometry,
            target.entity.color,
            signal,
            true,
          );
          // A later command can fail to bake before the earlier one completes.
          void preparation.catch(() => undefined);
          const work = applyInOrder(record, prior, preparation);
          staged = { entityId: target.entity.id, work };
          return prior ? flushGeometry() : true;
        };
        try {
          while (true) {
            let next: ReadableStreamReadResult<Uint8Array>;
            try {
              next = await watchedReader.read();
            } catch (error) {
              streamFailure = "transport-error";
              throw error;
            }
            const { done, value } = next;
            if (done) {
              if (readCancelled) {
                await flushGeometry();
                return;
              }
              streamEnded = true;
              pending += decoder.decode();
              break;
            }
            diagnostic.noteOutputBytes(value.byteLength);
            diagnostic.phase("first-byte");
            pending += decoder.decode(value, { stream: true });
            const lines = pending.split("\n");
            pending = lines.pop()!;
            if (
              pending.length > 100000 ||
              lines.some((line) => line.length > 100000)
            ) {
              observationLimit = true;
              diagnostic.terminal({
                reason: "output-limit",
                failureCode: "output-limit",
              });
              throw Error("The provider sent an oversized scene update.");
            }
            // A buffered, resumed or replayed stream delivers its records at
            // once: apply them in slices so frames and input keep up.
            let sliceStartedAt = performance.now();
            for (const line of lines) {
              if (!line.trim()) continue;
              watchedReader.record();
              if (performance.now() - sliceStartedAt >= RECORD_APPLY_SLICE_MS) {
                await yieldToNextFrame();
                sliceStartedAt = performance.now();
              }
              const recordStartedAt = performance.now();
              let record: unknown;
              try {
                record = JSON.parse(line);
              } catch (error) {
                parserFailure = true;
                diagnostic.terminal({
                  reason: "parser-failure",
                  failureCode: "parser",
                });
                throw error;
              }
              if (
                record &&
                typeof record === "object" &&
                !Array.isArray(record) &&
                typeof (record as Record<string, unknown>).error === "string"
              ) {
                classifyStreamError(record);
              }
              const dispatched = await dispatchRecord(record);
              noteRecordCost(record, recordStartedAt);
              if (!dispatched) {
                await reader.cancel().catch(() => undefined);
                return;
              }
            }
          }
          if (pending.trim()) {
            let record: unknown;
            try {
              record = JSON.parse(pending);
            } catch (error) {
              parserFailure = true;
              diagnostic.terminal({
                reason: "parser-failure",
                failureCode: "parser",
              });
              throw error;
            }
            if (
              record &&
              typeof record === "object" &&
              !Array.isArray(record) &&
              typeof (record as Record<string, unknown>).error === "string"
            ) {
              classifyStreamError(record);
            }
            if (!(await dispatchRecord(record))) return;
          }
          if (!(await flushGeometry())) return;
        } catch (error) {
          // Settle any already-started application before the failure path
          // restores the last saved scene.
          if (journalCurrent()) await staged?.work.catch(() => undefined);
          await reader.cancel().catch(() => undefined);
          throw error;
        }
        if (lastAppliedCommand !== "commit_revision") {
          streamFailure = streamFailure ?? "clean-eof-without-commit";
          diagnostic.terminal({
            reason: "clean-eof-without-commit",
            failureCode: "parser",
            finishReason: providerFinishReason,
          });
          throw Error("Generation ended before committing this turn.");
        }
      }
      if (active === controller && !signal.aborted) {
        try {
          await runAuthoringReview();
        } catch (error) {
          reviewPhaseFailed = true;
          if (!backgroundReviewStatus) throw error;
          if (!currentAt()) return manuallyAccepted;
          // A background status is not a verdict for an active local preview.
          if (baseline && getState().project.revision !== baseline.revision)
            setState({ project: baseline, saved: true });
          reviewIncomplete = true;
          return await finishReviewedRun(
            backgroundReviewStatus === "active"
              ? "Refinement is continuing in the background."
              : "A finished review is ready to restore.",
            "waiting",
          );
        }
        if (!currentAt()) return manuallyAccepted;
        const plan = completionPlan();
        const testRequirement = plannedGameplay();
        const declaredPlaytest =
          testRequirement?.kind === "gameplay"
            ? testRequirement.playtest
            : undefined;
        const verification = gameplayPlans();
        const playtest =
          declaredPlaytest ??
          (verification.length ? undefined : committedPlaytest);
        let candidate = getState().project;
        if (plan && candidate.entities.some(({ stage }) => stage !== "ready")) {
          const journalRecovery =
            durableRun?.id === cursor.runId &&
            durableRun.sequence === cursor.sequence &&
            durableRun.recoveryCheckpoint?.revision === candidate.revision
              ? durableRun.recoveryCheckpoint
              : undefined;
          const displayed = new Map(
            candidate.entities
              .filter(({ stage }) => stage === "ready")
              .map((entity) => [entity.id, entity]),
          );
          const checkpoint = committed(candidate, journalRecovery ?? baseline);
          candidate = {
            ...checkpoint,
            entities: checkpoint.entities.map(
              (entity) => displayed.get(entity.id) ?? entity,
            ),
          };
          setState({ project: candidate });
        }
        const gameplayRequired = needsGameplayVerification(
          prompt,
          before,
          candidate,
          plan?.intent === "game" ||
            (plan?.requirements.some(({ kind }) => kind === "gameplay") ??
              false),
          verification.length > 0 || playtest !== undefined,
          authoredRules,
        );
        const list = (items: string[]) =>
          new Intl.ListFormat("en").format([...new Set(items)]);
        let gameplayMessage: string | undefined;
        let gameplayPassed = false;
        if (
          gameplayRequired &&
          ((!reviewIncomplete && !reviewPartial) || checkpointsRequested)
        ) {
          gameplayMessage = candidate.game
            ? "Game scene saved. Gameplay still needs verification."
            : "Scene saved. This draft still needs gameplay rules.";
          if (candidate.game && verification.length) {
            publishActivity(
              "waiting",
              "Testing the game controls and objectives…",
            );
            const unverified = missingGameVerificationCoverage(
              candidate.game,
              { version: 1, cases: verification.flatMap(({ cases }) => cases) },
              prompt,
            );
            const verified: string[] = [];
            let allPassed = true;
            for (const suite of verification) {
              const witness = await verifyGameplayAt(candidate, suite);
              if (
                !currentAt(candidate.revision) ||
                getState().project !== candidate
              )
                return;
              allPassed &&= witness?.status === "passed";
              for (const test of suite.cases) {
                const observed = witness?.cases.find(
                  ({ id }) => id === test.id,
                );
                if (observed?.route?.status === "spawn-blocked") {
                  unverified.push("a clear starting point");
                } else if (
                  observed?.route &&
                  observed.route.status !== "passed"
                ) {
                  const targetId =
                    "gridRoute" in test
                      ? test.gridRoute.targets[observed.route.completed]
                      : undefined;
                  const target = candidate.entities.find(
                    ({ id }) => id === targetId,
                  );
                  if (target)
                    unverified.push(
                      `a route to ${authoringEntityLabel(target.label)}`,
                    );
                }
                for (const [index, check] of test.checks.entries()) {
                  const label = gameVerificationCheckLabel(check);
                  const result = observed?.checks[index];
                  if (result?.status === "passed") verified.push(label);
                  else if (
                    (check.type === "collect-after-input" &&
                      result?.neutralCollected) ||
                    (check.type === "grid-blocker" &&
                      result?.blocker?.reason === "bypass")
                  ) {
                    const entity = candidate.entities.find(
                      ({ id }) => id === check.entityId,
                    );
                    const name = entity && authoringEntityLabel(entity.label);
                    unverified.push(
                      !name
                        ? label
                        : check.type === "grid-blocker"
                          ? `${name} blocking the route`
                          : `collecting ${name} through play`,
                    );
                  } else if (check.type === "traverse" && result?.traversal) {
                    const next = check.waypoints[result.traversal.completed];
                    const entity = candidate.entities.find(
                      ({ id }) => id === next?.entityId,
                    );
                    const action =
                      next &&
                      {
                        land: "landing on",
                        ride: "riding",
                        bounce: "bouncing on",
                        touch: "reaching",
                      }[next.type];
                    unverified.push(
                      entity && action
                        ? `${action} ${authoringEntityLabel(entity.label)}`
                        : label,
                    );
                  } else unverified.push(label);
                }
              }
            }
            if (declaredPlaytest) {
              const witness = await import("./authoring-playtest")
                .then(({ runAuthoringPlaytest }) =>
                  runAuthoringPlaytest(candidate, declaredPlaytest, signal),
                )
                .catch(() => undefined);
              if (
                !currentAt(candidate.revision) ||
                getState().project !== candidate
              )
                return;
              if (witness?.status !== "passed" || !witness.restartVerified)
                unverified.push("the planned objective and restart");
            }
            gameplayPassed = allPassed && !unverified.length;
            gameplayMessage = gameplayPassed
              ? `Game saved. Verified ${list(verified)}.`
              : `Game scene saved. Still to verify ${list(unverified.length ? unverified : ["gameplay"])}.`;
          } else if (candidate.game && playtest) {
            publishActivity("waiting", "Testing the game objective…");
            const witness = await import("./authoring-playtest")
              .then(({ runAuthoringPlaytest }) =>
                runAuthoringPlaytest(candidate, playtest, signal),
              )
              .catch(() => undefined);
            if (
              !currentAt(candidate.revision) ||
              getState().project !== candidate
            )
              return;
            gameplayPassed =
              witness?.status === "passed" && witness.restartVerified;
            gameplayMessage = gameplayPassed
              ? `Game saved. The playtest reached the expected ${playtest.expected === "won" ? "win" : "loss"} and verified restart.`
              : "Game scene saved. The playtest could not verify the objective and restart.";
          }
          // Skipped game rules are reported once, with the other skips.
          if (
            candidate.game ||
            !skippedAddOns.some(({ commandType }) =>
              (gameProgramSceneCommandTypes as readonly string[]).includes(
                commandType,
              ),
            )
          )
            appendAuthoringMessage(candidate.revision, gameplayMessage);
        }
        const gameplayRequirements =
          plan?.requirements.filter(({ kind }) => kind === "gameplay") ?? [];
        const provenRequirement =
          testRequirement ??
          (gameplayRequirements.length === 1
            ? gameplayRequirements[0]
            : undefined);
        const progress =
          plan &&
          evaluateAuthoringContract(
            plan,
            candidate,
            gameplayPassed && provenRequirement
              ? {
                  projectId: candidate.id,
                  revision: candidate.revision,
                  requirementId: provenRequirement.id,
                }
              : undefined,
          );
        const remaining =
          plan && progress
            ? outstandingAuthoringRequirements(plan, progress)
            : [];
        const remainingIds = remaining.map(({ id }) => id);
        if (
          holdsBuildCheckpoint() &&
          baseline &&
          hasCheckedGameplay(baseline) &&
          gameplayRequired &&
          !gameplayPassed
        )
          throw Error("The updated gameplay did not pass verification.");
        const missingStructure = new Set(
          remaining
            .filter(({ kind }) => kind !== "gameplay" && kind !== "visual")
            .map(({ id }) => id),
        );
        const unfinishedSteps =
          plan?.steps.filter(({ requirements }) =>
            requirements.some((id) => missingStructure.has(id)),
          ) ?? [];
        const visualRequirements = remaining.flatMap((entry) =>
          entry.kind === "visual" ? [entry.summary] : [],
        );
        const pendingGameplay = remaining.flatMap((entry) =>
          entry.kind === "gameplay" ? [entry.summary] : [],
        );
        const pendingChecks = [
          ...visualRequirements,
          ...(gameplayPassed || !gameplayMessage ? pendingGameplay : []),
        ];
        const openItems = [
          ...(unfinishedSteps.length
            ? [
                `Still to complete ${list(unfinishedSteps.slice(0, 3).map(({ summary }) => `“${authoringEntityLabel(summary)}”`))}${unfinishedSteps.length > 3 ? " and other steps" : ""}.`,
              ]
            : []),
          ...(pendingChecks.length
            ? [
                `Still to verify ${list(pendingChecks.slice(0, 3).map((summary) => `“${authoringEntityLabel(summary)}”`))}${pendingChecks.length > 3 ? " and other requirements" : ""}.`,
              ]
            : []),
          ...(skippedAddOns.length ? [notAppliedLine()!] : []),
        ];
        const partialMessage = openItems.length
          ? `Scene saved. ${openItems.join(" ")}`
          : undefined;
        if (partialMessage)
          appendAuthoringMessage(candidate.revision, partialMessage);
        else if (
          progress?.status === "verified" &&
          !gameplayMessage &&
          !reviewIncomplete &&
          !reviewPartial
        )
          appendAuthoringMessage(
            candidate.revision,
            "Scene saved. The required build checks passed.",
          );
        if (plan && progress)
          setState({
            project: { ...getState().project, authoring: { plan, progress } },
          });
        let resume: LocalBuildResume | undefined;
        const cloud = cloudCheckpointBase();
        let pendingAccountSave: PendingAccountBuildSave | undefined;
        if (
          !cloud &&
          journal &&
          durableRun &&
          acceptedPreviewRevision === candidate.revision &&
          remainingIds.length
        ) {
          const cloudBase = journal.checkpointBase?.(durableRun);
          const finalized = getState().project;
          if (cloudBase)
            pendingAccountSave = await preparePendingAccountBuildSave(
              committed(finalized, baseline),
              durableRun,
              cloudBase,
            );
          if (
            !currentAt(finalized.revision) ||
            getState().project !== finalized
          )
            return;
        }
        if (
          holdsBuildCheckpoint() &&
          journal &&
          remainingIds.length &&
          !cloud &&
          !pendingAccountSave
        )
          throw Error(
            "The updated build could not be bound to its account checkpoint.",
          );
        if (
          plan &&
          remainingIds.length &&
          (checkpointsRequested || resumedBuild) &&
          (!journal || cloud || pendingAccountSave)
        ) {
          const outstanding = new Set(remainingIds);
          const done = new Set<string>();
          for (const step of plan.steps) {
            if (
              step.dependsOn.every((id) => done.has(id)) &&
              step.requirements.every((id) => !outstanding.has(id))
            )
              done.add(step.id);
          }
          const parsed = localBuildResumeSchema.safeParse({
            version: 1,
            runId: cursor.runId,
            sequence: cursor.sequence,
            prompt: resumedBuild?.prompt ?? prompt,
            selected,
            plan,
            completedStepIds: [...done],
            remainingRequirementIds: remainingIds,
            finalPartial: true,
            cloud,
            pendingAccountSave,
          });
          if (parsed.success) resume = parsed.data;
        }
        return await finishReviewedRun(
          reviewIncomplete
            ? withNotApplied("Scene saved, but review could not finish.")
            : reviewPartial
              ? reviewFindingCopy(reviewRemainingIssue!, reviewKeptPrevious)
              : partialMessage
                ? partialMessage
                : gameplayMessage
                  ? gameplayMessage
                  : reviewEnabled
                    ? lastReviewScope === "visual+structural"
                      ? "Scene verified. Changes are applied."
                      : "Scene structure verified. Changes are applied."
                    : "Generation complete. Changes are applied.",
          reviewIncomplete ||
            reviewPartial ||
            remaining.length > 0 ||
            skippedAddOns.length > 0 ||
            (gameplayRequired && !gameplayPassed)
            ? "failed"
            : "completed",
          reviewPartial ? reviewRemainingIssue : undefined,
          reviewPartial ? reviewContinuationRevision : undefined,
          resume,
        );
      }
    } catch (error) {
      const stale = !journalCurrent() || getState().project.id !== project.id;
      const correctionRejected =
        reviewStarted &&
        error instanceof Error &&
        error.message === REVIEW_CORRECTION_GEOMETRY_ERROR;
      const catalogMissing = error instanceof EditorCatalogLookupError;
      const localEditFailure =
        error instanceof AuthoringContractConflictError ||
        error instanceof AuthoringEditScopeError;
      const failureReason: GenerationStreamFailureReason | undefined =
        signal.aborted
          ? undefined
          : stale
            ? undefined
            : observationLimit
              ? "output-limit"
              : providerTimeout ||
                  (extendedReviewSignal?.aborted &&
                    extendedReviewSignal.reason?.name === "TimeoutError")
                ? "deadline"
                : (streamFailure ??
                  (providerFinishReason === "length"
                    ? "output-limit"
                    : applyFailure ||
                        localEditFailure ||
                        parserFailure ||
                        error instanceof ZodError ||
                        error instanceof SyntaxError
                      ? "parser-failure"
                      : streamEnded && lastAppliedCommand !== "commit_revision"
                        ? "clean-eof-without-commit"
                        : "stream-error"));
      // The stream committed and only the review after it failed. Nothing
      // failed in transport, so the incident names the review phase instead.
      const reviewFailure =
        reviewPhaseFailed &&
        failureReason === "stream-error" &&
        streamFailure === undefined &&
        !streamErrorRecord;
      const pausedAtOutputLimit =
        failureReason === "output-limit" &&
        streamFailure === "output-limit" &&
        !observationLimit &&
        !reviewStarted &&
        lastAppliedCommand !== "commit_revision" &&
        (continuationPaused || compactionAttempts > 0);
      const pauseMessage =
        "Build paused at the output limit. Continue building when you’re ready.";
      if (signal.aborted) {
        diagnostic.terminal({
          reason: "client-abort",
          abortSource: "client",
          failureCode: "cancelled",
          finishReason: providerFinishReason,
        });
      } else if (stale) {
        diagnostic.terminal({ reason: "stale-run", failureCode: "unknown" });
      } else {
        const reason = failureReason ?? "stream-error";
        diagnostic.terminal({
          reason: reviewFailure ? "review-failure" : reason,
          failureCode: catalogMissing
            ? "host-unavailable"
            : localEditFailure || (applyFailure && !journalFailure)
              ? "invalid-input"
              : reviewFailure
                ? "review"
                : generationFailureCode(reason),
          ...(reviewFailure && reviewFailureStatus !== undefined
            ? { httpStatus: reviewFailureStatus }
            : {}),
          finishReason: providerFinishReason,
          sceneFailure,
        });
      }
      // A tab that lost this world to another tab settles in `finally`.
      if (
        active === controller &&
        !signal.aborted &&
        !getState().readOnly &&
        getState().project.id === project.id
      ) {
        finishRunExperience(pausedAtOutputLimit ? "paused" : "error");
        // Keep the objects this turn finished rather than discarding them all
        // for one late rejection. One Undo returns to the pre-run world.
        const keptMessage = (finished: number) =>
          `${keptObjectsCopy(finished)} ${
            pausedAtOutputLimit
              ? "The build paused at the output limit before finishing."
              : "The rest of this build did not finish."
          }`;
        const kept = stale ? undefined : keepFinished(keptMessage);
        if (kept) baseline = kept.project;
        const checkpoint = kept?.project ?? baseline ?? before;
        const buildHistory = getState().draftHistory[checkpoint.id];
        const buildRecovery = kept
          ? undefined
          : localBuildRecovery(buildHistory, checkpoint);
        const heldBuildRecovery = holdsBuildCheckpoint()
          ? buildRecovery
          : undefined;
        const savedReview = getState().interruptedReviewContinuation;
        const interruptedReviewContinuation =
          savedReview?.reviewProfile === "extended" &&
          savedReview.revision === checkpoint.revision &&
          savedReview.expiresAt > Date.now()
            ? savedReview
            : reviewStarted &&
                reviewRequestFailed &&
                !requestedExtendedReview &&
                authoringRunId &&
                checkpoint.revision > before.revision &&
                getState().project.id === project.id &&
                getState().project.revision === checkpoint.revision &&
                getState().saved &&
                writerCurrent() &&
                journalCurrent()
              ? {
                  projectId: project.id,
                  revision: checkpoint.revision,
                  expiresAt:
                    authoringRunExpiresAt ??
                    Date.now() + INTERRUPTED_REVIEW_LEDGER_TTL_MS,
                  prompt,
                  priorRunId: authoringRunId!,
                  ...(selected ? { selected } : {}),
                  browserModeling,
                  provider: connection.provider,
                  model: connection.model,
                  ...(connection.effort !== undefined
                    ? { effort: connection.effort }
                    : {}),
                  reviewImageSupported,
                }
              : undefined;
        const currentUi = getState();
        const restoreUi =
          checkpoint.revision > before.revision ? currentUi : preservedUiState;
        const restorePlayback = shouldPreservePlayback(
          currentUi,
          preservedUiState,
        )
          ? currentUi
          : restoreUi;
        const recoverySelected =
          restorePlayback.selected &&
          checkpoint.entities.some(
            (entity) => entity.id === restorePlayback.selected,
          )
            ? restorePlayback.selected
            : undefined;
        const reviewFailureCopy = savedAuthoringReviewFailureCopy(
          error,
          interruptedReviewContinuation &&
            interruptedReviewContinuation.expiresAt > Date.now()
            ? (interruptedReviewContinuation.reviewProfile ?? "standard")
            : undefined,
        );
        // A continuation that failed before it finished anything new leaves
        // the objects it continued as they were, as a stopped one does, so
        // Continue building, Undo and the refilled request still finish or
        // undo them. The selection never scoped it, so it does not now.
        const continuedFeedback = failureFeedback ?? keptRecovery?.feedback;
        const continuedRecovery: GenerationRecovery | undefined =
          continuesKeptDraft &&
          !kept &&
          keptRecovery?.keptFinished !== undefined &&
          checkpoint.revision === before.revision
            ? {
                projectId: project.id,
                prompt: prompt.trim(),
                checkpoint,
                keptFinished: keptRecovery.keptFinished,
                ...(continuedFeedback ? { feedback: continuedFeedback } : {}),
              }
            : undefined;
        const savedRecovery: GenerationRecovery | undefined = kept
          ? {
              projectId: project.id,
              prompt: kept.continuation,
              checkpoint,
              keptFinished: kept.finished,
              ...(failureFeedback ? { feedback: failureFeedback } : {}),
            }
          : (heldBuildRecovery ??
            (reviewStarted ||
            interruptedReviewContinuation?.reviewProfile === "extended"
              ? undefined
              : (buildRecovery ??
                continuedRecovery ?? {
                  projectId: project.id,
                  prompt,
                  ...(recoverySelected ? { selected: recoverySelected } : {}),
                  checkpoint,
                  ...(failureFeedback ? { feedback: failureFeedback } : {}),
                })));
        // A movement change the request never asked for may need the request
        // reworded. Only a selected edit that did not ask for movement makes
        // the server's refusal of one "unrequested": with movement allowed,
        // the model moved an object outside the edit.
        const behaviorNotRequested =
          editScope.kind === "selected" && !editScope.allowBehavior
            ? editScope.intent
            : undefined;
        const unrequestedBehavior =
          error instanceof UnrequestedBehaviorError ||
          (behaviorNotRequested !== undefined &&
            sceneFailure?.protocolSubreason === "edit-scope-rejected" &&
            sceneFailure.commandType === "set_behavior");
        const retryAfter =
          error instanceof GenerationHttpError
            ? error.failure.retryAfterSeconds
            : undefined;
        // The connection dialog explains a spent free allowance.
        const spentAllowance =
          error instanceof GenerationHttpError &&
          connection.provider === "free" &&
          spentFreeAllowance(error.failure.code);
        const recovery =
          pausedAtOutputLimit && savedRecovery
            ? { ...savedRecovery, pausedAtOutputLimit: true as const }
            : savedRecovery && unrequestedBehavior && !kept
              ? { ...savedRecovery, editRequest: true as const }
              : savedRecovery && retryAfter !== undefined
                ? { ...savedRecovery, retryAt: Date.now() + retryAfter * 1000 }
                : savedRecovery && requestUnreachable
                  ? { ...savedRecovery, unreachable: true as const }
                  : savedRecovery;
        // A prompt the server refused before any update returns to the planet.
        const rejectedFromLanding =
          initial &&
          !kept &&
          (providerRejected || requestUnreachable) &&
          cursor.sequence === 0 &&
          preservedUiState.phase === "landing";
        const failureCopy =
          error instanceof EditorUpdateRequiredError
            ? error.message
            : pausedAtOutputLimit
              ? ""
              : heldBuildRecovery
                ? "Build paused at a checkpoint saved on this device. Continue building when you’re ready."
                : localEditFailure
                  ? error.message
                  : correctionRejected
                    ? REVIEW_CORRECTION_GEOMETRY_ERROR
                    : reviewStarted ||
                        interruptedReviewContinuation?.reviewProfile ===
                          "extended"
                      ? withNotApplied(
                          reviewFailureCopy ??
                            "Scene saved, but review could not finish. Your world is safe.",
                        )
                      : buildRecovery
                        ? "Build paused at a checkpoint saved on this device. Continue building when you’re ready."
                        : stale
                          ? "Generation stopped after the account changed. Your last working scene is safe."
                          : catalogMissing
                            ? "A catalog model could not be loaded. Your last working scene is safe."
                            : error instanceof GenerationHttpError
                              ? spentAllowance
                                ? // A toast would say it twice.
                                  ""
                                : generationHttpFailureCopy(error.failure, {
                                    freeAccess: connection.provider === "free",
                                    landing: rejectedFromLanding,
                                  })
                              : error instanceof StreamStalledError
                                ? "The build stopped sending updates. Your last working scene is safe."
                                : requestUnreachable
                                  ? generationNetworkFailureCopy({
                                      online:
                                        typeof navigator === "undefined" ||
                                        navigator.onLine !== false,
                                      landing: rejectedFromLanding,
                                    })
                                  : generationFailureCopy(
                                      failureReason ?? "parser-failure",
                                      sceneFailure?.application?.reason,
                                      sceneFailure,
                                      {
                                        freeAccess:
                                          connection.provider === "free",
                                        behaviorNotRequested,
                                      },
                                    );
        setState({
          phase: rejectedFromLanding
            ? "landing"
            : initial && restoreUi.phase === "landing"
              ? "editing"
              : initial && restoreUi.phase === "descending"
                ? "editing"
                : restoreUi.phase,
          building: false,
          awaitingCheckedBuild: undefined,
          project: checkpoint,
          ...(buildRecovery ? { saved: true } : {}),
          selected: recoverySelected,
          score: restorePlayback.score,
          won: restorePlayback.won,
          lost: restorePlayback.lost,
          gameScore: restorePlayback.gameScore,
          ruleRestartCount: restorePlayback.ruleRestartCount,
          reset: restorePlayback.reset,
          history: kept
            ? kept.history
            : buildRecovery &&
                buildHistory &&
                matchingLocalBuildResume(buildHistory, checkpoint)
              ? buildHistory.history
              : restoreUi.history,
          future: kept
            ? []
            : buildRecovery &&
                buildHistory &&
                matchingLocalBuildResume(buildHistory, checkpoint)
              ? buildHistory.future
              : restoreUi.future,
          ...(kept?.cloudBase && {
            draftHistory: {
              ...getState().draftHistory,
              [checkpoint.id]: {
                project: checkpoint,
                history: kept.history,
                future: [],
                keptCloudBase: kept.cloudBase,
              },
            },
          }),
          generationRecovery: recovery,
          failedAuthoringAttempt:
            checkpoint === before &&
            recovery &&
            !buildRecovery &&
            !pausedAtOutputLimit
              ? { runId, recovery }
              : undefined,
          interruptedReviewContinuation,
          ...(pausedAtOutputLimit
            ? {
                notice: kept
                  ? `Build paused at the output limit. ${keptObjectsCopy(kept.finished)} Continue building when you’re ready.`
                  : pauseMessage,
              }
            : {}),
          error:
            kept && failureCopy
              ? `${keptObjectsCopy(kept.finished)} ${failureCopy.replace(/\s*Your last working scene is safe\.$/, "")}`
              : failureCopy,
        });
        if (kept)
          publishActivity(
            pausedAtOutputLimit ? "paused" : "failed",
            keptMessage(kept.finished),
            checkpoint.revision,
          );
        else if (pausedAtOutputLimit)
          publishActivity("paused", pauseMessage, checkpoint.revision);
        else if (!reviewStarted || heldBuildRecovery)
          publishActivity(
            "failed",
            // Never an empty chat line, even when the dialog explains it.
            getState().error ||
              (spentAllowance && error instanceof GenerationHttpError
                ? spentFreeAllowanceActivity(error.failure.code)
                : generationFailureCopy(failureReason ?? "stream-error")),
          );
        if (reviewStarted && !heldBuildRecovery)
          publishActivity(
            "failed",
            correctionRejected
              ? REVIEW_CORRECTION_GEOMETRY_ERROR
              : withNotApplied(
                  reviewFailureCopy ??
                    "Scene saved, but review could not finish.",
                ),
            checkpoint.revision,
          );
        // This tab showed the failure and kept nothing of the build, so its
        // record has nothing honest left to offer after a reload.
        if (!kept) forgetInFlightBuild(project.id);
        if (
          getState().project.entities.length > 0 ||
          getState().project.messages.length > 0
        )
          await getState().save();
      }
      return manuallyAccepted;
    } finally {
      stopInFlight?.();
      signal.removeEventListener("abort", cancelDurable);
      signal.removeEventListener("abort", recordClientAbort);
      if (durableRun?.state === "running") cancelDurable();
      if (active === controller) {
        diagnostic.terminal({
          reason: signal.aborted ? "client-abort" : "stale-run",
          abortSource: signal.aborted ? "client" : undefined,
          failureCode: signal.aborted ? "cancelled" : "unknown",
        });
        finishRunExperience("cancelled");
        // Another tab took this world mid-run, so this tab cannot save here.
        // Return to the last saved world instead of leaving unsaved work at a
        // newer revision, and keep finished objects as a separate world.
        const lostWriter =
          getState().readOnly && getState().project.id === project.id;
        const keptElsewhere = lostWriter
          ? keepFinished(
              (finished) =>
                `${keptObjectsCopy(finished)} Another tab took over this world before the build finished.`,
            )
          : undefined;
        const recoveryCopy =
          keptElsewhere && localRecoveryCopy(keptElsewhere.project);
        controller.abort();
        active = undefined;
        if (activeAuthoringRun?.controller === controller)
          clearActiveAuthoringRun();
        if (lostWriter) {
          const restored = baseline?.id === project.id ? baseline : before;
          const current = getState();
          setState({
            project: restored,
            phase: current.phase === "descending" ? "editing" : current.phase,
            ...(restored === before
              ? {
                  history: preservedUiState.history,
                  future: preservedUiState.future,
                }
              : {}),
            selected: restored.entities.some(
              ({ id }) => id === current.selected,
            )
              ? current.selected
              : undefined,
            awaitingCheckedBuild: undefined,
            generationRecovery: undefined,
            failedAuthoringAttempt: undefined,
          });
        }
        setState({ building: false, reviewAvailableRevision: undefined });
        if (
          keptElsewhere &&
          recoveryCopy &&
          (await saveLocalRecoveryCopy(recoveryCopy))
        )
          setState({
            notice: `${keptObjectsCopy(keptElsewhere.finished)} They were saved on this device as “${recoveryCopy.title}”.`,
          });
      }
    }
  },
}));
