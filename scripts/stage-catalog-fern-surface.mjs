#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { unzipSync, zipSync } from "fflate";
import sharp from "sharp";
import { inspectCatalogGlb } from "./lib/catalog-glb-inspection.mjs";
import { packCatalogSurfaceGlb } from "./lib/catalog-surface-glb.mjs";
import { CATALOG_SURFACE_PROFILE } from "../src/lib/catalog-material-profile.mjs";
import {
  catalogAssetSchema,
  catalogSourceSchema,
} from "../src/lib/catalog-release-format.mjs";

const [archivePath, alphaPath, out] = process.argv.slice(2);
assert(
  archivePath && alphaPath && out,
  "Pass the pinned Fern 02 archive, alpha PNG, and a new output directory.",
);
const directory = resolve(out);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const [archive, alpha] = await Promise.all([
  readFile(archivePath),
  readFile(alphaPath),
]);
const archiveSha256 =
  "bb2817973d32553185264e75960af3be7efb310a41699961b60fca45f41fca1c";
const alphaSha256 =
  "ea3c64284c7ebdeedf484d2d816eae92825ec526140c3bb83859ddc7a64001f9";
const licenseSha256 =
  "a2010f343487d3f7618affe54f789f5487602331c0a8d03f49e9a7c547cf0499";
assert.equal(hash(archive), archiveSha256);
assert.equal(hash(alpha), alphaSha256);
const diffuseEntry = "source/textures/fern_02_diff_1k.jpg";
const alphaEntry = "source/textures/fern_02_alpha_1k.png";
const upstreamEntry = "upstream-provenance.json";
const files = unzipSync(archive, {
  filter: ({ name }) =>
    [diffuseEntry, upstreamEntry, "LICENSE.txt"].includes(name),
});
const diffuse = files[diffuseEntry];
const license = files["LICENSE.txt"];
assert.equal(hash(license), licenseSha256);
const upstream = JSON.parse(Buffer.from(files[upstreamEntry]).toString("utf8"));
assert.equal(upstream.assetId, "fern_02");
assert.equal(
  hash(diffuse),
  "a828a6e7b4c01c826911e2eac4b3afc7457dab7b3b392a31c681ed88b7d50029",
);
const alphaProvenance = {
  assetId: "fern_02",
  filesApiUrl: "https://api.polyhaven.com/files/fern_02",
  filesApiSha256:
    "a3e43a1dad9a175defdc5816daed6ab1192d4dcd4c8f8a5becd44e63616ba0b3",
  url: "https://dl.polyhaven.org/file/ph-assets/Models/png/1k/fern_02/fern_02_alpha_1k.png",
  md5: "1421e5e36946c23a7ddcc907de89025c",
  sizeBytes: 114589,
  sha256: alphaSha256,
};
assert.equal(alpha.byteLength, alphaProvenance.sizeBytes);
assert.equal(
  createHash("md5").update(alpha).digest("hex"),
  alphaProvenance.md5,
);

// Use a whole narrow frond from the original photo atlas. Keep the matching
// source crop for both RGB and alpha. The mesh below is an authored LOD.
const crop = { left: 74, top: 94, width: 178, height: 895 };
const width = 28;
const height = 128;
const alphaPixels = await sharp(alpha)
  .extract(crop)
  .resize(width, height, { fit: "fill" })
  .greyscale()
  .raw()
  .toBuffer();
const basePng = await sharp(diffuse)
  .extract(crop)
  .resize(width, height, { fit: "fill" })
  .joinChannel(alphaPixels, { raw: { width, height, channels: 1 } })
  .png()
  .toBuffer();

const position = [];
const uv = [];
const frondAngles = [0.15, 1.14, 2.44, 3.42, 4.61, 5.44];
for (const [index, angle] of frondAngles.entries()) {
  const length = [0.93, 0.8, 1.02, 0.88, 0.99, 0.85][index];
  const tilt = [0.82, 0.62, 0.9, 0.68, 0.83, 0.72][index];
  const side = (length * crop.width) / crop.height / 2;
  const point = (t, sign) => {
    const radial = length * t * tilt;
    const y = 0.02 + length * (0.84 * t - 0.49 * t * t);
    return [
      Math.cos(angle) * radial - Math.sin(angle) * sign * side,
      y + sign * side * (0.25 - 0.18 * t),
      Math.sin(angle) * radial + Math.cos(angle) * sign * side,
    ];
  };
  for (let segment = 0; segment < 3; segment++) {
    const low = segment / 3;
    const high = (segment + 1) / 3;
    const corners = [
      [low, -1],
      [low, 1],
      [high, 1],
      [low, -1],
      [high, 1],
      [high, -1],
    ];
    for (const [t, sign] of corners) {
      position.push(...point(t, sign));
      uv.push((sign + 1) / 2, 1 - t);
    }
  }
}

const glb = packCatalogSurfaceGlb({
  position: new Float32Array(position),
  uv: new Float32Array(uv),
  basePng,
  alphaCutoff: 0.42,
  materialName: "Fern 02 rosette cutout",
  doubleSided: true,
});
const inspection = await inspectCatalogGlb(glb, {
  materialProfile: CATALOG_SURFACE_PROFILE,
});
const sha256 = hash(glb);
assert.equal(
  sha256,
  "55d2c88173a5b2eba37d639a8f11b7a998185356aa8f3e3a3c38503c02141aca",
  "The generated GLB must match the reviewed derivative.",
);
assert.equal(inspection.gltf.triangles, 36);
const attribution =
  "Rico Cilliers (modeling) and Rob Tuytel (scanning), Poly Haven";
