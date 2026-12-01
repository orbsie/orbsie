import {
  assetManifest,
  findCatalogAsset,
  isAssetId,
  type CatalogAsset,
  type CatalogSource,
} from "../asset-catalog";
import {
  MAX_CATALOG_LICENSE_TRANSPORT_BYTES,
  type CatalogProvenance,
} from "../catalog-provenance";
import { HttpError } from "./auth";
import { readCatalogLicense } from "./catalog-files";

export const MAX_CATALOG_PROVENANCE_ASSETS = 160;
export const MAX_CATALOG_PROVENANCE_REQUEST_BYTES = 32 * 1024;

export interface CatalogProvenanceResponse extends CatalogProvenance {
  readonly licenseBytes: Readonly<Record<string, string>>;
}

function invalidSelection(message: string): never {
  throw new HttpError(400, message);
}

/** Resolve exactly the approved assets and source records selected by an export. */
export function catalogProvenanceForIds(
  assetIds: readonly string[],
): CatalogProvenance {
  if (
    !Array.isArray(assetIds) ||
    assetIds.length < 1 ||
    assetIds.length > MAX_CATALOG_PROVENANCE_ASSETS
  )
    invalidSelection("Select between 1 and 160 catalog assets.");

  const seenAssetIds = new Set<string>();
  const seenSourceIds = new Set<string>();
  const assets: CatalogAsset[] = [];
  const sources: CatalogSource[] = [];

  for (const assetId of assetIds) {
    if (typeof assetId !== "string" || !isAssetId(assetId))
      invalidSelection("The catalog asset selection is invalid.");
    if (seenAssetIds.has(assetId))
      invalidSelection("The catalog asset selection contains duplicates.");
    seenAssetIds.add(assetId);

    const asset = findCatalogAsset(assetId);
    if (!asset)
      invalidSelection(
        "The catalog asset selection contains an unknown asset.",
      );
    assets.push(asset);

    if (seenSourceIds.has(asset.sourceId)) continue;
    const source = assetManifest.sources.find(
      (candidate) => candidate.sourceId === asset.sourceId,
    );
    if (!source)
      throw new HttpError(500, "The catalog source record is unavailable.");
    if (source.license.redistribution !== true)
      throw new HttpError(
        403,
        "The selected catalog asset cannot be redistributed.",
      );
    seenSourceIds.add(source.sourceId);
    sources.push(source);
  }

  return {
    schemaVersion: assetManifest.schemaVersion,
    catalogVersion: assetManifest.catalogVersion,
    assets,
    sources,
  };
}

/** Attach the original, hash-verified license texts required by this selection. */
export async function catalogProvenanceResponseForIds(
  assetIds: readonly string[],
  includeLicenses: boolean,
): Promise<CatalogProvenanceResponse> {
  const provenance = catalogProvenanceForIds(assetIds);
  const licenseBytes: Record<string, string> = {};
  if (includeLicenses) {
    let transportedBytes = 0;
    for (const source of provenance.sources) {
      const bytes = await readCatalogLicense(source);
      const base64 = Buffer.from(bytes).toString("base64");
      const existing = licenseBytes[source.license.textFile];
      if (existing !== undefined) {
        if (existing !== base64)
          throw new HttpError(
            500,
            "A catalog license path has conflicting content.",
          );
        continue;
      }
      transportedBytes += Buffer.byteLength(base64, "ascii");
      if (transportedBytes > MAX_CATALOG_LICENSE_TRANSPORT_BYTES)
        throw new HttpError(413, "The catalog license data is too large.");
      licenseBytes[source.license.textFile] = base64;
    }
  }
  return { ...provenance, licenseBytes };
}
