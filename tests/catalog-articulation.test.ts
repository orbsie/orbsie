import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Matrix4, Mesh, SkinnedMesh, Vector3 } from "three";
import { inspectCatalogGlb } from "../scripts/lib/catalog-glb-inspection.mjs";
import { AssetGeometryLoader } from "../src/lib/asset-geometry";
import {
  assetManifest,
  type AssetId,
  type CatalogAsset,
} from "../src/lib/asset-catalog";
import {
  installWorldPlaybackAssets,
  parsePlaybackAsset,
} from "../src/lib/asset-playback-catalog";
import { catalogAssetSchema } from "../src/lib/catalog-release-format.mjs";
import { CATALOG_ARTICULATION_PROFILE } from "../src/lib/catalog-runtime-profile.mjs";
import {
  packCatalogAssets,
  USED_CATALOG_PATH,
} from "../src/lib/catalog-provenance";
import {
  advanceCatalogSceneClock,
  catalogPoseSampleTime,
  catalogSceneSeconds,
} from "../src/lib/catalog-scene-clock";
import { catalogArticulationFixture } from "./fixtures/catalog-articulation";

const inspectionOptions = { runtimeProfile: CATALOG_ARTICULATION_PROFILE };
const bytes = catalogArticulationFixture();
const sha256 = createHash("sha256").update(bytes).digest("hex");
const assetId = "fixture.articulation-ribbon" as AssetId;
const inspected = await inspectCatalogGlb(bytes, {
  ...inspectionOptions,
  nodeIndices: [3],
});
const record = {
  id: assetId,
  path: `/models/catalog/${sha256}.glb`,
  sizeBytes: bytes.byteLength,
  sha256,
  tags: [],
  ...inspected,
};
const manifest = {
  schemaVersion: assetManifest.schemaVersion,
  assets: [record],
};
const exportedAsset: CatalogAsset = {
  ...assetManifest.assets[0],
  ...record,
  bounds: { ...record.bounds, origin: "fixture rest pose" },
};

afterEach(() => {
  installWorldPlaybackAssets(
    assetManifest,
    assetManifest.assets.map(({ id }) => id),
  );
});

