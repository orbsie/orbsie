import {
  catalogDetailBinding,
  expandCatalogDetailAssets,
  parseCatalogDetailFamily,
  type CatalogDetailFamily,
} from "./catalog-detail-family.mjs";
import {
  MAX_CATALOG_SURFACE_BYTES,
  parseCatalogMaterialProfile,
  type CatalogMaterialProfile,
} from "./catalog-material-profile.mjs";
import rawPlaybackCatalog from "@/lib/bundled-playback-catalog";
import {
  MAX_ARTICULATION_BYTES,
  parseCatalogRuntimeProfile,
  type CatalogRuntimeProfile,
} from "./catalog-runtime-profile.mjs";
import type { AssetId } from "./asset-catalog";

declare const ORBSIE_SCOPED_PLAYBACK: boolean | undefined;

export const CATALOG_PLAYBACK_STREAM_HEADER = "X-Orbsie-Catalog-Playback";
export const CATALOG_PLAYBACK_RECORD = "catalog_playback";
export const MAX_CATALOG_ASSET_ID_LENGTH = 120;
export const CATALOG_ASSET_ID_PATTERN = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/;
export const MAX_WORLD_PLAYBACK_ASSETS = 160;
export const MAX_CATALOG_PLAYBACK_RESPONSE_BYTES = 1024 * 1024;
export const DEFAULT_PLAYBACK_ASSET_BYTE_LIMIT = 10 * 1024 * 1024;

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
  readonly runtimeProfile?: CatalogRuntimeProfile;
  readonly materialProfile?: CatalogMaterialProfile;
  readonly detailFamily?: CatalogDetailFamily;
}

export const catalogAssetByteBudget =
  typeof ORBSIE_SCOPED_PLAYBACK !== "undefined" &&
  ORBSIE_SCOPED_PLAYBACK === true
    ? DEFAULT_PLAYBACK_ASSET_BYTE_LIMIT
    : rawPlaybackCatalog.maxAssetBytes;
function fail(message: string): never {
  throw new Error(`[asset-catalog] ${message}`);
}

/** Paths stay local to the app or the directory containing an exported world. */
export function assertLocalAssetPath(
  value: string,
): asserts value is `/${string}` {
  if (!isSafePlaybackPath(value))
    fail(`unsafe asset path ${JSON.stringify(value)}`);
}

const PLAYBACK_PATH_PATTERN =
  /^\/models\/[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\.glb$/;

function isSafePlaybackPath(value: string): boolean {
  return (
    value.length <= 512 &&
    PLAYBACK_PATH_PATTERN.test(value) &&
    !value.includes("%") &&
    !value.includes("..") &&
    !value.split("/").some((part) => part === "." || part === "..")
  );
}

export type WorldPlaybackAssetErrorCode =
  | "invalid-manifest"
  | "invalid-selection"
  | "too-many-assets"
  | "asset-mismatch"
  | "duplicate-id"
  | "duplicate-path"
  | "invalid-asset"
  | "asset-conflict";

const WORLD_PLAYBACK_ERROR_MESSAGES: Record<
  WorldPlaybackAssetErrorCode,
  string
> = {
  "invalid-manifest": "World asset metadata is invalid.",
  "invalid-selection": "The selected world assets are invalid.",
  "too-many-assets": "This world contains too many catalog assets.",
  "asset-mismatch": "World asset metadata does not match the selected assets.",
  "duplicate-id": "World asset metadata contains duplicate asset IDs.",
  "duplicate-path": "World asset metadata contains duplicate asset paths.",
  "invalid-asset": "A world asset record is invalid.",
  "asset-conflict": "A catalog model changed while this world was open.",
};

export class WorldPlaybackAssetRegistryError extends Error {
  readonly code: WorldPlaybackAssetErrorCode;

  constructor(code: WorldPlaybackAssetErrorCode) {
    super(WORLD_PLAYBACK_ERROR_MESSAGES[code]);
    this.name = "WorldPlaybackAssetRegistryError";
    this.code = code;
  }
}

function registryFail(code: WorldPlaybackAssetErrorCode): never {
  throw new WorldPlaybackAssetRegistryError(code);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isApprovedAssetId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_CATALOG_ASSET_ID_LENGTH &&
    CATALOG_ASSET_ID_PATTERN.test(value)
  );
}

