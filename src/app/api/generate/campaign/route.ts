import {
  editorSceneStreamUnsupported,
  editorSceneStreamUpdateResponse,
} from "@/lib/editor-scene-stream";
import {
  CATALOG_DETAIL_FAMILY,
  CATALOG_DETAIL_HEADER,
} from "@/lib/catalog-detail-family.mjs";
import {
  CATALOG_SURFACE_PROFILE,
  CATALOG_MATERIAL_PROFILE_HEADER,
} from "@/lib/catalog-material-profile.mjs";
import {
  CATALOG_ARTICULATION_PROFILE,
  CATALOG_RUNTIME_PROFILE_HEADER,
} from "@/lib/catalog-runtime-profile.mjs";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  CATALOG_PLAYBACK_STREAM_HEADER,
  requirePlaybackAsset,
} from "@/lib/asset-playback-catalog";
import {
  campaignFollowUpScopeSchema,
  campaignPlanSchema,
  compileCampaignPlan,
  parseCampaignScopeReference,
} from "@/lib/campaign-authoring-plan";
import { campaignResumePrefix } from "@/lib/campaign-resume";
import { verifyCampaignRoute } from "@/lib/campaign-verification";
import { campaignLevelProject } from "@/lib/campaign-world";
import { projectSchema, type Project } from "@/lib/protocol";
import {
  createCampaignResumeDigest,
  createSceneBinding,
} from "@/lib/scene-binding";
import {
  apiError,
  boundedJSON,
  checkOrigin,
  HttpError,
} from "@/lib/server/auth";
import {
  abandonCampaignInference,
  CampaignRunBudgetError,
  CAMPAIGN_RESUME_FINGERPRINT_PREFIX,
  cancelCampaignRunBudget,
  claimCampaignInference,
  completeCampaignInference,
  finishCampaignRunBudget,
  resolveCampaignRunIdentity,
  startCampaignRunBudget,
  type CampaignProvider,
  type CampaignRunBinding,
} from "@/lib/server/campaign-run-budget";
import { generateCampaignStage } from "@/lib/server/campaign-stage-generation";
import { ensureCatalogRelease } from "@/lib/server/catalog-release";
import { DEEPSEEK_REQUEST_DEADLINE_MS } from "@/lib/server/deepseek-generation";
import { requireGenerationModel } from "@/lib/server/model-preflight";

export const maxDuration = 300;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const modelId = z.string().min(1).max(150);
const campaignProvider = z.enum(["openrouter", "openai"]);
const userPrompt = z.string().trim().min(1).max(4000);
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const scopePrefix = (scope?: string) =>
  scope ? `e1${hash(scope).slice(0, 24)}` : "c1";

const campaignModelAllowed = ({
  provider,
  model,
}: {
  provider?: CampaignProvider;
  model: string;
}) =>
  provider === "openai" ||
  (model.length >= 10 && model.startsWith("deepseek/"));

const ledgerHandle = z
  .object({
    runId: z.uuid(),
    projectId: z.string().min(1).max(80),
    provider: campaignProvider.optional(),
    model: modelId,
    baseRevision: z.number().int().nonnegative(),
    baseDigest: digest,
    requestFingerprint: digest,
  })
  .refine(campaignModelAllowed);
const start = z
  .object({
    action: z.literal("start"),
    provider: campaignProvider.default("openrouter"),
    model: modelId,
    key: z.string().min(10).max(1024),
    prompt: userPrompt,
    project: projectSchema,
    scope: z
      .string()
      .max(93)
      .refine((value) => Boolean(parseCampaignScopeReference(value)))
      .optional(),
    resume: z.uuidv4().optional(),
  })
  .refine(({ scope, resume }) => !(scope && resume))
  .refine(campaignModelAllowed);
const scene = z.object({
  action: z.literal("generate"),
  provider: campaignProvider.optional(),
  handle: ledgerHandle,
  key: z.string().min(10).max(1024),
  prompt: z.string().min(1).max(20_000),
  project: projectSchema,
  plan: campaignPlanSchema.optional(),
  coordinate: z.discriminatedUnion("stage", [
    z.object({
      stage: z.literal("generate"),
      levelIndex: z.number().int().min(0).max(5),
    }),
    z.object({
      stage: z.literal("repair"),
      levelIndex: z.number().int().min(0).max(5),
      repairAttempt: z.union([z.literal(1), z.literal(2)]),
    }),
  ]),
  capturePlan: z.boolean().default(false),
  baseProject: projectSchema.optional(),
  scope: campaignFollowUpScopeSchema.optional(),
  selected: z
    .string()
    .regex(/^[\w-]{1,80}$/)
    .optional(),
});
const finish = z.object({
  action: z.literal("finish"),
  provider: campaignProvider.optional(),
  handle: ledgerHandle,
  project: projectSchema,
  followUp: z.boolean().default(false),
  baseProject: projectSchema.optional(),
});
const cancel = z.object({
  action: z.literal("cancel"),
  provider: campaignProvider.optional(),
  handle: ledgerHandle,
});
const requestSchema = z.discriminatedUnion("action", [
  start,
  scene,
  finish,
  cancel,
]);

