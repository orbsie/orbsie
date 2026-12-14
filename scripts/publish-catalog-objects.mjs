import { catalogAssetSchema } from "../src/lib/catalog-release-format.mjs";
import { expandCatalogDetailAssets } from "../src/lib/catalog-detail-family.mjs";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const MODEL_LIMIT = 2 * 1024 * 1024;
const LICENSE_LIMIT = 256 * 1024;
const STORE_BUCKET = /^gs:\/\/orbsie-assets-(dev|prod)$/;
const SHA256 = /^[a-f0-9]{64}$/;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

const [staging, bucket, ...options] = process.argv.slice(2);
const verifyOnly = options.includes("--verify-only");
const moreStages = options.filter((option) => option !== "--verify-only");
if (
  !staging ||
  !STORE_BUCKET.test(bucket ?? "") ||
  moreStages.length >= 24 ||
  moreStages.some((option) => option.startsWith("--")) ||
  options.length - moreStages.length > 1
)
  throw Error(
    "Run node scripts/publish-catalog-objects.mjs STAGED_DIRECTORY gs://orbsie-assets-dev|gs://orbsie-assets-prod [--verify-only] [MORE_STAGED_DIRECTORIES...].",
  );
const roots = [staging, ...moreStages].map((stage) => resolve(stage));
if (new Set(roots).size !== roots.length)
  throw Error("Each staged catalog directory must be unique.");

async function objectsForStage(root) {
  const manifest = join(root, "manifest-additions.json");
  const file = await stat(manifest);
  if (!file.isFile() || file.size < 1 || file.size > 4 * 1024 * 1024)
    throw Error("Staged catalog manifest is missing or too large.");
  const { assets, source } = JSON.parse(await readFile(manifest, "utf8"));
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
    ...assets
      .map((asset) => catalogAssetSchema.parse(asset))
      .flatMap(expandCatalogDetailAssets)
      .map((asset) => {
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
          root,
          key: `catalog/v1/models/sha256/${asset.sha256}.glb`,
          digest: asset.sha256,
          sizeBytes: asset.sizeBytes,
          limit: MODEL_LIMIT,
          contentType: "model/gltf-binary",
        };
      }),
    {
      root,
      key: `catalog/v1/licenses/sha256/${source.license.textSha256}.txt`,
      digest: source.license.textSha256,
      limit: LICENSE_LIMIT,
      contentType: "text/plain; charset=utf-8",
    },
  ];
  if (new Set(objects.map(({ key }) => key)).size !== objects.length)
    throw Error("The staged catalog pack contains duplicate objects.");
  return objects;
}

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
  const path = join(object.root, "objects", object.key);
  const file = await stat(path);
  if (!file.isFile() || file.size < 1 || file.size > object.limit)
    throw Error(`Invalid staged object: ${object.key}`);
  const bytes = await readFile(path);
  verifyBytes(object, bytes);
  return bytes;
}

function gcloudOnce(args, maxBuffer) {
  return new Promise((resolve, reject) => {
    execFile(
      "gcloud",
      ["--quiet", "storage", ...args],
      { encoding: "buffer", maxBuffer, timeout: 45_000 },
      (error, stdout, stderr) => {
        if (error) {
          error.stderr = String(stderr ?? "");
          reject(error);
        } else resolve(stdout);
      },
    );
  });
}

// Reads and create-only immutable writes may retry transient transport failures.
// A retry cannot overwrite an object; every result is verified by exact hash.
// Digest mismatches are never retried or accepted.
async function gcloud(args, maxBuffer) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await gcloudOnce(args, maxBuffer);
    } catch (error) {
      const transient =
        (error.killed === true && error.signal === "SIGTERM") ||
        /\b(?:408|429|500|502|503|504)\b|timed? out|ECONNRESET|EAI_AGAIN|temporarily|service unavailable/i.test(
          `${error.message} ${error.stderr}`,
        );
      const safeRetry =
        args[0] === "cat" ||
        (args[0] === "cp" && args.includes("--if-generation-match=0"));
      if (!safeRetry || !transient || attempt >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
    }
  }
}

// Validate each staged copy before using a single remote object for matching digests.
const uniqueObjects = new Map();
for (const root of roots) {
  for (const object of await objectsForStage(root)) {
    await readStaged(object);
    const previous = uniqueObjects.get(object.key);
    if (previous && previous.sizeBytes !== object.sizeBytes)
      throw Error(`Conflicting staged sizes for ${object.key}.`);
    if (!previous) uniqueObjects.set(object.key, object);
  }
}
const objects = [...uniqueObjects.values()];
async function publish(object, temporary) {
  const destination = `${bucket}/${object.key}`;
  let uploadError;
  if (!verifyOnly) {
    try {
      const uploadPath = join(temporary, basename(object.key));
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
