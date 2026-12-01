import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const MODEL_LIMIT = 2 * 1024 * 1024;
const LICENSE_LIMIT = 256 * 1024;
const STORE_BUCKET = /^gs:\/\/orbsie-assets-(dev|prod)$/;
const SHA256 = /^[a-f0-9]{64}$/;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

const [staging, bucket, ...options] = process.argv.slice(2);
if (
  !staging ||
  !STORE_BUCKET.test(bucket ?? "") ||
  (options.length && (options.length !== 1 || options[0] !== "--verify-only"))
)
  throw Error(
    "Run node scripts/publish-catalog-objects.mjs STAGED_DIRECTORY gs://orbsie-assets-dev|gs://orbsie-assets-prod [--verify-only].",
  );
const verifyOnly = options.includes("--verify-only");
const root = resolve(staging);
const { assets, source } = JSON.parse(
  await readFile(join(root, "manifest-additions.json"), "utf8"),
);
if (
  !Array.isArray(assets) ||
  !assets.length ||
  assets.length > 150 ||
  source?.license?.storage !== "gcs" ||
  source.license.spdx !== "CC0-1.0" ||
  source.license.redistribution !== true ||
  source.license.commercialUse !== true ||
  !SHA256.test(source.license.textSha256)
)
  throw Error("Expected a staged, redistributable GCS catalog pack.");

const objects = [
  ...assets.map((asset) => {
    if (
      asset.storage !== "gcs" ||
      !SHA256.test(asset.sha256) ||
      asset.path !== `/models/catalog/${asset.sha256}.glb` ||
      !Number.isSafeInteger(asset.sizeBytes) ||
      asset.sizeBytes < 1 ||
      asset.sizeBytes > MODEL_LIMIT
    )
      throw Error("A staged catalog model has invalid storage metadata.");
    return {
      key: `catalog/v1/models/sha256/${asset.sha256}.glb`,
      digest: asset.sha256,
      sizeBytes: asset.sizeBytes,
      limit: MODEL_LIMIT,
      contentType: "model/gltf-binary",
    };
  }),
  {
    key: `catalog/v1/licenses/sha256/${source.license.textSha256}.txt`,
    digest: source.license.textSha256,
    limit: LICENSE_LIMIT,
    contentType: "text/plain; charset=utf-8",
  },
];
if (new Set(objects.map(({ key }) => key)).size !== objects.length)
  throw Error("The staged catalog pack contains duplicate objects.");

function verifyBytes(object, bytes) {
  if (
    !bytes.length ||
    bytes.length > object.limit ||
    (object.sizeBytes !== undefined && bytes.length !== object.sizeBytes) ||
    digest(bytes) !== object.digest
  )
    throw Error(`Catalog object failed verification: ${object.key}`);
}

async function readStaged(object) {
  const path = join(root, "objects", object.key);
  const file = await stat(path);
  if (!file.isFile() || file.size < 1 || file.size > object.limit)
    throw Error(`Invalid staged object: ${object.key}`);
  const bytes = await readFile(path);
  verifyBytes(object, bytes);
  return bytes;
}

function gcloud(args, maxBuffer) {
  return new Promise((resolve, reject) => {
    execFile(
      "gcloud",
      ["--quiet", "storage", ...args],
      { encoding: "buffer", maxBuffer, timeout: 45_000 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}

// Validate the full staged cohort before issuing the first create-only request.
for (const object of objects) await readStaged(object);
async function publish(object, temporary) {
  const destination = `${bucket}/${object.key}`;
  let uploadError;
  if (!verifyOnly) {
    try {
      const uploadPath = join(temporary, object.digest);
      await writeFile(uploadPath, await readStaged(object), {
        flag: "wx",
        mode: 0o600,
      });
      await gcloud(
        [
          "cp",
          "--if-generation-match=0",
          `--content-type=${object.contentType}`,
          uploadPath,
          destination,
        ],
        256 * 1024,
      );
    } catch (error) {
      // A create-only collision is expected for a retried release. Read back
      // the exact digest regardless of the upload result.
      uploadError = error;
    }
  }
  try {
    verifyBytes(
      object,
      await gcloud(["cat", destination], object.limit + 64 * 1024),
    );
  } catch (error) {
    throw Error(`Could not verify ${object.key} in ${bucket}.`, {
      cause: uploadError ?? error,
    });
  }
}

const temporary = verifyOnly
  ? undefined
  : await mkdtemp(join(tmpdir(), "orbsie-catalog-upload-"));
try {
  for (let offset = 0; offset < objects.length; offset += 4) {
    const results = await Promise.allSettled(
      objects
        .slice(offset, offset + 4)
        .map((object) => publish(object, temporary)),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }
} finally {
  if (temporary) await rm(temporary, { recursive: true });
}
console.log(
  `Verified ${objects.length} immutable catalog objects in ${bucket}.`,
);