const derivative =
  "Six authored three-segment frond cards using one crop of the pinned source diffuse and alpha maps.";
const alphaRecordEntry = "source/alpha-provenance.json";
const originalArchiveEntry = "source/poly-haven-fern-02-original.zip";
const originalRecordEntry = "source/original-provenance.json";
const alphaRecord = new TextEncoder().encode(
  JSON.stringify(alphaProvenance, null, 2) + "\n",
);
const inputs = {
  [diffuseEntry]: diffuse,
  [alphaEntry]: alpha,
  [originalRecordEntry]: files[upstreamEntry],
  [alphaRecordEntry]: alphaRecord,
  [originalArchiveEntry]: archive,
};
const sourceFiles = Object.entries(inputs).map(([path, bytes]) => ({
  path,
  sizeBytes: bytes.byteLength,
  sha256: hash(bytes),
}));
// A deterministic archive keeps both official deliveries and their metadata
// together. The original delivery archive is also retained byte for byte.
const sourceArchive = zipSync(
  { ...inputs, "LICENSE.txt": license },
  { mtime: new Date(1980, 0, 1), level: 0 },
);
const sourceArchiveName = "fern-02-cutout-inputs-v1.zip";
const sourceId = "poly-haven-fern-02-cutout-v1";
const licenseFile =
  "assets/catalog/licenses/poly-haven-fern-02-cutout-v1-LICENSE.txt";
const source = catalogSourceSchema.parse({
  sourceId,
  title: "Poly Haven Fern 02 cutout source inputs",
  publisher: "Poly Haven",
  authorAttribution: attribution,
  sourcePageUrl: upstream.sourcePageUrl,
  downloadUrl: upstream.upstreamFiles.url,
  version: `Cutout v1 from Poly Haven 1K glTF files ${upstream.filesHash} and separate 1K alpha`,
  downloadedAt: "2026-12-14",
  license: {
    spdx: "CC0-1.0",
    name: "CC0 1.0 Universal",
    url: upstream.cc0LegalCodeUrl,
    textFile: licenseFile,
    textSha256: licenseSha256,
    storage: "gcs",
    commercialUse: true,
    redistribution: true,
    attributionRequired: false,
    attributionRecommended: true,
  },
  archive: {
    fileName: sourceArchiveName,
    sha256: hash(sourceArchive),
    sizeBytes: sourceArchive.byteLength,
    storedInRepository: false,
    entryRoot: "source",
  },
  notes: `${derivative} Original source archive SHA-256 ${archiveSha256}. Official alpha SHA-256 ${alphaSha256}.`,
});
const asset = catalogAssetSchema.parse({
  id: "polyhaven.realistic.fern-02-cutout",
  label: "Fern 02 cutout rosette",
  sourceId,
  format: "glb",
  storage: "gcs",
  path: `/models/catalog/${sha256}.glb`,
  sizeBytes: glb.byteLength,
  sha256,
  tags: ["fern", "foliage", "forest", "garden plant", "cutout", "realistic"],
  promptSummary:
    "Photographic fern fronds arranged as six low-poly cutout cards for garden and forest dressing.",
  archiveEntry: diffuseEntry,
  sourceFiles,
  gltf: inspection.gltf,
  bounds: {
    ...inspection.bounds,
    origin: "Authored rosette center at the base of the frond cards.",
  },
  scale: {
    axis: "Y-up",
    units: "glTF source meters",
    sourceToRuntime: 1,
    normalization: "Keep the authored card geometry and base pivot.",
  },
  collision: {
    recommended: "visual-only",
    source: "Authored cutout foliage",
    embedded: false,
  },
  materialProfile: inspection.materialProfile,
});
const report = {
  label: asset.label,
  derivative,
  source: {
    name: "Fern 02",
    sourcePageUrl: source.sourcePageUrl,
    attribution,
    license: source.license.spdx,
    licenseSha256,
    archiveSha256,
    diffuseEntry,
    diffuseSha256: hash(diffuse),
    alphaSha256,
    alphaProvenance,
    crop,
    inputArchive: source.archive,
  },
  sha256,
  sizeBytes: glb.byteLength,
  ...inspection,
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
await Promise.all([
  writeFile(resolve(directory, "fern-02-cutout.glb"), glb),
  writeFile(resolve(directory, "LICENSE.txt"), license),
  writeFile(resolve(directory, sourceArchiveName), sourceArchive),
  writeFile(resolve(modelDirectory, `${sha256}.glb`), glb),
  writeFile(resolve(licenseDirectory, `${licenseSha256}.txt`), license),
  writeFile(
    resolve(directory, "manifest-additions.json"),
    JSON.stringify({ source, assets: [asset] }, null, 2) + "\n",
  ),
  writeFile(
    resolve(directory, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  ),
]);
console.log(
  JSON.stringify({
    directory,
    sha256,
    sizeBytes: glb.byteLength,
    profile: inspection.materialProfile,
    sourceArchiveSha256: source.archive.sha256,
  }),
);
