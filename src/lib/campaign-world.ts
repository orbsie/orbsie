import type { GameProgramEntry, GameProgramState } from "./game-program";
import type { CampaignFollowUpScope } from "./campaign-authoring-plan";
import type {
  GameSessionCheckpoint,
  GameSessionCheckpointEntry,
} from "./game-session";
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
    if (!geometry) return entity;
    const appearance = entity.geometry;
    const tint =
      appearance && "tint" in appearance ? appearance.tint : undefined;
    const variant =
      "tint" in geometry
        ? {
            ...geometry,
            tint:
              tint ?? (geometry.tint !== undefined ? entity.color : undefined),
          }
        : geometry;
    if (
      variant.kind === "generated" &&
      appearance?.kind === "generated" &&
      appearance.collision !== undefined
    )
      return {
        ...entity,
        geometry: { ...variant, collision: appearance.collision },
      };
    return { ...entity, geometry: variant };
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
  return [
    ...project.entities,
    ...project.campaign.levels.flatMap(({ scene }) => scene.entities),
  ];
}

export type CampaignPlaybackView = {
  ownerProjectId: string;
  project: Project;
  attempt: number;
  paused?: boolean;
  entry?: GameProgramEntry;
  checkpoint?: GameSessionCheckpointEntry;
  onCheckpoint: (checkpoint: GameSessionCheckpoint | null) => void;
  onWin: (state: GameProgramState) => void;
};

export type CampaignEditSelection = {
  projectId: string;
  scope: CampaignFollowUpScope;
};

const editorProjections = new WeakMap<Project, Map<string, Project>>();

/** Resolve a writable scope against the saved campaign, then project its view. */
export function campaignEditView(
  project: Project,
  scope: CampaignFollowUpScope,
) {
  const campaign = project.campaign;
  if (!campaign?.plan || !project.game) return;
  const source =
    scope.kind === "shared-asset"
      ? campaign.sharedModels?.find(({ id }) => id === scope.id)?.source
      : undefined;
  const levelId = scope.kind === "level" ? scope.id : source?.levelId;
  if (!levelId) return;
  let preview = project;
  if (levelId !== campaign.manifest.startLevelId) {
    let levels = editorProjections.get(project);
    if (!levels) editorProjections.set(project, (levels = new Map()));
    const existing = levels.get(levelId);
    const projected = existing ?? campaignLevelProject(project, levelId);
    if (!projected) return;
    if (!existing) levels.set(levelId, projected);
    preview = projected;
  }
  if (
    source &&
    !preview.entities.some(
      ({ id, stage }) => id === source.entityId && stage === "ready",
    )
  )
    return;
  return {
    scope,
    levelId,
    project: preview,
    sharedSourceId: source?.entityId,
  };
}

function editScopeKey(projectId: string) {
  return `orbsie.campaign.edit-scope.v1.${projectId}`;
}

export function readCampaignEditSelection(
  project: Project,
): CampaignEditSelection | undefined {
  if (!project.campaign?.plan) return;
  try {
    const value = window.sessionStorage.getItem(editScopeKey(project.id));
    const [kind, id, extra] = value?.split(":") ?? [];
    if (
      extra !== undefined ||
      !id ||
      (kind !== "level" && kind !== "shared-asset")
    )
      return;
    const scope: CampaignFollowUpScope = { kind, id };
    if (campaignEditView(project, scope))
      return { projectId: project.id, scope };
  } catch {
    // Tab storage may be unavailable.
  }
}

export function rememberCampaignEditSelection({
  projectId,
  scope,
}: CampaignEditSelection) {
  try {
    window.sessionStorage.setItem(
      editScopeKey(projectId),
      `${scope.kind}:${scope.id}`,
    );
  } catch {
    // The current scope still works without tab storage.
  }
}

type PlaybackState = {
  project: Project;
  playing: boolean;
  campaignPlayback?: CampaignPlaybackView;
  campaignEditSelection?: CampaignEditSelection;
};

export function activeCampaignEditView({
  project,
  campaignEditSelection,
}: PlaybackState) {
  const start = project.campaign?.manifest.startLevelId;
  return (
    (campaignEditSelection?.projectId === project.id
      ? campaignEditView(project, campaignEditSelection.scope)
      : undefined) ??
    (start
      ? campaignEditView(project, { kind: "level", id: start })
      : undefined)
  );
}

export function activeCampaignView(state: PlaybackState) {
  const view = state.campaignPlayback;
  if (state.playing && view?.ownerProjectId === state.project.id) return view;
}

export function renderedProject(state: PlaybackState) {
  return (
    (state.playing ? activeCampaignView(state) : activeCampaignEditView(state))
      ?.project ?? state.project
  );
}
