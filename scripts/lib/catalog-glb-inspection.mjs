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

/** Inspect a small, self-contained GLB for offline catalog admission. */
export async function inspectCatalogGlb(bytes, options) {
  const { gltf, selectedNodes, runtimeProfile } = inspectCatalogGlbDocument(
    bytes,
    options,
  );
  let source;
  try {
    source = await transformedCatalogSourceBounds(
      bytes,
      "/models/catalog-inspection.glb",
      selectedNodes?.map(({ index }) => index),
    );
  } catch (error) {
    reject(
      `transformed scene geometry could not be inspected (${error.message}).`,
    );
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
    ...(profile ? { runtimeProfile: profile } : {}),
  };
}
