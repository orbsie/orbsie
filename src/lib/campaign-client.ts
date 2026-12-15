import {
  EDITOR_SCENE_STREAM_HEADER,
  EDITOR_SCENE_STREAM_VERSION,
  EDITOR_UPDATE_REQUIRED,
  EditorUpdateRequiredError,
} from "./editor-scene-stream";
import {
  CATALOG_DETAIL_FAMILY,
  CATALOG_DETAIL_HEADER,
} from "./catalog-detail-family.mjs";
import {
  CATALOG_SURFACE_PROFILE,
  CATALOG_MATERIAL_PROFILE_HEADER,
} from "./catalog-material-profile.mjs";
import {
  CATALOG_ARTICULATION_PROFILE,
  CATALOG_RUNTIME_PROFILE_HEADER,
} from "./catalog-runtime-profile.mjs";
import { z } from "zod";
import {
  addEditorPlaybackAssets,
  CATALOG_PLAYBACK_STREAM_HEADER,
  MAX_WORLD_PLAYBACK_ASSETS,
} from "./asset-playback-catalog";
import { buildBrowserModel } from "./browser-modeling-connection";
import {
  campaignPlanSchema,
  compileCampaignPlan,
  previewCampaignFollowUp,
  toCampaignManifest,
  type CampaignFollowUpScope,
  type CampaignLevelPlan,
  type CampaignPlan,
} from "./campaign-authoring-plan";
import { campaignResumePrefix } from "./campaign-resume";
import {
  verifyCampaignLevel,
  verifyCampaignRoute,
  type CampaignPlayableStage,
} from "./campaign-verification";
import { campaignLevelProject } from "./campaign-world";
import { resolveEditorCatalogForProjects } from "./editor-catalog";
import {
  advanceGameCampaignRun,
  createGameCampaignRun,
  restoreGameCampaignRun,
  snapshotGameCampaignRun,
} from "./game-campaign";
import type { GameProgramState } from "./game-program";
import { gameVerificationPlanSchema } from "./game-verification-plan";
import { isOpenAIAuthoringModel } from "./model-modes";
import {
  readGeneratedModel,
  sameGeneratedProvenance,
  type GeneratedModelMetadata,
} from "./generated-models";
import { color, projectSchema, type Entity, type Project } from "./protocol";
import { MAX_SCENE_ENTITIES } from "./scene-transform";
import {
  CAMPAIGN_CALL_LIMIT,
  CAMPAIGN_TIME_LIMIT_MS,
  runCampaignAuthoring,
  runCampaignFollowUp,
  type CampaignAuthoringResult,
  type CampaignStageEvent,
  type CampaignVerificationFailure,
  type CampaignVerifiedStage,
} from "./server/campaign-authoring";

type CommitRequest = {
  project: Project;
  expectedRevision: number;
  operationId: string;
  signal: AbortSignal;
};

export type CampaignClientInput = {
  project: Project;
  prompt: string;
  connection: {
    provider?: "openai" | "openrouter" | "free";
    model: string;
    key: string;
  };
  signal: AbortSignal;
  getProject: () => Project;
  commit: (request: CommitRequest) => boolean | Promise<boolean>;
  stageRequested?: (level: CampaignLevelPlan) => void;
  stageCommitted?: (event: CampaignStageEvent) => void | Promise<void>;
};

type Campaign = NonNullable<Project["campaign"]>;
type CampaignScene = Campaign["levels"][number]["scene"];
type SharedModel = NonNullable<Campaign["sharedModels"]>[number];
type Candidate = {
  project?: Project;
  verification?: CampaignPlayableStage["verification"];
  bakeColors?: Record<string, string>;
  failure?: string;
  stage?: CampaignPlayableStage;
  outcome?: GameProgramState;
};
type CampaignBuildMode = "create" | "resume";
type CampaignBuildResult = Omit<
  CampaignAuthoringResult<Candidate>,
  "failure"
> & {
  failure?:
    CampaignAuthoringResult<Candidate>["failure"] | { reason: "active-run" };
  /** The free allowance that stopped a stage request, when one did. */
  freeAccess?: CampaignFreeAccessError;
};
type SavedPrefix = {
  plan: CampaignPlan;
  stages: CampaignVerifiedStage<Candidate>[];
};
type Coordinate =
  | { stage: "generate"; levelIndex: number }
  | { stage: "repair"; levelIndex: number; repairAttempt: 1 | 2 };

const handleSchema = z
  .strictObject({
    runId: z.uuid(),
    projectId: z.string().min(1).max(80),
    provider: z.enum(["openai", "openrouter", "free"]).optional(),
    model: z.string().min(1).max(150),
    baseRevision: z.number().int().nonnegative(),
    baseDigest: z.string().regex(/^[0-9a-f]{64}$/),
    requestFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .refine(({ model, provider }) =>
    provider === "free"
      ? isOpenAIAuthoringModel(model) ||
        (model.length >= 10 && model.startsWith("deepseek/"))
      : provider === "openai"
        ? isOpenAIAuthoringModel(model)
        : model.length >= 10 && model.startsWith("deepseek/"),
  );
type Handle = z.infer<typeof handleSchema>;

const startResponse = z.strictObject({
  handle: handleSchema,
  expiresAt: z.iso.datetime(),
  remainingCalls: z.number().int().min(0).max(CAMPAIGN_CALL_LIMIT),
});
const buildFingerprint: Record<CampaignBuildMode, string> = {
  create: "c1",
  resume: "a1",
};
const savedRunSchema = z
  .strictObject({
    handle: handleSchema,
    expiresAt: startResponse.shape.expiresAt,
    purpose: z.enum(["create", "resume"]),
  })
  .refine(({ handle, purpose }) =>
    handle.requestFingerprint.startsWith(buildFingerprint[purpose]),
  );
const activeBuilds = new Set<string>();
const bound = z.tuple([z.number(), z.number(), z.number()]);
const stageCatalogPlayback = z.strictObject({
  schemaVersion: z.literal("orbsie.asset-catalog/v1"),
  assets: z
    .array(
      z.strictObject({
        id: z.string(),
        path: z.string(),
        sizeBytes: z.number(),
        sha256: z.string(),
        bounds: z.strictObject({ min: bound, max: bound }),
        tags: z.array(z.enum(["platform", "bridge"])).max(2),
      }),
    )
    .max(MAX_WORLD_PLAYBACK_ASSETS),
});
const assetReference = z.object({
  geometry: z.object({ kind: z.literal("asset"), assetId: z.string() }),
});
const stageResponse = z.union([
  z.strictObject({
    plan: campaignPlanSchema.optional(),
    // Asset IDs are validated by projectSchema after playback metadata is installed.
    project: z.looseObject({
      id: projectSchema.shape.id,
      seed: projectSchema.shape.seed,
      revision: projectSchema.shape.revision,
      campaign: z.undefined().optional(),
      entities: z.array(z.unknown()).max(MAX_SCENE_ENTITIES),
    }),
    verification: gameVerificationPlanSchema.optional(),
    bakeColors: z.record(z.string().regex(/^[\w-]{1,80}$/), color).optional(),
    catalogPlayback: stageCatalogPlayback.optional(),
  }),
  z.strictObject({
    plan: campaignPlanSchema.optional(),
    failure: z.string().trim().min(1).max(1000),
  }),
]);
const finishResponse = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("verified") }),
  z.strictObject({
    status: z.literal("partial"),
    witness: z.string().min(1).max(12000),
  }),
]);

