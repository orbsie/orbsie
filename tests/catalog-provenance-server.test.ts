import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { assetManifest } from "../src/lib/asset-catalog";
import type { CatalogProvenance } from "../src/lib/catalog-provenance";
import { MAX_CATALOG_LICENSE_TRANSPORT_BYTES } from "../src/lib/catalog-provenance";

const { licenseFixture } = vi.hoisted(() => ({
  licenseFixture: new Uint8Array(10_000).fill(65),
}));

vi.mock("../src/lib/server/catalog-files", () => ({
  readCatalogLicense: vi.fn(async () => licenseFixture),
}));

import { readCatalogLicense } from "../src/lib/server/catalog-files";
import { catalogProvenanceResponseForSelection } from "../src/lib/server/catalog-provenance";

const sharedHash = createHash("sha256").update(licenseFixture).digest("hex");

function fixture(count: number): CatalogProvenance {
  const template = assetManifest.sources[0];
  const sources = Array.from({ length: count }, (_, index) => ({
    ...template,
    sourceId: `fixture.source-${index}`,
    license: {
      ...template.license,
      spdx: "CC0-1.0",
      name: "CC0 1.0 Universal",
      textFile: `assets/catalog/licenses/fixture-${index}.txt`,
      textSha256: sharedHash,
    },
  }));
  const assets = Array.from({ length: count }, (_, index) => ({
    ...assetManifest.assets[index],
    sourceId: `fixture.source-${index}`,
  }));
  return {
    schemaVersion: assetManifest.schemaVersion,
    catalogVersion: assetManifest.catalogVersion,
    assets,
    sources,
  };
}

beforeEach(() => vi.mocked(readCatalogLicense).mockClear());

it("transports one verified CC0 license copy for 28 approved source records", async () => {
  const provenance = fixture(28);
  const base64 = Buffer.from(licenseFixture).toString("base64");

  expect(
    Buffer.byteLength(base64, "ascii") * provenance.sources.length,
  ).toBeGreaterThan(MAX_CATALOG_LICENSE_TRANSPORT_BYTES);

  const response = await catalogProvenanceResponseForSelection(
    provenance,
    true,
    "sha256",
  );

  expect(response.licenseKey).toBe("sha256");
  expect(response.sources).toHaveLength(28);
  expect(response.licenseBytes).toEqual({ [sharedHash]: base64 });
  expect(readCatalogLicense).toHaveBeenCalledExactlyOnceWith(
    provenance.sources[0],
  );
});

it("keeps a single-source legacy response keyed by its exact approved path", async () => {
  const provenance = fixture(1);
  const response = await catalogProvenanceResponseForSelection(
    provenance,
    true,
  );

  expect(response.licenseKey).toBeUndefined();
  expect(response.licenseBytes).toEqual({
    [provenance.sources[0].license.textFile]:
      Buffer.from(licenseFixture).toString("base64"),
  });
  expect(readCatalogLicense).toHaveBeenCalledExactlyOnceWith(
    provenance.sources[0],
  );
});

it("rejects a path that declares conflicting license hashes before reading", async () => {
  const provenance = fixture(2);
  const sources = provenance.sources.map((source, index) => ({
    ...source,
    license: {
      ...source.license,
      textFile: "assets/catalog/licenses/shared.txt",
      textSha256: index === 0 ? sharedHash : "0".repeat(64),
    },
  }));

  await expect(
    catalogProvenanceResponseForSelection(
      { ...provenance, sources },
      true,
      "sha256",
    ),
  ).rejects.toThrow("conflicting content");
  expect(readCatalogLicense).not.toHaveBeenCalled();
});
