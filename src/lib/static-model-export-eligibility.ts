import { isAssetId } from "./asset-playback-catalog";
import type { Entity, Project } from "./protocol";

const MAX_GENERATED_MODEL_BYTES = 2 * 1024 * 1024;
const ENTITY_COLOR = /^#[0-9a-fA-F]{6}$/;
const SHA256 = /^[a-f0-9]{64}$/;

function isCompleteEntity(entity: Entity): boolean {
  if (
    !entity ||
    entity.stage !== "ready" ||
    typeof entity.label !== "string" ||
    !entity.label.trim() ||
    typeof entity.color !== "string" ||
    !ENTITY_COLOR.test(entity.color)
  )
    return false;

  const geometry = entity.geometry;
  if (!geometry) return false;
  if (geometry.detail !== "refined") return false;

  switch (geometry.kind) {
    case "asset":
      return isAssetId(geometry.assetId);
    case "generated":
      return (
        !!geometry.model &&
        SHA256.test(geometry.model.sha256) &&
        Number.isSafeInteger(geometry.model.bytes) &&
        geometry.model.bytes > 0 &&
        geometry.model.bytes <= MAX_GENERATED_MODEL_BYTES
      );
    case "tree":
    case "mushroom":
    case "platform":
    case "arch":
    case "crystal":
    case "pond":
    case "flower":
    case "rock":
    case "custom":
    case "decal":
      return true;
    default:
      return false;
  }
}

export function selectedModelEntities(project: Project, entityId?: string) {
  return entityId === undefined
    ? project.entities
    : project.entities.filter(
        (entity) =>
          entity?.id === entityId ||
          (entity?.geometry?.kind === "decal" &&
            entity.geometry.targetId === entityId),
      );
}

/**
 * Static exports require a complete, fully refined snapshot. With no entity ID
 * the whole scene is the selection, so any ineligible entity rejects the export.
 */
export function canExportStaticModel(
  project: Project,
  entityId?: string,
): boolean {
  if (!project || !Array.isArray(project.entities) || !project.entities.length)
    return false;

  const selected = selectedModelEntities(project, entityId);
  if (!selected.length) return false;
  if (
    entityId !== undefined &&
    (typeof entityId !== "string" ||
      !selected.some((entity) => entity?.id === entityId))
  )
    return false;

  const ids = new Set<string>();
  for (const entity of selected) {
    if (
      !entity ||
      typeof entity.id !== "string" ||
      ids.has(entity.id) ||
      !isCompleteEntity(entity)
    )
      return false;
    ids.add(entity.id);
  }

  return true;
}

/** Animated exports additionally require an authored track in the selection. */
export function canExportAnimatedModel(
  project: Project,
  entityId?: string,
): boolean {
  if (
    !canExportStaticModel(project, entityId) ||
    !Array.isArray(project.game?.rules)
  )
    return false;

  const selectedIds = new Set(
    entityId === undefined
      ? project.entities.map((entity) => entity.id)
      : [entityId],
  );
  return project.game.rules.some(
    (rule) =>
      Array.isArray(rule?.actions) &&
      rule.actions.some(
        (action) =>
          action?.type === "animate_transform" &&
          selectedIds.has(action.entityId),
      ),
  );
}
