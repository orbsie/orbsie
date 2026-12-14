import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import {
  catalogAssetSchema,
  catalogSnapshotSchema,
  catalogSourceSchema,
} from "../src/lib/catalog-release-format.mjs";
import { catalogShapeFingerprint } from "./lib/catalog-shape-fingerprint.mjs";

const MAX_PACKS = 24;
const MAX_RECORD_BYTES = 32 * 1024 * 1024;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const assetId = z
  .string()
  .regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/)
  .max(120);
const sourceId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9.-]*$/)
  .max(96);
const rejectedModel = z
  .object({
    id: assetId,
    archiveEntry: z.string().min(1).max(512),
    reason: z.string().min(1).max(2048),
  })
  .strict();
const candidatePack = z
  .object({
    source: catalogSourceSchema,
    assets: z.array(catalogAssetSchema).max(150),
    rejected: z.array(rejectedModel).max(150),
  })
  .strict();
const choice = z
  .object({
    id: assetId,
    sha256: digest,
    evidenceSourceId: sourceId,
    evidenceSha256: digest,
    decision: z.enum(["approve", "reject"]),
    notes: z.string().trim().min(1).max(500),
  })
  .strict();
const reviewSchema = z
  .object({
    reviewer: z.string().trim().min(1).max(100),
    browserReportSha256: digest,
    decisions: z
      .array(choice)
      .min(1)
      .max(MAX_PACKS * 150),
  })
  .strict();

async function readBounded(path, limit = MAX_RECORD_BYTES) {
  const info = await stat(path);
  if (!info.isFile() || info.size === 0 || info.size > limit)
    throw Error(`Missing or oversized admission input: ${path}`);
  const bytes = await readFile(path);
  if (bytes.length !== info.size)
    throw Error(`Admission input changed while reading: ${path}`);
  return bytes;
}

async function readJson(path) {
  return JSON.parse((await readBounded(path)).toString("utf8"));
}

async function verifyFile(path, sha256, maxBytes) {
  const bytes = await readBounded(path, maxBytes);
  if (hash(bytes) !== sha256) throw Error(`Checksum mismatch: ${path}`);
  return bytes;
}

const objectModel = (root, sha256) =>
  join(root, "objects/catalog/v1/models/sha256", `${sha256}.glb`);
const objectLicense = (root, sha256) =>
  join(root, "objects/catalog/v1/licenses/sha256", `${sha256}.txt`);

function sourceMember(asset) {
  return asset.sourceFiles?.find((file) => file.path === asset.archiveEntry)
    ?.sha256;
}

function addUnique(index, value, assetId) {
  if (value && !index.has(value)) index.set(value, assetId);
}

function activeRows(base, snapshot) {
  const search = new Set(snapshot.searchIds);
  return [
    ...base.assets,
    ...snapshot.assets.filter((asset) => search.has(asset.id)),
  ];
}

