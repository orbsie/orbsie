import { CATALOG_DETAIL_LIMITS } from "./catalog-detail-family.mjs";
import {
  CATALOG_SURFACE_PROFILE,
  MAX_CATALOG_SURFACE_DECODED_BYTES,
  MAX_CATALOG_SURFACE_REGION_DIMENSION,
  MAX_CATALOG_SURFACE_SOURCE_VERTICES,
  MAX_CATALOG_SURFACE_TEXTURE_DIMENSION,
  parseCatalogMaterialProfile,
} from "./catalog-material-profile.mjs";
import { inspectCatalogArticulation } from "./catalog-articulation-validation.mjs";
import {
  CATALOG_ARTICULATION_PROFILE,
  catalogArticulationNodeName,
  MAX_CATALOG_ATTACHMENTS,
  MAX_CATALOG_EDITABLE_PARTS,
  MAX_ARTICULATION_NODES,
  MAX_ARTICULATION_TRIANGLE_VERTICES,
  parseCatalogRuntimeProfile,
} from "./catalog-runtime-profile.mjs";
import { catalogJpegDimensions } from "./catalog-jpeg.mjs";

const MAX_GLB_BYTES = 2 * 1024 * 1024;
const MAX_TRIANGLE_VERTICES = 65_000;
const MAX_NODES = 2_048;
const MAX_NODE_DEPTH = 128;
export const MAX_CATALOG_BOUND = 10_000;
const MAX_ABS_BOUND = MAX_CATALOG_BOUND;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const COMPONENT_BYTES = new Map([
  [5120, 1],
  [5121, 1],
  [5122, 2],
  [5123, 2],
  [5125, 4],
  [5126, 4],
]);
const TYPE_COMPONENTS = new Map([
  ["SCALAR", 1],
  ["VEC2", 2],
  ["VEC3", 3],
  ["VEC4", 4],
  ["MAT2", 4],
  ["MAT3", 9],
  ["MAT4", 16],
]);
const ATTRIBUTE_NAMES = new Set([
  "POSITION",
  "NORMAL",
  "TANGENT",
  "TEXCOORD_0",
  "TEXCOORD_1",
  "TEXCOORD_2",
  "COLOR_0",
]);

function reject(message) {
  throw new Error(`Catalog GLB rejected: ${message}`);
}

function object(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    reject(`${label} must be an object.`);
  return value;
}

function array(value, label) {
  if (!Array.isArray(value)) reject(`${label} must be an array.`);
  return value;
}

function integer(value, label, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum)
    reject(`${label} must be an integer of at least ${minimum}.`);
  return value;
}

function itemAt(items, index, label) {
  integer(index, `${label} index`);
  if (index >= items.length) reject(`${label} index is out of range.`);
  return items[index];
}

function hasPngTransparencyChunk(bytes) {
  let offset = 8;
  while (offset + 12 <= bytes.byteLength) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
    const length = view.getUint32(0, false);
    const type = view.getUint32(4, false);
    const end = offset + 12 + length;
    if (end > bytes.byteLength) reject("embedded PNG chunk is truncated.");
    if (type === 0x74524e53) return true;
    if (type === 0x49454e44) return false;
    offset = end;
  }
  reject("embedded PNG chunks are incomplete.");
}

export function parseCatalogGlb(bytes) {
  if (!(bytes instanceof Uint8Array))
    reject("input must be a Uint8Array or Buffer.");
  if (bytes.byteLength > MAX_GLB_BYTES)
    reject(`file exceeds the ${MAX_GLB_BYTES} byte limit.`);
  if (bytes.byteLength < 20) reject("header or JSON chunk is truncated.");

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67)
    reject("header magic is invalid.");
  if (view.getUint32(4, true) !== 2) reject("only GLB version 2 is supported.");
  if (view.getUint32(8, true) !== bytes.byteLength)
    reject("declared GLB length does not match the input length.");

  let offset = 12;
  let jsonChunk;
  let binary = new Uint8Array(0);
  let chunkIndex = 0;
  while (offset < bytes.byteLength) {
    if (offset + 8 > bytes.byteLength) reject("chunk header is truncated.");
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + length;
    if (length % 4 !== 0) reject("chunk length is not four-byte aligned.");
    if (end > bytes.byteLength)
      reject("chunk exceeds the declared GLB length.");
    if (chunkIndex === 0 && type !== 0x4e4f534a)
      reject("the first chunk must be JSON.");
    if (chunkIndex === 1 && type !== 0x004e4942)
      reject("only one BIN chunk may follow the JSON chunk.");
    if (chunkIndex > 1) reject("unexpected extra GLB chunk.");
    if (type === 0x4e4f534a) jsonChunk = bytes.subarray(start, end);
    else if (type === 0x004e4942) binary = bytes.subarray(start, end);
    else reject("chunk type is unsupported.");
    chunkIndex++;
    offset = end;
  }
  if (offset !== bytes.byteLength || !jsonChunk)
    reject("JSON chunk is missing or chunk lengths are inconsistent.");

  let json;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(jsonChunk);
    json = object(JSON.parse(text.trim()), "JSON root");
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.startsWith("Catalog GLB rejected:")
    )
      throw error;
    reject("JSON chunk is invalid.");
  }
  return { json, binary };
}

