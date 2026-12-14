import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CATALOG_SCENE_KIT_VERSION,
  catalogHeroCandidates,
  catalogSceneKitBindings,
  catalogSceneKits,
  findCatalogSceneKits,
  getCatalogHeroCandidate,
  getCatalogSceneKit,
} from "../src/lib/catalog-scene-kits";
import {
  interactionPrefabEntityIds,
  interactionPrefabSchema,
} from "../src/lib/interaction-prefabs";

interface AssetPin {
  id: string;
  sha256: string;
  runtimeProfile?: {
    clips: { id: string; name: string }[];
    nodes?: { id: string; name: string }[];
  };
}

interface PinnedPack {
  source: { sourceId: string; archive: { sha256: string } };
  assets: AssetPin[];
}

interface ReviewRecord {
  browserReportSha256: string;
  decisions: {
    id: string;
    sha256: string;
    evidenceSha256: string;
    decision: string;
  }[];
}

const repo = new URL("../", import.meta.url);
const admissions = "assets/catalog/admissions/expansion-20261214/";
function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(new URL(file, repo), "utf8")) as T;
}

const packs = [
  ...Object.values(
    readJson<{ packs: Record<string, PinnedPack> }>(
      admissions + "approved-file-pins.json",
    ).packs,
  ),
  ...["wave-two", "wave-three", "wave-four", "animated-supply"].flatMap(
    (cohort) =>
      readJson<{ packs: PinnedPack[] }>(
        admissions + cohort + "/approved-file-pins.json",
      ).packs,
  ),
];

const inventoryEntries = packs.flatMap((pack) =>
  pack.assets.map(
    (asset) => [asset.id, { asset, source: pack.source }] as const,
  ),
);
const inventory = new Map(inventoryEntries);
const available = new Set(inventory.keys());
const digests = new Map(
  inventoryEntries.map(([id, { asset }]) => [id, asset.sha256]),
);

