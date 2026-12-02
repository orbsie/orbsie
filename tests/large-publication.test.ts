import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  assetManifest,
  installCatalogRelease,
  type CatalogAsset,
  type CatalogSource,
  type AssetId,
} from "../src/lib/asset-catalog";
import { blankProject } from "../src/lib/protocol";
import {
  makePublicationManifest,
  PUBLICATION_MANIFEST_FILE,
  PUBLICATION_MAX_TOTAL_BYTES,
  PUBLICATION_USED_ASSETS_FILE,
  PublicationCapacityError,
  sha256,
  verifyPublicationArtifacts,
  type PublicationFile,
} from "../src/lib/server/publication-artifact";

function fixture(assetCount = 34, modelBytes = 256 * 1024) {
  const project = { ...blankProject(), id: "orb-large", revision: 3 };
  const files: PublicationFile[] = [
    { file: "index.html", data: "<!doctype html><title>Orbit Museum</title>" },
    { file: "project.json", data: "" },
    { file: "runtime.js", data: "void 0;" },
    { file: "runtime.css", data: "body{}" },
    { file: "generated-geometry-worker.js", data: "void 0;" },
    { file: "asset-geometry-worker.js", data: "void 0;" },
  ];
  const assets: CatalogAsset[] = [];
  const sources: CatalogSource[] = [];
  const base = assetManifest.assets[0];
  const baseSource = assetManifest.sources.find(
    ({ sourceId }) => sourceId === base.sourceId,
  )!;
  const licenseContents = "Fixture license";
  for (let i = 0; i < assetCount; i++) {
    const body = new Uint8Array(modelBytes);
    body[0] = i;
    const hash = sha256(body);
    const sourceId = `publication.fixture-${modelBytes}-${i}`;
    const licensePath = `assets/catalog/licenses/fixture-${modelBytes}-${i}.txt`;
    const asset: CatalogAsset = {
      ...base,
      id: `fixtures.publication.model-${modelBytes}-${i}`,
      sourceId,
      storage: "gcs",
      path: `/models/catalog/${hash}.glb`,
      sizeBytes: body.byteLength,
      sha256: hash,
      promptSummary: "A museum exhibit model.",
    };
    assets.push(asset);
    sources.push({
      ...baseSource,
      sourceId,
      license: {
        ...baseSource.license,
        textFile: licensePath,
        textSha256: sha256(licenseContents),
      },
    });
    files.push(
      { file: asset.path.slice(1), data: body },
      { file: licensePath, data: licenseContents },
    );
    project.entities.push({
      id: `model-${i}`,
      label: `Museum model ${i}`,
      position: [i, 0, 0],
      scale: [1, 1, 1],
      color: "#ffffff",
      stage: "ready",
      geometry: {
        kind: "asset",
        assetId: asset.id as AssetId,
        detail: "refined",
      },
    });
  }
  const version = "publication-fixture";
  installCatalogRelease({ version, assets, sources, searchIds: [] });
  files[1].data = JSON.stringify(project);
  files.push({
    file: PUBLICATION_USED_ASSETS_FILE,
    data: JSON.stringify({
      schemaVersion: assetManifest.schemaVersion,
      catalogVersion: version,
      assets,
      sources,
    }),
  });
  return { project, files };
}

function toResponse(data: string | Uint8Array) {
  return new Response(typeof data === "string" ? data : Buffer.from(data));
}

function verify(expectedDigest: string, signal?: AbortSignal) {
  return verifyPublicationArtifacts({
    deploymentUrl: "https://orb.vercel.app",
    projectId: "orb-large",
    revision: 3,
    expectedDigest,
    signal,
  });
}

afterEach(() => vi.unstubAllGlobals());

