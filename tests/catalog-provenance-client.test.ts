import { readFile } from "node:fs/promises";
import { afterEach, expect, it, vi } from "vitest";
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
      licenseBytes: { [source.license.textFile]: license.toString("base64") },
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await readCatalogProvenance([id, id], {
    includeLicenses: true,
  });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    "/api/catalog/provenance",
    expect.objectContaining({
      body: JSON.stringify({ assetIds: [id], includeLicenses: true }),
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

it("keeps procedural-only exports independent of catalog lookup", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const { provenance } = await readCatalogProvenance([]);
  expect(provenance.assets).toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
});
