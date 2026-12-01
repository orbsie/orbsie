import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { assetManifest, catalogAssetIds } from "../src/lib/asset-catalog";
import { readCatalogProvenance } from "../src/lib/catalog-provenance-client";
import {
  packCatalogAssets,
  USED_CATALOG_PATH,
} from "../src/lib/catalog-provenance";
import { catalogProvenanceForIds } from "../src/lib/server/catalog-provenance";

const id = "kenney.nature.tree-default";

afterEach(() => vi.unstubAllGlobals());

it("requests only referenced IDs and verifies the downloaded model and license", async () => {
  const metadata = catalogProvenanceForIds([id]);
  const source = metadata.sources[0];
  const license = await readFile(source.license.textFile);
  const fetcher = vi.fn(async () =>
    Response.json({
      ...metadata,
      licenseKey: "sha256",
      licenseBytes: { [source.license.textSha256]: license.toString("base64") },
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await readCatalogProvenance([id, id], {
    includeLicenses: true,
  });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    "/api/catalog/provenance",
    expect.objectContaining({
      body: JSON.stringify({
        assetIds: [id],
        includeLicenses: true,
        licenseKey: "sha256",
      }),
    }),
  );
  const files = await packCatalogAssets(result.provenance, (path) => {
    const text = result.licenses.get(path);
    return text ? Promise.resolve(text) : readFile(`public/${path}`);
  });
  expect(Buffer.from(files[source.license.textFile])).toEqual(license);
  expect(
    JSON.parse(new TextDecoder().decode(files[USED_CATALOG_PATH])),
  ).toEqual(metadata);
});

it("rejects metadata that disagrees with the approved playback record", async () => {
  const metadata = catalogProvenanceForIds([id]);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        ...metadata,
        assets: [{ ...metadata.assets[0], sha256: "0".repeat(64) }],
        licenseBytes: {},
      }),
    ),
  );
  await expect(readCatalogProvenance([id])).rejects.toThrow(
    "invalid source or license",
  );
});

it("decodes a shared hash once and expands it to every approved source path", async () => {
  const ids = catalogAssetIds.slice(0, 28);
  const metadata = catalogProvenanceForIds(ids);
  const bytes = Buffer.alloc(10_000, 65);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const assets = metadata.assets.map((asset, index) => ({
    ...asset,
    sourceId: `fixture.source-${index}`,
  }));
  const template = metadata.sources[0];
  const sources = assets.map((asset, index) => ({
    ...template,
    sourceId: asset.sourceId,
    license: {
      ...template.license,
      spdx: "CC0-1.0",
      textFile: `assets/catalog/licenses/fixture-${index}.txt`,
      textSha256: hash,
    },
  }));
  const fetcher = vi.fn(async () =>
    Response.json({
      ...metadata,
      assets,
      sources,
      licenseKey: "sha256",
      licenseBytes: { [hash]: bytes.toString("base64") },
    }),
  );
  vi.stubGlobal("fetch", fetcher);

  const result = await readCatalogProvenance(ids, { includeLicenses: true });

  expect(result.licenses.size).toBe(28);
  expect([...result.licenses.keys()].sort()).toEqual(
    sources.map((source) => source.license.textFile).sort(),
  );
  const decoded = result.licenses.get(sources[0].license.textFile);
  expect(decoded).toEqual(new Uint8Array(bytes));
  expect(
    sources.every(
      (source) => result.licenses.get(source.license.textFile) === decoded,
    ),
  ).toBe(true);
});

it("accepts legacy path-keyed responses and rejects missing or malformed licenses", async () => {
  const metadata = catalogProvenanceForIds([id]);
  const source = metadata.sources[0];
  const license = await readFile(source.license.textFile);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        ...metadata,
        licenseBytes: { [source.license.textFile]: license.toString("base64") },
      }),
    ),
  );
  const legacy = await readCatalogProvenance([id], { includeLicenses: true });
  expect(legacy.licenses.get(source.license.textFile)).toEqual(
    new Uint8Array(license),
  );

  for (const licenseBytes of [
    {},
    { [source.license.textSha256]: "%%%" },
    {
      [source.license.textSha256]: license.toString("base64"),
      "unrequested-digest": license.toString("base64"),
    },
  ]) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          ...metadata,
          licenseKey: "sha256",
          licenseBytes,
        }),
      ),
    );
    await expect(
      readCatalogProvenance([id], { includeLicenses: true }),
    ).rejects.toThrow("invalid source or license");
  }
});

it("rejects conflicting license hashes assigned to one approved path", async () => {
  const metadata = catalogProvenanceForIds([
    id,
    "assetquest.mushroom.fly-agaric-basic",
  ]);
  const sources = metadata.sources.map((source) => ({
    ...source,
    license: {
      ...source.license,
      textFile: "assets/catalog/licenses/shared.txt",
    },
  }));
  const license = await readFile(metadata.sources[0].license.textFile);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        ...metadata,
        sources,
        licenseKey: "sha256",
        licenseBytes: Object.fromEntries(
          metadata.sources.map((source) => [
            source.license.textSha256,
            license.toString("base64"),
          ]),
        ),
      }),
    ),
  );

  await expect(
    readCatalogProvenance([id, "assetquest.mushroom.fly-agaric-basic"], {
      includeLicenses: true,
    }),
  ).rejects.toThrow("invalid source or license");
});

it("keeps procedural-only exports independent of catalog lookup", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const { provenance } = await readCatalogProvenance([]);
  expect(provenance.assets).toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
});
