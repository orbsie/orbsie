import {
  assetManifest,
  activeCatalogRelease,
  findCatalogAsset,
  findCatalogSource,
  isAssetId,
  type CatalogAsset,
  type CatalogSource,
} from "../asset-catalog";
import {
  MAX_CATALOG_LICENSE_TRANSPORT_BYTES,
  type CatalogLicenseKey,
  type CatalogProvenance,
} from "../catalog-provenance";
import { HttpError } from "./auth";
import { readCatalogLicense } from "./catalog-files";

export const MAX_CATALOG_PROVENANCE_ASSETS = 160;
export const MAX_CATALOG_PROVENANCE_REQUEST_BYTES = 32 * 1024;

export interface CatalogProvenanceResponse extends CatalogProvenance {
  readonly licenseBytes: Readonly<Record<string, string>>;
  readonly licenseKey?: CatalogLicenseKey;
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
    const source = findCatalogSource(asset.sourceId);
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
    catalogVersion: activeCatalogRelease().version,
    assets,
    sources,
  };
}

/** Attach the original, hash-verified license texts required by this selection. */
export async function catalogProvenanceResponseForIds(
  assetIds: readonly string[],
  includeLicenses: boolean,
  licenseKey?: CatalogLicenseKey,
): Promise<CatalogProvenanceResponse> {
  const provenance = catalogProvenanceForIds(assetIds);
  return catalogProvenanceResponseForSelection(
    provenance,
    includeLicenses,
    licenseKey,
  );
}

/** Attach license text to a previously approved selection. */
export async function catalogProvenanceResponseForSelection(
  provenance: CatalogProvenance,
  includeLicenses: boolean,
  licenseKey?: CatalogLicenseKey,
): Promise<CatalogProvenanceResponse> {
  if (licenseKey !== undefined && !includeLicenses)
    invalidSelection("A license key requires license data to be requested.");

  const licenseBytes: Record<string, string> = {};
  if (includeLicenses) {
    let transportedBytes = 0;
    const hashesByPath = new Map<string, string>();
    for (const source of provenance.sources) {
      const { textFile, textSha256 } = source.license;
      const previousHash = hashesByPath.get(textFile);
      if (previousHash !== undefined && previousHash !== textSha256)
        throw new HttpError(
          500,
          "A catalog license path has conflicting content.",
        );
      hashesByPath.set(textFile, textSha256);
    }

    for (const source of provenance.sources) {
      const { textFile, textSha256 } = source.license;
      const transportKey = licenseKey === "sha256" ? textSha256 : textFile;
      if (licenseBytes[transportKey] !== undefined) {
        // A digest-keyed transport shares one verified object across paths.
        continue;
      }

      const bytes = await readCatalogLicense(source);
      const base64 = Buffer.from(bytes).toString("base64");
      if (base64.length === 0)
        throw new HttpError(500, "A catalog license file is empty.");
      transportedBytes += Buffer.byteLength(base64, "ascii");
      if (transportedBytes > MAX_CATALOG_LICENSE_TRANSPORT_BYTES)
        throw new HttpError(413, "The catalog license data is too large.");
      licenseBytes[transportKey] = base64;
    }
  }
  return {
    ...provenance,
    licenseBytes,
    ...(licenseKey === "sha256" ? { licenseKey } : {}),
  };
}
