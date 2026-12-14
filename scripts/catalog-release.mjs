import { expandCatalogDetailAssets } from "../src/lib/catalog-detail-family.mjs";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import {
  catalogAssetSchema,
  catalogPointerSchema,
  catalogSnapshotSchema,
  catalogSourceSchema,
  catalogVersionSchema,
} from "../src/lib/catalog-release-format.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(SCRIPT_PATH), "..");
const BASE_MANIFEST_PATH = join(REPO_ROOT, "assets/catalog/manifest.json");
const PUBLISHER_PATH = join(REPO_ROOT, "scripts/publish-catalog-objects.mjs");
const STORE_BUCKET = /^gs:\/\/orbsie-assets-(dev|prod)$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_SNAPSHOT_BYTES = 48 * 1024 * 1024;
const MAX_POINTER_BYTES = 4096;
const RELEASE_PREFIX = "catalog/v1/releases";
const POINTER_KEY = `${RELEASE_PREFIX}/current.json`;
const RETRIES = 3;

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function fail(message, options) {
  throw new Error(message, options);
}

function exactKeys(value, required, optional = []) {
  if (!isRecord(value)) return false;
  const allowed = new Set([...required, ...optional]);
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => allowed.has(key))
  );
}

function validSha(value) {
  return typeof value === "string" && SHA256.test(value);
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function validateWith(schema, value, label) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "record"}: ${issue.message}`)
      .join("; ");
    fail(`${label} failed catalog schema validation: ${detail}`);
  }
  return parsed.data;
}

function baseIndexes(baseManifest) {
  if (
    !isRecord(baseManifest) ||
    baseManifest.schemaVersion !== "orbsie.asset-catalog/v1" ||
    !Array.isArray(baseManifest.assets) ||
    !Array.isArray(baseManifest.sources)
  )
    fail("The checked-in base catalog manifest is invalid.");
  return {
    assets: new Map(
      baseManifest.assets
        .flatMap(expandCatalogDetailAssets)
        .map((asset) => [asset.id, asset]),
    ),
    assetPaths: new Map(
      baseManifest.assets
        .flatMap(expandCatalogDetailAssets)
        .map((asset) => [asset.path, asset]),
    ),
    sources: new Map(
      baseManifest.sources.map((source) => [source.sourceId, source]),
    ),
    licensePaths: new Map(
      baseManifest.sources.map((source) => [source.license.textFile, source]),
    ),
  };
}

function validateSnapshot(snapshot, baseManifest, expectedSha) {
  validateWith(catalogSnapshotSchema, snapshot, "Catalog release snapshot");

  const {
    assets: baseAssets,
    assetPaths: baseAssetPaths,
    sources: baseSources,
    licensePaths: baseLicensePaths,
  } = baseIndexes(baseManifest);
  const assetIds = new Set(snapshot.assets.map(({ id }) => id));
  if (assetIds.size !== snapshot.assets.length)
    fail("Duplicate canonical catalog IDs.");
  const physicalIds = new Set();
  const paths = new Set();
  for (const asset of snapshot.assets.flatMap(expandCatalogDetailAssets)) {
    if (physicalIds.has(asset.id) || paths.has(asset.path))
      fail(
        `Catalog release snapshot contains duplicate asset identity ${asset.id}.`,
      );
    if (baseAssets.has(asset.id))
      fail(`Catalog release snapshot cannot duplicate base asset ${asset.id}.`);
    if (baseAssetPaths.has(asset.path))
      fail(
        `Catalog release asset path ${asset.path} is already occupied by a base asset.`,
      );
    physicalIds.add(asset.id);
    paths.add(asset.path);
  }

  const sourceIds = new Set();
  const licensePaths = new Map();
  for (const source of snapshot.sources) {
    if (sourceIds.has(source.sourceId))
      fail(
        `Catalog release snapshot contains duplicate source identity ${source.sourceId}.`,
      );
    sourceIds.add(source.sourceId);
    const baseSource = baseSources.get(source.sourceId);
    if (baseSource && !sameJson(source, baseSource))
      fail(
        `Catalog release source ${source.sourceId} conflicts with the checked-in base catalog.`,
      );
    const baseLicense = baseLicensePaths.get(source.license.textFile);
    if (baseLicense && baseLicense.sourceId !== source.sourceId)
      fail(
        `Catalog release license path ${source.license.textFile} is already assigned to ${baseLicense.sourceId}.`,
      );
    if (licensePaths.has(source.license.textFile))
      fail(
        `Catalog release sources contain duplicate license path ${source.license.textFile}.`,
      );
    licensePaths.set(source.license.textFile, source.sourceId);
  }

  const allSourceIds = new Set([...baseSources.keys(), ...sourceIds]);
  for (const asset of snapshot.assets) {
    if (!allSourceIds.has(asset.sourceId))
      fail(
        `Catalog release asset ${asset.id} refers to unknown source ${asset.sourceId}.`,
      );
  }

  const searchIds = new Set();
  for (const id of snapshot.searchIds) {
    if (searchIds.has(id))
      fail("Catalog release snapshot contains duplicate search IDs.");
    if (!assetIds.has(id))
      fail(`Catalog release search ID ${id} has no dynamic asset record.`);
    searchIds.add(id);
  }

  if (expectedSha && digest(expectedSha.bytes) !== expectedSha.sha)
    fail("Catalog release snapshot bytes do not match their SHA-256 identity.");
}

function validateStagedPack(pack, baseManifest) {
  if (
    !exactKeys(pack, ["assets", "source"]) ||
    !Array.isArray(pack.assets) ||
    pack.assets.length < 1 ||
    pack.assets.length > 150
  )
    fail("Expected a staged catalog pack with assets and one source record.");
  validateWith(catalogSourceSchema, pack.source, "Staged catalog source");

  const {
    assets: baseAssets,
    assetPaths: baseAssetPaths,
    sources: baseSources,
    licensePaths: baseLicensePaths,
  } = baseIndexes(baseManifest);
  const stagedIds = new Set();
  const stagedPaths = new Set();
  for (const asset of pack.assets)
    validateWith(catalogAssetSchema, asset, "Staged catalog asset");
  for (const asset of pack.assets.flatMap(expandCatalogDetailAssets)) {
    if (stagedIds.has(asset.id) || stagedPaths.has(asset.path))
      fail(
        `Staged catalog pack contains duplicate asset identity ${asset.id}.`,
      );
    stagedIds.add(asset.id);
    stagedPaths.add(asset.path);
    if (baseAssets.has(asset.id))
      fail(
        `Staged asset ID ${asset.id} is already owned by the checked-in base catalog.`,
      );
    if (baseAssetPaths.has(asset.path))
      fail(
        `Staged asset path ${asset.path} is already occupied by a base asset.`,
      );
    if (asset.sourceId !== pack.source.sourceId)
      fail(`Staged asset ${asset.id} does not refer to the staged source.`);
  }
  const baseSource = baseSources.get(pack.source.sourceId);
  if (baseSource && !sameJson(pack.source, baseSource))
    fail(
      `Staged source ${pack.source.sourceId} conflicts with the checked-in base catalog.`,
    );
  const baseLicense = baseLicensePaths.get(pack.source.license.textFile);
  if (baseLicense && baseLicense.sourceId !== pack.source.sourceId)
    fail(
      `Staged license path ${pack.source.license.textFile} is already assigned to ${baseLicense.sourceId}.`,
    );
}

function validatePointer(pointer) {
  validateWith(
    catalogPointerSchema,
    pointer,
    "Current catalog release pointer",
  );
}

function gcloud(args, maxBuffer) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = execFile(
      "gcloud",
      ["--quiet", "storage", ...args],
      { encoding: "buffer", maxBuffer, timeout: 60_000 },
      (error, stdout, stderr) => {
        if (error) {
          error.stderr = Buffer.isBuffer(stderr)
            ? stderr.toString("utf8")
            : String(stderr ?? "");
          rejectPromise(error);
        } else resolvePromise(stdout);
      },
    );
    if (child.stdin) {
      child.stdin.on("error", (error) => rejectPromise(error));
      child.stdin.end();
    }
  });
}

function errorText(error) {
  return `${error?.message ?? error}\n${error?.stderr ?? ""}`;
}

function isMissingError(error) {
  const message = errorText(error);
  return /(?:\b404\b|NotFound|No URLs matched|No objects matched|matched no objects|does not exist)/i.test(
    message,
  );
}

function isTransientError(error) {
  // execFile's timeout has no timeout text and terminates the child with SIGTERM.
  if (error?.killed === true && error.signal === "SIGTERM") return true;
  const message = errorText(error);
  return /(?:\b(?:408|429|500|502|503|504)\b|temporar(?:y|ily)|timed? out|ECONNRESET|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|connection reset|socket hang up|internal error|service unavailable)/i.test(
    message,
  );
}

function isPreconditionError(error) {
  return /(?:\b412\b|conditionNotMet|condition not met|precondition failed|generation.*match)/i.test(
    errorText(error),
  );
}

async function retryStorage(operation, label) {
  let lastError;
  for (let attempt = 1; attempt <= RETRIES; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === RETRIES || !isTransientError(error)) break;
      await new Promise((resolvePromise) =>
        setTimeout(resolvePromise, 150 * attempt),
      );
    }
  }
  throw new Error(`${label} failed: ${errorText(lastError).trim()}`, {
    cause: lastError,
  });
}

async function describeObject(uri) {
  try {
    const bytes = await retryStorage(
      () => gcloud(["objects", "describe", uri, "--format=json"], 256 * 1024),
      `Could not read GCS object metadata for ${uri}`,
    );
    const metadata = JSON.parse(bytes.toString("utf8"));
    if (!isRecord(metadata) || !/^\d+$/.test(String(metadata.generation ?? "")))
      fail(`GCS returned invalid generation metadata for ${uri}.`);
    return String(metadata.generation);
  } catch (error) {
    if (isMissingError(error)) return null;
    throw error;
  }
}

async function readObject(uri, generation, maxBytes) {
  const versionedUri = generation === null ? uri : `${uri}#${generation}`;
  const bytes = await retryStorage(
    () => gcloud(["cat", versionedUri], maxBytes + 64 * 1024),
    `Could not read GCS object ${versionedUri}`,
  );
  if (bytes.length > maxBytes)
    fail(`GCS object exceeds the ${maxBytes}-byte limit: ${uri}`);
  return bytes;
}