/** Parse and retain only the playback fields needed by the player. */
export function parsePlaybackAsset(value: unknown): PlaybackAsset {
  if (!isRecord(value)) registryFail("invalid-asset");
  const { id, path, sizeBytes, sha256, bounds, tags } = value;
  if (
    !isApprovedAssetId(id) ||
    typeof path !== "string" ||
    !isSafePlaybackPath(path) ||
    !Number.isSafeInteger(sizeBytes) ||
    (sizeBytes as number) <= 0 ||
    (sizeBytes as number) > DEFAULT_PLAYBACK_ASSET_BYTE_LIMIT ||
    typeof sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    !isRecord(bounds) ||
    !Array.isArray(bounds.min) ||
    !Array.isArray(bounds.max) ||
    bounds.min.length !== 3 ||
    bounds.max.length !== 3 ||
    !Array.isArray(tags) ||
    tags.length > 64
  )
    registryFail("invalid-asset");

  const min: number[] = [];
  const max: number[] = [];
  for (let axis = 0; axis < 3; axis += 1) {
    const minValue = bounds.min[axis];
    const maxValue = bounds.max[axis];
    if (
      typeof minValue !== "number" ||
      !Number.isFinite(minValue) ||
      Math.abs(minValue) > 1_000_000 ||
      typeof maxValue !== "number" ||
      !Number.isFinite(maxValue) ||
      Math.abs(maxValue) > 1_000_000 ||
      minValue > maxValue
    )
      registryFail("invalid-asset");
    min.push(minValue);
    max.push(maxValue);
  }

  const playbackTags: string[] = [];
  for (const tag of tags) {
    if (typeof tag !== "string" || tag.length > 64)
      registryFail("invalid-asset");
    if ((tag === "platform" || tag === "bridge") && !playbackTags.includes(tag))
      playbackTags.push(tag);
  }

  let runtimeProfile: CatalogRuntimeProfile | undefined;
  if (value.runtimeProfile !== undefined) {
    if ((sizeBytes as number) > MAX_ARTICULATION_BYTES)
      registryFail("invalid-asset");
    try {
      runtimeProfile = parseCatalogRuntimeProfile(value.runtimeProfile);
    } catch {
      registryFail("invalid-asset");
    }
  }

  let materialProfile: CatalogMaterialProfile | undefined;
  if (value.materialProfile !== undefined) {
    if (runtimeProfile || (sizeBytes as number) > MAX_CATALOG_SURFACE_BYTES)
      registryFail("invalid-asset");
    try {
      materialProfile = parseCatalogMaterialProfile(value.materialProfile);
    } catch {
      registryFail("invalid-asset");
    }
  }

  let detailFamily: CatalogDetailFamily | undefined;
  if (value.detailFamily !== undefined) {
    if (runtimeProfile || materialProfile) registryFail("invalid-asset");
    try {
      detailFamily = parseCatalogDetailFamily(value.detailFamily);
    } catch {
      registryFail("invalid-asset");
    }
    if (
      !catalogDetailBinding(detailFamily, {
        id,
        path,
        sizeBytes: sizeBytes as number,
        sha256,
      })
    )
      registryFail("invalid-asset");
  }

  return Object.freeze({
    id: id as AssetId,
    path,
    sizeBytes: sizeBytes as number,
    sha256,
    bounds: Object.freeze({
      min: Object.freeze(min),
      max: Object.freeze(max),
    }),
    tags: Object.freeze(playbackTags),
    ...(runtimeProfile ? { runtimeProfile } : {}),
    ...(materialProfile ? { materialProfile } : {}),
    ...(detailFamily ? { detailFamily } : {}),
  });
}

const bundledPlaybackAssets =
  typeof ORBSIE_SCOPED_PLAYBACK !== "undefined" &&
  ORBSIE_SCOPED_PLAYBACK === true
    ? []
    : (rawPlaybackCatalog.assets as readonly PlaybackAsset[]);
let playbackAssetsById = new Map<string, PlaybackAsset>(
  bundledPlaybackAssets.map((asset) => [
    asset.id as string,
    asset.runtimeProfile || asset.materialProfile || asset.detailFamily
      ? parsePlaybackAsset(asset)
      : asset,
  ]),
);

