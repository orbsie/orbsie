import { describe, expect, it } from "vitest";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  Euler,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from "three";
import { landingOrbArt, sculptedOrbSurface } from "../src/lib/landing-orb-art";
import {
  compactOrbLandmark,
  orbLandmarkGeometry,
  orbLandmarkMaterial,
  orbLandmarkMatrix,
} from "../src/lib/landing-orb-geometry";
import { LANDING_ORB_THEMES } from "../src/lib/landing-orb-themes";
import {
  landingOrbPortraitBase,
  landingOrbVisualBase,
} from "../src/lib/landing-orb-visuals";

describe("landing Orb art", () => {
  it("keeps authored landmark facing consistent across project globe frames", () => {
    const theme = LANDING_ORB_THEMES.find(({ id }) => id === "crystal-geode")!;
    const art = landingOrbArt(theme)!;
    const landmark = art.landmarks[0];
    const expected = orbLandmarkMatrix(landmark, theme, art);
    for (const angles of [
      [0.3, 0.8, -0.4],
      [-0.7, 1.9, 0.5],
    ] as const) {
      const globeRotation = new Quaternion().setFromEuler(new Euler(...angles));
      const local = orbLandmarkMatrix(
        landmark,
        theme,
        art,
        globeRotation.clone().invert(),
      );
      const rendered = new Matrix4()
        .makeRotationFromQuaternion(globeRotation)
        .multiply(local);
      rendered.elements.forEach((value, index) => {
        expect(value).toBeCloseTo(expected.elements[index], 12);
      });
    }
  });

  it("gives every globe a distinct centerpiece and bounded supporting districts", () => {
    const centerpieces = new Set();
    for (const theme of LANDING_ORB_THEMES) {
      const art = landingOrbArt(theme);
      assert(art);
      // Art direction is about a legible composition, not maximizing repeats.
      expect(art.landmarks.length).toBeGreaterThanOrEqual(
        theme.id === "ringed-gas-giant" ? 2 : 4,
      );
      expect(art.landmarks.length).toBeLessThanOrEqual(320);
      expect(art.landmarks[0].showcase).toBe(true);
      expect(art.landmarks[0].direction[1]).toBeGreaterThan(0.2);
      centerpieces.add(art.landmarks[0].shape);
      expect(art.sky).toMatchObject(
        art.sky.map(() => expect.stringMatching(/^#[0-9a-f]{6}$/i)),
      );
      expect(
        new Set(art.landmarks.map(({ shape }) => shape)).size,
      ).toBeGreaterThanOrEqual(theme.id === "ringed-gas-giant" ? 2 : 3);
      for (const landmark of art.landmarks) {
        expect(landmark.direction.every(Number.isFinite)).toBe(true);
        expect(
          landmark.scale.every((component) => component > 0 && component < 1),
        ).toBe(true);
      }
    }
    expect(centerpieces.size).toBe(10);
  });

  it("keeps the landmark footprint and shadow pass bounded on each globe", () => {
    for (const theme of LANDING_ORB_THEMES) {
      const art = landingOrbArt(theme)!;
      const landmarks = art.landmarks.filter(({ castsShadow }) => castsShadow);
      expect(landmarks.length).toBeGreaterThanOrEqual(
        theme.id === "ringed-gas-giant" ? 2 : 4,
      );
      expect(landmarks.length).toBeLessThanOrEqual(6);
      for (const landmark of landmarks) {
        expect(Math.max(landmark.scale[0], landmark.scale[2])).toBeLessThan(
          0.25,
        );
        expect(landmark.scale[1]).toBeLessThan(0.245);
        if (theme.id === "ringed-gas-giant" || landmark.shape === "manta") {
          expect(landmark.lift).toBeGreaterThan(0.05);
        } else if (
          landmark.shape !== "root-bridge" &&
          landmark.shape !== "peppermint"
        ) {
          expect(landmark.lift).toBeLessThan(0);
        }
      }
    }
  });

  it("spans the fern channel with both ends of the bridge seated on land", () => {
    const theme = LANDING_ORB_THEMES.find(
      ({ id }) => id === "fern-archipelago",
    )!;
    const art = landingOrbArt(theme)!;
    const bridge = art.landmarks[0];
    const matrix = orbLandmarkMatrix(bridge, theme, art);
    expect(
      sculptedOrbSurface(theme, art, ...bridge.direction).radius,
    ).toBeCloseTo(1, 3);
    for (const x of [-0.99, 0.99]) {
      for (const z of [-0.29, 0.29]) {
        const footing = new Vector3(x, 0, z).applyMatrix4(matrix);
        const radius = footing.length() / 3;
        const ground = sculptedOrbSurface(
          theme,
          art,
          ...footing.normalize().toArray(),
        ).radius;
        expect(ground).toBeGreaterThan(1.04);
        expect(radius).toBeCloseTo(ground, 2);
      }
    }
  });

  it("sets the fern cottage on land at all four footing points", () => {
    const theme = LANDING_ORB_THEMES.find(
      ({ id }) => id === "fern-archipelago",
    )!;
    const art = landingOrbArt(theme)!;
    const cottage = art.landmarks.find(
      ({ shape, showcase }) => shape === "wood-cottage" && showcase,
    )!;
    const matrix = orbLandmarkMatrix(cottage, theme, art);
    for (const x of [-0.64, 0.64]) {
      for (const z of [-0.64, 0.64]) {
        const footing = new Vector3(x, 0, z).applyMatrix4(matrix);
        const radius = footing.length() / 3;
        const ground = sculptedOrbSurface(
          theme,
          art,
          ...footing.normalize().toArray(),
        ).radius;
        expect(ground).toBeGreaterThan(1.04);
        expect(radius - ground).toBeLessThan(0.005);
        expect(radius - ground).toBeGreaterThan(-0.02);
      }
    }
  });

  it("uses full 3D geometry with per-part colors and bounded instance work", () => {
    const costByShape = new Map<string, number>();
    const liveCostByShape = new Map<string, number>();
    for (const theme of LANDING_ORB_THEMES) {
      const art = landingOrbArt(theme);
      assert(art);
      let triangles = 0;
      let liveTriangles = 0;
      for (const landmark of art.landmarks) {
        const { shape, showcase } = landmark;
        let cost = costByShape.get(shape);
        if (cost === undefined) {
          const geometry = orbLandmarkGeometry(shape);
          const positions = geometry.getAttribute("position");
          const colors = geometry.getAttribute("color");
          const shades = new Set<string>();
          for (let vertex = 0; vertex < colors.count; vertex++)
            shades.add(
              [
                colors.getX(vertex),
                colors.getY(vertex),
                colors.getZ(vertex),
              ].join(","),
            );
          geometry.computeBoundingBox();
          const { min, max } = geometry.boundingBox!;
          expect(
            [0, 1, 2].every(
              (axis) => max.getComponent(axis) > min.getComponent(axis),
            ),
          ).toBe(true);
          expect(positions.count).toBe(colors.count);
          expect(shades.size).toBeGreaterThan(1);
          cost = (geometry.index?.count ?? positions.count) / 3;
          geometry.dispose();
          costByShape.set(shape, cost);
        }
        triangles += cost;
        const compact = compactOrbLandmark(landmark);
        if (!compact && !showcase) {
          liveTriangles += cost;
          continue;
        }
        const key = `${shape}/${compact}/${Boolean(showcase)}`;
        let liveCost = liveCostByShape.get(key);
        if (liveCost === undefined) {
          const geometry = orbLandmarkGeometry(shape, compact, showcase);
          liveCost = geometry.index!.count / 3;
          geometry.dispose();
          liveCostByShape.set(key, liveCost);
        }
        liveTriangles += liveCost;
      }
      expect(triangles, theme.name).toBeLessThan(160_000);
      expect(liveTriangles, theme.name).toBeLessThanOrEqual(80_000);
    }
  });

  it.each(LANDING_ORB_THEMES)(
    "gives $name two distinct showcase models within the landing geometry budget",
    (theme) => {
      const art = landingOrbArt(theme);
      assert(art);
      const showcases = art.landmarks.filter((landmark) => landmark.showcase);
      expect(showcases).toHaveLength(2);
      expect(showcases[0]).toBe(art.landmarks[0]);
      expect(new Set(showcases.map(({ shape }) => shape)).size).toBe(2);

      let detailTriangles = 0;
      for (const { shape } of showcases) {
        const regular = orbLandmarkGeometry(shape);
        const detailed = orbLandmarkGeometry(shape, false, true);
        try {
          const count = detailed.getAttribute("position").count;
          const triangles = (detailed.index?.count ?? count) / 3;
          expect(triangles, shape).toBeGreaterThan(
            (regular.index?.count ?? regular.getAttribute("position").count) /
              3,
          );
          expect(detailed.getAttribute("normal").count).toBe(count);
          expect(detailed.getAttribute("color").count).toBe(count);
          detailed.computeBoundingBox();
          const { min, max } = detailed.boundingBox!;
          expect(
            [...min.toArray(), ...max.toArray()].every(Number.isFinite),
          ).toBe(true);
          expect(max.y, shape).toBeLessThan(1.65);
          expect(min.y, shape).toBeGreaterThan(-0.3);
          detailTriangles += triangles;
        } finally {
          regular.dispose();
          detailed.dispose();
        }
      }
      expect(detailTriangles).toBeLessThanOrEqual(48_000);
    },
  );

  it("renders the lunar lander's hull, glass and metal as complete disjoint batches", () => {
    const theme = LANDING_ORB_THEMES.find(({ id }) => id === "lunar-impact")!;
    const lander = landingOrbArt(theme)!.landmarks[0];
    const geometry = orbLandmarkGeometry(lander.shape, false, true);
    const material = orbLandmarkMaterial(geometry, lander);
    assert(Array.isArray(material));
    try {
      let covered = 0;
      const finishes = geometry.groups.map(
        ({ start, count, materialIndex }) => {
          expect(start).toBe(covered);
          expect(count).toBeGreaterThan(0);
          expect(count % 3).toBe(0);
          covered += count;
          const finish = material[materialIndex!];
          assert(finish instanceof MeshStandardMaterial);
          return { roughness: finish.roughness, metalness: finish.metalness };
        },
      );
      expect(covered).toBe(geometry.index!.count);
      expect(finishes).toEqual([
        { roughness: 0.5, metalness: 0 },
        { roughness: 0.25, metalness: 0.02 },
        { roughness: 0.41, metalness: 0.32 },
      ]);
    } finally {
      geometry.dispose();
      for (const finish of material) finish.dispose();
    }
  });

  it.each(LANDING_ORB_THEMES)(
    "ships the full-resolution $name maps and compatibility portraits",
    async (theme) => {
      const { id } = theme;
      const art = landingOrbArt(theme);
      assert(art);
      const base = landingOrbVisualBase(id);
      expect(base).toBeDefined();
      const portrait = landingOrbPortraitBase(id);
      expect(portrait).toBeDefined();
      const suffixes = [
        "surface",
        "normal",
        "orm",
        ...(art.hasEmissive ? ["emissive"] : []),
        "portrait-1024",
        "portrait-2048",
      ];
      const dimensions = await Promise.all(
        suffixes.map(async (suffix) => {
          const { width, height } = await sharp(
            `public${suffix.startsWith("portrait-") ? portrait : base}-${suffix}.webp`,
          ).metadata();
          return [width, height];
        }),
      );
      expect(dimensions).toEqual([
        [2048, 1024],
        [2048, 1024],
        [2048, 1024],
        ...(art.hasEmissive ? [[2048, 1024]] : []),
        [1024, 1024],
        [2048, 2048],
      ]);
    },
  );

  it.each(LANDING_ORB_THEMES)(
    "bounds $name surface samples around the sphere",
    (theme) => {
      const art = landingOrbArt(theme);
      const surface = new Set();
      for (let i = 0; i < 64; i++) {
        const y = 1 - (2 * (i + 0.5)) / 64;
        const r = Math.sqrt(1 - y * y);
        const sample = sculptedOrbSurface(
          theme,
          art,
          Math.cos(i * 2.4) * r,
          y,
          Math.sin(i * 2.4) * r,
        );
        expect(sample.radius).toBeGreaterThan(0.84);
        expect(sample.radius).toBeLessThan(1.16);
        if (sample.roughness !== undefined) {
          expect(sample.roughness).toBeGreaterThanOrEqual(0);
          expect(sample.roughness).toBeLessThanOrEqual(1);
        }
        if (sample.metalness !== undefined) {
          expect(sample.metalness).toBeGreaterThanOrEqual(0);
          expect(sample.metalness).toBeLessThanOrEqual(1);
        }
        if (sample.ao !== undefined) {
          expect(sample.ao).toBeGreaterThanOrEqual(0);
          expect(sample.ao).toBeLessThanOrEqual(1);
        }
        if (sample.emissive !== undefined) {
          expect(
            sample.emissive.every(
              (channel) =>
                Number.isFinite(channel) && channel >= 0 && channel <= 255,
            ),
          ).toBe(true);
        }
        expect(
          sample.color.every(
            (channel) =>
              Number.isFinite(channel) && channel >= 0 && channel <= 255,
          ),
        ).toBe(true);
        surface.add(sample.color.map(Math.round).join(","));
      }
      expect(surface.size).toBeGreaterThan(12);
    },
  );
});
