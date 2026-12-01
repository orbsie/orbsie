import { afterEach, expect, it, vi } from "vitest";
import {
  addEditorPlaybackAssets,
  isAssetId,
  requirePlaybackAsset,
} from "../src/lib/asset-playback-catalog";
import {
  resolveEditorCatalogForCommands,
  resolveEditorCatalogForProjects,
} from "../src/lib/editor-catalog";
import { assetGeometrySchema } from "../src/lib/protocol";

const makeAsset = (id: string) => ({
  id,
  path: `/models/editor-test/${id.split(".").at(-1)}.glb`,
  sizeBytes: 800,
  sha256: "4".repeat(64),
  bounds: { min: [-1, 0, -1], max: [1, 2, 1] },
  tags: ["platform"],
});
const manifest = (...assets: ReturnType<typeof makeAsset>[]) => ({
  schemaVersion: "orbsie.asset-catalog/v1",
  assets,
});

afterEach(() => vi.unstubAllGlobals());

it("resolves only missing exact asset IDs before strict scene validation", async () => {
  const asset = makeAsset("editor.test.trim");
  const geometry = { kind: "asset", assetId: asset.id };
  const project = {
    entities: [
      { geometry },
      { geometry },
      { geometry: { kind: "asset", assetId: "kenney.nature.tree-default" } },
      { geometry: { kind: "custom", assetId: "ignored.model" } },
    ],
  };
  const fetcher = vi.fn(async (_path: string, _options: RequestInit) =>
    Response.json(manifest(asset)),
  );
  vi.stubGlobal("fetch", fetcher);

  expect(assetGeometrySchema.safeParse(geometry).success).toBe(false);
  expect(resolveEditorCatalogForProjects([{ entities: [] }])).toBeUndefined();
  await resolveEditorCatalogForProjects([project]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe("/api/catalog/playback");
  expect(JSON.parse(fetcher.mock.calls[0][1].body as string)).toEqual({
    assetIds: [asset.id],
  });
  expect(assetGeometrySchema.safeParse(geometry).success).toBe(true);
  expect(requirePlaybackAsset(asset.id)).toEqual(asset);
  expect(
    resolveEditorCatalogForCommands([{ type: "set_geometry", geometry }]),
  ).toBeUndefined();
});

it("leaves established and unregistered assets untouched after a conflicting batch", () => {
  const oldAsset = makeAsset("editor.test.unchanged");
  const fresh = makeAsset("editor.test.new");
  addEditorPlaybackAssets(manifest(oldAsset), [oldAsset.id]);
  expect(() =>
    addEditorPlaybackAssets(manifest(fresh, { ...oldAsset, sizeBytes: 1600 }), [
      fresh.id,
      oldAsset.id,
    ]),
  ).toThrow(/changed while this world was open/);
  expect(isAssetId(fresh.id)).toBe(false);
  expect(requirePlaybackAsset(oldAsset.id)).toEqual(oldAsset);
});

it("rejects mismatched and aborted lookup batches before registering anything", async () => {
  const asset = makeAsset("editor.test.curve");
  const unexpected = makeAsset("editor.test.unexpected");
  const input = [
    { type: "set_geometry", geometry: { kind: "asset", assetId: asset.id } },
  ];
  const abort = new AbortController();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(manifest(unexpected)))
    .mockImplementationOnce(async () => {
      abort.abort();
      return Response.json(manifest(asset));
    });
  vi.stubGlobal("fetch", fetcher);

  await expect(resolveEditorCatalogForCommands(input)).rejects.toThrow(
    /could not be loaded/,
  );
  await expect(
    resolveEditorCatalogForCommands(input, abort.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(isAssetId(asset.id)).toBe(false);
  expect(isAssetId(unexpected.id)).toBe(false);
});
