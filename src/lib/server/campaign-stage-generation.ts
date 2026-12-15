import { z } from "zod";
import { gameVerificationPlanSchema } from "../game-verification-plan";
import { committed, type Project } from "../protocol";
import type { SceneCompletion } from "../scene-binding";
import {
  campaignPlanSchema,
  compileCampaignPlan,
  type CampaignPlan,
} from "../campaign-authoring-plan";
import { limitProviderOutputTokens } from "./deepseek-generation";
import type { CampaignProvider } from "./campaign-run-budget";
import { generateCommands } from "./generation";
import { generationMaxTokens } from "./generation-limits";
import { createGenerationObservation } from "./generation-observability";
import { materializeInitialAuthoringGeometry } from "./initial-authoring-geometry";
import type { requireGenerationModel } from "./model-preflight";

const campaignPlanInstruction = [
  'The first entry in "commands" must be {"type":"authoring_campaign_plan","plan":{...}}.',
  "Plan the complete campaign with separate linked levels, a concrete objective and entry in each level, and any shared editable meshes and carried inventory.",
  "After that one record, build only the starting level and emit a complete playable scene plus commit_revision with verification. Use stable object IDs so later levels can refer to the shared mesh. Finish the starting level before generating anything for later levels.",
  `Plan JSON schema: ${JSON.stringify(z.toJSONSchema(campaignPlanSchema, { reused: "ref" }))}`,
].join("\n");

export async function generateCampaignStage({
  provider = "openrouter",
  key,
  model,
  reasoningEffort,
  capabilities,
  prompt,
  project,
  capturePlan,
  catalogRuntimeProfile,
  catalogMaterialProfile,
  catalogDetailFamily,
  selected,
  signal,
}: {
  provider?: CampaignProvider;
  key: string;
  model: string;
  reasoningEffort?: "low" | "medium" | "high" | "xhigh";
  capabilities?: Awaited<
    ReturnType<typeof requireGenerationModel>
  >["capabilities"];
  prompt: string;
  project: Project;
  capturePlan: boolean;
  catalogRuntimeProfile?: string;
  catalogMaterialProfile?: string;
  catalogDetailFamily?: string;
  selected?: string;
  signal: AbortSignal;
}) {
  let plan: CampaignPlan | undefined;
  let completion: SceneCompletion | undefined;
  const maxTokens = limitProviderOutputTokens(
    provider,
    model,
    generationMaxTokens("campaign"),
  );
  const observation = createGenerationObservation({
    layer: "provider",
    requestId: crypto.randomUUID(),
    provider,
    admittedModel: model,
    requestedOutputTokens: maxTokens,
  });
  const records = await generateCommands({
    provider,
    key,
    model,
    ...(reasoningEffort && { reasoningEffort }),
    outputFormat: "json-object",
    observability: observation,
    maxTokens,
    capabilities,
    catalogRuntimeProfile,
    catalogMaterialProfile,
    catalogDetailFamily,
    browserModeling: true,
    surfaceSlotEditing: true,
    authoringNotes: true,
    prepareBackgroundReview: true,
    prompt,
    project,
    selected,
    signal,
    ...(capturePlan && {
      campaignPlan: {
        instruction: campaignPlanInstruction,
        accept(value) {
          plan = compileCampaignPlan(value);
        },
      },
    }),
    lifecycle: {
      onComplete(value) {
        completion = value;
      },
    },
  });
  const stream = records.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";
  let verification: z.infer<typeof gameVerificationPlanSchema> | undefined;
  try {
    for (;;) {
      const { value, done } = await stream.read();
      if (done) break;
      buffered += value;
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        if (!line) continue;
        const record = JSON.parse(line);
        if (record.type !== "commit_revision") continue;
        const parsed = gameVerificationPlanSchema.safeParse(
          record.verification,
        );
        if (parsed.success) verification = parsed.data;
      }
    }
  } finally {
    await stream.cancel().catch(() => undefined);
    stream.releaseLock();
  }
  signal.throwIfAborted();
  if (!completion || (capturePlan && !plan))
    return {
      ...(plan && { plan }),
      failure: `${provider === "openai" ? "OpenAI" : "DeepSeek"} did not finish a valid scene and campaign plan.`,
    };
  const finalProject = await materializeInitialAuthoringGeometry(
    completion.project,
    completion.provenance,
    completion.binding,
    signal,
    completion.initialReview?.bakeColors,
  );
  if (!finalProject)
    return {
      ...(plan && { plan }),
      failure: "A model in this level did not build as ready geometry.",
    };
  return {
    plan,
    project: committed(finalProject),
    verification,
    bakeColors: Object.fromEntries(completion.initialReview?.bakeColors ?? []),
  };
}
