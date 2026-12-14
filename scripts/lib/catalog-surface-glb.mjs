import { packCatalogGlb } from "./catalog-glb-atlas.mjs";

const sampler = {
  magFilter: 9728,
  minFilter: 9728,
  wrapS: 33071,
  wrapT: 33071,
};

/**
 * Write a compact self-contained GLB from a reviewed static surface mesh.
 * @param {{
 *   position: Float32Array, uv: Float32Array, normal?: Float32Array,
 *   basePng: Uint8Array, emissivePng?: Uint8Array,
 *   alphaCutoff?: number, emissiveFactor?: number[],
 *   materialName: string, doubleSided?: boolean,
 * }} options
 */
export function packCatalogSurfaceGlb({
  position,
  uv,
  normal,
  basePng,
  emissivePng,
  alphaCutoff,
  emissiveFactor = [1, 1, 1],
  materialName,
  doubleSided = false,
}) {
  const parts = [];
  const bufferViews = [];
  const append = (data) => {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const pad = (4 - (length % 4)) % 4;
    bufferViews.push({
      buffer: 0,
      byteOffset: length + pad,
      byteLength: bytes.length,
    });
    if (pad) parts.push(Buffer.alloc(pad));
    parts.push(bytes);
    return bufferViews.length - 1;
  };
  const count = position.length / 3;
  const attributes = {
    POSITION: 0,
    TEXCOORD_0: 1,
    ...(normal ? { NORMAL: 2 } : {}),
  };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let offset = 0; offset < position.length; offset++) {
    const axis = offset % 3;
    min[axis] = Math.min(min[axis], position[offset]);
    max[axis] = Math.max(max[axis], position[offset]);
  }
  const accessors = [
    {
      bufferView: append(position),
      componentType: 5126,
      count,
      type: "VEC3",
      min,
      max,
    },
    { bufferView: append(uv), componentType: 5126, count, type: "VEC2" },
  ];
  if (normal)
    accessors.push({
      bufferView: append(normal),
      componentType: 5126,
      count,
      type: "VEC3",
    });
  const images = [
    { bufferView: append(basePng), mimeType: "image/png" },
    ...(emissivePng
      ? [{ bufferView: append(emissivePng), mimeType: "image/png" }]
      : []),
  ];
  const material = {
    name: materialName,
    doubleSided,
    pbrMetallicRoughness: {
      baseColorTexture: { index: 0 },
      metallicFactor: 0,
      roughnessFactor: 0.9,
    },
    ...(alphaCutoff === undefined ? {} : { alphaMode: "MASK", alphaCutoff }),
    ...(emissivePng ? { emissiveTexture: { index: 1 }, emissiveFactor } : {}),
  };
  const binary = Buffer.concat(parts);
  return packCatalogGlb(
    {
      asset: { version: "2.0" },
      buffers: [{ byteLength: binary.length }],
      bufferViews,
      accessors,
      images,
      samplers: [sampler],
      textures: images.map((_, source) => ({ source, sampler: 0 })),
      materials: [material],
      meshes: [{ primitives: [{ attributes, material: 0 }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
      scene: 0,
    },
    binary,
  );
}
