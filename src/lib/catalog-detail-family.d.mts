export const CATALOG_DETAIL_HEADER: "X-Orbsie-Catalog-Detail-Family";
export const CATALOG_DETAIL_FAMILY: "orbsie.catalog-detail-family/v1";
export const MAX_CATALOG_DETAIL_ASSET_BYTES: number;
export const CATALOG_DETAIL_TIERS: readonly ["mobile", "standard", "hero"];
export type CatalogDetailTier = (typeof CATALOG_DETAIL_TIERS)[number];
export const CATALOG_DETAIL_LIMITS: Readonly<
  Record<
    CatalogDetailTier,
    {
      readonly colorEdge: number;
      readonly dataEdge: number;
      readonly rgbaBytes: number;
    }
  >
>;

export interface CatalogDetailVariant {
  readonly tier: CatalogDetailTier;
  readonly assetId: string;
  readonly sha256: string;
  readonly path: string;
  readonly sizeBytes: number;
  readonly decodedTextureBytes: number;
}

export interface CatalogDetailFamily {
  readonly schemaVersion: typeof CATALOG_DETAIL_FAMILY;
  readonly geometrySha256: string;
  readonly variants: readonly CatalogDetailVariant[];
}
export function parseCatalogDetailFamily(value: unknown): CatalogDetailFamily;
export function catalogDetailBinding(
  family: CatalogDetailFamily | undefined,
  asset: { id: string; path: string; sha256: string; sizeBytes: number },
): CatalogDetailVariant | undefined;

export function expandCatalogDetailAssets<
  T extends {
    id: string;
    path: string;
    sha256: string;
    sizeBytes: number;
    detailFamily?: CatalogDetailFamily;
  },
>(asset: T): readonly T[];