async function readSnapshot(bucket, sha, baseManifest) {
  const uri = `${bucket}/${RELEASE_PREFIX}/sha256/${sha}.json`;
  const generation = await describeObject(uri);
  if (generation === null)
    fail(`Catalog release snapshot ${sha} is missing from ${bucket}.`);
  const bytes = await readObject(uri, generation, MAX_SNAPSHOT_BYTES);
  if (digest(bytes) !== sha)
    fail(`Catalog release snapshot ${sha} failed SHA-256 verification.`);
  let snapshot;
  try {
    snapshot = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    fail(`Catalog release snapshot ${sha} is not valid JSON.`, {
      cause: error,
    });
  }
  validateSnapshot(snapshot, baseManifest, { sha, bytes });
  return { snapshot, bytes, generation };
}

async function readCurrent(bucket, baseManifest) {
  const uri = `${bucket}/${POINTER_KEY}`;
  const generation = await describeObject(uri);
  if (generation === null)
    return { pointer: null, snapshot: null, generation: null };
  const bytes = await readObject(uri, generation, MAX_POINTER_BYTES);
  let pointer;
  try {
    pointer = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    fail("Current catalog release pointer is not valid JSON.", {
      cause: error,
    });
  }
  validatePointer(pointer);
  const current = await readSnapshot(bucket, pointer.sha256, baseManifest);
  return { pointer, snapshot: current.snapshot, generation };
}