function preflightCampaignModel(
  provider: CampaignProvider,
  model: string,
  key: string,
  signal: AbortSignal,
) {
  return provider === "openai"
    ? requireGenerationModel(provider, model, signal, key)
    : requireGenerationModel(provider, model, signal);
}

async function requireResumeBase(
  base: Project | undefined,
  binding: CampaignRunBinding,
) {
  if (
    base?.id === binding.projectId &&
    base.revision === binding.baseRevision
  ) {
    const prefix = campaignResumePrefix(base);
    if (
      prefix &&
      (await createCampaignResumeDigest(base)) === binding.baseDigest
    )
      return { ...prefix, base };
  }
  throw new HttpError(
    409,
    "The saved campaign changed before it could resume.",
  );
}

function campaignEntry(project: Project) {
  const {
    campaign: _campaign,
    messages: _messages,
    revision: _revision,
    ...entry
  } = project;
  return entry;
}

function preservesResumePrefix(
  base: Project,
  current: Project,
  missing: readonly string[],
) {
  const saved = base.campaign;
  const campaign = current.campaign;
  if (
    !saved ||
    !campaign ||
    !isDeepStrictEqual(campaign.plan, saved.plan) ||
    !isDeepStrictEqual(campaign.manifest, saved.manifest) ||
    !isDeepStrictEqual(campaign.entryVerification, saved.entryVerification) ||
    !isDeepStrictEqual(campaignEntry(current), campaignEntry(base)) ||
    !isDeepStrictEqual(
      campaign.levels.slice(0, saved.levels.length),
      saved.levels,
    )
  )
    return false;

  const suffix = campaign.levels.slice(saved.levels.length);
  if (suffix.some(({ id }, index) => id !== missing[index])) return false;

  const models = new Map(
    (campaign.sharedModels ?? []).map((model) => [model.id, model]),
  );
  const savedModels = new Map(
    (saved.sharedModels ?? []).map((model) => [model.id, model]),
  );
  for (const [id, model] of savedModels) {
    const next = models.get(id);
    if (
      !next ||
      !isDeepStrictEqual(next.source, model.source) ||
      !isDeepStrictEqual(
        next.instances.slice(0, model.instances.length),
        model.instances,
      )
    )
      return false;
  }
  for (const [id, { instances }] of models) {
    const savedCount = savedModels.get(id)?.instances.length ?? 0;
    if (
      instances
        .slice(savedCount)
        .some(({ levelId }) => !missing.includes(levelId))
    )
      return false;
  }
  return true;
}

