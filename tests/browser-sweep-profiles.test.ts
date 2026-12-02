import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BROWSER_MESH_INVALID_ERROR } from "../src/lib/browser-mesh-validation";
import {
  browserSweepMeshCounts,
  browserSweepRingCount,
  MAX_BROWSER_SWEEP_POLYGON_POINTS,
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

  it("preserves pre-polygon vertex and index bytes for all existing section modes", () => {
    const path = [
      [0, 0, 0],
      [0, 0.65, 0],
      [0.5, 1.4, 0],
    ] as const;
    const profiles = [
      [0.18, 0.2],
      [0.2, 0.2],
      [0.22, 0.24],
    ] as const;
    const curve = {
      interpolation: { kind: "catmull-rom", samplesPerSpan: 6 },
      widthDirection: [1, 0, 0],
    } as const;
    const cases = [
      [{}, "1fca98f5ebb2c11fb88c1f82d4746af17004939d9576e5e8b8b56e6262a6a5ad"],
      [
        { ...curve, section: { kind: "ellipse", segments: 16 } },
        "3cae7c7532dc13edcb2c7dc7d0f113b44314081b6490f28ce26a9bb5fed3b0c5",
      ],
      [
        {
          ...curve,
          section: {
            kind: "rounded-rectangle",
            cornerFraction: 0.25,
            segmentsPerCorner: 3,
          },
        },
        "18fca03eb9d7b594714e23cd5f295474fbc26c68726bed376b3990a1aee58f6f",
      ],
    ] as const satisfies readonly [BrowserSweepOptions, string][];
    for (const [options, expected] of cases) {
      const { vertices, triangles } = validateBrowserSweep(
        path,
        profiles,
        options,
      );
      expect(
        createHash("sha256")
          .update(new Uint8Array(vertices.buffer))
          .update(new Uint8Array(triangles.buffer))
          .digest("hex"),
      ).toBe(expected);
    }
  });

  it.each([false, true])(
    "caps a U-shaped section with either winding (reversed=%s)",
    (reversed) => {
      const perimeter = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [0.4, 1],
        [0.4, -0.3],
        [-0.4, -0.3],
        [-0.4, 1],
        [-1, 1],
      ] as const;
      const points = reversed ? [...perimeter].reverse() : perimeter;
      const options = { section: { kind: "polygon", points } } as const;
      const { vertices, triangles } = validateBrowserSweep(
        straightPath,
        straightProfiles,
        options,
      );
      expect(browserSweepMeshCounts(2, options)).toEqual({
        vertices: 16,
        triangles: 28,
      });
      expect(triangles).toHaveLength(28 * 3);
      expect(ringVertices(vertices, 0, points.length)).toEqual(
        points.map(([width, depth]) => [
          Math.fround(2 * width),
          Math.fround(depth),
          0,
        ]),
      );
      for (const [ring, direction] of [
        [0, -1],
        [1, 1],
      ] as const) {
        let capTriangles = 0;
        let area = 0;
        for (let offset = 0; offset < triangles.length; offset += 3) {
          const [a, b, c] = triangles.subarray(offset, offset + 3);
          if (
            [a, b, c].some(
              (index) => Math.floor(index / points.length) !== ring,
            )
          )
            continue;
          const [ax, ay] = vertices.subarray(a * 3, a * 3 + 2);
          const [bx, by] = vertices.subarray(b * 3, b * 3 + 2);
          const [cx, cy] = vertices.subarray(c * 3, c * 3 + 2);
          const outwardArea =
            (direction * ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax))) / 2;
          expect(outwardArea).toBeGreaterThan(0);
          area += outwardArea;
          capTriangles += 1;
        }
        expect(capTriangles).toBe(points.length - 2);
        expect(area).toBeCloseTo(2 * (4 - 0.8 * 1.3), 6);
      }
    },
  );

  it.each([
    [
      "too few points",
      [
        [0, 0],
        [1, 0],
      ],
    ],
    [
      "too many points",
      Array.from({ length: MAX_BROWSER_SWEEP_POLYGON_POINTS + 1 }, () => [
        0, 0,
      ]),
    ],
    [
      "a non-finite point",
      [
        [0, 0],
        [1, 0],
        [0, Infinity],
      ],
    ],
    [
      "a sparse tuple",
      [
        [0, 0],
        [1, 0],
        [0, ,],
      ],
    ],
    [
      "out-of-range coordinates",
      [
        [0, 0],
        [1.01, 0],
        [0, 1],
      ],
    ],
    [
      "a repeated closing point",
      [
        [0, 0],
        [1, 0],
        [0, 1],
        [0, 0],
      ],
    ],
    [
      "a nearly zero-length edge",
      [
        [0, 0],
        [0.000001, 0],
        [1, 0],
        [0, 1],
      ],
    ],
    [
      "a degenerate ring",
      [
        [-1, 0],
        [0, 0],
        [1, 0],
      ],
    ],
    [
      "crossed edges",
      [
        [-1, -1],
        [1, 1],
        [-1, 1],
        [0.5, -1],
      ],
    ],
    [
      "a nonadjacent edge touch",
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0.5, 0],
        [0, 1],
      ],
    ],
  ])("rejects a polygon with %s", (_, points) => {
    expect(() =>
      validateBrowserSweep(straightPath, straightProfiles, {
        section: { kind: "polygon", points },
      } as unknown as BrowserSweepOptions),
    ).toThrow(BROWSER_MESH_INVALID_ERROR);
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

  it("rolls an asymmetric section around each polyline tangent, including both caps", () => {
    const path = [
      [0, 0, 0],
      [0, 0, 3],
      [0, 0, 6],
    ] as const;
    const profiles = [
      [0.8, 0.4],
      [0.6, 0.2],
      [0.4, 0.1],
    ] as const;
    const rollDegrees = [-25, 12.5, 75];
    const section = { kind: "ellipse", segments: 8 } as const;
    const base = { section, widthDirection: [0, 2, 4] } as const;
    const mesh = validateBrowserSweep(path, profiles, { ...base, rollDegrees });
    rollDegrees.forEach((degrees, ring) => {
      const radians = (degrees * Math.PI) / 180;
      const sin = Math.sin(radians);
      const cos = Math.cos(radians);
      const [width, depth] = profiles[ring];
      const points = ringVertices(mesh.vertices, ring, 8);
      const [wx, wy, wz] = points[0];
      const [dx, dy, dz] = points[2];
      expect(wx).toBeCloseTo((-width / 2) * sin, 6);
      expect(wy).toBeCloseTo((width / 2) * cos, 6);
      expect(dx).toBeCloseTo((-depth / 2) * cos, 6);
      expect(dy).toBeCloseTo((-depth / 2) * sin, 6);
      expect(wz).toBe(path[ring][2]);
      expect(dz).toBe(path[ring][2]);
    });
    expect(mesh.triangles).toHaveLength((2 * 3 * 8 - 4) * 3);
    expect(
      validateBrowserSweep(path, profiles, { ...base, rollDegrees: [0, 0, 0] }),
    ).toEqual(validateBrowserSweep(path, profiles, base));
  });

  it("keeps the signed winding of a full turn across Catmull–Rom spans", () => {
    const path = [
      [0, 0, 0],
      [0, 0, 2],
      [0, 0, 7],
    ] as const;
    const profiles = path.map(() => [0.4, 0.16] as const);
    const options = {
      interpolation: { kind: "catmull-rom", samplesPerSpan: 4 },
      rollDegrees: [-30, 120, 330],
      section: { kind: "ellipse", segments: 8 },
    } as const;
    const mesh = validateBrowserSweep(path, profiles, options);
    const expectedAngles = [-30, 7.5, 45, 82.5, 120, 172.5, 225, 277.5, 330];
    const axes = expectedAngles.map((degrees, ring) => {
      const points = ringVertices(mesh.vertices, ring, 8);
      const [x, y, z] = points[0];
      expect(x).toBeCloseTo(0.2 * Math.cos((degrees * Math.PI) / 180), 6);
      expect(y).toBeCloseTo(0.2 * Math.sin((degrees * Math.PI) / 180), 6);
      if (ring % 4 === 0) expect(z).toBe(path[ring / 4][2]);
      return [x, y];
    });
    const winding = axes.slice(1).reduce((sum, [x, y], index) => {
      const [px, py] = axes[index];
      return sum + Math.atan2(px * y - py * x, px * x + py * y);
    }, 0);
    expect(winding).toBeCloseTo(2 * Math.PI, 6);
    expect(browserSweepMeshCounts(path.length, options)).toEqual({
      vertices: 72,
      triangles: 140,
    });
    expect(validateBrowserSweep(path, profiles, options)).toEqual(mesh);
  });

  it("rejects a half-turn that intersects itself without intermediate sections", () => {
    expect(() =>
      validateBrowserSweep(straightPath, straightProfiles, {
        rollDegrees: [0, 180],
      }),
    ).toThrow(BROWSER_MESH_INVALID_ERROR);
  });

  it.each(
    [
      [],
      [10],
      [0, 10, 20],
      [0, 360.01],
      [-360.01, 0],
      [0, Infinity],
      [Number.NaN, 0],
      [0, ,],
      [0, "30"],
      null,
    ].map((rollDegrees) => ({ rollDegrees })),
  )("rejects invalid roll options $rollDegrees", (options) => {
    expect(() =>
      validateBrowserSweep(
        straightPath,
        straightProfiles,
        options as BrowserSweepOptions,
      ),
    ).toThrow(BROWSER_MESH_INVALID_ERROR);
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
    const rolls = path.map(() => 15);
    Object.defineProperty(path, 0, {
      get() {
        throw new Error(
          "A path point was accessed before checking the budget.",
        );
      },
    });
    for (const rollDegrees of [undefined, rolls]) {
      expect(() =>
        validateBrowserSweep(path, profiles, { ...options, rollDegrees }),
      ).toThrow(BROWSER_MESH_INVALID_ERROR);
    }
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
