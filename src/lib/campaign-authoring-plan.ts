import { z } from "zod";
import { gameCampaignManifestSchema } from "./game-campaign";
import { gameModuleIdSchema } from "./game-modules";

export type BuildScope = "scene" | "campaign" | "assets";

const singleScene =
  /\b(?:single|one|same) (?:continuous |connected |seamless )?(?:scene|simulat(?:ion|or)|map|setting)\b|\b(?:continuous|connected|seamless) (?:world|map|scene|zones)\b/i;
const separateScenes =
  /\b(?:(?:separately|independently) (?:saved|loaded|editable) (?:levels?|stages?|acts?|maps?|scenes?)|(?:levels?|stages?|acts?|maps?|scenes?) (?:that are |are |stay )?(?:separately|independently) (?:saved|loaded|editable)|separate (?:saves|controllers|simulations|editor scenes|maps|level files)|loading screens? between|different controllers?|switch(?:ing)? (?:from .*? to .*? )?(?:controllers?|control (?:schemes|modes)))\b/i;
const explicitCampaign =
  /\b(?:multi[-\s]?(?:level|stage|act|floor|map)(?! (?:tower|building|structure|shelf|pyramid))|campaign(?! (?:logo|poster|sign|banner|ad)\b)|(?:across|between|into) (?:the )?(?:next|different|separate|multiple) (?:levels?|stages?|acts?|maps?))\b/i;
const countedStages =
  /\b(?:[2-9]|[1-9]\d|two|three|four|five|six|seven|eight|nine|ten|several|multiple|different|distinct|separate)[ -](?:distinct |separate |playable |story )?(?:levels?|stages?|acts?|floors?|worlds?|environments?|maps?)\b(?! (?:of |high|tall|deep|above|below|tower|building|structure|shelf|house|mansion))/i;
const namedStages =
  /\b(?:level|stage|act|floor) (?:[1-9]|one|two|three|first|second|third|i{1,3}|iv)\b/gi;
const carriedState =
  /\b(?:carry|carries|carried|carrying|persist|persistent|keep)\b[^.!?\n]{0,160}\b(?:into|across|between|throughout) (?:the )?(?:next |later |other |each |all )?(?:levels?|stages?|acts?|floors?|worlds?|maps?)\b/i;
const controllerChange =
  /\b(?:grid(?:-based)? (?:movement|controls?)|tile-based (?:movement|controls?)|continuous (?:movement|controls?)|platformer controls?)\b[^.!?]{0,160}\b(?:then|switch(?:ing)? to)\b[^.!?]{0,70}\b(?:grid|continuous|platforming|platformer|driving|flying)\b/i;
const assetCollection =
  /\b(?:[2-9]|[1-9]\d|two|three|four|five|six|seven|eight|nine|ten|several|multiple|many|a set of|a pack of|an assortment of|a collection of|an asset pack of) (?:editable |separate |original |shared |distinct |game |3d )?(?:assets|props|meshes|models)\b|\b(?:asset|prop) (?:pack|collection)\b/i;

/** Routing requires structural cues and runs before any inference is admitted. */
export function classifyBuildScope(prompt: string): BuildScope {
  const text = prompt
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(/\b(?:no|without|avoid|skip(?: the)?) (?:a )?campaign\b/gi, "");
  if (separateScenes.test(text)) return "campaign";
  if (!singleScene.test(text)) {
    const named = new Set(
      Array.from(text.toLowerCase().matchAll(namedStages), ([match]) => match),
    );
    if (
      explicitCampaign.test(text) ||
      countedStages.test(text) ||
      carriedState.test(text) ||
      controllerChange.test(text) ||
      named.size > 1
    )
      return "campaign";
  }
  return assetCollection.test(text) ? "assets" : "scene";
}

const { levels, transitions, ...manifestFields } =
  gameCampaignManifestSchema.shape;
const levelSummary = levels.element;
const transition = transitions.element;
const id = gameModuleIdSchema;
const description = z.string().trim().min(1).max(240);