const sharedAssetInstructions =
  "Use each declared shared asset's exact ID as its ready entity ID. Reuse any seeded shared entity by that ID, with its geometry preserved. Set its level-specific position, scale, material or surface as needed. Use a separate unique entity for a distinct geometry variant. Shared assets marked editable require a procedural or generated mesh.";

class CampaignRequestError extends Error {
  constructor(readonly status: number) {
    super("The campaign request could not be completed.");
  }
}

export class CampaignFreeAccessError extends Error {
  constructor(
    readonly code:
      | "FREE_LIMIT_REACHED"
      | "FREE_POOL_AT_CAPACITY"
      | "FREE_PROVIDER_UNAVAILABLE",
    message: string,
    /** ISO time when a daily allowance or the shared pool resets. */
    readonly resetAt?: string,
  ) {
    super(message);
  }
}

/** Remember the first free-allowance refusal behind a failed stage request. */
function freeAccessRecorder() {
  let refused: CampaignFreeAccessError | undefined;
  return {
    note: (error: unknown): never => {
      if (error instanceof CampaignFreeAccessError) refused ??= error;
      throw error;
    },
    attach: <T extends { status: string }>(result: T) =>
      refused && (result.status === "partial" || result.status === "failed")
        ? { ...result, freeAccess: refused }
        : result,
  };
}

async function campaignFetch(
  body: object,
  signal: AbortSignal,
  keepalive = false,
) {
  signal.throwIfAborted();
  const response = await fetch("/api/generate/campaign", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [CATALOG_PLAYBACK_STREAM_HEADER]: "1",
      [EDITOR_SCENE_STREAM_HEADER]: EDITOR_SCENE_STREAM_VERSION,
      [CATALOG_RUNTIME_PROFILE_HEADER]: CATALOG_ARTICULATION_PROFILE,
      [CATALOG_MATERIAL_PROFILE_HEADER]: CATALOG_SURFACE_PROFILE,
      [CATALOG_DETAIL_HEADER]: CATALOG_DETAIL_FAMILY,
    },
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    body: JSON.stringify(body),
    signal,
    keepalive,
  });
  signal.throwIfAborted();
  return response;
}

async function campaignPost(body: object, signal: AbortSignal) {
  const response = await campaignFetch(body, signal);
  if (!response.ok) {
    const error = await response.json().catch(() => undefined);
    if (response.status === 409 && error?.code === EDITOR_UPDATE_REQUIRED)
      throw new EditorUpdateRequiredError();
    if (
      error?.code === "FREE_LIMIT_REACHED" ||
      error?.code === "FREE_POOL_AT_CAPACITY" ||
      error?.code === "FREE_PROVIDER_UNAVAILABLE"
    )
      throw new CampaignFreeAccessError(
        error.code,
        typeof error.error === "string" && error.error.trim()
          ? error.error
          : "Free generation is temporarily unavailable. Connect your provider to continue.",
        typeof error.resetAt === "string" ? error.resetAt : undefined,
      );
    throw new CampaignRequestError(response.status);
  }
  const json: unknown = await response.json();
  signal.throwIfAborted();
  return json;
}

async function startCampaign(
  input: CampaignClientInput,
  signal: AbortSignal,
  options: { scope?: CampaignFollowUpScope; resume?: string } = {},
) {
  const { scope, resume } = options;
  const { provider, model, key } = input.connection;
  const started = startResponse.parse(
    await campaignPost(
      {
        action: "start",
        ...(provider && { provider }),
        ...(provider !== "free" && { model, key }),
        project: input.project,
        prompt: input.prompt,
        resume,
        ...(scope && { scope: `${scope.kind}:${scope.id}` }),
      },
      signal,
    ),
  );
  const { handle } = started;
  if (
    handle.projectId !== input.project.id ||
    handle.baseRevision !== input.project.revision ||
    (provider !== "free" && handle.model !== model) ||
    (handle.provider ?? "openrouter") !== (provider ?? "openrouter")
  )
    throw new Error("The campaign allowance did not match this project.");
  return started;
}

async function requestStage(
  handle: Handle,
  key: string,
  draft: Project,
  prompt: string,
  coordinate: Coordinate,
  signal: AbortSignal,
  {
    plan,
    capturePlan,
    selected,
    baseProject,
    scope,
  }: {
    plan?: CampaignPlan;
    capturePlan?: boolean;
    selected?: string;
    baseProject?: Project;
    scope?: CampaignFollowUpScope;
  } = {},
): Promise<{ plan?: CampaignPlan; candidate: Candidate }> {
  const response = stageResponse.safeParse(
    await campaignPost(
      {
        action: "generate",
        handle,
        ...(handle.provider && { provider: handle.provider }),
        ...(handle.provider !== "free" && { key }),
        project: draft,
        prompt: scope ? prompt : `${prompt}\n\n${sharedAssetInstructions}`,
        coordinate,
        plan,
        capturePlan,
        selected,
        baseProject,
        scope,
      },
      signal,
    ),
  );
  const invalid: Candidate = {
    failure: "Return the complete playable stage and its verification.",
  };
  if (!response.success) return { candidate: invalid };
  const receivedPlan = response.data.plan;
  if (receivedPlan && !capturePlan) return { candidate: invalid };
  if ("failure" in response.data)
    return {
      plan: receivedPlan,
      candidate: { failure: response.data.failure },
    };

  const { project, catalogPlayback, verification, bakeColors } = response.data;
  if (
    project.id !== draft.id ||
    project.seed !== draft.seed ||
    project.revision <= draft.revision
  )
    return { candidate: invalid };
  try {
    if (catalogPlayback) {
      const ids = new Set<string>();
      for (const entity of project.entities) {
        const reference = assetReference.safeParse(entity);
        if (reference.success) ids.add(reference.data.geometry.assetId);
      }
      addEditorPlaybackAssets(catalogPlayback, [...ids]);
    } else {
      await resolveEditorCatalogForProjects([project], signal);
    }
  } catch {
    signal.throwIfAborted();
    return { candidate: invalid };
  }
  const parsed = projectSchema.safeParse(project);
  if (!parsed.success) return { candidate: invalid };
  return {
    plan: receivedPlan,
    candidate: { project: parsed.data, verification, bakeColors },
  };
}

