import { createCatalogSceneKitStarter } from "../catalog-scene-kit-starters";
import { findCatalogSceneKits } from "../catalog-scene-kits";
import {
  activeCatalogRelease,
  findCatalogAsset,
  promptMetadataFor,
  type AssetPromptMetadata,
  type CatalogAsset,
} from "../asset-catalog";
import { catalogReferenceFor } from "../catalog-reference";
import {
  catalogAssetSupported,
  activeCatalogSearchIndex,
} from "./asset-generation-context";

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
const MAX_SHORTLIST = 12;
const assetStyles = ["stylized", "realistic"] as const;
type AssetStyle = (typeof assetStyles)[number];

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
          style: {
            type: "string",
            enum: assetStyles,
            description:
              "Optional descriptive style, inferred from the asset's kit and tags.",
          },
          maxTriangles: {
            type: "integer",
            minimum: 1,
            maximum: 1_000_000,
            description: "Maximum admitted triangle count for one model.",
          },
          maxModelBytes: {
            type: "integer",
            minimum: 1,
            maximum: 10_000_000,
            description: "Maximum admitted GLB download size for one model.",
          },
          requireAttachmentNodes: {
            type: "boolean",
            description:
              "Require measured, admitted source attachment nodes. Source labels do not imply a hand grip or working interaction.",
          },
          requireEditableParts: {
            type: "boolean",
            description:
              "Require independently named rigid mesh parts admitted for bounded part editing.",
          },
          requireAnimationClips: {
            type: "boolean",
            description:
              "Require measured source animation clips. This does not imply support for playback or interactions.",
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
  {
    type: "function",
    function: {
      name: "search_scene_kits",
      description:
        "Find a coherent scene composition with pinned models, authored roles, palette, lighting and typed interaction templates. Suggestions never override the user's prompt.",
      parameters: strictObject(
        {
          query: {
            type: "string",
            minLength: 1,
            maxLength: MAX_QUERY_CHARACTERS,
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 2,
            description: "Return up to two scene kits; default one.",
          },
        },
        ["query"],
      ),
    },
  },
] as const satisfies readonly ChatCompletionFunctionTool[];

/** Compact model-facing guidance that does not overstate catalog metadata. */
export const catalogToolInstruction =
  "Use search_scene_kits for a coherent composition and search_assets for short object-role queries and inspect_asset for exact approved IDs. Search can filter by per-axis maximum size in meters and same kit, and returns up to six results. You may use IDs returned by search_assets in kind asset via assetId. Use at most one batch of two catalog tool calls. Pause only between complete NDJSON lines and before commit_revision. Inspect IDs from the supplied context, current world, or search results. Use the returned bounds and origin to calculate placement. If no suitable match appears, author procedural geometry.";

/** Native tools run before a new structured scene envelope begins. */
export function catalogLookupInstruction(rounds: number, isNewScene = false) {
  const lead = isNewScene
    ? `IMPORTANT — CATALOG-FIRST SCENE QUALITY: Before writing any JSON scene commands for this new world or game, call search_scene_kits first to discover a tested starter composition (pinned textured/animated models, measured starterLayout, palette, lighting, and working interaction prefabs), and call search_assets for additional props, characters, foliage, structures, or landmarks (up to ${rounds} tool rounds of one call each). Place the returned curated catalog models (kind:"asset") directly for characters, lanterns/lamps, animals, foliage, furniture, and structures instead of rebuilding blocky procedural substitutes when a reviewed catalog model fits; reserve custom browser-manifold geometry for genuinely novel hero objects not in the catalog (such as a spherical planet or glass dome).`
    : `Use search_scene_kits or search_assets when adding new catalog models would improve this edit (tools are optional for scoped recolors/tweaks, up to ${rounds} rounds of one call each).`;
  return `${lead} Keep explicit user constraints, original focal details, and scoped edits authoritative. When a returned scene kit or search includes an animated catalog character with verified attachment nodes (such as arm-right/node-6), prefer placing that animated character (with animationClip) and attaching held props (such as a carry lantern via attachment) plus any requested signature accent details (such as a scarf) rather than building a blocky procedural humanoid, unless the user explicitly asks for an original custom character model. Kit roles marked authored need new geometry, and prefab role IDs must resolve to your real scene entity IDs. When supplied, starterLayout provides measured placements and controller/spawn choices for a working starting composition; adapt it to explicit user constraints and enrich it with atmospheric storytelling props instead of copying it blindly. Apply procedural surface materials (set_surface) to large authored walls and floors so surfaces look textured rather than flat boxes, never float trim models on top of walls, and keep every custom geometry part's position and scale within [-100, 100] (use <= 80m for wide floor or fall-detector slabs). For light switches, place the switch on a dedicated visible switch post/button or the lamp itself, keep the lamp and illuminated ground offset from the player spawn line-of-sight, and prefer the typed lamp interaction prefab with a bright point light (intensity 8–12, distance 10–14) positioned inside the lantern glass so the ground visibly lights up and turns off cleanly on repeated clicks. Build and verify the playable interaction before decorative refinement. Separate different roles in search_assets with semicolons. Use inspect_asset to check dimensions, materials, and resource cost for exact IDs in the supplied scene or search results. Make all tool calls before any scene content. After the last lookup, open one complete commands envelope and author the scene. Use exact asset IDs supplied in context or returned by search. If a lookup returns no match or an error, proceed from available context or author procedural geometry. A tagged use, collider, or source animation count does not verify gameplay behavior.`;
}

