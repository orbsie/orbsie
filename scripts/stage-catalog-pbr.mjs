import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  posix,
} from "node:path";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { z } from "zod";
import { packCatalogGlb } from "./lib/catalog-glb-atlas.mjs";
import {
  inspectCatalogGlb,
  parseCatalogGlb,
} from "./lib/catalog-glb-inspection.mjs";

const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_RESOURCE_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_RESOURCE_BYTES = 100 * 1024 * 1024;
const MAX_IMAGE_EDGE = 512;
const COMPACT_DATA_EDGE = 256;
const MAX_SOURCE_IMAGE_EDGE = 2048;
const MAX_IMAGE_PIXELS = MAX_SOURCE_IMAGE_EDGE ** 2;
const MAX_ASSETS = 150;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(96);
const entryPath = z
  .string()
  .max(512)
  .regex(/^(?:[a-zA-Z0-9_. [\]-]+\/)*[a-zA-Z0-9_. [\]-]+$/)
  .refine((value) =>
    value
      .split("/")
      .every((part) => part.trim() === part && part !== "." && part !== ".."),
  );
const httpsUrl = z
  .string()
  .url()
  .regex(/^https:\/\//);
const shortText = z.string().trim().min(1).max(250);
const modelSchema = z
  .object({
    file: z.string().regex(/^[a-zA-Z0-9_-]{1,100}\.gltf$/),
    directory: entryPath.optional(),
    id: slug,
    label: shortText,
    summary: shortText,
    tags: z.array(shortText).min(2).max(12),
    collision: z.enum(["none", "box", "platform", "visual-only"]),
  })
  .strict();
const recordSchema = z
  .object({
    sourceId: slug,
    namespace: z
      .string()
      .regex(/^[a-z0-9-]+\.[a-z0-9-]+$/)
      .max(22),
    title: shortText,
    publisher: shortText,
    authorAttribution: shortText,
    sourcePageUrl: httpsUrl,
    downloadUrl: httpsUrl,
    version: shortText,
    downloadedAt: z.iso.date(),
    archiveSha256: digest,
    modelRoot: entryPath,
    textureRoot: entryPath.optional(),
    licenseEntry: entryPath,
    licenseSha256: digest,
    storage: z.literal("gcs").optional(),
    textureProfile: z.literal("compact").optional(),
    assets: z.array(modelSchema).min(1).max(MAX_ASSETS),
  })
  .strict();

const args = process.argv.slice(2);
const candidateMode = args[0] === "--candidate";
if (candidateMode) args.shift();
const [recordPath, archivePath, outputPath] = args;
if (args.length !== 3)
  throw Error(
    "Run node scripts/stage-catalog-pbr.mjs [--candidate] RECORD.json ARCHIVE.zip NEW_DIRECTORY.",
  );

const outputRoot = resolve(outputPath);
const relation = relative(process.cwd(), outputRoot);
if (!isAbsolute(relation) && (relation === "" || !relation.startsWith("../")))
  throw Error("Use a new staging directory outside the working tree.");

const record = recordSchema.parse(
  JSON.parse(await readFile(recordPath, "utf8")),
);
const archiveInfo = await stat(archivePath);
if (!archiveInfo.isFile() || archiveInfo.size > MAX_ARCHIVE_BYTES)
  throw Error("Source archive exceeds the 50 MiB staging limit.");
const archive = await readFile(archivePath);
if (hash(archive) !== record.archiveSha256)
  throw Error("Source archive hash does not match the reviewed record.");

const memberFor = (filename, directory) =>
  [record.modelRoot, directory, filename].filter(Boolean).join("/");
const sourceSpecs = [];
const wanted = new Set([record.licenseEntry]);
const imageMembers = new Set();
const ids = new Set();
for (const asset of record.assets) {
  if (ids.has(asset.id)) throw Error(`Duplicate reviewed ID ${asset.id}.`);
  ids.add(asset.id);
  const gltfPath = memberFor(asset.file, asset.directory);
  wanted.add(gltfPath);
  sourceSpecs.push({ ...asset, gltfPath });
}

const extractWanted = (members) => {
  let totalBytes = 0;
  return unzipSync(archive, {
    filter({ name, originalSize }) {
      if (!members.has(name)) return false;
      const limit = imageMembers.has(name)
        ? MAX_SOURCE_IMAGE_BYTES
        : MAX_RESOURCE_BYTES;
      if (originalSize > limit)
        throw Error(`Source member exceeds the staging limit: ${name}`);
      totalBytes += originalSize;
      if (totalBytes > MAX_TOTAL_RESOURCE_BYTES)
        throw Error(
          "Selected source members exceed the 100 MiB staging limit.",
        );
      return true;
    },
  });
};
let files = extractWanted(wanted);
function sourceBytes(path) {
  const bytes = files[path];
  if (!bytes?.length || bytes.length > MAX_RESOURCE_BYTES)
    throw Error(`Missing or oversized source member: ${path}`);
  return Buffer.from(bytes);
}
const license = sourceBytes(record.licenseEntry);
const licenseText = license.toString("utf8");
if (
  hash(license) !== record.licenseSha256 ||
  !(
    /(?:Creative Commons Zero[^\r\n]*CC0|Creative Commons Legal Code\s+CC0 1\.0 Universal)/i.test(
      licenseText,
    ) ||
    /(?:^|\n)License:\r?\nCC0 1\.0 Universal \(CC0 1\.0\)[ \t]*\r?\nPublic Domain Dedication\r?\nhttps:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/(?:\r?\n|$)/.test(
      licenseText,
    )
  )
)
  throw Error("The exact CC0 license bytes must match the reviewed record.");

const safeRelativeMember = (uri, label) => {
  if (
    typeof uri !== "string" ||
    !uri ||
    uri.length > 512 ||
    uri.includes("\\") ||
    uri.includes(":") ||
    uri.includes("?") ||
    uri.includes("#") ||
    uri.includes("%") ||
    uri.startsWith("/")
  )
    throw Error(`${label} must be a relative archive path.`);
  const parts = uri.split("/");
  if (
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        !/^[a-zA-Z0-9_. -]+$/.test(part),
    )
  )
    throw Error(`${label} contains an unsafe path component.`);
  return uri;
};
const safeImageMember = (uri, label) => {
  const safeUri = safeRelativeMember(uri, label);
  if (!/\.(?:png|jpe?g)$/i.test(safeUri))
    throw Error(`${label} must reference a PNG or JPEG member.`);
  return safeUri;
};
function sourceImagePath(gltfPath, uri) {
  return posix.join(record.textureRoot ?? posix.dirname(gltfPath), uri);
}

