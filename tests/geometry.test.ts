import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  addFormationSource,
  captureFormationSnapshot,
  entityGeometry,
  proceduralSphereSegments,
  type FormationSnapshot,
  type ProceduralColorSlot,
} from "../src/lib/geometry";
import { entitySchema, partSchema, type Entity } from "../src/lib/protocol";

const multipart = entitySchema.parse({
  id: "multipart",
  label: "Multipart",
  position: [0, 0, 0],
  color: "#00aa00",
  stage: "ready",
  geometry: {
    kind: "custom",
    detail: "refined",
    parts: [
      {
        shape: "box",
        position: [-1, 0, 0],
        scale: [1, 1, 1],
        color: "#123456",
      },
      {
        shape: "sphere",
        position: [1, 0, 0],
        scale: [0.5, 0.5, 0.5],
        color: "#abcdef",
      },
    ],
  },
});

describe("procedural geometry materials", () => {
  it("preserves multipart palette until an explicit tint overrides vertices", () => {
    const original = entityGeometry(multipart);
    const originalPositions = Array.from(
      original.getAttribute("position").array as Float32Array,
    );
    const originalColors = original.getAttribute("color").array as Float32Array;
    const originalPalette = new Set<string>();
    for (let index = 0; index < originalColors.length; index += 3)
      originalPalette.add(
        [
          originalColors[index],
          originalColors[index + 1],
          originalColors[index + 2],
        ]
          .map((value) => value.toFixed(4))
          .join(","),
      );
    expect(originalPalette.size).toBeGreaterThan(1);

    const tinted = entityGeometry({
      ...multipart,
      geometry: { ...multipart.geometry!, tint: "#ed99b5" },
    } as Entity);
    const tintedPositions = Array.from(
      tinted.getAttribute("position").array as Float32Array,
    );
    const tintedColors = tinted.getAttribute("color").array as Float32Array;
    const tint = new THREE.Color("#ed99b5");
    expect(tintedPositions).toEqual(originalPositions);
    for (let index = 0; index < tintedColors.length; index += 3) {
      expect(tintedColors[index]).toBeCloseTo(tint.r);
      expect(tintedColors[index + 1]).toBeCloseTo(tint.g);
      expect(tintedColors[index + 2]).toBeCloseTo(tint.b);
    }
    original.dispose();
    tinted.dispose();
  });
});

function hasVertexColor(geometry: THREE.BufferGeometry, color: string) {
  const expected = new THREE.Color(color);
  const values = geometry.getAttribute("color").array as Float32Array;
  for (let index = 0; index < values.length; index += 3) {
    if (
      Math.abs(values[index] - expected.r) < 1e-5 &&
      Math.abs(values[index + 1] - expected.g) < 1e-5 &&
      Math.abs(values[index + 2] - expected.b) < 1e-5
    )
      return true;
  }
  return false;
}

