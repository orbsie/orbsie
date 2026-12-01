import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { z } from "zod";
import {
  optimizeCatalogEmbeddedAtlas,
  packCatalogGlb,
} from "./lib/catalog-glb-atlas.mjs";
import { inspectCatalogGlb } from "./lib/catalog-glb-inspection.mjs";

const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_RESOURCE_BYTES = 2 * 1024 * 1024;
const MAX_PACK_ASSETS = 150;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(96);
const sourceStem = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const entryPath = z
  .string()
  .max(512)
  .regex(/^(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+$/)
  .refine((value) =>
    value.split("/").every((part) => part !== "." && part !== ".."),
  );
const httpsUrl = z.url().regex(/^https:\/\//);
const shortText = z.string().trim().min(1).max(250);
const reviewedModel = z
  .object({
    file: z.string().regex(/^[a-zA-Z0-9_-]{1,100}(?:\.(?:gltf\.)?glb)?$/),
    directory: entryPath.optional(),
    id: slug,
    label: shortText,
    summary: shortText,
    tags: z.array(shortText).min(2).max(12),
    collision: z.enum(["none", "box", "platform", "visual-only"]),
  })
  .strict();
const packSchema = z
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
    licenseEntry: entryPath,
    licenseSha256: digest,
    storage: z.literal("gcs").optional(),
    format: z.enum(["external-gltf", "embedded-glb"]).default("external-gltf"),
    atlas: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,100}\.png$/)
      .optional(),
    assets: z.array(reviewedModel).min(1).max(MAX_PACK_ASSETS),
  })
  .strict()
  .refine(
    ({ format, atlas, assets }) =>
      format === "embedded-glb"
        ? !atlas && assets.every(({ file }) => file.endsWith(".glb"))
        : Boolean(atlas) &&
          assets.every(({ file }) => sourceStem.safeParse(file).success),
    "Use exact GLB filenames for embedded assets, or glTF source stems and a shared PNG atlas.",
  );

function embedExternalAtlas(document, sourceBin, atlas) {
  if (
    document.asset?.version !== "2.0" ||
    document.buffers?.length !== 1 ||
    document.buffers[0].byteLength !== sourceBin.length ||
    document.images?.length !== 1 ||
    document.images[0].mimeType !== "image/png" ||
    document.images[0].bufferView !== undefined ||
    !Array.isArray(document.bufferViews)
  )
    throw Error("Expected one glTF 2.0 mesh buffer and one PNG image.");
  const imageOffset = Math.ceil(sourceBin.length / 4) * 4;
  const binLength = Math.ceil((imageOffset + atlas.length) / 4) * 4;
  document.buffers = [{ byteLength: binLength }];
  const imageBufferView = document.bufferViews.length;
  document.bufferViews.push({
    buffer: 0,
    byteOffset: imageOffset,
    byteLength: atlas.length,
  });
  const name = document.images[0].name;
  document.images = [
    {
      mimeType: "image/png",
      bufferView: imageBufferView,
      ...(name ? { name } : {}),
    },
  ];
  const binary = Buffer.alloc(binLength);
  sourceBin.copy(binary);
  atlas.copy(binary, imageOffset);
  return packCatalogGlb(document, binary);
}

const [recordPath, archivePath, outputPath] = process.argv.slice(2);
if (!recordPath || !archivePath || !outputPath || process.argv.length !== 5)
  throw Error(
    "Run node scripts/stage-catalog-pack.mjs RECORD.json ARCHIVE.zip NEW_DIRECTORY.",
  );

// Release staging writes only to a new directory outside the working tree.
const outputRoot = resolve(outputPath);
const relation = relative(process.cwd(), outputRoot);
if (!isAbsolute(relation) && (relation === "" || !relation.startsWith("../")))
  throw Error("Use a new staging directory outside the working tree.");
const pack = packSchema.parse(JSON.parse(await readFile(recordPath, "utf8")));
const archiveInfo = await stat(archivePath);
if (!archiveInfo.isFile() || archiveInfo.size > MAX_ARCHIVE_BYTES)
  throw Error("Source archive exceeds the 50 MiB staging limit.");
const archive = await readFile(archivePath);
if (hash(archive) !== pack.archiveSha256)
  throw Error("Source archive hash does not match the reviewed record.");

const entry = (filename, directory) =>
  [pack.modelRoot, directory, filename].filter(Boolean).join("/");
const wanted = new Set([pack.licenseEntry]);
const ids = new Set();
for (const asset of pack.assets) {
  if (ids.has(asset.id)) throw Error(`Duplicate reviewed ID ${asset.id}.`);
  ids.add(asset.id);
  if (pack.format === "embedded-glb") {
    wanted.add(entry(asset.file, asset.directory));
  } else {
    wanted.add(entry(`${asset.file}.gltf`, asset.directory));
    wanted.add(entry(`${asset.file}.bin`, asset.directory));
    wanted.add(entry(pack.atlas, asset.directory));
  }
}
const files = unzipSync(archive, {
  filter({ name, originalSize }) {
    if (!wanted.has(name)) return false;
    if (originalSize > MAX_RESOURCE_BYTES)
      throw Error(`Source member exceeds the staging limit: ${name}`);
    return true;
  },
});
function sourceBytes(path) {
  const bytes = files[path];
  if (!bytes?.length || bytes.length > MAX_RESOURCE_BYTES)
    throw Error(`Missing or oversized source member: ${path}`);
  return Buffer.from(bytes);
}
const license = sourceBytes(pack.licenseEntry);
if (
  hash(license) !== pack.licenseSha256 ||
  !/Creative Commons Zero[^\r\n]*CC0/i.test(license.toString("utf8"))
)
  throw Error("The exact CC0 license bytes must match the reviewed record.");

