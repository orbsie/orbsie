import { z } from "zod";
import {
  activeCatalogRelease,
  catalogAssetIds,
  findCatalogAsset,
  findCatalogSource,
  isReleasedAssetSearchable,
  type AssetPromptMetadata,
} from "../asset-catalog";
import {
  CATALOG_ASSET_ID_PATTERN,
  MAX_CATALOG_ASSET_ID_LENGTH,
  parsePlaybackAsset,
} from "../asset-playback-catalog";
import {
  catalogReferenceFor,
  catalogStyleFor,
  CATALOG_STYLES,
  MAX_CATALOG_PREFERENCES,
  type CatalogBrowseEntry,
  type CatalogBrowseResponse,
} from "../catalog-reference";
import { activeCatalogSearchIndex } from "./asset-generation-context";

const bundledIds = new Set<string>(catalogAssetIds);
const MAX_RESULTS = 12;

export const catalogBrowserAssetId = z
  .string()
  .max(MAX_CATALOG_ASSET_ID_LENGTH)
  .regex(CATALOG_ASSET_ID_PATTERN);

export const catalogBrowseSchema = z
  .object({
    offset: z.number().int().min(0).max(20_000).optional(),
    sourceId: z.string().min(1).max(512).optional(),
    style: z.enum(CATALOG_STYLES).optional(),
    textures: z.enum(["textured", "untextured"]).optional(),
    include: z
      .array(catalogBrowserAssetId)
      .max(MAX_CATALOG_PREFERENCES)
      .optional(),
    exclude: z
      .array(catalogBrowserAssetId)
      .max(MAX_CATALOG_PREFERENCES)
      .optional(),
  })
  .strict();

type BrowseFilter = z.infer<typeof catalogBrowseSchema>;

export function browseCatalog(
  query: string,
  limit = MAX_RESULTS,
  filters: BrowseFilter,
): CatalogBrowseResponse {
  const offset = filters.offset ?? 0;
  const includeIds = filters.include && new Set(filters.include);
  const excludeIds = new Set(filters.exclude);
  const include = (candidate: AssetPromptMetadata) => {
    if (
      (includeIds && !includeIds.has(candidate.id)) ||
      excludeIds.has(candidate.id)
    )
      return false;

    const asset = findCatalogAsset(candidate.id);
    if (!asset || (filters.sourceId && asset.sourceId !== filters.sourceId))
      return false;
    if (filters.style && catalogStyleFor(asset) !== filters.style) return false;
    if (
      filters.textures &&
      Boolean(asset.gltf.textureCount) !== (filters.textures === "textured")
    )
      return false;

    return true;
  };

  const matches = query
    ? activeCatalogSearchIndex().search(query, limit, include)
    : activeCatalogRelease().search.filter(include);
  const entries = matches.slice(offset, offset + limit).flatMap(({ id }) => {
    const asset = findCatalogAsset(id);
    if (!asset) return [];
    const source = findCatalogSource(asset.sourceId);
    return [
      {
        id,
        sha256: asset.sha256,
        label: asset.label.slice(0, 160),
        category: asset.tags[0],
        style: catalogStyleFor(asset),
        sourceId: asset.sourceId,
        sourceTitle: (source?.title ?? asset.sourceId).slice(0, 160),
        sizeBytes: asset.sizeBytes,
        textureCount: asset.gltf.textureCount,
      } satisfies CatalogBrowseEntry,
    ];
  });

  return {
    entries,
    nextOffset:
      !query && offset + limit < matches.length ? offset + limit : null,
  };
}

function publicHttpsLink(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password)
    return null;
  return url.href;
}

/** Limit browsing to the active release; the playback route also serves old projects. */
export function inspectCatalogReference(assetId: string, sha256?: string) {
  if (!bundledIds.has(assetId) && !isReleasedAssetSearchable(assetId)) return;
  const asset = findCatalogAsset(assetId);
  if (!asset || (sha256 !== undefined && sha256 !== asset.sha256)) return;
  const source = findCatalogSource(asset.sourceId);
  if (!source) return;
  const summary = activeCatalogRelease().search.find(
    (candidate) => candidate.id === assetId,
  )?.summary;
  return {
    reference: catalogReferenceFor(asset, { summary }),
    playback: parsePlaybackAsset(asset),
    source: {
      id: source.sourceId,
      title: source.title,
      authorAttribution: source.authorAttribution,
      sourcePageUrl: publicHttpsLink(source.sourcePageUrl),
      license: {
        name: source.license.name,
        spdx: source.license.spdx,
        url: publicHttpsLink(source.license.url),
        attributionRequired: source.license.attributionRequired,
        textSha256: source.license.textSha256,
      },
    },
  };
}

export type CatalogInspection = NonNullable<
  ReturnType<typeof inspectCatalogReference>
>;