for (const spec of sourceSpecs) {
  const gltfBytes = Buffer.from(files[spec.gltfPath] ?? []);
  let document;
  try {
    document = JSON.parse(gltfBytes.toString("utf8"));
  } catch (cause) {
    throw Error(`Invalid glTF JSON: ${spec.gltfPath}.`, { cause });
  }
  if (!Array.isArray(document?.buffers) || document.buffers.length !== 1)
    throw Error(
      `${spec.gltfPath} must define exactly one external BIN buffer.`,
    );
  const binUri = safeRelativeMember(
    document.buffers[0]?.uri,
    `${spec.gltfPath} buffer`,
  );
  if (!/\.bin$/i.test(binUri))
    throw Error(`${spec.gltfPath} buffer URI must reference a BIN member.`);
  spec.binPath = posix.join(posix.dirname(spec.gltfPath), binUri);
  wanted.add(spec.binPath);
  if (!Array.isArray(document?.images) || document.images.length !== 3)
    throw Error(
      `${spec.gltfPath} must define exactly three external map images.`,
    );
  for (const [index, image] of document.images.entries()) {
    const uri = safeImageMember(image?.uri, `${spec.gltfPath} image ${index}`);
    const path = sourceImagePath(spec.gltfPath, uri);
    imageMembers.add(path);
    wanted.add(path);
  }
}
files = extractWanted(wanted);

