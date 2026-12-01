import * as THREE from "three";
import type {
  AssetSurfaceTransfer,
  AssetTextureTransfer,
} from "./asset-geometry-core";

export interface CatalogSurfaceTextures {
  readonly normal?: THREE.DataTexture;
  readonly packed?: THREE.DataTexture;
  readonly metalness: number;
  readonly roughness: number;
  readonly normalScale: number;
  readonly occlusionStrength?: number;
}

export function catalogTextureBytes(
  base?: AssetTextureTransfer,
  surface?: AssetSurfaceTransfer,
): number {
  return (
    (base?.pixels.byteLength ?? 0) +
    (surface?.normalTexture?.pixels.byteLength ?? 0) +
    (surface?.packedTexture?.pixels.byteLength ?? 0)
  );
}

export function createCatalogSurface(
  surface: AssetSurfaceTransfer,
): CatalogSurfaceTextures {
  const { normalTexture, packedTexture, ...factors } = surface;
  return {
    ...factors,
    normal: normalTexture && createAssetDataTexture(normalTexture),
    packed: packedTexture && createAssetDataTexture(packedTexture),
  };
}

export function applyCatalogSurface(
  material: THREE.MeshStandardMaterial,
  surface?: CatalogSurfaceTextures,
): void {
  material.normalMap = surface?.normal ?? null;
  material.roughnessMap = surface?.packed ?? null;
  material.metalnessMap = surface?.packed ?? null;
  material.aoMap =
    surface?.occlusionStrength !== undefined ? (surface.packed ?? null) : null;
  material.roughness = surface?.roughness ?? 0.76;
  material.metalness = surface?.metalness ?? 0.02;
  material.normalScale.setScalar(surface?.normalScale ?? 1);
  material.aoMapIntensity = surface?.occlusionStrength ?? 1;
}

export function catalogAssetMaterialSide(
  geometry: THREE.BufferGeometry,
): THREE.Side {
  return geometry.userData.orbsieAssetDoubleSided === true
    ? THREE.DoubleSide
    : THREE.FrontSide;
}

/** Create one rendering-owned texture while sharing immutable decoded pixels. */
export function createAssetDataTexture(
  texture: AssetTextureTransfer,
): THREE.DataTexture {
  const output = new THREE.DataTexture(
    texture.pixels,
    texture.width,
    texture.height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  output.colorSpace = texture.colorSpace;
  output.wrapS = texture.wrapS;
  output.wrapT = texture.wrapT;
  output.magFilter = texture.magFilter;
  output.minFilter = texture.minFilter;
  output.generateMipmaps = texture.generateMipmaps;
  output.channel = texture.channel;
  output.flipY = false;
  output.unpackAlignment = 1;
  output.needsUpdate = true;
  return output;
}
