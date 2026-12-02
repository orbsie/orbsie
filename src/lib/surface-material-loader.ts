import { unzlibSync } from "fflate";
import {
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
} from "three";
import type {
  AssetSurfaceTransfer,
  AssetTextureTransfer,
} from "./asset-geometry-core";
import {
  findSurfaceMaterial,
  surfaceMaterialPath,
  type NamedSurfaceAssignment,
  type SurfacePlaybackMaterial,
} from "./surface-materials";

declare const ORBSIE_STANDALONE_PLAYER: boolean | undefined;

export async function fetchSurfaceMaterial(
  material: SurfacePlaybackMaterial,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const path = surfaceMaterialPath(material);
  const standalone =
    typeof ORBSIE_STANDALONE_PLAYER !== "undefined" && ORBSIE_STANDALONE_PLAYER;
  const timeout = AbortSignal.timeout(8_000);
  const response = await fetch(standalone ? `./${path}` : `/${path}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    redirect: "error",
    credentials: "omit",
  });
  if (!response.ok || !response.body)
    throw Error("A surface material could not be loaded.");
  const bytes = new Uint8Array(material.bytes);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > bytes.length)
        throw Error("Surface data exceeds its size limit.");
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (offset !== bytes.length) throw Error("Surface data is incomplete.");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (
    Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    ) !== material.sha256
  )
    throw Error("Surface data did not match its verified version.");
  return bytes;
}

export interface LoadedSurfaceMaps {
  readonly base: AssetTextureTransfer;
  readonly surface: AssetSurfaceTransfer;
  readonly byteLength: number;
}

export function surfaceSamplerKey(assignment: NamedSurfaceAssignment): string {
  return assignment.atlas ? `${assignment.id}:atlas` : assignment.id;
}

function atlasSampler(map: AssetTextureTransfer): AssetTextureTransfer {
  return {
    ...map,
    wrapS: ClampToEdgeWrapping,
    wrapT: ClampToEdgeWrapping,
    magFilter: LinearFilter,
    minFilter: LinearFilter,
    generateMipmaps: false,
  };
}

/** Atlas UVs are inset to the region's texels. Use only the base mip level. */
export function surfaceMapsForAssignment(
  maps: LoadedSurfaceMaps,
  assignment: NamedSurfaceAssignment,
): LoadedSurfaceMaps {
  if (!assignment.atlas) return maps;
  const { normalTexture, packedTexture } = maps.surface;
  return {
    ...maps,
    base: atlasSampler(maps.base),
    surface: {
      ...maps.surface,
      normalTexture: normalTexture && atlasSampler(normalTexture),
      packedTexture: packedTexture && atlasSampler(packedTexture),
    },
  };
}

function decodeMaps(
  material: SurfacePlaybackMaterial,
  bytes: Uint8Array,
): LoadedSurfaceMaps {
  const stride = material.size * material.size * 4;
  const pixels = unzlibSync(bytes, { out: new Uint8Array(stride * 3 + 1) });
  if (pixels.length !== stride * 3)
    throw Error("Surface maps have an invalid size.");
  const map = (
    index: number,
    colorSpace: AssetTextureTransfer["colorSpace"],
  ): AssetTextureTransfer => ({
    pixels: pixels.subarray(stride * index, stride * (index + 1)),
    width: material.size,
    height: material.size,
    colorSpace,
    wrapS: RepeatWrapping,
    wrapT: RepeatWrapping,
    magFilter: LinearFilter,
    minFilter: LinearMipmapLinearFilter,
    generateMipmaps: true,
    channel: 0,
  });
  return {
    base: map(0, "srgb"),
    surface: {
      normalTexture: map(1, ""),
      packedTexture: map(2, ""),
      roughness: 1,
      metalness: 1,
      normalScale: 1,
      occlusionStrength: 1,
    },
    byteLength: pixels.byteLength,
  };
}

const MAX_CACHED_BYTES = 8 * 1024 * 1024;
let cachedBytes = 0;
const cache = new Map<string, LoadedSurfaceMaps>();
const pending = new Map<string, Promise<LoadedSurfaceMaps>>();

export async function loadSurfaceMaterial(id: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const material = findSurfaceMaterial(id);
  if (!material) throw Error("A surface material is unavailable.");
  const key = material.sha256;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  let work = pending.get(key);
  if (!work) {
    work = fetchSurfaceMaterial(material)
      .then((bytes) => {
        const maps = decodeMaps(material, bytes);
        cache.set(key, maps);
        cachedBytes += maps.byteLength;
        while (cachedBytes > MAX_CACHED_BYTES) {
          const oldest = cache.entries().next().value;
          if (!oldest) break;
          cache.delete(oldest[0]);
          cachedBytes -= oldest[1].byteLength;
        }
        return maps;
      })
      .finally(() => pending.delete(key));
    pending.set(key, work);
  }
  const maps = await work;
  signal?.throwIfAborted();
  return maps;
}
