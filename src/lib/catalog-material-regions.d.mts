type RegionImage = {
  width: number;
  height: number;
  pixels: Uint8Array;
};
type Vec3 = readonly [number, number, number];
type Region = {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
  emission: Vec3;
};

export function catalogMaterialRegions(options: {
  mask?: RegionImage;
  emitter?: RegionImage;
  alphaCutoff?: number;
  emissiveFactor?: Vec3;
}): Region[];

export function planCatalogMaterialTriangles(
  sources: readonly {
    count: number;
    vertex(offset: number): number;
    uv(index: number): readonly [number, number];
  }[],
  regions: readonly Region[],
  limit: number,
): {
  corners: Vec3;
  vertices: readonly (readonly [number, number, number, number])[];
  emission: Vec3;
}[];