function stripApprovedExtensions(document, assetPath) {
  const allowed = new Set(["KHR_materials_specular", "KHR_texture_transform"]);
  for (const name of ["extensionsUsed", "extensionsRequired"]) {
    const values = document[name] ?? [];
    if (!Array.isArray(values) || values.some((value) => !allowed.has(value)))
      throw Error(`Unsupported extension declaration in ${assetPath}.`);
    document[name] = values.filter(
      (value) =>
        value !== "KHR_materials_specular" && value !== "KHR_texture_transform",
    );
    if (!document[name].length) delete document[name];
  }

  for (const material of document.materials ?? []) {
    if (material.extensions !== undefined) {
      const extensions = material.extensions;
      if (
        !extensions ||
        typeof extensions !== "object" ||
        Array.isArray(extensions) ||
        Object.keys(extensions).some(
          (name) => name !== "KHR_materials_specular",
        )
      )
        throw Error(`Unsupported material extension in ${assetPath}.`);
      const specular = extensions.KHR_materials_specular;
      if (specular !== undefined) {
        const keys = Object.keys(specular ?? {});
        if (
          !specular ||
          typeof specular !== "object" ||
          Array.isArray(specular) ||
          keys.some(
            (key) => !["specularFactor", "specularColorFactor"].includes(key),
          ) ||
          (specular.specularFactor !== undefined &&
            specular.specularFactor !== 1) ||
          (specular.specularColorFactor !== undefined &&
            (!Array.isArray(specular.specularColorFactor) ||
              specular.specularColorFactor.length !== 3 ||
              specular.specularColorFactor.some((value) => value !== 1)))
        )
          throw Error(
            `Non-default KHR_materials_specular changes appearance in ${assetPath}.`,
          );
      }
      delete material.extensions;
    }
    const infos = [
      material.pbrMetallicRoughness?.baseColorTexture,
      material.pbrMetallicRoughness?.metallicRoughnessTexture,
      material.normalTexture,
      material.occlusionTexture,
    ];
    for (const info of infos) {
      const transform = info?.extensions?.KHR_texture_transform;
      if (transform === undefined) continue;
      if (
        !transform ||
        typeof transform !== "object" ||
        Array.isArray(transform) ||
        Object.keys(transform).some((key) => key !== "texCoord") ||
        (transform.texCoord !== undefined &&
          transform.texCoord !== (info.texCoord ?? 0))
      )
        throw Error(`Non-default texture transform in ${assetPath}.`);
      delete info.extensions.KHR_texture_transform;
      if (!Object.keys(info.extensions).length) delete info.extensions;
    }
  }
  const rejectExtensions = (value, path = "document") => {
    if (Array.isArray(value)) {
      value.forEach((child, index) =>
        rejectExtensions(child, `${path}[${index}]`),
      );
      return;
    }
    if (!value || typeof value !== "object") return;
    if (Object.hasOwn(value, "extensions")) {
      const extensions = value.extensions;
      if (
        !extensions ||
        typeof extensions !== "object" ||
        Array.isArray(extensions)
      )
        throw Error(`Invalid extension object in ${assetPath} at ${path}.`);
      if (Object.keys(extensions).length)
        throw Error(`Unsupported extension in ${assetPath} at ${path}.`);
      delete value.extensions;
    }
    for (const [key, child] of Object.entries(value))
      if (key !== "extensions") rejectExtensions(child, `${path}.${key}`);
  };
  rejectExtensions(document);
}

function textureInfoIndex(info, label, textureCount) {
  if (!info || typeof info !== "object" || Array.isArray(info))
    throw Error(`${label} is required for every PBR material.`);
  const index = info.index;
  if (!Number.isSafeInteger(index) || index < 0 || index >= textureCount)
    throw Error(`${label}.index is out of range.`);
  if (info.texCoord !== undefined && info.texCoord !== 0)
    throw Error(`${label} must use TEXCOORD_0.`);
  return index;
}

function boundedFactor(value, fallback, name, minimum, maximum) {
  const factor = value ?? fallback;
  if (!Number.isFinite(factor) || factor < minimum || factor > maximum)
    throw Error(`${name} must be between ${minimum} and ${maximum}.`);
  return factor;
}