describe("catalog articulation admission", () => {
  it("requires the explicit profile and records both source clips", async () => {
    await expect(inspectCatalogGlb(bytes)).rejects.toThrow(
      /attribute|skin|animation/,
    );
    expect(inspected.runtimeProfile).toEqual({
      schemaVersion: CATALOG_ARTICULATION_PROFILE,
      kind: "skinned",
      clips: [
        { id: "clip-0", name: "Sway right", durationSeconds: 1 },
        { id: "clip-1", name: "Step left", durationSeconds: 1 },
      ],
      defaultClip: "clip-0",
      nodes: [
        {
          id: "node-3",
          name: "Attachment",
          restMatrix: new Matrix4().elements,
        },
      ],
    });
    expect(inspected.gltf.animationCount).toBe(2);
    expect(inspected.bounds.max[1]).toBeCloseTo(1.7);
    expect(parsePlaybackAsset(record).runtimeProfile).toEqual(
      inspected.runtimeProfile,
    );
    expect(() =>
      parsePlaybackAsset({
        ...record,
        runtimeProfile: { ...inspected.runtimeProfile, defaultClip: "clip-42" },
      }),
    ).toThrow(/invalid/i);

    const released = {
      ...assetManifest.assets.find(({ storage }) => storage === "gcs"),
      ...record,
      bounds: { ...record.bounds, origin: "rest pose" },
    };
    expect(catalogAssetSchema.safeParse(released).success).toBe(true);
    expect(
      catalogAssetSchema.safeParse({ ...released, runtimeProfile: undefined })
        .success,
    ).toBe(false);
  });

  it("admits only explicitly selected, named source nodes", async () => {
    await expect(
      inspectCatalogGlb(bytes, { ...inspectionOptions, nodeIndices: [2] }),
    ).rejects.toThrow(/explicit source name/);
    await expect(
      inspectCatalogGlb(bytes, { ...inspectionOptions, nodeIndices: [3, 3] }),
    ).rejects.toThrow(/unique/);
    await expect(
      inspectCatalogGlb(bytes, { ...inspectionOptions, nodeIndices: [300] }),
    ).rejects.toThrow(/active scene/);
    await expect(
      inspectCatalogGlb(bytes, inspectionOptions),
    ).resolves.not.toHaveProperty("runtimeProfile.nodes");
  });

  it.each([
    [
      "external buffer",
      catalogArticulationFixture((json) => {
        json.buffers[0].uri = "https://invalid.test/model.bin";
      }),
      /URI|external/,
    ],
    [
      "joint outside its skin",
      catalogArticulationFixture((json) => {
        json.skins[0].joints = [1];
      }),
      /joint index/,
    ],
    [
      "duplicate joints",
      catalogArticulationFixture((json) => {
        json.skins[0].joints = [1, 1];
      }),
      /unique/,
    ],
    [
      "zero duration",
      catalogArticulationFixture((json, binary) => {
        const timeOffset = 48 + 16 + 64 + 12 + 128;
        new DataView(binary.buffer).setFloat32(timeOffset + 8, 0, true);
      }),
      /key times/,
    ],
    [
      "unsupported interpolation",
      catalogArticulationFixture((json) => {
        json.animations[0].samplers[0].interpolation = "CUBICSPLINE";
      }),
      /LINEAR or STEP/,
    ],
  ])("rejects %s before loading resources", async (_label, invalid, reason) => {
    await expect(inspectCatalogGlb(invalid, inspectionOptions)).rejects.toThrow(
      reason,
    );
  });
});

