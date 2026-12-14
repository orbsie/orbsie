import {
  catalogDetailBinding,
  CATALOG_DETAIL_LIMITS,
  MAX_CATALOG_DETAIL_ASSET_BYTES,
  type CatalogDetailVariant,
} from "./catalog-detail-family.mjs";
import { catalogDetailGeometrySha256 } from "./catalog-detail-geometry.mjs";
import * as THREE from "three";
import type { AssetId } from "./asset-catalog";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  catalogAssetByteBudget,
  requirePlaybackAsset,
  type PlaybackAsset,
} from "./asset-playback-catalog";
import { inspectCatalogGlbDocument } from "./catalog-glb-validation.mjs";
import {
  MAX_CATALOG_SURFACE_BYTES,
  type CatalogMaterialProfile,
} from "./catalog-material-profile.mjs";
import { prepareCatalogMaterialGeometry } from "./catalog-material-geometry";
import { AssetGeometryError } from "./asset-geometry-error";
import { catalogJpegDimensions } from "./catalog-jpeg.mjs";
import {
  prepareFormationParticles,
  type FormationTextureSample,
} from "./formation-particles";
import { catalogTextureBytes, createAssetDataTexture } from "./asset-texture";
import {
  catalogDisplayLODBytes,
  deriveCatalogDisplayLOD,
  type CatalogDisplayLODTransfer,
} from "./catalog-render-lod";
import type { GeneratedRenderLOD } from "./generated-render-lod";

/** Typed arrays are transferred to the editor thread without a JSON copy. */
export type AssetGeometryArray =
  | Float32Array
  | Float64Array
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array;

export interface AssetGeometryAttributeTransfer {
  readonly array: AssetGeometryArray;
  readonly itemSize: number;
  readonly normalized: boolean;
}

export interface AssetGeometryBoundsTransfer {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface AssetGeometrySphereTransfer {
  readonly center: readonly [number, number, number];
  readonly radius: number;
}

export type AssetTextureColorSpace = "srgb" | "srgb-linear" | "";

/** Decoded texture pixels transferred out of the catalog worker. */
export interface AssetTextureTransfer {
  readonly pixels: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly colorSpace: AssetTextureColorSpace;
  /** Three.js wrapping/filter enum values, after glTF enum conversion. */
  readonly wrapS: THREE.Wrapping;
  readonly wrapT: THREE.Wrapping;
  readonly magFilter: THREE.MagnificationTextureFilter;
  readonly minFilter: THREE.MinificationTextureFilter;
  readonly generateMipmaps: boolean;
  readonly channel: number;
}

export interface AssetSurfaceTransfer {
  readonly normalTexture?: AssetTextureTransfer;
  readonly packedTexture?: AssetTextureTransfer;
  readonly emissiveTexture?: AssetTextureTransfer;
  readonly emissiveFactor?: readonly [number, number, number];
  readonly alphaCutoff?: number;
  readonly roughness: number;
  readonly metalness: number;
  readonly normalScale: number;
  readonly occlusionStrength?: number;
}

/** Structured clone/transfer payload emitted by the catalog worker. */
export interface AssetGeometryTransfer {
  readonly attributes: Readonly<Record<string, AssetGeometryAttributeTransfer>>;
  readonly box: AssetGeometryBoundsTransfer;
  readonly sphere: AssetGeometrySphereTransfer;
  readonly byteLength: number;
  readonly displayLOD?: CatalogDisplayLODTransfer;
  readonly baseColorTexture?: AssetTextureTransfer;
  readonly surface?: AssetSurfaceTransfer;
  readonly userData: Readonly<Record<string, unknown>>;
}

export interface PreparedAssetGeometry {
  readonly geometry: THREE.BufferGeometry;
  readonly renderLOD?: GeneratedRenderLOD;
  readonly baseColorTexture?: AssetTextureTransfer;
  readonly surface?: AssetSurfaceTransfer;
}

export interface DecodeAssetGeometryOptions {
  /** Maximum bytes accepted by the decoder, including worker direct calls. */
  readonly maxAssetBytes?: number;
  /** Verify checked-in manifest size and SHA-256 before parsing. */
  readonly verifyManifest?: boolean;
  /** Validated catalog entry passed into a worker with no compiled catalog. */
  readonly asset?: PlaybackAsset;
}

function positiveBound(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0)
    throw new RangeError(`${name} must be positive.`);
  return Math.floor(value);
}

function asBytes(value: Uint8Array | ArrayBuffer): Uint8Array {
  return value instanceof Uint8Array ? value : new Uint8Array(value);
}

function bytesOfGeometry(geometry: THREE.BufferGeometry): number {
  let bytes = 0;
  for (const attribute of Object.values(geometry.attributes)) {
    bytes += (attribute.array as ArrayBufferView).byteLength;
  }
  if (geometry.index) bytes += geometry.index.array.byteLength;
  return bytes;
}

export function disposeObjectResources(root: THREE.Object3D): void {
  const disposed = new Set<object>();
  const disposeOnce = (resource: { dispose(): void } | undefined) => {
    if (!resource || disposed.has(resource)) return;
    disposed.add(resource);
    resource.dispose();
  };
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    disposeOnce(mesh.geometry);
    const skin = mesh as THREE.SkinnedMesh;
    if (skin.isSkinnedMesh) disposeOnce(skin.skeleton);
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];
    for (const material of materials) {
      if (!material) continue;
      for (const value of Object.values(material)) {
        if (
          value &&
          typeof value === "object" &&
          (value as THREE.Texture).isTexture
        )
          disposeOnce(value as THREE.Texture);
      }
      disposeOnce(material);
    }
  });
}

