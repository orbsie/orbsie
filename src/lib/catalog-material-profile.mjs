export const CATALOG_MATERIAL_PROFILE_HEADER =
  "X-Orbsie-Catalog-Material-Profile";
export const CATALOG_SURFACE_PROFILE = "orbsie.catalog-surface/v1";
export const MAX_CATALOG_SURFACE_BYTES = 2 * 1024 * 1024;
export const MAX_CATALOG_SURFACE_DECODED_BYTES = 4 * 1024 * 1024;
export const MAX_CATALOG_SURFACE_TEXTURE_DIMENSION = 512;
export const MAX_CATALOG_SURFACE_REGION_DIMENSION = 128;
export const MAX_CATALOG_SURFACE_SOURCE_VERTICES = 384;
export const MAX_CATALOG_SURFACE_PREPARED_VERTICES = 12_000;
export const CATALOG_EMISSION_ATTRIBUTE = "orbsieCatalogEmission";

const PROFILE_KEYS = new Set(["schemaVersion", "alphaCutoff", "emissiveMap"]);

export function parseCatalogMaterialProfile(value) {
  const cutoff = value?.alphaCutoff;
  const emissive = value?.emissiveMap;
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value.schemaVersion !== CATALOG_SURFACE_PROFILE ||
    Object.keys(value).some((key) => !PROFILE_KEYS.has(key)) ||
    (cutoff !== undefined &&
      (!Number.isFinite(cutoff) || cutoff <= 0 || cutoff > 1)) ||
    (emissive !== undefined && emissive !== true) ||
    (cutoff === undefined && emissive === undefined)
  )
    throw new Error("Invalid catalog material profile.");
  return Object.freeze({
    schemaVersion: CATALOG_SURFACE_PROFILE,
    ...(cutoff === undefined ? {} : { alphaCutoff: cutoff }),
    ...(emissive ? { emissiveMap: true } : {}),
  });
}
