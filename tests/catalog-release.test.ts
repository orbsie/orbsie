import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { POST as playback } from "../src/app/api/catalog/playback/route";
import { POST as search } from "../src/app/api/catalog/search/route";
import { assetManifest, findCatalogAsset } from "../src/lib/asset-catalog";
import { assetGeometrySchema } from "../src/lib/protocol";
import { catalogProvenanceForIds } from "../src/lib/server/catalog-provenance";
import { catalogScopeForHostedAuthoring } from "../src/lib/server/asset-generation-context";
import { ensureCatalogRelease } from "../src/lib/server/catalog-release";
import { isKnownPublicationPath } from "../src/lib/server/publication-artifact";

const store = vi.hoisted(() => ({ pointer: vi.fn(), snapshot: vi.fn() }));
vi.mock("../src/lib/server/catalog-object-storage", async (original) => ({
  ...(await original<
    typeof import("../src/lib/server/catalog-object-storage")
  >()),
  readCatalogReleasePointer: store.pointer,
  readCatalogReleaseSnapshot: store.snapshot,
}));

const baseAsset = assetManifest.assets.find(
  (asset) => asset.storage === "gcs",
)!;
const source = assetManifest.sources.find(
  (candidate) => candidate.sourceId === baseAsset.sourceId,
)!;
const sample = (name: string) => {
  const sha256 = createHash("sha256").update(name).digest("hex");
  return {
    ...baseAsset,
    id: `fixtures.catalog.${name.toLowerCase()}`,
    path: `/models/catalog/${sha256}.glb`,
    sha256,
    label: name,
    tags: [name],
    promptSummary: `${name} fixture subject.`,
  };
};
const encode = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));
const setRelease = (
  version: string,
  assets: ReturnType<typeof sample>[],
  searchIds: string[],
) => {
  const bytes = encode({
    schemaVersion: "orbsie.catalog-release/v1",
    previous: null,
    version,
    sources: [source],
    assets,
    searchIds,
  });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  store.pointer.mockResolvedValue(encode({ schemaVersion: 1, sha256 }));
  store.snapshot.mockResolvedValue(bytes);
  return sha256;
};
const origin = "http://localhost:3173";
const request = (endpoint: string, data: unknown) =>
  new Request(origin + endpoint, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("promotes and rolls back search without withdrawing approved assets from existing worlds", async () => {
  vi.stubEnv("ORBSIE_VERSIONED_CATALOG", "1");
  vi.stubEnv("GCS_BUCKET", "fixture");
  vi.stubEnv("GCP_WORKLOAD_IDENTITY_PROVIDER", "fixture");
  vi.stubEnv("BETTER_AUTH_URL", origin);
  const clock = vi.spyOn(Date, "now").mockReturnValue(20_000);
  const alpha = sample("Nacreous");
  const beta = sample("Obsidian");
  const version = setRelease("first-version", [alpha], [alpha.id]);

  await Promise.all([ensureCatalogRelease(), ensureCatalogRelease()]);
  expect(store.pointer).toHaveBeenCalledTimes(1);
  expect(store.snapshot).toHaveBeenCalledExactlyOnceWith(version);
  expect(findCatalogAsset(alpha.id)).toEqual(alpha);

  clock.mockReturnValue(60_000);
  setRelease("second-version", [alpha, beta], [alpha.id, beta.id]);
  let response = await search(
    request("/api/catalog/search", { query: "Obsidian" }),
  );
  expect(await response.json()).toMatchObject({
    version: "second-version",
    assets: [{ id: beta.id }],
  });

  clock.mockReturnValue(100_000);
  const rollback = setRelease("rollback", [alpha, beta], [alpha.id]);
  response = await search(
    request("/api/catalog/search", { query: "Obsidian" }),
  );
  expect(await response.json()).toMatchObject({
    releaseSha256: rollback,
    assets: [],
  });
  expect(
    assetGeometrySchema.safeParse({ kind: "asset", assetId: beta.id }).success,
  ).toBe(true);
  expect(isKnownPublicationPath(beta.path.slice(1))).toBe(true);
  const descriptor = await playback(
    request("/api/catalog/playback", { assetIds: [beta.id] }),
  );
  expect(await descriptor.json()).toMatchObject({
    assets: [{ id: beta.id, sha256: beta.sha256 }],
  });
  expect(catalogProvenanceForIds([beta.id])).toMatchObject({
    assets: [beta],
    sources: [source],
  });

  const scope = catalogScopeForHostedAuthoring({
    project: { entities: [{ geometry: { kind: "asset", assetId: beta.id } }] },
    prompt: "Place another Nacreous here",
  });
  expect(scope).toMatchObject({ assets: [alpha, beta], searchIds: [alpha.id] });

  clock.mockReturnValue(140_000);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  setRelease(
    "invalid",
    [{ ...alpha, label: "Attempted overwrite" }, beta],
    [beta.id],
  );
  response = await search(
    request("/api/catalog/search", { query: "Obsidian" }),
  );
  expect(await response.json()).toMatchObject({
    version: "rollback",
    assets: [],
  });
  expect(findCatalogAsset(alpha.id)).toEqual(alpha);
});