function cloneAttributeRange(
  attribute: THREE.BufferAttribute,
  start: number,
  count: number,
): THREE.BufferAttribute {
  if (
    "isInterleavedBufferAttribute" in attribute &&
    attribute.isInterleavedBufferAttribute
  )
    throw new AssetGeometryError(
      "parse-failed",
      "Interleaved asset attributes are not supported by formation geometry.",
    );
  const itemSize = attribute.itemSize;
  const values = attribute.array.slice(
    start * itemSize,
    (start + count) * itemSize,
  ) as typeof attribute.array;
  return new THREE.BufferAttribute(values, itemSize, attribute.normalized);
}

function asNonIndexedPart(
  source: THREE.BufferGeometry,
  start = 0,
  count = source.index?.count ?? source.getAttribute("position")?.count ?? 0,
): THREE.BufferGeometry {
  const nonIndexed = source.index ? source.toNonIndexed() : source.clone();
  const part = new THREE.BufferGeometry();
  try {
    for (const [name, attribute] of Object.entries(nonIndexed.attributes))
      part.setAttribute(
        name,
        cloneAttributeRange(attribute as THREE.BufferAttribute, start, count),
      );
    return part;
  } catch (error) {
    part.dispose();
    throw error;
  } finally {
    nonIndexed.dispose();
  }
}

export function catalogMaterialColor(
  material: THREE.Material | undefined,
): THREE.Color {
  const color = material && "color" in material ? material.color : undefined;
  return color instanceof THREE.Color
    ? color.clone()
    : new THREE.Color(0xffffff);
}

