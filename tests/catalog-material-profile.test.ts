import { createHash } from "node:crypto";
import {
  MeshStandardMaterial,
  NearestFilter,
  ClampToEdgeWrapping,
} from "three";
import { describe, expect, it } from "vitest";
import {
  inspectCatalogGlb,
  parseCatalogGlb,
} from "../scripts/lib/catalog-glb-inspection.mjs";
import { packCatalogGlb } from "../scripts/lib/catalog-glb-atlas.mjs";
import { catalogSurfaceFixture } from "./fixtures/catalog-material-surface";
import {
  CATALOG_SURFACE_PROFILE,
  parseCatalogMaterialProfile,
} from "../src/lib/catalog-material-profile.mjs";
import { parsePlaybackAsset } from "../src/lib/asset-playback-catalog";
import { packCatalogAssets } from "../src/lib/catalog-provenance";
import {
  applyCatalogSurface,
  catalogTextureBytes,
  createCatalogSurface,
} from "../src/lib/asset-texture";
import type { CatalogAsset } from "../src/lib/asset-catalog";

const options = { materialProfile: CATALOG_SURFACE_PROFILE };
const combined = parseCatalogMaterialProfile({
  schemaVersion: CATALOG_SURFACE_PROFILE,
  alphaCutoff: 0.5,
  emissiveMap: true,
});

describe("catalog static surface profile", () => {
  it("admits real cutout and emissive texels only with the explicit profile", async () => {
    const bytes = await catalogSurfaceFixture();
    await expect(inspectCatalogGlb(bytes)).rejects.toThrow(/only OPAQUE/);
    const { bounds, materialProfile, gltf } = await inspectCatalogGlb(
      bytes,
      options,
    );
    expect(materialProfile).toEqual(combined);
    expect(bounds.size).toEqual([2, 2, 0]);
    expect(gltf.textureCount).toBe(2);

    const emitter = await catalogSurfaceFixture({ mask: false });
    await expect(inspectCatalogGlb(emitter)).rejects.toThrow(/emissiveTexture/);
    await expect(inspectCatalogGlb(emitter, options)).resolves.toMatchObject({
      materialProfile: {
        schemaVersion: CATALOG_SURFACE_PROFILE,
        emissiveMap: true,
      },
    });
  });

  it("rejects blending, sampler drift, large maps and excessive checkerboard regions", async () => {
    const { json, binary } = parseCatalogGlb(await catalogSurfaceFixture());
    const mutate = (change: (value: any) => void) => {
      const document = structuredClone(json);
      change(document);
      return packCatalogGlb(document, Buffer.from(binary));
    };
    await expect(
      inspectCatalogGlb(
        mutate((document) => {
          document.materials[0].alphaMode = "BLEND";
        }),
        options,
      ),
    ).rejects.toThrow(/MASK alpha only/);
    await expect(
      inspectCatalogGlb(
        mutate((document) => {
          document.samplers[0].minFilter = 9729;
        }),
        options,
      ),
    ).rejects.toThrow(/nearest sampling/);
    await expect(
      inspectCatalogGlb(
        await catalogSurfaceFixture({ dimension: 129 }),
        options,
      ),
    ).rejects.toThrow(/dimension limit/);
    await expect(
      inspectCatalogGlb(
        await catalogSurfaceFixture({ dimension: 128, checkerboard: true }),
        options,
      ),
    ).rejects.toThrow(/region limit/);
    await expect(
      inspectCatalogGlb(
        await catalogSurfaceFixture({ dimension: 96, checkerboard: true }),
        options,
      ),
    ).rejects.toThrow(/region limit/);
    await expect(
      inspectCatalogGlb(
        await catalogSurfaceFixture({ dimension: 90, checkerboard: true }),
        options,
      ),
    ).rejects.toThrow(/prepared triangle limit/);
    await expect(
      inspectCatalogGlb(
        await catalogSurfaceFixture({ allOpaque: true }),
        options,
      ),
    ).rejects.toThrow(/declared cutout/);
  });

  it("pins the profile alongside byte-identical world export", async () => {
    const bytes = await catalogSurfaceFixture();
    const { bounds, materialProfile, gltf } = await inspectCatalogGlb(
      bytes,
      options,
    );
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const path = `/models/catalog/${sha256}.glb`;
    const asset: CatalogAsset = {
      id: "fixture.surface-maps",
      label: "Surface calibration",
      sourceId: "fixture",
      format: "glb",
      path,
      sizeBytes: bytes.byteLength,
      sha256,
      bounds: { ...bounds, origin: "Fixture origin" },
      tags: [],
      materialProfile,
      gltf,
      scale: {
        axis: "Y-up",
        sourceToRuntime: 1,
        units: "meter",
        normalization: "identity",
      },
      collision: {
        recommended: "visual-only",
        source: "fixture",
        embedded: false,
      },
    };
    expect(parsePlaybackAsset(asset).materialProfile).toEqual(combined);
    expect(() =>
      parsePlaybackAsset({ ...asset, sizeBytes: 2 * 1024 * 1024 + 1 }),
    ).toThrow(/record is invalid/);
    const packed = await packCatalogAssets(
      {
        schemaVersion: "orbsie.asset-catalog/v1",
        catalogVersion: "fixture",
        sources: [],
        assets: [asset],
      },
      async () => bytes,
    );
    expect(packed[path.slice(1)]).toEqual(bytes);
    expect(
      JSON.parse(
        Buffer.from(packed["assets/catalog/used-assets.json"]).toString(),
      ).assets[0].materialProfile,
    ).toEqual(combined);
  });

  it("counts the emission pixels and clears surface uniforms when a material is replaced", () => {
    const pixels = new Uint8Array([245, 102, 15, 255]);
    const texture = {
      pixels,
      width: 1,
      height: 1,
      colorSpace: "srgb" as const,
      wrapS: ClampToEdgeWrapping,
      wrapT: ClampToEdgeWrapping,
      magFilter: NearestFilter,
      minFilter: NearestFilter,
      generateMipmaps: false,
      channel: 0,
    };
    const transfer = {
      roughness: 0.8,
      metalness: 0,
      normalScale: 1,
      alphaCutoff: 0.5,
      emissiveTexture: texture,
      emissiveFactor: [0.7, 0.5, 0.2] as const,
    };
    const surface = createCatalogSurface(transfer);
    const material = new MeshStandardMaterial();
    expect(catalogTextureBytes(texture, transfer)).toBe(8);
    applyCatalogSurface(material, surface);
    expect(material.emissiveMap).toBe(surface.emissive);
    expect(material.emissive.toArray()).toEqual([0.7, 0.5, 0.2]);
    expect(material.alphaTest).toBe(0.5);
    applyCatalogSurface(material);
    expect(material.alphaTest).toBe(0);
    expect(material.emissiveMap).toBeNull();
    expect(material.emissiveIntensity).toBe(0);
    surface.emissive?.dispose();
    material.dispose();
  });
});
