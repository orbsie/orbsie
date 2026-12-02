import { mkdtempSync, readFileSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "../src/app/api/materials/[file]/route";
import {
  CatalogObjectStorageError,
  readCatalogObject,
} from "../src/lib/server/catalog-object-storage";
import { surfaceMaterials } from "../src/lib/surface-materials";

vi.mock("../src/lib/server/catalog-object-storage", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../src/lib/server/catalog-object-storage")
  >()),
  readCatalogObject: vi.fn(),
}));

const cloudMaterial = surfaceMaterials.find(
  ({ storage }) => storage === "gcs",
)!;
const localMaterial = surfaceMaterials.find(
  ({ storage }) => storage !== "gcs",
)!;
const request = new Request("https://orbsie.test/materials");
const sourceRoot = process.cwd();
const packagedRoot = mkdtempSync(join(tmpdir(), "orbsie-material-deployment-"));

function read(file: string) {
  return GET(request, { params: Promise.resolve({ file }) });
}

beforeEach(() => vi.spyOn(process, "cwd").mockReturnValue(packagedRoot));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
afterAll(() => rmdirSync(packagedRoot));

it("serves only an allowlisted material with its immutable content identity", async () => {
  const bytes = readFileSync(
    join(sourceRoot, "assets/surface-materials", `${cloudMaterial.sha256}.pbr`),
  );
  vi.mocked(readCatalogObject).mockResolvedValue(bytes);

  const response = await read(`${cloudMaterial.sha256}.pbr`);

  expect(response.status).toBe(200);
  expect(response.headers.get("etag")).toBe(`"sha256-${cloudMaterial.sha256}"`);
  expect(response.headers.get("cache-control")).toContain("immutable");
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  expect(readCatalogObject).toHaveBeenCalledExactlyOnceWith(
    "material",
    cloudMaterial.sha256,
    cloudMaterial.bytes,
  );
});

it("reads a checked-in cloud material in a local production build without credentials", async () => {
  vi.mocked(process.cwd).mockReturnValue(sourceRoot);
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("NODE_ENV", "production");
  const file = `${cloudMaterial.sha256}.pbr`;
  const response = await read(file);

  expect(response.status).toBe(200);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(
    readFileSync(`assets/surface-materials/${file}`),
  );
  expect(readCatalogObject).not.toHaveBeenCalled();
});

it("rejects unknown, malformed, and static file requests without using cloud storage", async () => {
  for (const file of [
    "../anything.pbr",
    `${"0".repeat(64)}.pbr`,
    `${localMaterial.sha256}.pbr`,
  ]) {
    const response = await read(file);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
  expect(readCatalogObject).not.toHaveBeenCalled();
});

it("excludes private errors and cache directives on temporary storage failures", async () => {
  vi.mocked(readCatalogObject).mockRejectedValue(
    new CatalogObjectStorageError(404, "private object location"),
  );
  const response = await read(`${cloudMaterial.sha256}.pbr`);
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    error: "A surface material is temporarily unavailable.",
  });
});