function campaignHead(input: CampaignClientInput, revision: number) {
  const current = input.getProject();
  return current.id === input.project.id && current.revision === revision
    ? current
    : undefined;
}

async function commitProject(
  input: CampaignClientInput,
  request: CommitRequest,
) {
  if (!campaignHead(input, request.expectedRevision))
    return { status: "stale" } as const;
  projectSchema.parse(request.project);
  request.signal.throwIfAborted();
  return (await input.commit(request))
    ? ({ status: "committed", revision: request.project.revision } as const)
    : ({ status: "stale" } as const);
}

function savedRunKey(projectId: string) {
  return `orbsie.campaign.active.v1.${projectId}`;
}

function readSavedRun(projectId: string) {
  try {
    const value = savedRunSchema.safeParse(
      JSON.parse(
        window.sessionStorage.getItem(savedRunKey(projectId)) ?? "null",
      ),
    );
    if (value.success && value.data.handle.projectId === projectId)
      return value.data;
  } catch {
    // Session storage can be unavailable, including during server-side rendering.
  }
}

function forgetSavedRun(handle: Handle) {
  try {
    if (readSavedRun(handle.projectId)?.handle.runId === handle.runId)
      window.sessionStorage.removeItem(savedRunKey(handle.projectId));
  } catch {
    // A terminal response remains valid if the tab cannot update storage.
  }
}

async function cancelCampaign(handle: Handle, signal?: AbortSignal) {
  try {
    const timeout = AbortSignal.timeout(5000);
    const response = await campaignFetch(
      {
        action: "cancel",
        handle,
        ...(handle.provider && { provider: handle.provider }),
      },
      signal ? AbortSignal.any([signal, timeout]) : timeout,
      true,
    );
    const receipt: unknown = await response.json();
    const cancelled = z
      .object({ status: z.literal("cancelled") })
      .safeParse(receipt).success;
    const terminal = z
      .object({
        error: z.enum([
          "Campaign run has already ended.",
          "Campaign run was not found.",
          "Campaign run has expired.",
        ]),
      })
      .safeParse(receipt).success;
    if ((response.ok && cancelled) || (response.status === 409 && terminal)) {
      forgetSavedRun(handle);
      return true;
    }
  } catch {
    // Leave the handle available to fence on the next explicit resume.
  }
  return false;
}

function watchCampaignRun(
  { handle, expiresAt }: z.infer<typeof startResponse>,
  purpose: CampaignBuildMode,
  finished: () => boolean,
) {
  const record = savedRunSchema.safeParse({ handle, expiresAt, purpose });
  const page =
    typeof window !== "undefined" &&
    record.success &&
    Date.parse(expiresAt) > Date.now()
      ? window
      : undefined;
  if (page) {
    try {
      page.sessionStorage.setItem(
        savedRunKey(handle.projectId),
        JSON.stringify(record.data),
      );
    } catch {
      // The pagehide cancellation still runs when session storage is unavailable.
    }
  }
  let pagehideCancellation: Promise<boolean> | undefined;
  const onPagehide = () => {
    if (!finished()) pagehideCancellation = cancelCampaign(handle);
  };
  page?.addEventListener?.("pagehide", onPagehide, { once: true });
  return async () => {
    page?.removeEventListener?.("pagehide", onPagehide);
    if (finished()) forgetSavedRun(handle);
    else await (pagehideCancellation ?? cancelCampaign(handle));
  };
}

async function fenceSavedRun(project: Project, signal: AbortSignal) {
  const saved = readSavedRun(project.id);
  if (!saved || saved.handle.baseRevision > project.revision) return true;
  if (Date.parse(saved.expiresAt) <= Date.now()) {
    forgetSavedRun(saved.handle);
    return true;
  }
  return cancelCampaign(saved.handle, signal);
}

async function finishCampaign(
  handle: Handle,
  project: Project,
  signal: AbortSignal,
  {
    followUp = false,
    baseProject,
  }: { followUp?: boolean; baseProject?: Project } = {},
) {
  return finishResponse.parse(
    await campaignPost(
      {
        action: "finish",
        handle,
        ...(handle.provider && { provider: handle.provider }),
        project,
        followUp,
        baseProject,
      },
      signal,
    ),
  );
}

function sceneFields(
  project: Project & { game: NonNullable<Project["game"]> },
): CampaignScene {
  return {
    entities: project.entities,
    groups: project.groups,
    levelLayouts: project.levelLayouts,
    interactionPrefabs: project.interactionPrefabs,
    environment: project.environment,
    game: project.game,
  };
}

function readLevelEntities(project: Project, levelId: string) {
  return levelId === project.campaign?.manifest.startLevelId
    ? project.entities
    : project.campaign?.levels.find(({ id }) => id === levelId)?.scene.entities;
}

function boundSource(head: Project, { source }: Pick<SharedModel, "source">) {
  return readLevelEntities(head, source.levelId)?.find(
    ({ id }) => id === source.entityId,
  );
}

function sharedBindingsInLevel(head: Project, levelId: string) {
  return (head.campaign?.sharedModels ?? []).flatMap((model) => {
    const source = boundSource(head, model);
    return [model.source, ...model.instances].flatMap((reference) =>
      reference.levelId === levelId
        ? [
            {
              modelId: model.id,
              entityId: reference.entityId,
              source,
              isSource: reference === model.source,
            },
          ]
        : [],
    );
  });
}

function sharedBinding(
  head: Project,
  plan: CampaignPlan,
  levelId: string,
  assetId: string,
) {
  const models = head.campaign?.sharedModels ?? [];
  const declared = models.find(({ id }) => id === assetId);
  if (declared) return declared;
  const preceding = plan.levels.slice(
    0,
    plan.levels.findIndex(({ id }) => id === levelId),
  );
  return models.find(
    (model) =>
      !plan.sharedAssets.some(({ id }) => id === model.id) &&
      [model.source, ...model.instances].some(
        (reference) =>
          reference.entityId === assetId &&
          preceding.some(
            (level) =>
              level.id === reference.levelId &&
              level.sharedAssetIds.includes(assetId),
          ),
      ),
  );
}