function sourceMaterialProfile(document, assetPath) {
  const materials = document.materials;
  const textures = document.textures;
  const images = document.images;
  if (!Array.isArray(materials) || !materials.length)
    throw Error(`${assetPath} must define PBR materials.`);
  if (!Array.isArray(textures) || textures.length !== 3)
    throw Error(`${assetPath} must have exactly three map textures.`);
  if (!Array.isArray(images) || images.length !== 3)
    throw Error(`${assetPath} must have exactly three map images.`);

  const imageSources = new Set();
  for (let index = 0; index < textures.length; index++) {
    const texture = textures[index];
    if (!texture || typeof texture !== "object" || Array.isArray(texture))
      throw Error(`${assetPath} has an invalid texture definition.`);
    if (
      !Number.isSafeInteger(texture.source) ||
      texture.source < 0 ||
      texture.source >= images.length
    )
      throw Error(`${assetPath} has an invalid texture image reference.`);
    imageSources.add(texture.source);
  }
  if (imageSources.size !== 3)
    throw Error(
      `${assetPath} must use distinct base-color, normal, and packed images.`,
    );

  let referenceProfile;
  let coefficientProfile;
  let imageRoles;
  for (let index = 0; index < materials.length; index++) {
    const material = materials[index];
    if (material.alphaMode !== undefined && material.alphaMode !== "OPAQUE")
      throw Error(`${assetPath} contains a non-opaque material.`);
    if (
      material.doubleSided !== undefined &&
      typeof material.doubleSided !== "boolean"
    )
      throw Error(`${assetPath} has invalid material sidedness.`);
    const pbr = material.pbrMetallicRoughness ?? {};
    const refs = {
      baseColor: textureInfoIndex(
        pbr.baseColorTexture,
        "baseColorTexture",
        textures.length,
      ),
      normal: textureInfoIndex(
        material.normalTexture,
        "normalTexture",
        textures.length,
      ),
      metallicRoughness: textureInfoIndex(
        pbr.metallicRoughnessTexture,
        "metallicRoughnessTexture",
        textures.length,
      ),
    };
    if (new Set(Object.values(refs)).size !== 3)
      throw Error(`${assetPath} map roles must use three distinct textures.`);
    const currentImageRoles = {
      [textures[refs.baseColor].source]: "baseColor",
      [textures[refs.normal].source]: "normal",
      [textures[refs.metallicRoughness].source]: "metallicRoughness",
    };
    if (material.occlusionTexture !== undefined) {
      refs.occlusion = textureInfoIndex(
        material.occlusionTexture,
        "occlusionTexture",
        textures.length,
      );
      if (refs.occlusion !== refs.metallicRoughness)
        throw Error(
          `${assetPath} AO must share the packed metallic-roughness texture.`,
        );
    }
    const baseColorFactor = pbr.baseColorFactor ?? [1, 1, 1, 1];
    if (
      !Array.isArray(baseColorFactor) ||
      baseColorFactor.length !== 4 ||
      !baseColorFactor.every(
        (value) => Number.isFinite(value) && value >= 0 && value <= 1,
      ) ||
      baseColorFactor[3] !== 1
    )
      throw Error(
        `${assetPath} baseColorFactor must be opaque and within [0, 1].`,
      );
    const coefficients = {
      baseColorFactor,
      metallicFactor: boundedFactor(
        pbr.metallicFactor,
        1,
        "metallicFactor",
        0,
        1,
      ),
      roughnessFactor: boundedFactor(
        pbr.roughnessFactor,
        1,
        "roughnessFactor",
        0,
        1,
      ),
      normalScale: boundedFactor(
        material.normalTexture.scale,
        1,
        "normalTexture.scale",
        0,
        8,
      ),
      occlusionStrength: boundedFactor(
        material.occlusionTexture?.strength,
        1,
        "occlusionTexture.strength",
        0,
        1,
      ),
      doubleSided: material.doubleSided === true,
    };
    if (referenceProfile === undefined) {
      referenceProfile = refs;
      coefficientProfile = coefficients;
      imageRoles = Array(images.length);
      for (const [imageIndex, role] of Object.entries(currentImageRoles))
        imageRoles[Number(imageIndex)] = role;
    } else if (
      JSON.stringify(referenceProfile) !== JSON.stringify(refs) ||
      JSON.stringify(coefficientProfile) !== JSON.stringify(coefficients) ||
      JSON.stringify(imageRoles) !==
        JSON.stringify(
          Array.from(
            { length: images.length },
            (_, imageIndex) => currentImageRoles[imageIndex],
          ),
        )
    ) {
      throw Error(
        `${assetPath} materials must share one texture set and PBR coefficients.`,
      );
    }
  }

  const meshes = document.meshes;
  if (!Array.isArray(meshes) || !meshes.length)
    throw Error(`${assetPath} must contain mesh primitives.`);
  for (const mesh of meshes) {
    if (!Array.isArray(mesh.primitives) || !mesh.primitives.length)
      throw Error(`${assetPath} contains an empty mesh.`);
    for (const primitive of mesh.primitives) {
      if (
        !Number.isSafeInteger(primitive.material) ||
        !materials[primitive.material]
      )
        throw Error(
          `${assetPath} textured primitives require explicit materials.`,
        );
      if (
        !primitive.attributes ||
        !Number.isSafeInteger(primitive.attributes.TEXCOORD_0)
      )
        throw Error(`${assetPath} textured primitives require TEXCOORD_0.`);
    }
  }
  return imageRoles;
}