async function copyJsonWithCas(uri, bytes, generationMatch, label) {
  const directory = await mkdtemp(join(tmpdir(), "orbsie-catalog-release-"));
  const localPath = join(directory, "release.json");
  try {
    await writeFile(localPath, bytes, { flag: "wx", mode: 0o600 });
    await retryStorage(
      () =>
        gcloud(
          [
            "cp",
            `--if-generation-match=${generationMatch}`,
            "--content-type=application/json",
            localPath,
            uri,
          ],
          256 * 1024,
        ),
      label,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function publishImmutableSnapshot(bucket, bytes, sha) {
  const uri = `${bucket}/${RELEASE_PREFIX}/sha256/${sha}.json`;
  let writeError;
  try {
    await copyJsonWithCas(
      uri,
      bytes,
      "0",
      `Could not create immutable catalog release snapshot ${sha}`,
    );
  } catch (error) {
    writeError = error;
  }

  try {
    const generation = await describeObject(uri);
    if (generation === null)
      throw writeError ?? new Error("Object is still missing after upload.");
    const saved = await readObject(uri, generation, MAX_SNAPSHOT_BYTES);
    if (digest(saved) !== sha || !saved.equals(bytes))
      fail(
        `Immutable catalog release snapshot ${sha} already exists with different bytes.`,
      );
    return generation;
  } catch (readError) {
    throw new Error(
      `Could not verify immutable catalog release snapshot ${sha}.`,
      {
        cause: writeError ?? readError,
      },
    );
  }
}

async function compareAndSwapPointer(bucket, sha, expectedGeneration) {
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, sha256: sha }));
  const generationMatch = expectedGeneration ?? "0";
  const uri = `${bucket}/${POINTER_KEY}`;
  try {
    await copyJsonWithCas(
      uri,
      bytes,
      generationMatch,
      "Could not update the current catalog release pointer",
    );
  } catch (error) {
    if (isPreconditionError(error))
      fail(
        "Catalog release compare-and-swap conflict: the current pointer changed; rerun status and retry.",
        { cause: error },
      );
    throw error;
  }

  const generation = await describeObject(uri);
  if (generation === null)
    fail("Catalog release pointer disappeared after update.");
  const saved = await readObject(uri, generation, MAX_POINTER_BYTES);
  if (!saved.equals(bytes))
    fail(
      "Catalog release pointer read-back did not match the published pointer.",
    );
}