function previousSharedSource(
  head: Project,
  plan: CampaignPlan,
  levelId: string,
  entityId: string,
): { source: SharedModel["source"]; binding?: SharedModel } | undefined {
  const binding = sharedBinding(head, plan, levelId, entityId);
  if (binding) return { source: binding.source, binding };
  for (const prior of plan.levels) {
    if (prior.id === levelId) break;
    if (!prior.sharedAssetIds.includes(entityId)) continue;
    const entity = readLevelEntities(head, prior.id)?.find(
      ({ id }) => id === entityId,
    );
    if (entity?.geometry) return { source: { levelId: prior.id, entityId } };
  }
}

function sharedSource(
  head: Project,
  plan: CampaignPlan,
  levelId: string,
  assetId: string,
) {
  const previous = previousSharedSource(head, plan, levelId, assetId);
  if (previous && previous.source.levelId !== levelId)
    return boundSource(head, previous);
}

function extendSharedBindings(
  head: Project,
  plan: CampaignPlan,
  levelId: string,
) {
  let updated = head.campaign?.sharedModels;
  const level = plan.levels.find(({ id }) => id === levelId);
  for (const entityId of level?.sharedAssetIds ?? []) {
    const previous = previousSharedSource(head, plan, levelId, entityId);
    if (!previous || previous.source.levelId === levelId) continue;
    const { source, binding } = previous;
    const instance = { levelId, entityId };
    if (!binding) {
      updated = [
        ...(updated ?? []),
        { id: entityId, source, instances: [instance] },
      ];
    } else if (
      !binding.instances.some(
        (ref) => ref.levelId === levelId && ref.entityId === entityId,
      )
    ) {
      updated = updated?.map((model) =>
        model.id === binding.id
          ? { ...model, instances: [...model.instances, instance] }
          : model,
      );
    }
  }
  return updated;
}

function draftLevel(
  head: Project,
  plan: CampaignPlan,
  level: CampaignLevelPlan,
): Project {
  return {
    version: head.version,
    id: head.id,
    title: level.label,
    seed: head.seed,
    revision: head.revision,
    entities: level.sharedAssetIds.flatMap((id) => {
      const source = sharedSource(head, plan, level.id, id);
      if (!source) return [];
      return [
        {
          id,
          label: source.label,
          geometry: source.geometry,
          materialRole: source.materialRole,
          surface: source.surface,
          surfaceSlots: source.surfaceSlots,
          assetPolicy: source.assetPolicy,
          position: [0, 0, 0],
          scale: [1, 1, 1],
          color: source.color,
          stage: "ready",
        },
      ];
    }),
    environment: head.environment,
    messages: [],
  };
}

function stageFromProject(
  project: Project,
  levelId: string,
): CampaignPlayableStage | undefined {
  const campaign = project.campaign;
  const verification =
    levelId === campaign?.manifest.startLevelId
      ? campaign.entryVerification
      : campaign?.levels.find(({ id }) => id === levelId)?.verification;
  const scene = campaignLevelProject(project, levelId);
  if (verification && scene) return { levelId, project: scene, verification };
}

function playableStages(project: Project, plan: CampaignPlan) {
  return plan.levels.flatMap(({ id }) => {
    const stage = stageFromProject(project, id);
    return stage ? [stage] : [];
  });
}

function sameMesh(left: Entity["geometry"], right: Entity["geometry"]) {
  if (!left || !right) return false;
  if (left.kind === "generated" && right.kind === "generated")
    return (
      left.model?.sha256 === right.model?.sha256 &&
      JSON.stringify(left.job) === JSON.stringify(right.job)
    );
  const mesh = (geometry: NonNullable<Entity["geometry"]>) => {
    const { tint: _tint, ...shape } = geometry;
    return shape;
  };
  return JSON.stringify(mesh(left)) === JSON.stringify(mesh(right));
}

function readySharedGeometry(
  entity: Entity | undefined,
  editable: boolean,
): entity is Entity & { geometry: NonNullable<Entity["geometry"]> } {
  return Boolean(
    entity?.geometry &&
    entity.stage === "ready" &&
    entity.geometry.detail !== "coarse" &&
    !entity.geometrySourceId &&
    (!editable || entity.geometry.kind !== "asset"),
  );
}

function existingSharedModelProblem(
  stage: CampaignPlayableStage,
  plan: CampaignPlan,
  scope: CampaignFollowUpScope,
  bindings: ReturnType<typeof sharedBindingsInLevel>,
) {
  for (const { modelId, entityId, source, isSource } of bindings) {
    const asset = plan.sharedAssets.find(({ id }) => id === modelId);
    const entity = stage.project.entities.find(({ id }) => id === entityId);
    if (!readySharedGeometry(entity, asset?.source === "editable"))
      return `Keep object ${entityId} ready and independent for shared asset ${modelId}.`;
    if (sameMesh(entity.geometry, source?.geometry)) continue;
    if (!isSource)
      return `Keep the source geometry for shared instance ${entityId}. Its position and appearance can change in this level.`;
    if (scope.kind !== "shared-asset" || scope.id !== modelId)
      return "Select the shared asset to edit its geometry across levels.";
  }
}

function stageGameProblem(
  head: Project,
  stage: CampaignPlayableStage,
  plan: CampaignPlan,
  level: CampaignLevelPlan,
) {
  const { project } = stage;
  if (
    !project.game ||
    (project.game.controller?.type ?? "continuous") !== level.controller
  )
    return `Use the planned ${level.controller} controller and verify its controls.`;

  for (const moduleId of plan.carry.moduleIds) {
    const current = project.game.modules?.find(({ id }) => id === moduleId);
    const previous = stageFromProject(
      head,
      plan.startLevelId,
    )?.project.game?.modules?.find(({ id }) => id === moduleId);
    if (
      !current ||
      current.type === "checkpoints" ||
      (previous && current.type !== previous.type)
    )
      return `Use the same carried gameplay module ${moduleId} in this level.`;
  }
}

function stageProblem(
  head: Project,
  stage: CampaignPlayableStage,
  plan: CampaignPlan,
  level: CampaignLevelPlan,
  edit?: {
    scope: CampaignFollowUpScope;
    bindings: ReturnType<typeof sharedBindingsInLevel>;
  },
) {
  const problem = stageGameProblem(head, stage, plan, level);
  if (problem) return problem;
  if (edit)
    return existingSharedModelProblem(stage, plan, edit.scope, edit.bindings);
  for (const assetId of level.sharedAssetIds) {
    const asset = plan.sharedAssets.find(({ id }) => id === assetId);
    const entity = stage.project.entities.find(({ id }) => id === assetId);
    const source = sharedSource(head, plan, level.id, assetId);
    if (!readySharedGeometry(entity, asset?.source === "editable"))
      return `Use a ready independent object with the exact ID ${assetId} for the shared asset.`;
    if (source && !sameMesh(entity.geometry, source.geometry))
      return `Keep the seeded geometry for shared asset ${assetId}. Place or recolor that instance, or use a distinct ID for a different shape.`;
  }
}

