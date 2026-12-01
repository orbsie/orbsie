import { readFile } from "node:fs/promises";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "../src/app/models/catalog/[file]/route";
import { assetManifest } from "../src/lib/asset-catalog";
import { packCatalogAssets } from "../src/lib/catalog-provenance";
import { catalogFileReader } from "../src/lib/server/catalog-files";
import { CatalogObjectStorageError } from "../src/lib/server/catalog-object-storage";

const cloud = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("../src/lib/server/catalog-object-storage", async (original) => ({
  ...(await original<
    typeof import("../src/lib/server/catalog-object-storage")
  >()),
  readCatalogObject: cloud.read,
}));

const selected = assetManifest.assets.find(({ storage }) => storage === "gcs")!;
const request = (file: string) =>
  GET(new Request("http://localhost/models/catalog/" + file), {
    params: Promise.resolve({ file }),
  });

beforeEach(() => {
  cloud.read.mockReset();
});

it("serves approved model bytes at the immutable same-origin path", async () => {
  const bytes = new Uint8Array(selected.sizeBytes).fill(42);
  cloud.read.mockResolvedValue(bytes);
  const response = await request(`${selected.sha256}.glb`);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("immutable");
  expect(response.headers.get("etag")).toBe(`"sha256-${selected.sha256}"`);
  expect(response.headers.get("content-type")).toBe("model/gltf-binary");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  expect(cloud.read).toHaveBeenCalledExactlyOnceWith(
    "model",
    selected.sha256,
    selected.sizeBytes,
  );
});

it("rejects unknown digests before storage and prevents caching failures", async () => {
  const unknown = await request(`${"0".repeat(64)}.glb`);
  expect(unknown.status).toBe(404);
  expect(cloud.read).not.toHaveBeenCalled();
  cloud.read.mockRejectedValue(
    new CatalogObjectStorageError(502, "Catalog object could not be read."),
  );
  const failed = await request(`${selected.sha256}.glb`);
  expect(failed.status).toBe(502);
  expect(failed.headers.get("cache-control")).toBe("no-store");
});

it("packages cloud and checked-in model and license bytes for offline publication", async () => {
  const [local, example] = assetManifest.assets;
  const sourceFor = (sourceId: string) =>
    assetManifest.sources.find((source) => source.sourceId === sourceId)!;
  const localSource = sourceFor(local.sourceId);
  const model = {
    ...example,
    path: `/models/catalog/${example.sha256}.glb`,
    storage: "gcs" as const,
    sourceId: "cloud-example",
  };
  const source = {
    ...sourceFor(example.sourceId),
    sourceId: model.sourceId,
    license: {
      ...sourceFor(example.sourceId).license,
      storage: "gcs" as const,
      textFile: "assets/catalog/licenses/cloud-example-LICENSE.txt",
    },
  };

  const modelBytes = await readFile(`public${example.path}`);
  const licenseBytes = await readFile(localSource.license.textFile);
  cloud.read.mockImplementation((kind) =>
    Promise.resolve(kind === "model" ? modelBytes : licenseBytes),
  );
  const provenance = {
    schemaVersion: assetManifest.schemaVersion,
    catalogVersion: assetManifest.catalogVersion,
    assets: [model, local],
    sources: [source, localSource],
  };
  const files = await packCatalogAssets(
    provenance,
    catalogFileReader(provenance),
  );
  expect(files[model.path.slice(1)]).toEqual(modelBytes);
  expect(files[source.license.textFile]).toEqual(licenseBytes);
  expect(files[local.path.slice(1)]).toEqual(
    await readFile(`public${local.path}`),
  );
  expect(files[localSource.license.textFile]).toEqual(licenseBytes);
  expect(cloud.read.mock.calls).toEqual([
    ["model", model.sha256, model.sizeBytes],
    ["license", source.license.textSha256, undefined],
  ]);
});
