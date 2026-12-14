import { afterEach, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { delimiter, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const cli = join(root, "scripts/catalog-release.mjs");
const bucket = "gs://orbsie-assets-dev";
const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporary
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function setupMock(directory: string) {
  const bin = join(directory, "bin");
  const stateFile = join(directory, "gcs.json");
  await mkdir(bin, { recursive: true });
  await writeFile(stateFile, JSON.stringify({ objects: {} }));
  const mock = `#!/usr/bin/env node
const fs = require("node:fs");
const stateFile = process.env.MOCK_GCS_STATE;
const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
const args = process.argv.slice(2).filter((arg) => arg !== "--quiet");
if (args.shift() !== "storage") throw Error("unexpected command");
const command = args.shift();
const split = (uri) => { const [object, generation] = uri.split("#"); return { object, generation }; };
const missing = (uri) => { process.stderr.write("ERROR: (gcloud.storage.objects.describe) One or more URLs matched no objects. " + uri + "\\n"); process.exit(1); };
if (command === "objects" && args.shift() === "describe") {
  const { object } = split(args[0]); const found = state.objects[object];
  if (!found) missing(object); process.stdout.write(JSON.stringify({ generation: found.generation }));
} else if (command === "cat") {
  const { object, generation } = split(args[0]); const found = state.objects[object];
  if (!found || (generation && found.generation !== generation)) missing(object);
  if (process.env.MOCK_TRANSIENT_MODEL && object.includes("/models/") && !state.transientRead) {
    state.transientRead = true; fs.writeFileSync(stateFile, JSON.stringify(state));
    process.stderr.write("503 service unavailable"); process.exit(1);
  }
  process.stdout.write(Buffer.from(found.bytes, "base64"));
} else if (command === "cp") {
  const conditionArg = args.find((arg) => arg.startsWith("--if-generation-match="));
  const condition = conditionArg?.slice("--if-generation-match=".length);
  const source = args.at(-2); const destination = args.at(-1); const current = state.objects[destination];
  if (process.env.MOCK_TRANSIENT_WRITE && destination.includes("/models/") && !state.transientWrite) {
    state.transientWrite = true; fs.writeFileSync(stateFile, JSON.stringify(state));
    process.stderr.write("503 service unavailable"); process.exit(1);
  }
  if (condition === "0" && current) { process.stderr.write("ERROR: 412 conditionNotMet: ifGenerationMatch=0 failed\\n"); process.exit(1); }
  if (condition && condition !== "0" && (!current || current.generation !== condition)) { process.stderr.write("ERROR: 412 conditionNotMet: generation precondition failed\\n"); process.exit(1); }
  const bytes = fs.readFileSync(source);
  state.objects[destination] = { generation: String(Number(current?.generation ?? 0) + 1), bytes: bytes.toString("base64") };
  fs.writeFileSync(stateFile, JSON.stringify(state));
} else throw Error("unsupported command: " + [command, ...args].join(" "));
`;
  const executable = join(bin, "gcloud");
  await writeFile(executable, mock);
  await chmod(executable, 0o755);
  return {
    stateFile,
    env: {
      ...process.env,
      MOCK_GCS_STATE: stateFile,
      PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
    },
  };
}

async function stagePack(
  directory: string,
  key: string,
  license = Buffer.from(`fixture CC0 ${key}`),
) {
  const staged = join(directory, `staged-${key}`);
  const model = Buffer.from(`fixture GLB ${key}`);
  const modelSha = sha(model);
  const licenseSha = sha(license);
  const sourceId = `fixture-source-${key}`;
  const source = {
    sourceId,
    title: `Fixture ${key}`,
    publisher: "CLI test",
    authorAttribution: "CLI fixture",
    sourcePageUrl: "https://example.com/source",
    downloadUrl: "https://example.com/download.zip",
    license: {
      spdx: "CC0-1.0",
      name: "CC0 1.0",
      url: "https://creativecommons.org/publicdomain/zero/1.0/",
      textFile: `assets/catalog/licenses/${key}.txt`,
      textSha256: licenseSha,
      storage: "gcs",
      commercialUse: true,
      redistribution: true,
      attributionRequired: false,
      attributionRecommended: false,
    },
    version: "1.0",
    downloadedAt: "2026-12-01",
    archive: {
      fileName: `${key}.zip`,
      sha256: sha(Buffer.from(`archive ${key}`)),
      sizeBytes: 32,
      storedInRepository: false,
      entryRoot: "fixture",
    },
    notes: "Local mock-GCS test fixture.",
  };
  const asset = {
    id: `fixture.asset.${key}`,
    label: `Fixture asset ${key}`,
    sourceId,
    format: "glb",
    path: `/models/catalog/${modelSha}.glb`,
    storage: "gcs",
    tags: ["fixture", key],
    promptSummary: `Test fixture model ${key}.`,
    archiveEntry: `fixture/${key}.glb`,
    sourceFiles: [
      {
        path: `fixture/source-${key}.glb`,
        sizeBytes: model.length,
        sha256: modelSha,
      },
    ],
    sizeBytes: model.length,
    sha256: modelSha,
    gltf: {
      version: "2.0",
      meshes: 1,
      nodes: 1,
      primitives: 1,
      triangles: 12,
      vertices: 8,
      materials: ["Fixture material"],
      textureCount: 0,
      embeddedTextures: false,
      animationCount: 0,
    },
    bounds: {
      min: [-1, -1, -1],
      max: [1, 1, 1],
      size: [2, 2, 2],
      origin: "centered",
    },
    scale: {
      axis: "Y-up",
      units: "meters",
      sourceToRuntime: 1,
      normalization: "none",
    },
    collision: { recommended: "box", source: "bounds", embedded: false },
  };
  const modelDirectory = join(staged, "objects/catalog/v1/models/sha256");
  const licenseDirectory = join(staged, "objects/catalog/v1/licenses/sha256");
  await mkdir(modelDirectory, { recursive: true });
  await mkdir(licenseDirectory, { recursive: true });
  await writeFile(
    join(staged, "manifest-additions.json"),
    JSON.stringify({ assets: [asset], source }),
  );
  await writeFile(join(modelDirectory, `${modelSha}.glb`), model);
  await writeFile(join(licenseDirectory, `${licenseSha}.txt`), license);
  return { staged, model, license, modelSha, licenseSha };
}

async function seedPack(
  stateFile: string,
  pack: Awaited<ReturnType<typeof stagePack>>,
) {
  const state = JSON.parse(await readFile(stateFile, "utf8"));
  state.objects[`${bucket}/catalog/v1/models/sha256/${pack.modelSha}.glb`] = {
    generation: "1",
    bytes: pack.model.toString("base64"),
  };
  state.objects[`${bucket}/catalog/v1/licenses/sha256/${pack.licenseSha}.txt`] =
    { generation: "1", bytes: pack.license.toString("base64") };
  await writeFile(stateFile, JSON.stringify(state));
}

function run(args: string[], env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 30_000,
  });
}