function attachStage(
  head: Project,
  plan: CampaignPlan,
  stage: CampaignPlayableStage,
  purpose: "creation" | "follow-up",
): Project {
  if (!stage.project.game) throw new Error("A campaign level needs a game.");
  const scene = sceneFields({ ...stage.project, game: stage.project.game });
  const revision = head.revision + 1;
  const first = stage.levelId === plan.startLevelId;
  const nested = {
    id: stage.levelId,
    revision,
    verification: stage.verification,
    scene,
  };
  const levels = head.campaign?.levels ?? [];
  const project: Project = {
    ...head,
    ...(first && scene),
    revision,
    campaign: {
      ...(head.campaign ?? { manifest: toCampaignManifest(plan), plan }),
      status: purpose === "creation" ? "building" : "verified",
      entryVerification: first
        ? stage.verification
        : head.campaign?.entryVerification,
      levels: first
        ? levels
        : levels.some(({ id }) => id === stage.levelId)
          ? levels.map((level) => (level.id === stage.levelId ? nested : level))
          : [...levels, nested],
    },
  };

  if (purpose === "creation") {
    const sharedModels = extendSharedBindings(head, plan, stage.levelId);
    if (sharedModels !== undefined)
      project.campaign!.sharedModels = sharedModels;
  }
  return project;
}

function compactStageGeometry(
  stage: CampaignPlayableStage,
  sourceFor: (entityId: string) => Entity | undefined,
): CampaignPlayableStage {
  const entities = stage.project.entities.map((entity) => {
    const source = sourceFor(entity.id);
    if (!source?.geometry || !entity.geometry || entity.surfaceSlots?.length)
      return entity;
    if (
      stage.project.entities.some(
        ({ geometrySourceId }) => geometrySourceId === entity.id,
      )
    )
      return entity;
    const { geometry, ...instance } = entity;
    if (
      geometry.tint !== source.geometry.tint ||
      (geometry.kind === "generated" &&
        source.geometry.kind === "generated" &&
        geometry.collision !== source.geometry.collision)
    )
      return entity;
    return instance;
  });
  if (
    entities.every((entity, index) => entity === stage.project.entities[index])
  )
    return stage;
  return { ...stage, project: { ...stage.project, entities } };
}

async function ensureStageGeometry(
  stage: CampaignPlayableStage,
  signal: AbortSignal,
  {
    rebuild,
    bakeColors,
  }: { rebuild?: boolean; bakeColors?: Candidate["bakeColors"] } = {},
) {
  const checked = new Map<string, GeneratedModelMetadata>();
  for (const entity of stage.project.entities) {
    signal.throwIfAborted();
    const { geometry } = entity;
    if (geometry?.kind !== "generated") continue;
    const expected = geometry.model;
    if (!expected)
      throw new Error("A level model is missing verified geometry.");
    const cached = checked.get(expected.sha256);
    if (cached && sameGeneratedProvenance(cached, expected)) continue;
    const existing = await readGeneratedModel(expected.sha256).catch(
      () => undefined,
    );
    signal.throwIfAborted();
    if (existing && sameGeneratedProvenance(existing.metadata, expected)) {
      checked.set(expected.sha256, expected);
      continue;
    }
    if (!rebuild || !("backend" in geometry.job))
      throw new Error("A level model is missing from this device.");
    const rebuilt = await buildBrowserModel(geometry.job.recipe, {
      color: bakeColors?.[entity.id] ?? entity.color,
      signal,
    });
    signal.throwIfAborted();
    if (!sameGeneratedProvenance(rebuilt, expected))
      throw new Error(
        "A rebuilt level model did not match its verified geometry.",
      );
    checked.set(expected.sha256, expected);
  }
}

function buildEntryRun(
  plan: CampaignPlan,
  precedingOutcomes: readonly { levelId: string; outcome?: GameProgramState }[],
) {
  const manifest = toCampaignManifest(plan);
  let run = createGameCampaignRun(manifest, "verification-run");
  for (const { levelId, outcome } of precedingOutcomes) {
    if (run.status !== "playing" || run.levelId !== levelId || !outcome) return;
    const advanced = advanceGameCampaignRun(
      manifest,
      run,
      { runId: run.runId, levelId, attempt: run.attempt, result: outcome },
      () => true,
    );
    if (advanced === run) return;
    const restored = restoreGameCampaignRun(
      manifest,
      snapshotGameCampaignRun(advanced),
    );
    if (!restored) return;
    run = restored;
  }
  return run;
}

async function verifyProjectRoute(
  project: Project,
  plan: CampaignPlan,
  signal: AbortSignal,
) {
  const stages = playableStages(project, plan);
  if (stages.length !== plan.levels.length)
    return {
      passed: false as const,
      witness: "Verify every playable stage before completing the campaign.",
    };
  const invalid = stages.find(
    (stage) => !projectSchema.safeParse(stage.project).success,
  );
  if (invalid)
    return {
      passed: false as const,
      levelId: invalid.levelId,
      witness: "Keep shared model material slots compatible with each level.",
    };
  return verifyCampaignRoute(toCampaignManifest(plan), stages, signal);
}

function initialFailure(
  project: Project,
  started: number,
  reason:
    | "active-run"
    | "admission"
    | "cancelled"
    | "deadline"
    | "stale"
    | "verification",
  verification?: CampaignVerificationFailure,
): CampaignBuildResult {
  return {
    status: reason === "cancelled" || reason === "stale" ? reason : "failed",
    stages: [],
    revision: project.revision,
    calls: 0,
    elapsedMs: Math.round(performance.now() - started),
    failure: { reason, ...(verification && { verification }) },
  };
}

