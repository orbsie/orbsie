import type { Entity, Project } from "./protocol";
import { requirePlaybackAsset } from "./asset-playback-catalog";
import { proceduralRecipeBounds } from "./geometry";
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

// Local bounds depend only on the geometry recipe. The project reducer keeps
// unchanged entity geometry by reference, so a scene update recomputes bounds
// only for entities whose recipe actually changed.
const localBoundsByRecipe = new WeakMap<
  NonNullable<Entity["geometry"]>,
  { bounds: LocalBounds | undefined }
>();
let placeholderBounds: { bounds: LocalBounds | undefined } | undefined;

function uncachedLocalEntityBounds(
  recipe: Entity["geometry"],
): LocalBounds | undefined {
  if (recipe?.kind === "asset") {
    const asset = requirePlaybackAsset(recipe.assetId);
    return normalizedBounds(asset.bounds.min, asset.bounds.max);
  }
  if (recipe?.kind === "generated" && recipe.model) {
    return normalizedBounds(recipe.model.bounds.min, recipe.model.bounds.max);
  }

  // This is also the geometry used for procedural objects and for an asset
  // placeholder while its model is unavailable. Bounds are measured from the
  // recipe's primitives; no mesh is built, so objects that are never drawn
  // (outside residency, or on the server) cost no geometry at all.
  const bounds = proceduralRecipeBounds(
    recipe?.kind === "generated" ? undefined : recipe,
  );
  return bounds && normalizedBounds(bounds.min, bounds.max);
}

function localEntityBounds(entity: Entity): LocalBounds | undefined {
  const recipe = entity.geometry;
  if (!recipe) {
    placeholderBounds ??= { bounds: uncachedLocalEntityBounds(undefined) };
    return placeholderBounds.bounds;
  }
  let cached = localBoundsByRecipe.get(recipe);
  if (!cached) {
    cached = { bounds: uncachedLocalEntityBounds(recipe) };
    localBoundsByRecipe.set(recipe, cached);
  }
  return cached.bounds;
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