function validateNoExtensions(value, label = "document", depth = 0) {
  if (depth > 64) reject("document nesting exceeds the supported depth.");
  if (Array.isArray(value)) {
    value.forEach((entry, index) =>
      validateNoExtensions(entry, `${label}[${index}]`, depth + 1),
    );
    return;
  }
  if (!value || typeof value !== "object") return;
  if (Object.hasOwn(value, "extensions")) {
    const extensions = object(value.extensions, `${label}.extensions`);
    if (Object.keys(extensions).length)
      reject(`${label} uses unsupported extensions.`);
  }
  for (const [key, child] of Object.entries(value))
    if (key !== "extensions")
      validateNoExtensions(child, `${label}.${key}`, depth + 1);
}

function validateContainers(json, binary) {
  if (json.asset?.version !== "2.0") reject("asset.version must be 2.0.");
  if (json.asset?.minVersion && json.asset.minVersion !== "2.0")
    reject("asset.minVersion is unsupported.");
  const extensionsUsed = array(json.extensionsUsed ?? [], "extensionsUsed");
  const extensionsRequired = array(
    json.extensionsRequired ?? [],
    "extensionsRequired",
  );
  if (
    extensionsUsed.some((extension) => extension !== "KHR_materials_unlit") ||
    extensionsRequired.some((extension) => extension !== "KHR_materials_unlit")
  )
    reject("document uses unsupported extensions.");
  validateNoExtensions(json);

  const buffers = array(json.buffers ?? [], "buffers");
  if (buffers.length > 1) reject("only one GLB buffer is supported.");
  if (buffers.length === 0) {
    if (binary.byteLength) reject("BIN chunk has no buffer declaration.");
  } else {
    const buffer = object(buffers[0], "buffer");
    if (Object.hasOwn(buffer, "uri"))
      reject("external and data URI buffers are unsupported.");
    const declaredLength = integer(buffer.byteLength, "buffer.byteLength", 1);
    if (
      declaredLength > binary.byteLength ||
      binary.byteLength - declaredLength > 3
    )
      reject("buffer.byteLength does not match the GLB BIN chunk.");
  }

  const bufferViews = array(json.bufferViews ?? [], "bufferViews");
  for (let index = 0; index < bufferViews.length; index++) {
    const bufferView = object(bufferViews[index], `bufferViews[${index}]`);
    if ((bufferView.buffer ?? 0) !== 0 || buffers.length !== 1)
      reject("bufferViews must reference the self-contained GLB buffer.");
    const byteOffset = integer(
      bufferView.byteOffset ?? 0,
      "bufferView.byteOffset",
    );
    const byteLength = integer(
      bufferView.byteLength,
      "bufferView.byteLength",
      1,
    );
    if (byteOffset + byteLength > buffers[0].byteLength)
      reject("bufferView exceeds the declared buffer length.");
    if (bufferView.byteStride !== undefined) {
      const stride = integer(bufferView.byteStride, "bufferView.byteStride", 4);
      if (stride > 252 || stride % 4 !== 0)
        reject("bufferView.byteStride is unsupported.");
    }
    if (
      bufferView.target !== undefined &&
      ![34962, 34963].includes(bufferView.target)
    )
      reject("bufferView.target is unsupported.");
  }

  const accessors = array(json.accessors ?? [], "accessors");
  for (let index = 0; index < accessors.length; index++) {
    const accessor = object(accessors[index], `accessors[${index}]`);
    if (accessor.sparse !== undefined)
      reject("sparse accessors are unsupported.");
    const count = integer(accessor.count, `accessors[${index}].count`, 1);
    if (count > MAX_TRIANGLE_VERTICES)
      reject("an accessor exceeds the geometry vertex limit.");
    const componentBytes = COMPONENT_BYTES.get(accessor.componentType);
    const components = TYPE_COMPONENTS.get(accessor.type);
    if (!componentBytes || !components)
      reject(`accessors[${index}] has an unsupported component type or shape.`);
    const bufferView = object(
      itemAt(
        bufferViews,
        accessor.bufferView,
        `accessors[${index}].bufferView`,
      ),
      `bufferViews[${accessor.bufferView}]`,
    );
    const accessorOffset = integer(
      accessor.byteOffset ?? 0,
      `accessors[${index}].byteOffset`,
    );
    const elementBytes = componentBytes * components;
    const stride = bufferView.byteStride ?? elementBytes;
    if (stride < elementBytes)
      reject(`accessors[${index}] has an invalid stride.`);
    const requiredBytes = accessorOffset + (count - 1) * stride + elementBytes;
    if (requiredBytes > bufferView.byteLength)
      reject(`accessors[${index}] exceeds its bufferView.`);
    for (const rangeName of ["min", "max"]) {
      if (accessor[rangeName] !== undefined) {
        if (
          !Array.isArray(accessor[rangeName]) ||
          accessor[rangeName].length !== components ||
          !accessor[rangeName].every(Number.isFinite)
        )
          reject(`accessors[${index}].${rangeName} is invalid.`);
      }
    }
  }
  return { bufferViews, accessors };
}

