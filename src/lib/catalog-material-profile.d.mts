export const CATALOG_MATERIAL_PROFILE_HEADER: "X-Orbsie-Catalog-Material-Profile";
export const CATALOG_SURFACE_PROFILE: "orbsie.catalog-surface/v1";
export const MAX_CATALOG_SURFACE_BYTES: number;
export const MAX_CATALOG_SURFACE_DECODED_BYTES: number;
export const MAX_CATALOG_SURFACE_TEXTURE_DIMENSION: number;
export const MAX_CATALOG_SURFACE_REGION_DIMENSION: number;
export const MAX_CATALOG_SURFACE_SOURCE_VERTICES: number;
export const MAX_CATALOG_SURFACE_PREPARED_VERTICES: number;
export const CATALOG_EMISSION_ATTRIBUTE: "orbsieCatalogEmission";

export interface CatalogMaterialProfile {
  readonly schemaVersion: typeof CATALOG_SURFACE_PROFILE;
  readonly alphaCutoff?: number;
  readonly emissiveMap?: true;
}

export function parseCatalogMaterialProfile(
  value: unknown,
): CatalogMaterialProfile;