function meshSurfaceArea(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  let area = 0;
  for (let index = 0; index < position.count; index += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(position, index);
    const b = new THREE.Vector3().fromBufferAttribute(position, index + 1);
    const c = new THREE.Vector3().fromBufferAttribute(position, index + 2);
    area += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  return area;
}

describe("procedural geometry parts", () => {
  it("adds a blue fruit part to a built-in tree", () => {
    const tree = entitySchema.parse({
      id: "tree-with-fruit",
      label: "Tree with fruit",
      position: [0, 0, 0],
      color: "#43864c",
      stage: "ready",
      geometry: {
        kind: "tree",
        parts: [
          {
            shape: "sphere",
            position: [1.08, 2.1, 0.45],
            scale: [0.28, 0.28, 0.28],
            color: "#2468bd",
          },
        ],
      },
    });

    const geometry = entityGeometry(tree);
    geometry.computeBoundingBox();

    expect(geometry.boundingBox?.max.x).toBeGreaterThanOrEqual(1.35);
    expect(hasVertexColor(geometry, "#2468bd")).toBe(true);
    expect(hasVertexColor(geometry, "#98775a")).toBe(true);
    geometry.dispose();
  });

  it("keeps a custom part once with its requested bounds and color", () => {
    const custom = entitySchema.parse({
      id: "single-custom-part",
      label: "Single custom part",
      position: [0, 0, 0],
      color: "#ffffff",
      stage: "ready",
      geometry: {
        kind: "custom",
        parts: [
          {
            shape: "box",
            position: [2, 1, 0],
            scale: [0.5, 0.75, 1],
            color: "#123456",
          },
        ],
      },
    });

    const geometry = entityGeometry(custom);
    geometry.computeBoundingBox();

    expect(geometry.boundingBox?.min.toArray()).toEqual([1.75, 0.625, -0.5]);
    expect(geometry.boundingBox?.max.toArray()).toEqual([2.25, 1.375, 0.5]);
    expect(hasVertexColor(geometry, "#123456")).toBe(true);
    expect(meshSurfaceArea(geometry)).toBeCloseTo(3.25, 5);
    geometry.dispose();
  });

  it("validates bounded lathe profiles only for lathe parts", () => {
    const lathe = {
      shape: "lathe",
      position: [0, 0, 0],
      scale: [1, 1, 1],
      color: "#d94e68",
      profile: [
        [0, 0],
        [0.4, 0.2],
      ],
    };

    expect(partSchema.parse(lathe)).toMatchObject({
      shape: "lathe",
      profile: [
        [0, 0],
        [0.4, 0.2],
      ],
    });

    const invalidParts = [
      { ...lathe, profile: undefined },
      { ...lathe, profile: [[0, 0]] },
      { ...lathe, profile: [[0, 0], [0.4]] },
      {
        ...lathe,
        profile: [
          [-0.1, 0],
          [0.4, 0.2],
        ],
      },
      {
        ...lathe,
        profile: [
          [0, 0],
          [Number.POSITIVE_INFINITY, 0.2],
        ],
      },
      {
        ...lathe,
        profile: [
          [0, 0],
          [0.4, 101],
        ],
      },
      {
        ...lathe,
        profile: Array.from({ length: 33 }, (_, index) => [0.2, index]),
      },
      { ...lathe, shape: "sphere" },
    ];

    for (const part of invalidParts)
      expect(partSchema.safeParse(part).success).toBe(false);
  });

  it("validates distinct segment endpoints and a bounded positive radius", () => {
    const segment = {
      shape: "segment",
      from: [0, 0, 0],
      to: [1, 1, 0],
      radius: 0.1,
      color: "#d94e68",
    };

    expect(partSchema.parse(segment)).toEqual(segment);
    for (const invalidPart of [
      { ...segment, from: segment.to },
      { ...segment, to: [0.0001, 0, 0] },
      { ...segment, radius: 0 },
      { ...segment, radius: -0.1 },
      { ...segment, radius: 10.001 },
      { ...segment, to: [101, 1, 0] },
      { ...segment, position: [0, 0, 0] },
    ])
      expect(partSchema.safeParse(invalidPart).success).toBe(false);
  });

  it("builds a bounded colored segment through both local-space endpoints", () => {
    const entity = entitySchema.parse({
      id: "diagonal-segment",
      label: "Diagonal segment",
      position: [0, 0, 0],
      color: "#ffffff",
      stage: "ready",
      geometry: {
        kind: "custom",
        parts: [
          {
            shape: "segment",
            from: [0, 0, 0],
            to: [1, 1, 0],
            radius: 0.1,
            color: "#d94e68",
          },
        ],
      },
    });
    const geometry = entityGeometry(entity);
    geometry.computeBoundingBox();
    const positions = geometry.getAttribute("position");
    const hasVertex = (point: [number, number, number]) =>
      Array.from({ length: positions.count }, (_, index) => index).some(
        (index) =>
          new THREE.Vector3()
            .fromBufferAttribute(positions, index)
            .distanceTo(new THREE.Vector3(...point)) < 1e-5,
      );

    expect(hasVertex([0, 0, 0])).toBe(true);
    expect(hasVertex([1, 1, 0])).toBe(true);
    expect(geometry.boundingBox?.min.x).toBeLessThan(0);
    expect(geometry.boundingBox?.max.x).toBeGreaterThan(1);
    expect(geometry.boundingBox?.min.y).toBeLessThan(0);
    expect(geometry.boundingBox?.max.y).toBeGreaterThan(1);
    expect(hasVertexColor(geometry, "#d94e68")).toBe(true);
    expect(positions.count).toBeLessThan(256);
    expect(meshSurfaceArea(geometry)).toBeGreaterThan(0);
    geometry.dispose();
  });

  it("builds a pointed berry-like lathe with its requested bounds and color", () => {
    const berry = entitySchema.parse({
      id: "lathe-berry",
      label: "Lathe berry",
      position: [0, 0, 0],
      color: "#ffffff",
      stage: "ready",
      geometry: {
        kind: "custom",
        parts: [
          {
            shape: "lathe",
            position: [0.25, 0.4, -0.2],
            scale: [1, 1, 1],
            color: "#d94e68",
            profile: [
              [0, 0],
              [0.36, 0.08],
              [0.5, 0.28],
              [0.4, 0.76],
              [0.2, 1.18],
              [0, 1.38],
            ],
          },
        ],
      },
    });

    const geometry = entityGeometry(berry);
    geometry.computeBoundingBox();

    expect(geometry.boundingBox?.min.y).toBeCloseTo(0.4);
    expect(geometry.boundingBox?.max.y).toBeCloseTo(1.78);
    expect(geometry.boundingBox?.min.x).toBeLessThan(-0.22);
    expect(geometry.boundingBox?.max.x).toBeGreaterThan(0.72);
    expect(geometry.boundingBox?.min.z).toBeLessThan(-0.69);
    expect(geometry.boundingBox?.max.z).toBeGreaterThan(0.29);
    expect(hasVertexColor(geometry, "#d94e68")).toBe(true);
    expect(geometry.getAttribute("position").count).toBeGreaterThan(0);
    expect(meshSurfaceArea(geometry)).toBeGreaterThan(0);
    geometry.dispose();
  });
});

function formationGeometry(
  positions: number[],
  colors: number[],
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

describe("formation snapshots", () => {
  it("captures eased visible positions and colors at partial progress", () => {
    const geometry = formationGeometry([2, 4, 6, 4, 6, 8], [1, 0, 0, 0, 1, 0]);
    geometry.setAttribute(
      "aFrom",
      new THREE.Float32BufferAttribute([0, 0, 0, 2, 2, 2], 3),
    );
    geometry.setAttribute(
      "aFromColor",
      new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 1], 3),
    );

    const snapshot = captureFormationSnapshot(geometry, 0.5);

    expect(Array.from(snapshot.positions)).toEqual([1, 2, 3, 3, 4, 5]);
    expect(Array.from(snapshot.colors)).toEqual([0.5, 0, 0, 0, 0.5, 0.5]);
    geometry.dispose();
  });

  it("rebases positions and colors with the same bounded vertex correspondence", () => {
    const previous: FormationSnapshot = {
      positions: new Float32Array([1, 2, 3, 4, 5, 6]),
      colors: new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]),
    };
    const geometry = formationGeometry(
      [10, 11, 12, 20, 21, 22, 30, 31, 32],
      [1, 0, 0, 0, 1, 0, 0, 0, 1],
    );

    addFormationSource(geometry, previous);

    expect(Array.from(geometry.getAttribute("aFrom").array)).toEqual([
      1, 2, 3, 4, 5, 6, 1, 2, 3,
    ]);
    expect(Array.from(geometry.getAttribute("aFromColor").array)).toEqual(
      Array.from(
        new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.1, 0.2, 0.3]),
      ),
    );
    expect(captureFormationSnapshot(geometry, 0)).toEqual({
      positions: new Float32Array([1, 2, 3, 4, 5, 6, 1, 2, 3]),
      colors: new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.1, 0.2, 0.3]),
    });
    expect(captureFormationSnapshot(geometry, 1)).toEqual({
      positions: new Float32Array([10, 11, 12, 20, 21, 22, 30, 31, 32]),
      colors: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
    });
    geometry.dispose();
  });

  it("keeps initial colors at the target and supports legacy positional arrays", () => {
    const geometry = formationGeometry(
      [1, 2, 3, 4, 5, 6],
      [0.2, 0.3, 0.4, 0.5, 0.6, 0.7],
    );

    addFormationSource(geometry);
    expect(Array.from(geometry.getAttribute("aFromColor").array)).toEqual(
      Array.from(new Float32Array([0.2, 0.3, 0.4, 0.5, 0.6, 0.7])),
    );

    addFormationSource(geometry, new Float32Array([9, 8, 7]));
    expect(Array.from(geometry.getAttribute("aFrom").array)).toEqual([
      9, 8, 7, 9, 8, 7,
    ]);
    expect(Array.from(geometry.getAttribute("aFromColor").array)).toEqual(
      Array.from(new Float32Array([0.2, 0.3, 0.4, 0.5, 0.6, 0.7])),
    );
    geometry.dispose();
  });

  it("falls back to finite target attributes for empty or invalid sources", () => {
    const geometry = formationGeometry(
      [1, 2, 3, 4, 5, 6],
      [0.2, 0.3, 0.4, 0.5, 0.6, 0.7],
    );

    addFormationSource(geometry, new Float32Array());
    expect(Array.from(geometry.getAttribute("aFrom").array)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
    addFormationSource(
      geometry,
      new Float32Array([Number.NaN, Number.POSITIVE_INFINITY, 2]),
    );
    expect(Array.from(geometry.getAttribute("aFrom").array)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
    geometry.deleteAttribute("aFrom");
    geometry.setAttribute(
      "aFromColor",
      new THREE.Float32BufferAttribute([Number.NaN, 0, 0, 0, 0, 0], 3),
    );
    expect(captureFormationSnapshot(geometry, 1)).toEqual({
      positions: new Float32Array([1, 2, 3, 4, 5, 6]),
      colors: new Float32Array([0.2, 0.3, 0.4, 0.5, 0.6, 0.7]),
    });
    geometry.dispose();
  });

  it("reads per-vertex components from interleaved and normalized attributes", () => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.InterleavedBufferAttribute(
        new THREE.InterleavedBuffer(
          new Float32Array([99, 10, 20, 30, 88, 40, 50, 60]),
          4,
        ),
        3,
        1,
      ),
    );
    geometry.setAttribute(
      "color",
      new THREE.InterleavedBufferAttribute(
        new THREE.InterleavedBuffer(
          new Uint8Array([7, 255, 128, 0, 8, 0, 64, 255]),
          4,
        ),
        3,
        1,
        true,
      ),
    );
    geometry.setAttribute(
      "aFrom",
      new THREE.InterleavedBufferAttribute(
        new THREE.InterleavedBuffer(
          new Float32Array([Number.NaN, 1, 2, 3, Number.NaN, 4, 5, 6]),
          4,
        ),
        3,
        1,
      ),
    );
    geometry.setAttribute(
      "aFromColor",
      new THREE.InterleavedBufferAttribute(
        new THREE.InterleavedBuffer(
          new Uint8Array([9, 0, 128, 255, 10, 255, 64, 0]),
          4,
        ),
        3,
        1,
        true,
      ),
    );

    const initial = captureFormationSnapshot(geometry, 0);
    expect(Array.from(initial.positions)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(initial.colors[0]).toBeCloseTo(0);
    expect(initial.colors[1]).toBeCloseTo(128 / 255);
    expect(initial.colors[2]).toBeCloseTo(1);
    expect(initial.colors[3]).toBeCloseTo(1);
    expect(initial.colors[4]).toBeCloseTo(64 / 255);
    expect(initial.colors[5]).toBeCloseTo(0);

    const settled = captureFormationSnapshot(geometry, 1);
    expect(Array.from(settled.positions)).toEqual([10, 20, 30, 40, 50, 60]);
    expect(settled.colors[0]).toBeCloseTo(1);
    expect(settled.colors[1]).toBeCloseTo(128 / 255);
    expect(settled.colors[2]).toBeCloseTo(0);
    expect(settled.colors[3]).toBeCloseTo(0);
    expect(settled.colors[4]).toBeCloseTo(64 / 255);
    expect(settled.colors[5]).toBeCloseTo(1);
    geometry.dispose();
  });

  it("maps every valid position when snapshot colors are invalid or mismatched", () => {
    const geometry = formationGeometry(
      [10, 11, 12, 20, 21, 22, 30, 31, 32],
      [1, 0, 0, 0, 1, 0, 0, 0, 1],
    );
    const previous: FormationSnapshot = {
      positions: new Float32Array([1, 2, 3, 4, 5, 6]),
      colors: new Float32Array([Number.NaN, 0, 0, 0, 0, 0]),
    };

    addFormationSource(geometry, previous);
    expect(Array.from(geometry.getAttribute("aFrom").array)).toEqual([
      1, 2, 3, 4, 5, 6, 1, 2, 3,
    ]);
    expect(Array.from(geometry.getAttribute("aFromColor").array)).toEqual([
      1, 0, 0, 0, 1, 0, 0, 0, 1,
    ]);

    addFormationSource(geometry, {
      positions: new Float32Array([7, 8, 9, 10, 11, 12]),
      colors: new Float32Array([0, 1, 0]),
    });
    expect(Array.from(geometry.getAttribute("aFrom").array)).toEqual([
      7, 8, 9, 10, 11, 12, 7, 8, 9,
    ]);
    expect(Array.from(geometry.getAttribute("aFromColor").array)).toEqual([
      1, 0, 0, 0, 1, 0, 0, 0, 1,
    ]);
    geometry.dispose();
  });

  it("encodes per-part roughness and metalness into orbsieSurface on custom parts", () => {
    const counts: number[] = [];
    const custom = entitySchema.parse({
      id: "princess-crown-gown",
      label: "Princess figure",
      position: [0, 0, 0],
      color: "#c9528a",
      stage: "ready",
      geometry: {
        kind: "custom",
        detail: "refined",
        parts: [
          {
            shape: "lathe",
            position: [0, 0, 0],
            scale: [1, 1, 1],
            color: "#c9528a",
            roughness: 0.38,
            metalness: 0.05,
            profile: [
              [0, 0],
              [0.35, 0],
              [0.16, 0.7],
              [0, 0.7],
            ],
          },
          {
            shape: "torus",
            position: [0, 1.15, 0],
            scale: [0.1, 0.1, 0.1],
            color: "#e6be53",
            roughness: 0.22,
            metalness: 0.88,
          },
        ],
      },
    });
    const geometry = entityGeometry(custom, counts);
    const surface = geometry.getAttribute("orbsieSurface");
    expect(surface).toBeDefined();
    expect(surface.itemSize).toBe(2);
    expect(surface.count).toBe(counts[0] + counts[1]);
    expect(surface.getX(0)).toBeCloseTo(0.38, 4);
    expect(surface.getY(0)).toBeCloseTo(0.05, 4);
    expect(surface.getX(counts[0])).toBeCloseTo(0.22, 4);
    expect(surface.getY(counts[0])).toBeCloseTo(0.88, 4);
    // Refined lathes now use 28 radial segments instead of 14.
    expect(counts[0]).toBeGreaterThanOrEqual(28 * 3 * 3);
    geometry.dispose();
  });
});