function validateMaterials(
  json,
  binary,
  bufferViews,
  surfaceProfile,
  detailLimits,
) {
  const materials = array(json.materials ?? [], "materials");
  const textures = array(json.textures ?? [], "textures");
  const images = array(json.images ?? [], "images");
  const samplers = array(json.samplers ?? [], "samplers");
  const textureLimit = surfaceProfile ? 4 : 3;
  if (textures.length > textureLimit || images.length > textureLimit)
    reject(
      `textured assets may use at most ${textureLimit} embedded PNG textures.`,
    );

  const materialTextureSets = [];
  let hasPbrMaps = false;
  for (let index = 0; index < materials.length; index++) {
    const material = object(materials[index], `materials[${index}]`);
    const alphaMode = material.alphaMode ?? "OPAQUE";
    if (alphaMode !== "OPAQUE" && !(surfaceProfile && alphaMode === "MASK"))
      reject(
        surfaceProfile
          ? "surface profiles allow OPAQUE or MASK alpha only."
          : "only OPAQUE alpha mode is supported.",
      );
    if (!surfaceProfile && material.emissiveTexture !== undefined)
      reject("emissiveTexture maps are unsupported.");
    if (
      material.doubleSided !== undefined &&
      typeof material.doubleSided !== "boolean"
    )
      reject("material sidedness must be a boolean.");
    const pbr = object(
      material.pbrMetallicRoughness ?? {},
      `materials[${index}].pbrMetallicRoughness`,
    );
    const textureReferences = {};
    for (const [role, infoValue] of [
      ["baseColor", pbr.baseColorTexture],
      ["normal", material.normalTexture],
      ["metallicRoughness", pbr.metallicRoughnessTexture],
      ["occlusion", material.occlusionTexture],
      ["emissive", material.emissiveTexture],
    ]) {
      if (infoValue === undefined) continue;
      const info = object(infoValue, `${role}Texture`);
      const textureIndex = integer(info.index, `${role}Texture.index`);
      if (info.texCoord !== undefined && info.texCoord !== 0)
        reject(`only TEXCOORD_0 ${role} maps are supported.`);
      if (role === "normal") {
        const scale = info.scale ?? 1;
        if (!Number.isFinite(scale) || scale < 0 || scale > 8)
          reject("normalTexture.scale must be between 0 and 8.");
      }
      if (role === "occlusion") {
        const strength = info.strength ?? 1;
        if (!Number.isFinite(strength) || strength < 0 || strength > 1)
          reject("occlusionTexture.strength must be between 0 and 1.");
      }
      textureReferences[role] = textureIndex;
    }
    if (
      textureReferences.normal !== undefined ||
      textureReferences.metallicRoughness !== undefined ||
      textureReferences.occlusion !== undefined
    )
      hasPbrMaps = true;
    if (
      textureReferences.occlusion !== undefined &&
      textureReferences.occlusion !== textureReferences.metallicRoughness
    )
      reject("occlusionTexture must share the metallic-roughness texture.");
    materialTextureSets.push(textureReferences);
    for (const [owner, factor] of [
      [pbr, "baseColorFactor"],
      [material, "emissiveFactor"],
    ]) {
      if (
        owner[factor] !== undefined &&
        (!Array.isArray(owner[factor]) || !owner[factor].every(Number.isFinite))
      )
        reject(`material ${factor} must contain finite numbers.`);
    }
    for (const factor of ["metallicFactor", "roughnessFactor"]) {
      const value = pbr[factor] ?? 1;
      if (!Number.isFinite(value)) reject(`material ${factor} must be finite.`);
    }
    const baseColorFactor = pbr.baseColorFactor ?? [1, 1, 1, 1];
    if (
      !Array.isArray(baseColorFactor) ||
      !baseColorFactor.every(Number.isFinite)
    )
      reject("material baseColorFactor must contain finite numbers.");
  }
  if (hasPbrMaps || surfaceProfile) {
    for (const material of materials) {
      const pbr = material.pbrMetallicRoughness ?? {};
      const baseColorFactor = pbr.baseColorFactor ?? [1, 1, 1, 1];
      if (
        baseColorFactor.length !== 4 ||
        !baseColorFactor.every((value) => value >= 0 && value <= 1) ||
        baseColorFactor[3] !== 1
      )
        reject("PBR catalog baseColorFactor must be opaque and within [0, 1].");
      for (const factor of ["metallicFactor", "roughnessFactor"]) {
        const value = pbr[factor] ?? 1;
        if (value < 0 || value > 1)
          reject(`PBR material ${factor} must be between 0 and 1.`);
      }
    }
  }

  const textureIndices = new Set(
    materialTextureSets.flatMap((references) => Object.values(references)),
  );
  if (!textures.length && (images.length || textureIndices.size))
    reject("image and material texture references must be complete.");
  if (detailLimits) {
    const set = materialTextureSets[0];
    const distinct = new Set([
      set?.baseColor,
      set?.normal,
      set?.metallicRoughness,
    ]);
    if (
      !hasPbrMaps ||
      textures.length !== 3 ||
      images.length !== 3 ||
      distinct.size !== 3 ||
      distinct.has(undefined)
    )
      reject("detail tiers require three distinct embedded opaque PBR maps.");
  }
  if (surfaceProfile && !textures.length)
    reject("surface profiles require embedded textures.");
  if (!textures.length)
    return {
      materials,
      materialTextureSets,
      pbr: false,
      textureCount: 0,
      embeddedTextures: false,
    };
  if (
    (json.extensionsUsed ?? []).length ||
    (json.extensionsRequired ?? []).length
  )
    reject("extensions are unsupported for textured catalog assets.");
  if (!materialTextureSets.length)
    reject("textured assets require material definitions.");
  if (
    !surfaceProfile &&
    !hasPbrMaps &&
    (textures.length !== 1 || images.length !== 1)
  )
    reject("legacy textured assets require one embedded base-color PNG.");
  if (textureIndices.size !== textures.length)
    reject("all textures must be referenced by catalog materials.");
  if (!textureIndices.has(0) && !hasPbrMaps && !surfaceProfile)
    reject("legacy base-color texture must use texture index 0.");

  let materialProfile;
  let maskIndex;
  let emitterIndex;
  if (surfaceProfile) {
    const first = materials[0];
    const set = materialTextureSets[0];
    const alphaCutoff =
      first.alphaMode === "MASK" ? (first.alphaCutoff ?? 0.5) : undefined;
    const emissiveMap = set.emissive === undefined ? undefined : true;
    try {
      materialProfile = parseCatalogMaterialProfile({
        schemaVersion: CATALOG_SURFACE_PROFILE,
        alphaCutoff,
        emissiveMap,
      });
    } catch (error) {
      reject(error.message);
    }
    const { baseColor, normal, metallicRoughness, emissive } = set;
    const mapped = [baseColor, normal, metallicRoughness, emissive].filter(
      (index) => index !== undefined,
    );
    if (baseColor === undefined || new Set(mapped).size !== mapped.length)
      reject("surface profiles require distinct maps including base color.");
    if (
      emissiveMap &&
      (!Array.isArray(first.emissiveFactor) ||
        first.emissiveFactor.length !== 3 ||
        !first.emissiveFactor.every((factor) => factor >= 0 && factor <= 1) ||
        !first.emissiveFactor.some((factor) => factor > 0))
    )
      reject("emissive maps require a nonzero emissiveFactor within [0, 1].");
    maskIndex = alphaCutoff === undefined ? undefined : baseColor;
    emitterIndex = emissive;
  }

  const referencedImages = new Set();
  for (let index = 0; index < textures.length; index++) {
    const texture = object(textures[index], `textures[${index}]`);
    if (index === maskIndex || index === emitterIndex) {
      const sampler = samplers[texture.sampler];
      if (
        !sampler ||
        sampler.magFilter !== 9728 ||
        sampler.minFilter !== 9728 ||
        sampler.wrapS !== 33071 ||
        sampler.wrapT !== 33071
      )
        reject(
          "cutout and emissive maps require nearest sampling and clamp-to-edge.",
        );
    }
    const source = integer(texture.source, `textures[${index}].source`);
    if (source >= images.length)
      reject("texture image source is out of range.");
    referencedImages.add(source);
    if (texture.sampler !== undefined) {
      const sampler = object(
        itemAt(samplers, texture.sampler, "texture.sampler"),
        "sampler",
      );
      const wrapping = new Set([33071, 33648, 10497]);
      const minification = new Set([9728, 9729, 9984, 9985, 9986, 9987]);
      if (sampler.wrapS !== undefined && !wrapping.has(sampler.wrapS))
        reject("sampler.wrapS is unsupported.");
      if (sampler.wrapT !== undefined && !wrapping.has(sampler.wrapT))
        reject("sampler.wrapT is unsupported.");
      if (
        sampler.magFilter !== undefined &&
        ![9728, 9729].includes(sampler.magFilter)
      )
        reject("sampler.magFilter is unsupported.");
      if (
        sampler.minFilter !== undefined &&
        !minification.has(sampler.minFilter)
      )
        reject("sampler.minFilter is unsupported.");
    }
  }
  if (referencedImages.size !== images.length)
    reject("all embedded images must be referenced by catalog textures.");
  if (surfaceProfile && textures.length !== images.length)
    reject("surface profile maps require distinct embedded images.");
  const maskSource = textures[maskIndex]?.source;
  const emitterSource = textures[emitterIndex]?.source;
  const materialImages = {};
  let decodedBytes = 0;
  let maskSize;
  let emitterSize;
  const colorSources = new Set(
    materialTextureSets.map(({ baseColor }) => textures[baseColor]?.source),
  );
  const dataSources = new Set(
    materialTextureSets.flatMap(({ normal, metallicRoughness }) => [
      textures[normal]?.source,
      textures[metallicRoughness]?.source,
    ]),
  );
  for (let index = 0; index < images.length; index++) {
    const image = object(images[index], `images[${index}]`);
    if (Object.hasOwn(image, "uri"))
      reject("external and data URI images are unsupported.");
    const maxEdge = detailLimits
      ? colorSources.has(index) && !dataSources.has(index)
        ? detailLimits.colorEdge
        : detailLimits.dataEdge
      : 1024;
    const jpeg =
      image.mimeType === "image/jpeg" &&
      (hasPbrMaps || surfaceProfile) &&
      index !== maskSource &&
      index !== emitterSource &&
      colorSources.has(index) &&
      !dataSources.has(index);
    if (image.mimeType !== "image/png" && !jpeg)
      reject(
        "catalog textures require embedded PNGs or a JPEG PBR base-color image.",
      );
    const imageView = object(
      itemAt(bufferViews, image.bufferView, "image.bufferView"),
      "image bufferView",
    );
    const imageOffset = imageView.byteOffset ?? 0;
    const imageBytes = binary.subarray(
      imageOffset,
      imageOffset + imageView.byteLength,
    );
    if (jpeg) {
      const dimensions = catalogJpegDimensions(imageBytes);
      if (!dimensions?.every((axis) => axis > 0 && axis <= maxEdge))
        reject(
          `embedded JPEG must have valid baseline dimensions within ${maxEdge}px.`,
        );
      if (detailLimits) decodedBytes += dimensions[0] * dimensions[1] * 4;
      if (surfaceProfile) {
        if (
          dimensions.some(
            (axis) => axis > MAX_CATALOG_SURFACE_TEXTURE_DIMENSION,
          )
        )
          reject("surface profile texture exceeds its dimension limit.");
        decodedBytes += dimensions[0] * dimensions[1] * 4;
      }
      continue;
    }
    if (
      imageBytes.byteLength < 33 ||
      imageBytes.byteLength > MAX_GLB_BYTES ||
      PNG_SIGNATURE.some((byte, byteIndex) => imageBytes[byteIndex] !== byte)
    )
      reject("embedded image is not a bounded PNG.");
    const pngView = new DataView(
      imageBytes.buffer,
      imageBytes.byteOffset,
      imageBytes.byteLength,
    );
    const width = pngView.getUint32(16, false);
    const height = pngView.getUint32(20, false);
    const colorType = imageBytes[25];
    if (
      pngView.getUint32(8, false) !== 13 ||
      pngView.getUint32(12, false) !== 0x49484452 ||
      width < 1 ||
      height < 1 ||
      width > maxEdge ||
      height > maxEdge ||
      width * height > maxEdge * maxEdge
    )
      reject(
        `embedded PNG dimensions are invalid or exceed the ${maxEdge}px limit.`,
      );
    if (detailLimits) decodedBytes += width * height * 4;
    if (surfaceProfile) {
      const region = index === maskSource || index === emitterSource;
      const limit = region
        ? MAX_CATALOG_SURFACE_REGION_DIMENSION
        : MAX_CATALOG_SURFACE_TEXTURE_DIMENSION;
      if (width > limit || height > limit)
        reject("surface profile texture exceeds its dimension limit.");
      decodedBytes += width * height * 4;
    }
    if (index === maskSource) {
      if (colorType !== 6 || imageBytes[24] !== 8)
        reject("catalog cutout PNG must contain 8-bit RGBA pixels.");
      materialImages.mask = imageBytes;
      maskSize = `${width}x${height}`;
    } else {
      if (
        (hasPbrMaps || surfaceProfile) &&
        (colorType !== 2 || hasPngTransparencyChunk(imageBytes))
      )
        reject("PBR catalog PNG images must use opaque RGB pixels.");
      if (index === emitterSource) {
        if (imageBytes[24] !== 8)
          reject("catalog emissive PNG must contain 8-bit RGB pixels.");
        materialImages.emitter = imageBytes;
        materialImages.emissiveFactor = materials[0].emissiveFactor;
        emitterSize = `${width}x${height}`;
      }
    }
  }
  if (detailLimits && decodedBytes > detailLimits.rgbaBytes)
    reject("catalog detail tier exceeds its decoded texture budget.");
  if (surfaceProfile && decodedBytes > MAX_CATALOG_SURFACE_DECODED_BYTES)
    reject("surface profile exceeds the aggregate decoded texture budget.");
  if (maskSize && emitterSize && maskSize !== emitterSize)
    reject("combined cutout and emissive maps require matching dimensions.");
  return {
    materials,
    ...(materialProfile ? { materialProfile, materialImages } : {}),
    materialTextureSets,
    pbr: hasPbrMaps,
    ...(detailLimits ? { detailTextureBytes: decodedBytes } : {}),
    textureCount: textureIndices.size,
    embeddedTextures: true,
  };
}

