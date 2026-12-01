import { packCatalogAssets, referencedCatalogIds } from "./catalog-provenance";
import { catalogProvenanceForIds } from "./server/catalog-provenance";
import type { Project } from "./protocol";

/** Resolve catalog metadata from the approved registry for server publication. */
export async function bundleCatalogAssets(
  project: Project,
  read: (path: string) => Promise<Uint8Array>,
): Promise<Record<string, Uint8Array>> {
  const ids = referencedCatalogIds(project.entities);
  return ids.length
    ? packCatalogAssets(catalogProvenanceForIds(ids), read)
    : {};
}
