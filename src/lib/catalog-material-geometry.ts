import { BufferAttribute, BufferGeometry } from "three";
import type {
  AssetSurfaceTransfer,
  AssetTextureTransfer,
} from "./asset-geometry-core";
import {
  CATALOG_EMISSION_ATTRIBUTE,
  MAX_CATALOG_SURFACE_PREPARED_VERTICES,
} from "./catalog-material-profile.mjs";
import {
  catalogMaterialRegions,
  planCatalogMaterialTriangles,
} from "./catalog-material-regions.mjs";

/** Bake material regions once, preserving precise holes in both renderers. */
export function prepareCatalogMaterialGeometry(
  source: BufferGeometry,
  base: AssetTextureTransfer | undefined,
  surface: AssetSurfaceTransfer,
  maxVertices: number,
  maxBytes: number,
): BufferGeometry {
  const uv = source.getAttribute("uv");
  const position = source.getAttribute("position");
  if (!uv || !position)
    throw new Error("Catalog material profile requires positions and UVs.");
  const index = source.index;
  const attributes = Object.entries(source.attributes);
  const emissionFactor = surface.emissiveFactor;
  const bytesPerVertex =
    (attributes.reduce(
      (count, [, attribute]) => count + attribute.itemSize,
      0,
    ) +
      (emissionFactor ? 3 : 0)) *
    Float32Array.BYTES_PER_ELEMENT;
  const regions = catalogMaterialRegions({
    mask: surface.alphaCutoff === undefined ? undefined : base,
    emitter: surface.emissiveTexture,
    alphaCutoff: surface.alphaCutoff,
    emissiveFactor: emissionFactor,
  });
  const triangles = planCatalogMaterialTriangles(
    [
      {
        count: index?.count ?? position.count,
        vertex: (offset) => index?.getX(offset) ?? offset,
        uv: (vertex) => [uv.getX(vertex), uv.getY(vertex)],
      },
    ],
    regions,
    Math.min(
      maxVertices,
      MAX_CATALOG_SURFACE_PREPARED_VERTICES,
      Math.floor(maxBytes / bytesPerVertex),
    ),
  );

  const geometry = new BufferGeometry();
  for (const [name, sourceAttribute] of attributes) {
    const size = sourceAttribute.itemSize;
    const values = new Float32Array(triangles.length * 3 * size);
    let offset = 0;
    for (const {
      corners: [a, b, c],
      vertices,
    } of triangles) {
      for (const [, , wb, wc] of vertices) {
        const wa = 1 - wb - wc;
        for (let component = 0; component < size; component++)
          values[offset++] =
            wa * sourceAttribute.getComponent(a, component) +
            wb * sourceAttribute.getComponent(b, component) +
            wc * sourceAttribute.getComponent(c, component);
      }
    }
    geometry.setAttribute(name, new BufferAttribute(values, size));
  }
  if (emissionFactor) {
    const emission = new Float32Array(triangles.length * 9);
    let offset = 0;
    for (const triangle of triangles)
      for (let vertex = 0; vertex < 3; vertex++)
        for (let channel = 0; channel < 3; channel++)
          emission[offset++] =
            triangle.emission[channel] * emissionFactor[channel];
    geometry.setAttribute(
      CATALOG_EMISSION_ATTRIBUTE,
      new BufferAttribute(emission, 3),
    );
  }

  geometry.userData = { ...source.userData, orbsieCatalogSurface: true };
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
