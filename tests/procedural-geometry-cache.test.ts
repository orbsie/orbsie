import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import * as geometryModule from "../src/lib/geometry";
import * as particleModule from "../src/lib/formation-particles";
import { formationParticles } from "../src/lib/formation-particles";
import {
  clearProceduralGeometryCache,
  instantiateProceduralGeometry,
  instantiateProceduralParticles,
  PROCEDURAL_GEOMETRY_CACHE_MAX_BYTES,
  PROCEDURAL_GEOMETRY_CACHE_MAX_ENTRIES,
  proceduralAppearance,
  proceduralGeometryCacheStats,
  proceduralGeometrySource,
  proceduralLocalBounds,
} from "../src/lib/procedural-geometry-cache";
import { entitySchema, type Entity } from "../src/lib/protocol";

function procedural(
  id: string,
  geometry: Record<string, unknown> | undefined,
  color = "#d77fa1",
): Entity {
  return entitySchema.parse({
    id,
    label: id,
    position: [0, 0, 0],
    color,
    stage: "ready",
    geometry,
  });
}

const fruitTree = {
  kind: "tree",
  detail: "refined",
  parts: [
    {
      shape: "sphere",
      position: [1, 2, 0.4],
      scale: [0.3, 0.3, 0.3],
      color: "#2468bd",
    },
  ],
};

function array(geometry: THREE.BufferGeometry, name: string) {
  return Array.from(geometry.getAttribute(name).array as Float32Array);
}

beforeEach(() => clearProceduralGeometryCache());
afterEach(() => vi.restoreAllMocks());