function validateSceneGraph(json, primitiveTriangleVertices, articulation) {
  const meshes = array(json.meshes ?? [], "meshes");
  const nodes = array(json.nodes ?? [], "nodes");
  const scenes = array(json.scenes ?? [], "scenes");
  const maxNodes = articulation ? MAX_ARTICULATION_NODES : MAX_NODES;
  if (nodes.length > maxNodes) reject(`node count exceeds ${maxNodes}.`);
  if (!scenes.length) reject("at least one scene is required.");
  if (json.scene !== undefined && integer(json.scene, "scene") >= scenes.length)
    reject("default scene index is out of range.");

  const parents = new Array(nodes.length).fill(0);
  const children = nodes.map((nodeValue, index) => {
    const node = object(nodeValue, `nodes[${index}]`);
    if (!articulation && node.skin !== undefined)
      reject("skinned nodes are unsupported.");
    if (node.weights !== undefined)
      reject("morph target weights are unsupported.");
    if (node.mesh !== undefined)
      itemAt(meshes, node.mesh, `nodes[${index}].mesh`);
    const transformKeys = ["matrix", "translation", "rotation", "scale"];
    if (
      node.matrix !== undefined &&
      transformKeys.slice(1).some((key) => node[key] !== undefined)
    )
      reject(`nodes[${index}] combines matrix and TRS transforms.`);
    const transformLengths = {
      matrix: 16,
      translation: 3,
      rotation: 4,
      scale: 3,
    };
    for (const [key, length] of Object.entries(transformLengths)) {
      if (node[key] === undefined) continue;
      if (
        !Array.isArray(node[key]) ||
        node[key].length !== length ||
        !node[key].every(
          (number) =>
            Number.isFinite(number) && Math.abs(number) <= MAX_ABS_BOUND,
        )
      )
        reject(`nodes[${index}].${key} is invalid or unbounded.`);
      if (key === "rotation" && node[key].every((number) => number === 0))
        reject(`nodes[${index}].rotation cannot be a zero quaternion.`);
    }
    const childNodes = array(node.children ?? [], `nodes[${index}].children`);
    const seen = new Set();
    for (const child of childNodes) {
      itemAt(nodes, child, `nodes[${index}].children`);
      if (seen.has(child)) reject("node repeats a child reference.");
      seen.add(child);
      if (++parents[child] > 1) reject("node has multiple parents.");
    }
    return childNodes;
  });
  for (let index = 0; index < scenes.length; index++) {
    const scene = object(scenes[index], `scenes[${index}]`);
    const roots = array(scene.nodes ?? [], `scenes[${index}].nodes`);
    const seen = new Set();
    for (const root of roots) {
      itemAt(nodes, root, `scenes[${index}].nodes`);
      if (seen.has(root)) reject("scene root is duplicated.");
      seen.add(root);
    }
  }

  const visitState = new Uint8Array(nodes.length);
  const visit = (index, depth) => {
    if (depth > MAX_NODE_DEPTH) reject(`node depth exceeds ${MAX_NODE_DEPTH}.`);
    if (visitState[index] === 1) reject("node graph contains a cycle.");
    if (visitState[index] === 2) return;
    visitState[index] = 1;
    for (const child of children[index]) visit(child, depth + 1);
    visitState[index] = 2;
  };
  for (let index = 0; index < nodes.length; index++) visit(index, 0);

  const activeSceneIndex = json.scene ?? 0;
  const activeScene = object(scenes[activeSceneIndex], "active scene");
  let activeTriangleVertices = 0;
  const activeNodes = new Set();
  const countActive = (index, depth) => {
    if (depth > MAX_NODE_DEPTH) reject(`node depth exceeds ${MAX_NODE_DEPTH}.`);
    activeNodes.add(index);
    const node = nodes[index];
    if (node.mesh !== undefined) {
      const mesh = meshes[node.mesh];
      for (const primitive of mesh.primitives)
        activeTriangleVertices += primitiveTriangleVertices.get(primitive);
    }
    for (const child of children[index]) countActive(child, depth + 1);
  };
  for (const root of activeScene.nodes ?? []) countActive(root, 0);
  const maxTriangleVertices = articulation
    ? MAX_ARTICULATION_TRIANGLE_VERTICES
    : MAX_TRIANGLE_VERTICES;
  if (activeTriangleVertices > maxTriangleVertices)
    reject(
      `active scene exceeds ${maxTriangleVertices.toLocaleString()} triangle vertices.`,
    );
  return { activeNodes, parents, activeTriangleVertices };
}