/** Planning details are separate from the small, playable runtime manifest. */
export const campaignPlanSchema = z.strictObject({
  ...manifestFields,
  levels: z
    .array(
      levelSummary.extend({
        controller: z.enum(["grid", "continuous"]),
        entry: description,
        objectives: z.array(z.strictObject({ id, description })).min(1).max(6),
        dependsOn: z.array(id).max(5),
        sharedAssetIds: z.array(id).max(12),
      }),
    )
    .min(2)
    .max(6),
  transitions: z
    .array(transition.extend({ gate: description.optional() }))
    .min(1)
    .max(5),
  sharedAssets: z
    .array(
      z.strictObject({
        id,
        label: levelSummary.shape.label,
        description,
        priority: z.enum(["hero", "support"]),
        source: z.enum(["editable", "catalog-eligible"]),
      }),
    )
    .max(12),
});

export type CampaignPlan = z.infer<typeof campaignPlanSchema>;
export type CampaignLevelPlan = CampaignPlan["levels"][number];

export function toCampaignManifest(plan: CampaignPlan) {
  return gameCampaignManifestSchema.parse({
    version: plan.version,
    startLevelId: plan.startLevelId,
    levels: plan.levels.map(({ id, label }) => ({ id, label })),
    transitions: plan.transitions.map(({ id, fromLevelId, toLevelId }) => ({
      id,
      fromLevelId,
      toLevelId,
    })),
    finishLevelIds: plan.finishLevelIds,
    carry: plan.carry,
  });
}

export class CampaignPlanError extends Error {
  constructor() {
    super(
      "The campaign plan has invalid progression, dependencies, or shared assets.",
    );
    this.name = "CampaignPlanError";
  }
}

function unique(ids: readonly string[]) {
  return ids.length === new Set(ids).size;
}

export function compileCampaignPlan(value: unknown): CampaignPlan {
  const parsed = campaignPlanSchema.safeParse(value);
  if (!parsed.success) throw new CampaignPlanError();
  const plan = parsed.data;
  try {
    toCampaignManifest(plan);
  } catch {
    throw new CampaignPlanError();
  }

  const assetIds = plan.sharedAssets.map(({ id }) => id);
  if (
    !unique(assetIds) ||
    assetIds.some(
      (id) =>
        !plan.levels.some(({ sharedAssetIds }) => sharedAssetIds.includes(id)),
    )
  )
    throw new CampaignPlanError();

  const levelById = new Map(plan.levels.map((level) => [level.id, level]));
  const nextLevel = new Map(
    plan.transitions.map(({ fromLevelId, toLevelId }) => [
      fromLevelId,
      toLevelId,
    ]),
  );
  const ready = new Set<string>();
  const orderedLevels: CampaignLevelPlan[] = [];
  let levelId: string | undefined = plan.startLevelId;
  while (levelId !== undefined) {
    const level = levelById.get(levelId)!;
    if (
      !unique(level.dependsOn) ||
      level.dependsOn.some((id) => !ready.has(id)) ||
      !unique(level.sharedAssetIds) ||
      level.sharedAssetIds.some((id) => !assetIds.includes(id)) ||
      !unique(level.objectives.map(({ id }) => id))
    )
      throw new CampaignPlanError();
    orderedLevels.push(level);
    ready.add(levelId);
    levelId = nextLevel.get(levelId);
  }
  return { ...plan, levels: orderedLevels };
}

export const campaignFollowUpScopeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("level"), id }),
  z.strictObject({
    kind: z.literal("shared-asset"),
    id: z.string().regex(/^[\w-]{1,80}$/),
  }),
]);
export type CampaignFollowUpScope = z.infer<typeof campaignFollowUpScopeSchema>;

export function parseCampaignScopeReference(value: string) {
  const [kind, id, extra] = value.split(":");
  if (extra !== undefined) return;
  return campaignFollowUpScopeSchema.safeParse({ kind, id }).data;
}

/** Bind a preview to the project head that the edit must compare and swap. */
export function previewCampaignFollowUp(
  plan: CampaignPlan,
  scope: CampaignFollowUpScope,
  expectedRevision: number,
  currentRevision: number,
  sharedMemberLevelIds?: readonly string[],
) {
  if (
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 0 ||
    expectedRevision !== currentRevision
  )
    return { status: "stale" } as const;
  const affectedLevelIds = plan.levels
    .filter((level) =>
      scope.kind === "level"
        ? level.id === scope.id
        : (sharedMemberLevelIds?.includes(level.id) ??
          level.sharedAssetIds.includes(scope.id)),
    )
    .map(({ id }) => id);
  if (!affectedLevelIds.length) return { status: "unknown-target" } as const;
  return {
    status: "ready",
    scope,
    expectedRevision,
    affectedLevelIds,
  } as const;
}
