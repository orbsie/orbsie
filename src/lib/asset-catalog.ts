import {
  expandCatalogDetailAssets,
  type CatalogDetailFamily,
} from "./catalog-detail-family.mjs";
import type { CatalogMaterialProfile } from "./catalog-material-profile.mjs";
import type { CatalogRuntimeProfile } from "./catalog-runtime-profile.mjs";
import rawManifest from "../../assets/catalog/manifest.json";
import {
  CATALOG_ASSET_ID_PATTERN,
  MAX_CATALOG_ASSET_ID_LENGTH,
  assertLocalAssetPath,
  addReleasedPlaybackAssets,
  assetPathFor,
} from "./asset-playback-catalog";
export {
  CATALOG_ASSET_ID_PATTERN,
  MAX_CATALOG_ASSET_ID_LENGTH,
  assertLocalAssetPath,
  assetPathFor,
  assetUrlFor,
  isAssetId,
} from "./asset-playback-catalog";

/** Catalog metadata is independent of the storage used to deliver its bytes. */
export type AssetSelectionMode = "catalog" | "generated" | "mixed";
export type AssetRequestPolicy = "catalog-allowed" | "new-only";

export interface CatalogAsset {
  readonly id: string;
  readonly label: string;
  readonly sourceId: string;
  readonly format: "glb";
  readonly path: string;
  readonly storage?: "gcs";
  readonly tags: readonly string[];
  readonly promptSummary?: string;
  readonly archiveEntry?: string;
  readonly sourceFiles?: readonly {
    readonly path: string;
    readonly sizeBytes: number;
    readonly sha256: string;
  }[];
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly runtimeProfile?: CatalogRuntimeProfile;
  readonly materialProfile?: CatalogMaterialProfile;
  readonly detailFamily?: CatalogDetailFamily;
  readonly gltf: {
    readonly version: string;
    readonly meshes: number;
    readonly nodes: number;
    readonly primitives: number;
    readonly triangles: number;
    readonly vertices: number;
    readonly materials: readonly string[];
    readonly textureCount: number;
    readonly embeddedTextures: boolean;
    readonly animationCount: number;
  };
  readonly bounds: {
    readonly min: readonly number[];
    readonly max: readonly number[];
    readonly size: readonly number[];
    readonly origin: string;
  };
  readonly scale: {
    readonly axis: string;
    readonly units: string;
    readonly sourceToRuntime: number;
    readonly normalization: string;
  };
  readonly collision: {
    readonly recommended: string;
    readonly source: string;
    readonly embedded: boolean;
  };
}

export interface CatalogSource {
  readonly sourceId: string;
  readonly title: string;
  readonly publisher: string;
  readonly authorAttribution: string;
  readonly sourcePageUrl: string;
  readonly downloadUrl: string;
  readonly license: {
    readonly spdx: string;
    readonly name: string;
    readonly url: string;
    readonly textFile: string;
    readonly textSha256: string;
    readonly storage?: "gcs";
    readonly commercialUse: boolean;
    readonly redistribution: boolean;
    readonly attributionRequired: boolean;
    readonly attributionRecommended: boolean;
  };
  readonly version: string;
  readonly downloadedAt: string;
  readonly archive: {
    readonly fileName: string;
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly storedInRepository: boolean;
    readonly entryRoot: string;
  };
  readonly notes: string;
}

export interface AssetCatalogManifest {
  readonly schemaVersion: "orbsie.asset-catalog/v1";
  readonly catalogId: string;
  readonly catalogVersion: string;
  readonly generatedAt: string;
  readonly policy: {
    readonly allowCatalogAssets: boolean;
    readonly allowGeneratedAssets: boolean;
    readonly explicitNewOverridesCatalog: boolean;
    readonly rejectUnknownAssetIds: boolean;
    readonly rejectRemoteAssetUrls: boolean;
    readonly maxCheckedInBytes: number;
    readonly selectionModeValues: readonly AssetSelectionMode[];
    readonly requestAssetPolicyValues: readonly AssetRequestPolicy[];
  };
  readonly sources: readonly CatalogSource[];
  readonly assets: readonly CatalogAsset[];
}

const manifest = rawManifest as unknown as AssetCatalogManifest;

declare const approvedAssetId: unique symbol;
export type AssetId =
  | keyof typeof promptSummaries
  | (string & { readonly [approvedAssetId]: true });