export async function POST(request: Request) {
  let trialCookie: string | undefined;
  function respond(data: unknown) {
    return Response.json(data, {
      headers: {
        "Cache-Control": "no-store",
        ...(trialCookie && { "Set-Cookie": trialCookie }),
      },
    });
  }
  try {
    checkOrigin(request);
    const body = await boundedJSON(request, 4 * 1024 * 1024);
    await ensureCatalogRelease();
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpError(
        400,
        "Check the campaign request and its current revision.",
      );
    const data = parsed.data;
    if (
      (data.action === "start" || data.action === "generate") &&
      editorSceneStreamUnsupported(request.headers)
    )
      return editorSceneStreamUpdateResponse();
    const identity = await resolveCampaignRunIdentity(request);
    trialCookie = identity.trialCookie;
    if (data.action === "start") {
      if (data.resume && !campaignResumePrefix(data.project))
        throw new HttpError(
          422,
          "Resume needs a saved playable campaign with levels still to build.",
        );
      const admitted = await preflightCampaignModel(
        data.provider,
        data.model,
        data.key,
        request.signal,
      );
      const baseDigest = data.resume
        ? await createCampaignResumeDigest(data.project)
        : (await createSceneBinding(data.project)).digest;
      const purpose = data.resume
        ? [data.resume.toLowerCase(), data.prompt]
        : data.prompt;
      const fingerprint = hash(
        data.provider === "openai"
          ? JSON.stringify([data.provider, purpose])
          : typeof purpose === "string"
            ? purpose
            : JSON.stringify(purpose),
      );
      const binding: CampaignRunBinding = {
        identityHash: identity.identityHash,
        projectId: data.project.id,
        provider: data.provider,
        model: data.provider === "openai" ? admitted.id : data.model,
        baseRevision: data.project.revision,
        baseDigest,
        requestFingerprint: (
          (data.resume
            ? CAMPAIGN_RESUME_FINGERPRINT_PREFIX
            : scopePrefix(data.scope)) + fingerprint
        ).slice(0, 64),
      };
      const budget = await startCampaignRunBudget({
        ...binding,
        signal: request.signal,
      });
      const {
        identityHash: _identityHash,
        provider: _provider,
        ...visibleBinding
      } = binding;
      return respond({
        handle: {
          ...visibleBinding,
          ...(data.provider === "openai" && { provider: data.provider }),
          runId: budget.runId,
        },
        expiresAt: budget.expiresAt,
        remainingCalls: budget.remainingCalls,
      });
    }
    const binding = { identityHash: identity.identityHash, ...data.handle };
    const provider = binding.provider ?? "openrouter";
    if (data.provider && data.provider !== provider)
      throw new HttpError(
        409,
        "The campaign connection changed during the run.",
      );
    const followUp = binding.requestFingerprint.startsWith("e1");
    const resume = binding.requestFingerprint.startsWith(
      CAMPAIGN_RESUME_FINGERPRINT_PREFIX,
    );
    if (!followUp && !resume && !binding.requestFingerprint.startsWith("c1"))
      throw new HttpError(
        409,
        "The campaign request does not match its admitted run.",
      );
    if (data.action === "cancel") {
      await cancelCampaignRunBudget(binding);
      return respond({ status: "cancelled" });
    }
    if (
      data.project.id !== binding.projectId ||
      data.project.revision < binding.baseRevision
    )
      throw new HttpError(
        409,
        "The campaign changed. Return to the latest saved version.",
      );
    if (data.action === "finish") {
      if (data.followUp !== followUp)
        throw new HttpError(
          409,
          "The campaign purpose changed during the run.",
        );
      const resumed = resume
        ? await requireResumeBase(data.baseProject, binding)
        : undefined;
      let resumeLevelIndices: number[] | undefined;
      if (resumed) {
        const missing = resumed.plan.levels.slice(resumed.nextIndex);
        if (
          !preservesResumePrefix(
            resumed.base,
            data.project,
            missing.map(({ id }) => id),
          )
        )
          throw new HttpError(
            409,
            "Resume must preserve the saved levels and campaign plan.",
          );
        resumeLevelIndices = missing.map(
          (_, offset) => resumed.nextIndex + offset,
        );
      }
      const campaign = data.project.campaign;
      if (!campaign?.plan || !campaign.entryVerification)
        throw new HttpError(
          422,
          "The campaign needs a verified starting level.",
        );
      const stages = (resumed?.plan ?? campaign.plan).levels.flatMap(
        ({ id }) => {
          const project = campaignLevelProject(data.project, id);
          const verification =
            id === campaign.manifest.startLevelId
              ? campaign.entryVerification
              : campaign.levels.find((level) => level.id === id)?.verification;
          return project && verification
            ? [{ levelId: id, project, verification }]
            : [];
        },
      );
      const verified = await verifyCampaignRoute(
        campaign.manifest,
        stages,
        request.signal,
      );
      if (!verified.passed)
        return respond({ status: "partial", witness: verified.witness });
      await finishCampaignRunBudget({
        ...binding,
        followUp,
        ...(resumeLevelIndices && { resumeLevelIndices }),
      });
      return respond({ status: "verified" });
    }
    const plan =
      data.plan && (resume ? data.plan : compileCampaignPlan(data.plan));
    const { levelIndex, stage } = data.coordinate;
    const firstLevel = levelIndex === 0 && stage === "generate";
    if (data.capturePlan && !firstLevel)
      throw new HttpError(
        400,
        "Only the first build can return a campaign plan.",
      );

    if (resume) {
      const prefix = await requireResumeBase(data.baseProject, binding);
      if (
        data.capturePlan ||
        data.scope ||
        data.selected ||
        data.project.campaign ||
        data.project.seed !== prefix.base.seed ||
        levelIndex < prefix.nextIndex ||
        !prefix.plan.levels[levelIndex] ||
        !isDeepStrictEqual(plan, prefix.plan)
      )
        throw new HttpError(
          409,
          "Resume can build only the missing levels in the saved campaign plan.",
        );
    } else if (followUp) {
      const scope = data.scope && `${data.scope.kind}:${data.scope.id}`;
      const base = data.baseProject;
      if (
        !scope ||
        !base?.campaign?.plan ||
        !data.scope ||
        !binding.requestFingerprint.startsWith(scopePrefix(scope)) ||
        data.capturePlan ||
        stage !== "generate"
      )
        throw new HttpError(
          409,
          "The edit does not match its admitted campaign scope.",
        );
      const basis = await createSceneBinding(base);
      const pinned = compileCampaignPlan(base.campaign.plan);
      const shared = base.campaign.sharedModels?.find(
        ({ id }) => id === data.scope?.id,
      );
      const target =
        data.scope.kind === "level" ? data.scope.id : shared?.source.levelId;
      const level = target && campaignLevelProject(base, target);
      if (
        basis.projectId !== binding.projectId ||
        basis.revision !== binding.baseRevision ||
        basis.digest !== binding.baseDigest ||
        !level ||
        pinned.levels[levelIndex]?.id !== target ||
        (data.scope.kind === "shared-asset" &&
          data.selected !== shared?.source.entityId)
      )
        throw new HttpError(
          409,
          "The campaign changed before this scoped edit.",
        );
      const expected = await createSceneBinding({
        ...level,
        id: base.id,
        revision: basis.revision,
      });
      const actual = await createSceneBinding(data.project);
      if (
        actual.digest !== expected.digest ||
        actual.revision !== expected.revision
      )
        throw new HttpError(
          409,
          "The scene does not match its saved level revision.",
        );
    } else {
      if (
        data.capturePlan !== firstLevel ||
        (firstLevel && (data.scope || data.baseProject)) ||
        (!firstLevel && !plan?.levels[levelIndex])
      )
        throw new HttpError(
          409,
          "This stage does not match the admitted campaign plan.",
        );
      if (firstLevel) {
        const initial = await createSceneBinding(data.project);
        if (
          initial.revision !== binding.baseRevision ||
          initial.digest !== binding.baseDigest
        )
          throw new HttpError(
            409,
            "The starting world changed before the campaign could begin.",
          );
      }
    }
    const admittedModel = await preflightCampaignModel(
      provider,
      binding.model,
      data.key,
      request.signal,
    );
    const claim = await claimCampaignInference({
      ...binding,
      ...data.coordinate,
      signal: request.signal,
    });
    const authority = { ...binding, claimToken: claim.claimToken };
    const timeout = Math.max(
      1,
      Math.min(
        DEEPSEEK_REQUEST_DEADLINE_MS - 15_000,
        claim.expiresAt.getTime() - Date.now(),
      ),
    );
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(timeout),
    ]);
    try {
      const candidate = await generateCampaignStage({
        catalogDetailFamily:
          request.headers.get(CATALOG_DETAIL_HEADER) === CATALOG_DETAIL_FAMILY
            ? CATALOG_DETAIL_FAMILY
            : undefined,
        catalogMaterialProfile:
          request.headers.get(CATALOG_MATERIAL_PROFILE_HEADER) ===
          CATALOG_SURFACE_PROFILE
            ? CATALOG_SURFACE_PROFILE
            : undefined,
        catalogRuntimeProfile:
          request.headers.get(CATALOG_RUNTIME_PROFILE_HEADER) ===
          CATALOG_ARTICULATION_PROFILE
            ? CATALOG_ARTICULATION_PROFILE
            : undefined,
        provider,
        key: data.key,
        model: binding.model,
        capabilities: admittedModel.capabilities,
        project: data.project,
        prompt: data.prompt,
        selected: data.selected,
        capturePlan: data.capturePlan,
        signal,
      });
      signal.throwIfAborted();
      if ("failure" in candidate) {
        await abandonCampaignInference(authority);
        return respond(candidate);
      }
      // The scene has already been validated against the server registry. Send
      // only playback records referenced by it, in a format the caller accepts.
      const ids =
        request.headers.get(CATALOG_PLAYBACK_STREAM_HEADER) === "1"
          ? new Set(
              candidate.project.entities.flatMap(({ geometry }) =>
                geometry?.kind === "asset" ? [geometry.assetId] : [],
              ),
            )
          : undefined;
      const catalogPlayback = ids?.size
        ? {
            schemaVersion: "orbsie.asset-catalog/v1",
            assets: Array.from(ids, requirePlaybackAsset),
          }
        : undefined;
      await completeCampaignInference(authority);
      return respond({ ...candidate, catalogPlayback });
    } catch (error) {
      await abandonCampaignInference(authority).catch(() => {});
      throw error;
    }
  } catch (error) {
    if (error instanceof CampaignRunBudgetError)
      return apiError(
        new HttpError(error.code === "exhausted" ? 429 : 409, error.message),
      );
    return apiError(error);
  }
}
