import { compileCampaignPlan } from "./campaign-authoring-plan";
import type { Project } from "./protocol";

/** Identify an incomplete saved prefix. Callers still need to replay its proofs. */
export function campaignResumePrefix(project: Project) {
  const { campaign, game } = project;
  if (
    !game ||
    !campaign?.plan ||
    !campaign.entryVerification ||
    (campaign.status !== "partial" && campaign.status !== "building")
  )
    return;

  try {
    const plan = compileCampaignPlan(campaign.plan);
    const nextIndex = campaign.levels.length + 1;
    if (
      nextIndex >= plan.levels.length ||
      campaign.levels.some(({ revision }) => revision > project.revision)
    )
      return;

    const prefix = plan.levels.slice(0, nextIndex);
    if (
      prefix
        .slice(1)
        .some(
          ({ id }) =>
            !campaign.levels.some(
              (level) => level.id === id && Boolean(level.verification),
            ),
        )
    )
      return;

    return { plan, levelIds: prefix.map(({ id }) => id), nextIndex };
  } catch {
    return;
  }
}
