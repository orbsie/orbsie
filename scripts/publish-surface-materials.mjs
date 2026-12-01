import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { resolve, join } from "node:path";
import { promisify } from "node:util";
import { inflateSync } from "node:zlib";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const MAX_MATERIALS = 1_000;
const CONCURRENCY = 12;
const exec = promisify(execFile);
const [bucket, root, manifestLocation, ...options] = process.argv.slice(2);
if (
  !/^gs:\/\/orbsie-assets-(dev|prod)$/.test(bucket ?? "") ||
  !root ||
  !manifestLocation ||
  options.length > 1 ||
  options.some(
    (option) => !["--verify-only", "--validate-only"].includes(option),
  )
)
  throw Error(
    "Run node scripts/publish-surface-materials.mjs gs://orbsie-assets-dev|gs://orbsie-assets-prod STAGED_DIRECTORY MATERIAL_MANIFEST [--verify-only|--validate-only].",
  );
const verifyOnly = options[0] === "--verify-only";
const validateOnly = options[0] === "--validate-only";
const manifestPath = resolve(manifestLocation);
const manifestInfo = await stat(manifestPath);
if (
  !manifestInfo.isFile() ||
  !manifestInfo.size ||
  manifestInfo.size > MAX_MANIFEST_BYTES
)
  throw Error("The material manifest is missing or too large.");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
if (
  manifest.version !== 1 ||
  !Array.isArray(manifest.materials) ||
  manifest.materials.length > MAX_MATERIALS
)
  throw Error("The material manifest has an unsupported version or size.");
const records = manifest.materials.filter((entry) => entry?.storage === "gcs");
const hashes = new Set();
const ids = new Set();
for (const material of records) {
  if (
    typeof material.id !== "string" ||
    material.id.length > 64 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(material.id) ||
    typeof material.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(material.sha256) ||
    !Number.isSafeInteger(material.bytes) ||
    material.bytes < 1 ||
    material.bytes > MAX_BYTES ||
    ![64, 128, 256, 512].includes(material.size) ||
    ids.has(material.id) ||
    hashes.has(material.sha256)
  )
    throw Error("A staged material has invalid or duplicate storage metadata.");
  ids.add(material.id);
  hashes.add(material.sha256);
}
if (!records.length) throw Error("No cloud materials are staged.");

function verify(material, bytes) {
  if (
    bytes.byteLength !== material.bytes ||
    createHash("sha256").update(bytes).digest("hex") !== material.sha256
  )
    throw Error(`Material failed integrity verification: ${material.id}`);

  const stride = material.size ** 2 * 4;
  const pixels = inflateSync(bytes, { maxOutputLength: 3 * stride });
  if (pixels.length !== 3 * stride)
    throw Error(`Material is missing a packed map: ${material.id}`);
  for (let offset = 0; offset < stride; offset += 4) {
    if (
      pixels[offset + 3] !== 255 ||
      pixels[stride + offset + 3] !== 255 ||
      pixels[2 * stride + offset + 3] !== 255 ||
      pixels[stride + offset + 2] < 128
    )
      throw Error(`Material has invalid packed map channels: ${material.id}`);
  }
}

async function loadLocalPackage(material) {
  const file = join(resolve(root), `${material.sha256}.pbr`);
  const info = await stat(file);
  if (!info.isFile() || info.size !== material.bytes)
    throw Error(`Invalid staged material: ${material.id}`);
  const bytes = await readFile(file);
  verify(material, bytes);
  return bytes;
}

async function forEachBatch(operation) {
  for (let offset = 0; offset < records.length; offset += CONCURRENCY) {
    const results = await Promise.allSettled(
      records.slice(offset, offset + CONCURRENCY).map(operation),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }
}

if (!verifyOnly) {
  // Validate every local package before starting any storage mutation, then
  // recheck the bytes used for an upload in case the staging copy changed.
  await forEachBatch(loadLocalPackage);
}
if (validateOnly) {
  console.log(`Validated ${records.length} staged surface packages.`);
} else {
  const { stdout } = await exec(
    "gcloud",
    ["--quiet", "--project=orbsie", "auth", "print-access-token"],
    {
      encoding: "utf8",
      maxBuffer: 8_192,
      timeout: 20_000,
    },
  ).catch(() => {
    throw Error("Could not authenticate the surface library publisher.");
  });
  const token = stdout.trim();
  if (!token || /\s/.test(token))
    throw Error("Could not authenticate the surface library publisher.");
  const base = "https://storage.googleapis.com";
  const bucketName = bucket.slice("gs://".length);

  async function request(url, init, material, operation) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const reply = await fetch(url, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(25_000),
        headers: { ...init.headers, Authorization: `Bearer ${token}` },
      }).catch(() => undefined);
      if (reply && reply.status !== 429 && reply.status < 500) return reply;
      await reply?.body?.cancel();
      if (attempt < 2) await wait(300 * 2 ** attempt);
    }
    throw Error(
      `Storage ${operation} unavailable for material: ${material.id}`,
    );
  }

  let verified = 0;
  await forEachBatch(async (material) => {
    const name = `catalog/v1/materials/sha256/${material.sha256}.pbr`;
    if (!verifyOnly) {
      const upload = new URL(`/upload/storage/v1/b/${bucketName}/o`, base);
      upload.search = new URLSearchParams({
        uploadType: "media",
        name,
        ifGenerationMatch: "0",
      });
      const reply = await request(
        upload,
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: await loadLocalPackage(material),
        },
        material,
        "upload",
      );
      await reply.body?.cancel();
      if (!reply.ok && reply.status !== 412)
        throw Error(
          `Storage rejected material upload (${reply.status}): ${material.id}`,
        );
    }

    const read = new URL(
      `/download/storage/v1/b/${bucketName}/o/${encodeURIComponent(name)}?alt=media`,
      base,
    );
    const reply = await request(read, { method: "GET" }, material, "readback");
    if (
      !reply.ok ||
      reply.headers.get("content-length") !== String(material.bytes)
    ) {
      await reply.body?.cancel();
      throw Error(
        `Could not verify the immutable material in storage (${reply.status}): ${material.id}`,
      );
    }
    verify(material, Buffer.from(await reply.arrayBuffer()));
    if (++verified % 120 === 0)
      console.log(`Verified ${verified} / ${records.length} packages.`);
  });
  console.log(
    `Verified ${records.length} immutable original surface packages in ${bucket}.`,
  );
}
