import { describe, expect, it } from "vitest";
import { BROWSER_MESH_INVALID_ERROR } from "../src/lib/browser-mesh-validation";
import {
  browserSweepMeshCounts,
  browserSweepRingCount,
  validateBrowserSweep,
  type BrowserSweepOptions,
} from "../src/lib/browser-sweep-validation";

const straightPath = [
  [0, 0, 0],
  [0, 0, 2],
] as const;
const straightProfiles = [
  [4, 2],
  [2, 4],
] as const;
const interpolation = { kind: "catmull-rom", samplesPerSpan: 2 } as const;

function ringVertices(vertices: Float32Array, ring: number, ringSize: number) {
  return Array.from({ length: ringSize }, (_, index) => {
    const offset = (ring * ringSize + index) * 3;
    return [vertices[offset], vertices[offset + 1], vertices[offset + 2]];
  });
}

function ringDimensions(points: number[][]) {
  return [0, 1].map((axis) => {
    const values = points.map((point) => point[axis]);
    return Math.max(...values) - Math.min(...values);
  });
}

function ringCenter(points: number[][]) {
  return [0, 1, 2].map(
    (axis) =>
      points.reduce((sum, point) => sum + point[axis], 0) / points.length,
  );
}

describe("browser sweep profiles", () => {
  it("preserves the legacy rectangular geometry and oriented triangle order", () => {
    const mesh = validateBrowserSweep(straightPath, straightProfiles);
    expect(mesh.vertices).toEqual(
      new Float32Array([
        -2, -1, 0, 2, -1, 0, 2, 1, 0, -2, 1, 0, -1, -2, 2, 1, -2, 2, 1, 2, 2,
        -1, 2, 2,
      ]),
    );
    expect(mesh.triangles).toEqual(
      new Uint32Array([
        0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
        0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7,
      ]),
    );
    expect(browserSweepMeshCounts(2)).toEqual({ vertices: 8, triangles: 12 });
  });

  it("samples a centripetal curve through every knot with reflected endpoints", () => {
    const path = [
      [0, 0, 0],
      [0, 2, 0],
      [4, 2, 0],
    ] as const;
    const profiles = [
      [0.25, 0.5],
      [0.5, 0.25],
      [0.25, 0.25],
    ] as const;
    const options = { interpolation };
    const mesh = validateBrowserSweep(path, profiles, options);
    const centers = Array.from({ length: 5 }, (_, index) =>
      ringCenter(ringVertices(mesh.vertices, index, 4)),
    );
    path.forEach((point, index) => {
      point.forEach((axis, component) => {
        expect(centers[index * 2][component]).toBeCloseTo(axis, 6);
      });
    });
    const t = Math.sqrt(2) + 2;
    expect(centers[1][0]).toBeCloseTo(-1 / (2 * t), 6);
    expect(centers[1][1]).toBeCloseTo(1 + Math.sqrt(2) / (4 * t), 6);
    expect(centers[3][1]).toBeGreaterThan(2);
    expect(mesh.vertices.length / 3).toBe(20);
    expect(mesh.triangles.length / 3).toBe(36);
    expect(validateBrowserSweep(path, profiles, options)).toEqual(mesh);
  });

  it.each([
    { kind: "ellipse", segments: 12 } as const,
    {
      kind: "rounded-rectangle",
      cornerFraction: 0.5,
      segmentsPerCorner: 2,
    } as const,
  ])("retains full width and depth with a $kind section", (section) => {
    const options = { interpolation, section };
    const mesh = validateBrowserSweep(straightPath, straightProfiles, options);
    const rings = browserSweepRingCount(2, options);
    expect(rings).toBe(3);
    const counts = browserSweepMeshCounts(2, options);
    expect(counts).toEqual({ vertices: 36, triangles: 68 });
    expect(mesh.vertices.length / 3).toBe(counts.vertices);
    expect(mesh.triangles.length / 3).toBe(counts.triangles);
    const points = Array.from({ length: rings }, (_, ring) =>
      ringVertices(mesh.vertices, ring, 12),
    );
    expect(points.map(ringDimensions)).toEqual([
      [4, 2],
      [3, 3],
      [2, 4],
    ]);
    expect(points.map((ring) => ring[0][2])).toEqual([0, 1, 2]);

    if (section.kind === "ellipse") {
      expect(points[0][0]).toEqual([2, 0, 0]);
      expect(points[0][3]).toEqual([0, 1, 0]);
    } else {
      expect(points[0][0]).toEqual([-2, -0.5, 0]);
      expect(points[0][1][0]).toBeCloseTo(-1 - Math.SQRT1_2, 6);
      expect(points[0][1][1]).toBeCloseTo(-0.5 - Math.SQRT1_2 / 2, 6);
      expect(points[0][2]).toEqual([-1, -1, 0]);
    }
  });

  it("projects the width direction into the section plane and transports it along the sweep", () => {
    const section = { kind: "ellipse", segments: 8 } as const;
    const options = { section, widthDirection: [0, 2, 4] } as const;
    const mesh = validateBrowserSweep(straightPath, straightProfiles, options);
    const first = ringVertices(mesh.vertices, 0, 8);
    const last = ringVertices(mesh.vertices, 1, 8);
    expect(first[0]).toEqual([0, 2, 0]);
    expect(first[2]).toEqual([-1, 0, 0]);
    expect(last[0]).toEqual([0, 1, 2]);
    expect(last[2]).toEqual([-2, 0, 2]);
    expect(browserSweepMeshCounts(2, options)).toEqual(
      browserSweepMeshCounts(2, { section }),
    );
  });

  it("rejects zero, non-finite, and nearly parallel width directions at different magnitudes", () => {
    const directions = [
      [0, 0, 0],
      [Number.NaN, 1, 0],
      [0, 0, 2],
      [5e-7, 0, 1],
      [5e-5, 0, 100],
    ] as const;
    for (const widthDirection of directions) {
      expect(() =>
        validateBrowserSweep(straightPath, straightProfiles, {
          widthDirection,
        }),
      ).toThrow(BROWSER_MESH_INVALID_ERROR);
    }
  });

  it("calculates expanded counts and enforces the ring budget before geometry", () => {
    const options = {
      interpolation: { kind: "catmull-rom", samplesPerSpan: 8 },
      section: { kind: "ellipse", segments: 32 },
    } as const;
    expect(browserSweepRingCount(9, options)).toBe(65);
    expect(browserSweepMeshCounts(9, options)).toEqual({
      vertices: 2080,
      triangles: 4156,
    });
    expect(browserSweepRingCount(32, { interpolation })).toBe(63);
    const path = Array.from({ length: 9 }, (_, x) => [x, 0, 0] as const);
    const profiles = path.map(() => [1, 1] as const);
    Object.defineProperty(path, 0, {
      get() {
        throw new Error(
          "A path point was accessed before checking the budget.",
        );
      },
    });
    expect(() => validateBrowserSweep(path, profiles, options)).toThrow(
      BROWSER_MESH_INVALID_ERROR,
    );
  });

  it.each([
    { interpolation: { kind: "linear", samplesPerSpan: 2 } },
    { interpolation: { kind: "catmull-rom", samplesPerSpan: 1 } },
    { interpolation: { kind: "catmull-rom", samplesPerSpan: 2.5 } },
    { interpolation: { kind: "catmull-rom", samplesPerSpan: 9 } },
    { section: { kind: "ellipse", segments: 10 } },
    { section: { kind: "ellipse", segments: 36 } },
    {
      section: {
        kind: "rounded-rectangle",
        cornerFraction: 0.01,
        segmentsPerCorner: 1,
      },
    },
    {
      section: {
        kind: "rounded-rectangle",
        cornerFraction: 0.5,
        segmentsPerCorner: 7,
      },
    },
  ])("rejects invalid sweep options %j", (options) => {
    expect(() =>
      validateBrowserSweep(
        straightPath,
        straightProfiles,
        options as BrowserSweepOptions,
      ),
    ).toThrow(BROWSER_MESH_INVALID_ERROR);
  });

  it("rejects duplicate knots, reversals, mesh intersections, and out-of-bounds sweep vertices", () => {
    const options = {
      interpolation: { kind: "catmull-rom", samplesPerSpan: 3 },
      section: { kind: "ellipse", segments: 8 },
    } as const;
    const paths = [
      [straightPath[0], straightPath[1], straightPath[0]],
      [straightPath[0], straightPath[1], [0, 0, 1]],
      [
        [-3, -3, 0],
        [3, 3, 0],
        [3, -3, 0],
        [-3, 3, 0],
      ],
      [
        [99.95, 0, 0],
        [99.95, 0, 2],
      ],
    ] as const;
    for (const path of paths) {
      const profiles = path.map(() => [0.2, 0.2] as const);
      expect(() => validateBrowserSweep(path, profiles, options)).toThrow(
        BROWSER_MESH_INVALID_ERROR,
      );
    }
  });

  it("rejects section triangles that collapse within mesh precision", () => {
    const profiles = [
      [1.5e-6, 1],
      [1.5e-6, 1],
    ] as const;
    expect(() =>
      validateBrowserSweep(straightPath, profiles, {
        section: { kind: "ellipse", segments: 8 },
      }),
    ).toThrow(BROWSER_MESH_INVALID_ERROR);
  });
});
