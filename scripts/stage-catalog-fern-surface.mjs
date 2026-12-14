#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { inspectCatalogGlb } from "./lib/catalog-glb-inspection.mjs";
import { packCatalogSurfaceGlb } from "./lib/catalog-surface-glb.mjs";
import { CATALOG_SURFACE_PROFILE } from "../src/lib/catalog-material-profile.mjs";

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
const files = unzipSync(archive, {
  filter: ({ name }) => name === diffuseEntry || name === "LICENSE.txt",
});
const diffuse = files[diffuseEntry];
const license = files["LICENSE.txt"];
assert.equal(hash(license), licenseSha256);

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
const report = {
  label: "Fern 02 cutout rosette",
  derivative:
    "Six original three-segment frond cards using one crop of the pinned source diffuse and alpha maps.",
  source: {
    name: "Fern 02",
    sourcePageUrl: "https://polyhaven.com/a/fern_02",
    attribution:
      "Rico Cilliers (modeling) and Rob Tuytel (scanning), Poly Haven",
    license: "CC0-1.0",
    licenseSha256,
    archiveSha256,
    diffuseEntry,
    diffuseSha256: hash(diffuse),
    alphaSha256,
    crop,
  },
  sha256,
  sizeBytes: glb.byteLength,
  ...inspection,
};
await mkdir(directory);
await Promise.all([
  writeFile(resolve(directory, "fern-02-cutout.glb"), glb),
  writeFile(resolve(directory, "LICENSE.txt"), license),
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
  }),
);