const sourceReport = (path, bytes) => ({
  path,
  sizeBytes: bytes.length,
  sha256: hash(bytes),
});
async function stageExternalAtlas(path) {
  const original = sourceBytes(path);
  const bytes = await sharp(original, { limitInputPixels: 1024 * 1024 })
    .resize(256, 256, {
      fit: "inside",
      withoutEnlargement: true,
      kernel: "nearest",
    })
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
  return { bytes, report: sourceReport(path, original) };
}
const atlases = new Map();

async function stageModel({ file, directory }) {
  if (!pack.atlas) {
    const archiveEntry = entry(file, directory);
    const original = sourceBytes(archiveEntry);
    let bytes;
    try {
      bytes = await optimizeCatalogEmbeddedAtlas(original);
    } catch (cause) {
      throw Error(`Cannot stage ${archiveEntry}.`, { cause });
    }
    return {
      bytes,
      archiveEntry,
      sourceFiles: [sourceReport(archiveEntry, original)],
    };
  }

  const atlasEntry = entry(pack.atlas, directory);
  let atlas = atlases.get(atlasEntry);
  if (!atlas) {
    atlas = await stageExternalAtlas(atlasEntry);
    atlases.set(atlasEntry, atlas);
  }
  const archiveEntry = entry(`${file}.gltf`, directory);
  const binPath = entry(`${file}.bin`, directory);
  const gltfSource = sourceBytes(archiveEntry);
  const binary = sourceBytes(binPath);
  const document = JSON.parse(gltfSource.toString("utf8"));
  if (
    document.buffers?.[0]?.uri !== `${file}.bin` ||
    document.images?.[0]?.uri !== pack.atlas
  )
    throw Error(`Unapproved external resource in ${archiveEntry}.`);
  return {
    bytes: embedExternalAtlas(document, binary, atlas.bytes),
    archiveEntry,
    sourceFiles: [
      sourceReport(archiveEntry, gltfSource),
      sourceReport(binPath, binary),
      atlas.report,
    ],
  };
}
const outputFiles = new Map();
const assetHashes = new Set();
const models = [];
for (const asset of pack.assets) {
  const { bytes, archiveEntry, sourceFiles } = await stageModel(asset);
  const { gltf, bounds } = await inspectCatalogGlb(bytes);
  const sha256 = hash(bytes);
  if (assetHashes.has(sha256))
    throw Error(`Duplicate model payload ${asset.id}.`);
  assetHashes.add(sha256);
  const path = pack.storage
    ? `/models/catalog/${sha256}.glb`
    : `/models/${pack.namespace.replace(".", "/")}/${asset.id}.glb`;
  const minY = Math.round(bounds.min[1] * 1e5) / 1e5;
  outputFiles.set(
    pack.storage
      ? `objects/catalog/v1/models/sha256/${sha256}.glb`
      : `public${path}`,
    bytes,
  );
  models.push({
    id: `${pack.namespace}.${asset.id}`,
    label: asset.label,
    sourceId: pack.sourceId,
    format: "glb",
    path,
    ...(pack.storage ? { storage: pack.storage } : {}),
    tags: asset.tags,
    promptSummary: asset.summary,
    archiveEntry,
    sourceFiles,
    sizeBytes: bytes.length,
    sha256,
    gltf,
    bounds: { ...bounds, origin: `source scene origin; bottom Y=${minY}` },
    scale: {
      axis: "Y-up",
      units: "glTF source meters",
      sourceToRuntime: 1,
      normalization: "identity; preserve source origin and proportions",
    },
    collision: {
      recommended: asset.collision,
      source: "catalog review",
      embedded: false,
    },
  });
}
const licenseFile = `assets/catalog/licenses/${pack.sourceId}-LICENSE.txt`;
outputFiles.set(licenseFile, license);
if (pack.storage)
  outputFiles.set(
    `objects/catalog/v1/licenses/sha256/${pack.licenseSha256}.txt`,
    license,
  );
const source = {
  sourceId: pack.sourceId,
  title: pack.title,
  publisher: pack.publisher,
  authorAttribution: pack.authorAttribution,
  sourcePageUrl: pack.sourcePageUrl,
  downloadUrl: pack.downloadUrl,
  license: {
    spdx: "CC0-1.0",
    name: "Creative Commons Zero 1.0 Universal",
    url: "https://creativecommons.org/publicdomain/zero/1.0/",
    textFile: licenseFile,
    textSha256: pack.licenseSha256,
    ...(pack.storage ? { storage: pack.storage } : {}),
    commercialUse: true,
    redistribution: true,
    attributionRequired: false,
    attributionRecommended: true,
  },
  version: pack.version,
  downloadedAt: pack.downloadedAt,
  archive: {
    fileName: basename(archivePath),
    sha256: pack.archiveSha256,
    sizeBytes: archive.length,
    storedInRepository: false,
    entryRoot: `${pack.modelRoot}/`,
  },
  notes: pack.atlas
    ? `Mesh buffers and transforms are unchanged. The bundled PNG atlas was downsampled to at most 256×256 with nearest-neighbor filtering (Sharp ${sharp.versions.sharp}); both resources are embedded in each GLB.`
    : `Source mesh data and transforms are unchanged. Each embedded PNG atlas was downsampled to at most 256×256 with nearest-neighbor filtering (Sharp ${sharp.versions.sharp}).`,
};
outputFiles.set(
  "manifest-additions.json",
  JSON.stringify({ source, assets: models }, null, 2) + "\n",
);
await mkdir(outputRoot);
for (const [path, contents] of outputFiles) {
  const destination = join(outputRoot, path);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, contents, { flag: "wx" });
}
console.log(
  `Staged ${models.length} models from ${pack.title} at ${outputRoot}.`,
);