function addVertexColors(
  geometry: THREE.BufferGeometry,
  material: THREE.Material | undefined,
): void {
  const position = geometry.getAttribute("position");
  if (!position)
    throw new AssetGeometryError(
      "empty-geometry",
      "Asset mesh has no position attribute.",
    );
  const source = geometry.getAttribute("color");
  const color = catalogMaterialColor(material);
  const colors = new Float32Array(position.count * 3);
  for (let index = 0; index < position.count; index++) {
    if (source) {
      colors[index * 3] = color.r * source.getX(index);
      colors[index * 3 + 1] = color.g * source.getY(index);
      colors[index * 3 + 2] = color.b * source.getZ(index);
    } else {
      colors[index * 3] = color.r;
      colors[index * 3 + 1] = color.g;
      colors[index * 3 + 2] = color.b;
    }
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

function localResourceUrl(url: string, expectedPath: string): string {
  // Catalog GLBs are self-contained. URLModifier sees every requested image,
  // buffer, and nested resource, so accepting only the exact GLB path prevents
  // a catalog model from loading arbitrary external resources.
  let parsed: URL;
  try {
    parsed = new URL(url, "https://orbsie.local");
  } catch (error) {
    throw new AssetGeometryError(
      "unsafe-url",
      `Invalid asset resource URL ${url}.`,
      { cause: error },
    );
  }
  if (
    parsed.origin !== "https://orbsie.local" ||
    parsed.pathname !== expectedPath ||
    parsed.search ||
    parsed.hash
  )
    throw new AssetGeometryError(
      "unsafe-url",
      `Asset ${expectedPath} attempted to reference an external resource ${url}.`,
    );
  return expectedPath;
}

function parseManager(expectedPath: string): THREE.LoadingManager {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => localResourceUrl(url, expectedPath));
  return manager;
}

type JsonObject = Record<string, unknown>;

function jsonObject(value: unknown): JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

function jsonArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

interface ParsedGlb {
  readonly json: JsonObject;
  readonly binary: Uint8Array;
}

function parseGlb(bytes: Uint8Array): ParsedGlb {
  if (bytes.byteLength < 20)
    throw new AssetGeometryError(
      "parse-failed",
      "Catalog GLB header is truncated.",
    );
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2)
    throw new AssetGeometryError(
      "parse-failed",
      "Catalog asset is not a GLB 2.0 file.",
    );
  if (view.getUint32(8, true) !== bytes.byteLength)
    throw new AssetGeometryError(
      "parse-failed",
      "Catalog GLB length is invalid.",
    );
  let offset = 12;
  let jsonChunk: Uint8Array | undefined;
  let binary = new Uint8Array(0);
  while (offset < bytes.byteLength) {
    if (offset + 8 > bytes.byteLength)
      throw new AssetGeometryError(
        "parse-failed",
        "Catalog GLB chunk header is truncated.",
      );
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const end = offset + 8 + length;
    if (end > bytes.byteLength)
      throw new AssetGeometryError(
        "parse-failed",
        "Catalog GLB chunk exceeds its container.",
      );
    const chunk = bytes.subarray(offset + 8, end);
    if (type === 0x4e4f534a) {
      if (jsonChunk)
        throw new AssetGeometryError(
          "parse-failed",
          "Catalog GLB has multiple JSON chunks.",
        );
      jsonChunk = chunk;
    } else if (type === 0x004e4942) {
      if (binary.byteLength)
        throw new AssetGeometryError(
          "parse-failed",
          "Catalog GLB has multiple BIN chunks.",
        );
      binary = new Uint8Array(chunk);
    }
    offset = end;
  }
  if (!jsonChunk)
    throw new AssetGeometryError(
      "parse-failed",
      "Catalog GLB has no JSON chunk.",
    );
  try {
    const json = jsonObject(
      JSON.parse(new TextDecoder().decode(jsonChunk).trim()),
    );
    if (!json) throw new Error("JSON root is not an object");
    return { json, binary };
  } catch (error) {
    throw new AssetGeometryError(
      "parse-failed",
      "Catalog GLB JSON is invalid.",
      {
        cause: error,
      },
    );
  }
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_TEXTURE_COMPRESSED_BYTES = 2 * 1024 * 1024;
const MAX_TEXTURE_DIMENSION = 1024;
const GLTF_FILTERS = new Set([9728, 9729, 9984, 9985, 9986, 9987]);
const GLTF_WRAPPINGS = new Set([33071, 33648, 10497]);

interface EmbeddedTextureInfo {
  readonly mapIndex: number;
  readonly imageBytes: Uint8Array;
  readonly mimeType: "image/png" | "image/jpeg";
  readonly width: number;
  readonly height: number;
  readonly wrapS: THREE.Wrapping;
  readonly wrapT: THREE.Wrapping;
  readonly magFilter: THREE.MagnificationTextureFilter;
  readonly minFilter: THREE.MinificationTextureFilter;
}

type SurfaceFactors = Omit<
  AssetSurfaceTransfer,
  "normalTexture" | "packedTexture" | "emissiveTexture"
>;
type MaterialTextureSet = SurfaceFactors & {
  baseColor: number;
  normal?: number;
  packed?: number;
  emissive?: number;
};

function pngDimensions(png: Uint8Array): [number, number] {
  if (
    png.byteLength < 33 ||
    PNG_SIGNATURE.some((value, index) => png[index] !== value)
  )
    throw new AssetGeometryError(
      "parse-failed",
      "Embedded base-color image is not a PNG.",
    );
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  if (
    view.getUint32(8, false) !== 13 ||
    view.getUint32(12, false) !== 0x49484452
  )
    throw new AssetGeometryError(
      "parse-failed",
      "Embedded PNG has no valid IHDR header.",
    );
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return [width, height];
}

function requireBoundedTexture(
  width: number,
  height: number,
  edge = MAX_TEXTURE_DIMENSION,
): void {
  if (
    width < 1 ||
    height < 1 ||
    width > edge ||
    height > edge ||
    width * height > edge * edge
  )
    throw new AssetGeometryError(
      "too-large",
      `Embedded image dimensions ${width}x${height} exceed the ${edge}px image limit.`,
    );
}

function samplerNumber(
  value: unknown,
  allowed: ReadonlySet<number>,
  fallback: number,
  label: string,
): number {
  if (value === undefined) return fallback;
  if (!integer(value) || !allowed.has(value))
    throw new AssetGeometryError(
      "parse-failed",
      `Embedded texture has an unsupported ${label}.`,
    );
  return value;
}

function gltfWrapping(value: unknown, label: string): THREE.Wrapping {
  switch (samplerNumber(value, GLTF_WRAPPINGS, 10497, label)) {
    case 33071:
      return THREE.ClampToEdgeWrapping;
    case 33648:
      return THREE.MirroredRepeatWrapping;
    default:
      return THREE.RepeatWrapping;
  }
}

function gltfMagnificationFilter(
  value: unknown,
): THREE.MagnificationTextureFilter {
  return samplerNumber(value, new Set([9728, 9729]), 9729, "magFilter") === 9728
    ? THREE.NearestFilter
    : THREE.LinearFilter;
}

function gltfMinificationFilter(
  value: unknown,
): THREE.MinificationTextureFilter {
  switch (samplerNumber(value, GLTF_FILTERS, 9987, "minFilter")) {
    case 9728:
      return THREE.NearestFilter;
    case 9729:
      return THREE.LinearFilter;
    case 9984:
      return THREE.NearestMipmapNearestFilter;
    case 9985:
      return THREE.LinearMipmapNearestFilter;
    case 9986:
      return THREE.NearestMipmapLinearFilter;
    default:
      return THREE.LinearMipmapLinearFilter;
  }
}

function catalogTextureIndex(
  value: unknown,
  label: string,
): number | undefined {
  if (value === undefined) return;
  const map = jsonObject(value);
  if (!map || !integer(map.index) || map.index < 0)
    throw new AssetGeometryError(
      "parse-failed",
      `${label} texture index is invalid.`,
    );
  if (map.texCoord !== undefined && map.texCoord !== 0)
    throw new AssetGeometryError(
      "parse-failed",
      "Catalog texture maps require TEXCOORD_0.",
    );
  rejectTextureExtensions(map, label);
  return map.index;
}

function rejectTextureExtensions(value: JsonObject, label: string): void {
  if (
    value.extensions !== undefined &&
    Object.keys(jsonObject(value.extensions) ?? { invalid: true }).length
  )
    throw new AssetGeometryError(
      "parse-failed",
      `${label} extensions are unsupported.`,
    );
}

function materialFactor(value: unknown, label: string, max = 1): number {
  if (value === undefined) return 1;
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > max
  )
    throw new AssetGeometryError(
      "parse-failed",
      `${label} is outside the catalog range.`,
    );
  return value;
}

