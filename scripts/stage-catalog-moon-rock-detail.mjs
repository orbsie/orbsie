#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { packCatalogGlb } from "./lib/catalog-glb-atlas.mjs";
import { inspectCatalogGlb } from "./lib/catalog-glb-inspection.mjs";
import {
  CATALOG_DETAIL_FAMILY,
  MAX_CATALOG_DETAIL_ASSET_BYTES,
  parseCatalogDetailFamily,
} from "../src/lib/catalog-detail-family.mjs";
import { catalogDetailGeometrySha256 } from "../src/lib/catalog-detail-geometry.mjs";
import {
  catalogAssetSchema,
  catalogSourceSchema,
} from "../src/lib/catalog-release-format.mjs";

const [archivePath, output] = process.argv.slice(2);
assert(
  archivePath && output,
  "Pass the pinned Moon Rock 01 source archive and a new output directory.",
);
const directory = resolve(output);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const archiveSha256 =
  "d5ba58cc3550c51894fa3ce9c3590f2efbc7857e806a85c4f02466c57ef4f7a9";
const licenseSha256 =
  "a2010f343487d3f7618affe54f789f5487602331c0a8d03f49e9a7c547cf0499";
const archive = await readFile(archivePath);
assert.equal(sha(archive), archiveSha256);
const files = unzipSync(archive);
assert.equal(sha(files["LICENSE.txt"]), licenseSha256);
const gltfPath = "source/model.gltf";
const gltf = JSON.parse(Buffer.from(files[gltfPath]).toString("utf8"));
const record = JSON.parse(
  Buffer.from(files["upstream-provenance.json"]).toString("utf8"),
);
const binPath = `source/${gltf.buffers[0].uri}`;
const sourceBin = files[binPath];
assert.equal(sourceBin.byteLength, gltf.buffers[0].byteLength);
const sourcePaths = gltf.images.map(({ uri }) => `source/${uri}`);
const sourceFiles = [gltfPath, binPath, ...sourcePaths].map((path) => ({
  path,
  sizeBytes: files[path].byteLength,
  sha256: sha(files[path]),
}));

// Keep exactly one native source mesh and its unmodified transforms and
// accessor bytes. All three derivatives use this same source resolution.
const selected = gltf.nodes.find((node) => node.name === "moon_rock_01_LOD0");
assert(selected && selected.mesh !== undefined && !selected.children);
const mesh = structuredClone(gltf.meshes[selected.mesh]);
const views = [];
const accessors = [];
const parts = [];
let length = 0;
function append(bytes, view = {}) {
  const padding = (4 - (length % 4)) % 4;
  if (padding) parts.push(Buffer.alloc(padding));
  views.push({
    ...view,
    buffer: 0,
    byteOffset: length + padding,
    byteLength: bytes.byteLength,
  });
  parts.push(bytes);
  length += padding + bytes.byteLength;
  return views.length - 1;
}
const remap = new Map();
function copyAccessor(index) {
  if (remap.has(index)) return remap.get(index);
  const accessor = gltf.accessors[index];
  const view = gltf.bufferViews[accessor.bufferView];
  assert.equal(view.buffer, 0);
  const offset = view.byteOffset ?? 0;
  const next = accessors.length;
  accessors.push({
    ...accessor,
    bufferView: append(
      sourceBin.subarray(offset, offset + view.byteLength),
      view,
    ),
  });
  remap.set(index, next);
  return next;
}
for (const primitive of mesh.primitives) {
  for (const [attribute, index] of Object.entries(primitive.attributes))
    primitive.attributes[attribute] = copyAccessor(index);
  primitive.indices = copyAccessor(primitive.indices);
}
const [material] = gltf.materials;
assert.equal(gltf.materials.length, 1);
const baseIndex =
  gltf.textures[material.pbrMetallicRoughness.baseColorTexture.index].source;
const normalIndex = gltf.textures[material.normalTexture.index].source;
const packedIndex =
  gltf.textures[material.pbrMetallicRoughness.metallicRoughnessTexture.index]
    .source;
assert.deepEqual([baseIndex, normalIndex, packedIndex], [1, 0, 2]);
material.occlusionTexture = {
  index: material.pbrMetallicRoughness.metallicRoughnessTexture.index,
};

