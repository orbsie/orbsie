import { packCatalogGlb } from "./catalog-glb-atlas.mjs";

export const MAX_ANIMATION_SOURCE_BYTES = 8 * 1024 * 1024;
const align4 = (value) => Math.ceil(value / 4) * 4;

function sourceChunks(bytes) {
  if (
    bytes.length < 28 ||
    bytes.length > MAX_ANIMATION_SOURCE_BYTES ||
    bytes.toString("ascii", 0, 4) !== "glTF" ||
    bytes.readUInt32LE(4) !== 2 ||
    bytes.readUInt32LE(8) !== bytes.length ||
    bytes.toString("ascii", 16, 20) !== "JSON"
  )
    throw Error("Expected a bounded source GLB with a JSON chunk.");
  const jsonLength = bytes.readUInt32LE(12);
  const binaryStart = 28 + jsonLength;
  if (
    jsonLength % 4 !== 0 ||
    binaryStart >= bytes.length ||
    bytes.readUInt32LE(binaryStart - 8) !== bytes.length - binaryStart ||
    bytes.readUInt32LE(binaryStart - 4) !== 0x004e4942
  )
    throw Error("Expected one complete source GLB BIN chunk.");
  const json = JSON.parse(bytes.toString("utf8", 20, binaryStart - 8));
  const binary = bytes.subarray(binaryStart);
  const [buffer, ...additional] = json.buffers ?? [];
  if (
    !buffer ||
    additional.length ||
    buffer.uri ||
    !Number.isSafeInteger(buffer.byteLength) ||
    buffer.byteLength > binary.length ||
    buffer.byteLength < binary.length - 3
  )
    throw Error(
      "Animation compaction requires a single embedded source buffer.",
    );
  return { json, binary: binary.subarray(0, buffer.byteLength) };
}

export function retainCatalogAnimationClips(bytes, names) {
  const { json, binary } = sourceChunks(bytes);
  const byName = new Map();
  for (const clip of json.animations ?? []) {
    if (byName.has(clip.name))
      throw Error(`Duplicate source clip name ${clip.name}.`);
    byName.set(clip.name, clip);
  }
  if (new Set(names).size !== names.length)
    throw Error("Select each source clip at most once.");
  json.animations = names.map((name) => {
    const clip = byName.get(name);
    if (!clip) throw Error(`No source clip named ${name}.`);
    return clip;
  });

  const accessors = [];
  const views = [];
  const accessorIds = new Map();
  const viewIds = new Map();
  // Map direct references used by the profiles supported by the inspector.
  // Unsupported extensions, sparse accessors and morph targets fail closed.
  function addView(index) {
    if (!viewIds.has(index)) {
      const view = json.bufferViews[index];
      if (!view || view.buffer !== 0 || view.extensions)
        throw Error("Unsupported storage for an animation source buffer view.");
      viewIds.set(index, views.length);
      views.push(view);
    }
    return viewIds.get(index);
  }
  function addAccessor(index) {
    if (!accessorIds.has(index)) {
      const accessor = json.accessors[index];
      if (!accessor || accessor.sparse || accessor.extensions)
        throw Error("Unsupported animation source accessor.");
      accessorIds.set(index, accessors.length);
      accessors.push({ ...accessor, bufferView: addView(accessor.bufferView) });
    }
    return accessorIds.get(index);
  }
  for (const mesh of json.meshes) {
    for (const primitive of mesh.primitives) {
      if (primitive.targets?.length || primitive.extensions)
        throw Error(
          "Animation compaction requires primitives without morph targets or extensions.",
        );
      for (const [key, index] of Object.entries(primitive.attributes))
        primitive.attributes[key] = addAccessor(index);
      if (primitive.indices !== undefined)
        primitive.indices = addAccessor(primitive.indices);
    }
  }
  for (const skin of json.skins ?? [])
    if (skin.inverseBindMatrices !== undefined)
      skin.inverseBindMatrices = addAccessor(skin.inverseBindMatrices);
  for (const clip of json.animations)
    for (const sampler of clip.samplers) {
      sampler.input = addAccessor(sampler.input);
      sampler.output = addAccessor(sampler.output);
    }
  for (const image of json.images ?? [])
    if (image.bufferView !== undefined)
      image.bufferView = addView(image.bufferView);

  let length = 0;
  const segments = views.map((view) => {
    const start = view.byteOffset ?? 0;
    const end = start + view.byteLength;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end > binary.length ||
      end <= start
    )
      throw Error("Animation source buffer view is out of bounds.");
    const offset = length;
    length += align4(view.byteLength);
    return { offset, bytes: binary.subarray(start, end) };
  });
  const packed = Buffer.alloc(length);
  json.bufferViews = views.map((view, index) => {
    const segment = segments[index];
    segment.bytes.copy(packed, segment.offset);
    return { ...view, byteOffset: segment.offset };
  });
  json.accessors = accessors;
  json.buffers[0].byteLength = packed.length;
  return packCatalogGlb(json, packed);
}

export function scaleCatalogAnimationRig(bytes, factor) {
  if (!Number.isFinite(factor) || factor <= 0)
    throw Error("Expected a finite positive whole-rig scale.");
  const { json, binary } = sourceChunks(bytes);
  if (
    json.scenes?.length !== 1 ||
    !Array.isArray(json.scenes[0].nodes) ||
    !json.scenes[0].nodes.length ||
    !Array.isArray(json.nodes)
  )
    throw Error(
      "Whole-rig scaling requires one active scene with source roots.",
    );
  const scene = json.scenes[0];
  const index = json.nodes.length;
  json.nodes.push({
    name: "Catalog scale",
    children: scene.nodes,
    scale: [factor, factor, factor],
  });
  scene.nodes = [index];
  return packCatalogGlb(json, binary);
}
