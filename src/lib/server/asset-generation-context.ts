import {
  activeCatalogRelease,
  catalogAssetIds,
  findCatalogAsset,
  findCatalogSource,
  isReleasedAssetSearchable,
  promptMetadataFor,
  type AssetPromptMetadata,
} from "../asset-catalog";
import { deriveAssetPolicy, type AssetPolicyContext } from "../asset-policy";
import type { Entity, Project } from "../protocol";
import { createAssetRetrievalIndex } from "./asset-retrieval-index";

const MAX_CATALOG_CANDIDATES = 12;
const MAX_WORLD_REFERENCES = 2;
const bundledIds = new Set<string>(catalogAssetIds);
type CatalogRetrievalIndex = ReturnType<
  typeof createAssetRetrievalIndex<AssetPromptMetadata>
>;
const indexes = new WeakMap<
  readonly AssetPromptMetadata[],
  CatalogRetrievalIndex
>();

/** Capture a search index for the active immutable selection. */
export function activeCatalogSearchIndex(
  { search }: ReturnType<typeof activeCatalogRelease> = activeCatalogRelease(),
): CatalogRetrievalIndex {
  let index = indexes.get(search);
  if (!index) {
    index = createAssetRetrievalIndex(search);
    indexes.set(search, index);
  }
  return index;
}

export function searchCatalogAssets(
  query: string,
  limit = MAX_CATALOG_CANDIDATES,
) {
  return activeCatalogSearchIndex().search(query, limit);
}

/** Supply relevant candidates and keep placement context for existing meshes. */
export function assetCatalogForGeneration(
  project: Pick<Project, "entities">,
  policy: AssetPolicyContext,
): readonly AssetPromptMetadata[] {
  if (policy.requestAssetPolicy === "new-only") return [];

  const results = new Map<string, AssetPromptMetadata>();
  function addExisting(entity: Entity | undefined) {
    const geometry = entity?.geometry;
    if (geometry?.kind !== "asset" || results.has(geometry.assetId))
      return false;
    results.set(geometry.assetId, promptMetadataFor(geometry.assetId));
    return true;
  }

  if (policy.selectedEntityId)
    addExisting(
      project.entities.find(({ id }) => id === policy.selectedEntityId),
    );
  for (const asset of searchCatalogAssets(policy.prompt)) {
    if (results.size >= MAX_CATALOG_CANDIDATES) break;
    results.set(asset.id, asset);
  }
  let worldReferences = 0;
  for (const entity of project.entities) {
    if (
      results.size >= MAX_CATALOG_CANDIDATES ||
      worldReferences >= MAX_WORLD_REFERENCES
    )
      break;
    if (addExisting(entity)) worldReferences++;
  }
  return [...results.values()];
}

/** Pass only the approved supplemental records a private authoring host needs. */
export function catalogScopeForHostedAuthoring(input: unknown) {
  if (!input || typeof input !== "object") return;
  const { project, prompt, selected } = input as {
    project?: Project;
    prompt?: string;
    selected?: string;
  };
  if (!Array.isArray(project?.entities) || typeof prompt !== "string") return;
  const candidates = assetCatalogForGeneration(
    project,
    deriveAssetPolicy(prompt, selected, project),
  );
  const searchIds = candidates
    .map(({ id }) => id)
    .filter((id) => !bundledIds.has(id) && isReleasedAssetSearchable(id));
  const ids = new Set<string>(searchIds);
  for (const { geometry } of project.entities) {
    if (geometry?.kind === "asset" && !bundledIds.has(geometry.assetId))
      ids.add(geometry.assetId);
  }
  if (!ids.size) return;
  const assets = [...ids].map((id) => {
    const asset = findCatalogAsset(id);
    if (!asset)
      throw Error("A hosted scene references an unavailable catalog model.");
    return asset;
  });
  const sources = [...new Set(assets.map(({ sourceId }) => sourceId))]
    .map(findCatalogSource)
    .filter((source) => source?.license.storage === "gcs");
  return {
    version: activeCatalogRelease().version,
    assets,
    sources,
    searchIds,
  };
}
