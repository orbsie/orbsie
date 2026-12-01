import {
  assetPromptCatalog,
  promptMetadataFor,
  type AssetPromptMetadata,
} from "../asset-catalog";
import type { AssetPolicyContext } from "../asset-policy";
import type { Entity, Project } from "../protocol";
import { createAssetRetrievalIndex } from "./asset-retrieval-index";

const MAX_CATALOG_CANDIDATES = 12;
const MAX_WORLD_REFERENCES = 2;
const index = createAssetRetrievalIndex(assetPromptCatalog);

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
  for (const asset of index.search(policy.prompt, MAX_CATALOG_CANDIDATES)) {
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
