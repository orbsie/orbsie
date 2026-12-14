import type { CatalogAsset } from "./asset-catalog";

export const CATALOG_REFERENCE_VERSION = "orbsie.catalog-reference/v1";
export const CATALOG_STYLES = ["stylized", "realistic", "other"] as const;
export const MAX_CATALOG_PREFERENCES = 100;
export type CatalogStyle = (typeof CATALOG_STYLES)[number];

export function catalogStyleFor(asset: CatalogAsset): CatalogStyle {
  if (
    asset.id.startsWith("polyhaven.realistic.") ||
    asset.tags.some((tag) => /^(?:realistic|photorealistic)$/i.test(tag))
  )
    return "realistic";
  if (
    /^(?:kenney|kaykit|quaternius|assetquest)\./.test(asset.id) ||
    asset.tags.some((tag) => /^(?:stylized|low[- ]poly)$/i.test(tag))
  )
    return "stylized";
  return "other";
}

/** Versioned projection of approved metadata. Legacy models stand as singleton families. */
export function catalogReferenceFor(
  asset: CatalogAsset,
  options?: { summary?: string },
) {
  const scale = asset.scale.sourceToRuntime;
  const toMeters = (axis: readonly number[]) =>
    axis.map((value) => value * scale);

  return {
    schemaVersion: CATALOG_REFERENCE_VERSION,
    family: { id: asset.id, inferred: !asset.detailFamily },
    variant: { assetId: asset.id, sha256: asset.sha256, format: asset.format },
    descriptive: {
      label: asset.label,
      summary: (options?.summary ?? asset.promptSummary)?.slice(0, 512),
      tags: asset.tags.slice(0, 24),
      style: catalogStyleFor(asset),
    },
    measured: {
      boundsMeters: {
        min: toMeters(asset.bounds.min),
        max: toMeters(asset.bounds.max),
        size: toMeters(asset.bounds.size),
      },
      origin: asset.bounds.origin,
      sourceUnits: asset.scale.units,
      axis: asset.scale.axis,
      sourceToRuntime: scale,
      triangles: asset.gltf.triangles,
      vertices: asset.gltf.vertices,
      textureCount: asset.gltf.textureCount,
      animationCount: asset.gltf.animationCount,
      materials: asset.gltf.materials
        .slice(0, 24)
        .map((name) => name.slice(0, 80)),
      sizeBytes: asset.sizeBytes,
    },
    capabilities: {
      ...(asset.detailFamily ? { detailFamily: asset.detailFamily } : {}),
      recommendedCollider: asset.collision.recommended,
      embeddedCollider: asset.collision.embedded,
      ...(asset.runtimeProfile ? { runtimeProfile: asset.runtimeProfile } : {}),
      ...(asset.materialProfile
        ? { materialProfile: asset.materialProfile }
        : {}),
    },
  };
}

export type CatalogReference = ReturnType<typeof catalogReferenceFor>;

export interface CatalogBrowseEntry {
  id: string;
  sha256: string;
  label: string;
  category?: string;
  style: CatalogStyle;
  sourceId: string;
  sourceTitle: string;
  sizeBytes: number;
  textureCount: number;
}

export interface CatalogBrowseResponse {
  entries: CatalogBrowseEntry[];
  nextOffset: number | null;
}
