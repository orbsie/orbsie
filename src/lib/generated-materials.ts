import type { BufferGeometry } from "three";

export const BROWSER_MATERIAL_NAME_PREFIX = "orbsie:material:";
export const GENERATED_SURFACE_ATTRIBUTE = "orbsieSurface";

export type GeneratedMaterialSpan = {
  readonly start: number;
  readonly count: number;
  readonly name?: string;
  readonly roughness: number;
  readonly metalness: number;
};

/** These non-indexed spans are reconstructed from verified GLB primitives. */
export function generatedMaterialSpans(
  geometry: BufferGeometry,
): readonly GeneratedMaterialSpan[] | undefined {
  return geometry.userData.orbsieMaterialSpans;
}