function fail(message: string): never {
  throw new Error(`[asset-catalog] ${message}`);
}

function assertManifest(): void {
  if (manifest.schemaVersion !== "orbsie.asset-catalog/v1")
    fail(`unsupported manifest schema ${manifest.schemaVersion}`);
  if (!manifest.policy.allowCatalogAssets)
    fail("catalog assets are disabled by the manifest policy");
  if (!manifest.policy.rejectUnknownAssetIds)
    fail("unknown asset IDs must be rejected");
  if (!manifest.policy.rejectRemoteAssetUrls)
    fail("remote asset URLs must be rejected");

  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const asset of manifest.assets) {
    if (
      asset.id.length > MAX_CATALOG_ASSET_ID_LENGTH ||
      !CATALOG_ASSET_ID_PATTERN.test(asset.id)
    )
      fail(`invalid catalog asset ID ${JSON.stringify(asset.id)}`);
    if (ids.has(asset.id)) fail(`duplicate asset ID ${asset.id}`);
    ids.add(asset.id);
    assertLocalAssetPath(asset.path);
    if (paths.has(asset.path)) fail(`duplicate catalog path ${asset.path}`);
    paths.add(asset.path);
    if (
      !/^[a-f0-9]{64}$/.test(asset.sha256) ||
      (asset.storage === "gcs"
        ? asset.path !== `/models/catalog/${asset.sha256}.glb`
        : asset.storage !== undefined ||
          asset.path.startsWith("/models/catalog/"))
    )
      fail(`invalid storage record for ${asset.id}`);
    if (asset.format !== "glb") fail(`${asset.id} is not a GLB asset`);
    if (
      !Number.isSafeInteger(asset.sizeBytes) ||
      asset.sizeBytes <= 0 ||
      (asset.storage === "gcs" && asset.sizeBytes > 2 * 1024 * 1024)
    )
      fail(`${asset.id} has an invalid size bound`);
  }
}

assertManifest();

export const assetManifest = manifest;
export const catalogAssets: readonly CatalogAsset[] = Object.freeze(
  manifest.assets.slice(),
);
export const catalogAssetIds: readonly AssetId[] = Object.freeze(
  catalogAssets.map(({ id }) => id as AssetId),
);
const bundledIds = new Set<string>(catalogAssetIds);
const assetsById = new Map<string, CatalogAsset>(
  catalogAssets.map((asset) => [asset.id, asset]),
);
const assetsByPath = new Map(
  catalogAssets.flatMap((asset) =>
    expandCatalogDetailAssets(asset).map((file) => [file.path, file] as const),
  ),
);
const sourcesById = new Map(
  manifest.sources.map((source) => [source.sourceId, source]),
);
const sourcesByLicense = new Map(
  manifest.sources.map((source) => [source.license.textFile, source]),
);

export const findCatalogAssetByPath = (path: string) => assetsByPath.get(path);
export const findCatalogSource = (id: string) => sourcesById.get(id);
export const findCatalogSourceByLicense = (path: string) =>
  sourcesByLicense.get(path);

/** Return undefined for untrusted model/provider input. */
export function findCatalogAsset(value: unknown): CatalogAsset | undefined {
  return typeof value === "string" ? assetsById.get(value) : undefined;
}

/** Validate a model reference at the protocol boundary. */
export function requireCatalogAsset(value: unknown): CatalogAsset {
  const asset = findCatalogAsset(value);
  if (!asset) fail(`unknown catalog asset ID ${JSON.stringify(value)}`);
  return asset;
}

/**
 * A filesystem-friendly path under a known public root.  This intentionally
 * returns a normalized relative join and does not touch the filesystem, so it
 * remains safe to import in the browser.
 */
export function assetFilePathFor(
  value: unknown,
  publicRoot = "public",
): string {
  const path = assetPathFor(value).slice(1);
  const root = publicRoot.replace(/[\\/]+$/, "");
  if (!root || root === "." || root === ".." || root.includes("\0"))
    fail("invalid public asset root");
  return `${root}/${path}`;
}

export interface AssetPromptMetadata {
  readonly id: AssetId;
  readonly label: string;
  readonly keywords: readonly string[];
  readonly summary: string;
  readonly useFor: readonly string[];
  readonly collision: string;
  readonly bounds: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
  readonly origin: string;
  readonly scale: {
    readonly axis: string;
    readonly units: string;
    readonly sourceToRuntime: number;
  };
}