describe("procedural geometry cache", () => {
  it("shares one build across identical recipes and separate recipe objects", () => {
    const build = vi.spyOn(geometryModule, "entityGeometry");
    const a = procedural("flower-a", { kind: "flower", detail: "refined" });
    const b = procedural("flower-b", { kind: "flower", detail: "refined" });
    expect(a.geometry).not.toBe(b.geometry);

    const first = proceduralGeometrySource(a.geometry);
    const second = proceduralGeometrySource(b.geometry);
    expect(second).toBe(first);
    expect(build).toHaveBeenCalledTimes(1);

    // Different shapes and detail levels are distinct builds.
    proceduralGeometrySource({
      ...a.geometry!,
      detail: "coarse",
    } as Entity["geometry"]);
    proceduralGeometrySource(procedural("rock", { kind: "rock" }).geometry);
    expect(build).toHaveBeenCalledTimes(3);
    expect(proceduralGeometryCacheStats().entries).toBe(3);
  });

  it("colors owned instances exactly like entityGeometry for color, recolor and tint", () => {
    const tree = procedural("tree", fruitTree, "#43864c");
    const shared = proceduralGeometrySource(tree.geometry);
    const recolored = { ...tree, color: "#ed99b5" };
    // set_material writes a new recipe object that carries the tint.
    const tinted = {
      ...tree,
      color: "#ffcc00",
      geometry: { ...tree.geometry!, tint: "#ffcc00" },
    } as Entity;
    for (const entity of [tree, recolored, tinted]) {
      const source = proceduralGeometrySource(entity.geometry);
      expect(source).toBe(shared);
      const appearance = proceduralAppearance(entity.geometry, entity.color);
      const owned = instantiateProceduralGeometry(source, appearance);
      const ownedParticles = instantiateProceduralParticles(source, appearance);
      const expected = geometryModule.entityGeometry(entity);
      const expectedParticles = formationParticles(expected);
      expect(array(owned, "position")).toEqual(array(expected, "position"));
      expect(array(owned, "normal")).toEqual(array(expected, "normal"));
      expect(array(owned, "color")).toEqual(array(expected, "color"));
      expect(array(ownedParticles, "position")).toEqual(
        array(expectedParticles, "position"),
      );
      const ownedColors = array(ownedParticles, "color");
      const expectedColors = array(expectedParticles, "color");
      expect(ownedColors).toHaveLength(expectedColors.length);
      for (let index = 0; index < ownedColors.length; index++)
        expect(ownedColors[index]).toBeCloseTo(expectedColors[index], 5);
      expect(array(ownedParticles, "aFromColor")).toEqual(ownedColors);
      // Instances are owned copies; the shared build is never mutated.
      expect(owned.getAttribute("color")).not.toBe(
        source.geometry.getAttribute("color"),
      );
      for (const geometry of [
        owned,
        ownedParticles,
        expected,
        expectedParticles,
      ])
        geometry.dispose();
    }
    expect(proceduralGeometryCacheStats().entries).toBe(1);
  });

  it("makes zero entityGeometry or particle sampling calls for a recolor", () => {
    const tree = procedural("tree", fruitTree, "#43864c");
    const sample = vi.spyOn(particleModule, "formationParticles");
    // Bounds never sample particles; the first Formation use samples once.
    expect(proceduralLocalBounds(tree.geometry)).toBeDefined();
    expect(sample).not.toHaveBeenCalled();
    const appearance = proceduralAppearance(tree.geometry, tree.color);
    const source = proceduralGeometrySource(tree.geometry);
    instantiateProceduralParticles(source, appearance).dispose();
    instantiateProceduralParticles(source, appearance).dispose();
    expect(sample).toHaveBeenCalledTimes(1);
    sample.mockClear();
    const build = vi.spyOn(geometryModule, "entityGeometry");
    for (const color of ["#ed99b5", "#123456", "#fedcba"]) {
      for (const recipe of [
        tree.geometry,
        { ...tree.geometry!, tint: color } as Entity["geometry"],
      ]) {
        const source = proceduralGeometrySource(recipe);
        const appearance = proceduralAppearance(recipe, color);
        instantiateProceduralGeometry(source, appearance).dispose();
        instantiateProceduralParticles(source, appearance).dispose();
      }
    }
    expect(build).not.toHaveBeenCalled();
    expect(sample).not.toHaveBeenCalled();
  });

  it("samples each particle budget once and matches formationParticles", () => {
    const flower = procedural("flower", { kind: "flower" }, "#f2a7c3");
    const source = proceduralGeometrySource(flower.geometry);
    const appearance = proceduralAppearance(flower.geometry, flower.color);
    const sample = vi.spyOn(particleModule, "formationParticles");
    const large = instantiateProceduralParticles(source, appearance, 4096);
    const again = instantiateProceduralParticles(source, appearance, 4096);
    const small = instantiateProceduralParticles(source, appearance, 512);
    expect(sample).toHaveBeenCalledTimes(2);
    sample.mockRestore();
    expect(large.getAttribute("position").count).toBe(4096);
    expect(small.getAttribute("position").count).toBe(512);
    expect(array(again, "color")).toEqual(array(large, "color"));
    const expected = formationParticles(
      geometryModule.entityGeometry(flower),
      512,
    );
    expect(array(small, "position")).toEqual(array(expected, "position"));
    const colors = array(small, "color");
    const expectedColors = array(expected, "color");
    for (let index = 0; index < colors.length; index++)
      expect(colors[index]).toBeCloseTo(expectedColors[index], 5);
    for (const geometry of [large, again, small, expected]) geometry.dispose();
  });

  it("matches entityGeometry bounds and shares the asset placeholder", () => {
    const build = vi.spyOn(geometryModule, "entityGeometry");
    const tree = procedural("tree", fruitTree);
    const bounds = proceduralLocalBounds(tree.geometry)!;
    build.mockRestore();
    const reference = geometryModule.entityGeometry(tree);
    reference.computeBoundingBox();
    expect(bounds.min).toEqual(reference.boundingBox!.min.toArray());
    expect(bounds.max).toEqual(reference.boundingBox!.max.toArray());
    reference.dispose();

    const placeholder = proceduralGeometrySource(undefined);
    expect(
      proceduralGeometrySource({
        kind: "asset",
        assetId: "kenney.nature.tree-default",
        detail: "refined",
      } as Entity["geometry"]),
    ).toBe(placeholder);
    const expectedBounds = [
      [-0.5, 0.15, -0.5],
      [0.5, 1.15, 0.5],
    ];
    [placeholder.bounds!.min, placeholder.bounds!.max].forEach((corner, side) =>
      corner.forEach((value, axis) =>
        expect(value).toBeCloseTo(expectedBounds[side][axis], 6),
      ),
    );
  });

  it("stays within its entry and byte caps and keeps instances valid after eviction", () => {
    const first = procedural("first", {
      kind: "custom",
      parts: [
        {
          shape: "sphere",
          position: [0, 0, 0],
          scale: [1, 1, 1],
          color: "#ffffff",
        },
      ],
    });
    const kept = instantiateProceduralGeometry(
      proceduralGeometrySource(first.geometry),
      proceduralAppearance(first.geometry, first.color),
    );
    const positions = array(kept, "position");
    for (
      let index = 0;
      index < PROCEDURAL_GEOMETRY_CACHE_MAX_ENTRIES + 16;
      index++
    ) {
      proceduralGeometrySource({
        kind: "custom",
        detail: "refined",
        parts: [
          {
            shape: "sphere",
            position: [index * 0.01, 0, 0],
            scale: [1, 1, 1],
            color: "#ffffff",
          },
        ],
      } as Entity["geometry"]);
      const stats = proceduralGeometryCacheStats();
      expect(stats.entries).toBeLessThanOrEqual(stats.maxEntries);
      expect(stats.bytes).toBeLessThanOrEqual(
        PROCEDURAL_GEOMETRY_CACHE_MAX_BYTES,
      );
    }
    expect(proceduralGeometryCacheStats().entries).toBe(
      PROCEDURAL_GEOMETRY_CACHE_MAX_ENTRIES,
    );
    // An instance made before its template was evicted keeps its own data.
    expect(array(kept, "position")).toEqual(positions);
    kept.dispose();
  });
});
