import { projectPlaybackEntities } from "./campaign-world";
import {
  packCatalogAssets,
  catalogProvenanceModelFiles,
  CatalogDetailExportCapacityError,
  referencedCatalogIds,
  USED_CATALOG_PATH,
} from "./catalog-provenance";
import { catalogProvenanceForIds } from "./server/catalog-provenance";
import { catalogFileReader } from "./server/catalog-files";
import {
  PUBLICATION_MAX_TOTAL_BYTES,
  PublicationCapacityError,
} from "./server/publication-artifact";
import type { Project } from "./protocol";

/** Resolve catalog metadata from the approved registry for server publication. */
export async function bundleCatalogAssets(
  project: Project,
  read?: (path: string) => Promise<Uint8Array>,
  maxBytes = PUBLICATION_MAX_TOTAL_BYTES,
): Promise<Record<string, Uint8Array>> {
  const ids = referencedCatalogIds(projectPlaybackEntities(project));
  if (!ids.length) return {};
  const provenance = catalogProvenanceForIds(ids);
  function checkSize(bytes: number) {
    if (bytes > maxBytes)
      throw new PublicationCapacityError(
        "This world exceeds the 64 MiB publishing limit. Remove or simplify some models and try again.",
      );
  }
  try {
    checkSize(
      catalogProvenanceModelFiles(provenance).reduce(
        (sum, asset) => sum + asset.sizeBytes,
        0,
      ),
    );
  } catch (error) {
    if (error instanceof CatalogDetailExportCapacityError)
      throw new PublicationCapacityError(error.message);
    throw error;
  }
  const readFile = read ?? catalogFileReader(provenance);
  const licenseDigests = new Map(
    provenance.sources.flatMap(({ license }) =>
      license.storage === "gcs" && !read
        ? [[license.textFile, license.textSha256] as const]
        : [],
    ),
  );
  const licenseReads = new Map<string, Promise<Uint8Array>>();
  let bytes = 0;
  const files = await packCatalogAssets(
    provenance,
    async (path) => {
      const digest = licenseDigests.get(path);
      let pending = digest ? licenseReads.get(digest) : undefined;
      if (!pending) {
        pending = readFile(path);
        if (digest) licenseReads.set(digest, pending);
      }
      const data = await pending;
      bytes += data.byteLength;
      checkSize(bytes);
      return data;
    },
    6,
  );
  checkSize(bytes + files[USED_CATALOG_PATH].byteLength);
  return files;
}
