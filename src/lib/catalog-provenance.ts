import { expandCatalogDetailAssets } from "./catalog-detail-family.mjs";
import type { AssetCatalogManifest, AssetId } from "./asset-catalog";
import type { Entity } from "./protocol";

export type CatalogProvenance = Pick<
  AssetCatalogManifest,
  "schemaVersion" | "catalogVersion" | "assets" | "sources"
>;

export const USED_CATALOG_PATH = "assets/catalog/used-assets.json";
export const MAX_CATALOG_RESPONSE_BYTES = 1024 * 1024;
export const MAX_CATALOG_LICENSE_TRANSPORT_BYTES = 256 * 1024;
export type CatalogLicenseKey = "sha256";

export function isCatalogLicensePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^assets\/catalog\/licenses\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) &&
    !value.includes("..")
  );
}

export function referencedCatalogIds(entities: readonly Entity[]): AssetId[] {
  return [
    ...new Set(
      entities.flatMap(({ geometry }) =>
        geometry?.kind === "asset" ? [geometry.assetId] : [],
      ),
    ),
  ];
}

export const MAX_CATALOG_DETAIL_EXPORT_MODEL_FILES = 160;
export const MAX_CATALOG_DETAIL_EXPORT_MODEL_BYTES = 64 * 1024 * 1024;

export class CatalogDetailExportCapacityError extends Error {
  constructor() {
    super(
      "This world's catalog variants exceed the export model limit. Remove a detailed model and try again.",
    );
    this.name = "CatalogDetailExportCapacityError";
  }
}

export function catalogProvenanceModelFiles({
  assets,
}: Pick<CatalogProvenance, "assets">) {
  const files = assets.flatMap((asset) => expandCatalogDetailAssets(asset));
  if (
    assets.some(({ detailFamily }) => detailFamily) &&
    (files.length > MAX_CATALOG_DETAIL_EXPORT_MODEL_FILES ||
      files.reduce((total, asset) => total + asset.sizeBytes, 0) >
        MAX_CATALOG_DETAIL_EXPORT_MODEL_BYTES ||
      new Set(files.map(({ path }) => path)).size !== files.length)
  )
    throw new CatalogDetailExportCapacityError();
  return files;
}

/** Pack verified model and attribution bytes alongside the original records. */
export async function packCatalogAssets(
  provenance: CatalogProvenance,
  read: (path: string) => Promise<Uint8Array>,
  parallelReads = 1,
): Promise<Record<string, Uint8Array>> {
  const { schemaVersion, catalogVersion, assets, sources } = provenance;
  if (!assets.length) return {};
  const files: Record<string, Uint8Array> = {};
  async function verified(path: string, digest: string, expectedSize?: number) {
    const bytes = await read(path);
    if (
      bytes.byteLength > 10 * 1024 * 1024 ||
      (expectedSize !== undefined && bytes.byteLength !== expectedSize)
    )
      throw Error("A model or license has an unexpected size. Export stopped.");
    const hash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)),
    );
    if (
      [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("") !==
      digest
    )
      throw Error(
        "A model or license failed its integrity check. Export stopped.",
      );
    files[path] = bytes;
  }
  const entries = [
    ...catalogProvenanceModelFiles(provenance).map((asset) => ({
      path: asset.path.slice(1),
      digest: asset.sha256,
      expectedSize: asset.sizeBytes,
    })),
    ...sources.map(({ license }) => ({
      path: license.textFile,
      digest: license.textSha256,
      expectedSize: undefined,
    })),
  ];
  let next = 0;
  let failed = false;
  async function worker() {
    try {
      while (!failed && next < entries.length) {
        const { path, digest, expectedSize } = entries[next++];
        await verified(path, digest, expectedSize);
      }
    } catch (error) {
      failed = true;
      throw error;
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(parallelReads, entries.length) }, worker),
  );
  files[USED_CATALOG_PATH] = new TextEncoder().encode(
    JSON.stringify({ schemaVersion, catalogVersion, assets, sources }, null, 2),
  );
  return files;
}