it("verifies a version 5 deployment with the shipped runtime, 34 models, and original licenses", async () => {
  const { project, files } = fixture();
  const runtime = files.find(({ file }) => file === "runtime.js")!;
  runtime.data = readFileSync("public/player/runtime.js");
  const result = makePublicationManifest(project.id, project.revision, files);
  expect(result.manifest.version).toBe(5);
  expect(result.manifest.files).toHaveLength(75);
  expect(
    result.manifest.files.reduce((sum, { bytes }) => sum + bytes, 0),
  ).toBeGreaterThan(8 * 1024 * 1024);
  const byPath = new Map(files.map(({ file, data }) => [file, data]));
  const fetch = vi.fn(async (url: URL, options: RequestInit) => {
    expect(options.redirect).toBe("manual");
    const path = url.pathname.slice(1);
    if (path === PUBLICATION_MANIFEST_FILE) return toResponse(result.data);
    return toResponse(byPath.get(path)!);
  });
  vi.stubGlobal("fetch", fetch);
  await expect(verify(result.digest)).resolves.toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(76);

  const lateModel = files.at(-3)!;
  const corrupt = Buffer.from(lateModel.data);
  corrupt[10] ^= 1;
  byPath.set(lateModel.file, corrupt);
  await expect(verify(result.digest)).rejects.toThrow(
    /asset .* missing or corrupt/,
  );
});

it("keeps earlier wire limits for old versions and upgrades worlds with many small files", async () => {
  const { project, files } = fixture(34, 31);
  const result = makePublicationManifest(project.id, project.revision, files);
  expect(result.manifest.version).toBe(5);
  expect(
    result.manifest.files.reduce((sum, { bytes }) => sum + bytes, 0),
  ).toBeLessThan(8 * 1024 * 1024);
  const legacy = JSON.stringify({ ...result.manifest, version: 4 });
  const fetch = vi.fn(async () => new Response(legacy));
  vi.stubGlobal("fetch", fetch);
  await expect(verify(sha256(legacy))).rejects.toThrow(/verification limit/);
  expect(fetch).toHaveBeenCalledOnce();
});

it("upgrades a world for byte size even with fewer than 64 files", () => {
  const { project, files } = fixture(10, 1024 * 1024);
  const result = makePublicationManifest(project.id, project.revision, files);
  expect(result.manifest.files).toHaveLength(27);
  expect(result.manifest.version).toBe(5);
});

it("rejects over-budget publication before downloading files", async () => {
  const { project, files } = fixture(34, 31);
  const result = makePublicationManifest(project.id, project.revision, files);
  const declared = JSON.stringify({
    ...result.manifest,
    files: result.manifest.files.map((entry) => ({
      ...entry,
      bytes: PUBLICATION_MAX_TOTAL_BYTES / 32,
    })),
  });
  const fetch = vi.fn(async () => new Response(declared));
  vi.stubGlobal("fetch", fetch);
  await expect(verify(sha256(declared))).rejects.toThrow(/verification limit/);
  expect(fetch).toHaveBeenCalledOnce();

  const oversized = files.map(({ file, data }) => ({
    file,
    data: file.startsWith("models/catalog/")
      ? new Uint8Array(PUBLICATION_MAX_TOTAL_BYTES / 32)
      : data,
  }));
  expect(() =>
    makePublicationManifest(project.id, project.revision, oversized),
  ).toThrow(PublicationCapacityError);
});

it("cancels in-flight large verification fetches and stops scheduling on failure", async () => {
  const { project, files } = fixture(34, 31);
  const result = makePublicationManifest(project.id, project.revision, files);
  const aborts: string[] = [];
  const fetch = vi.fn((url: URL, options: RequestInit) => {
    const path = url.pathname.slice(1);
    if (path === PUBLICATION_MANIFEST_FILE)
      return Promise.resolve(toResponse(result.data));
    if (path === "index.html")
      return Promise.resolve(new Response(null, { status: 404 }));
    return new Promise<Response>((_resolve, reject) => {
      options.signal!.addEventListener(
        "abort",
        () => {
          aborts.push(path);
          reject(options.signal!.reason);
        },
        { once: true },
      );
    });
  });
  vi.stubGlobal("fetch", fetch);
  await expect(verify(result.digest)).rejects.toThrow(/HTTP 404/);
  expect(fetch).toHaveBeenCalledTimes(9);
  expect(aborts).toHaveLength(7);
});