type SearchArguments = {
  query: string;
  limit?: number;
  maxSizeMeters?: readonly [number, number, number];
  sameKitAs?: string;
  style?: AssetStyle;
  maxTriangles?: number;
  maxModelBytes?: number;
  requireAnimationClips?: boolean;
  requireAttachmentNodes?: boolean;
  requireEditableParts?: boolean;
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
      (key) =>
        ![
          "query",
          "limit",
          "maxSizeMeters",
          "sameKitAs",
          "style",
          "maxTriangles",
          "maxModelBytes",
          "requireAnimationClips",
          "requireAttachmentNodes",
          "requireEditableParts",
        ].includes(key),
    )
  )
    return false;
  const {
    query,
    limit,
    maxSizeMeters,
    sameKitAs,
    style,
    maxTriangles,
    maxModelBytes,
    requireAnimationClips,
    requireAttachmentNodes,
    requireEditableParts,
  } = value;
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
  return (
    (style === undefined ||
      assetStyles.some((candidate) => candidate === style)) &&
    boundedOptionalInteger(maxTriangles, 1_000_000) &&
    boundedOptionalInteger(maxModelBytes, 10_000_000) &&
    (requireAnimationClips === undefined ||
      typeof requireAnimationClips === "boolean") &&
    (requireAttachmentNodes === undefined ||
      typeof requireAttachmentNodes === "boolean") &&
    (requireEditableParts === undefined ||
      typeof requireEditableParts === "boolean")
  );
}

