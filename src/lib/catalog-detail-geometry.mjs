import { MAX_CATALOG_DETAIL_ASSET_BYTES } from "./catalog-detail-family.mjs";
import { parseCatalogGlb } from "./catalog-glb-validation.mjs";

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sorted(value[key])]),
  );
}

/** Hash exact indexed geometry, pivots, transforms, UVs, and material settings. */
export async function catalogDetailGeometrySha256(bytes) {
  const { json, binary } = parseCatalogGlb(bytes);
  const viewIndices = [
    ...new Set(json.accessors.map(({ bufferView }) => bufferView)),
  ].sort((a, b) => a - b);
  if (viewIndices.length > 64)
    throw new Error("Catalog detail geometry has too many buffer views.");
  const geometry = new Map();
  let geometryBytes = 0;
  for (const index of viewIndices) {
    const view = json.bufferViews[index];
    const offset = view?.byteOffset ?? 0;
    const length = view?.byteLength;
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(length) ||
      length < 1 ||
      offset + length > binary.length
    )
      throw new Error(
        "Catalog detail geometry references an invalid buffer range.",
      );
    geometryBytes += length;
    if (geometryBytes > MAX_CATALOG_DETAIL_ASSET_BYTES)
      throw new Error("Catalog detail geometry exceeds its identity budget.");
    geometry.set(index, {
      view,
      bytes: binary.subarray(offset, offset + length),
    });
  }
  const payload = {
    accessors: json.accessors,
    meshes: json.meshes,
    nodes: json.nodes,
    scene: json.scene ?? 0,
    scenes: json.scenes,
    materials: json.materials,
    samplers: json.samplers,
    textures: json.textures,
    views: [...geometry.values()].map(({ view }) => [
      view.byteLength,
      view.byteStride ?? null,
      view.target ?? null,
    ]),
  };
  const data = new TextEncoder().encode(JSON.stringify(sorted(payload)));
  if (!globalThis.crypto?.subtle)
    throw new Error("This runtime cannot verify catalog geometry identity.");
  const identity = new Uint8Array(4 + data.length + geometryBytes);
  new DataView(identity.buffer).setUint32(0, data.length, true);
  identity.set(data, 4);
  let offset = 4 + data.length;
  for (const { bytes } of geometry.values()) {
    identity.set(bytes, offset);
    offset += bytes.length;
  }
  const digest = await globalThis.crypto.subtle.digest("SHA-256", identity);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