async function replaySavedPrefix(
  saved: Project,
  prefix: NonNullable<ReturnType<typeof campaignResumePrefix>>,
  signal: AbortSignal,
): Promise<SavedPrefix | { failure: CampaignVerificationFailure }> {
  const fail = (witness: string, levelId?: string) => ({
    failure: { phase: "level" as const, levelId, witness },
  });
  await resolveEditorCatalogForProjects([saved], signal);
  signal.throwIfAborted();
  const parsed = projectSchema.safeParse(saved);
  if (!parsed.success)
    return fail("The saved campaign contains invalid scene data.");
  const project = parsed.data;
  const { plan, nextIndex } = prefix;
  const manifest = toCampaignManifest(plan);
  const stages: CampaignVerifiedStage<Candidate>[] = [];
  const preceding: { levelId: string; outcome: GameProgramState }[] = [];
  for (const level of plan.levels.slice(0, nextIndex)) {
    signal.throwIfAborted();
    const stage = stageFromProject(project, level.id);
    const entry = buildEntryRun(plan, preceding);
    if (
      !stage ||
      !entry ||
      stage.project.revision > project.revision ||
      !projectSchema.safeParse(stage.project).success
    )
      return fail(
        "The saved levels could not restore their verified entry state.",
        level.id,
      );
    const problem = stageGameProblem(project, stage, plan, level);
    if (problem) return fail(problem, level.id);
    try {
      await ensureStageGeometry(stage, signal);
    } catch (error) {
      signal.throwIfAborted();
      return fail(
        error instanceof Error
          ? error.message
          : "A saved level model could not be loaded.",
        level.id,
      );
    }
    const checked = await verifyCampaignLevel(stage, manifest, entry, signal);
    if (!checked.passed) return fail(checked.witness, level.id);
    stages.push({
      levelId: level.id,
      revision: stage.project.revision,
      witness: checked.witness,
      candidate: { outcome: checked.outcome },
    });
    preceding.push({ levelId: level.id, outcome: checked.outcome });
  }
  const entry = buildEntryRun(plan, preceding);
  if (
    entry?.status !== "playing" ||
    entry.levelId !== plan.levels[nextIndex].id
  )
    return fail("The saved levels did not reach the next planned level.");
  return { plan, stages };
}

export function createCampaignFromPrompt(input: CampaignClientInput) {
  return runCampaignBuild(input, "create");
}

export function resumeCampaignFromProject(input: CampaignClientInput) {
  return runCampaignBuild(input, "resume");
}

async function runCampaignBuild(
  input: CampaignClientInput,
  mode: CampaignBuildMode,
): Promise<CampaignBuildResult> {
  const started = performance.now();
  if (input.signal.aborted)
    return initialFailure(input.project, started, "cancelled");
  if (!campaignHead(input, input.project.revision))
    return initialFailure(input.project, started, "stale");
  if (mode === "create" && input.project.campaign)
    return initialFailure(input.project, started, "admission");
  if (activeBuilds.has(input.project.id))
    return initialFailure(input.project, started, "active-run");
  activeBuilds.add(input.project.id);
  try {
    return await buildCampaign(input, mode, started);
  } finally {
    activeBuilds.delete(input.project.id);
  }
}