function sourceReport(path, bytes) {
  return { path, sizeBytes: bytes.length, sha256: hash(bytes) };
}

async function encodeOpaqueTexture(bytes, role, path, compact) {
  let metadata;
  try {
    metadata = await sharp(bytes, {
      limitInputPixels: MAX_IMAGE_PIXELS,
    }).metadata();
  } catch (cause) {
    throw Error(`Cannot decode image ${path}.`, { cause });
  }
  if (
    !["png", "jpeg"].includes(metadata.format) ||
    !Number.isSafeInteger(metadata.width) ||
    !Number.isSafeInteger(metadata.height) ||
    metadata.width < 1 ||
    metadata.height < 1 ||
    metadata.width > MAX_SOURCE_IMAGE_EDGE ||
    metadata.height > MAX_SOURCE_IMAGE_EDGE ||
    metadata.width * metadata.height > MAX_IMAGE_PIXELS
  )
    throw Error(`Image ${path} must be a bounded PNG or JPEG.`);
  if (role !== "baseColor" && metadata.icc)
    throw Error(`${role} image ${path} cannot contain a color profile.`);

  let input = sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS });
  if (metadata.hasAlpha) {
    const { data, info } = await input.clone().ensureAlpha().raw().toBuffer({
      resolveWithObject: true,
    });
    for (
      let index = info.channels - 1;
      index < data.length;
      index += info.channels
    )
      if (data[index] !== 255)
        throw Error(`Image ${path} contains transparent pixels.`);
  }
  const baseColor = role === "baseColor";
  const edge = compact && !baseColor ? COMPACT_DATA_EDGE : MAX_IMAGE_EDGE;
  input = input.removeAlpha().resize(edge, edge, {
    fit: "inside",
    withoutEnlargement: true,
    kernel: sharp.kernel.lanczos3,
  });
  const jpeg = compact && baseColor;
  const image = await (
    jpeg
      ? input.jpeg({
          quality: 88,
          chromaSubsampling: "4:4:4",
          progressive: false,
        })
      : input.png({ compressionLevel: 9, palette: false })
  ).toBuffer();
  if (!image.length || image.length > MAX_RESOURCE_BYTES)
    throw Error(`Derivative image ${path} exceeds the 2 MiB limit.`);
  return { bytes: image, mimeType: jpeg ? "image/jpeg" : "image/png" };
}