function boundedOptionalInteger(value: unknown, max: number) {
  return (
    value === undefined ||
    (typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value > 0 &&
      value <= max)
  );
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

function sizeMeters(asset: CatalogAsset) {
  return asset.bounds.size.map(
    (component) => component * asset.scale.sourceToRuntime,
  );
}

function descriptiveStyle(asset: CatalogAsset): AssetStyle | undefined {
  if (
    asset.sourceId.startsWith("poly-haven") ||
    asset.tags.includes("realistic")
  )
    return "realistic";
  if (
    /^(kenney|kaykit|quaternius|assetquest)[.-]/.test(asset.id) ||
    asset.tags.includes("stylized") ||
    asset.tags.includes("low-poly")
  )
    return "stylized";
}

function compactSearchResult(candidate: AssetPromptMetadata) {
  const asset = findCatalogAsset(candidate.id);
  if (!asset) return;
  return {
    id: candidate.id,
    label: candidate.label.slice(0, 120),
    summary: candidate.summary.slice(0, MAX_SUMMARY_CHARACTERS),
    sizeMeters: sizeMeters(asset),
    style: descriptiveStyle(asset),
    triangles: asset.gltf.triangles,
    sizeBytes: asset.sizeBytes,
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
    style: descriptiveStyle(asset),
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
    reference: catalogReferenceFor(asset),
  };
}

/** Create a read-only tool session pinned to the active catalog snapshot. */
export function createCatalogToolSession(
  initialCandidates: readonly AssetPromptMetadata[],
  existingAssetIds: readonly string[] = [],
  options: {
    runtimeProfile?: string;
    materialProfile?: string;
    detailFamily?: string;
  } = {},
) {
  const release = activeCatalogRelease();
  const searchIndex = activeCatalogSearchIndex(release);
  const discovered = new Map<string, AssetPromptMetadata>();
  const inspectableIds = new Set<string>();
  for (const candidate of initialCandidates) {
    if (
      catalogAssetSupported(
        candidate.id,
        options.runtimeProfile,
        options.materialProfile,
        options.detailFamily,
      )
    )
      inspectableIds.add(candidate.id);
  }
  for (const assetId of existingAssetIds) {
    if (
      catalogAssetSupported(
        assetId,
        options.runtimeProfile,
        options.materialProfile,
        options.detailFamily,
      )
    )
      inspectableIds.add(assetId);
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
        if (
          !asset ||
          !catalogAssetSupported(
            candidate.id,
            options.runtimeProfile,
            options.materialProfile,
            options.detailFamily,
          )
        )
          return false;
        if (kitSourceId !== undefined && asset.sourceId !== kitSourceId)
          return false;
        const { maxSizeMeters } = args;
        return (
          (!maxSizeMeters ||
            sizeMeters(asset).every(
              (size, axis) => size <= maxSizeMeters[axis],
            )) &&
          (args.style === undefined ||
            descriptiveStyle(asset) === args.style) &&
          (args.maxTriangles === undefined ||
            asset.gltf.triangles <= args.maxTriangles) &&
          (args.maxModelBytes === undefined ||
            asset.sizeBytes <= args.maxModelBytes) &&
          (!args.requireAnimationClips || asset.gltf.animationCount > 0) &&
          (!args.requireAttachmentNodes ||
            Boolean(asset.runtimeProfile?.nodes?.length)) &&
          (!args.requireEditableParts ||
            Boolean(asset.runtimeProfile?.parts?.length))
        );
      },
    );
    const results = candidates.flatMap((candidate) => {
      const result = compactSearchResult(candidate);
      return result ? [result] : [];
    });
    const payload = JSON.stringify({
      catalogVersion: release.version,
      results,
    });
    if (utf8Length(payload) > MAX_RESULT_BYTES)
      return errorResult("result_too_large");
    for (const candidate of candidates) {
      inspectableIds.add(candidate.id);
      discovered.set(candidate.id, candidate);
    }
    return payload;
  }

  function searchKits(args: { query: string; limit?: number }): string {
    const available = new Map<string, string>(
      release.search.flatMap(({ id }) => {
        const asset = findCatalogAsset(id);
        return asset &&
          catalogAssetSupported(
            id,
            options.runtimeProfile,
            options.materialProfile,
            options.detailFamily,
          )
          ? [[id, asset.sha256] as const]
          : [];
      }),
    );
    const kits = findCatalogSceneKits({
      query: args.query,
      limit: args.limit ?? 1,
      availableAssetIds: new Set(available.keys()),
      availableAssetDigests: available,
    }).map((kit) => {
      try {
        const starter = createCatalogSceneKitStarter(kit.id, (id) =>
          available.has(id) ? findCatalogAsset(id) : undefined,
        );
        return starter
          ? {
              ...kit,
              starterLayout: {
                schemaVersion: "orbsie.catalog-starter-layout/v1",
                ...starter.layout,
              },
            }
          : kit;
      } catch {
        // Reference guidance remains useful when a starter cannot be composed
        // from this exact client-supported snapshot. Never assert a valid layout.
        return kit;
      }
    });
    let payload = JSON.stringify({ catalogVersion: release.version, kits });
    while (utf8Length(payload) > MAX_RESULT_BYTES && kits.length) {
      kits.pop();
      payload = JSON.stringify({ catalogVersion: release.version, kits });
    }
    for (const kit of kits)
      for (const role of kit.roles) {
        if (role.source !== "catalog") continue;
        inspectableIds.add(role.asset.id);
        discovered.set(role.asset.id, promptMetadataFor(role.asset.id));
      }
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
      try {
        if (name === "search_assets") {
          const parsed = readArguments(argumentsJSON, isSearchArguments);
          return parsed.ok
            ? search(parsed.value)
            : errorResult("invalid_arguments");
        }
        if (name === "search_scene_kits") {
          const parsed = readArguments(
            argumentsJSON,
            (value): value is { query: string; limit?: number } =>
              isRecord(value) &&
              Object.keys(value).every(
                (key) => key === "query" || key === "limit",
              ) &&
              isSearchArguments(value) &&
              (value.limit === undefined || Number(value.limit) <= 2),
          );
          return parsed.ok
            ? searchKits(parsed.value)
            : errorResult("invalid_arguments");
        }
        if (name === "inspect_asset") {
          const parsed = readArguments(argumentsJSON, isInspectArguments);
          return parsed.ok
            ? inspect(parsed.value)
            : errorResult("invalid_arguments");
        }
        return errorResult("unknown_tool");
      } catch {
        return errorResult("retrieval_failed");
      }
    },

    continuationShortlist(initial: readonly AssetPromptMetadata[]) {
      const entries = new Map(discovered);
      for (const asset of initial) entries.set(asset.id, asset);
      return [...entries.values()].slice(0, MAX_SHORTLIST);
    },
  };
}