it("uses mock GCS to promote, report, and roll back search IDs without dropping approved records", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbsie-release-cli-"));
  temporary.push(directory);
  const mock = await setupMock(directory);
  const firstPack = await stagePack(directory, "one");
  const secondPack = await stagePack(directory, "two");
  await seedPack(mock.stateFile, firstPack);
  await seedPack(mock.stateFile, secondPack);

  const empty = run(["status", bucket], mock.env);
  expect(empty.status).toBe(0);
  expect(JSON.parse(empty.stdout)).toEqual({ bucket, current: null });

  const first = run(
    ["promote", bucket, "2026.12.1", firstPack.staged],
    mock.env,
  );
  expect(first.status, first.stderr).toBe(0);
  const firstSha = first.stdout.match(/([a-f0-9]{64})\s*$/)?.[1];
  expect(firstSha).toMatch(/^[a-f0-9]{64}$/);

  const second = run(
    ["promote", bucket, "2026.12.2", secondPack.staged],
    mock.env,
  );
  expect(second.status, second.stderr).toBe(0);
  const secondSha = second.stdout.match(/([a-f0-9]{64})\s*$/)?.[1];
  expect(secondSha).toMatch(/^[a-f0-9]{64}$/);

  const rollback = run(["rollback", bucket, "2026.12.3", firstSha!], mock.env);
  expect(rollback.status, rollback.stderr).toBe(0);
  const rollbackSha = rollback.stdout.match(/([a-f0-9]{64})\s*$/)?.[1];
  expect(rollbackSha).toMatch(/^[a-f0-9]{64}$/);

  const current = run(["status", bucket], mock.env);
  expect(current.status).toBe(0);
  expect(JSON.parse(current.stdout)).toMatchObject({
    bucket,
    sha256: rollbackSha,
    version: "2026.12.3",
    previous: secondSha,
    assets: 2,
    sources: 2,
    searchIds: 1,
  });
});