describe("catalog scene kits", () => {
  it("reconciles every exact model role with the approved aggregate inventory", () => {
    expect(inventory.size).toBe(inventoryEntries.length);
    expect(catalogSceneKits).toHaveLength(12);
    expect(new Set(catalogSceneKits.map(({ id }) => id)).size).toBe(12);

    for (const kit of catalogSceneKits) {
      expect(kit.roles.length).toBeGreaterThanOrEqual(5);
      expect(kit.roles.length).toBeLessThanOrEqual(7);
      expect(new Set(kit.roles.map(({ id }) => id)).size).toBe(
        kit.roles.length,
      );
      for (const kind of ["protagonist", "landmark", "terrain", "prop"]) {
        expect(kit.roles.some((role) => role.kind === kind)).toBe(true);
      }
      for (const color of kit.palette) expect(color).toMatch(/^#[0-9a-f]{6}$/);
      for (const role of kit.roles) {
        if (role.source === "authored") continue;
        const pin = inventory.get(role.asset.id)?.asset;
        expect(pin?.sha256, role.asset.id).toBe(role.asset.sha256);
        if (role.kind === "protagonist") {
          expect(pin?.runtimeProfile?.clips.length ?? 0).toBeGreaterThan(0);
        }
      }
    }

    const archer = inventory.get("kenney.mini-forest.character-archer")?.asset;
    expect(archer?.runtimeProfile?.nodes).toContainEqual(
      expect.objectContaining({ id: "node-6", name: "arm-right" }),
    );
    const pilot = getCatalogSceneKit("lantern-planet")?.fixture;
    expect(pilot).toBeDefined();
    expect(pilot?.report).toMatch(/storybook-catalog-pilot/);
  });

  it("finds all twelve starting compositions with thematic queries", () => {
    for (const kit of catalogSceneKits) {
      const [match] = findCatalogSceneKits({
        query: "Build a small " + kit.searchTerms[0],
        limit: 1,
        availableAssetIds: available,
        availableAssetDigests: digests,
      });
      expect(match?.id).toBe(kit.id);
      expect(
        findCatalogSceneKits({
          query: kit.label,
          limit: 1,
          availableAssetIds: available,
          availableAssetDigests: digests,
        })[0]?.id,
      ).toBe(kit.id);

      expect(match?.schemaVersion).toBe(CATALOG_SCENE_KIT_VERSION);
      expect(match?.materials).toBe(kit.materials);
      expect(match?.prefabs).toEqual(kit.prefabs);
      expect(Buffer.byteLength(JSON.stringify(match))).toBeLessThan(6 * 1024);
    }
    expect(getCatalogSceneKit("missing")).toBeUndefined();
  });

  it("filters a kit by the actual usable snapshot and suppresses missing dressing", () => {
    const options = {
      query: "a storybook planet with a lantern switch",
      limit: 1,
      availableAssetIds: new Set(available),
      availableAssetDigests: new Map(digests),
    };
    options.availableAssetIds.delete("kenney.cube-pets.animal-fox");
    const [availableKit] = findCatalogSceneKits(options);
    expect(availableKit.id).toBe("lantern-planet");
    expect(availableKit.roles.some(({ id }) => id === "fox")).toBe(false);

    options.availableAssetIds.add("kenney.cube-pets.animal-fox");
    options.availableAssetDigests.set(
      "kenney.cube-pets.animal-fox",
      "0".repeat(64),
    );
    expect(
      findCatalogSceneKits(options)[0]?.roles.some(({ id }) => id === "fox"),
    ).toBe(false);

    options.availableAssetDigests.delete("kaykit.halloween.lantern-standing");
    expect(findCatalogSceneKits(options)).toEqual([]);
    options.availableAssetIds.delete("kaykit.halloween.lantern-standing");
    expect(findCatalogSceneKits(options)).toEqual([]);
  });

  it("keeps bounded search replies inside the catalog tool envelope", () => {
    const options = {
      query:
        "cozy diner, lunar outpost, underwater garden, arcade maze or cave expedition",
      availableAssetIds: available,
    };
    expect(findCatalogSceneKits({ ...options, limit: 1000 })).toHaveLength(3);
    const two = findCatalogSceneKits({ ...options, limit: 2 });
    expect(two).toHaveLength(2);
    expect(Buffer.byteLength(JSON.stringify(two))).toBeLessThan(8 * 1024);
    expect(findCatalogSceneKits({ ...options, limit: 0 })).toEqual([]);
    expect(
      findCatalogSceneKits({ ...options, query: "unrelated spreadsheet" }),
    ).toEqual([]);
    expect(
      findCatalogSceneKits({
        ...options,
        query: "x".repeat(321) + " arcade maze",
      }),
    ).toEqual([]);
    expect(
      findCatalogSceneKits({
        ...options,
        query: "lunar outpost",
        availableAssetIds: new Set(),
      }),
    ).toEqual([]);
  });

  it("instantiates every guide recipe through the actual prefab schema", () => {
    for (const kit of catalogSceneKits) {
      const entities = Object.fromEntries(
        kit.roles.map(({ id }) => [id, `placed-${id}`]),
      );
      const prefabs = catalogSceneKitBindings(kit, entities);
      expect(prefabs.length).toBeGreaterThan(0);
      for (const prefab of prefabs) {
        expect(interactionPrefabSchema.parse(prefab)).toEqual(prefab);
        expect(
          interactionPrefabEntityIds(prefab).every((id) =>
            Object.values(entities).includes(id),
          ),
        ).toBe(true);
      }
    }
  });

  it("requires scene entity bindings and translates authored world positions", () => {
    const cave = getCatalogSceneKit("cave-expedition")!;
    expect(() => catalogSceneKitBindings(cave, {})).toThrow(
      /Missing scene entity/,
    );
    expect(() =>
      catalogSceneKitBindings(cave, { shutter: "same", control: "same" }),
    ).toThrow(/separate scene entities/);
    expect(() =>
      catalogSceneKitBindings(cave, {
        shutter: "kenney.cave.gate-rock",
        control: "switch",
      }),
    ).toThrow();

    expect(
      catalogSceneKitBindings(
        cave,
        {
          shutter: "a-shutter",
          control: "a-control",
        },
        [5, 2, 3],
      ),
    ).toEqual([
      expect.objectContaining({
        targetId: "a-shutter",
        triggerId: "a-control",
        openPosition: [5, 6, 3],
      }),
    ]);

    const rail = getCatalogSceneKit("city-rail")!;
    expect(catalogSceneKitBindings(rail, { train: "tram" }, [8, 0, 1])).toEqual(
      [
        expect.objectContaining({
          points: [
            [8, 0, -4],
            [8, 0, 6],
          ],
        }),
      ],
    );
  });
});

describe("catalog hero candidates", () => {
  it("pins fifty distinct focal approvals to original and close-up evidence", () => {
    expect(catalogHeroCandidates).toHaveLength(50);
    expect(
      new Set(catalogHeroCandidates.map(({ asset }) => asset.id)).size,
    ).toBe(50);
    expect(
      new Set(catalogHeroCandidates.map(({ asset }) => asset.sha256)).size,
    ).toBe(50);
    const reviews = new Map<string, ReviewRecord>();
    const closeupCohorts = new Map<string, number>();
    let animatedCount = 0;

    for (const candidate of catalogHeroCandidates) {
      const { asset, evidence, qualification } = candidate;
      const pin = inventory.get(asset.id);
      expect(pin?.asset.sha256, asset.id).toBe(asset.sha256);
      expect(pin?.source.sourceId).toBe(candidate.sourceId);
      expect(pin?.source.archive.sha256).toBe(candidate.sourceArchiveSha256);
      expect(candidate.triangles).toBeGreaterThan(0);
      expect(candidate.textureCount).toBeGreaterThanOrEqual(0);
      expect(evidence.angles).toBe(3);
      expect(evidence.sourcePoseSamples).toBe(
        pin?.asset.runtimeProfile?.clips.length ? 2 : 0,
      );
      expect(evidence.closeup.views).toBe(2);
      expect(evidence.closeup.sourcePoseSamples).toBe(evidence.sourcePoseSamples);
      expect(evidence.closeup.browserReportSha256).toMatch(/^[0-9a-f]{64}$/);
      const indexSha256 = evidence.closeup.evidenceIndexSha256;
      expect(indexSha256).toMatch(/^[0-9a-f]{64}$/);
      closeupCohorts.set(indexSha256, (closeupCohorts.get(indexSha256) ?? 0) + 1);
      if (evidence.closeup.sourcePoseSamples > 0) animatedCount += 1;
      let review = reviews.get(evidence.reviewRecord);
      if (!review) {
        review = readJson<ReviewRecord>(evidence.reviewRecord);
        reviews.set(evidence.reviewRecord, review);
      }
      expect(review.browserReportSha256).toBe(evidence.browserReportSha256);
      expect(review.decisions.find(({ id }) => id === asset.id)).toMatchObject({
        sha256: asset.sha256,
        evidenceSha256: evidence.contactSheetSha256,
        decision: "approve",
      });
      expect(qualification).toEqual({
        catalogVisualAdmission: "approved",
        dedicatedCloseupReview: "approved-for-focal-use",
        deviceDetailProfile: "pending",
        kitRuntimeAcceptance: "pending",
      });
      expect(getCatalogHeroCandidate(asset.id)).toBe(candidate);
    }

    expect([...closeupCohorts.values()].sort((a, b) => b - a)).toEqual([39, 10, 1]);
    expect(animatedCount).toBe(17);
    for (const id of [
      "kenney.nature.flower-red-b",
      "kenney.mini-forest.building-platform",
      "kenney.nature.pot-large",
      "kaykit.restaurant.wall-orderwindow",
      "kenney.cave.gate-rock",
      "kenney.cave.template-floor-layer-hole",
      "kenney.moonbase.rocket-fins-a",
      "kenney.office.building-skyscraper-e",
      "kenney.factory.scanner-low",
      "kenney.factory.cog-a",
      "kenney.pirate.ship-ghost",
      "kenney.nature.statue-ring",
    ]) {
      expect(getCatalogHeroCandidate(id), id).toBeUndefined();
    }
  });
});
