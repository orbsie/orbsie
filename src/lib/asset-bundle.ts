import { packCatalogAssets, referencedCatalogIds } from "./catalog-provenance";
import { catalogProvenanceForIds } from "./server/catalog-provenance";
import { catalogFileReader } from "./server/catalog-files";
import type { Project } from "./protocol";

/** Resolve catalog metadata from the approved registry for server publication. */
export async function bundleCatalogAssets(
  project: Project,
  read?: (path: string) => Promise<Uint8Array>,
): Promise<Record<string, Uint8Array>> {
  const ids = referencedCatalogIds(project.entities);
  if (!ids.length) return {};
  const provenance = catalogProvenanceForIds(ids);
  return packCatalogAssets(provenance, read ?? catalogFileReader(provenance));
}
