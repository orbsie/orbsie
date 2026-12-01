import { findCatalogAsset, type AssetPromptMetadata } from "../asset-catalog";
import { activeCatalogSearchIndex } from "./asset-generation-context";

export const CATALOG_TOOL_MAX_ARGUMENT_BYTES = 4 * 1024;
const MAX_RESULT_BYTES = 8 * 1024;
const MAX_QUERY_CHARACTERS = 320;
const MAX_QUERY_ROLES = 8;
const MAX_QUERY_TOKENS = 32;
const MAX_ASSET_ID_LENGTH = 120;
const MAX_SIZE_METERS = 1_000;
const MAX_SUMMARY_CHARACTERS = 180;
const MAX_MATERIALS = 24;
const MAX_MATERIAL_NAME_CHARACTERS = 80;

type ChatCompletionFunctionTool = {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  };
};

const strictObject = (
  properties: Readonly<Record<string, unknown>>,
  required: readonly string[],
) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

/** OpenAI Chat Completions tool descriptors for bounded catalog lookup. */
export const catalogToolDefinitions = [
  {
    type: "function",
    function: {
      name: "search_assets",
      description:
        "Search the approved asset catalog for exact reusable asset IDs. Queries are short object-role phrases; return at most six matches.",
      parameters: strictObject(
        {
          query: {
            type: "string",
            minLength: 1,
            maxLength: MAX_QUERY_CHARACTERS,
            description:
              "A bounded query of up to 8 object roles and 32 words, such as 'red mushroom; small forest tree'.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 6,
            description: "Maximum number of matches to return; defaults to 6.",
          },
          maxSizeMeters: {
            type: "array",
            minItems: 3,
            maxItems: 3,
            items: { type: "number", minimum: 0, maximum: MAX_SIZE_METERS },
            description:
              "Optional maximum physical dimensions [X,Y,Z] in meters.",
          },
          sameKitAs: {
            type: "string",
            maxLength: MAX_ASSET_ID_LENGTH,
            description:
              "Optional allowed asset ID; matches only assets from its same source kit.",
          },
        },
        ["query"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "inspect_asset",
      description:
        "Inspect an asset already supplied in context, referenced by the world, or returned by search_assets.",
      parameters: strictObject(
        {
          assetId: {
            type: "string",
            minLength: 1,
            maxLength: MAX_ASSET_ID_LENGTH,
            description: "The exact approved catalog asset ID.",
          },
        },
        ["assetId"],
      ),
    },
  },
] as const satisfies readonly ChatCompletionFunctionTool[];

/** Compact model-facing guidance that does not overstate catalog metadata. */
export const catalogToolInstruction =
  "Use search_assets for short object-role queries and inspect_asset for exact approved IDs. Search can filter by per-axis maximum size in meters and same kit, and returns up to six results. You may use IDs returned by search_assets in kind asset via assetId. Use at most one batch of two catalog tool calls. Pause only between complete NDJSON lines and before commit_revision. Inspect IDs from the supplied context, current world, or search results. Use the returned bounds and origin to calculate placement. If no suitable match appears, author procedural geometry.";

type SearchArguments = {
  query: string;
  limit?: number;
  maxSizeMeters?: readonly [number, number, number];
  sameKitAs?: string;
};

type InspectArguments = { assetId: string };

type ParsedArguments<T> = { ok: true; value: T } | { ok: false };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function jsonResult(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (utf8Length(serialized) <= MAX_RESULT_BYTES) return serialized;
  return JSON.stringify({ error: "result_too_large" });
}

function errorResult(code: string): string {
  return jsonResult({ error: code });
}

function readArguments<T>(
  argumentsJSON: string,
  validate: (value: unknown) => value is T,
): ParsedArguments<T> {
  if (
    typeof argumentsJSON !== "string" ||
    utf8Length(argumentsJSON) > CATALOG_TOOL_MAX_ARGUMENT_BYTES
  )
    return { ok: false };
  try {
    const value: unknown = JSON.parse(argumentsJSON);
    return validate(value) ? { ok: true, value } : { ok: false };
  } catch {
    return { ok: false };
  }
}

function isSearchArguments(value: unknown): value is SearchArguments {
  if (!isRecord(value)) return false;
  if (
    Object.keys(value).some(
      (key) => !["query", "limit", "maxSizeMeters", "sameKitAs"].includes(key),
    )
  )
    return false;
  const { query, limit, maxSizeMeters, sameKitAs } = value;
  if (
    typeof query !== "string" ||
    query.trim().length === 0 ||
    query.length > MAX_QUERY_CHARACTERS
  )
    return false;
  const roles = query
    .split(/[,;\n&]|\b(?:and|or|plus|alongside)\b/gi)
    .map((role) => role.trim())
    .filter(Boolean);
  const tokens = query.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (
    roles.length === 0 ||
    roles.length > MAX_QUERY_ROLES ||
    tokens.length > MAX_QUERY_TOKENS
  )
    return false;
  if (
    limit !== undefined &&
    (!Number.isSafeInteger(limit) ||
      (limit as number) < 1 ||
      (limit as number) > 6)
  )
    return false;
  if (
    maxSizeMeters !== undefined &&
    (!Array.isArray(maxSizeMeters) ||
      maxSizeMeters.length !== 3 ||
      maxSizeMeters.some(
        (size) =>
          typeof size !== "number" ||
          !Number.isFinite(size) ||
          size < 0 ||
          size > MAX_SIZE_METERS,
      ))
  )
    return false;
  if (
    sameKitAs !== undefined &&
    (typeof sameKitAs !== "string" ||
      sameKitAs.length === 0 ||
      sameKitAs.length > MAX_ASSET_ID_LENGTH)
  )
    return false;
  return true;
}

function isInspectArguments(value: unknown): value is InspectArguments {
  return (
    isRecord(value) &&
    Object.keys(value).length === 1 &&
    Object.hasOwn(value, "assetId") &&
    typeof value.assetId === "string" &&
    value.assetId.length > 0 &&
    value.assetId.length <= MAX_ASSET_ID_LENGTH
  );
}

function sizeMeters(assetId: string): [number, number, number] | undefined {
  const asset = findCatalogAsset(assetId);
  if (!asset) return;
  return asset.bounds.size.map(
    (component) => component * asset.scale.sourceToRuntime,
  ) as [number, number, number];
}

function compactSearchResult(candidate: AssetPromptMetadata) {
  const size = sizeMeters(candidate.id);
  if (!size) return;
  return {
    id: candidate.id,
    label: candidate.label.slice(0, 120),
    summary: candidate.summary.slice(0, MAX_SUMMARY_CHARACTERS),
    sizeMeters: size,
    recommendedCollider: candidate.collision,
  };
}

function inspectFacts(assetId: string) {
  const asset = findCatalogAsset(assetId);
  if (!asset) return;
  const scale = asset.scale.sourceToRuntime;
  const min = asset.bounds.min.map((component) => component * scale);
  const max = asset.bounds.max.map((component) => component * scale);
  const size = asset.bounds.size.map((component) => component * scale);
  const materials = asset.gltf.materials
    .slice(0, MAX_MATERIALS)
    .map((name) => name.slice(0, MAX_MATERIAL_NAME_CHARACTERS));

  return {
    id: asset.id,
    label: asset.label.slice(0, 120),
    sizeMeters: size,
    boundsMeters: { min, max },
    origin: asset.bounds.origin.slice(0, 180),
    sourceUnits: asset.scale.units.slice(0, 80),
    sourceToRuntime: scale,
    recommendedCollider: asset.collision.recommended,
    sizeBytes: asset.sizeBytes,
    sha256: asset.sha256,
    counts: {
      meshes: asset.gltf.meshes,
      nodes: asset.gltf.nodes,
      primitives: asset.gltf.primitives,
      triangles: asset.gltf.triangles,
      vertices: asset.gltf.vertices,
      textures: asset.gltf.textureCount,
      animations: asset.gltf.animationCount,
    },
    materialNames: materials,
    materialsTruncated: asset.gltf.materials.length > materials.length,
  };
}

/** Create a read-only tool session pinned to the active catalog snapshot. */
export function createCatalogToolSession(
  initialCandidates: readonly AssetPromptMetadata[],
  existingAssetIds: readonly string[] = [],
): { execute(name: string, argumentsJSON: string): string } {
  const searchIndex = activeCatalogSearchIndex();
  const inspectableIds = new Set<string>();
  for (const candidate of initialCandidates) {
    if (findCatalogAsset(candidate.id)) inspectableIds.add(candidate.id);
  }
  for (const assetId of existingAssetIds) {
    if (findCatalogAsset(assetId)) inspectableIds.add(assetId);
  }

  function search(args: SearchArguments): string {
    let kitSourceId: string | undefined;
    if (args.sameKitAs !== undefined) {
      if (!inspectableIds.has(args.sameKitAs))
        return errorResult("asset_not_available");
      const sameKitAsset = findCatalogAsset(args.sameKitAs);
      if (!sameKitAsset) return errorResult("asset_not_available");
      kitSourceId = sameKitAsset.sourceId;
    }

    const candidates = searchIndex.search(
      args.query,
      args.limit ?? 6,
      (candidate) => {
        const asset = findCatalogAsset(candidate.id);
        if (!asset) return false;
        if (kitSourceId !== undefined && asset.sourceId !== kitSourceId)
          return false;
        if (args.maxSizeMeters) {
          const size = asset.bounds.size.map(
            (component) => component * asset.scale.sourceToRuntime,
          );
          if (
            size.some(
              (component, axis) => component > args.maxSizeMeters![axis],
            )
          )
            return false;
        }
        return true;
      },
    );
    const results = candidates.flatMap((candidate) => {
      const result = compactSearchResult(candidate);
      return result ? [result] : [];
    });
    const payload = JSON.stringify({ results });
    if (utf8Length(payload) > MAX_RESULT_BYTES)
      return errorResult("result_too_large");
    for (const candidate of candidates) inspectableIds.add(candidate.id);
    return payload;
  }

  function inspect(args: InspectArguments): string {
    if (!inspectableIds.has(args.assetId))
      return errorResult("asset_not_available");
    const facts = inspectFacts(args.assetId);
    return facts ? jsonResult(facts) : errorResult("asset_not_available");
  }

  return {
    execute(name: string, argumentsJSON: string): string {
      if (name === "search_assets") {
        const parsed = readArguments(argumentsJSON, isSearchArguments);
        return parsed.ok
          ? search(parsed.value)
          : errorResult("invalid_arguments");
      }
      if (name === "inspect_asset") {
        const parsed = readArguments(argumentsJSON, isInspectArguments);
        return parsed.ok
          ? inspect(parsed.value)
          : errorResult("invalid_arguments");
      }
      return errorResult("unknown_tool");
    },
  };
}
