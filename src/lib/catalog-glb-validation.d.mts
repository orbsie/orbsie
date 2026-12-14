import type { CatalogDetailTier } from "./catalog-detail-family.mjs";
import type { CatalogMaterialProfile } from "./catalog-material-profile.mjs";
import type { CatalogRuntimeProfile } from "./catalog-runtime-profile.mjs";

export const MAX_CATALOG_BOUND: number;
export function inspectCatalogGlbDocument(
  bytes: Uint8Array,
  options?: {
    runtimeProfile?: string;
    materialProfile?: string;
    detailTier?: CatalogDetailTier;
    defaultClip?: string | null;
    nodeIndices?: readonly number[];
    editableNodeIndices?: readonly number[];
  },
): {
  runtimeProfile?: CatalogRuntimeProfile;
  materialProfile?: CatalogMaterialProfile;
  detailTextureBytes?: number;
  materialImages?: {
    mask?: Uint8Array;
    emitter?: Uint8Array;
    emissiveFactor?: readonly [number, number, number];
  };
  selectedNodes?: readonly { id: string; index: number; name: string }[];
  gltf: {
    version: "2.0";
    meshes: number;
    nodes: number;
    primitives: number;
    triangles: number;
    vertices: number;
    materials: string[];
    textureCount: number;
    embeddedTextures: boolean;
    animationCount: number;
  };
};
