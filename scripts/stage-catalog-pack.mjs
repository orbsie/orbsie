import { CATALOG_SURFACE_PROFILE } from "../src/lib/catalog-material-profile.mjs";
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
  embedCatalogExternalAtlas,
  embedCatalogGlbAtlas,
  optimizeCatalogEmbeddedAtlas,
} from "./lib/catalog-glb-atlas.mjs";
import {
  MAX_ANIMATION_SOURCE_BYTES,
  retainCatalogAnimationClips,
  scaleCatalogAnimationRig,
} from "./lib/catalog-animation-derivative.mjs";
import { hasCatalogCc0License } from "./lib/catalog-cc0-license.mjs";
import { inspectCatalogGlb } from "./lib/catalog-glb-inspection.mjs";

const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_RESOURCE_BYTES = 2 * 1024 * 1024;
const MAX_ANIMATION_PACK_SOURCE_BYTES = 64 * 1024 * 1024;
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
  .regex(/^(?:[a-zA-Z0-9_. -]+\/)*[a-zA-Z0-9_. -]+$/)
  .refine((value) =>
    value
      .split("/")
      .every((part) => part.trim() === part && part !== "." && part !== ".."),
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
    clipNames: z.array(shortText).min(1).max(16).optional(),
    nodeIndices: z
      .array(z.number().int().nonnegative())
      .max(8)
      .refine((indices) => new Set(indices).size === indices.length)
      .optional(),
    editableNodeIndices: z
      .array(z.number().int().nonnegative())
      .min(2)
      .max(8)
      .refine((indices) => new Set(indices).size === indices.length)
      .optional(),
    defaultClip: z
      .string()
      .regex(/^clip-[0-9]+$/)
      .optional(),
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
    modelRoot: z.union([entryPath, z.literal(".")]),
    licenseEntry: entryPath,
    licenseSha256: digest,
    storage: z.literal("gcs").optional(),
    runtimeProfile: z.literal("orbsie.catalog-articulation/v1").optional(),
    wholeRigScale: z.number().finite().positive().optional(),
    materialProfile: z.literal(CATALOG_SURFACE_PROFILE).optional(),
    format: z
      .enum([
        "external-gltf",
        "external-glb",
        "embedded-glb",
        "color-glb",
        "original-glb",
      ])
      .default("external-gltf"),
    atlas: entryPath.refine((value) => value.endsWith(".png")).optional(),
    assets: z.array(reviewedModel).min(1).max(MAX_PACK_ASSETS),
  })
  .strict()
  .refine(
    ({
      format,
      atlas,
      assets,
      runtimeProfile,
      wholeRigScale,
      materialProfile,
    }) => {
      if (materialProfile && (runtimeProfile || format !== "original-glb"))
        return false;
      if (
        !runtimeProfile &&
        (wholeRigScale !== undefined ||
          assets.some(
            ({ defaultClip, clipNames, nodeIndices, editableNodeIndices }) =>
              defaultClip || clipNames || nodeIndices || editableNodeIndices,
          ))
      )
        return false;
      if (runtimeProfile && !["external-glb", "original-glb"].includes(format))
        return false;
      if (format === "external-gltf")
        return (
          Boolean(atlas) &&
          assets.every(({ file }) => sourceStem.safeParse(file).success)
        );
      return (
        Boolean(atlas) === (format === "external-glb") &&
        assets.every(({ file }) => file.endsWith(".glb"))
      );
    },
    "Use exact GLB filenames or glTF source stems, and pin the PNG atlas when it is external.",
  );

