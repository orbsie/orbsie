import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assetManifest, catalogAssets } from "../src/lib/asset-catalog";
import {
  DEFAULT_PLAYBACK_ASSET_BYTE_LIMIT,
  MAX_WORLD_PLAYBACK_ASSETS,
  installWorldPlaybackAssets,
  isAssetId,
  parsePlaybackAsset,
  requirePlaybackAsset,
} from "../src/lib/asset-playback-catalog";

const allIds = catalogAssets.map(({ id }) => id);
const fullUsedAssets = {
  schemaVersion: assetManifest.schemaVersion,
  assets: catalogAssets,
  sources: assetManifest.sources,
};

function usedAssets(assets: unknown[]) {
  return {
    schemaVersion: "orbsie.asset-catalog/v1",
    assets,
    sources: [],
  };
}

function record(id: string) {
  return catalogAssets.find((asset) => asset.id === id)!;
}

const tree = record("kenney.nature.tree-default");
const bridge = record("kenney.nature.bridge-wood");

describe("scoped world playback asset registry", () => {
  beforeEach(() => {
    installWorldPlaybackAssets(fullUsedAssets, allIds);
  });

  afterEach(() => {
    installWorldPlaybackAssets(fullUsedAssets, allIds);
  });

  it("installs a real used-assets subset and retains only playback metadata", () => {
    installWorldPlaybackAssets(usedAssets([tree, bridge]), [
      tree.id,
      bridge.id,
    ]);

    expect(requirePlaybackAsset(bridge.id)).toEqual({
      id: bridge.id,
      path: bridge.path,
      sizeBytes: bridge.sizeBytes,
      sha256: bridge.sha256,
      bounds: { min: bridge.bounds.min, max: bridge.bounds.max },
      tags: ["bridge", "platform"],
    });
    expect(isAssetId(tree.id)).toBe(true);
    expect(isAssetId("kenney.nature.tree-pine-tall-a")).toBe(false);
    expect(requirePlaybackAsset(bridge.id)).not.toHaveProperty("sourceId");
  });

  it("rejects extra and missing world asset records", () => {
    expect(() =>
      installWorldPlaybackAssets(usedAssets([tree, bridge]), [tree.id]),
    ).toThrow("World asset metadata does not match the selected assets.");
    expect(() =>
      installWorldPlaybackAssets(usedAssets([tree]), [tree.id, bridge.id]),
    ).toThrow("World asset metadata does not match the selected assets.");
  });

  it("rejects duplicate expected IDs, record IDs, and paths", () => {
    expect(() =>
      installWorldPlaybackAssets(usedAssets([tree]), [tree.id, tree.id]),
    ).toThrow("World asset metadata contains duplicate asset IDs.");

    const duplicateId = { ...bridge, id: tree.id };
    expect(() =>
      installWorldPlaybackAssets(usedAssets([tree, duplicateId]), [
        tree.id,
        bridge.id,
      ]),
    ).toThrow("World asset metadata contains duplicate asset IDs.");

    const duplicatePath = { ...bridge, path: tree.path };
    expect(() =>
      installWorldPlaybackAssets(usedAssets([tree, duplicatePath]), [
        tree.id,
        bridge.id,
      ]),
    ).toThrow("World asset metadata contains duplicate asset paths.");
  });

  it.each([
    ["zero size", { sizeBytes: 0 }],
    ["oversized file", { sizeBytes: DEFAULT_PLAYBACK_ASSET_BYTE_LIMIT + 1 }],
    ["invalid digest", { sha256: "not-a-sha256" }],
    ["reversed bounds", { bounds: { min: [2, 0, 0], max: [1, 1, 1] } }],
    [
      "non-finite bounds",
      { bounds: { min: [0, 0, Infinity], max: [1, 1, 1] } },
    ],
    ["absolute URL", { path: "https://example.com/model.glb" }],
    ["case-insensitive URL scheme", { path: "HTTPS://example.com/model.glb" }],
    ["protocol-relative URL", { path: "//example.com/model.glb" }],
    ["traversal", { path: "/models/../secret.glb" }],
    ["dot-dot substring", { path: "/models/kenney/tree..old.glb" }],
    ["encoded traversal", { path: "/models/%2e%2e/secret.glb" }],
    ["uppercase encoded traversal", { path: "/models/%2E%2e/secret.glb" }],
  ])("rejects malformed playback metadata: %s", (_label, change) => {
    expect(() => parsePlaybackAsset({ ...tree, ...change })).toThrow(
      "A world asset record is invalid.",
    );
  });

  it("checks asset-count limits before traversing registry contents", () => {
    const tooManyIds = Array.from(
      { length: MAX_WORLD_PLAYBACK_ASSETS + 1 },
      (_, index) => `world.asset-${index}`,
    );
    expect(() =>
      installWorldPlaybackAssets(usedAssets([]), tooManyIds),
    ).toThrow("This world contains too many catalog assets.");
    expect(() =>
      installWorldPlaybackAssets(
        usedAssets(new Array(MAX_WORLD_PLAYBACK_ASSETS + 1)),
        [],
      ),
    ).toThrow("This world contains too many catalog assets.");
  });

  it("leaves the current registry intact when an installation fails", () => {
    installWorldPlaybackAssets(usedAssets([tree]), [tree.id]);
    const installedTree = requirePlaybackAsset(tree.id);

    expect(() =>
      installWorldPlaybackAssets(usedAssets([{ ...bridge, sha256: "bad" }]), [
        bridge.id,
      ]),
    ).toThrow("A world asset record is invalid.");

    expect(requirePlaybackAsset(tree.id)).toBe(installedTree);
    expect(isAssetId(bridge.id)).toBe(false);
  });

  it("supports asset-free procedural worlds and later registry installation", () => {
    installWorldPlaybackAssets(usedAssets([]), []);
    expect(isAssetId(tree.id)).toBe(false);
    expect(() => requirePlaybackAsset(tree.id)).toThrow(
      '[asset-catalog] unknown catalog asset ID "kenney.nature.tree-default"',
    );

    installWorldPlaybackAssets(usedAssets([bridge]), [bridge.id]);
    expect(requirePlaybackAsset(bridge.id).id).toBe(bridge.id);
  });
});
