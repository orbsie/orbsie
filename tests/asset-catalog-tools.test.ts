import { catalogSceneKits } from "../src/lib/catalog-scene-kits";
import { CATALOG_DETAIL_FAMILY } from "../src/lib/catalog-detail-family.mjs";
import { CATALOG_SURFACE_PROFILE } from "../src/lib/catalog-material-profile.mjs";
import { deriveAssetPolicy } from "../src/lib/asset-policy";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  assetManifest,
  assetPromptCatalog,
  findCatalogAsset,
  installCatalogRelease,
  promptMetadataFor,
} from "../src/lib/asset-catalog";
import { CATALOG_ARTICULATION_PROFILE } from "../src/lib/catalog-runtime-profile.mjs";
import {
  assetCatalogForGeneration,
  activeCatalogSearchIndex,
} from "../src/lib/server/asset-generation-context";
import {
  CATALOG_TOOL_MAX_ARGUMENT_BYTES,
  catalogToolDefinitions,
  catalogToolInstruction,
  createCatalogToolSession,
} from "../src/lib/server/asset-catalog-tools";

const sourceA = assetManifest.sources[0];
const sourceB = {
  ...sourceA,
  sourceId: "fixtures-second-kit",
  license: {
    ...sourceA.license,
    textFile: "assets/catalog/licenses/fixture-second-kit.txt",
    textSha256: createHash("sha256")
      .update("fixture-second-license")
      .digest("hex"),
  },
};
const baseAsset = assetManifest.assets.find(
  ({ storage }) => storage === "gcs",
)!;

function fixtureAsset(
  name: string,
  sourceId: string,
  dimensions: readonly [number, number, number] = [0.5, 0.5, 0.5],
) {
  const sha256 = createHash("sha256").update(name).digest("hex");
  return {
    ...baseAsset,
    id: `fixtures.catalog.${name.toLowerCase()}`,
    path: `/models/catalog/${sha256}.glb`,
    sha256,
    sourceId,
    label: `${name} Widget`,
    tags: ["blue", "widget"],
    promptSummary: `A ${name} blue widget fixture.`,
    sizeBytes: 1024,
    bounds: {
      min: [0, 0, 0],
      max: [...dimensions],
      size: [...dimensions],
      origin: "fixture origin",
    },
  };
}

function installFixtureRelease(
  version: string,
  assets: ReturnType<typeof fixtureAsset>[],
  searchIds = assets.map(({ id }) => id),
) {
  const sourceIds = new Set(assets.map(({ sourceId }) => sourceId));
  installCatalogRelease({
    version,
    assets,
    sources: [sourceA, sourceB].filter(({ sourceId }) =>
      sourceIds.has(sourceId),
    ),
    searchIds,
  });
}

function execute(
  session: ReturnType<typeof createCatalogToolSession>,
  name: string,
  args: unknown,
) {
  return JSON.parse(session.execute(name, JSON.stringify(args))) as Record<
    string,
    unknown
  >;
}