function validateGeometry(json, accessors, textureCount, articulation) {
  const meshes = array(json.meshes ?? [], "meshes");
  let primitiveCount = 0;
  let triangles = 0;
  let vertices = 0;
  let triangleVertices = 0;
  const primitiveTriangleVertices = new WeakMap();
  for (let meshIndex = 0; meshIndex < meshes.length; meshIndex++) {
    const mesh = object(meshes[meshIndex], `meshes[${meshIndex}]`);
    if (mesh.weights !== undefined)
      reject("morph target weights are unsupported.");
    const primitives = array(
      mesh.primitives,
      `meshes[${meshIndex}].primitives`,
    );
    for (
      let primitiveIndex = 0;
      primitiveIndex < primitives.length;
      primitiveIndex++
    ) {
      const primitive = object(
        primitives[primitiveIndex],
        `mesh primitive ${meshIndex}:${primitiveIndex}`,
      );
      if (primitive.mode !== undefined && primitive.mode !== 4)
        reject("only triangle-list primitives are supported.");
      if (
        primitive.targets !== undefined &&
        array(primitive.targets, "primitive.targets").length
      )
        reject("morph targets are unsupported.");
      const attributes = object(primitive.attributes, "primitive.attributes");
      for (const name of Object.keys(attributes)) {
        if (
          !ATTRIBUTE_NAMES.has(name) &&
          !(articulation && (name === "JOINTS_0" || name === "WEIGHTS_0"))
        )
          reject(`primitive attribute ${name} is unsupported.`);
      }
      const positionIndex = integer(attributes.POSITION, "POSITION accessor");
      const position = object(
        itemAt(accessors, positionIndex, "POSITION accessor"),
        "POSITION accessor",
      );
      if (position.type !== "VEC3" || position.componentType !== 5126)
        reject("POSITION accessor must contain float VEC3 values.");
      const positionCount = position.count;
      for (const [name, accessorValue] of Object.entries(attributes)) {
        const attributeIndex = integer(accessorValue, `${name} accessor`);
        const attribute = object(
          itemAt(accessors, attributeIndex, `${name} accessor`),
          `${name} accessor`,
        );
        if (attribute.count !== positionCount)
          reject(`${name} accessor count does not match POSITION.`);
        const expectedComponents =
          name === "TEXCOORD_0" ||
          name === "TEXCOORD_1" ||
          name === "TEXCOORD_2"
            ? ["VEC2"]
            : name === "NORMAL"
              ? ["VEC3"]
              : ["TANGENT", "JOINTS_0", "WEIGHTS_0"].includes(name)
                ? ["VEC4"]
                : name === "COLOR_0"
                  ? ["VEC3", "VEC4"]
                  : ["VEC3"];
        if (!expectedComponents.includes(attribute.type))
          reject(`${name} accessor has an unsupported shape.`);
      }
      const indexAccessor =
        primitive.indices === undefined
          ? undefined
          : object(
              itemAt(
                accessors,
                integer(primitive.indices, "indices accessor"),
                "indices accessor",
              ),
              "indices accessor",
            );
      if (
        indexAccessor &&
        (indexAccessor.type !== "SCALAR" ||
          ![5121, 5123, 5125].includes(indexAccessor.componentType))
      )
        reject("indices must use an unsigned scalar accessor.");
      const elementCount = indexAccessor?.count ?? positionCount;
      if (elementCount < 3 || elementCount % 3 !== 0)
        reject("triangle primitive has an empty or incomplete triangle list.");
      const count = elementCount / 3;
      primitiveCount++;
      triangles += count;
      vertices += positionCount;
      triangleVertices += elementCount;
      primitiveTriangleVertices.set(primitive, elementCount);
      if (
        vertices > MAX_TRIANGLE_VERTICES ||
        triangleVertices > MAX_TRIANGLE_VERTICES
      )
        reject(
          `geometry exceeds ${MAX_TRIANGLE_VERTICES.toLocaleString()} triangle vertices.`,
        );
      if (textureCount && !Number.isSafeInteger(attributes.TEXCOORD_0))
        reject("textured primitives require TEXCOORD_0.");
      if (primitive.material !== undefined)
        integer(primitive.material, "primitive.material");
    }
  }
  if (!primitiveCount) reject("asset contains no mesh primitives.");
  if (articulation && primitiveCount > 128)
    reject("articulation primitive count exceeds the supported limit.");
  if (
    !articulation &&
    json.animations !== undefined &&
    array(json.animations, "animations").length
  )
    reject("animations are unsupported.");
  if (
    !articulation &&
    json.skins !== undefined &&
    array(json.skins, "skins").length
  )
    reject("skins are unsupported.");
  return {
    meshes,
    primitiveCount,
    triangles,
    vertices,
    primitiveTriangleVertices,
  };
}