async function verifyStagedObjects(stagedDirectories, bucket) {
  const [first, ...rest] = stagedDirectories;
  await new Promise((resolvePromise, rejectPromise) => {
    execFile(
      process.execPath,
      [PUBLISHER_PATH, first, bucket, "--verify-only", ...rest],
      {
        encoding: "utf8",
        maxBuffer: 1024 * 1024,
        timeout: stagedDirectories.length * 5 * 60_000,
      },
      (error, stdout, stderr) => {
        if (error) {
          rejectPromise(
            new Error(
              `Staged catalog object verification failed: ${String(stderr || error.message).trim()}`,
              { cause: error },
            ),
          );
          return;
        }
        if (stdout.trim()) process.stdout.write(stdout);
        resolvePromise();
      },
    );
  });
}

async function loadBaseManifest() {
  const bytes = await readFile(BASE_MANIFEST_PATH);
  let manifest;
  try {
    manifest = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    fail("The checked-in base catalog manifest is not valid JSON.", {
      cause: error,
    });
  }
  baseIndexes(manifest);
  return manifest;
}

function releaseSnapshot(
  { version, previous, assets, sources, searchIds },
  baseManifest,
) {
  const snapshot = {
    schemaVersion: "orbsie.catalog-release/v1",
    version,
    previous,
    assets,
    sources,
    searchIds,
  };
  validateSnapshot(snapshot, baseManifest);
  const bytes = Buffer.from(JSON.stringify(snapshot));
  if (bytes.length > MAX_SNAPSHOT_BYTES)
    fail(
      `Catalog release snapshot is larger than ${MAX_SNAPSHOT_BYTES} bytes.`,
    );
  return { snapshot, bytes, sha: digest(bytes) };
}

