import { createHash } from "node:crypto";
import { z } from "zod";
import {
  campaignPlanSchema,
  compileCampaignPlan,
} from "@/lib/campaign-authoring-plan";
import { verifyCampaignRoute } from "@/lib/campaign-verification";
import { campaignLevelProject } from "@/lib/campaign-world";
import { projectSchema } from "@/lib/protocol";
import { createSceneBinding } from "@/lib/scene-binding";
import {
  apiError,
  boundedJSON,
  checkOrigin,
  HttpError,
} from "@/lib/server/auth";
import {
  abandonCampaignInference,
  cancelCampaignRunBudget,
  claimCampaignInference,
  completeCampaignInference,
  finishCampaignRunBudget,
  resolveCampaignRunIdentity,
  startCampaignRunBudget,
  type CampaignRunBinding,
} from "@/lib/server/campaign-run-budget";
import { generateCampaignStage } from "@/lib/server/campaign-stage-generation";
import { ensureCatalogRelease } from "@/lib/server/catalog-release";
import { DEEPSEEK_REQUEST_DEADLINE_MS } from "@/lib/server/deepseek-generation";
import { requireGenerationModel } from "@/lib/server/model-preflight";

export const maxDuration = 300;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const modelId = z.string().min(10).max(150).startsWith("deepseek/");
const userPrompt = z.string().trim().min(1).max(4000);
const ledgerHandle = z.object({
  runId: z.uuid(),
  projectId: z.string().min(1).max(80),
  model: modelId,
  baseRevision: z.number().int().nonnegative(),
  baseDigest: digest,
  requestFingerprint: digest,
});
const start = z.object({
  action: z.literal("start"),
  model: modelId,
  key: z.string().min(10).max(1024),
  prompt: userPrompt,
  project: projectSchema,
  scope: z.string().max(80).optional(),
});
const scene = z.object({
  action: z.literal("generate"),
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
  selected: z
    .string()
    .regex(/^[\w-]{1,80}$/)
    .optional(),
});
const finish = z.object({
  action: z.literal("finish"),
  handle: ledgerHandle,
  project: projectSchema,
  followUp: z.boolean().default(false),
});
const cancel = z.object({ action: z.literal("cancel"), handle: ledgerHandle });
const requestSchema = z.discriminatedUnion("action", [
  start,
  scene,
  finish,
  cancel,
]);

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
    await ensureCatalogRelease();
    const parsed = requestSchema.safeParse(
      await boundedJSON(request, 4 * 1024 * 1024),
    );
    if (!parsed.success)
      throw new HttpError(
        400,
        "Check the campaign request and its current revision.",
      );
    const data = parsed.data;
    const identity = await resolveCampaignRunIdentity(request);
    trialCookie = identity.trialCookie;
    if (data.action === "start") {
      await requireGenerationModel("openrouter", data.model, request.signal);
      const initial = await createSceneBinding(data.project);
      const binding: CampaignRunBinding = {
        identityHash: identity.identityHash,
        projectId: data.project.id,
        model: data.model,
        baseRevision: data.project.revision,
        baseDigest: initial.digest,
        requestFingerprint: createHash("sha256")
          .update(JSON.stringify([data.prompt, data.scope ?? null]))
          .digest("hex"),
      };
      const budget = await startCampaignRunBudget({
        ...binding,
        signal: request.signal,
      });
      const { identityHash: _identityHash, ...visibleBinding } = binding;
      return respond({
        handle: { ...visibleBinding, runId: budget.runId },
        expiresAt: budget.expiresAt,
        remainingCalls: budget.remainingCalls,
      });
    }
    const binding = { identityHash: identity.identityHash, ...data.handle };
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
      const campaign = data.project.campaign;
      if (!campaign?.plan || !campaign.entryVerification)
        throw new HttpError(
          422,
          "The campaign needs a verified starting level.",
        );
      const stages = campaign.plan.levels.flatMap(({ id }) => {
        const project = campaignLevelProject(data.project, id);
        const verification =
          id === campaign.manifest.startLevelId
            ? campaign.entryVerification
            : campaign.levels.find((level) => level.id === id)?.verification;
        return project && verification
          ? [{ levelId: id, project, verification }]
          : [];
      });
      const verified = await verifyCampaignRoute(
        campaign.manifest,
        stages,
        request.signal,
      );
      if (!verified.passed)
        return respond({ status: "partial", witness: verified.witness });
      await finishCampaignRunBudget({ ...binding, followUp: data.followUp });
      return respond({ status: "verified" });
    }
    if (data.plan) compileCampaignPlan(data.plan);
    if (
      data.capturePlan &&
      (data.coordinate.levelIndex !== 0 || data.coordinate.stage !== "generate")
    )
      throw new HttpError(
        400,
        "Only the first level starts a new campaign plan.",
      );
    if (data.capturePlan) {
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
    const admittedModel = await requireGenerationModel(
      "openrouter",
      binding.model,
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
      await completeCampaignInference(authority);
      return respond(candidate);
    } catch (error) {
      await abandonCampaignInference(authority).catch(() => {});
      throw error;
    }
  } catch (error) {
    return apiError(error);
  }
}