function materialTextureSet(
  material: JsonObject,
  allowUntexturedDoubleSided: boolean,
  profile?: CatalogMaterialProfile,
): MaterialTextureSet | undefined {
  if (
    !profile &&
    material.alphaMode !== undefined &&
    material.alphaMode !== "OPAQUE"
  )
    throw new AssetGeometryError(
      "parse-failed",
      "Only OPAQUE alpha mode is supported for textured catalog assets.",
    );
  if (
    material.doubleSided !== undefined &&
    typeof material.doubleSided !== "boolean"
  )
    throw new AssetGeometryError(
      "parse-failed",
      "Catalog material sidedness must be a boolean.",
    );
  if (!profile && material.emissiveTexture !== undefined)
    throw new AssetGeometryError(
      "parse-failed",
      "Emissive catalog texture maps are unsupported.",
    );
  const pbr = jsonObject(material.pbrMetallicRoughness) ?? {};
  rejectTextureExtensions(material, "Catalog material");
  rejectTextureExtensions(pbr, "Catalog metallic-roughness material");
  const baseColor = catalogTextureIndex(pbr.baseColorTexture, "Base-color");
  const normal = catalogTextureIndex(material.normalTexture, "Normal");
  const emissive = catalogTextureIndex(material.emissiveTexture, "Emissive");
  const packed = catalogTextureIndex(
    pbr.metallicRoughnessTexture,
    "Metallic-roughness",
  );
  const occlusion = catalogTextureIndex(material.occlusionTexture, "Occlusion");
  if (occlusion !== undefined && occlusion !== packed)
    throw new AssetGeometryError(
      "parse-failed",
      "Occlusion must share the metallic-roughness texture.",
    );
  const surface =
    normal !== undefined || packed !== undefined || profile !== undefined;
  if (baseColor === undefined) {
    if (
      surface ||
      (material.doubleSided === true && !allowUntexturedDoubleSided)
    )
      throw new AssetGeometryError(
        "parse-failed",
        "Catalog surface materials require a base-color texture.",
      );
    return;
  }
  if (
    (normal !== undefined && (normal === baseColor || normal === packed)) ||
    packed === baseColor
  )
    throw new AssetGeometryError(
      "parse-failed",
      "Base-color, normal, and metallic-roughness maps must be distinct.",
    );
  return {
    baseColor,
    normal,
    packed,
    emissive,
    ...(emissive !== undefined
      ? {
          emissiveFactor: material.emissiveFactor as readonly [
            number,
            number,
            number,
          ],
        }
      : {}),
    ...(profile?.alphaCutoff !== undefined
      ? { alphaCutoff: profile.alphaCutoff }
      : {}),
    roughness: surface ? materialFactor(pbr.roughnessFactor, "Roughness") : 1,
    metalness: surface ? materialFactor(pbr.metallicFactor, "Metalness") : 1,
    normalScale: materialFactor(
      jsonObject(material.normalTexture)?.scale,
      "Normal scale",
      8,
    ),
    occlusionStrength:
      occlusion === undefined
        ? undefined
        : materialFactor(
            jsonObject(material.occlusionTexture)?.strength,
            "Occlusion strength",
          ),
  };
}

function readEmbeddedTexture(
  json: JsonObject,
  binary: Uint8Array,
  maxAssetBytes: number,
  mapIndex: number,
  allowJpeg: boolean,
  maxEdge?: number,
): EmbeddedTextureInfo {
  const texture = jsonObject(jsonArray(json.textures)[mapIndex]);
  const image =
    texture &&
    integer(texture.source) &&
    jsonObject(jsonArray(json.images)[texture.source]);
  if (!texture || !image)
    throw new AssetGeometryError(
      "parse-failed",
      "Textured catalog image references are invalid.",
    );
  rejectTextureExtensions(texture, "Catalog texture");
  rejectTextureExtensions(image, "Catalog image");
  if (Object.hasOwn(image, "uri"))
    throw new AssetGeometryError(
      "unsafe-url",
      "External and data URI catalog images are unsupported.",
    );
  const { mimeType } = image;
  if (
    (mimeType !== "image/png" && !(mimeType === "image/jpeg" && allowJpeg)) ||
    !integer(image.bufferView)
  )
    throw new AssetGeometryError(
      "parse-failed",
      "Catalog texture requires embedded PNG or an approved JPEG base-color image.",
    );
  const imageView = jsonObject(jsonArray(json.bufferViews)[image.bufferView]);
  if (!imageView || (imageView.buffer !== undefined && imageView.buffer !== 0))
    throw new AssetGeometryError(
      "parse-failed",
      "Embedded image bufferView must reference the GLB BIN chunk.",
    );
  const byteOffset = imageView.byteOffset ?? 0;
  const byteLength = imageView.byteLength;
  if (
    !integer(byteOffset) ||
    byteOffset < 0 ||
    !integer(byteLength) ||
    byteLength < 1
  )
    throw new AssetGeometryError(
      "parse-failed",
      "Embedded image bufferView range is invalid.",
    );
  if (byteLength > Math.min(maxAssetBytes, MAX_TEXTURE_COMPRESSED_BYTES))
    throw new AssetGeometryError(
      "too-large",
      "Embedded image exceeds the compressed image byte limit.",
    );
  const end = byteOffset + byteLength;
  if (end > binary.byteLength)
    throw new AssetGeometryError(
      "parse-failed",
      "Embedded image bufferView exceeds the GLB BIN chunk.",
    );
  const imageBytes = binary.subarray(byteOffset, end);
  const dimensions =
    mimeType === "image/png"
      ? pngDimensions(imageBytes)
      : catalogJpegDimensions(imageBytes);
  if (!dimensions)
    throw new AssetGeometryError(
      "parse-failed",
      "Embedded JPEG has no valid baseline frame header.",
    );
  const [width, height] = dimensions;
  requireBoundedTexture(width, height, maxEdge);
  const sampler = integer(texture.sampler)
    ? jsonObject(jsonArray(json.samplers)[texture.sampler])
    : undefined;
  if (texture.sampler !== undefined && !sampler)
    throw new AssetGeometryError(
      "parse-failed",
      "Embedded texture sampler index is invalid.",
    );
  return {
    mapIndex,
    imageBytes,
    mimeType,
    width,
    height,
    wrapS: gltfWrapping(sampler?.wrapS, "wrapS"),
    wrapT: gltfWrapping(sampler?.wrapT, "wrapT"),
    magFilter: gltfMagnificationFilter(sampler?.magFilter),
    minFilter: gltfMinificationFilter(sampler?.minFilter),
  };
}