const PROMPT_BOUNDS_DECIMALS = 4;
const PROMPT_BOUNDS_FACTOR = 10 ** PROMPT_BOUNDS_DECIMALS;

function outwardRound(value: number, direction: "min" | "max") {
  const rounded =
    direction === "min"
      ? Math.floor(value * PROMPT_BOUNDS_FACTOR)
      : Math.ceil(value * PROMPT_BOUNDS_FACTOR);
  const normalized = rounded / PROMPT_BOUNDS_FACTOR;
  return Object.is(normalized, -0) ? 0 : normalized;
}

function promptBounds(asset: CatalogAsset): AssetPromptMetadata["bounds"] {
  const min = asset.bounds.min.map((value) => outwardRound(value, "min")) as [
    number,
    number,
    number,
  ];
  const max = asset.bounds.max.map((value) => outwardRound(value, "max")) as [
    number,
    number,
    number,
  ];
  return Object.freeze({
    min: Object.freeze(min),
    max: Object.freeze(max),
  });
}

// Legacy descriptions stay outside the original manifest so older ZIP asset
// records retain their exact provenance.
const promptSummaries = {
  "kenney.nature.tree-default":
    "A stylized tree with warm orange-brown bark and a bright teal leafy canopy.",
  "kenney.nature.tree-pine-tall-a":
    "A tall narrow pine with warm brown bark and teal foliage.",
  "kenney.nature.mushroom-red": "A small red-capped mushroom with a pale stem.",
  "kenney.nature.bush-detailed":
    "A low rounded bush with bright teal foliage for ground cover.",
  "kenney.nature.rock-large-a":
    "A low rocky outcrop with warm orange-brown earth and a teal grassy top.",
  "kenney.nature.bridge-wood":
    "A compact warm orange-brown wooden bridge with pale blue-gray stone supports.",
  "kenney.nature.platform-grass":
    "A thin traversal platform with warm orange-brown earth and teal grass.",
  "kenney.nature.fence-gate":
    "A warm orange-brown wooden fence gate with pale blue-gray stone posts.",
  "kenney.nature.campfire-stones":
    "A small ring of pale blue-gray stones for a campfire landmark.",
  "kenney.nature.canoe":
    "A small wooden canoe in warm orange-brown with a fall-orange accent.",
  "assetquest.mushroom.fly-agaric-basic":
    "A textured Fly Agaric mushroom with a red cap, pale stem, and light spots.",
};

const promptUses: Readonly<Record<string, readonly string[] | undefined>> = {
  "kenney.nature.tree-default": ["forest", "woodland", "grove", "park"],
  "kenney.nature.tree-pine-tall-a": ["forest", "woodland", "conifer"],
  "kenney.nature.bush-detailed": ["shrub", "hedge", "undergrowth"],
  "kenney.nature.rock-large-a": ["boulder", "outcrop"],
  "kenney.nature.bridge-wood": ["crossing", "footbridge"],
  "kenney.nature.fence-gate": ["boundary", "enclosure"],
  "kenney.nature.campfire-stones": ["campsite", "campground", "firepit"],
  "kenney.nature.canoe": ["boat", "paddlecraft"],
};

function promptMetadata(asset: CatalogAsset): AssetPromptMetadata {
  const id = asset.id as AssetId;
  const summary =
    asset.promptSummary ??
    (promptSummaries as Readonly<Record<string, string | undefined>>)[id];
  if (!summary?.trim()) fail(`missing prompt summary for ${id}`);
  return Object.freeze({
    id,
    label: asset.label,
    keywords: Object.freeze([...asset.tags]),
    summary,
    useFor: Object.freeze([
      ...asset.tags.filter((tag) => tag !== "nature"),
      ...(promptUses[id] ?? []),
    ]),
    collision: asset.collision.recommended,
    bounds: promptBounds(asset),
    origin: asset.bounds.origin,
    scale: Object.freeze({
      axis: asset.scale.axis,
      units: asset.scale.units,
      sourceToRuntime: asset.scale.sourceToRuntime,
    }),
  });
}
export const assetPromptCatalog: readonly AssetPromptMetadata[] = Object.freeze(
  catalogAssets.map(promptMetadata),
);
const promptMetadataById = new Map<string, AssetPromptMetadata>(
  assetPromptCatalog.map((asset) => [asset.id, asset]),
);

