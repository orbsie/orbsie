import type { Entity, Project } from "./protocol";
import { requirePlaybackAsset } from "./asset-playback-catalog";
import { entityGeometry } from "./geometry";
import { resolveRuntimeScene } from "./scene-runtime";
import {
  transformBounds,
  type LocalBounds,
  type ResolvedScene,
} from "./scene-transform";
import type { WorldNavigationBounds } from "./world-navigation";

export type WorldNavigationEntityBounds = ReadonlyMap<
  string,
  WorldNavigationBounds | undefined
>;

function normalizedBounds(
  min: readonly number[],
  max: readonly number[],
): LocalBounds | undefined {
  if (
    min.length !== 3 ||
    max.length !== 3 ||
    !min.every(Number.isFinite) ||
    !max.every(Number.isFinite) ||
    min.some((value, axis) => value > max[axis])
  )
    return undefined;
  return {
    min: [min[0], min[1], min[2]],
    max: [max[0], max[1], max[2]],
  };
}

function localEntityBounds(entity: Entity): LocalBounds | undefined {
  if (entity.geometry?.kind === "asset") {
    const asset = requirePlaybackAsset(entity.geometry.assetId);
    return normalizedBounds(asset.bounds.min, asset.bounds.max);
  }
  if (entity.geometry?.kind === "generated" && entity.geometry.model) {
    return normalizedBounds(
      entity.geometry.model.bounds.min,
      entity.geometry.model.bounds.max,
    );
  }

  // This is also the geometry used for procedural objects and for an asset
  // placeholder while its model is unavailable.
  const geometry = entityGeometry(
    entity.geometry?.kind === "generated"
      ? { ...entity, geometry: undefined }
      : entity,
  );
  try {
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box) return undefined;
    return normalizedBounds(box.min.toArray(), box.max.toArray());
  } finally {
    geometry.dispose();
  }
}

function movingWorldBounds(
  entity: Entity,
  bounds: WorldNavigationBounds,
): WorldNavigationBounds {
  if (entity.stage !== "ready" || entity.behavior?.type !== "move")
    return bounds;
  const amplitude = entity.behavior.amplitude ?? 0.5;
  const axis = entity.behavior.axis ?? "y";
  const axisIndex = axis === "x" ? 0 : axis === "y" ? 1 : 2;
  const min = [...bounds.min] as [number, number, number];
  const max = [...bounds.max] as [number, number, number];
  min[axisIndex] -= amplitude;
  max[axisIndex] += amplitude;
  return { min, max };
}

function entityWorldNavigationBounds(
  scene: ResolvedScene,
  entity: Entity,
): WorldNavigationBounds | undefined {
  const worldMatrix = scene.entities.get(entity.id)?.worldMatrix;
  if (!worldMatrix) return undefined;
  try {
    const local = localEntityBounds(entity);
    return local && transformBounds(worldMatrix, local);
  } catch {
    // Geometry without usable bounds cannot be framed or culled.
    return undefined;
  }
}

/**
 * Resolve drawable bounds for every entity stage. Entries with unknown or
 * invalid bounds are kept in the map with `undefined` so visibility callers
 * can conservatively leave those entities drawable.
 */
export function worldNavigationBoundsByEntity(
  project: Project,
  options: { includeMotion?: boolean } = {},
): WorldNavigationEntityBounds {
  const boundsByEntity = new Map<string, WorldNavigationBounds | undefined>(
    project.entities.map((entity) => [entity.id, undefined]),
  );
  try {
    const scene = resolveRuntimeScene(project);
    for (const entity of project.entities) {
      const world = entityWorldNavigationBounds(scene, entity);
      if (!world) continue;
      boundsByEntity.set(
        entity.id,
        options.includeMotion === false
          ? world
          : movingWorldBounds(entity, world),
      );
    }
  } catch {
    // Invalid graph data leaves every entity conservatively visible.
  }
  return boundsByEntity;
}

/** Resolve committed ready-entity bounds through their complete group transforms. */
export function committedWorldNavigationBounds(
  project: Project,
): WorldNavigationBounds[] {
  try {
    const scene = resolveRuntimeScene(project);
    const bounds: WorldNavigationBounds[] = [];
    for (const entity of project.entities) {
      if (entity.stage !== "ready") continue;
      const world = entityWorldNavigationBounds(scene, entity);
      if (world) bounds.push(world);
    }
    return bounds;
  } catch {
    return [];
  }
}

/** Fit one committed object, including its full bounded editor motion. */
export function selectedWorldNavigationBounds(
  project: Project,
  selectedId: string | undefined,
): WorldNavigationBounds | undefined {
  if (!selectedId) return undefined;
  const entity = project.entities.find(({ id }) => id === selectedId);
  if (entity?.stage !== "ready") return undefined;
  try {
    const world = entityWorldNavigationBounds(
      resolveRuntimeScene(project),
      entity,
    );
    if (!world) return undefined;
    const moving = movingWorldBounds(entity, world);
    return normalizedBounds(moving.min, moving.max);
  } catch {
    return undefined;
  }
}