function validateEmbeddedTextures(
  json: JsonObject,
  binary: Uint8Array,
  maxAssetBytes: number,
  allowUntexturedDoubleSided = false,
  profile?: CatalogMaterialProfile,
  detail?: CatalogDetailVariant,
) {
  // Keep material-array positions intact for primitive references.
  const materials = jsonArray(json.materials).map(jsonObject);
  const textureSets = materials.map(
    (material) =>
      material &&
      materialTextureSet(material, allowUntexturedDoubleSided, profile),
  );
  const set = textureSets.find((candidate) => candidate !== undefined);
  if (!set) return;
  if (
    jsonArray(json.extensionsUsed).length ||
    jsonArray(json.extensionsRequired).length
  )
    throw new AssetGeometryError(
      "parse-failed",
      "glTF extensions are unsupported for textured catalog assets.",
    );
  const indices = [set.baseColor, set.normal, set.packed, set.emissive].filter(
    (index) => index !== undefined,
  );
  const textures = jsonArray(json.textures);
  const imageIndices = new Set(
    textures.map((texture) => jsonObject(texture)?.source),
  );
  if (
    textures.length !== indices.length ||
    jsonArray(json.images).length !== indices.length ||
    imageIndices.size !== indices.length
  )
    throw new AssetGeometryError(
      "parse-failed",
      "Textured catalog assets must use one image per referenced map.",
    );

  const doubleSided = materials.some(
    (material) => material?.doubleSided === true,
  );
  const expected = JSON.stringify(set);
  for (const rawMesh of jsonArray(json.meshes)) {
    for (const rawPrimitive of jsonArray(jsonObject(rawMesh)?.primitives)) {
      const primitive = jsonObject(rawPrimitive);
      const materialIndex = primitive?.material;
      if (
        !integer(materialIndex) ||
        materialIndex < 0 ||
        !materials[materialIndex]
      )
        throw new AssetGeometryError(
          "parse-failed",
          "Textured catalog primitives require an explicit valid material index.",
        );
      if ((materials[materialIndex]?.doubleSided === true) !== doubleSided)
        throw new AssetGeometryError(
          "parse-failed",
          "Mixed single-sided and double-sided catalog primitives are unsupported.",
        );
      if (!integer(jsonObject(primitive?.attributes)?.TEXCOORD_0))
        throw new AssetGeometryError(
          "parse-failed",
          "Textured catalog primitives require TEXCOORD_0.",
        );
      if (JSON.stringify(textureSets[materialIndex]) !== expected)
        throw new AssetGeometryError(
          "parse-failed",
          "Textured catalog primitives must use the same maps and surface factors.",
        );
    }
  }
  return {
    set,
    doubleSided,
    textures: indices.map((index) =>
      readEmbeddedTexture(
        json,
        binary,
        maxAssetBytes,
        index,
        index === set.baseColor &&
          (Boolean(profile) ||
            set.normal !== undefined ||
            set.packed !== undefined),
        detail &&
          (index === set.baseColor
            ? CATALOG_DETAIL_LIMITS[detail.tier].colorEdge
            : CATALOG_DETAIL_LIMITS[detail.tier].dataEdge),
      ),
    ),
  };
}

async function decodeTextureRgba(
  info: EmbeddedTextureInfo,
  linear: boolean,
): Promise<Uint8Array> {
  if (
    typeof createImageBitmap !== "function" ||
    typeof OffscreenCanvas === "undefined"
  )
    throw new AssetGeometryError(
      "parse-failed",
      "Catalog decoding requires worker image APIs.",
    );
  let bitmap: ImageBitmap | undefined;
  try {
    const imageBuffer = new ArrayBuffer(info.imageBytes.byteLength);
    new Uint8Array(imageBuffer).set(info.imageBytes);
    bitmap = await createImageBitmap(
      new Blob([imageBuffer], { type: info.mimeType }),
      linear
        ? { colorSpaceConversion: "none", premultiplyAlpha: "none" }
        : undefined,
    );
    if (bitmap.width !== info.width || bitmap.height !== info.height)
      throw new AssetGeometryError(
        "parse-failed",
        "Embedded texture dimensions do not match its header.",
      );
    const canvas = new OffscreenCanvas(info.width, info.height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context)
      throw new AssetGeometryError(
        "parse-failed",
        "Worker could not create a texture decode canvas.",
      );
    context.clearRect(0, 0, info.width, info.height);
    context.drawImage(bitmap, 0, 0);
    return new Uint8Array(
      context.getImageData(0, 0, info.width, info.height).data,
    );
  } catch (error) {
    if (error instanceof AssetGeometryError) throw error;
    throw new AssetGeometryError(
      "parse-failed",
      "Embedded texture decode failed.",
      { cause: error },
    );
  } finally {
    bitmap?.close();
  }
}