function indexDetailVariants(
  anchors: ReadonlyMap<string, PlaybackAsset>,
): Map<string, PlaybackAsset> {
  const variants = new Map<string, PlaybackAsset>();
  const modelPaths = new Map<string, PlaybackAsset>();
  for (const asset of anchors.values()) {
    const prior = modelPaths.get(asset.path);
    if (prior && (prior.detailFamily || asset.detailFamily))
      registryFail("asset-conflict");
    modelPaths.set(asset.path, asset);
  }
  const paths = new Set(modelPaths.keys());
  for (const anchor of anchors.values()) {
    if (
      anchor.detailFamily &&
      catalogDetailBinding(anchor.detailFamily, anchor)?.tier !== "mobile"
    )
      registryFail("invalid-asset");
    for (const variant of expandCatalogDetailAssets(anchor)) {
      if (variant.id === anchor.id) continue;
      if (
        paths.has(variant.path) ||
        anchors.has(variant.id) ||
        variants.has(variant.id)
      )
        registryFail("asset-conflict");
      paths.add(variant.path);
      variants.set(variant.id, variant);
    }
  }
  return variants;
}

let detailVariantsById = indexDetailVariants(playbackAssetsById);

function validatePlaybackSelection(
  manifest: unknown,
  expectedIds: readonly string[],
): Map<string, PlaybackAsset> {
  if (!Array.isArray(expectedIds)) registryFail("invalid-selection");
  if (expectedIds.length > MAX_WORLD_PLAYBACK_ASSETS)
    registryFail("too-many-assets");

  const expected = new Set<string>();
  for (const id of expectedIds) {
    if (!isApprovedAssetId(id)) registryFail("invalid-selection");
    if (expected.has(id)) registryFail("duplicate-id");
    expected.add(id);
  }

  if (
    !isRecord(manifest) ||
    manifest.schemaVersion !== "orbsie.asset-catalog/v1"
  )
    registryFail("invalid-manifest");
  const records = manifest.assets;
  if (!Array.isArray(records)) registryFail("invalid-manifest");
  if (records.length > MAX_WORLD_PLAYBACK_ASSETS)
    registryFail("too-many-assets");
  if (records.length !== expected.size) registryFail("asset-mismatch");

  const nextAssets = new Map<string, PlaybackAsset>();
  const paths = new Set<string>();
  for (const value of records) {
    const asset = parsePlaybackAsset(value);
    if (nextAssets.has(asset.id)) registryFail("duplicate-id");
    if (paths.has(asset.path)) registryFail("duplicate-path");
    if (!expected.has(asset.id)) registryFail("asset-mismatch");
    nextAssets.set(asset.id, asset);
    paths.add(asset.path);
  }
  for (const id of expected) {
    if (!nextAssets.has(id)) registryFail("asset-mismatch");
  }

  return nextAssets;
}

/** Atomically replace the playback registry with the assets used by a world. */
export function installWorldPlaybackAssets(
  manifest: unknown,
  expectedIds: readonly string[],
): void {
  const anchors = validatePlaybackSelection(manifest, expectedIds);
  const variants = indexDetailVariants(anchors);
  if (variants.size + anchors.size > MAX_WORLD_PLAYBACK_ASSETS)
    registryFail("too-many-assets");
  playbackAssetsById = anchors;
  detailVariantsById = variants;
}

/** Keep previously accepted IDs bound to the exact descriptor in use. */
export function addEditorPlaybackAssets(
  manifest: unknown,
  expectedIds: readonly string[],
): void {
  mergePlaybackAssets(validatePlaybackSelection(manifest, expectedIds));
}

/** Called by the trusted server catalog loader after validating a release. */
export function addReleasedPlaybackAssets(records: readonly unknown[]): void {
  const nextAssets = new Map<string, PlaybackAsset>();
  for (const value of records) {
    const asset = parsePlaybackAsset(value);
    if (nextAssets.has(asset.id)) registryFail("duplicate-id");
    nextAssets.set(asset.id, asset);
  }
  mergePlaybackAssets(nextAssets);
}

function mergePlaybackAssets(nextAssets: ReadonlyMap<string, PlaybackAsset>) {
  for (const [id, candidate] of nextAssets) {
    const existing = playbackAssetsById.get(id);
    if (existing && JSON.stringify(existing) !== JSON.stringify(candidate))
      registryFail("asset-conflict");
  }
  const anchors = new Map([...playbackAssetsById, ...nextAssets]);
  const variants = indexDetailVariants(anchors);
  playbackAssetsById = anchors;
  detailVariantsById = variants;
}

export function isAssetId(value: unknown): value is AssetId {
  return typeof value === "string" && playbackAssetsById.has(value);
}

export function requirePlaybackAsset(value: unknown): PlaybackAsset {
  const asset =
    typeof value === "string"
      ? (playbackAssetsById.get(value) ?? detailVariantsById.get(value))
      : undefined;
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