function validateMaterialReferences(
  json,
  materialData,
  textureCount,
  articulation,
) {
  const meshItems = array(json.meshes ?? [], "meshes");
  const { materials, materialTextureSets } = materialData;
  const isPbrProfile = materialData.pbr;
  const surfaceProfile = materialData.materialProfile;
  const doubleSided = materials.some(
    (material) => material.doubleSided === true,
  );
  let sharedTextureSet;
  let sharedCoefficients;
  if (doubleSided && !textureCount && !articulation)
    reject("double-sided assets require a base-color texture.");
  for (const mesh of meshItems) {
    for (const primitive of mesh.primitives) {
      if (
        surfaceProfile &&
        json.accessors[primitive.attributes.COLOR_0]?.type === "VEC4"
      )
        reject("surface profiles do not support vertex alpha.");
      if (
        primitive.material !== undefined &&
        primitive.material >= materials.length
      )
        reject("primitive material index is out of range.");
      if (textureCount) {
        if (!Number.isSafeInteger(primitive.material))
          reject("textured primitives require an explicit material.");
        const material = materials[primitive.material];
        if ((material.doubleSided === true) !== doubleSided)
          reject(
            "mixed single-sided and double-sided catalog primitives are unsupported.",
          );
        const pbr = material.pbrMetallicRoughness ?? {};
        const textureSet = materialTextureSets[primitive.material];
        if (textureSet.baseColor === undefined)
          reject("mixed textured and untextured primitives are unsupported.");
        if (sharedTextureSet === undefined) sharedTextureSet = textureSet;
        else if (
          JSON.stringify(sharedTextureSet) !== JSON.stringify(textureSet)
        )
          reject("textured primitives must share one material texture set.");
        if (isPbrProfile || surfaceProfile) {
          if (
            surfaceProfile &&
            ((material.alphaMode === "MASK"
              ? (material.alphaCutoff ?? 0.5)
              : undefined) !== surfaceProfile.alphaCutoff ||
              (textureSet.emissive !== undefined) !==
                Boolean(surfaceProfile.emissiveMap))
          )
            reject(
              "surface profile primitives must share cutout and emission settings.",
            );
          const coefficients = {
            baseColorFactor: pbr.baseColorFactor ?? [1, 1, 1, 1],
            metallicFactor: pbr.metallicFactor ?? 1,
            roughnessFactor: pbr.roughnessFactor ?? 1,
            normalScale: material.normalTexture?.scale ?? 1,
            occlusionStrength: material.occlusionTexture?.strength ?? 1,
            emissiveFactor: material.emissiveFactor ?? [0, 0, 0],
            doubleSided: material.doubleSided === true,
          };
          if (sharedCoefficients === undefined)
            sharedCoefficients = coefficients;
          else if (
            JSON.stringify(sharedCoefficients) !== JSON.stringify(coefficients)
          )
            reject("textured primitives must share PBR material coefficients.");
        }
      }
    }
  }
  if (isPbrProfile && !surfaceProfile && textureCount && textureCount > 3)
    reject("PBR catalog assets may use at most three textures.");
}