async function existingGeometry(assets, publicPath) {
  const fingerprints = new Map();
  const inspected = new Set();
  if (!publicPath) return { fingerprints, inspected };
  for (const asset of assets) {
    if (
      !/^\/models\/[a-zA-Z0-9._/-]+\.glb$/.test(asset.path) ||
      asset.path.includes("..")
    )
      continue;
    try {
      const bytes = await verifyFile(
        join(publicPath, asset.path),
        asset.sha256,
        2 * 1024 * 1024,
      );
      const shape = catalogShapeFingerprint(bytes);
      addUnique(fingerprints, shape.triangles, asset.id);
      addUnique(fingerprints, shape.vertices, asset.id);
      inspected.add(asset.id);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return { fingerprints, inspected };
}

async function loadVisualReview(reviewPath, evidenceRoot) {
  const review = reviewSchema.parse(await readJson(reviewPath));
  const report = JSON.parse(
    (
      await verifyFile(
        join(evidenceRoot, "report.json"),
        review.browserReportSha256,
        MAX_RECORD_BYTES,
      )
    ).toString("utf8"),
  );
  if (
    report.errors?.length !== 0 ||
    report.external?.length !== 0 ||
    !Array.isArray(report.pages)
  )
    throw Error(
      "Browser evidence must report zero errors and external requests.",
    );
  const seen = new Map();
  for (const page of report.pages) {
    const id = sourceId.parse(page.id);
    const bytes = await readBounded(
      join(evidenceRoot, `${id}.png`),
      64 * 1024 * 1024,
    );
    if (
      !bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    )
      throw Error(`Browser evidence for ${id} must be a PNG.`);
    const imageHash = hash(bytes);
    for (const result of page.results) {
      const id = assetId.parse(result.id);
      if (seen.has(id)) throw Error(`Repeated browser evidence for ${id}.`);
      if (
        result.views >= 3 &&
        Number.isSafeInteger(result.vertices) &&
        result.vertices > 0
      )
        seen.set(id, {
          sha256: result.sha256,
          evidenceSourceId: page.id,
          evidenceSha256: imageHash,
          motion: result.motion,
        });
    }
  }
  const decisions = new Map();
  for (const entry of review.decisions) {
    if (decisions.has(entry.id))
      throw Error(`Repeated visual decision for ${entry.id}.`);
    const witness = seen.get(entry.id);
    if (
      !witness ||
      witness.sha256 !== entry.sha256 ||
      witness.evidenceSourceId !== entry.evidenceSourceId ||
      witness.evidenceSha256 !== entry.evidenceSha256
    )
      throw Error(
        `Visual decision for ${entry.id} requires matching multi-angle browser evidence.`,
      );
    decisions.set(entry.id, entry);
  }
  return {
    decisions,
    witnesses: seen,
    reviewer: review.reviewer,
    browserReportSha256: review.browserReportSha256,
  };
}

async function writeJson(path, data) {
  await writeFile(path, JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
}

async function copyExclusive(from, to) {
  await mkdir(dirname(to), { recursive: true });
  await copyFile(from, to, constants.COPYFILE_EXCL);
}

async function run() {
  const input = process.argv.slice(2);
  const mode = input.shift();
  const [basePath, snapshotPath, outputDir, ...remaining] = input;
  const reviewPath = mode === "review" ? remaining.shift() : undefined;
  const evidenceRoot = mode === "review" ? remaining.shift() : undefined;
  if (
    !["scan", "review"].includes(mode) ||
    !basePath ||
    !snapshotPath ||
    !outputDir ||
    (mode === "review" && (!reviewPath || !evidenceRoot)) ||
    remaining.length < 1 ||
    remaining.length > MAX_PACKS
  )
    throw Error(
      "Usage: node scripts/catalog-admission-batch.mjs scan BASE.json ACTIVE.json NEW_DIRECTORY CANDIDATE_DIR...\n" +
        "       node scripts/catalog-admission-batch.mjs review BASE.json ACTIVE.json NEW_DIRECTORY DECISIONS.json EVIDENCE_DIR CANDIDATE_DIR...",
    );
  const outputRoot = resolve(outputDir);
  const relation = relative(process.cwd(), outputRoot);
  if (!isAbsolute(relation) && (relation === "" || !relation.startsWith("../")))
    throw Error("Use an output directory outside the working tree.");

  const baseBytes = await readBounded(basePath);
  const snapshotBytes = await readBounded(snapshotPath);
  const base = JSON.parse(baseBytes.toString("utf8"));
  const snapshot = catalogSnapshotSchema.parse(
    JSON.parse(snapshotBytes.toString("utf8")),
  );
  const active = activeRows(base, snapshot);
  const assetsById = new Map(
    [...base.assets, ...snapshot.assets].map((asset) => [asset.id, asset]),
  );
  const activeIds = new Set(active.map((asset) => asset.id));
  const bytesIndex = new Map();
  const sourceIndex = new Map();
  for (const asset of assetsById.values()) {
    addUnique(bytesIndex, asset.sha256, asset.id);
    addUnique(sourceIndex, sourceMember(asset), asset.id);
  }
  const { fingerprints, inspected } = await existingGeometry(
    [...assetsById.values()],
    process.env.ORBSIE_CATALOG_BASE_PUBLIC_DIR,
  );
  const visual = reviewPath
    ? await loadVisualReview(reviewPath, evidenceRoot)
    : undefined;
  const shapeCheckedActive = active.filter(({ id }) =>
    inspected.has(id),
  ).length;
  if (visual && shapeCheckedActive !== active.length)
    throw Error(
      "Visual admission requires pinned geometry for each active baseline model.",
    );
  const rows = [];
  const packs = new Map();
  const seenIds = new Set();
  const packRoots = remaining.map((directory) => resolve(directory));
  if (new Set(packRoots).size !== packRoots.length)
    throw Error("Provide distinct candidate directories.");

  for (const directory of packRoots) {
    const pack = candidatePack.parse(
      await readJson(join(directory, "candidate-additions.json")),
    );
    const { source } = pack;
    sourceId.parse(source.sourceId);
    const license = await verifyFile(
      objectLicense(directory, source.license.textSha256),
      source.license.textSha256,
      32 * 1024,
    );
    const licenseText = license.toString("utf8");
    if (
      !/Creative Commons Zero[^\r\n]*CC0/i.test(licenseText) &&
      !/^Creative Commons Legal Code\s+CC0 1\.0 Universal\b/.test(
        licenseText,
      ) &&
      !/(?:^|\n)License:\r?\nCC0 1\.0 Universal \(CC0 1\.0\)[ \t]*\r?\nPublic Domain Dedication\r?\nhttps:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/(?:\r?\n|$)/.test(
        licenseText,
      )
    )
      throw Error(`Expected preserved CC0 license for ${source.sourceId}.`);
    const approvedPack = packs.get(source.sourceId) ?? {
      source,
      directory,
      approved: [],
    };
    if (JSON.stringify(approvedPack.source) !== JSON.stringify(source))
      throw Error(`Inconsistent source records for ${source.sourceId}.`);
    packs.set(source.sourceId, approvedPack);
    for (const rejected of pack.rejected) {
      if (seenIds.has(rejected.id))
        throw Error(`Repeated candidate ID ${rejected.id}.`);
      seenIds.add(rejected.id);
      rows.push({
        ...rejected,
        sourceId: source.sourceId,
        discovered: true,
        rightsApproved: true,
        compatible: false,
        visuallyApproved: false,
        published: false,
      });
    }
    for (const asset of pack.assets) {
      if (seenIds.has(asset.id) || asset.sourceId !== source.sourceId)
        throw Error(`Repeated candidate ID or mismatched source: ${asset.id}.`);
      seenIds.add(asset.id);
      const bytes = await verifyFile(
        objectModel(directory, asset.sha256),
        asset.sha256,
        2 * 1024 * 1024,
      );
      if (bytes.length !== asset.sizeBytes)
        throw Error(`Size mismatch for ${asset.id}.`);
      const shape = catalogShapeFingerprint(bytes);
      const activeAsset = assetsById.get(asset.id);
      const published =
        activeIds.has(asset.id) && activeAsset?.sha256 === asset.sha256;
      const duplicate =
        activeAsset?.id ??
        bytesIndex.get(asset.sha256) ??
        sourceIndex.get(sourceMember(asset)) ??
        fingerprints.get(shape.triangles) ??
        fingerprints.get(shape.vertices);
      const decision = visual?.decisions.get(asset.id);
      if (decision && decision.sha256 !== asset.sha256)
        throw Error(
          `Review digest differs from staged digest for ${asset.id}.`,
        );
      if (
        decision?.decision === "approve" &&
        asset.runtimeProfile?.clips.length
      ) {
        const motion = visual.witnesses.get(asset.id)?.motion;
        if (
          !Number.isSafeInteger(motion?.samples) ||
          motion.samples < 2 ||
          !Number.isFinite(motion.maxDelta) ||
          motion.maxDelta <= 0 ||
          !asset.runtimeProfile.clips.some(
            ({ id, name }) => id === motion.clipId && name === motion.clipName,
          )
        )
          throw Error(
            `Animated candidate ${asset.id} requires matching rendered motion evidence.`,
          );
      }
      if (decision?.decision === "approve" && duplicate && !published)
        throw Error(`Cannot approve ${asset.id}; it matches ${duplicate}.`);
      if (!duplicate && decision?.decision !== "reject") {
        addUnique(bytesIndex, asset.sha256, asset.id);
        addUnique(sourceIndex, sourceMember(asset), asset.id);
        addUnique(fingerprints, shape.triangles, asset.id);
        addUnique(fingerprints, shape.vertices, asset.id);
      }
      const visuallyApproved = decision?.decision === "approve";
      rows.push({
        id: asset.id,
        sourceId: source.sourceId,
        archiveEntry: asset.archiveEntry,
        sha256: asset.sha256,
        shapeSha256: shape.triangles,
        normalizedVerticesSha256: shape.vertices,
        discovered: true,
        rightsApproved: true,
        compatible: true,
        visuallyApproved,
        published,
        ...(duplicate && !published ? { duplicateOf: duplicate } : {}),
        ...(decision ? { visualReview: decision } : {}),
      });
      if (visuallyApproved && !published)
        approvedPack.approved.push({
          directory,
          asset: {
            ...asset,
            collision: { ...asset.collision, source: "catalog review" },
          },
        });
    }
  }
  for (const id of visual?.decisions.keys() ?? []) {
    if (!rows.some((asset) => asset.id === id && asset.compatible))
      throw Error(
        `Visual review entry ${id} has no technically compatible candidate.`,
      );
  }
  const counts = Object.fromEntries(
    [
      "discovered",
      "rightsApproved",
      "compatible",
      "visuallyApproved",
      "published",
    ].map((key) => [key, rows.filter((row) => row[key]).length]),
  );
  counts.duplicates = rows.filter((row) => row.duplicateOf).length;
  counts.distinctCompatible = counts.compatible - counts.duplicates;
  await mkdir(outputRoot);
  for (const { source, directory, approved } of packs.values()) {
    if (!approved.length) continue;
    const root = join(outputRoot, source.sourceId);
    const licenseHash = source.license.textSha256;
    await copyExclusive(
      objectLicense(directory, licenseHash),
      objectLicense(root, licenseHash),
    );
    await copyExclusive(
      objectLicense(directory, licenseHash),
      join(root, source.license.textFile),
    );
    for (const { directory, asset } of approved)
      await copyExclusive(
        objectModel(directory, asset.sha256),
        objectModel(root, asset.sha256),
      );
    await writeJson(join(root, "manifest-additions.json"), {
      source,
      assets: approved.map(({ asset }) => asset),
    });
  }
  await writeJson(join(outputRoot, "status.json"), {
    schemaVersion: "orbsie.catalog-admission-batch/v1",
    baseline: {
      sha256: hash(baseBytes),
      activeSnapshot: snapshot.version,
      activeSnapshotSha256: hash(snapshotBytes),
      activeModels: active.length,
      locallyShapeChecked: shapeCheckedActive,
    },
    ...(visual
      ? {
          reviewer: visual.reviewer,
          browserReportSha256: visual.browserReportSha256,
        }
      : {}),
    counts,
    candidates: rows,
  });
  console.log(JSON.stringify(counts));
}

await run();