const align4 = (length) => Math.ceil(length / 4) * 4;
const encodedSharedImages = new Map();
async function encodeSourceTexture({ bytes, path }, role) {
  const key = `${role}:${path}`;
  const cached = encodedSharedImages.get(key);
  if (cached) return cached;
  const image = await encodeOpaqueTexture(
    bytes,
    role,
    path,
    record.textureProfile === "compact",
  );
  if (record.textureRoot && encodedSharedImages.size < 16)
    encodedSharedImages.set(key, image);
  return image;
}
async function stageModel(spec, archiveFiles) {
  const gltfBytes = Buffer.from(archiveFiles[spec.gltfPath] ?? []);
  const binary = Buffer.from(archiveFiles[spec.binPath] ?? []);
  if (!gltfBytes.length || gltfBytes.length > MAX_RESOURCE_BYTES)
    throw Error(`Missing or oversized source member: ${spec.gltfPath}`);
  if (!binary.length || binary.length > MAX_RESOURCE_BYTES)
    throw Error(`Missing or oversized source member: ${spec.binPath}`);
  let document;
  try {
    document = JSON.parse(gltfBytes.toString("utf8"));
  } catch (cause) {
    throw Error(`Invalid glTF JSON: ${spec.gltfPath}.`, { cause });
  }
  if (
    !document ||
    typeof document !== "object" ||
    document.asset?.version !== "2.0"
  )
    throw Error(`${spec.gltfPath} must be a glTF 2.0 document.`);
  const sourceBuffer = document.buffers?.[0];
  const sourceBinUri = safeRelativeMember(
    sourceBuffer?.uri,
    `${spec.gltfPath} buffer`,
  );
  if (
    document.buffers?.length !== 1 ||
    posix.join(posix.dirname(spec.gltfPath), sourceBinUri) !== spec.binPath ||
    sourceBuffer.byteLength !== binary.length
  )
    throw Error(
      `${spec.gltfPath} must reference its exact sibling BIN member.`,
    );
  if (!Array.isArray(document.images) || document.images.length !== 3)
    throw Error(
      `${spec.gltfPath} must define exactly three external map images.`,
    );

  const imagePaths = document.images.map((image, index) => {
    if (!image || typeof image !== "object" || image.bufferView !== undefined)
      throw Error(`${spec.gltfPath} image ${index} must be an external URI.`);
    const uri = safeImageMember(image.uri, `${spec.gltfPath} image ${index}`);
    const expectedMime = /\.png$/i.test(uri) ? "image/png" : "image/jpeg";
    if (image.mimeType !== undefined && image.mimeType !== expectedMime)
      throw Error(
        `${spec.gltfPath} image ${index} MIME type does not match its URI.`,
      );
    return sourceImagePath(spec.gltfPath, uri);
  });
  if (new Set(imagePaths).size !== 3)
    throw Error(`${spec.gltfPath} must use three distinct map image members.`);
  for (const imagePath of imagePaths) {
    if (!Object.hasOwn(archiveFiles, imagePath))
      throw Error(`Missing approved archive image member: ${imagePath}`);
  }

  const imageRoles = sourceMaterialProfile(document, spec.gltfPath);
  stripApprovedExtensions(document, spec.gltfPath);
  const imageBytes = [];
  const sourceFiles = [
    sourceReport(spec.gltfPath, gltfBytes),
    sourceReport(spec.binPath, binary),
  ];
  const sourceImageBytes = imagePaths.map((path) => {
    const bytes = Buffer.from(archiveFiles[path]);
    if (!bytes.length || bytes.length > MAX_SOURCE_IMAGE_BYTES)
      throw Error(`Missing or oversized source member: ${path}`);
    sourceFiles.push(sourceReport(path, bytes));
    return { path, bytes };
  });
  for (let index = 0; index < sourceImageBytes.length; index++)
    imageBytes.push(
      await encodeSourceTexture(sourceImageBytes[index], imageRoles[index]),
    );

  const geometryBytes = binary.subarray(0, sourceBuffer.byteLength);
  const binaryParts = [Buffer.from(geometryBytes)];
  let byteLength = geometryBytes.byteLength;
  const imageBufferViews = [];
  for (const { bytes } of imageBytes) {
    const offset = align4(byteLength);
    if (offset > byteLength)
      binaryParts.push(Buffer.alloc(offset - byteLength));
    imageBufferViews.push(document.bufferViews.length);
    document.bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: bytes.byteLength,
    });
    binaryParts.push(bytes);
    byteLength = offset + bytes.byteLength;
  }
  const paddedLength = align4(byteLength);
  if (paddedLength > byteLength)
    binaryParts.push(Buffer.alloc(paddedLength - byteLength));
  const embeddedImages = document.images.map((image, index) => ({
    mimeType: imageBytes[index].mimeType,
    bufferView: imageBufferViews[index],
    ...(typeof image.name === "string" ? { name: image.name } : {}),
  }));
  document.images = embeddedImages;
  for (const texture of document.textures) {
    const sampler = texture.sampler;
    const name = texture.name;
    const source = texture.source;
    for (const key of Object.keys(texture)) delete texture[key];
    if (Number.isSafeInteger(sampler)) texture.sampler = sampler;
    if (typeof name === "string") texture.name = name;
    texture.source = source;
  }
  document.buffers = [{ byteLength: paddedLength }];
  const output = packCatalogGlb(document, Buffer.concat(binaryParts));
  if (output.byteLength > MAX_RESOURCE_BYTES)
    throw Error(`Derivative model ${spec.id} exceeds the 2 MiB GLB limit.`);
  const { gltf, bounds } = await inspectCatalogGlb(output);
  return {
    bytes: output,
    gltf,
    bounds,
    sourceFiles,
    sourceAsset: spec.gltfPath,
  };
}

