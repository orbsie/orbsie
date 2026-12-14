import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Matrix4, PerspectiveCamera, Sphere, Vector3 } from "three";
import { catalogDetailGeometrySha256 } from "../src/lib/catalog-detail-geometry.mjs";
import { parseCatalogGlb } from "../scripts/lib/catalog-glb-inspection.mjs";
import { packCatalogGlb } from "../scripts/lib/catalog-glb-atlas.mjs";
import { catalogSurfaceFixture } from "./fixtures/catalog-material-surface";
import {
  CATALOG_DETAIL_FAMILY,
  expandCatalogDetailAssets,
  parseCatalogDetailFamily,
} from "../src/lib/catalog-detail-family.mjs";
import {
  CatalogDetailBudget,
  catalogDetailDevice,
  catalogDetailReservationBytes,
  catalogDetailTier,
  projectedCatalogDetailPixels,
} from "../src/lib/catalog-detail-selection";
import {
  installWorldPlaybackAssets,
  addEditorPlaybackAssets,
  isAssetId,
  requirePlaybackAsset,
} from "../src/lib/asset-playback-catalog";
import {
  catalogProvenanceModelFiles,
  packCatalogAssets,
  type CatalogProvenance,
} from "../src/lib/catalog-provenance";
import {
  assetManifest,
  installCatalogRelease,
  type CatalogAsset,
} from "../src/lib/asset-catalog";

function family(id = "fixture.texture-rock") {
  const files = new Map<string, Uint8Array>();
  const variants = (["mobile", "standard", "hero"] as const).map(
    (tier, index) => {
      const assetId = tier === "mobile" ? id : `${id}.${tier}`;
      const bytes = new TextEncoder().encode(assetId);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const path = `/models/catalog/${sha256}.glb`;
      files.set(path.slice(1), bytes);
      return {
        tier,
        assetId,
        path,
        sha256,
        sizeBytes: bytes.length,
        decodedTextureBytes: [1.5, 6, 18][index] * 1024 * 1024,
      };
    },
  );
  const detailFamily = parseCatalogDetailFamily({
    schemaVersion: CATALOG_DETAIL_FAMILY,
    geometrySha256: "f".repeat(64),
    variants,
  });
  const mobile = variants[0];
  const asset: CatalogAsset = {
    id,
    label: "Fixture rock",
    sourceId: "fixture",
    format: "glb",
    path: mobile.path,
    sha256: mobile.sha256,
    sizeBytes: mobile.sizeBytes,
    bounds: {
      min: [-1, 0, -1],
      max: [1, 1, 1],
      size: [2, 1, 2],
      origin: "Source pivot",
    },
    gltf: {
      version: "2.0",
      meshes: 1,
      nodes: 1,
      primitives: 1,
      triangles: 1,
      vertices: 3,
      materials: ["rock"],
      textureCount: 3,
      embeddedTextures: true,
      animationCount: 0,
    },
    scale: {
      axis: "Y-up",
      units: "meters",
      sourceToRuntime: 1,
      normalization: "Identity",
    },
    collision: { recommended: "box", source: "source bounds", embedded: false },
    tags: [],
    detailFamily,
  };
  const manifest: CatalogProvenance = {
    schemaVersion: "orbsie.asset-catalog/v1",
    catalogVersion: "fixture",
    assets: [asset],
    sources: [],
  };
  return { asset, variants, files, manifest };
}