const geometryViews = views.slice();
const geometryParts = parts.slice();
const geometryLength = length;
const inspectionByTier = new Map();
const hashes = new Map();
const variants = [];
const outputs = [];
const assetId = "polyhaven.realistic.moon-rock-01";
for (const [tier, colorEdge, dataEdge] of [
  ["mobile", 512, 256],
  ["standard", 1024, 512],
  ["hero", 2048, 512],
]) {
  views.splice(0, views.length, ...geometryViews);
  parts.splice(0, parts.length, ...geometryParts);
  length = geometryLength;
  const images = [];
  const dimensions = [];
  for (const [index, path] of sourcePaths.entries()) {
    const base = index === baseIndex;
    const edge = base ? colorEdge : dataEdge;
    const image = sharp(files[path], { limitInputPixels: 2048 ** 2 })
      .removeAlpha()
      .resize(edge, edge, { fit: "inside" });
    const encoded = await (
      base
        ? image.jpeg({
            quality: tier === "hero" ? 86 : 89,
            chromaSubsampling: "4:4:4",
            progressive: false,
          })
        : image.png({ compressionLevel: 9, adaptiveFiltering: true })
    ).toBuffer({ resolveWithObject: true });
    dimensions.push([encoded.info.width, encoded.info.height]);
    images.push({
      bufferView: append(encoded.data),
      mimeType: base ? "image/jpeg" : "image/png",
    });
  }
  const bytes = packCatalogGlb(
    {
      asset: { version: "2.0" },
      buffers: [{ byteLength: length }],
      bufferViews: views,
      accessors,
      meshes: [mesh],
      nodes: [{ ...selected, mesh: 0 }],
      scenes: [{ nodes: [0] }],
      scene: 0,
      materials: [material],
      textures: gltf.textures,
      samplers: gltf.samplers,
      images,
    },
    Buffer.concat(parts),
  );
  assert(
    bytes.byteLength <= MAX_CATALOG_DETAIL_ASSET_BYTES,
    `${tier} payload is ${bytes.byteLength} bytes`,
  );
  const inspection = await inspectCatalogGlb(bytes, { detailTier: tier });
  inspectionByTier.set(tier, inspection);
  hashes.set(tier, await catalogDetailGeometrySha256(bytes));
  const digest = sha(bytes);
  const variant = {
    tier,
    assetId: tier === "mobile" ? assetId : `${assetId}.${tier}`,
    sha256: digest,
    path: `/models/catalog/${digest}.glb`,
    sizeBytes: bytes.byteLength,
    decodedTextureBytes: inspection.detailTextureBytes,
  };
  variants.push(variant);
  outputs.push({ variant, bytes, dimensions });
}

const mobile = inspectionByTier.get("mobile");
for (const [tier, inspection] of inspectionByTier) {
  assert.equal(hashes.get(tier), hashes.get("mobile"));
  assert.deepEqual(inspection.bounds, mobile.bounds);
  assert.deepEqual(inspection.gltf, mobile.gltf);
}
const family = parseCatalogDetailFamily({
  schemaVersion: CATALOG_DETAIL_FAMILY,
  geometrySha256: hashes.get("mobile"),
  variants,
});
const sourceId = "poly-haven-moon-rock-01-detail";
const licenseFile =
  "assets/catalog/licenses/poly-haven-moon-rock-01-detail-LICENSE.txt";
const source = catalogSourceSchema.parse({
  sourceId,
  title: record.name,
  publisher: "Poly Haven",
  authorAttribution: Object.entries(record.authors)
    .map(([author, role]) => `${author} (${role})`)
    .join(", "),
  sourcePageUrl: record.sourcePageUrl,
  downloadUrl: record.upstreamFiles.url,
  license: {
    spdx: "CC0-1.0",
    name: "CC0 1.0 Universal",
    url: record.cc0LegalCodeUrl,
    textFile: licenseFile,
    textSha256: licenseSha256,
    storage: "gcs",
    commercialUse: true,
    redistribution: true,
    attributionRequired: false,
    attributionRecommended: true,
  },
  version: record.filesHash,
  downloadedAt: "2026-12-14",
  notes:
    "Pinned official 2K inputs. One native LOD0 mesh reused across exactly three catalog texture tiers.",
  archive: {
    fileName: basename(archivePath),
    sha256: archiveSha256,
    sizeBytes: archive.byteLength,
    storedInRepository: false,
    entryRoot: "source",
  },
});
const asset = catalogAssetSchema.parse({
  id: assetId,
  label: record.name,
  sourceId,
  format: "glb",
  storage: "gcs",
  path: variants[0].path,
  sizeBytes: variants[0].sizeBytes,
  sha256: variants[0].sha256,
  tags: ["rock", "lunar", "terrain", "textured", "realistic"],
  promptSummary:
    "Low flat lunar rock fragment with a granular photogrammetry surface and three pinned detail textures.",
  archiveEntry: gltfPath,
  sourceFiles,
  gltf: mobile.gltf,
  bounds: {
    ...mobile.bounds,
    origin:
      "Source Moon Rock 01 LOD0 pivot; exact same mesh in every texture tier.",
  },
  scale: {
    axis: "Y-up",
    units: "glTF source meters",
    sourceToRuntime: 1,
    normalization: "Identity; original source pivot and proportions",
  },
  collision: {
    recommended: "box",
    source: "Reviewed local bounds",
    embedded: false,
  },
  detailFamily: family,
});
const report = {
  asset,
  source,
  variants: outputs.map(({ variant, dimensions }) => ({
    ...variant,
    dimensions,
  })),
};
await mkdir(directory);
const modelDirectory = resolve(directory, "objects/catalog/v1/models/sha256");
const licenseDirectory = resolve(
  directory,
  "objects/catalog/v1/licenses/sha256",
);
await Promise.all([
  mkdir(modelDirectory, { recursive: true }),
  mkdir(licenseDirectory, { recursive: true }),
]);
for (const { variant, bytes } of outputs)
  await writeFile(resolve(modelDirectory, `${variant.sha256}.glb`), bytes);
await Promise.all([
  writeFile(
    resolve(licenseDirectory, `${licenseSha256}.txt`),
    files["LICENSE.txt"],
  ),
  writeFile(
    resolve(directory, "manifest-additions.json"),
    JSON.stringify({ assets: [asset], source }, null, 2) + "\n",
  ),
  writeFile(
    resolve(directory, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  ),
]);
console.log(JSON.stringify({ directory, variants: report.variants }));
