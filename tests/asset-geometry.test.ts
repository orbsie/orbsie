import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  AssetGeometryLoader,
  type AssetBytesFetcher,
  type AssetGeometryWorkerFactory,
} from "../src/lib/asset-geometry";
import {
  assetFilePathFor,
  catalogAssetIds,
  requireCatalogAsset,
  type AssetId,
} from "../src/lib/asset-catalog";
import type { AssetGeometryWorkerLike } from "../src/lib/asset-geometry-queue";

const root = path.resolve(__dirname, "..");

async function checkedInBytes(id: AssetId): Promise<ArrayBuffer> {
  const bytes = await fs.readFile(path.join(root, assetFilePathFor(id)));
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

function readerFor(
  calls: string[] = [],
  override?: (url: string, signal: AbortSignal) => Promise<ArrayBuffer>,
): AssetBytesFetcher {
  return async (url, signal) => {
    calls.push(url);
    if (override) return override(url, signal);
    const id = (url.match(/[^/]+\.glb$/)?.[0] ?? "").replace(".glb", "");
    const byFile: Record<string, AssetId> = {
      tree_default: "kenney.nature.tree-default",
      platform_grass: "kenney.nature.platform-grass",
      bridge_wood: "kenney.nature.bridge-wood",
    };
    const assetId = byFile[id];
    if (!assetId) throw new Error(`unknown test path ${url}`);
    return checkedInBytes(assetId);
  };
}

describe("asynchronous catalog geometry loading", () => {
  it("bakes source node transforms and material colors into merged formation geometry", async () => {
    const id = "kenney.nature.tree-default" as const;
    const loader = new AssetGeometryLoader({ fetchBytes: readerFor() });
    const loaded = await loader.load(id);
    const position = loaded.geometry.getAttribute("position");
    const color = loaded.geometry.getAttribute("color");
    const formationPosition = loaded.geometry.getAttribute("formationPosition");
    const formationColor = loaded.geometry.getAttribute("formationColor");
    expect(position.count).toBeGreaterThan(0);
    expect(color.count).toBe(position.count);
    expect(formationPosition.array).toBeInstanceOf(Float32Array);
    expect(formationColor.array).toBeInstanceOf(Float32Array);
    expect(formationPosition.count).toBeGreaterThan(0);
    expect(formationPosition.count).toBeLessThanOrEqual(4096);
    expect(formationColor.count).toBe(formationPosition.count);
    expect(loaded.byteLength).toBe(
      Object.values(loaded.geometry.attributes).reduce(
        (total, attribute) => total + attribute.array.byteLength,
        0,
      ),
    );
    expect(loaded.geometry.userData.sourceTransformsPreserved).toBe(true);
    expect(loaded.geometry.userData.sourceMaterialColorsPreserved).toBe(true);

    const raw = await checkedInBytes(id);
    const source = await new GLTFLoader().parseAsync(
      raw,
      requireCatalogAsset(id).path,
    );
    source.scene.updateMatrixWorld(true);
    const sourceBounds = new THREE.Box3();
    source.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const bounds = new THREE.Box3().setFromObject(mesh);
      sourceBounds.union(bounds);
    });
    const mergedBounds = loaded.geometry.boundingBox!;
    expect(mergedBounds.min.x).toBeCloseTo(sourceBounds.min.x, 5);
    expect(mergedBounds.min.y).toBeCloseTo(sourceBounds.min.y, 5);
    expect(mergedBounds.max.y).toBeCloseTo(sourceBounds.max.y, 5);

    const colors = color.array as Float32Array;
    const expected: THREE.Color[] = [];
    source.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];
      for (const material of materials) {
        if ("color" in material && material.color instanceof THREE.Color)
          expected.push(material.color);
      }
    });
    expect(
      expected.some((wanted) => {
        for (let i = 0; i < colors.length; i += 3) {
          if (
            Math.abs(colors[i] - wanted.r) < 1e-5 &&
            Math.abs(colors[i + 1] - wanted.g) < 1e-5 &&
            Math.abs(colors[i + 2] - wanted.b) < 1e-5
          )
            return true;
        }
        return false;
      }),
    ).toBe(true);
    loaded.release();
    loader.dispose();
    source.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
  });

  it("counts prepared formation attributes toward the geometry byte limit", async () => {
    const id = "kenney.nature.tree-default" as const;
    const baselineLoader = new AssetGeometryLoader({ fetchBytes: readerFor() });
    const baseline = await baselineLoader.load(id);
    const sampleBytes =
      baseline.geometry.getAttribute("formationPosition").array.byteLength +
      baseline.geometry.getAttribute("formationColor").array.byteLength;
    const baseGeometryBytes = baseline.byteLength - sampleBytes;
    expect(sampleBytes).toBeGreaterThan(0);
    expect(baseGeometryBytes).toBeGreaterThan(0);

    const limitedLoader = new AssetGeometryLoader({
      fetchBytes: readerFor(),
      maxGeometryBytes: baseGeometryBytes,
    });
    await expect(limitedLoader.load(id)).rejects.toMatchObject({
      code: "too-large",
    });

    baseline.release();
    baselineLoader.dispose();
    limitedLoader.dispose();
  });

  it("shares bounded cache ownership and disposes after eviction or loader teardown", async () => {
    const calls: string[] = [];
    const loader = new AssetGeometryLoader({
      fetchBytes: readerFor(calls),
      maxCacheEntries: 1,
    });
    const first = await loader.load("kenney.nature.tree-default");
    const second = await loader.load("kenney.nature.tree-default");
    expect(second.geometry).toBe(first.geometry);
    expect(loader.stats).toMatchObject({ entries: 1, activeLeases: 2 });
    let disposed = 0;
    first.geometry.addEventListener("dispose", () => disposed++);
    first.release();
    expect(disposed).toBe(0);
    second.release();
    expect(loader.stats.activeLeases).toBe(0);

    const bridge = await loader.load("kenney.nature.bridge-wood");
    expect(disposed).toBe(1);
    bridge.release();
    expect(calls).toHaveLength(2);
    loader.dispose();
    expect(loader.stats).toEqual({
      entries: 0,
      bytes: 0,
      pending: 0,
      activeLeases: 0,
    });
  });

  it("keeps a prepared catalog entry alive until its first lease", async () => {
    vi.stubGlobal("window", {});
    const workerFactory: AssetGeometryWorkerFactory = () => {
      let worker: AssetGeometryWorkerLike;
      worker = {
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        postMessage: () => {
          worker.onmessage?.({
            data: {
              decoded: {
                attributes: {
                  position: {
                    array: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
                    itemSize: 3,
                    normalized: false,
                  },
                },
                box: { min: [0, 0, 0], max: [1, 1, 0] },
                sphere: { center: [0.5, 0.5, 0], radius: 1 },
              },
            },
          } as MessageEvent);
        },
        terminate: () => undefined,
      };
      return worker;
    };
    const loader = new AssetGeometryLoader({
      maxCacheEntries: 10,
      verifyManifest: false,
      fetchBytes: async () => new Uint8Array([1, 2, 3]),
      workerFactory,
    });
    const leases: Awaited<ReturnType<AssetGeometryLoader["load"]>>[] = [];
    try {
      for (const id of catalogAssetIds.slice(0, 10))
        leases.push(await loader.load(id));

      expect(loader.stats).toMatchObject({ entries: 10, activeLeases: 10 });
      const eleventh = await loader.load(catalogAssetIds[10]);
      leases.push(eleventh);
      expect(eleventh.geometry.getAttribute("position").count).toBeGreaterThan(
        0,
      );
      expect(loader.stats.activeLeases).toBe(11);

      for (const lease of leases) lease.release();
      expect(loader.stats.entries).toBeLessThanOrEqual(10);
      expect(loader.stats.bytes).toBeLessThanOrEqual(12 * 1024 * 1024);
    } finally {
      for (const lease of leases) lease.release();
      loader.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("bounds reads, rejects unknown IDs, and propagates cancellation without fallback geometry", async () => {
    const calls: string[] = [];
    const loader = new AssetGeometryLoader({
      maxAssetBytes: 32,
      fetchBytes: readerFor(calls),
    });
    await expect(
      loader.load("kenney.nature.tree-default"),
    ).rejects.toMatchObject({ code: "too-large" });
    await expect(
      loader.load("https://evil.example/model.glb" as AssetId),
    ).rejects.toMatchObject({
      code: "unknown-id",
    });
    expect(loader.stats.entries).toBe(0);
    loader.dispose();

    let sawAbort = false;
    const controller = new AbortController();
    const pendingLoader = new AssetGeometryLoader({
      fetchBytes: async (_url, signal) =>
        new Promise<ArrayBuffer>((_, reject) => {
          signal.addEventListener("abort", () => {
            sawAbort = true;
            reject(new Error("aborted"));
          });
        }),
    });
    const pending = pendingLoader.load("kenney.nature.tree-default", {
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({
      code: "aborted",
    });
    expect(sawAbort).toBe(true);
    expect(pendingLoader.stats.entries).toBe(0);
    pendingLoader.dispose();
  });

  it("limits browser fetches before decode and skips cancelled queued loads", async () => {
    vi.stubGlobal("window", {});
    const calls: string[] = [];
    const loader = new AssetGeometryLoader({
      verifyManifest: false,
      fetchBytes: (url, signal) => {
        calls.push(url);
        return new Promise<ArrayBuffer>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        });
      },
    });
    const queuedController = new AbortController();
    const ids = catalogAssetIds.slice(0, 12);
    const loads = ids.map((id, index) =>
      loader.load(id, index === 11 ? { signal: queuedController.signal } : {}),
    );
    const settled = Promise.allSettled(loads);

    try {
      for (let index = 0; index < 5; index += 1) await Promise.resolve();
      expect(calls).toHaveLength(3);

      queuedController.abort();
      await expect(loads[11]).rejects.toMatchObject({ code: "aborted" });
      expect(calls).toHaveLength(3);
    } finally {
      loader.dispose();
      await settled;
      vi.unstubAllGlobals();
    }
  });

  it("verifies the checked-in manifest size and SHA-256 before parsing", async () => {
    const id = "kenney.nature.tree-default" as const;
    const bytes = new Uint8Array(await checkedInBytes(id));
    bytes[bytes.length - 1] ^= 1;
    const loader = new AssetGeometryLoader({
      fetchBytes: async () => bytes,
    });
    await expect(loader.load(id)).rejects.toMatchObject({
      code: "integrity-failed",
    });
    expect(loader.stats.entries).toBe(0);
    loader.dispose();
  });

  it("does not let a cancelled pending request poison an immediate reload", async () => {
    const id = "kenney.nature.tree-default" as const;
    const firstController = new AbortController();
    let calls = 0;
    const loader = new AssetGeometryLoader({
      fetchBytes: async (_url, signal) => {
        calls += 1;
        if (calls === 1)
          return new Promise<ArrayBuffer>((_, reject) => {
            signal.addEventListener(
              "abort",
              () => reject(new Error("aborted")),
              {
                once: true,
              },
            );
          });
        return checkedInBytes(id);
      },
    });
    const first = loader.load(id, { signal: firstController.signal });
    const firstFailure = first.catch((error: unknown) => error);
    await Promise.resolve();
    firstController.abort();
    const second = await loader.load(id);
    expect(await firstFailure).toMatchObject({ code: "aborted" });
    expect(second.geometry.getAttribute("position").count).toBeGreaterThan(0);
    expect(calls).toBe(2);
    second.release();
    loader.dispose();
  });
});
