import type { Matrix4 } from "three";
import { isAssetId, requirePlaybackAsset } from "./asset-playback-catalog";
import type { AssetId } from "./asset-catalog";
import type { Entity } from "./protocol";

export const MIN_CATALOG_INSTANCES = 3;
const MAX_ASSETS = 8;
const MAX_INSTANCES_PER_ASSET = 48;

interface CatalogInstanceCandidate {
  readonly entity: Entity;
  readonly complete: boolean;
  readonly selected?: boolean;
  readonly bound?: boolean;
  readonly paletteColor?: string;
}

interface CatalogInstanceGroup {
  readonly assetId: AssetId;
  readonly ids: readonly string[];
}

function candidateAssetId({
  entity,
  complete,
  selected,
  bound,
  paletteColor,
}: CatalogInstanceCandidate): AssetId | undefined {
  const recipe = entity.geometry;
  if (
    !complete ||
    selected ||
    bound ||
    paletteColor ||
    entity.stage !== "ready" ||
    entity.behavior ||
    entity.light ||
    entity.attachment ||
    entity.surface ||
    entity.surfaceSlots?.length ||
    recipe?.kind !== "asset" ||
    recipe.detail === "coarse" ||
    recipe.tint ||
    recipe.animationClip ||
    recipe.partEdits?.length ||
    !isAssetId(recipe.assetId)
  )
    return;
  const asset = requirePlaybackAsset(recipe.assetId);
  if (asset.runtimeProfile || asset.materialProfile || asset.detailFamily)
    return;
  return recipe.assetId;
}

export function catalogStaticInstanceGroups(
  candidates: Iterable<CatalogInstanceCandidate>,
): CatalogInstanceGroup[] {
  const groups = new Map<AssetId, string[]>();
  for (const candidate of candidates) {
    const assetId = candidateAssetId(candidate);
    if (!assetId) continue;
    const ids = groups.get(assetId) ?? [];
    if (ids.length >= MAX_INSTANCES_PER_ASSET) continue;
    ids.push(candidate.entity.id);
    groups.set(assetId, ids);
  }
  return [...groups]
    .filter(([, ids]) => ids.length >= MIN_CATALOG_INSTANCES)
    .slice(0, MAX_ASSETS)
    .map(([assetId, ids]) => ({ assetId, ids }));
}

/** Three's instanced normal transform assumes orthogonal, nonmirrored axes. */
export function supportsCatalogInstanceMatrix(matrix: Matrix4): boolean {
  const e = matrix.elements;
  if (!e.every(Number.isFinite) || e[3] || e[7] || e[11] || e[15] !== 1)
    return false;
  const x = Math.hypot(e[0], e[1], e[2]);
  const y = Math.hypot(e[4], e[5], e[6]);
  const z = Math.hypot(e[8], e[9], e[10]);
  if (Math.min(x, y, z) < 1e-6) return false;
  const xy = (e[0] * e[4] + e[1] * e[5] + e[2] * e[6]) / (x * y);
  const xz = (e[0] * e[8] + e[1] * e[9] + e[2] * e[10]) / (x * z);
  const yz = (e[4] * e[8] + e[5] * e[9] + e[6] * e[10]) / (y * z);
  return (
    Math.max(Math.abs(xy), Math.abs(xz), Math.abs(yz)) <= 1e-6 &&
    matrix.determinant() > 0
  );
}
