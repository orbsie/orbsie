import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { transformedCatalogSourceBounds } from "./lib/catalog-source-bounds.mjs";

const root = resolve(new URL("..", import.meta.url).pathname);
const manifestPath = resolve(root, "assets/catalog/manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const objectRoot = process.env.ORBSIE_CATALOG_OBJECTS_DIR
  ? resolve(process.env.ORBSIE_CATALOG_OBJECTS_DIR)
  : undefined;

const fail = (message) => {
  throw new Error(`[catalog] ${message}`);
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const within = (candidate, parent) =>
  candidate === parent || candidate.startsWith(`${parent}${sep}`);

if (manifest.schemaVersion !== "orbsie.asset-catalog/v1")
  fail(`unsupported schema ${manifest.schemaVersion}`);
if (!Array.isArray(manifest.sources) || manifest.sources.length === 0)
  fail("no verified sources");
if (!Array.isArray(manifest.assets) || manifest.assets.length === 0)
  fail("no catalog assets");

const ids = new Set();
let totalBytes = 0;
let boundsAudited = 0;
let externalCount = 0;
const boundsTolerance = 1e-5;
for (const asset of manifest.assets) {
  if (ids.has(asset.id)) fail(`duplicate asset id ${asset.id}`);
  ids.add(asset.id);
  if (!asset.path?.startsWith("/models/"))
    fail(`unsafe public path ${asset.path}`);
  if (/^https?:/i.test(asset.path)) fail(`remote asset path ${asset.path}`);
  const cloud = asset.storage === "gcs";
  let path;
  if (cloud) {
    if (
      !/^[a-f0-9]{64}$/.test(asset.sha256) ||
      asset.path !== `/models/catalog/${asset.sha256}.glb` ||
      !Number.isSafeInteger(asset.sizeBytes) ||
      asset.sizeBytes < 1 ||
      asset.sizeBytes > 2 * 1024 * 1024
    )
      fail(`${asset.id} has an invalid cloud storage record`);
    externalCount += 1;
    if (!objectRoot) continue;
    path = resolve(
      objectRoot,
      "catalog/v1/models/sha256",
      `${asset.sha256}.glb`,
    );
  } else {
    if (
      asset.storage !== undefined ||
      asset.path.startsWith("/models/catalog/")
    )
      fail(`${asset.id} has an invalid storage record`);
    path = resolve(root, "public", `.${asset.path}`);
    if (!within(path, resolve(root, "public")))
      fail(`path escapes public: ${asset.path}`);
  }
  const bytes = await readFile(path);
  const metadata = await stat(path);
  if (metadata.size !== asset.sizeBytes)
    fail(`${asset.id} size ${metadata.size} != ${asset.sizeBytes}`);
  if (sha256(bytes) !== asset.sha256) fail(`${asset.id} SHA-256 mismatch`);
  if (bytes.subarray(0, 4).toString("ascii") !== "glTF")
    fail(`${asset.id} is not a GLB file`);
  if (bytes.readUInt32LE(4) !== 2) fail(`${asset.id} is not glTF 2.0`);
  if (bytes.readUInt32LE(8) !== bytes.length)
    fail(`${asset.id} GLB length header mismatch`);

  const jsonLength = bytes.readUInt32LE(12);
  const jsonType = bytes.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) fail(`${asset.id} has no JSON GLB chunk`);
  const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString("utf8"));
  if (gltf.asset?.version !== "2.0") fail(`${asset.id} JSON is not glTF 2.0`);
  if ((gltf.images?.length ?? 0) !== (asset.gltf.textureCount ?? 0))
    fail(`${asset.id} texture metadata mismatch`);
  if ((gltf.meshes?.length ?? 0) !== asset.gltf.meshes)
    fail(`${asset.id} mesh metadata mismatch`);
  const source = await transformedCatalogSourceBounds(bytes, asset.path);
  for (const axis of [0, 1, 2]) {
    if (
      !Number.isFinite(asset.bounds?.min?.[axis]) ||
      !Number.isFinite(asset.bounds?.max?.[axis]) ||
      !Number.isFinite(asset.bounds?.size?.[axis])
    )
      fail(`${asset.id} has invalid bounds metadata`);
    if (
      Math.abs(source.bounds.min[axis] - asset.bounds.min[axis]) >
        boundsTolerance ||
      Math.abs(source.bounds.max[axis] - asset.bounds.max[axis]) >
        boundsTolerance
    )
      fail(
        `${asset.id} bounds metadata does not match transformed active source geometry on axis ${axis}`,
      );
    const expectedSize = asset.bounds.max[axis] - asset.bounds.min[axis];
    if (Math.abs(expectedSize - asset.bounds.size[axis]) > boundsTolerance)
      fail(`${asset.id} bounds size does not match its min/max metadata`);
  }
  if (typeof asset.bounds.origin !== "string" || !asset.bounds.origin.trim())
    fail(`${asset.id} bounds origin note is missing`);
  boundsAudited += 1;
  if (!cloud) totalBytes += metadata.size;
}

for (const source of manifest.sources) {
  if (
    !/^https:\/\//.test(source.sourcePageUrl) ||
    !/^https:\/\//.test(source.downloadUrl)
  )
    fail(`${source.sourceId} must use HTTPS provenance URLs`);
  const licensePath = resolve(root, source.license.textFile);
  if (!within(licensePath, resolve(root, "assets/catalog")))
    fail(`${source.sourceId} license path escapes catalog`);
  const license = await readFile(licensePath);
  if (sha256(license) !== source.license.textSha256)
    fail(`${source.sourceId} license SHA-256 mismatch`);
  if (source.license.storage === "gcs" && objectRoot) {
    const storedLicense = await readFile(
      resolve(
        objectRoot,
        "catalog/v1/licenses/sha256",
        `${source.license.textSha256}.txt`,
      ),
    );
    if (!license.equals(storedLicense))
      fail(`${source.sourceId} staged license bytes mismatch`);
  }
  if (
    source.license.commercialUse !== true ||
    source.license.redistribution !== true
  )
    fail(`${source.sourceId} is not marked commercially redistributable`);
}

const budget = manifest.policy?.maxCheckedInBytes;
if (Number.isFinite(budget) && totalBytes > budget)
  fail(`model bytes ${totalBytes} exceed budget ${budget}`);

console.log(
  `Catalog OK: ${manifest.assets.length} GLBs (${externalCount} stored in GCS), ${totalBytes} checked-in bytes, ${manifest.sources.length} verified source(s), ${boundsAudited} transformed bounds audited.`,
);
if (externalCount && !objectRoot)
  console.log(
    "Set ORBSIE_CATALOG_OBJECTS_DIR to audit staged GCS model bytes.",
  );