describe("adaptive procedural tessellation", () => {
  // Triangle counts and bounds recorded before adaptive tessellation, when
  // every refined sphere used 28 x 28 segments.
  const before: [
    kind: string,
    detail: "refined" | "coarse",
    triangles: number,
    min: [number, number, number],
    max: [number, number, number],
  ][] = [
    ["tree", "refined", 4648, [-1.15, 0, -0.9], [1.1, 3.05, 0.9]],
    ["mushroom", "refined", 12208, [-1.15, 0, -1.15], [1.15, 2.15, 1.15]],
    ["platform", "refined", 60, [-0.5, -0.025, -0.5], [0.5, 0.52, 0.5]],
    ["ramp", "refined", 8, [-0.5, 0, -0.5], [0.5, 1, 0.5]],
    ["arch", "refined", 2544, [-1.125, 0, -0.325], [1.125, 2.91, 0.325]],
    [
      "crystal",
      "refined",
      8,
      [-0.4225, -0.3125, -0.4225],
      [0.4225, 1.3125, 0.4225],
    ],
    ["pond", "refined", 224, [-1.3, -0.0075, -1], [1.3, 0.0925, 1]],
    [
      "flower",
      "refined",
      13720,
      [-0.53029, 0, -0.55248],
      [0.56, 1.25, 0.55248],
    ],
    ["rock", "refined", 3024, [-0.7, -0.2, -0.6], [0.9, 0.9, 0.6]],
    ["custom", "refined", 1512, [-0.5, 0, -0.5], [0.5, 1, 0.5]],
    ["none", "refined", 1512, [-0.5, 0.15, -0.5], [0.5, 1.15, 0.5]],
    ["tree", "coarse", 84, [-0.95, 0, -0.77942], [0.95, 3.05, 0.77942]],
    ["mushroom", "coarse", 84, [-1.15, 0, -0.99593], [1.15, 2.15, 0.99593]],
    ["platform", "coarse", 60, [-0.5, -0.025, -0.5], [0.5, 0.52, 0.5]],
    ["ramp", "coarse", 8, [-0.5, 0, -0.5], [0.5, 1, 0.5]],
    ["arch", "coarse", 408, [-1.125, 0, -0.325], [1.125, 2.88, 0.325]],
    [
      "crystal",
      "coarse",
      8,
      [-0.4225, -0.3125, -0.4225],
      [0.4225, 1.3125, 0.4225],
    ],
    ["pond", "coarse", 48, [-1.12583, -0.0075, -1], [1.12583, 0.0925, 1]],
    ["flower", "coarse", 384, [-0.56, 0, -0.52517], [0.56, 1.25, 0.52517]],
    ["rock", "coarse", 120, [-0.7, -0.2, -0.51962], [0.9, 0.9, 0.51962]],
    ["custom", "coarse", 60, [-0.5, 0, -0.43301], [0.5, 1, 0.43301]],
  ];

  function recipe(kind: string, detail: "refined" | "coarse") {
    return entitySchema.parse({
      id: `${kind}-${detail}`,
      label: kind,
      position: [0, 0, 0],
      color: "#88aa66",
      stage: "ready",
      geometry: kind === "none" ? undefined : { kind, detail },
    });
  }

  it("cuts small-part spheres and keeps every recipe's bounds within 2%", () => {
    const triangles = new Map<string, number>();
    for (const [kind, detail, previous, min, max] of before) {
      const geometry = entityGeometry(recipe(kind, detail));
      const count = geometry.getAttribute("position").count / 3;
      triangles.set(`${kind}:${detail}`, count);
      expect(count, `${kind}:${detail}`).toBeLessThanOrEqual(previous);
      geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      const extent = Math.max(...max.map((value, axis) => value - min[axis]));
      for (let axis = 0; axis < 3; axis++) {
        expect(
          Math.abs(box.min.getComponent(axis) - min[axis]) / extent,
          `${kind}:${detail} min ${axis}`,
        ).toBeLessThanOrEqual(0.02);
        expect(
          Math.abs(box.max.getComponent(axis) - max[axis]) / extent,
          `${kind}:${detail} max ${axis}`,
        ).toBeLessThanOrEqual(0.02);
      }
      geometry.dispose();
    }
    expect(triangles.get("mushroom:refined")).toBeLessThanOrEqual(5000);
    expect(triangles.get("flower:refined")).toBeLessThanOrEqual(6000);
    // Coarse previews keep their fixed low tessellation.
    for (const [kind, detail, previous] of before)
      if (detail === "coarse" && kind !== "none")
        expect(triangles.get(`${kind}:coarse`)).toBe(previous);
  });

  it("chooses longitude segments from part radius in multiples of four", () => {
    expect(proceduralSphereSegments(0)).toBe(8);
    expect(proceduralSphereSegments(0.045)).toBe(12);
    expect(proceduralSphereSegments(0.13)).toBe(16);
    expect(proceduralSphereSegments(0.26)).toBe(20);
    expect(proceduralSphereSegments(0.5)).toBe(24);
    expect(proceduralSphereSegments(1)).toBe(28);
    expect(proceduralSphereSegments(80)).toBe(28);
    expect(proceduralSphereSegments(Number.NaN)).toBe(28);
    for (let radius = 0; radius <= 2; radius += 0.01)
      expect(proceduralSphereSegments(radius) % 4).toBe(0);
  });

  it("keeps an axis-aligned custom sphere's exact authored extent", () => {
    for (const scale of [0.02, 0.13, 0.4, 3]) {
      const geometry = entityGeometry(
        entitySchema.parse({
          id: "orb",
          label: "Orb",
          position: [0, 0, 0],
          stage: "ready",
          geometry: {
            kind: "custom",
            parts: [
              {
                shape: "sphere",
                position: [0, 0, 0],
                scale: [scale, scale * 0.5, scale],
                color: "#ffffff",
              },
            ],
          },
        }),
      );
      geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      expect(box.max.x).toBeCloseTo(scale, 6);
      expect(box.min.z).toBeCloseTo(-scale, 6);
      expect(box.max.y).toBeCloseTo(scale * 0.5, 6);
      geometry.dispose();
    }
  });

  it("reports which merged vertex runs follow the entity color", () => {
    const slots: ProceduralColorSlot[] = [];
    const tree = entitySchema.parse({
      id: "slotted-tree",
      label: "Tree",
      position: [0, 0, 0],
      color: "#43864c",
      stage: "ready",
      geometry: {
        kind: "tree",
        parts: [
          {
            shape: "sphere",
            position: [1, 2, 0],
            scale: [0.3, 0.3, 0.3],
            color: "#2468bd",
          },
        ],
      },
    });
    const geometry = entityGeometry(tree, undefined, slots);
    expect(slots.map(({ color }) => color)).toEqual([
      "#98775a",
      undefined,
      undefined,
      undefined,
      "#2468bd",
    ]);
    let start = 0;
    for (const slot of slots) {
      expect(slot.start).toBe(start);
      start += slot.count;
    }
    expect(start).toBe(geometry.getAttribute("position").count);
    geometry.dispose();

    const tintedSlots: ProceduralColorSlot[] = [];
    entityGeometry(
      { ...tree, geometry: { ...tree.geometry!, tint: "#ed99b5" } } as Entity,
      undefined,
      tintedSlots,
    ).dispose();
    expect(new Set(tintedSlots.map(({ color }) => color))).toEqual(
      new Set(["#ed99b5"]),
    );
  });
});
