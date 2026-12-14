import { MAX_SCENE_GAMEPLAY_SUITES } from "../interaction-prefabs";
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { send } from "@vercel/queue";
import { z } from "zod";
import { needsGameplayVerification } from "../authoring-game-intent";
import { browserProceduralSourceSchema } from "../browser-procedural";
import { gameVerificationPlanSchema } from "../game-verification-plan";
import { isRecommendedModel } from "../model-modes";
import { compactSceneGeometry, entitySchema, projectSchema } from "../protocol";
import { createSceneBinding, type SceneCompletion } from "../scene-binding";
import { MAX_SCENE_ENTITIES } from "../scene-transform";
import {
  admitBoundAuthoringReview,
  extendedAuthoringConfigured,
} from "./authoring-run-admission";
import {
  abandonDetachedAuthoringJob,
  readDetachedAuthoringJob,
} from "./authoring-run-ledger";
import { ensureCatalogRelease } from "./catalog-release";
import {
  DEEPSEEK_REQUEST_DEADLINE_MS,
  deepSeekOutputLimit,
} from "./deepseek-generation";
import {
  detachedReviewFeedback,
  prepareDetachedReviewCandidate,
  runDetachedReviewPass,
} from "./detached-authoring-review";
import { verifyDetachedGameplay } from "./detached-gameplay-verification";
import { generationRequestId } from "./generation-observability";
import { materializeInitialAuthoringGeometry } from "./initial-authoring-geometry";
import {
  parseGenerationFormatOverrides,
  resolveGenerationOutputFormat,
} from "./generation-output-format";
import { requireGenerationModel } from "./model-preflight";
import {
  executeSceneReview,
  type SceneReviewExecutionResult,
} from "./scene-review-execution";

export const DURABLE_REVIEW_TOPIC = "orbsie-extended-review-v1";
const MAX_SEALED_BYTES = 768 * 1024;
const KEY_DOMAIN = "orbsie-extended-review-v1";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HANDOFF_TIMEOUT_MS = 3500;
const HANDOFF_TIME_RESERVE_MS = 5000;
const FIRST_REVIEW_GRACE_SECONDS = 35;

export const detachedReviewWakeupSchema = z.strictObject({
  runId: z.uuidv4(),
  jobId: z.uuidv4(),
});
type Wakeup = z.infer<typeof detachedReviewWakeupSchema>;
type Checkpoint = Wakeup & { revision: number; digest: string };
type Handoff = {
  runId: string;
  remainingTimeMs: number;
  expiresAt: number;
  signal: AbortSignal;
};

const contextSchema = z.strictObject({
  key: z.string().min(10).max(1024),
  prompt: z.string().min(1).max(4000),
  selected: entitySchema.shape.id.optional(),
  browserModeling: z.boolean(),
  surfaceSlotEditing: z.boolean(),
  gameplayPlans: z
    .array(gameVerificationPlanSchema)
    .min(1)
    .max(MAX_SCENE_GAMEPLAY_SUITES)
    .optional(),
});
export type DurableReviewContext = z.infer<typeof contextSchema>;
const initialSchema = z.strictObject({
  provenance: z
    .array(
      z.tuple([
        entitySchema.shape.id,
        z.strictObject({
          source: browserProceduralSourceSchema,
          sourceHash: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .optional(),
          collision: z.enum(["none", "platform"]),
          detail: z.enum(["coarse", "refined"]),
          tint: entitySchema.shape.color.optional(),
        }),
      ]),
    )
    .max(MAX_SCENE_ENTITIES),
  bakeColors: z
    .array(z.tuple([entitySchema.shape.id, entitySchema.shape.color]))
    .max(MAX_SCENE_ENTITIES),
});
const payloadSchema = contextSchema.extend({
  project: projectSchema,
  initial: initialSchema.optional(),
  feedback: z
    .string()
    .min(1)
    .max(64 * 1024),
});

function encryptionKey() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 16)
    throw Error("Background review authority is unavailable.");
  return createHmac("sha256", secret).update(KEY_DOMAIN).digest();
}

function associatedData({ runId, jobId, revision, digest }: Checkpoint) {
  return Buffer.from(
    JSON.stringify([KEY_DOMAIN, runId, jobId, revision, digest]),
  );
}