export function promptMetadataFor(value: unknown): AssetPromptMetadata {
  const match =
    typeof value === "string" ? promptMetadataById.get(value) : undefined;
  if (match) return match;
  fail(`unknown catalog asset ID ${JSON.stringify(value)}`);
}

let activeCatalog = {
  version: manifest.catalogVersion,
  search: assetPromptCatalog,
};
let activeReleaseIds = new Set<string>();

export function activeCatalogRelease() {
  return activeCatalog;
}

export function isReleasedAssetSearchable(id: string) {
  return activeReleaseIds.has(id);
}

/** Register approved server records permanently while changing search selection. */
export function installCatalogRelease(input: {
  version: string;
  assets: readonly CatalogAsset[];
  sources: readonly CatalogSource[];
  searchIds: readonly string[];
}) {
  const nextAssets = new Map<string, CatalogAsset>();
  const nextPhysicalIds = new Set<string>();
  const knownPhysicalIds = new Map(
    [...assetsByPath.values()].map((asset) => [asset.id, asset]),
  );
  const nextPaths = new Set<string>();
  const nextSources = new Set<string>();
  const nextLicenses = new Set<string>();
  for (const source of input.sources) {
    const existing = sourcesById.get(source.sourceId);
    const license = sourcesByLicense.get(source.license.textFile);
    if (
      nextSources.has(source.sourceId) ||
      nextLicenses.has(source.license.textFile) ||
      (existing && JSON.stringify(existing) !== JSON.stringify(source)) ||
      (license && license.sourceId !== source.sourceId)
    )
      fail(`conflicting catalog source ${source.sourceId}`);
    nextSources.add(source.sourceId);
    nextLicenses.add(source.license.textFile);
  }
  const nextMetadata = new Map<string, AssetPromptMetadata>();
  for (const asset of input.assets) {
    const existing = assetsById.get(asset.id);
    const occupyingPath = assetsByPath.get(asset.path);
    if (
      nextAssets.has(asset.id) ||
      nextPaths.has(asset.path) ||
      (existing && JSON.stringify(existing) !== JSON.stringify(asset)) ||
      (occupyingPath && occupyingPath.id !== asset.id) ||
      !(nextSources.has(asset.sourceId) || sourcesById.has(asset.sourceId))
    )
      fail(`conflicting catalog asset ${asset.id}`);
    for (const variant of expandCatalogDetailAssets(asset)) {
      const knownPhysical = knownPhysicalIds.get(variant.id);
      if (
        nextPhysicalIds.has(variant.id) ||
        (knownPhysical &&
          (knownPhysical.path !== variant.path ||
            knownPhysical.sha256 !== variant.sha256)) ||
        nextPaths.has(variant.path) ||
        (assetsByPath.has(variant.path) &&
          assetsByPath.get(variant.path)?.id !== variant.id)
      )
        fail(`conflicting catalog path ${variant.path}`);
      nextPaths.add(variant.path);
      nextPhysicalIds.add(variant.id);
    }
    nextAssets.set(asset.id, asset);
    nextMetadata.set(asset.id, promptMetadata(asset));
  }
  const seen = new Set<string>();
  const search = [...assetPromptCatalog];
  for (const id of input.searchIds) {
    const candidate = nextMetadata.get(id);
    if (!candidate || seen.has(id)) fail(`invalid catalog search ID ${id}`);
    seen.add(id);
    if (!bundledIds.has(candidate.id)) search.push(candidate);
  }
  // The playback registry also checks all conflicts before any record is added.
  addReleasedPlaybackAssets(input.assets);
  for (const source of input.sources) {
    if (sourcesById.has(source.sourceId)) continue;
    sourcesById.set(source.sourceId, source);
    sourcesByLicense.set(source.license.textFile, source);
  }
  for (const asset of input.assets) {
    if (assetsById.has(asset.id)) continue;
    assetsById.set(asset.id, asset);
    for (const file of expandCatalogDetailAssets(asset))
      assetsByPath.set(file.path, file);
    promptMetadataById.set(asset.id as AssetId, nextMetadata.get(asset.id)!);
  }
  activeCatalog = {
    version: input.version,
    search: seen.size ? Object.freeze(search) : assetPromptCatalog,
  };
  activeReleaseIds = seen;
}
