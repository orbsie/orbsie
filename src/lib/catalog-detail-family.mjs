export const CATALOG_DETAIL_HEADER = "X-Orbsie-Catalog-Detail-Family";
export const CATALOG_DETAIL_FAMILY = "orbsie.catalog-detail-family/v1";
export const MAX_CATALOG_DETAIL_ASSET_BYTES = 2 * 1024 * 1024;
export const CATALOG_DETAIL_TIERS = Object.freeze([
  "mobile",
  "standard",
  "hero",
]);
export const CATALOG_DETAIL_LIMITS = Object.freeze({
  mobile: Object.freeze({
    colorEdge: 512,
    dataEdge: 512,
    rgbaBytes: 3 * 1024 * 1024,
  }),
  standard: Object.freeze({
    colorEdge: 1024,
    dataEdge: 1024,
    rgbaBytes: 12 * 1024 * 1024,
  }),
  hero: Object.freeze({
    colorEdge: 2048,
    dataEdge: 1024,
    rgbaBytes: 22 * 1024 * 1024,
  }),
});

const SHA256 = /^[0-9a-f]{64}$/;
const ASSET_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/;
const FAMILY_KEYS = new Set(["schemaVersion", "geometrySha256", "variants"]);
const VARIANT_KEYS = new Set([
  "tier",
  "assetId",
  "sha256",
  "path",
  "sizeBytes",
  "decodedTextureBytes",
]);

function matchesKeys(value, keys) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.size &&
    Object.keys(value).every((key) => keys.has(key))
  );
}

function positiveBound(value, max) {
  return Number.isSafeInteger(value) && value > 0 && value <= max;
}

export function parseCatalogDetailFamily(value) {
  if (
    !matchesKeys(value, FAMILY_KEYS) ||
    value.schemaVersion !== CATALOG_DETAIL_FAMILY ||
    typeof value.geometrySha256 !== "string" ||
    !SHA256.test(value.geometrySha256) ||
    !Array.isArray(value.variants) ||
    value.variants.length !== CATALOG_DETAIL_TIERS.length
  )
    throw new Error("Invalid catalog detail family.");

  const id = value.variants[0]?.assetId;
  if (typeof id !== "string" || id.length > 111 || !ASSET_ID.test(id))
    throw new Error("Invalid catalog detail model ID.");
  const hashes = new Set();
  const variants = CATALOG_DETAIL_TIERS.map((tier, index) => {
    const variant = value.variants[index];
    if (
      !matchesKeys(variant, VARIANT_KEYS) ||
      variant.tier !== tier ||
      variant.assetId !== (tier === "mobile" ? id : `${id}.${tier}`) ||
      typeof variant.sha256 !== "string" ||
      !SHA256.test(variant.sha256) ||
      hashes.has(variant.sha256) ||
      variant.path !== `/models/catalog/${variant.sha256}.glb` ||
      !positiveBound(variant.sizeBytes, MAX_CATALOG_DETAIL_ASSET_BYTES) ||
      !positiveBound(
        variant.decodedTextureBytes,
        CATALOG_DETAIL_LIMITS[tier].rgbaBytes,
      )
    )
      throw new Error("Invalid catalog detail variant.");
    hashes.add(variant.sha256);
    return Object.freeze({
      tier,
      assetId: variant.assetId,
      sha256: variant.sha256,
      path: variant.path,
      sizeBytes: variant.sizeBytes,
      decodedTextureBytes: variant.decodedTextureBytes,
    });
  });
  return Object.freeze({
    schemaVersion: CATALOG_DETAIL_FAMILY,
    geometrySha256: value.geometrySha256,
    variants: Object.freeze(variants),
  });
}

export function catalogDetailBinding(family, asset) {
  return family?.variants.find(
    (variant) =>
      variant.assetId === asset.id &&
      variant.path === asset.path &&
      variant.sizeBytes === asset.sizeBytes &&
      variant.sha256 === asset.sha256,
  );
}

/** Canonical search/provenance records can resolve all their physical payloads. */
export function expandCatalogDetailAssets(asset) {
  if (!asset.detailFamily) return [asset];
  const bound = catalogDetailBinding(asset.detailFamily, asset);
  if (bound?.tier !== "mobile")
    throw new Error(
      "Catalog detail family does not match its canonical model.",
    );
  return asset.detailFamily.variants.map((variant) =>
    variant.tier === "mobile"
      ? asset
      : Object.freeze({
          ...asset,
          id: variant.assetId,
          path: variant.path,
          sizeBytes: variant.sizeBytes,
          sha256: variant.sha256,
        }),
  );
}
