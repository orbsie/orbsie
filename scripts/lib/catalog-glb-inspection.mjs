import sharp from "sharp";
import {
  MAX_CATALOG_SURFACE_REGION_DIMENSION,
  MAX_CATALOG_SURFACE_PREPARED_VERTICES,
} from "../../src/lib/catalog-material-profile.mjs";
import {
  catalogMaterialRegions,
  planCatalogMaterialTriangles,
} from "../../src/lib/catalog-material-regions.mjs";
import { parseCatalogRuntimeProfile } from "../../src/lib/catalog-runtime-profile.mjs";
import { transformedCatalogSourceBounds } from "./catalog-source-bounds.mjs";
import {
  inspectCatalogGlbDocument,
  MAX_CATALOG_BOUND,
} from "../../src/lib/catalog-glb-validation.mjs";
export { parseCatalogGlb } from "../../src/lib/catalog-glb-validation.mjs";

function reject(message) {
  throw new Error(`Catalog GLB rejected: ${message}`);
}

function validateBounds(bounds) {
  const min = bounds?.min;
  const max = bounds?.max;
  if (
    !Array.isArray(min) ||
    !Array.isArray(max) ||
    min.length !== 3 ||
    max.length !== 3
  )
    reject("transformed bounds are missing.");
  if (
    ![...min, ...max].every(
      (value) => Number.isFinite(value) && Math.abs(value) <= MAX_CATALOG_BOUND,
    )
  )
    reject(`transformed bounds must remain within ±${MAX_CATALOG_BOUND}.`);
  for (let axis = 0; axis < 3; axis++)
    if (min[axis] > max[axis]) reject("transformed bounds are inverted.");
  const size = max.map((value, axis) => value - min[axis]);
  if (
    !size.some((value) => value > 0) ||
    size.some((value) => !Number.isFinite(value) || value > MAX_CATALOG_BOUND)
  )
    reject("transformed bounds are empty or exceed the extent limit.");
  return { min: [...min], max: [...max], size };
}

async function decodeRegionImage(bytes) {
  if (!bytes) return undefined;
  const { data, info } = await sharp(bytes, {
    limitInputPixels: MAX_CATALOG_SURFACE_REGION_DIMENSION ** 2,
  })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { pixels: data, width: info.width, height: info.height };
}

function sourceGeometryUv(geometry) {
  const index = geometry.index;
  const uv = geometry.getAttribute("uv");
  return {
    count: index?.count ?? geometry.getAttribute("position").count,
    vertex: (offset) => index?.getX(offset) ?? offset,
    uv: (vertex) => [uv?.getX(vertex), uv?.getY(vertex)],
  };
}

/** Inspect a small, self-contained GLB for offline catalog admission. */
export async function inspectCatalogGlb(bytes, options) {
  const {
    gltf,
    selectedNodes,
    runtimeProfile,
    materialProfile,
    materialImages,
    detailTextureBytes,
  } = inspectCatalogGlbDocument(bytes, options);
  let source;
  const sources = [];
  try {
    source = await transformedCatalogSourceBounds(
      bytes,
      "/models/catalog-inspection.glb",
      selectedNodes?.map(({ index }) => index),
      materialProfile &&
        ((geometry) => sources.push(sourceGeometryUv(geometry))),
    );
  } catch (error) {
    reject(
      `transformed scene geometry could not be inspected (${error.message}).`,
    );
  }
  if (materialImages) {
    try {
      const [mask, emitter] = await Promise.all([
        decodeRegionImage(materialImages.mask),
        decodeRegionImage(materialImages.emitter),
      ]);
      const regions = catalogMaterialRegions({
        mask,
        emitter,
        alphaCutoff: materialProfile.alphaCutoff,
        emissiveFactor: materialImages.emissiveFactor,
      });
      planCatalogMaterialTriangles(
        sources,
        regions,
        MAX_CATALOG_SURFACE_PREPARED_VERTICES,
      );
    } catch (error) {
      reject(error.message);
    }
  }

  const nodes = selectedNodes?.map(({ id, name, index }) => {
    const matrix = source.nodeMatrices?.get(index);
    if (!matrix) reject("requested attachment node could not be measured.");
    return {
      id,
      name,
      restMatrix: matrix.map((value) => Number(value.toFixed(8))),
    };
  });
  const profile = nodes
    ? parseCatalogRuntimeProfile({ ...runtimeProfile, nodes })
    : runtimeProfile;
  return {
    gltf,
    bounds: validateBounds(source.bounds),
    ...(detailTextureBytes === undefined ? {} : { detailTextureBytes }),
    ...(profile ? { runtimeProfile: profile } : {}),
    ...(materialProfile ? { materialProfile } : {}),
  };
}
