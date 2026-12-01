import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { promisify } from "node:util";
import { inflateSync } from "node:zlib";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const MAX_MATERIALS = 1_000;
const CONCURRENCY = 6;
const exec = promisify(execFile);
const [bucket, root, manifestLocation, ...options] = process.argv.slice(2);
if (
  !/^gs:\/\/orbsie-assets-(dev|prod)$/.test(bucket ?? "") ||
  !root ||
  !manifestLocation ||
  options.length > 1 ||
  options.some((option) => option !== "--verify-only")
)
  throw Error(
    "Run node scripts/publish-surface-materials.mjs gs://orbsie-assets-dev|gs://orbsie-assets-prod STAGED_DIRECTORY MATERIAL_MANIFEST [--verify-only].",
  );
const verifyOnly = options[0] === "--verify-only";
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

async function gcloud(...args) {
  const { stdout } = await exec(
    "gcloud",
    ["--quiet", "--project=orbsie", "storage", ...args],
    {
      encoding: "buffer",
      maxBuffer: MAX_BYTES + 64 * 1024,
      timeout: 45_000,
    },
  );
  return stdout;
}

async function localPackage(material, temporary) {
  const name = `${material.sha256}.pbr`;
  const file = join(resolve(root), name);
  const info = await stat(file);
  if (!info.isFile() || info.size !== material.bytes)
    throw Error(`Invalid staged material: ${material.id}`);
  const bytes = await readFile(file);
  verify(material, bytes);
  const upload = join(temporary, name);
  await writeFile(upload, bytes, { flag: "wx", mode: 0o600 });
  return upload;
}

async function verifyRemote(material, localFile) {
  const remote = `${bucket}/catalog/v1/materials/sha256/${material.sha256}.pbr`;
  if (!verifyOnly) {
    try {
      await gcloud(
        "cp",
        "--if-generation-match=0",
        "--content-type=application/octet-stream",
        localFile,
        remote,
      );
    } catch {
      // A retry may find a previously created immutable object. Its exact
      // contents below decide whether this release can use it.
    }
  }
  try {
    verify(material, await gcloud("cat", remote));
  } catch {
    throw Error(
      `Could not verify the immutable material in storage: ${material.id}`,
    );
  }
}

const temporary = verifyOnly
  ? undefined
  : await mkdtemp(join(tmpdir(), "orbsie-material-upload-"));
try {
  for (let offset = 0; offset < records.length; offset += CONCURRENCY) {
    const results = await Promise.allSettled(
      records
        .slice(offset, offset + CONCURRENCY)
        .map(async (material) =>
          verifyRemote(
            material,
            verifyOnly ? undefined : await localPackage(material, temporary),
          ),
        ),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }
} finally {
  if (temporary) await rm(temporary, { recursive: true });
}
console.log(
  `Verified ${records.length} immutable original surface packages in ${bucket}.`,
);
