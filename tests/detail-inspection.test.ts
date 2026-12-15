import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  aggregateSceneDetail,
  BASE_TESSELLATION,
  inspectSceneDetail,
  readGeneratorProvenance,
  recipeStats,
  type InspectableProject,
} from "../src/lib/detail-inspection";

const FIXTURES = join(__dirname, "fixtures/detail-bench");
const world = (name: string): InspectableProject =>
  JSON.parse(readFileSync(join(FIXTURES, "worlds", name, "project.json"), "utf8"));
const live = JSON.parse(
  readFileSync(join(FIXTURES, "live-structural.json"), "utf8"),
) as { worlds: { source: string; entities: InspectableProject["entities"] }[] };

describe("inspectSceneDetail on recorded worlds", () => {
  it("finds astra's 15 single-box customs among 22 entities", () => {
    const scene = inspectSceneDetail(world("astra"));
    expect(scene.summary.entities).toBe(22);
    const singleBoxes = scene.entities.filter(
      (d) =>
        d.kind === "custom" &&
        d.customParts === 1 &&
        d.nodeKinds.box === 1 &&
        d.singlePrimitive,
    );
    expect(singleBoxes).toHaveLength(15);
    expect(singleBoxes.every((d) => d.grid && d.role === "gameplay-solid")).toBe(true);
    expect(scene.summary.grid).toBe(15);
    // The terrazzo floor is terrain; the walls are under their floor.
    expect(scene.entities.find((d) => d.id === "floor")?.role).toBe("terrain");
    expect(scene.underFloor.filter((u) => u.role === "gameplay-solid")).toHaveLength(15);
  });

  it("counts the courier recipe's 22 nodes", () => {
    const scene = inspectSceneDetail(world("courier"));
    const courier = scene.entities.find((d) => d.id === "courier")!;
    expect(courier.kind).toBe("generated:browser-manifold");
    expect(courier.nodes).toBe(22);
    expect(courier.leaves).toBeGreaterThan(1);
    expect(courier.materialSlots).toBeGreaterThan(1);
    expect(courier.role).toBe("hero");
  });

  it("gives the built-in crystal 8 triangles", () => {
    const scene = inspectSceneDetail(world("kind-gallery"));
    const crystal = scene.entities.find((d) => d.id === "kg-crystal")!;
    expect(crystal.estimatedTriangles).toBe(8);
    expect(BASE_TESSELLATION.kinds.crystal).toBe(8);
    expect(crystal.leaves).toBe(1);
  });

  it("reproduces the live structural facts (median parts, non-grid single share)", () => {
    expect(live.worlds).toHaveLength(46);
    const scenes = live.worlds.map((w) => inspectSceneDetail({ entities: w.entities }));
    const total = aggregateSceneDetail(scenes);
    expect(total.medianCustomParts).toBeGreaterThanOrEqual(1);
    expect(total.medianCustomParts).toBeLessThanOrEqual(3);
    expect(total.medianCustomParts).toBe(2);
    expect(total.singlePrimitiveNonGridPercent).toBeGreaterThanOrEqual(24);
    expect(total.singlePrimitiveNonGridPercent).toBeLessThanOrEqual(30);
  });

  it("summarizes every corpus world without throwing", () => {
    const corpus = JSON.parse(readFileSync(join(FIXTURES, "corpus.json"), "utf8"));
    for (const entry of corpus.worlds) {
      const scene = inspectSceneDetail(world(entry.name));
      expect(scene.summary.entities).toBeGreaterThan(0);
      for (const d of scene.entities) {
        expect(Number.isFinite(d.leaves)).toBe(true);
        expect(d.sphereShare).toBeGreaterThanOrEqual(0);
        expect(d.sphereShare).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("structural primitives", () => {
  it("expands arrays and instances when counting leaves", () => {
    const stats = recipeStats({
      output: "all",
      nodes: [
        { id: "ball", kind: "sphere", radius: 0.1, segments: 12 },
        { id: "row", kind: "linear-array", input: "ball", count: 4, offset: [0.3, 0, 0] },
        { id: "post", kind: "cylinder", radius: 0.1, height: 1 },
        { id: "posts", kind: "instances", input: "post", transforms: [{}, {}, {}] },
        { id: "paint", kind: "material", input: "posts", color: "#ffffff" },
        { id: "all", kind: "compose", inputs: ["row", "paint"] },
      ],
    });
    expect(stats.leaves).toBe(7);
    expect(stats.spheres).toBe(4);
    expect(stats.materials).toBe(1);
    expect(stats.nodeKinds.sphere).toBe(1);
  });

  it("reads generator provenance tolerantly", () => {
    expect(
      readGeneratorProvenance({
        kind: "generated",
        job: { authoring: { generator: { id: "conifer", version: 1, seed: 7, size: [1, 2, 1] } } },
      }),
    ).toEqual({ id: "conifer", version: 1, seed: 7 });
    expect(readGeneratorProvenance({ kind: "generated", job: { generator: "rock" } })).toEqual({ id: "rock" });
    expect(readGeneratorProvenance({ kind: "generated", job: { authoring: { generator: 5 } } })).toBeUndefined();
    expect(readGeneratorProvenance(undefined)).toBeUndefined();
  });

  it("accepts malformed input without throwing", () => {
    const scene = inspectSceneDetail({
      entities: [
        { id: "a" },
        { id: "b", geometry: { kind: "custom", parts: "nope" } },
        { id: "c", geometry: { kind: "generated", job: { backend: "browser-manifold", recipe: { output: "x", nodes: [{ id: "x", kind: "compose", inputs: ["x"] }] } } } },
        null as never,
      ],
    });
    expect(scene.entities.map((d) => d.id)).toEqual(["a", "b", "c"]);
    expect(scene.entities[2].leaves).toBe(0);
  });

  it("assigns roles from behavior, grid membership, bounds and words", () => {
    const scene = inspectSceneDetail({
      entities: [
        { id: "wall-r0-c0", label: "Wall", geometry: { kind: "custom", parts: [{ shape: "box", position: [0, 0, 0], scale: [1, 1, 1], color: "#ffffff" }] } },
        { id: "slab", label: "Big slab", scale: [8, 1, 8], geometry: { kind: "custom", parts: [{ shape: "box", position: [0, 0, 0], scale: [1, 0.1, 1], color: "#ffffff" }] } },
        { id: "fox", label: "Little fox", geometry: { kind: "custom", parts: [{ shape: "sphere", position: [0, 0, 0], scale: [1, 1, 1], color: "#ff8800" }] } },
        { id: "cup", label: "Tea cup", geometry: { kind: "custom", parts: [{ shape: "cylinder", position: [0, 0, 0], scale: [0.2, 0.2, 0.2], color: "#ffffff" }] } },
        { id: "tower", label: "Clock tower", geometry: { kind: "custom", parts: [{ shape: "box", position: [0, 2, 0], scale: [1, 4, 1], color: "#ffffff" }] } },
        { id: "tree", label: "Pine", geometry: { kind: "asset", assetId: "kenney.nature.tree-default" } },
        { id: "mark", label: "Goal", geometry: { kind: "decal" } },
      ],
    });
    expect(Object.fromEntries(scene.entities.map((d) => [d.id, d.role]))).toEqual({
      "wall-r0-c0": "gameplay-solid",
      slab: "terrain",
      fox: "hero",
      cup: "prop",
      tower: "structure",
      tree: "catalog",
      mark: "marker",
    });
    expect(scene.summary.singlePrimitivePropPercent).toBe(100);
  });
});