function mergeSourceGeometry(
  gltf: { scene: THREE.Group },
  asset: PlaybackAsset,
  maxVertices: number,
  maxGeometryBytes: number,
  preserveUv: boolean,
  particleTexture?: AssetTextureTransfer,
  surface?: AssetSurfaceTransfer,
) {
  gltf.scene.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  let vertices = 0;
  let merged: THREE.BufferGeometry | undefined;
  try {
    gltf.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh)
        throw new AssetGeometryError(
          "parse-failed",
          `${asset.id} contains a skinned mesh; static formation geometry is required.`,
        );
      const source = mesh.geometry;
      const position = source.getAttribute("position");
      if (!position)
        throw new AssetGeometryError(
          "empty-geometry",
          `${asset.id} contains a mesh without positions.`,
        );
      const materials: THREE.Material[] = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];
      const groups = source.groups.length
        ? source.groups
        : [
            {
              start: 0,
              count: source.index?.count ?? position.count,
              materialIndex: 0,
            },
          ];
      const meshParts: THREE.BufferGeometry[] = [];
      try {
        for (const group of groups) {
          const part = asNonIndexedPart(source, group.start, group.count);
          for (const name of [
            ...(preserveUv ? [] : ["uv"]),
            "uv1",
            "uv2",
            "tangent",
            "skinIndex",
            "skinWeight",
          ])
            part.deleteAttribute(name);
          if (preserveUv && !part.getAttribute("uv"))
            throw new AssetGeometryError(
              "parse-failed",
              `${asset.id} textured geometry is missing TEXCOORD_0.`,
            );
          if (!part.getAttribute("normal")) part.computeVertexNormals();
          addVertexColors(
            part,
            materials[group.materialIndex ?? 0] ?? materials[0],
          );
          part.applyMatrix4(mesh.matrixWorld);
          meshParts.push(part);
        }
      } catch (error) {
        meshParts.forEach((part) => part.dispose());
        throw error;
      }
      vertices += meshParts.reduce(
        (total, part) => total + part.getAttribute("position").count,
        0,
      );
      if (vertices > maxVertices) {
        meshParts.forEach((part) => part.dispose());
        throw new AssetGeometryError(
          "too-large",
          `${asset.id} exceeds the ${maxVertices.toLocaleString()} vertex limit.`,
        );
      }
      parts.push(...meshParts);
    });
    if (!parts.length)
      throw new AssetGeometryError(
        "empty-geometry",
        `${asset.id} contains no mesh geometry.`,
      );
    merged = mergeGeometries(parts, false);
    if (!merged)
      throw new AssetGeometryError(
        "parse-failed",
        `Could not merge ${asset.id} geometry.`,
      );
    if (asset.materialProfile && surface) {
      const original = merged;
      merged = prepareCatalogMaterialGeometry(
        original,
        particleTexture,
        surface,
        maxVertices,
        maxGeometryBytes - catalogTextureBytes(particleTexture, surface),
      );
      original.dispose();
    }
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    prepareFormationParticles(
      merged,
      preserveUv && particleTexture
        ? (particleTexture satisfies FormationTextureSample)
        : undefined,
    );
    const bytes = bytesOfGeometry(merged);
    if (bytes > maxGeometryBytes) {
      merged.dispose();
      throw new AssetGeometryError(
        "too-large",
        `${asset.id} merged geometry exceeds the ${maxGeometryBytes} byte limit.`,
      );
    }
    merged.userData.orbsieAssetId = asset.id;
    merged.userData.orbsieAssetPath = asset.path;
    merged.userData.sourceTransformsPreserved = true;
    merged.userData.sourceMaterialColorsPreserved = true;
    let start = 0;
    const primitives = parts.map((part) => {
      const count = part.getAttribute("position").count;
      const span = { start, count };
      start += count;
      return span;
    });
    return { geometry: merged, primitives };
  } catch (error) {
    merged?.dispose();
    throw error;
  } finally {
    parts.forEach((part) => part.dispose());
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle)
    throw new AssetGeometryError(
      "integrity-failed",
      "This runtime cannot verify catalog asset integrity.",
    );
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function unknownAsset(value: unknown): AssetGeometryError {
  return new AssetGeometryError(
    "unknown-id",
    `Unknown catalog asset ID ${JSON.stringify(value)}.`,
  );
}