const args = process.argv.slice(2);
const candidateMode = args[0] === "--candidate";
if (candidateMode) args.shift();
const [recordPath, archivePath, outputPath] = args;
if (args.length !== 3)
  throw Error(
    "Run node scripts/stage-catalog-pack.mjs [--candidate] RECORD.json ARCHIVE.zip NEW_DIRECTORY.",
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
  [pack.modelRoot === "." ? undefined : pack.modelRoot, directory, filename]
    .filter(Boolean)
    .join("/");
const wanted = new Set([pack.licenseEntry]);
const ids = new Set();
for (const asset of pack.assets) {
  if (ids.has(asset.id)) throw Error(`Duplicate reviewed ID ${asset.id}.`);
  ids.add(asset.id);
  if (pack.format === "external-gltf") {
    wanted.add(entry(`${asset.file}.gltf`, asset.directory));
    wanted.add(entry(`${asset.file}.bin`, asset.directory));
  } else {
    wanted.add(entry(asset.file, asset.directory));
  }
  if (pack.atlas) wanted.add(entry(pack.atlas, asset.directory));
}
const animationEntries = new Set(
  pack.assets
    .filter(({ clipNames }) => clipNames)
    .map(({ file, directory }) => entry(file, directory)),
);
const memberLimit = (name) =>
  animationEntries.has(name) ? MAX_ANIMATION_SOURCE_BYTES : MAX_RESOURCE_BYTES;
let animationBytes = 0;
const files = unzipSync(archive, {
  filter({ name, originalSize }) {
    if (!wanted.has(name)) return false;
    if (animationEntries.has(name)) {
      animationBytes += originalSize;
      if (animationBytes > MAX_ANIMATION_PACK_SOURCE_BYTES)
        throw Error("Selected animation sources exceed the 64 MiB pack limit.");
    }
    if (originalSize > memberLimit(name))
      throw Error(`Source member exceeds the staging limit: ${name}`);
    return true;
  },
});
function sourceBytes(path) {
  const bytes = files[path];
  if (!bytes?.length || bytes.length > memberLimit(path))
    throw Error(`Missing or oversized source member: ${path}`);
  return Buffer.from(bytes);
}
const license = sourceBytes(pack.licenseEntry);
if (hash(license) !== pack.licenseSha256 || !hasCatalogCc0License(license))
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

async function stageModel({ file, directory, clipNames }) {
  const prepareAnimationSource = (source) => {
    const selected = clipNames
      ? retainCatalogAnimationClips(source, clipNames)
      : source;
    return pack.wholeRigScale
      ? scaleCatalogAnimationRig(selected, pack.wholeRigScale)
      : selected;
  };
  if (!pack.atlas) {
    const archiveEntry = entry(file, directory);
    const original = sourceBytes(archiveEntry);
    let bytes = prepareAnimationSource(original);
    if (pack.format === "embedded-glb") {
      try {
        bytes = await optimizeCatalogEmbeddedAtlas(original);
      } catch (cause) {
        throw Error(`Cannot stage ${archiveEntry}.`, { cause });
      }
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
  if (pack.format === "external-glb") {
    const archiveEntry = entry(file, directory);
    const original = sourceBytes(archiveEntry);
    try {
      return {
        bytes: embedCatalogGlbAtlas(
          prepareAnimationSource(original),
          atlas.bytes,
          pack.atlas,
        ),
        archiveEntry,
        sourceFiles: [sourceReport(archiveEntry, original), atlas.report],
      };
    } catch (cause) {
      throw Error(`Cannot stage ${archiveEntry}.`, { cause });
    }
  }
  const archiveEntry = entry(`${file}.gltf`, directory);
  const binPath = entry(`${file}.bin`, directory);
  const gltfSource = sourceBytes(archiveEntry);
  const binary = sourceBytes(binPath);
  const document = JSON.parse(gltfSource.toString("utf8"));
  if (document.buffers?.[0]?.uri !== `${file}.bin`)
    throw Error(`Unapproved external resource in ${archiveEntry}.`);
  return {
    bytes: embedCatalogExternalAtlas(document, binary, atlas.bytes, pack.atlas),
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
const rejected = [];
async function inspectModel(asset) {
  const { bytes, archiveEntry, sourceFiles } = await stageModel(asset);
  const { gltf, bounds, runtimeProfile, materialProfile } =
    await inspectCatalogGlb(bytes, {
      ...(pack.runtimeProfile && {
        runtimeProfile: pack.runtimeProfile,
        defaultClip: asset.defaultClip,
        ...(asset.nodeIndices ? { nodeIndices: asset.nodeIndices } : {}),
        ...(asset.editableNodeIndices
          ? { editableNodeIndices: asset.editableNodeIndices }
          : {}),
      }),
      ...(pack.materialProfile && { materialProfile: pack.materialProfile }),
    });
  if (
    pack.runtimeProfile &&
    runtimeProfile?.schemaVersion !== pack.runtimeProfile
  )
    throw Error(
      "The requested runtime profile is unavailable in this inspector.",
    );
  if (
    asset.nodeIndices?.length &&
    !asset.nodeIndices.every((index) =>
      runtimeProfile?.nodes?.some(({ id }) => id === `node-${index}`),
    )
  )
    throw Error(
      "The requested attachment nodes are unavailable in this inspector.",
    );
  if (
    asset.editableNodeIndices &&
    !asset.editableNodeIndices.every((index) =>
      runtimeProfile?.parts?.some(({ id }) => id === `node-${index}`),
    )
  )
    throw Error(
      "The requested editable parts are unavailable in this inspector.",
    );
  if (pack.format === "color-glb" && gltf.textureCount !== 0)
    throw Error(`Texture-free GLB expected in ${archiveEntry}.`);
  const sha256 = hash(bytes);
  if (!candidateMode && assetHashes.has(sha256))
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
    ...(runtimeProfile ? { runtimeProfile } : {}),
    ...(materialProfile ? { materialProfile } : {}),
    bounds: { ...bounds, origin: `source scene origin; bottom Y=${minY}` },
    scale: {
      axis: "Y-up",
      units: "glTF source meters",
      sourceToRuntime: 1,
      normalization: pack.wholeRigScale
        ? `uniform whole-rig scale ×${pack.wholeRigScale}; source origin and proportions preserved`
        : "identity; preserve source origin and proportions",
    },
    collision: {
      recommended: asset.collision,
      source: candidateMode ? "proposed during staging" : "catalog review",
      embedded: false,
    },
  });
}
for (const asset of pack.assets) {
  try {
    await inspectModel(asset);
  } catch (error) {
    if (!candidateMode) throw error;
    rejected.push({
      id: `${pack.namespace}.${asset.id}`,
      archiveEntry: entry(
        pack.format === "external-gltf" ? `${asset.file}.gltf` : asset.file,
        asset.directory,
      ),
      reason: [error.message, error.cause?.message].filter(Boolean).join(" "),
    });
  }
}
const licenseFile = `assets/catalog/licenses/${pack.sourceId}-LICENSE.txt`;
outputFiles.set(licenseFile, license);
if (pack.storage)
  outputFiles.set(
    `objects/catalog/v1/licenses/sha256/${pack.licenseSha256}.txt`,
    license,
  );
let notes =
  pack.format === "original-glb"
    ? "The original GLBs were verified and copied byte for byte."
    : "The original texture-free GLBs were verified and copied byte for byte.";
if (pack.atlas)
  notes = `Mesh buffers and transforms are unchanged. The bundled PNG atlas was downsampled to at most 256×256 with nearest-neighbor filtering (Sharp ${sharp.versions.sharp}); both resources are embedded in each GLB.${pack.format === "external-glb" ? " Redundant default UV transform declarations were removed." : ""}`;
else if (pack.format === "embedded-glb")
  notes = `Source mesh data and transforms are unchanged. Each embedded PNG atlas was downsampled to at most 256×256 with nearest-neighbor filtering (Sharp ${sharp.versions.sharp}).`;
if (pack.assets.some(({ clipNames }) => clipNames))
  notes =
    (pack.format === "original-glb"
      ? "Source mesh data and transforms are unchanged."
      : notes) +
    " The derivative retains the selected source animation clips and their original sampled transforms, removing unused animation buffers.";
if (pack.wholeRigScale) {
  if (
    pack.format === "original-glb" &&
    !pack.assets.some(({ clipNames }) => clipNames)
  )
    notes = "The original geometry, materials and rigging are preserved.";
  notes += ` The complete scene rig was uniformly rescaled by ×${pack.wholeRigScale} for the catalog. The same scene-root transform applies to its animation.`;
}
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
  notes,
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
console.log(
  `Staged ${models.length} models from ${pack.title} at ${outputRoot}.`,
);