it("rejects a new asset that reuses a checked-in catalog object path before GCS access", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbsie-release-cli-path-"));
  temporary.push(directory);
  const mock = await setupMock(directory);
  const pack = await stagePack(directory, "collision");
  const base = JSON.parse(
    await readFile(join(root, "assets/catalog/manifest.json"), "utf8"),
  );
  const occupied = base.assets.find((asset: { path: string }) =>
    /^\/models\/catalog\/[a-f0-9]{64}\.glb$/.test(asset.path),
  );
  expect(occupied).toBeDefined();

  const manifestPath = join(pack.staged, "manifest-additions.json");
  const additions = JSON.parse(await readFile(manifestPath, "utf8"));
  additions.assets[0].sha256 = occupied.sha256;
  additions.assets[0].path = occupied.path;
  await writeFile(manifestPath, JSON.stringify(additions));

  const result = run(["promote", bucket, "2026.12.4", pack.staged], mock.env);
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("already occupied by a base asset");
  expect(JSON.parse(await readFile(mock.stateFile, "utf8")).objects).toEqual(
    {},
  );
});

it("verifies every staged source before promoting multiple packs as one snapshot", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbsie-release-cli-batch-"));
  temporary.push(directory);
  const mock = await setupMock(directory);
  const firstPack = await stagePack(directory, "batch-one");
  const secondPack = await stagePack(directory, "batch-two", firstPack.license);
  await seedPack(mock.stateFile, firstPack);
  const promote = [
    "promote",
    bucket,
    "2026.12.batch",
    firstPack.staged,
    secondPack.staged,
  ];
  const missing = run(promote, mock.env);
  expect(missing.status).not.toBe(0);
  expect(JSON.parse(run(["status", bucket], mock.env).stdout)).toEqual({
    bucket,
    current: null,
  });

  await seedPack(mock.stateFile, secondPack);
  const result = run(promote, mock.env);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("Verified 3 immutable catalog objects");
  expect(JSON.parse(run(["status", bucket], mock.env).stdout)).toMatchObject({
    version: "2026.12.batch",
    previous: null,
    assets: 2,
    sources: 2,
    searchIds: 2,
  });

  await writeFile(
    join(
      secondPack.staged,
      "objects/catalog/v1/licenses/sha256",
      `${secondPack.licenseSha}.txt`,
    ),
    "invalid staged copy",
  );
  const corrupt = run(promote, mock.env);
  expect(corrupt.status).not.toBe(0);
  expect(corrupt.stderr).toContain("Catalog object failed verification");
}, 10_000);

it("retries a transient immutable model read before publishing the release pointer", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbsie-release-transient-"));
  temporary.push(directory);
  const mock = await setupMock(directory);
  const pack = await stagePack(directory, "transient");
  await seedPack(mock.stateFile, pack);
  const result = run(["promote", bucket, "2026.12.transient", pack.staged], {
    ...mock.env,
    MOCK_TRANSIENT_MODEL: "1",
  });
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(await readFile(mock.stateFile, "utf8")).transientRead).toBe(
    true,
  );
});

