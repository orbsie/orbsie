import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as inspect } from "../src/app/api/catalog/inspect/route";
import { POST as search } from "../src/app/api/catalog/search/route";
import { assetManifest, installCatalogRelease } from "../src/lib/asset-catalog";
import { deriveAssetPolicy, enforceAssetPolicy } from "../src/lib/asset-policy";
import {
  catalogDraftInstruction,
  catalogDraftScopeKey,
  catalogPartDraftInstruction,
  removeCatalogDraft,
} from "../src/lib/catalog-draft";
import { catalogReferenceFor } from "../src/lib/catalog-reference";
import { CATALOG_ARTICULATION_PROFILE } from "../src/lib/catalog-runtime-profile.mjs";

const origin = "http://localhost:3000";
const tree = assetManifest.assets[0];

function request(path: "search" | "inspect", body: unknown, from = origin) {
  return new Request(`${origin}/api/catalog/${path}`, {
    method: "POST",
    headers: { origin: from, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("ORBSIE_VERSIONED_CATALOG", "0");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("model catalog browser", () => {
  it("drafts only admitted editable parts for placement, an existing asset, or a swap", () => {
    const asset = {
      ...tree,
      runtimeProfile: {
        schemaVersion: CATALOG_ARTICULATION_PROFILE,
        kind: "articulated" as const,
        clips: [],
        parts: [
          { id: "node-2", name: "Stem" },
          { id: "node-3", name: "Canopy" },
        ],
      },
    };
    const reference = catalogReferenceFor(asset);
    const tint = { partId: "node-3", tint: "#7570dd" };
    const placement = catalogPartDraftInstruction(reference, tint);
    expect(placement).toMatch(/^Place /);
    expect(placement).toContain(tree.sha256);
    expect(placement).toContain("“Canopy” (part node-3) #7570dd");
    expect(
      catalogPartDraftInstruction(reference, tint, {
        id: "tree-1",
        assetId: tree.id,
      }),
    ).toMatch(/^Edit .+ \(entity tree-1\)/);
    const scale = catalogPartDraftInstruction(
      reference,
      {
        partId: "node-2",
        scale: [1, 1.25, 1],
      },
      { id: "shape-2" },
    );
    expect(scale).toMatch(
      /^Replace the geometry of the selected object \(entity shape-2\)/,
    );
    expect(scale).toContain("“Stem” (part node-2) to [1, 1.25, 1]");
    expect(scale).toContain(
      "stable ID, transform and compatible working behavior",
    );
    expect(
      catalogPartDraftInstruction(catalogReferenceFor(tree), tint),
    ).toBeUndefined();
    expect(
      catalogPartDraftInstruction(reference, { ...tint, partId: "node-99" }),
    ).toBeUndefined();
    expect(
      catalogPartDraftInstruction(reference, {
        partId: "node-3",
        scale: [1, 1, 9],
      }),
    ).toBeUndefined();
    expect(
      catalogPartDraftInstruction(reference, { ...tint, tint: "pink" }),
    ).toBeUndefined();
  });
  it("keeps legacy search semantics and pages the unfiltered gallery", async () => {
    const legacy = await search(request("search", { query: "pine", limit: 1 }));
    expect(legacy.status).toBe(200);
    const body = await legacy.json();
    expect(body.assets).toHaveLength(1);
    expect(body).not.toHaveProperty("entries");
    expect((await search(request("search", { query: "" }))).status).toBe(400);

    const first = await search(
      request("search", { query: "", limit: 3, browse: {} }),
    );
    expect(first.headers.get("cache-control")).toBe("no-store");
    const firstPage = await first.json();
    expect(firstPage.entries).toHaveLength(3);
    expect(firstPage.nextOffset).toBe(3);
    const secondPage = await (
      await search(
        request("search", {
          query: "",
          limit: 3,
          browse: { offset: firstPage.nextOffset },
        }),
      )
    ).json();
    expect(secondPage.entries).toHaveLength(3);
    expect(
      secondPage.entries.map(({ id }: { id: string }) => id),
    ).not.toContain(tree.id);
  });

  it("applies source, texture, style and preference filters before ranking", async () => {
    const browse = {
      sourceId: "kenney-nature-kit-2.1",
      textures: "untextured",
      style: "stylized",
      exclude: [tree.id],
    };
    const narrowed = await (
      await search(request("search", { query: "tree", browse }))
    ).json();
    expect(narrowed.entries.map(({ id }: { id: string }) => id)).toEqual([
      "kenney.nature.tree-pine-tall-a",
    ]);
    const pinned = await (
      await search(
        request("search", { query: "", browse: { include: [tree.id] } }),
      )
    ).json();
    expect(pinned.entries).toMatchObject([
      { id: tree.id, sourceId: tree.sourceId },
    ]);
    const excluded = await (
      await search(
        request("search", {
          query: "tree",
          browse: { ...browse, style: "realistic" },
        }),
      )
    ).json();
    expect(excluded.entries).toEqual([]);
  });

  it("rejects oversized and foreign requests and scopes inspection to exact active IDs", async () => {
    expect(
      (
        await search(
          request("search", { query: "", browse: { offset: 100_000 } }),
        )
      ).status,
    ).toBe(400);
    expect(
      (await search(request("search", { query: "tree", limit: 13 }))).status,
    ).toBe(400);
    expect(
      (
        await search(
          request("search", { query: "tree", browse: { offset: 1 } }),
        )
      ).status,
    ).toBe(400);
    expect(
      (await search(request("search", { query: " ".repeat(32_768) }))).status,
    ).toBe(413);
    expect(
      (
        await inspect(
          request("inspect", { assetId: tree.id }, "https://foreign.test"),
        )
      ).status,
    ).toBe(403);
    expect(
      (await inspect(request("inspect", { assetId: "../private" }))).status,
    ).toBe(400);
    expect(
      (
        await inspect(
          request("inspect", { assetId: tree.id, path: "/alternate.glb" }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await inspect(
          request("inspect", { assetId: tree.id, sha256: "f".repeat(64) }),
        )
      ).status,
    ).toBe(404);
    expect(
      (await inspect(request("inspect", { assetId: "unknown.catalog-model" })))
        .status,
    ).toBe(404);

    const old = {
      ...tree,
      id: "fixture.stale.tree",
      path: "/models/fixture/stale-tree.glb",
      promptSummary: "A fixture tree.",
    };
    installCatalogRelease({
      version: "browser-fixture",
      assets: [old],
      sources: [],
      searchIds: [old.id],
    });
    try {
      expect(
        (await inspect(request("inspect", { assetId: old.id }))).status,
      ).toBe(200);
      installCatalogRelease({
        version: assetManifest.catalogVersion,
        assets: [],
        sources: [],
        searchIds: [],
      });
      expect(
        (await inspect(request("inspect", { assetId: old.id }))).status,
      ).toBe(404);
    } finally {
      installCatalogRelease({
        version: assetManifest.catalogVersion,
        assets: [],
        sources: [],
        searchIds: [],
      });
    }
  });

  it("inspects pinned provenance and measured bounds separately from style", async () => {
    const response = await inspect(
      request("inspect", { assetId: tree.id, sha256: tree.sha256 }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body.reference).toMatchObject({
      schemaVersion: "orbsie.catalog-reference/v1",
      family: { id: tree.id, inferred: true },
      variant: { assetId: tree.id, sha256: tree.sha256, format: "glb" },
      descriptive: {
        style: "stylized",
        summary: expect.stringContaining("canopy"),
      },
      measured: { boundsMeters: { size: tree.bounds.size }, animationCount: 0 },
    });
    expect(body.playback).toMatchObject({
      id: tree.id,
      path: tree.path,
      sha256: tree.sha256,
    });
    expect(body.source.license.spdx).toBe("CC0-1.0");
    expect(body.source.license.textSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(body.source).not.toHaveProperty("downloadUrl");
    expect(body.reference).not.toHaveProperty("parts");
  });

  it("drafts a reference that activates the enforced original-only policy", () => {
    const reference = catalogReferenceFor(tree);
    const draft = catalogDraftInstruction(reference, "reference");
    const policy = deriveAssetPolicy(`Make a woodland scene.\n\n${draft}`);
    expect(policy.requestAssetPolicy).toBe("new-only");
    expect(draft).toContain(tree.id);
    expect(draft).toContain(tree.sha256);
    expect(() =>
      enforceAssetPolicy(
        { entities: [] },
        {
          type: "set_geometry",
          id: "tree",
          geometry: {
            kind: "asset",
            assetId: "kenney.nature.tree-default",
            detail: "refined",
          },
        },
        policy,
      ),
    ).toThrow(/cannot use a catalog asset/);
    const swap = catalogDraftInstruction(reference, "model", "tree-1");
    expect(swap).toContain("entity tree-1");
    expect(swap).toContain(tree.id);
    expect(swap).toContain(tree.sha256);
  });

  it("detects selection, campaign, world and revision changes and clears only the catalog addition", () => {
    const scope = {
      projectId: "world-1",
      revision: 8,
      sceneRevision: 3,
      selectedId: "tree-1",
      campaign: { kind: "level", id: "level-1" },
    };
    const initialScope = catalogDraftScopeKey(scope);
    const text =
      "\n\n" +
      catalogDraftInstruction(
        catalogReferenceFor(tree),
        "model",
        scope.selectedId,
      );
    const userText = "Cozy forest scene.\n\nKeep the walking path.";
    const fullDraft = `Cozy forest scene.${text}\n\nKeep the walking path.`;
    for (const change of [
      { selectedId: "tree-2" },
      { projectId: "world-2" },
      { revision: 9 },
      { sceneRevision: 4 },
      { campaign: { kind: "level", id: "level-2" } },
      { campaign: { kind: "shared-asset", id: "level-1" } },
    ]) {
      expect(catalogDraftScopeKey({ ...scope, ...change })).not.toBe(
        initialScope,
      );
    }
    expect(catalogDraftScopeKey({ ...scope })).toBe(initialScope);
    expect(removeCatalogDraft(fullDraft, text)).toBe(userText);
    expect(removeCatalogDraft(userText, text)).toBe(userText);
  });
});