async function buildCampaign(
  input: CampaignClientInput,
  mode: CampaignBuildMode,
  started: number,
): Promise<CampaignBuildResult> {
  const remainingTime = () =>
    Math.max(
      0,
      CAMPAIGN_TIME_LIMIT_MS - Math.ceil(performance.now() - started),
    );
  const deadline = AbortSignal.timeout(remainingTime());
  const operationSignal = AbortSignal.any([input.signal, deadline]);
  const preflightFailure = () => {
    if (input.signal.aborted) return "cancelled";
    if (!campaignHead(input, input.project.revision)) return "stale";
    if (deadline.aborted || !remainingTime()) return "deadline";
  };
  let saved: SavedPrefix | undefined;
  if (mode === "resume") {
    const prefix = campaignResumePrefix(input.project);
    if (!prefix) return initialFailure(input.project, started, "admission");
    const replayed = await replaySavedPrefix(
      input.project,
      prefix,
      operationSignal,
    ).catch(() => ({
      failure: {
        phase: "level" as const,
        witness: "The saved campaign could not be replayed.",
      },
    }));
    const stopped = preflightFailure();
    if (stopped) return initialFailure(input.project, started, stopped);
    if ("failure" in replayed)
      return initialFailure(
        input.project,
        started,
        "verification",
        replayed.failure,
      );
    saved = replayed;
    const fenced = await fenceSavedRun(input.project, operationSignal);
    const interrupted = preflightFailure();
    if (interrupted || !fenced)
      return initialFailure(
        input.project,
        started,
        interrupted ?? "active-run",
      );
  }

  const baseProject = saved && input.project;
  let budget;
  try {
    budget = await startCampaign(input, operationSignal, {
      resume: saved && crypto.randomUUID(),
    });
  } catch (error) {
    if (
      error instanceof EditorUpdateRequiredError ||
      error instanceof CampaignFreeAccessError
    )
      throw error;
    const conflict =
      saved && error instanceof CampaignRequestError && error.status === 409;
    return initialFailure(
      input.project,
      started,
      preflightFailure() ?? (conflict ? "active-run" : "admission"),
    );
  }

  const { handle, remainingCalls } = budget;
  const repairs = new Map<string, number>();
  const committed = new Map(
    saved?.stages.map(
      ({ levelId, candidate }) => [levelId, candidate] as const,
    ),
  );
  let finished = false;
  const finishWatching = watchCampaignRun(budget, mode, () => finished);
  let terminalWitness: string | undefined;
  const freeAccess = freeAccessRecorder();
  try {
    const result = await runCampaignAuthoring<Candidate>({
      runId: handle.runId,
      initialRevision: handle.baseRevision,
      prompt: input.prompt,
      signal: input.signal,
      maxCalls: remainingCalls,
      resume: saved,
      deadlineMs: remainingTime(),
      admitInference: async ({ expectedRevision }) =>
        campaignHead(input, expectedRevision) ? "admitted" : "stale",
      infer: async (request) => {
        const { expectedRevision, signal } = request;
        const head = campaignHead(input, expectedRevision);
        if (!head) throw new Error("The campaign changed.");
        if (request.kind === "initial")
          return requestStage(
            handle,
            input.connection.key,
            head,
            request.prompt,
            { stage: "generate", levelIndex: 0 },
            signal,
            { capturePlan: true },
          ).catch(freeAccess.note);

        const { plan, level } = request;
        const levelIndex = plan.levels.indexOf(level);
        const preceding = plan.levels.slice(0, levelIndex).map(({ id }) => ({
          levelId: id,
          outcome: committed.get(id)?.outcome,
        }));
        const entry = buildEntryRun(plan, preceding);
        const prompt = entry
          ? `${request.prompt}\nVERIFIED ENTRY STATE: ${JSON.stringify({ score: entry.score, modules: entry.modules })}`
          : request.prompt;
        let coordinate: Coordinate = { stage: "generate", levelIndex };
        let draft = draftLevel(head, plan, level);
        if (request.kind === "repair") {
          const count = (repairs.get(level.id) ?? 0) + 1;
          if (count !== 1 && count !== 2)
            throw new Error("The stage repair allowance was used.");
          repairs.set(level.id, count);
          coordinate = { stage: "repair", levelIndex, repairAttempt: count };
          draft =
            request.candidate.project ??
            (levelIndex === 0 ? input.project : draft);
          draft = { ...draft, id: head.id, revision: expectedRevision };
        } else {
          input.stageRequested?.(level);
        }
        return requestStage(
          handle,
          input.connection.key,
          draft,
          prompt,
          coordinate,
          signal,
          { plan, baseProject },
        ).catch(freeAccess.note);
      },
      verifyLevel: async ({
        candidate,
        level,
        plan,
        previousStages,
        expectedRevision,
        signal,
      }) => {
        if (!candidate.project || !candidate.verification)
          return {
            passed: false,
            witness:
              candidate.failure ??
              "Provide a complete verification trace for this level.",
          };
        const head = campaignHead(input, expectedRevision);
        if (!head)
          return {
            passed: false,
            witness: "The campaign changed while this stage was building.",
          };
        const stage = {
          levelId: level.id,
          project: candidate.project,
          verification: candidate.verification,
        };
        const problem = stageProblem(head, stage, plan, level);
        if (problem) return { passed: false, witness: problem };
        const entry = buildEntryRun(
          plan,
          previousStages.map((previous) => ({
            levelId: previous.levelId,
            outcome: previous.candidate.outcome,
          })),
        );
        if (!entry)
          return {
            passed: false,
            witness:
              "The previous stages must reach this level with saved progress.",
          };
        try {
          await ensureStageGeometry(stage, signal, {
            rebuild: true,
            bakeColors: candidate.bakeColors,
          });
        } catch (error) {
          signal.throwIfAborted();
          return {
            passed: false,
            witness:
              error instanceof Error
                ? error.message
                : "The browser could not build the level geometry.",
          };
        }
        const prepared = compactStageGeometry(stage, (entityId) =>
          level.sharedAssetIds.includes(entityId)
            ? sharedSource(head, plan, level.id, entityId)
            : undefined,
        );
        const proposed = attachStage(head, plan, prepared, "creation");
        const resolved = stageFromProject(proposed, level.id);
        if (
          !resolved ||
          !projectSchema.safeParse(proposed).success ||
          !projectSchema.safeParse(resolved.project).success
        )
          return {
            passed: false,
            witness:
              "Use compatible shared geometry and valid scene references.",
          };
        const checked = await verifyCampaignLevel(
          resolved,
          toCampaignManifest(plan),
          entry,
          signal,
        );
        if (checked.passed) {
          candidate.stage = prepared;
          candidate.outcome = checked.outcome;
        }
        return checked;
      },
      verifyCampaign: async ({ plan, stages, expectedRevision, signal }) => {
        let head = campaignHead(input, expectedRevision);
        if (!head)
          return {
            passed: false,
            witness: "The campaign changed before final verification.",
          };
        for (const { levelId, candidate } of stages) {
          if (candidate === committed.get(levelId)) continue;
          if (!candidate.stage)
            return {
              passed: false,
              witness: "Build and verify the missing level.",
              levelId,
            };
          head = attachStage(head, plan, candidate.stage, "creation");
        }
        return verifyProjectRoute(head, plan, signal);
      },
      commitLevel: async ({
        expectedRevision,
        signal,
        operationId,
        plan,
        level,
        candidate,
      }) => {
        const head = campaignHead(input, expectedRevision);
        if (!head || !candidate.stage || !candidate.outcome)
          return { status: "stale" };
        const project = attachStage(head, plan, candidate.stage, "creation");
        const receipt = await commitProject(input, {
          project,
          expectedRevision,
          signal,
          operationId,
        });
        if (receipt.status === "committed") committed.set(level.id, candidate);
        return receipt;
      },
      publishStage: (event, signal) => {
        signal.throwIfAborted();
        if (campaignHead(input, event.revision))
          return input.stageCommitted?.(event);
      },
      commitCompletion: async ({ expectedRevision, signal, operationId }) => {
        const head = campaignHead(input, expectedRevision);
        if (!head?.campaign) return { status: "stale" };
        const project: Project = {
          ...head,
          revision: head.revision + 1,
          campaign: { ...head.campaign, status: "verified" },
        };
        const final = await finishCampaign(handle, project, signal, {
          baseProject,
        });
        if (final.status === "partial") {
          terminalWitness = final.witness;
          throw new Error("The campaign route failed final verification.");
        }
        finished = true;
        return commitProject(input, {
          project,
          expectedRevision,
          signal,
          operationId,
        });
      },
    });

    const head = campaignHead(input, result.revision);
    if (
      result.status === "partial" &&
      result.revision !== input.project.revision &&
      head?.campaign?.status === "building" &&
      !input.signal.aborted
    ) {
      const project: Project = {
        ...head,
        revision: head.revision + 1,
        campaign: { ...head.campaign, status: "partial" },
      };
      const receipt = await commitProject(input, {
        project,
        expectedRevision: head.revision,
        signal: input.signal,
        operationId: `${handle.runId}:partial`,
      }).catch(() => undefined);
      if (receipt?.status === "committed") result.revision = receipt.revision;
      if (terminalWitness)
        result.failure = {
          reason: "verification",
          verification: { phase: "campaign", witness: terminalWitness },
        };
    }
    return freeAccess.attach(result);
  } finally {
    await finishWatching();
  }
}

function mergeSharedAsset(
  original: CampaignPlayableStage,
  replacement: CampaignPlayableStage,
  modelId: string,
): CampaignPlayableStage | undefined {
  const old = original.project.entities.find(({ id }) => id === modelId);
  const next = replacement.project.entities.find(({ id }) => id === modelId);
  if (!old || next?.stage !== "ready" || !next.geometry) return;
  const entity: Entity = {
    ...old,
    color: next.color,
    materialRole: next.materialRole,
    surface: next.surface,
    surfaceSlots: next.surfaceSlots,
    geometry: next.geometry,
    assetPolicy:
      old.assetPolicy === "new-only" || next.assetPolicy === "new-only"
        ? "new-only"
        : old.assetPolicy,
  };
  const entities = original.project.entities.map((item) =>
    item === old ? entity : item,
  );
  return { ...original, project: { ...original.project, entities } };
}

