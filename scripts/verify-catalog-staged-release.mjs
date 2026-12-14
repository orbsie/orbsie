import { expandCatalogDetailAssets } from "../src/lib/catalog-detail-family.mjs";
import { catalogDetailGeometrySha256 } from "../src/lib/catalog-detail-geometry.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import {
  catalogAssetSchema,
  catalogSourceSchema,
} from "../src/lib/catalog-release-format.mjs";
import { inspectCatalogGlb } from "./lib/catalog-glb-inspection.mjs";

const roots = process.argv.slice(2).map((path) => resolve(path));
if (!roots.length || roots.length > 24)
  throw Error("Specify 1–24 staged catalog directories.");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ids = new Set();
const hashes = new Set();
const reports = [];
for (const root of roots) {
  const path = join(root, "manifest-additions.json");
  assert((await stat(path)).size <= 4 * 1024 * 1024, "Manifest too large");
  const pack = JSON.parse(await readFile(path, "utf8"));
  const source = catalogSourceSchema.parse(pack.source);
  const license = await readFile(
    join(
      root,
      "objects/catalog/v1/licenses/sha256",
      `${source.license.textSha256}.txt`,
    ),
  );
  assert(
    license.length > 0 && license.length <= 256 * 1024,
    "Invalid license bytes",
  );
  assert.equal(digest(license), source.license.textSha256);
  assert(pack.assets.length > 0 && pack.assets.length <= 150);
  for (const raw of pack.assets) {
    const asset = catalogAssetSchema.parse(raw);
    assert.equal(asset.sourceId, source.sourceId);
    assert(!ids.has(asset.id), `Repeated asset ID ${asset.id}`);
    assert(!hashes.has(asset.sha256), `Repeated GLB ${asset.id}`);
    ids.add(asset.id);
    hashes.add(asset.sha256);
    const physicalAssets = expandCatalogDetailAssets(asset);
    for (const physical of physicalAssets) {
      const variant = asset.detailFamily?.variants.find(
        ({ assetId }) => assetId === physical.id,
      );
      const modelPath = join(
        root,
        "objects/catalog/v1/models/sha256",
        `${physical.sha256}.glb`,
      );
      assert.equal((await stat(modelPath)).size, physical.sizeBytes);
      const bytes = await readFile(modelPath);
      assert.equal(digest(bytes), physical.sha256);
      if (asset.detailFamily)
        assert.equal(
          await catalogDetailGeometrySha256(bytes),
          asset.detailFamily.geometrySha256,
        );
      const measured = await inspectCatalogGlb(
        bytes,
        variant
          ? { detailTier: variant.tier }
          : asset.runtimeProfile
            ? {
                runtimeProfile: asset.runtimeProfile.schemaVersion,
                defaultClip: asset.runtimeProfile.defaultClip,
                editableNodeIndices: asset.runtimeProfile.parts?.map(({ id }) =>
                  Number(id.slice(5)),
                ),
                nodeIndices: asset.runtimeProfile.nodes?.map(({ id }) =>
                  Number(id.slice(5)),
                ),
              }
            : asset.materialProfile
              ? { materialProfile: asset.materialProfile.schemaVersion }
              : undefined,
      );
      if (variant)
        assert.equal(measured.detailTextureBytes, variant.decodedTextureBytes);
      assert.deepEqual(
        measured.gltf,
        asset.gltf,
        `GLB measurements differ: ${asset.id}`,
      );
      assert.deepEqual(
        measured.runtimeProfile,
        asset.runtimeProfile,
        `Runtime measurements differ: ${asset.id}`,
      );
      assert.deepEqual(
        measured.materialProfile,
        asset.materialProfile,
        `Material measurements differ: ${asset.id}`,
      );
      for (const key of ["min", "max", "size"])
        measured.bounds[key].forEach((value, axis) =>
          assert(
            Math.abs(value - asset.bounds[key][axis]) < 0.00001,
            `Bounds differ: ${asset.id}`,
          ),
        );
    }
    reports.push({
      id: asset.id,
      sha256: asset.sha256,
      sizeBytes: asset.sizeBytes,
      animated: Boolean(asset.runtimeProfile?.clips.length),
      ...(asset.detailFamily
        ? {
            detailVariants: asset.detailFamily.variants.map(
              ({ tier, sha256, sizeBytes }) => ({ tier, sha256, sizeBytes }),
            ),
          }
        : {}),
    });
  }
}
const report = {
  schemaVersion: "orbsie.catalog-stage-verification/v1",
  modelCount: reports.length,
  animationCount: reports.filter(({ animated }) => animated).length,
  licenseCount: roots.length,
  reports,
};
if (process.env.CATALOG_VERIFICATION_REPORT)
  await writeFile(
    process.env.CATALOG_VERIFICATION_REPORT,
    JSON.stringify(report, null, 2) + "\n",
    { flag: "wx" },
  );
console.log(
  JSON.stringify({
    modelCount: report.modelCount,
    animationCount: report.animationCount,
    licenseCount: report.licenseCount,
    verified: "hashes, licenses, dimensions, GLB metadata, clips and nodes",
  }),
);