/** Parse a self-contained catalog GLB with the existing bounded texture decoder. */
export async function loadCatalogSourceScene(
  bytes: Uint8Array,
  asset: PlaybackAsset,
  maxAssetBytes: number,
  geometryLimit: number,
) {
  if (asset.materialProfile) {
    const { materialProfile } = inspectCatalogGlbDocument(bytes, {
      materialProfile: asset.materialProfile.schemaVersion,
    });
    if (
      JSON.stringify(materialProfile) !== JSON.stringify(asset.materialProfile)
    )
      throw new AssetGeometryError(
        "integrity-failed",
        "Catalog material profile does not match the pinned GLB.",
      );
  }
  const detail = catalogDetailBinding(asset.detailFamily, asset);
  if (asset.detailFamily) {
    if (!detail)
      throw new AssetGeometryError(
        "integrity-failed",
        "Catalog detail variant is not pinned.",
      );
    const { detailTextureBytes } = inspectCatalogGlbDocument(bytes, {
      detailTier: detail.tier,
    });
    if (
      detailTextureBytes !== detail.decodedTextureBytes ||
      (await catalogDetailGeometrySha256(bytes)) !==
        asset.detailFamily.geometrySha256
    )
      throw new AssetGeometryError(
        "integrity-failed",
        "Catalog detail variant geometry or map budget does not match the family.",
      );
  }
  const { json, binary } = parseGlb(bytes);
  const textureInfo = validateEmbeddedTextures(
    json,
    binary,
    maxAssetBytes,
    Boolean(asset.runtimeProfile),
    asset.materialProfile,
    detail,
  );
  const decodedBytes =
    textureInfo?.textures.reduce(
      (bytes, image) => bytes + image.width * image.height * 4,
      0,
    ) ?? 0;
  if (decodedBytes > geometryLimit)
    throw new AssetGeometryError(
      "too-large",
      `${asset.id} decoded catalog textures exceed the ${geometryLimit} byte limit.`,
    );
  const loaderTextures = new Map<number, THREE.DataTexture>();
  const sceneTextures: THREE.Texture[] = [];
  let baseColorTexture: AssetTextureTransfer | undefined;
  let surface: AssetSurfaceTransfer | undefined;
  try {
    const parseBuffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(parseBuffer).set(bytes);
    const loader = new GLTFLoader(parseManager(asset.path));
    if (asset.runtimeProfile) {
      loader.register((parser) => ({
        name: "orbsie-catalog-articulation",
        beforeRoot() {
          // GLTFLoader otherwise binds unnamed tracks to UUIDs that cannot
          // follow an independent clone. The original resource bytes stay intact.
          for (const [index, node] of (parser.json.nodes ?? []).entries()) {
            if (
              !node.name ||
              !THREE.PropertyBinding.sanitizeNodeName(node.name)
            )
              node.name = `OrbsieNode${index}`;
          }
          return null;
        },
      }));
    }
    if (textureInfo) {
      const { baseColor, normal, packed, emissive, ...factors } =
        textureInfo.set;
      const prepared = new Map<number, AssetTextureTransfer>();
      for (const info of textureInfo.textures) {
        const color = info.mapIndex === baseColor || info.mapIndex === emissive;
        const texture: AssetTextureTransfer = {
          pixels: await decodeTextureRgba(info, !color),
          width: info.width,
          height: info.height,
          colorSpace: color ? "srgb" : "",
          wrapS: info.wrapS,
          wrapT: info.wrapT,
          magFilter: info.magFilter,
          minFilter: info.minFilter,
          generateMipmaps:
            info.minFilter !== THREE.NearestFilter &&
            info.minFilter !== THREE.LinearFilter,
          channel: 0,
        };
        prepared.set(info.mapIndex, texture);
        loaderTextures.set(info.mapIndex, createAssetDataTexture(texture));
      }
      baseColorTexture = prepared.get(baseColor);
      if (
        normal !== undefined ||
        packed !== undefined ||
        asset.materialProfile
      ) {
        surface = {
          ...factors,
          ...(normal !== undefined
            ? { normalTexture: prepared.get(normal) }
            : {}),
          ...(packed !== undefined
            ? { packedTexture: prepared.get(packed) }
            : {}),
          ...(emissive !== undefined
            ? { emissiveTexture: prepared.get(emissive) }
            : {}),
        };
      }
      loader.register(() => ({
        name: "orbsie-embedded-catalog-textures",
        loadTexture(textureIndex) {
          const texture = loaderTextures.get(textureIndex)?.clone();
          if (!texture) return null;
          sceneTextures.push(texture);
          return Promise.resolve(texture);
        },
      }));
    }
    const gltf = await loader.parseAsync(parseBuffer, asset.path);
    return {
      gltf,
      baseColorTexture,
      surface,
      doubleSided: textureInfo?.doubleSided,
    };
  } catch (error) {
    for (const texture of sceneTextures) texture.dispose();
    throw error;
  } finally {
    for (const texture of loaderTextures.values()) texture.dispose();
  }
}