function mergeApprovedHistory(current, pack, baseManifest) {
  const assets = new Map(
    (current?.assets ?? []).map((asset) => [asset.id, asset]),
  );
  const sources = new Map(
    (current?.sources ?? []).map((source) => [source.sourceId, source]),
  );
  const base = baseIndexes(baseManifest);
  const assetPaths = new Map(base.assetPaths);
  for (const asset of [...assets.values()].flatMap(expandCatalogDetailAssets))
    assetPaths.set(asset.path, asset);
  const licensePaths = new Map(
    [...base.licensePaths].map(([path, source]) => [path, source.sourceId]),
  );
  for (const source of sources.values())
    licensePaths.set(source.license.textFile, source.sourceId);

  const stagedSource = pack.source;
  const priorSource = sources.get(stagedSource.sourceId);
  const baseSource = base.sources.get(stagedSource.sourceId);
  if (priorSource && !sameJson(priorSource, stagedSource))
    fail(
      `Approved source ${stagedSource.sourceId} is write-once and conflicts with the staged source.`,
    );
  if (baseSource && !sameJson(baseSource, stagedSource))
    fail(
      `Staged source ${stagedSource.sourceId} conflicts with its checked-in base record.`,
    );
  const licenseOwner = licensePaths.get(stagedSource.license.textFile);
  if (licenseOwner && licenseOwner !== stagedSource.sourceId)
    fail(
      `Staged license path ${stagedSource.license.textFile} is already assigned to ${licenseOwner}.`,
    );
  if (!priorSource) sources.set(stagedSource.sourceId, stagedSource);
  licensePaths.set(stagedSource.license.textFile, stagedSource.sourceId);

  for (const asset of pack.assets) {
    const prior = assets.get(asset.id);
    for (const physical of expandCatalogDetailAssets(asset)) {
      const pathOwner = assetPaths.get(physical.path);
      if (pathOwner && pathOwner.id !== physical.id)
        fail(
          `Staged asset path ${physical.path} is already assigned to ${pathOwner.id}.`,
        );
      assetPaths.set(physical.path, physical);
    }
    if (prior && !sameJson(prior, asset))
      fail(
        `Approved asset ${asset.id} is write-once and conflicts with the staged asset.`,
      );
    if (!prior) assets.set(asset.id, asset);
    assetPaths.set(asset.path, asset);
  }

  const search = new Set(current?.searchIds ?? []);
  for (const asset of pack.assets) search.add(asset.id);
  return {
    assets: [...assets.values()],
    sources: [...sources.values()],
    searchIds: [...search],
  };
}

function requireArgs(args, count, usage) {
  if (args.length !== count) fail(`Usage: ${usage}`);
}

async function runStatus(bucket, baseManifest) {
  const current = await readCurrent(bucket, baseManifest);
  if (!current.pointer) {
    console.log(JSON.stringify({ bucket, current: null }));
    return;
  }
  const result = {
    bucket,
    sha256: current.pointer.sha256,
    version: current.snapshot.version,
    previous: current.snapshot.previous,
    assets: current.snapshot.assets.length,
    sources: current.snapshot.sources.length,
    searchIds: current.snapshot.searchIds.length,
    generation: current.generation,
  };
  console.log(JSON.stringify(result));
}

