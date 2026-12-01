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

/** Pack verified model and attribution bytes alongside the original records. */
export async function packCatalogAssets(
  provenance: CatalogProvenance,
  read: (path: string) => Promise<Uint8Array>,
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
  for (const asset of assets)
    await verified(asset.path.slice(1), asset.sha256, asset.sizeBytes);
  for (const source of sources)
    await verified(source.license.textFile, source.license.textSha256);
  files[USED_CATALOG_PATH] = new TextEncoder().encode(
    JSON.stringify({ schemaVersion, catalogVersion, assets, sources }, null, 2),
  );
  return files;
}