export async function editCampaignFromPrompt(
  input: CampaignClientInput & {
    scope: CampaignFollowUpScope;
    selectedEntity?: string;
    expectedRevision?: number;
  },
) {
  const started = performance.now();
  const { scope } = input;
  const expectedRevision = input.expectedRevision ?? input.project.revision;
  if (input.signal.aborted) return { status: "cancelled", calls: 0 } as const;
  const head = campaignHead(input, expectedRevision);
  if (!head || head.revision !== input.project.revision)
    return { status: "stale", calls: 0 } as const;
  if (!head.campaign?.plan)
    return { status: "unknown-target", calls: 0 } as const;
  const plan = compileCampaignPlan(head.campaign.plan);
  const shared =
    scope.kind === "shared-asset"
      ? head.campaign.sharedModels?.find(({ id }) => id === scope.id)
      : undefined;
  if (scope.kind === "shared-asset" && !shared)
    return { status: "unknown-target", calls: 0 } as const;
  const sharedMemberLevelIds = shared
    ? [shared.source, ...shared.instances].map(({ levelId }) => levelId)
    : undefined;
  const preview = previewCampaignFollowUp(
    plan,
    scope,
    expectedRevision,
    head.revision,
    sharedMemberLevelIds,
  );
  if (preview.status !== "ready")
    return { status: preview.status, calls: 0 } as const;
  const sourceId = shared?.source.levelId ?? scope.id;
  const target = plan.levels.find(({ id }) => id === sourceId);
  const original = stageFromProject(head, sourceId);
  if (!target || !original)
    return { status: "unknown-target", calls: 0 } as const;
  const selected =
    shared?.source.entityId ??
    original.project.entities.find(
      ({ id, stage }) => id === input.selectedEntity && stage === "ready",
    )?.id;
  if (playableStages(head, plan).length !== plan.levels.length)
    return {
      status: "failed",
      reason: "verification",
      witness:
        "Every level needs a verified route before applying a campaign edit.",
      calls: 0,
    } as const;

  const operationSignal = AbortSignal.any([
    input.signal,
    AbortSignal.timeout(CAMPAIGN_TIME_LIMIT_MS),
  ]);
  const budget = await startCampaign(input, operationSignal, { scope }).catch(
    (error: unknown) => {
      if (
        error instanceof EditorUpdateRequiredError ||
        error instanceof CampaignFreeAccessError
      )
        throw error;
      return undefined;
    },
  );
  if (!budget)
    return input.signal.aborted
      ? ({ status: "cancelled", calls: 0 } as const)
      : ({ status: "failed", reason: "admission", calls: 0 } as const);

  let finished = false;
  let prepared: Project | undefined;
  let terminalWitness: string | undefined;
  const freeAccess = freeAccessRecorder();
  try {
    const result = await runCampaignFollowUp<Candidate>({
      runId: budget.handle.runId,
      plan,
      expectedRevision,
      currentRevision: head.revision,
      sharedMemberLevelIds,
      scope,
      prompt: input.prompt,
      signal: input.signal,
      deadlineMs: Math.max(
        0,
        CAMPAIGN_TIME_LIMIT_MS - Math.ceil(performance.now() - started),
      ),
      admitInference: async () =>
        !campaignHead(input, expectedRevision)
          ? "stale"
          : budget.remainingCalls > 0
            ? "admitted"
            : "denied",
      infer: async ({ prompt, signal }) => {
        const draft = {
          ...original.project,
          id: head.id,
          revision: expectedRevision,
        };
        const instruction =
          scope.kind === "shared-asset"
            ? "Modify the selected source mesh and its base appearance. Preserve its placement and game behavior. Other levels keep their local positioning and surface overrides."
            : "Only this level may change. Keep the approved controller, shared asset bindings and carried gameplay modules.";
        const bindings = sharedBindingsInLevel(head, sourceId);
        const bindingInstructions = bindings.length
          ? [
              "Keep the existing entity IDs in these saved shared asset bindings:",
              ...bindings.map(
                ({ modelId, entityId, isSource }) =>
                  `${modelId}: ${entityId} is the ${isSource ? "source" : "instance"}. ${isSource && modelId === shared?.id ? "Edit this source mesh." : "Preserve its geometry."}`,
              ),
            ]
          : [];
        const { candidate } = await requestStage(
          budget.handle,
          input.connection.key,
          draft,
          [prompt, instruction, ...bindingInstructions].join("\n"),
          { stage: "generate", levelIndex: plan.levels.indexOf(target) },
          signal,
          {
            plan,
            selected,
            baseProject: input.project,
            scope,
          },
        ).catch(freeAccess.note);
        return candidate;
      },
      verify: async ({ candidate, signal }) => {
        if (
          !candidate.project ||
          (!candidate.verification && scope.kind === "level")
        )
          return {
            passed: false,
            witness:
              candidate.failure ??
              "Provide the revised level and its verification.",
          };

        const current = campaignHead(input, expectedRevision);
        if (!current)
          return {
            passed: false,
            witness: "The campaign changed during the edit.",
          };
        const replacement = {
          ...original,
          project: candidate.project,
          verification: candidate.verification ?? original.verification,
        };
        const stage = shared
          ? mergeSharedAsset(original, replacement, shared.source.entityId)
          : replacement;
        if (!stage)
          return {
            passed: false,
            witness:
              "Keep the selected shared asset as a ready editable source.",
          };

        const bindings = sharedBindingsInLevel(current, stage.levelId);
        const problem = stageProblem(current, stage, plan, target, {
          scope,
          bindings,
        });
        if (problem) return { passed: false, witness: problem };

        await ensureStageGeometry(stage, signal, {
          rebuild: true,
          bakeColors: candidate.bakeColors,
        });
        const instances = new Map(
          bindings.flatMap(({ isSource, entityId, source }) =>
            !isSource && source ? [[entityId, source] as const] : [],
          ),
        );
        const proposed = attachStage(
          current,
          plan,
          compactStageGeometry(stage, (id) => instances.get(id)),
          "follow-up",
        );
        if (!projectSchema.safeParse(proposed).success)
          return {
            passed: false,
            witness: "Keep shared asset links and scene references valid.",
          };
        const checked = await verifyProjectRoute(proposed, plan, signal);
        if (checked.passed) prepared = proposed;
        return checked;
      },
      commit: async ({ expectedRevision, signal, operationId }) => {
        if (!prepared || !campaignHead(input, expectedRevision))
          return { status: "stale" };
        const proposal = prepared;
        const final = await finishCampaign(budget.handle, proposal, signal, {
          followUp: true,
        });
        if (final.status === "partial") {
          terminalWitness = final.witness;
          throw new Error("The edited campaign failed final verification.");
        }
        finished = true;
        return commitProject(input, {
          project: proposal,
          expectedRevision,
          signal,
          operationId,
        });
      },
    });
    return terminalWitness
      ? ({
          status: "failed",
          reason: "verification",
          witness: terminalWitness,
          calls: result.calls,
        } as const)
      : freeAccess.attach(result);
  } finally {
    if (!finished) await cancelCampaign(budget.handle);
  }
}