function sealDetachedReview(checkpoint: Checkpoint, value: unknown) {
  const bytes = Buffer.from(JSON.stringify(value));
  if (
    Math.ceil(((bytes.length + NONCE_BYTES + TAG_BYTES) * 4) / 3) >
    MAX_SEALED_BYTES
  )
    return;
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(associatedData(checkpoint));
  return Buffer.concat([
    nonce,
    cipher.update(bytes),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64url");
}

function openDetachedReview(checkpoint: Checkpoint, payload: string) {
  try {
    if (payload.length > MAX_SEALED_BYTES || !/^[A-Za-z0-9_-]+$/.test(payload))
      return;
    const bytes = Buffer.from(payload, "base64url");
    if (bytes.length <= NONCE_BYTES + TAG_BYTES) return;
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(),
      bytes.subarray(0, NONCE_BYTES),
    );
    decipher.setAAD(associatedData(checkpoint));
    decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
    const text = Buffer.concat([
      decipher.update(bytes.subarray(NONCE_BYTES, -TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
    const parsed = payloadSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    // Credential or scene details never leave the worker on decryption failure.
  }
}

export function durableAuthoringReviewConfigured() {
  return (
    process.env.ORBSIE_DURABLE_REVIEW_QUEUE === "1" &&
    !!process.env.DATABASE_URL &&
    !!process.env.BETTER_AUTH_SECRET &&
    extendedAuthoringConfigured()
  );
}

async function prepareCheckpoint(
  wakeup: Wakeup,
  context: DurableReviewContext,
  result: SceneReviewExecutionResult,
) {
  const project = await prepareDetachedReviewCandidate(result);
  if (!project) return;
  if (
    needsGameplayVerification(
      context.prompt,
      project,
      project,
      false,
      !!context.gameplayPlans,
      false,
    ) &&
    !project.game
  )
    return;
  if (project.game && !context.gameplayPlans) return;
  const payload = sealDetachedReview(
    { ...wakeup, ...result.binding },
    {
      ...context,
      project: compactSceneGeometry(project),
      feedback: detachedReviewFeedback(result).slice(0, 64 * 1024),
    },
  );
  return payload ? { jobId: wakeup.jobId, payload } : undefined;
}

/** Publish only a wakeup. The authoritative checkpoint is attached to the review transaction. */
export async function queueDetachedAuthoringReview(
  input: Handoff & {
    context: DurableReviewContext;
    result: SceneReviewExecutionResult;
  },
) {
  if (!canHandoff(input)) return;
  const wakeup = { runId: input.runId, jobId: randomUUID() };
  const checkpoint = await prepareCheckpoint(
    wakeup,
    input.context,
    input.result,
  );
  return checkpoint && publishHandoff(input, wakeup, checkpoint.payload, 2);
}

/** Give the live editor time to inspect first. The queue can claim the same slot if the tab closes. */
export async function queueInitialAuthoringReview(
  input: Handoff & {
    context: Omit<DurableReviewContext, "gameplayPlans">;
    completion: SceneCompletion;
  },
) {
  if (
    !canHandoff(input) ||
    input.expiresAt - Date.now() < (FIRST_REVIEW_GRACE_SECONDS + 25) * 1000
  )
    return;
  const { initialReview, project, binding, provenance } = input.completion;
  if (
    !initialReview ||
    (!project.game && initialReview.gameplayRequired) ||
    (project.game && !initialReview.gameplayPlans.length)
  )
    return;
  const wakeup = { runId: input.runId, jobId: randomUUID() };
  const payload = sealDetachedReview(
    { ...wakeup, ...binding },
    {
      ...input.context,
      ...(initialReview.gameplayPlans.length
        ? { gameplayPlans: initialReview.gameplayPlans }
        : {}),
      project: compactSceneGeometry(project),
      feedback:
        "Inspect the first committed scene against the user's request. Verify the core shape or gameplay before adding detail.",
      initial: {
        provenance: [...provenance],
        bakeColors: [...initialReview.bakeColors],
      },
    },
  );
  if (payload)
    return publishHandoff(input, wakeup, payload, FIRST_REVIEW_GRACE_SECONDS);
}

function canHandoff(input: Handoff) {
  return (
    durableAuthoringReviewConfigured() &&
    !input.signal.aborted &&
    input.remainingTimeMs >= HANDOFF_TIME_RESERVE_MS
  );
}

async function publishHandoff(
  input: Handoff,
  wakeup: Wakeup,
  payload: string,
  delaySeconds: number,
) {
  if (input.signal.aborted) return;
  const timeout = AbortSignal.timeout(HANDOFF_TIMEOUT_MS);
  const wait = AbortSignal.any([timeout, input.signal]);
  const options = {
    region: "iad1" as const,
    retentionSeconds: Math.max(
      60,
      Math.ceil((input.expiresAt - Date.now()) / 1000),
    ),
    idempotencyKey: wakeup.jobId,
    delaySeconds,
  };
  // Closing the scheduling window leaves the in-invocation path available.
  // A late wakeup has no authority until the checkpoint transaction commits.
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const stopWaiting = () => resolve(undefined);
  try {
    wait.addEventListener("abort", stopWaiting, { once: true });
    if (wait.aborted) return;
    return await Promise.race([
      send(DURABLE_REVIEW_TOPIC, wakeup, options).then(() => ({
        jobId: wakeup.jobId,
        payload,
      })),
      promise,
    ]);
  } finally {
    wait.removeEventListener("abort", stopWaiting);
  }
}

export async function processDetachedAuthoringReview(
  wakeup: Wakeup,
): Promise<"next" | "waiting" | "done"> {
  const started = Date.now();
  if (!durableAuthoringReviewConfigured()) return "done";
  const lookupSignal = AbortSignal.timeout(15_000);
  const job = await readDetachedAuthoringJob(
    wakeup.runId,
    wakeup.jobId,
    lookupSignal,
  );
  if (job.kind !== "ready") return job.kind === "waiting" ? "waiting" : "done";
  const deadline = Math.min(
    job.expiresAt,
    started +
      (deepSeekOutputLimit("openrouter", job.binding.model)
        ? DEEPSEEK_REQUEST_DEADLINE_MS - 5_000
        : 175_000),
  );
  const abandon = () =>
    abandonDetachedAuthoringJob(
      {
        ...wakeup,
        revision: job.revision,
        digest: job.digest,
        remainingReviewSlots: job.remainingReviewSlots,
      },
      AbortSignal.timeout(10_000),
    );
  if (deadline <= Date.now()) {
    await abandon();
    return "done";
  }
  const signal = AbortSignal.timeout(deadline - Date.now());
  await ensureCatalogRelease();
  const payload = openDetachedReview({ ...wakeup, ...job }, job.payload);
  if (
    !payload ||
    payload.project.id !== job.binding.projectId ||
    payload.project.revision !== job.revision
  ) {
    await abandon();
    return "done";
  }
  const { project: saved, feedback, initial, ...context } = payload;
  const project = initial
    ? await materializeInitialAuthoringGeometry(
        saved,
        new Map(initial.provenance),
        job,
        signal,
        new Map(initial.bakeColors),
      )
    : saved;
  if (!project) {
    await abandon();
    return "done";
  }
  const binding = await createSceneBinding(project);
  if (binding.digest !== job.digest) {
    await abandon();
    return "done";
  }
  const { model } = job.binding;
  const catalogModel = await requireGenerationModel(
    "openrouter",
    model,
    signal,
  );
  const outputFormat = resolveGenerationOutputFormat({
    provider: "openrouter",
    model,
    capabilities: catalogModel.capabilities,
    overrides: parseGenerationFormatOverrides(),
  });
  const result = await runDetachedReviewPass({
    project,
    binding,
    available: job.remainingReviewSlots,
    remainingTimeMs: () => deadline - Date.now(),
    signal,
    verifyGameplay: (project, signal) =>
      verifyDetachedGameplay(
        project,
        context.gameplayPlans ?? [],
        context.prompt,
        signal,
      ),
    admit: (_project, reviewPhase, signal) =>
      admitBoundAuthoringReview({
        binding: job.binding,
        expectedBinding: binding,
        runId: wakeup.runId,
        detachedJobId: wakeup.jobId,
        expectedRemainingReviewSlots: job.remainingReviewSlots,
        reviewPhase,
        signal,
      }),
    execute: (project, phase, signal, gameplay) =>
      executeSceneReview({
        provider: "openrouter",
        model,
        ...(isRecommendedModel(model) ? { effort: "low" as const } : {}),
        requestId: generationRequestId(),
        outputFormat,
        capabilities: catalogModel.capabilities,
        project,
        phase,
        signal,
        key: context.key,
        prompt: context.prompt,
        selected: context.selected,
        browserModeling: context.browserModeling,
        surfaceSlotEditing: context.surfaceSlotEditing,
        feedback: gameplay ? `${feedback}\n${gameplay.feedback}` : feedback,
      }),
    prepareNext: (result) =>
      prepareCheckpoint(wakeup, context, result).catch(() => undefined),
  });
  if (result.reason === "revised" && result.queued) return "next";
  // An admission conflict can mean a duplicate delivery found a live pass.
  // Leave that pass and its future checkpoint under the original lease.
  if (result.reason === "admission-rejected") return "waiting";
  await abandon();
  return "done";
}