describe("bounded asset catalog tools", () => {
  it("returns only current hash-pinned scene kits and grants inspection of their model roles", () => {
    const kit = catalogSceneKits[0];
    const roles = kit.roles.filter((role) => role.source === "catalog");
    const models = roles.map((role) => ({
      ...fixtureAsset(role.id, sourceA.sourceId),
      id: role.asset.id,
      sha256: role.asset.sha256,
      path: `/models/catalog/${role.asset.sha256}.glb`,
    }));
    installFixtureRelease("scene-kit-fixture", models);
    const session = createCatalogToolSession([]);
    const result = execute(session, "search_scene_kits", {
      query: kit.label,
      limit: 1,
    });
    expect(JSON.stringify(result)).toContain(kit.id);
    expect(
      new TextEncoder().encode(JSON.stringify(result)).length,
    ).toBeLessThanOrEqual(8192);
    expect(
      execute(session, "inspect_asset", { assetId: roles[0].asset.id }),
    ).not.toHaveProperty("error");
    expect(
      execute(session, "search_scene_kits", { query: kit.label, limit: 3 }),
    ).toEqual({ error: "invalid_arguments" });
    expect(
      execute(session, "search_scene_kits", {
        query: kit.label,
        unchecked: true,
      }),
    ).toEqual({ error: "invalid_arguments" });
    const required = roles.find((role) => role.required)!;
    installFixtureRelease(
      "scene-kit-hidden",
      models,
      models.filter(({ id }) => id !== required.asset.id).map(({ id }) => id),
    );
    expect(
      JSON.stringify(
        execute(createCatalogToolSession([]), "search_scene_kits", {
          query: kit.label,
        }),
      ),
    ).not.toContain(`"id":"${kit.id}"`);
  });

  it("gates detail families independently in search, shortlist and inspection", () => {
    const base = fixtureAsset("Detailed", sourceA.sourceId);
    const detailed = {
      ...base,
      detailFamily: {
        schemaVersion: CATALOG_DETAIL_FAMILY,
        geometrySha256: "a".repeat(64),
        variants: (["mobile", "standard", "hero"] as const).map((tier, i) => {
          const sha256 = i
            ? createHash("sha256").update(tier).digest("hex")
            : base.sha256;
          return {
            tier,
            assetId: i ? `${base.id}.${tier}` : base.id,
            sha256,
            path: `/models/catalog/${sha256}.glb`,
            sizeBytes: 1024,
            decodedTextureBytes: 1024,
          };
        }),
      },
    };
    installFixtureRelease("detail-capability", [detailed]);
    const candidate = promptMetadataFor(base.id);
    const old = createCatalogToolSession([candidate], [base.id], {
      runtimeProfile: CATALOG_ARTICULATION_PROFILE,
      materialProfile: CATALOG_SURFACE_PROFILE,
    });
    expect(execute(old, "inspect_asset", { assetId: base.id })).toEqual({
      error: "asset_not_available",
    });
    expect(
      JSON.stringify(execute(old, "search_assets", { query: "blue widget" })),
    ).not.toContain(base.id);
    const policy = deriveAssetPolicy("blue widget");
    expect(
      assetCatalogForGeneration({ entities: [] }, policy).map(({ id }) => id),
    ).not.toContain(base.id);
    expect(
      assetCatalogForGeneration(
        { entities: [] },
        policy,
        undefined,
        undefined,
        CATALOG_DETAIL_FAMILY,
      ).map(({ id }) => id),
    ).toContain(base.id);
    const current = createCatalogToolSession([candidate], [], {
      detailFamily: CATALOG_DETAIL_FAMILY,
    });
    expect(
      execute(current, "inspect_asset", { assetId: base.id }),
    ).toMatchObject({
      reference: {
        family: { inferred: false },
        capabilities: { detailFamily: { geometrySha256: "a".repeat(64) } },
      },
    });
  });

  it("requires the separate material capability for cutout/emissive records", () => {
    const cutout = {
      ...fixtureAsset("Cutout", sourceA.sourceId),
      materialProfile: {
        schemaVersion: CATALOG_SURFACE_PROFILE,
        alphaCutoff: 0.5,
      },
    };
    installFixtureRelease("catalog-material-capability", [cutout]);
    const candidate = promptMetadataFor(cutout.id);
    const old = createCatalogToolSession([candidate], [], {
      runtimeProfile: CATALOG_ARTICULATION_PROFILE,
    });
    expect(execute(old, "inspect_asset", { assetId: cutout.id })).toEqual({
      error: "asset_not_available",
    });
    expect(
      JSON.stringify(execute(old, "search_assets", { query: "blue widget" })),
    ).not.toContain(cutout.id);
    const current = createCatalogToolSession([candidate], [], {
      materialProfile: CATALOG_SURFACE_PROFILE,
    });
    expect(
      execute(current, "inspect_asset", { assetId: cutout.id }),
    ).toMatchObject({
      reference: { capabilities: { materialProfile: { alphaCutoff: 0.5 } } },
    });
  });
  it("keeps animated records out of older client shortlists and tools", () => {
    const animated = {
      ...fixtureAsset("Animated", sourceA.sourceId),
      runtimeProfile: {
        schemaVersion: CATALOG_ARTICULATION_PROFILE,
        kind: "skinned" as const,
        clips: [{ id: "clip-0", name: "Walk", durationSeconds: 1 }],
        defaultClip: "clip-0",
        nodes: [
          {
            id: "node-0",
            name: "Mount",
            restMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          },
        ],
        parts: [
          { id: "node-1", name: "Wing left" },
          { id: "node-2", name: "Wing right" },
        ],
      },
      gltf: { ...baseAsset.gltf, animationCount: 1 },
    };
    const still = fixtureAsset("Static", sourceA.sourceId);
    installFixtureRelease("catalog-capability", [animated, still]);
    const policy = deriveAssetPolicy("blue widget");
    expect(
      assetCatalogForGeneration({ entities: [] }, policy).map(({ id }) => id),
    ).not.toContain(animated.id);
    expect(
      assetCatalogForGeneration(
        { entities: [] },
        policy,
        CATALOG_ARTICULATION_PROFILE,
      ).map(({ id }) => id),
    ).toContain(animated.id);
    const old = createCatalogToolSession(
      [promptMetadataFor(animated.id)],
      [animated.id],
    );
    expect(execute(old, "inspect_asset", { assetId: animated.id })).toEqual({
      error: "asset_not_available",
    });
    expect(
      JSON.stringify(execute(old, "search_assets", { query: "blue widget" })),
    ).not.toContain(animated.id);
    const current = createCatalogToolSession(
      [promptMetadataFor(animated.id)],
      [],
      { runtimeProfile: CATALOG_ARTICULATION_PROFILE },
    );
    const filtered = execute(current, "search_assets", {
      query: "blue widget",
      requireAttachmentNodes: true,
      requireEditableParts: true,
    });
    expect(JSON.stringify(filtered)).toContain(animated.id);
    expect(JSON.stringify(filtered)).not.toContain(still.id);
    expect(
      execute(current, "inspect_asset", { assetId: animated.id }),
    ).toMatchObject({
      reference: {
        capabilities: { runtimeProfile: { clips: [{ id: "clip-0" }] } },
      },
    });
  });
  it("declares strict OpenAI Chat Completions tools and compact guidance", () => {
    expect(
      catalogToolDefinitions.map(({ function: tool }) => tool.name),
    ).toEqual(["search_assets", "inspect_asset", "search_scene_kits"]);
    for (const { function: tool } of catalogToolDefinitions) {
      expect(tool.parameters).toMatchObject({
        type: "object",
        additionalProperties: false,
      });
    }
    expect(catalogToolInstruction).toContain("IDs returned by search_assets");
    expect(catalogToolInstruction).toContain("between complete NDJSON lines");
    expect(catalogToolInstruction).toContain("one batch of two");
  });

  it("filters before the six-result limit and scopes inspect permission", () => {
    const large = fixtureAsset("Large", sourceA.sourceId, [4, 4, 4]);
    const small = fixtureAsset("Small", sourceB.sourceId, [0.5, 0.6, 0.7]);
    const hidden = fixtureAsset("Hidden", sourceA.sourceId, [0.25, 0.25, 0.25]);
    hidden.tags.splice(0, hidden.tags.length, "orange", "unavailable");
    const extras = Array.from({ length: 7 }, (_, index) =>
      fixtureAsset(`Extra${index}`, sourceA.sourceId),
    );
    installFixtureRelease("catalog-tools-filters", [
      large,
      small,
      hidden,
      ...extras,
    ]);

    const session = createCatalogToolSession([promptMetadataFor(small.id)]);
    const sizeFiltered = execute(session, "search_assets", {
      query: "blue widget",
      limit: 1,
      maxSizeMeters: [1, 1, 1],
    });
    expect(sizeFiltered.results).toMatchObject([{ id: small.id }]);

    const kitFiltered = execute(session, "search_assets", {
      query: "blue widget",
      limit: 1,
      sameKitAs: small.id,
    });
    expect(kitFiltered.results).toMatchObject([{ id: small.id }]);

    const capped = execute(session, "search_assets", {
      query: "blue widget",
      limit: 6,
    });
    expect(capped.results).toHaveLength(6);

    const found = execute(session, "inspect_asset", { assetId: small.id });
    expect(found).toMatchObject({
      id: small.id,
      sizeMeters: [0.5, 0.6, 0.7],
      boundsMeters: { min: [0, 0, 0], max: [0.5, 0.6, 0.7] },
      origin: "fixture origin",
      recommendedCollider: small.collision.recommended,
      sizeBytes: 1024,
      sha256: small.sha256,
      counts: {
        meshes: small.gltf.meshes,
        triangles: small.gltf.triangles,
        vertices: small.gltf.vertices,
      },
      materialNames: small.gltf.materials,
    });
    expect(found).not.toHaveProperty("sourcePageUrl");
    expect(found).not.toHaveProperty("path");
    expect(found).not.toHaveProperty("attachmentPoints");
    expect(execute(session, "inspect_asset", { assetId: hidden.id })).toEqual({
      error: "asset_not_available",
    });
  });

  it("uses measured device-cost and clip filters without implying gameplay support", () => {
    const session = createCatalogToolSession([]);
    const bridgeId = "kenney.nature.bridge-wood";
    const bridge = findCatalogAsset(bridgeId)!;
    expect(
      execute(session, "search_assets", {
        query: bridgeId,
        style: "stylized",
        maxTriangles: bridge.gltf.triangles,
        maxModelBytes: bridge.sizeBytes,
      }).results,
    ).toMatchObject([
      {
        id: bridgeId,
        style: "stylized",
        triangles: bridge.gltf.triangles,
        sizeBytes: bridge.sizeBytes,
      },
    ]);
    for (const filters of [
      { maxTriangles: bridge.gltf.triangles - 1 },
      { maxModelBytes: bridge.sizeBytes - 1 },
      { requireAnimationClips: true },
      { style: "realistic" },
    ])
      expect(
        execute(session, "search_assets", {
          query: bridgeId,
          ...filters,
        }),
      ).toMatchObject({ catalogVersion: expect.any(String), results: [] });
  });

  it("allows inspection of exact world references and rejects malformed calls", () => {
    const existing = assetPromptCatalog[0];
    const hidden = assetPromptCatalog[1];
    const session = createCatalogToolSession([existing], [hidden.id]);

    expect(
      execute(session, "inspect_asset", { assetId: existing.id }),
    ).toMatchObject({ id: existing.id, sha256: expect.any(String) });
    expect(
      execute(session, "inspect_asset", { assetId: hidden.id }),
    ).toMatchObject({ id: hidden.id });
    expect(session.execute("inspect_asset", "{broken")).toBe(
      '{"error":"invalid_arguments"}',
    );
    expect(
      execute(session, "search_assets", {
        query: "tree",
        unexpected: true,
      }),
    ).toEqual({ error: "invalid_arguments" });
    expect(
      execute(session, "search_assets", {
        query: Array(10).fill("tree").join(";"),
      }),
    ).toEqual({ error: "invalid_arguments" });
    expect(session.execute("unknown", "{}")).toBe('{"error":"unknown_tool"}');
    expect(
      session.execute(
        "inspect_asset",
        `${JSON.stringify({ assetId: existing.id })}${" ".repeat(CATALOG_TOOL_MAX_ARGUMENT_BYTES)}`,
      ),
    ).toBe('{"error":"invalid_arguments"}');
    expect(findCatalogAsset(existing.id)).toBeDefined();
  });

  it("pins each session to its catalog selection and reuses each cached index", () => {
    const alpha = fixtureAsset("AlphaPin", sourceA.sourceId);
    const beta = fixtureAsset("BetaPin", sourceA.sourceId);
    installFixtureRelease("catalog-tools-pin-alpha", [alpha]);
    const oldIndex = activeCatalogSearchIndex();
    const firstSession = createCatalogToolSession([]);
    expect(activeCatalogSearchIndex()).toBe(oldIndex);
    expect(
      execute(firstSession, "search_assets", { query: "AlphaPin widget" })
        .results,
    ).toMatchObject([{ id: alpha.id }]);

    installFixtureRelease("catalog-tools-pin-beta", [beta]);
    const nextIndex = activeCatalogSearchIndex();
    expect(nextIndex).not.toBe(oldIndex);
    expect(activeCatalogSearchIndex()).toBe(nextIndex);
    const nextSession = createCatalogToolSession([]);

    expect(
      execute(firstSession, "search_assets", { query: "BetaPin" }).results,
    ).toEqual([]);
    expect(
      execute(nextSession, "search_assets", { query: "BetaPin" }).results,
    ).toMatchObject([{ id: beta.id }]);
    expect(
      execute(firstSession, "search_assets", { query: "AlphaPin" }).results,
    ).toMatchObject([{ id: alpha.id }]);
  });
});
