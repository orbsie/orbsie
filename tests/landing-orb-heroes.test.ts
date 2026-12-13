import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import type { OrbMiniatureShape } from "../src/lib/landing-orb-art-types";
import { orbMiniatureGeometry } from "../src/lib/landing-orb-miniatures";

// Measured source limits from docs/evidence/landing-orb-detail-20261213/source-geometry.json.
const showcaseBudgets = [
  ["root-bridge", 10_964, 1],
  ["pressure-dome", 12_455, 2],
  ["manta", 4_420, 2],
  ["ice-observatory", 7_320, 2],
  ["frost-spires", 880, 1],
  ["sand-monument", 9_748, 1],
  ["lava-forge", 7_284, 2],
  ["lunar-lander", 8_544, 3],
  ["neon-core", 5_036, 3],
  ["cupcake", 10_448, 1],
  ["peppermint", 7_614, 1],
  ["ring-satellite", 13_300, 1],
  ["crystal-grotto", 4_924, 2],
] as const satisfies readonly (readonly [OrbMiniatureShape, number, number])[];

describe("landing hero miniature geometry", () => {
  it.each(showcaseBudgets)(
    "keeps %s indexed, finite, and within its original draw and triangle budgets",
    (shape, maxTriangles, maxDraws) => {
      const geometry = orbMiniatureGeometry(shape, false, true);
      try {
        const vertices = geometry.getAttribute("position").count;
        for (const attribute of ["position", "normal", "color", "uv"]) {
          const buffer = geometry.getAttribute(attribute);
          expect(buffer.count).toBe(vertices);
          expect(buffer.array.every(Number.isFinite)).toBe(true);
        }
        const index = geometry.getIndex()!;
        expect(index.count).toBeGreaterThan(0);
        expect(index.count % 3).toBe(0);
        expect(index.count / 3).toBeLessThanOrEqual(maxTriangles);
        expect(
          index.array.every((value) => value >= 0 && value < vertices),
        ).toBe(true);

        expect(geometry.groups.length || 1).toBeLessThanOrEqual(maxDraws);
        if (geometry.groups.length) {
          let covered = 0;
          let previousMaterial = -1;
          for (const { start, count, materialIndex } of geometry.groups) {
            expect(start).toBe(covered);
            expect(count).toBeGreaterThan(0);
            expect(count % 3).toBe(0);
            expect(materialIndex).toBeGreaterThan(previousMaterial);
            expect(materialIndex).toBeLessThan(3);
            covered += count;
            previousMaterial = materialIndex!;
          }
          expect(covered).toBe(index.count);
        }

        geometry.computeBoundingBox();
        const { min, max } = geometry.boundingBox!;
        expect(Math.max(-min.x, -min.z, max.x, max.z)).toBeLessThan(1.6);
        expect(min.y).toBeGreaterThan(-0.3);
        expect(max.y).toBeLessThan(1.65);
      } finally {
        geometry.dispose();
      }
    },
  );

  it("leaves a traversable opening through the peppermint arch geometry", () => {
    const geometry = orbMiniatureGeometry("peppermint", false, true);
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const model = new Mesh(geometry, material);
    const ray = new Raycaster(new Vector3(0, 0.34, 2), new Vector3(0, 0, -1));
    try {
      expect(ray.intersectObject(model)).toHaveLength(0);
      ray.ray.origin.x = 0.53;
      expect(ray.intersectObject(model).length).toBeGreaterThan(0);
    } finally {
      geometry.dispose();
      material.dispose();
    }
  });

  it("keeps the reactor cage open above its emitter", () => {
    const geometry = orbMiniatureGeometry("neon-core", false, true);
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const model = new Mesh(geometry, material);
    const ray = new Raycaster(new Vector3(0, 2, 0), new Vector3(0, -1, 0));
    try {
      const [emitter] = ray.intersectObject(model);
      expect(emitter.point.y).toBeCloseTo(1.112, 2);
      ray.ray.origin.x = 0.472;
      const [coping] = ray.intersectObject(model);
      expect(coping.point.y).toBeGreaterThan(1.15);
    } finally {
      geometry.dispose();
      material.dispose();
    }
  });
});