/** Validate embedded data before GLTFLoader can allocate resources or request URLs. */
export function inspectCatalogGlbDocument(bytes, options = {}) {
  const articulation = options.runtimeProfile === CATALOG_ARTICULATION_PROFILE;
  if (options.runtimeProfile !== undefined && !articulation)
    reject("runtime profile is unsupported.");
  const surfaceProfile = options.materialProfile === CATALOG_SURFACE_PROFILE;
  const detailLimits =
    options.detailTier === undefined
      ? undefined
      : Object.hasOwn(CATALOG_DETAIL_LIMITS, options.detailTier)
        ? CATALOG_DETAIL_LIMITS[options.detailTier]
        : undefined;
  if (
    options.detailTier !== undefined &&
    (!detailLimits || articulation || surfaceProfile)
  )
    reject("detail tier is unsupported for this asset.");
  if (
    options.materialProfile !== undefined &&
    (!surfaceProfile || articulation)
  )
    reject("material profile is unsupported for this asset.");
  const { json, binary } = parseCatalogGlb(bytes);
  const { bufferViews, accessors } = validateContainers(json, binary);
  const materialData = validateMaterials(
    json,
    binary,
    bufferViews,
    surfaceProfile,
    detailLimits,
  );
  const geometry = validateGeometry(
    json,
    accessors,
    materialData.textureCount,
    articulation,
  );
  validateMaterialReferences(
    json,
    materialData,
    materialData.textureCount,
    articulation,
  );
  const graph = validateSceneGraph(
    json,
    geometry.primitiveTriangleVertices,
    articulation,
  );
  if (
    surfaceProfile &&
    graph.activeTriangleVertices > MAX_CATALOG_SURFACE_SOURCE_VERTICES
  )
    reject("surface profile exceeds the source triangle limit.");
  let runtimeProfile;
  let selectedNodes;
  if (options.nodeIndices !== undefined) {
    const indices = options.nodeIndices;
    if (
      !articulation ||
      !Array.isArray(indices) ||
      !indices.length ||
      indices.length > MAX_CATALOG_ATTACHMENTS ||
      new Set(indices).size !== indices.length ||
      indices.some((index) => !graph.activeNodes.has(index))
    )
      reject(
        "requested attachment node indices must be unique active scene nodes.",
      );
    selectedNodes = [...indices]
      .sort((left, right) => left - right)
      .map((index) => {
        const name = catalogArticulationNodeName(json.nodes[index].name);
        if (!name)
          reject(
            "requested attachment node must have an explicit source name.",
          );
        return { id: `node-${index}`, index, name };
      });
  }
  let editableParts;
  if (options.editableNodeIndices !== undefined) {
    const indices = options.editableNodeIndices;
    if (
      !articulation ||
      !Array.isArray(indices) ||
      indices.length < 2 ||
      indices.length > MAX_CATALOG_EDITABLE_PARTS ||
      new Set(indices).size !== indices.length ||
      indices.some((index) => !graph.activeNodes.has(index))
    )
      reject(
        "editable assemblies need two to eight distinct active source mesh nodes.",
      );
    const jointNodes = new Set(
      (json.skins ?? []).flatMap((skin) => skin?.joints ?? []),
    );
    editableParts = [...indices]
      .sort((left, right) => left - right)
      .map((index) => {
        const node = json.nodes[index];
        const name = catalogArticulationNodeName(node.name);
        if (
          !name ||
          node.mesh === undefined ||
          !json.meshes[node.mesh].primitives.length ||
          node.skin !== undefined ||
          jointNodes.has(index) ||
          (node.children ?? []).length
        )
          reject(
            "each editable part must be a named rigid leaf mesh independent of the skeleton.",
          );
        return { id: `node-${index}`, name };
      });
  }
  if (articulation) {
    const { kind, clips } = inspectCatalogArticulation(
      json,
      binary,
      graph,
      reject,
    );
    const defaultClip =
      options.defaultClip === null
        ? undefined
        : (options.defaultClip ?? clips[0]?.id);
    runtimeProfile = parseCatalogRuntimeProfile({
      schemaVersion: CATALOG_ARTICULATION_PROFILE,
      kind,
      clips,
      ...(defaultClip === undefined ? {} : { defaultClip }),
      ...(editableParts ? { parts: editableParts } : {}),
    });
  }
  return {
    runtimeProfile,
    selectedNodes,
    ...(detailLimits
      ? { detailTextureBytes: materialData.detailTextureBytes }
      : {}),
    ...(materialData.materialProfile
      ? {
          materialProfile: materialData.materialProfile,
          materialImages: materialData.materialImages,
        }
      : {}),
    gltf: {
      version: "2.0",
      meshes: geometry.meshes.length,
      nodes: array(json.nodes ?? [], "nodes").length,
      primitives: geometry.primitiveCount,
      triangles: geometry.triangles,
      vertices: geometry.vertices,
      materials: materialData.materials.map((material, index) =>
        typeof material.name === "string" ? material.name : `material-${index}`,
      ),
      textureCount: materialData.textureCount,
      embeddedTextures: materialData.embeddedTextures,
      animationCount: runtimeProfile?.clips.length ?? 0,
    },
  };
}