/** Decode and validate one catalog asset. This function is worker safe. */
export async function decodeAssetGeometry(
  value: Uint8Array | ArrayBuffer,
  id: AssetId | string,
  maxVertices: number,
  maxGeometryBytes: number,
  options: DecodeAssetGeometryOptions = {},
): Promise<AssetGeometryTransfer> {
  let asset: PlaybackAsset;
  try {
    asset = options.asset ?? requirePlaybackAsset(id);
    if (asset.id !== id) throw unknownAsset(id);
  } catch (error) {
    throw unknownAsset(id);
  }
  const bytes = asBytes(value);
  const downloadLimit = positiveBound(
    options.maxAssetBytes ?? catalogAssetByteBudget,
    "maxAssetBytes",
  );
  const maxAssetBytes = asset.materialProfile
    ? Math.min(downloadLimit, MAX_CATALOG_SURFACE_BYTES)
    : asset.detailFamily
      ? Math.min(downloadLimit, MAX_CATALOG_DETAIL_ASSET_BYTES)
      : downloadLimit;
  if (bytes.byteLength > maxAssetBytes)
    throw new AssetGeometryError(
      "too-large",
      `Asset ${asset.id} is larger than the ${maxAssetBytes} byte read limit.`,
    );
  const verifyManifest =
    asset.materialProfile !== undefined ||
    asset.detailFamily !== undefined ||
    (options.verifyManifest ?? true);
  if (verifyManifest) {
    if (bytes.byteLength !== asset.sizeBytes)
      throw new AssetGeometryError(
        "integrity-failed",
        `Asset ${asset.id} does not match its manifest size.`,
      );
    if ((await sha256Hex(bytes)) !== asset.sha256)
      throw new AssetGeometryError(
        "integrity-failed",
        `Asset ${asset.id} does not match its manifest SHA-256.`,
      );
  }
  const vertexLimit = positiveBound(maxVertices, "maxVertices");
  const geometryLimit = positiveBound(maxGeometryBytes, "maxGeometryBytes");
  if (asset.runtimeProfile)
    throw new AssetGeometryError(
      "parse-failed",
      "An articulated catalog model requires its profile loader.",
    );
  let scene: THREE.Group | undefined;
  try {
    const { gltf, baseColorTexture, surface, doubleSided } =
      await loadCatalogSourceScene(bytes, asset, maxAssetBytes, geometryLimit);
    scene = gltf.scene;
    let geometry: THREE.BufferGeometry | undefined;
    let transferred = false;
    try {
      const merged = mergeSourceGeometry(
        gltf,
        asset,
        vertexLimit,
        geometryLimit,
        baseColorTexture !== undefined,
        baseColorTexture,
        surface,
      );
      geometry = merged.geometry;
      if (doubleSided) geometry.userData.orbsieAssetDoubleSided = true;
      const box = geometry.boundingBox;
      const sphere = geometry.boundingSphere;
      if (!box || !sphere)
        throw new AssetGeometryError(
          "parse-failed",
          `Could not compute bounds for ${asset.id}.`,
        );
      const attributes = Object.fromEntries(
        Object.entries(geometry.attributes).map(([name, attribute]) => [
          name,
          {
            array: attribute.array as AssetGeometryArray,
            itemSize: attribute.itemSize,
            normalized: attribute.normalized,
          },
        ]),
      ) as Record<string, AssetGeometryAttributeTransfer>;
      const byteLength =
        bytesOfGeometry(geometry) +
        catalogTextureBytes(baseColorTexture, surface);
      if (byteLength > geometryLimit)
        throw new AssetGeometryError(
          "too-large",
          `${asset.id} prepared geometry and texture exceed the ${geometryLimit} byte limit.`,
        );
      const candidateLOD =
        surface || asset.materialProfile || asset.detailFamily
          ? undefined
          : deriveCatalogDisplayLOD(geometry, merged.primitives);
      const lodBytes = candidateLOD ? catalogDisplayLODBytes(candidateLOD) : 0;
      const displayLOD = byteLength + lodBytes <= geometryLimit
        ? candidateLOD
        : undefined;
      const transfer: AssetGeometryTransfer = {
        attributes,
        box: {
          min: [box.min.x, box.min.y, box.min.z],
          max: [box.max.x, box.max.y, box.max.z],
        },
        sphere: {
          center: [sphere.center.x, sphere.center.y, sphere.center.z],
          radius: sphere.radius,
        },
        byteLength: byteLength + (displayLOD ? lodBytes : 0),
        ...(displayLOD ? { displayLOD } : {}),
        ...(baseColorTexture ? { baseColorTexture } : {}),
        ...(surface ? { surface } : {}),
        userData: { ...geometry.userData },
      };
      geometry.dispose();
      transferred = true;
      return transfer;
    } finally {
      if (!transferred) geometry?.dispose();
    }
  } catch (error) {
    if (error instanceof AssetGeometryError) throw error;
    throw new AssetGeometryError(
      "parse-failed",
      `Could not parse catalog asset ${asset.id}.`,
      { cause: error },
    );
  } finally {
    if (scene) disposeObjectResources(scene);
  }
}

/** The exact buffers that a worker response must transfer to its caller. */
export function transferableAssetGeometryBuffers(
  decoded: AssetGeometryTransfer,
): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  for (const attribute of Object.values(decoded.attributes)) {
    const buffer = attribute.array.buffer;
    if (buffer instanceof ArrayBuffer) buffers.add(buffer);
  }
  if (decoded.displayLOD) {
    for (const array of [
      decoded.displayLOD.index,
      ...Object.values(decoded.displayLOD.attributes),
    ]) {
      if (array.buffer instanceof ArrayBuffer) buffers.add(array.buffer);
    }
  }
  for (const texture of [
    decoded.baseColorTexture,
    decoded.surface?.normalTexture,
    decoded.surface?.packedTexture,
    decoded.surface?.emissiveTexture,
  ]) {
    const buffer = texture?.pixels.buffer;
    if (buffer instanceof ArrayBuffer) buffers.add(buffer);
  }
  return [...buffers];
}