async function readStagedPack(root, baseManifest) {
  const manifestPath = join(root, "manifest-additions.json");
  const info = await stat(manifestPath);
  if (!info.isFile() || info.size > 4 * 1024 * 1024)
    fail("Staged manifest-additions.json is missing or too large.");
  let pack;
  try {
    pack = JSON.parse((await readFile(manifestPath)).toString("utf8"));
  } catch (error) {
    fail("Staged manifest-additions.json is not valid JSON.", { cause: error });
  }
  validateStagedPack(pack, baseManifest);
  return pack;
}

async function runPromote(bucket, version, stagedDirectories, baseManifest) {
  validateWith(catalogVersionSchema, version, "Release version");
  const roots = stagedDirectories.map((directory) => resolve(directory));
  if (new Set(roots).size !== roots.length)
    fail("A release cannot include a staged directory twice.");
  const packs = await Promise.all(
    roots.map((root) => readStagedPack(root, baseManifest)),
  );
  const current = await readCurrent(bucket, baseManifest);
  const history = packs.reduce(
    (approved, pack) => mergeApprovedHistory(approved, pack, baseManifest),
    current.snapshot,
  );
  const release = releaseSnapshot(
    {
      version,
      previous: current.pointer?.sha256 ?? null,
      ...history,
    },
    baseManifest,
  );
  await verifyStagedObjects(roots, bucket);
  await publishImmutableSnapshot(bucket, release.bytes, release.sha);
  await compareAndSwapPointer(bucket, release.sha, current.generation);
  console.log(`Promoted catalog release ${version}: ${release.sha}`);
}

async function runRollback(bucket, version, historicSha, baseManifest) {
  validateWith(catalogVersionSchema, version, "Release version");
  if (!validSha(historicSha))
    fail(
      "Historic release SHA-256 must be 64 lowercase hexadecimal characters.",
    );

  const current = await readCurrent(bucket, baseManifest);
  if (!current.snapshot)
    fail("Cannot roll back because no current catalog release exists.");
  const historic = await readSnapshot(bucket, historicSha, baseManifest);
  const release = releaseSnapshot(
    {
      version,
      previous: current.pointer.sha256,
      assets: current.snapshot.assets,
      sources: current.snapshot.sources,
      searchIds: historic.snapshot.searchIds,
    },
    baseManifest,
  );
  await publishImmutableSnapshot(bucket, release.bytes, release.sha);
  await compareAndSwapPointer(bucket, release.sha, current.generation);
  console.log(
    `Rolled back catalog search set to ${historicSha}; release ${version}: ${release.sha}`,
  );
}

export async function runCatalogRelease(args = process.argv.slice(2)) {
  const [command, bucket, ...rest] = args;
  if (!STORE_BUCKET.test(bucket ?? ""))
    fail(
      "Bucket must be exactly gs://orbsie-assets-dev or gs://orbsie-assets-prod.",
    );
  const baseManifest = await loadBaseManifest();
  if (command === "status") {
    requireArgs(rest, 0, "node scripts/catalog-release.mjs status BUCKET");
    return runStatus(bucket, baseManifest);
  }
  if (command === "promote") {
    const [version, ...stages] = rest;
    if (stages.length < 1 || stages.length > 24)
      fail(
        "Usage: node scripts/catalog-release.mjs promote BUCKET VERSION STAGED_DIRECTORY [MORE_STAGED_DIRECTORIES...] (up to 24 directories)",
      );
    return runPromote(bucket, version, stages, baseManifest);
  }
  if (command === "rollback") {
    requireArgs(
      rest,
      2,
      "node scripts/catalog-release.mjs rollback BUCKET VERSION HISTORIC_SHA256",
    );
    return runRollback(bucket, rest[0], rest[1], baseManifest);
  }
  fail(
    "Usage: node scripts/catalog-release.mjs status BUCKET | promote BUCKET VERSION STAGED_DIRECTORY [MORE_STAGED_DIRECTORIES...] | rollback BUCKET VERSION HISTORIC_SHA256",
  );
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  runCatalogRelease().catch((error) => {
    console.error(`Catalog release failed: ${error?.message ?? error}`);
    process.exitCode = 1;
  });
}
