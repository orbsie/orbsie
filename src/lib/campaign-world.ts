import type { GameProgramEntry, GameProgramState } from "./game-program";
import type { Entity, Project } from "./protocol";

type Campaign = NonNullable<Project["campaign"]>;
type CampaignScene = Pick<
  Project,
  "entities" | "groups" | "levelLayouts" | "environment" | "game"
>;

function levelScene(project: Project, campaign: Campaign, levelId: string) {
  if (levelId === campaign.manifest.startLevelId)
    return { scene: project as CampaignScene, revision: project.revision };
  return campaign.levels.find(({ id }) => id === levelId);
}

function withSharedModels(
  project: Project,
  campaign: Campaign,
  levelId: string,
  entities: Entity[],
) {
  const geometries = new Map<string, Entity["geometry"]>();
  for (const model of campaign.sharedModels ?? []) {
    const source = levelScene(project, campaign, model.source.levelId);
    const geometry = source?.scene.entities.find(
      ({ id }) => id === model.source.entityId,
    )?.geometry;
    if (!geometry) continue;
    for (const instance of model.instances) {
      if (instance.levelId === levelId)
        geometries.set(instance.entityId, geometry);
    }
  }
  if (!geometries.size) return entities;
  return entities.map((entity) => {
    const geometry = geometries.get(entity.id);
    return geometry ? { ...entity, geometry } : entity;
  });
}

export function campaignLevelProject(
  project: Project,
  levelId: string,
): Project | undefined {
  const campaign = project.campaign;
  if (!campaign) return;
  const level = levelScene(project, campaign, levelId);
  const title = campaign.manifest.levels.find(
    ({ id }) => id === levelId,
  )?.label;
  if (!level?.scene.game || !title) return;
  const { entities, groups, levelLayouts, environment, game } = level.scene;
  const { campaign: _campaign, ...base } = project;
  return {
    ...base,
    // This projection is a renderer identity and is never written as a project.
    id: `${base.id.slice(0, 44)}:level:${levelId}`,
    title,
    revision: level.revision,
    entities: withSharedModels(project, campaign, levelId, entities),
    groups,
    levelLayouts,
    environment,
    game,
    messages: [],
  };
}

/** Include the assets of every playable stage in the same downloaded package. */
export function projectPlaybackEntities(project: Project): Entity[] {
  if (!project.campaign) return project.entities;
  const results: Entity[] = [...project.entities];
  for (const { id } of project.campaign.manifest.levels) {
    const level = campaignLevelProject(project, id);
    if (level) results.push(...level.entities);
  }
  return results;
}

export type CampaignPlaybackView = {
  ownerProjectId: string;
  project: Project;
  attempt: number;
  entry?: GameProgramEntry;
  onWin: (state: GameProgramState) => void;
};

type PlaybackState = {
  project: Project;
  playing: boolean;
  campaignPlayback?: CampaignPlaybackView;
};

export function activeCampaignView(state: PlaybackState) {
  const view = state.campaignPlayback;
  if (state.playing && view?.ownerProjectId === state.project.id) return view;
}

export function renderedProject(state: PlaybackState) {
  return activeCampaignView(state)?.project ?? state.project;
}