it("requires all pinned detail payloads but counts and searches one canonical model", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbsie-release-detail-"));
  temporary.push(directory);
  const mock = await setupMock(directory);
  const pack = await stagePack(directory, "detail");
  await seedPack(mock.stateFile, pack);
  const manifestPath = join(pack.staged, "manifest-additions.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const asset = manifest.assets[0];
  asset.gltf.textureCount = 3;
  asset.gltf.embeddedTextures = true;
  const variants = [
    {
      tier: "mobile",
      assetId: asset.id,
      sha256: asset.sha256,
      path: asset.path,
      sizeBytes: asset.sizeBytes,
      decodedTextureBytes: 1024,
    },
  ];
  for (const tier of ["standard", "hero"]) {
    const bytes = Buffer.from(`fixture ${tier} detail GLB`);
    const hash = sha(bytes);
    variants.push({
      tier,
      assetId: `${asset.id}.${tier}`,
      sha256: hash,
      path: `/models/catalog/${hash}.glb`,
      sizeBytes: bytes.length,
      decodedTextureBytes: 2048,
    });
    await writeFile(
      join(pack.staged, "objects/catalog/v1/models/sha256", `${hash}.glb`),
      bytes,
    );
    if (tier === "standard") {
      const state = JSON.parse(await readFile(mock.stateFile, "utf8"));
      state.objects[`${bucket}/catalog/v1/models/sha256/${hash}.glb`] = {
        generation: "1",
        bytes: bytes.toString("base64"),
      };
      await writeFile(mock.stateFile, JSON.stringify(state));
    }
  }
  asset.detailFamily = {
    schemaVersion: "orbsie.catalog-detail-family/v1",
    geometrySha256: "a".repeat(64),
    variants,
  };
  await writeFile(manifestPath, JSON.stringify(manifest));
  const args = ["promote", bucket, "2026.12.detail", pack.staged];
  const missing = run(args, mock.env);
  expect(missing.status).not.toBe(0);
  expect(JSON.parse(run(["status", bucket], mock.env).stdout).current).toBe(
    null,
  );
  const hero = variants[2];
  const state = JSON.parse(await readFile(mock.stateFile, "utf8"));
  state.objects[`${bucket}/catalog/v1/models/sha256/${hero.sha256}.glb`] = {
    generation: "1",
    bytes: (
      await readFile(
        join(
          pack.staged,
          "objects/catalog/v1/models/sha256",
          `${hero.sha256}.glb`,
        ),
      )
    ).toString("base64"),
  };
  await writeFile(mock.stateFile, JSON.stringify(state));
  const result = run(args, mock.env);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("Verified 4 immutable catalog objects");
  expect(JSON.parse(run(["status", bucket], mock.env).stdout)).toMatchObject({
    assets: 1,
    searchIds: 1,
  });

  const conflicting = await stagePack(directory, "conflict");
  const conflictPath = join(conflicting.staged, "manifest-additions.json");
  const conflict = JSON.parse(await readFile(conflictPath, "utf8"));
  conflict.assets[0].path = hero.path;
  conflict.assets[0].sha256 = hero.sha256;
  conflict.assets[0].sizeBytes = hero.sizeBytes;
  await writeFile(conflictPath, JSON.stringify(conflict));
  const collision = run(
    ["promote", bucket, "2026.12.conflict", conflicting.staged],
    mock.env,
  );
  expect(collision.status).not.toBe(0);
  expect(collision.stderr).toContain("already assigned");
}, 15_000);

it("retries a transient create-only write and verifies the immutable existing bytes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbsie-upload-transient-"));
  temporary.push(directory);
  const mock = await setupMock(directory);
  const pack = await stagePack(directory, "upload");
  await seedPack(mock.stateFile, pack);
  const result = spawnSync(
    process.execPath,
    [join(root, "scripts/publish-catalog-objects.mjs"), pack.staged, bucket],
    {
      env: { ...mock.env, MOCK_TRANSIENT_WRITE: "1" },
      encoding: "utf8",
      timeout: 10000,
    },
  );
  expect(result.status, result.stderr).toBe(0);
  expect(
    JSON.parse(await readFile(mock.stateFile, "utf8")).transientWrite,
  ).toBe(true);
  expect(result.stdout).toContain("Verified 2 immutable catalog objects");
});