describe("catalog detail families", () => {
  it("reserves physical variant identities in the server catalog as well as playback", () => {
    const { asset, variants } = family("fixture.server-detail-rock");
    const source = assetManifest.sources[0];
    const canonical = {
      ...asset,
      sourceId: source.sourceId,
      promptSummary: "A texture detail fixture rock.",
    };
    installCatalogRelease({
      version: "server-detail",
      assets: [canonical],
      sources: [source],
      searchIds: [canonical.id],
    });
    const conflict = {
      ...canonical,
      id: variants[1].assetId,
      path: "/models/catalog/" + "e".repeat(64) + ".glb",
      sha256: "e".repeat(64),
      detailFamily: undefined,
    };
    expect(() =>
      installCatalogRelease({
        version: "server-detail-conflict",
        assets: [conflict],
        sources: [source],
        searchIds: [conflict.id],
      }),
    ).toThrow(/conflicting catalog/);
    expect(() =>
      installCatalogRelease({
        version: "server-detail-batch-conflict",
        assets: [canonical, conflict],
        sources: [source],
        searchIds: [canonical.id],
      }),
    ).toThrow(/conflicting catalog/);
  });

  it("keeps variant IDs private to playback and emits byte-identical physical assets in world exports", async () => {
    const { asset, variants, files, manifest } = family();
    installWorldPlaybackAssets(manifest, [asset.id]);
    expect(isAssetId(asset.id)).toBe(true);
    expect(isAssetId(variants[1].assetId)).toBe(false);
    expect(requirePlaybackAsset(variants[2].assetId).sha256).toEqual(
      variants[2].sha256,
    );
    expect(expandCatalogDetailAssets(asset).map(({ id }) => id)).toEqual(
      variants.map(({ assetId }) => assetId),
    );
    const packed = await packCatalogAssets(manifest, async (path) =>
      files.get(path)!,
    );
    for (const [path, bytes] of files) expect(packed[path]).toEqual(bytes);
    expect(
      JSON.parse(
        new TextDecoder().decode(packed["assets/catalog/used-assets.json"]),
      ).assets,
    ).toHaveLength(1);
  });

  it("binds exact geometry and pivot independently of embedded texture bytes", async () => {
    const bytes = await catalogSurfaceFixture();
    const identity = await catalogDetailGeometrySha256(bytes);
    const { json, binary } = parseCatalogGlb(bytes);
    const imageView = json.bufferViews[json.images[0].bufferView];
    const changedTexture = Buffer.from(binary);
    changedTexture[imageView.byteOffset + imageView.byteLength - 1] ^= 1;
    expect(
      await catalogDetailGeometrySha256(packCatalogGlb(json, changedTexture)),
    ).toBe(identity);
    const changedMesh = Buffer.from(binary);
    changedMesh[0] ^= 1;
    expect(
      await catalogDetailGeometrySha256(packCatalogGlb(json, changedMesh)),
    ).not.toBe(identity);
    json.nodes[0].translation = [1, 0, 0];
    expect(
      await catalogDetailGeometrySha256(
        packCatalogGlb(json, Buffer.from(binary)),
      ),
    ).not.toBe(identity);
  });

  it("fences alternate identities and detects tampered variants during packing", async () => {
    const { asset, variants, files, manifest } = family();
    expect(() =>
      parseCatalogDetailFamily({
        ...asset.detailFamily,
        variants: [
          variants[0],
          variants[1],
          { ...variants[2], sizeBytes: 2 * 1024 * 1024 + 1 },
        ],
      }),
    ).toThrow(/invalid catalog detail variant/i);
    expect(() =>
      installWorldPlaybackAssets(
        {
          ...manifest,
          assets: [{ ...asset, sha256: "e".repeat(64) }],
        },
        [asset.id],
      ),
    ).toThrow(/invalid/);
    await expect(
      packCatalogAssets(manifest, async (path) => {
        const bytes = files.get(path)!;
        return path === variants[2].path.slice(1)
          ? new Uint8Array(bytes.length)
          : bytes;
      }),
    ).rejects.toThrow(/integrity check/);
  });

  it("rejects physical variant IDs and source paths reused by another canonical record", () => {
    const { asset, variants, manifest } = family();
    installWorldPlaybackAssets(manifest, [asset.id]);
    const model = { ...asset, detailFamily: undefined };
    const input = (
      id: string,
      path: string,
      sha256: string,
      sizeBytes: number,
    ) => ({
      ...manifest,
      assets: [{ ...model, id, path, sha256, sizeBytes }],
    });
    expect(() =>
      addEditorPlaybackAssets(
        input(variants[1].assetId, "/models/other.glb", "0".repeat(64), 12),
        [variants[1].assetId],
      ),
    ).toThrow(/changed while/);
    expect(() =>
      addEditorPlaybackAssets(
        input(
          "fixture.other",
          variants[2].path,
          variants[2].sha256,
          variants[2].sizeBytes,
        ),
        ["fixture.other"],
      ),
    ).toThrow(/changed while/);
    expect(() =>
      addEditorPlaybackAssets(
        input("fixture.alias", asset.path, asset.sha256, asset.sizeBytes),
        ["fixture.alias"],
      ),
    ).toThrow(/changed while/);
    expect(requirePlaybackAsset(variants[2].assetId).sha256).toBe(
      variants[2].sha256,
    );
  });

  it("rejects overexpansion clearly before reading GLBs", async () => {
    const manifest = family().manifest;
    const assets = Array.from(
      { length: 54 },
      (_, index) => family(`fixture.detail-${index}`).asset,
    );
    const world = { ...manifest, assets };
    expect(() => catalogProvenanceModelFiles(world)).toThrow(
      /export model limit/,
    );
    let reads = 0;
    await expect(
      packCatalogAssets(world, async () => {
        reads++;
        return new Uint8Array();
      }),
    ).rejects.toThrow(/export model limit/);
    expect(reads).toBe(0);
    expect(() =>
      installWorldPlaybackAssets(
        world,
        assets.map(({ id }) => id),
      ),
    ).toThrow(/too many catalog assets/i);
  });

  it("selects tiers by projected coverage with hysteresis and a conservative device ceiling", () => {
    expect(catalogDetailTier(800, "mobile", "mobile")).toBe("mobile");
    expect(catalogDetailTier(238, "mobile", "hero")).toBe("mobile");
    expect(catalogDetailTier(240, "mobile", "hero")).toBe("standard");
    expect(catalogDetailTier(200, "standard", "hero")).toBe("standard");
    expect(catalogDetailTier(621, "standard", "hero")).toBe("hero");
    expect(catalogDetailTier(510, "hero", "hero")).toBe("hero");
    expect(catalogDetailTier(420, "hero", "hero")).toBe("standard");
    expect(catalogDetailTier(900, "hero", "standard")).toBe("standard");
    expect(catalogDetailDevice(390, true, 8, 8).ceiling).toBe("mobile");
    expect(catalogDetailDevice(1280, false, undefined, 12).ceiling).toBe(
      "standard",
    );

    const camera = new PerspectiveCamera(43, 4 / 3, 0.1, 300);
    camera.updateMatrixWorld();
    const sphere = new Sphere(new Vector3(), 1);
    const wide = projectedCatalogDetailPixels(
      sphere,
      new Matrix4().makeTranslation(0, 0, -13),
      camera,
      800,
      600,
      1,
    );
    const close = projectedCatalogDetailPixels(
      sphere,
      new Matrix4().makeTranslation(0, 0, -3),
      camera,
      800,
      600,
      1,
    );
    const offscreen = projectedCatalogDetailPixels(
      sphere,
      new Matrix4().makeTranslation(90, 0, -13),
      camera,
      800,
      600,
      1,
    );
    expect(wide).toBeLessThan(180);
    expect(close).toBeGreaterThan(620);
    expect(offscreen).toBe(0);
  });

  it("reserves the old and proposed upgrade across a swap and releases each exactly once", () => {
    const { variants } = family();
    const budget = new CatalogDetailBudget();
    const cap = catalogDetailDevice(1280, false, 8, 8).reservationBytes;
    const standard = catalogDetailReservationBytes(variants[1]);
    const hero = catalogDetailReservationBytes(variants[2]);
    const releaseStandard = budget.acquire(standard, cap)!;
    const releaseHero = budget.acquire(hero, cap)!;
    expect(budget.bytes).toBe(standard + hero);
    expect(budget.acquire(hero, cap)).toBeUndefined();
    releaseStandard();
    releaseStandard();
    expect(budget.bytes).toBe(hero);
    releaseHero();
    expect(budget.bytes).toBe(0);
  });
});