const outputFiles = new Map();
const assetHashes = new Set();
const models = [];
const rejected = [];
async function inspectModel(spec) {
  const staged = await stageModel(spec, files);
  const sha256 = hash(staged.bytes);
  if (!candidateMode && assetHashes.has(sha256))
    throw Error(`Duplicate model payload ${spec.id}.`);
  assetHashes.add(sha256);
  const path = record.storage
    ? `/models/catalog/${sha256}.glb`
    : `/models/${record.namespace.replace(".", "/")}/${spec.id}.glb`;
  const minY = Math.round(staged.bounds.min[1] * 1e5) / 1e5;
  outputFiles.set(
    record.storage
      ? `objects/catalog/v1/models/sha256/${sha256}.glb`
      : `public${path}`,
    staged.bytes,
  );
  models.push({
    id: `${record.namespace}.${spec.id}`,
    label: spec.label,
    sourceId: record.sourceId,
    format: "glb",
    path,
    ...(record.storage ? { storage: record.storage } : {}),
    tags: spec.tags,
    promptSummary: spec.summary,
    archiveEntry: staged.sourceAsset,
    sourceFiles: staged.sourceFiles,
    sizeBytes: staged.bytes.length,
    sha256,
    gltf: staged.gltf,
    bounds: {
      ...staged.bounds,
      origin: `source scene origin; bottom Y=${minY}`,
    },
    scale: {
      axis: "Y-up",
      units: "glTF source meters",
      sourceToRuntime: 1,
      normalization: "identity; preserve source origin and proportions",
    },
    collision: {
      recommended: spec.collision,
      source: candidateMode ? "proposed during staging" : "catalog review",
      embedded: false,
    },
  });
}

for (const spec of sourceSpecs) {
  try {
    await inspectModel(spec);
  } catch (error) {
    if (!candidateMode) throw error;
    rejected.push({
      id: `${record.namespace}.${spec.id}`,
      archiveEntry: spec.gltfPath,
      reason: [error.message, error.cause?.message].filter(Boolean).join(" "),
    });
  }
}

const licenseFile = `assets/catalog/licenses/${record.sourceId}-LICENSE.txt`;
outputFiles.set(licenseFile, license);
if (record.storage)
  outputFiles.set(
    `objects/catalog/v1/licenses/sha256/${record.licenseSha256}.txt`,
    license,
  );
const source = {
  sourceId: record.sourceId,
  title: record.title,
  publisher: record.publisher,
  authorAttribution: record.authorAttribution,
  sourcePageUrl: record.sourcePageUrl,
  downloadUrl: record.downloadUrl,
  license: {
    spdx: "CC0-1.0",
    name: "Creative Commons Zero 1.0 Universal",
    url: "https://creativecommons.org/publicdomain/zero/1.0/",
    textFile: licenseFile,
    textSha256: record.licenseSha256,
    ...(record.storage ? { storage: record.storage } : {}),
    commercialUse: true,
    redistribution: true,
    attributionRequired: false,
    attributionRecommended: true,
  },
  version: record.version,
  downloadedAt: record.downloadedAt,
  archive: {
    fileName: basename(archivePath),
    sha256: record.archiveSha256,
    sizeBytes: archive.byteLength,
    storedInRepository: false,
    entryRoot: `${record.modelRoot}/`,
  },
  notes:
    record.textureProfile === "compact"
      ? `Static glTF 2.0 mesh buffers and transforms are preserved. Embedded base-color JPEG uses a maximum ${MAX_IMAGE_EDGE}px edge. The normal and packed metallic-roughness maps use opaque lossless PNG at a maximum ${COMPACT_DATA_EDGE}px edge. AO shares the packed texture when present.`
      : `Static glTF 2.0 mesh buffers and transforms are preserved. Opaque base-color, normal, and packed metallic-roughness images were embedded as PNG at no more than ${MAX_IMAGE_EDGE}×${MAX_IMAGE_EDGE}; AO is supported only when it shares the packed metallic-roughness texture.`,
};
outputFiles.set(
  candidateMode ? "candidate-additions.json" : "manifest-additions.json",
  JSON.stringify(
    {
      source,
      assets: models,
      ...(candidateMode ? { rejected } : {}),
    },
    null,
    2,
  ) + "\n",
);
await mkdir(outputRoot);
for (const [path, contents] of outputFiles) {
  const destination = join(outputRoot, path);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, contents, { flag: "wx" });
}
console.log(`Staged ${models.length} PBR models at ${outputRoot}.`);
