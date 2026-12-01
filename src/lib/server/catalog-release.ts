import {
  catalogPointerSchema,
  catalogSnapshotSchema,
  scopedCatalogSchema,
} from "../catalog-release-format.mjs";
import {
  activeCatalogRelease,
  assetManifest,
  installCatalogRelease,
  type CatalogAsset,
  type CatalogSource,
} from "../asset-catalog";
import {
  readCatalogReleasePointer,
  readCatalogReleaseSnapshot,
} from "./catalog-object-storage";

type CatalogSelection = {
  version: string;
  assets: CatalogAsset[];
  sources: CatalogSource[];
  searchIds: string[];
};

const decoder = new TextDecoder("utf-8", { fatal: true });
export const MAX_SCOPED_CATALOG_BYTES = 384 * 1024;
const REFRESH_MS = 15_000;
let servingSha: string | undefined;
let refreshAfter = 0;
let pending: Promise<void> | undefined;

function parseJSON(bytes: Uint8Array): unknown {
  return JSON.parse(decoder.decode(bytes));
}

async function refresh() {
  const pointer = await readCatalogReleasePointer();
  if (!pointer) return;
  const target = catalogPointerSchema.parse(parseJSON(pointer)).sha256;
  if (target === servingSha) return;
  const snapshot = parseJSON(await readCatalogReleaseSnapshot(target));
  catalogSnapshotSchema.parse(snapshot);
  // Use the original field order for identical provenance in portable artifacts.
  installCatalogRelease(snapshot as CatalogSelection);
  servingSha = target;
}

/** Refresh once per instance window. The last trusted registry survives failures. */
export function ensureCatalogRelease(): Promise<void> | undefined {
  if (
    process.env.ORBSIE_VERSIONED_CATALOG === "0" ||
    (process.env.ORBSIE_VERSIONED_CATALOG !== "1" &&
      process.env.VERCEL_ENV !== "production") ||
    !process.env.GCS_BUCKET ||
    !process.env.GCP_WORKLOAD_IDENTITY_PROVIDER
  )
    return;
  if (pending) return pending;
  if (Date.now() < refreshAfter) return;
  pending = refresh()
    .catch(() => {
      console.warn(
        "Catalog release refresh failed. Using the last verified catalog.",
      );
    })
    .finally(() => {
      refreshAfter = Date.now() + REFRESH_MS;
      pending = undefined;
    });
  return pending;
}

/** A trusted private host receives only the models needed by one operation. */
export function installScopedCatalogRelease(value: unknown) {
  if (value === undefined) {
    installCatalogRelease({
      version: assetManifest.catalogVersion,
      assets: [],
      sources: [],
      searchIds: [],
    });
    return;
  }
  installCatalogRelease(validateScopedCatalogRelease(value));
}

export function validateScopedCatalogRelease(value: unknown): CatalogSelection {
  if (Buffer.byteLength(JSON.stringify(value) ?? "") > MAX_SCOPED_CATALOG_BYTES)
    throw Error("The private catalog selection is too large.");
  scopedCatalogSchema.parse(value);
  return value as CatalogSelection;
}

export function catalogReleaseInfo() {
  return {
    version: activeCatalogRelease().version,
    releaseSha256: servingSha ?? null,
  };
}
