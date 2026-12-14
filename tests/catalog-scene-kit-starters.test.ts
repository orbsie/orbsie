import { describe, expect, it } from "vitest";
import { assetManifest, type CatalogAsset } from "../src/lib/asset-catalog";
import { addEditorPlaybackAssets } from "../src/lib/asset-playback-catalog";
import { runGameVerification } from "../src/lib/authoring-playtest";
import { CATALOG_ARTICULATION_PROFILE } from "../src/lib/catalog-runtime-profile.mjs";
import { catalogSceneKits } from "../src/lib/catalog-scene-kits";
import {
  catalogSceneKitStarterIds,
  createCatalogSceneKitStarter,
} from "../src/lib/catalog-scene-kit-starters";

const pins = Object.fromEntries(
  catalogSceneKits.flatMap(({ roles }) =>
    roles.flatMap((role) =>
      role.source === "catalog" ? [[role.asset.id, role.asset.sha256]] : [],
    ),
  ),
);
// Deterministic approved-record doubles exercise construction independently of
// the local release. The browser fixture uses the staged GLBs and their measured bounds.
const assets = new Map<string, CatalogAsset>(
  Object.entries(pins).map(([id, sha256]) => [
    id,
    {
      ...assetManifest.assets[0],
      id,
      label: id,
      sha256,
      path: `/models/catalog/${sha256}.glb`,
      bounds: {
        min: [-0.2, -0.2, -0.3],
        max: [0.8, 0.8, 0.7],
        size: [1, 1, 1],
        origin: "test fixture bounds",
      },
      ...(id === "kenney.mini-forest.character-archer" ||
      id === "kenney.cube-pets.animal-fox" ||
      id === "gobkit.animal006.bluetang"
        ? {
            runtimeProfile: {
              schemaVersion: CATALOG_ARTICULATION_PROFILE,
              kind: "articulated",
              clips: [{ id: "clip-0", name: "walk", durationSeconds: 1 }],
              defaultClip: "clip-0",
              nodes: [
                {
                  id: "node-6",
                  name: "arm-right",
                  restMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
                },
              ],
            },
          }
        : {}),
    },
  ]),
);
addEditorPlaybackAssets(
  { schemaVersion: "orbsie.asset-catalog/v1", assets: [...assets.values()] },
  [...assets.keys()],
);
const resolve = (id: string) => assets.get(id);

describe("catalog scene kit starters", () => {
  it("builds all 12 reviewed guides as deterministic, bounded projects", () => {
    expect(catalogSceneKitStarterIds).toEqual(
      catalogSceneKits.map(({ id }) => id),
    );
    expect(catalogSceneKitStarterIds).toHaveLength(12);
    for (const guide of catalogSceneKits) {
      const result = createCatalogSceneKitStarter(guide.id, resolve)!;
      expect(result).toEqual(createCatalogSceneKitStarter(guide.id, resolve));
      expect(result.project.id).toBe(`catalog-starter-${guide.id}`);
      expect(result.project.messages).toEqual([]);
      expect(result.project.entities.length).toBeLessThanOrEqual(25);
      expect(result.assetPins.length).toBeLessThanOrEqual(8);
      expect(result.layout.spawn).toEqual(result.project.game?.spawn);
      expect(result.verification.length).toBeGreaterThan(0);
      expect(result.project.interactionPrefabs?.length).toBeGreaterThan(0);
      const byId = new Map(
        result.project.entities.map((entity) => [entity.id, entity]),
      );
      for (const { role, position, scale, rotation } of result.layout
        .placements) {
        const entity = byId.get(result.roleEntities[role]);
        expect(entity?.position).toEqual(position);
        expect(entity?.scale).toEqual(scale);
        expect(entity?.rotation).toEqual(rotation);
      }
      expect(new Set(result.assetPins.map(({ id }) => id))).toEqual(
        new Set(
          result.project.entities.flatMap(({ geometry }) =>
            geometry?.kind === "asset" ? [geometry.assetId] : [],
          ),
        ),
      );
    }
    expect(createCatalogSceneKitStarter("unknown", resolve)).toBeUndefined();
  });

  it("requires exact approved models and omits absent optional props", () => {
    expect(() =>
      createCatalogSceneKitStarter("village-farm", (id) =>
        id === "kenney.nature.crop-pumpkin" ? undefined : resolve(id),
      ),
    ).toThrow(/pinned model/);
    const missingFence = createCatalogSceneKitStarter("village-farm", (id) =>
      id === "kenney.nature.fence-planks" ? undefined : resolve(id),
    )!;
    expect(missingFence.roleEntities).not.toHaveProperty("fence");
    expect(
      missingFence.project.entities.some(({ id }) => id.startsWith("fence")),
    ).toBe(false);
    expect(() =>
      createCatalogSceneKitStarter("village-farm", (id) =>
        id === "kenney.nature.crop-pumpkin"
          ? { ...resolve(id)!, sha256: "0".repeat(64) }
          : resolve(id),
      ),
    ).toThrow(/pinned model/);
  });

  it("fits model dimensions and centers asymmetric origins on the planned footpoint", () => {
    const { project } = createCatalogSceneKitStarter("village-farm", resolve)!;
    const path = project.entities.find(({ id }) => id === "path")!;
    expect(path.scale).toEqual([1.35, 0.045, 1.25]);
    expect(path.position[0] + 0.3 * path.scale[0]).toBeCloseTo(0, 9);
    expect(path.position[1] - 0.2 * path.scale[1]).toBeCloseTo(0.006, 9);
    expect(path.position[2] + 0.2 * path.scale[2]).toBeCloseTo(3.75, 9);
  });

  it("binds portable lamp, doorway and patrol rules with independent witnesses", async () => {
    for (const [kit, kind] of [
      ["factory-workshop", "lamp"],
      ["cave-expedition", "sliding-door"],
      ["city-rail", "patrol"],
    ]) {
      const { project, verification } = createCatalogSceneKitStarter(
        kit,
        resolve,
      )!;
      expect(
        project.interactionPrefabs?.some(({ spec }) => spec.kind === kind),
      ).toBe(true);
      for (const plan of verification) {
        const witness = await runGameVerification(
          project,
          plan,
          AbortSignal.timeout(5_000),
        );
        expect(witness.status).toBe("passed");
      }
    }
  });
});