describe("catalog articulation playback", () => {
  it("keeps instance roots, skeletons, poses and disposal independent", async () => {
    installWorldPlaybackAssets(manifest, [assetId]);
    const fetchBytes = vi.fn(async () => bytes);
    const loader = new AssetGeometryLoader({ fetchBytes });
    const [lease, otherLease] = await Promise.all([
      loader.load(assetId),
      loader.load(assetId),
    ]);
    expect(fetchBytes).toHaveBeenCalledTimes(1);
    const first = lease.articulation!.createInstance();
    const second = otherLease.articulation!.createInstance();
    const firstPose = lease.geometry.clone();
    const secondPose = lease.geometry.clone();
    const skin = (root: Mesh | typeof first.root) =>
      root.getObjectByName("Ribbon") as SkinnedMesh;
    expect(skin(first.root).skeleton).not.toBe(skin(second.root).skeleton);
    expect(skin(first.root).skeleton.bones[1]).not.toBe(
      skin(second.root).skeleton.bones[1],
    );
    first.sample(firstPose, undefined, 0.5);
    second.sample(secondPose, "clip-1", 0.5);
    const restMax = lease.geometry.boundingBox!.max.x;
    expect(firstPose.boundingBox!.max.x).toBeCloseTo(restMax + 1.6);
    expect(secondPose.boundingBox!.min.x).toBeCloseTo(-1.55);
    expect(
      first.root.getObjectByName("Attachment")!.getWorldPosition(new Vector3())
        .x,
    ).toBeCloseTo(1.6);
    const socketMatrix = new Matrix4();
    expect(first.readNodeMatrix(3, socketMatrix)).toBe(true);
    expect(socketMatrix.elements[12]).toBeCloseTo(1.6);
    expect(second.readNodeMatrix(3, socketMatrix)).toBe(true);
    expect(socketMatrix.elements[12]).toBeCloseTo(-1.2);
    expect(otherLease.geometry.boundingBox!.max.x).toBe(restMax);
    first.sample(firstPose, undefined, 0);
    expect(firstPose.boundingBox!.max.x).toBeCloseTo(restMax);
    expect(() => second.sample(secondPose, "clip-4", 0)).toThrow(/unavailable/);
    first.dispose();
    first.sample(firstPose, undefined, 0.5);
    expect(firstPose.boundingBox!.max.x).toBeCloseTo(restMax);
    second.sample(secondPose, "clip-0", 0.5);
    expect(secondPose.boundingBox!.max.x).toBeCloseTo(restMax + 1.6);
    second.dispose();
    firstPose.dispose();
    secondPose.dispose();
    lease.release();
    otherLease.release();
    expect(loader.stats.activeLeases).toBe(0);
    loader.dispose();
  });

  it("requires an exact digest even when static verification is disabled", async () => {
    installWorldPlaybackAssets(manifest, [assetId]);
    const changed = bytes.slice();
    changed[changed.length - 1] ^= 1;
    const loader = new AssetGeometryLoader({
      verifyManifest: false,
      fetchBytes: async () => changed,
    });
    await expect(loader.load(assetId)).rejects.toMatchObject({
      code: "integrity-failed",
    });
    expect(loader.stats.entries).toBe(0);
    loader.dispose();
  });

  it("revalidates a descriptor when a new world reuses the logical model ID", async () => {
    installWorldPlaybackAssets(manifest, [assetId]);
    const loader = new AssetGeometryLoader({ fetchBytes: async () => bytes });
    const lease = await loader.load(assetId);
    installWorldPlaybackAssets(
      {
        ...manifest,
        assets: [
          {
            ...record,
            runtimeProfile: {
              ...inspected.runtimeProfile,
              kind: "articulated",
            },
          },
        ],
      },
      [assetId],
    );
    await expect(loader.load(assetId)).rejects.toMatchObject({
      code: "integrity-failed",
    });
    expect(lease.articulation).toBeDefined();
    lease.release();
    loader.dispose();
  });

  it("exports the admitted profile and original byte-for-byte GLB", async () => {
    const files = await packCatalogAssets(
      {
        ...manifest,
        catalogVersion: "fixture",
        assets: [exportedAsset],
        sources: [],
      },
      async () => bytes,
    );
    expect(files[record.path.slice(1)]).toEqual(bytes);
    const exported = JSON.parse(
      new TextDecoder().decode(files[USED_CATALOG_PATH]),
    );
    installWorldPlaybackAssets(exported, [assetId]);
    expect(parsePlaybackAsset(exported.assets[0]).runtimeProfile).toEqual(
      inspected.runtimeProfile,
    );
  });
});

describe("catalog scene animation clock", () => {
  it("pauses on inactive frames, caps delta, restarts and rotates large rigs fairly", () => {
    const world = {};
    const frame = {
      projectId: "scene",
      playing: true,
      reset: 0,
      generation: 0,
      active: true,
      delta: 0.1,
    };
    advanceCatalogSceneClock(world, frame);
    expect(catalogPoseSampleTime(world, "first", 24_000)).toBeUndefined();
    expect(catalogPoseSampleTime(world, "second", 24_000)).toBeUndefined();
    advanceCatalogSceneClock(world, frame);
    expect(catalogPoseSampleTime(world, "first", 24_000)).toBeCloseTo(1 / 30);
    expect(catalogPoseSampleTime(world, "second", 24_000)).toBeUndefined();
    advanceCatalogSceneClock(world, { ...frame, active: false });
    expect(catalogSceneSeconds(world)).toBe(0.04);
    expect(catalogPoseSampleTime(world, "first", 24_000)).toBeUndefined();
    expect(catalogPoseSampleTime(world, "second", 24_000)).toBeCloseTo(1 / 30);
    advanceCatalogSceneClock(world, { ...frame, reset: 1 });
    expect(catalogSceneSeconds(world)).toBe(0);
    expect(catalogPoseSampleTime(world, "first", 24_000)).toBe(0);
  });
});
