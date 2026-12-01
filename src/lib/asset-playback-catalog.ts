import rawPlaybackCatalog from "../../assets/catalog/playback-manifest.json";
import type { AssetId } from "./asset-catalog";

export const MAX_CATALOG_ASSET_ID_LENGTH = 120;
export const CATALOG_ASSET_ID_PATTERN = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/;

export interface PlaybackAsset {
  readonly id: AssetId;
  readonly path: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly bounds: {
    readonly min: readonly number[];
    readonly max: readonly number[];
  };
  readonly tags: readonly string[];
}

export const catalogAssetByteBudget = rawPlaybackCatalog.maxAssetBytes;
const playbackAssets = rawPlaybackCatalog.assets as readonly PlaybackAsset[];
const playbackAssetsById = new Map(
  playbackAssets.map((asset) => [asset.id as string, asset]),
);

function fail(message: string): never {
  throw new Error(`[asset-catalog] ${message}`);
}

/** Paths stay local to the app or the directory containing an exported world. */
export function assertLocalAssetPath(
  value: string,
): asserts value is `/${string}` {
  if (
    !value.startsWith("/models/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    value.includes("..") ||
    /[?#]/.test(value) ||
    /^[a-z][a-z\d+.-]*:/i.test(value)
  )
    fail(`unsafe asset path ${JSON.stringify(value)}`);
}

export function isAssetId(value: unknown): value is AssetId {
  return typeof value === "string" && playbackAssetsById.has(value);
}

export function requirePlaybackAsset(value: unknown): PlaybackAsset {
  const asset =
    typeof value === "string" ? playbackAssetsById.get(value) : undefined;
  if (!asset) fail(`unknown catalog asset ID ${JSON.stringify(value)}`);
  return asset;
}

export function assetPathFor(value: unknown): string {
  const path = requirePlaybackAsset(value).path;
  assertLocalAssetPath(path);
  return path;
}

export function assetUrlFor(value: unknown, baseUrl?: string | URL): string {
  const path = assetPathFor(value);
  if (baseUrl === undefined) return path;
  const base = typeof baseUrl === "string" ? new URL(baseUrl) : baseUrl;
  if (base.protocol !== "http:" && base.protocol !== "https:")
    fail(`unsupported asset base URL protocol ${base.protocol}`);
  const url = new URL(path, base);
  if (
    url.origin !== base.origin ||
    url.pathname !== path ||
    url.search ||
    url.hash
  )
    fail(`asset URL escaped its local origin for ${path}`);
  return url.toString();
}
