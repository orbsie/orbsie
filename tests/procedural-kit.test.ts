import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  entityGeometry,
  proceduralRecipeBounds,
  type ProceduralColorSlot,
} from "../src/lib/geometry";
import {
  PROCEDURAL_KIT_ENABLED,
  proceduralKitDesignBounds,
  proceduralKitPieces,
} from "../src/lib/procedural-kit";
import {
  clearProceduralGeometryCache,
  instantiateProceduralGeometry,
  instantiateProceduralParticles,
  proceduralAppearance,
  proceduralGeometrySource,
  recolorProceduralInstance,
} from "../src/lib/procedural-geometry-cache";
import { roundedBox } from "../src/lib/rounded-primitives";
import { entitySchema, type Entity } from "../src/lib/protocol";

type Vec3 = [number, number, number];

/**
 * Refined built-in kinds before the kit (recorded at 709e50ce): triangles,
 * the bounds navigation and contact already use, and the kit's caps.
 */
const KINDS: Record<
  string,
  { before: number; cap: number; min: Vec3; max: Vec3 }
> = {
  tree: {
    before: 2296,
    cap: 1200,
    min: [-1.15, 0, -0.9],
    max: [1.1, 3.05, 0.9],
  },
  mushroom: {
    before: 2408,
    cap: 1500,
    min: [-1.15, 0, -1.15],
    max: [1.15, 2.15, 1.15],
  },
  platform: {
    before: 60,
    cap: 400,
    min: [-0.5, -0.025, -0.5],
    max: [0.5, 0.52, 0.5],
  },
  arch: {
    before: 1392,
    cap: 1400,
    min: [-1.125, 0, -0.325],
    max: [1.125, 2.91, 0.325],
  },
  crystal: {
    before: 8,
    cap: 300,
    min: [-0.4225, -0.3125, -0.4225],
    max: [0.4225, 1.3125, 0.4225],
  },
  pond: {
    before: 224,
    cap: 800,
    min: [-1.3, -0.0075, -1],
    max: [1.3, 0.0925, 1],
  },
  flower: {
    before: 3352,
    cap: 1500,
    min: [-0.53029066, 0, -0.55247837],
    max: [0.56, 1.25, 0.55247837],
  },
  rock: {
    before: 1256,
    cap: 400,
    min: [-0.7, -0.2, -0.6],
    max: [0.9, 0.9, 0.6],
  },
};

/** sha256 of every coarse build at 709e50ce (attributes in name order). */
const COARSE_HASHES: Record<string, string> = {
  tree: "5e7cc545a1ba00153b32fd2891867e03bfbb6fcd720b07e8f08ddebca3b4f369",
  mushroom: "a9b2c1c37e848dc9f936ceb7071480365f5174c6362d82eba3ba9a2471e6ec30",
  platform: "6ef36dbf4ead68cf8d388d1898a0b2f17ec978d1ff6f31ab6eaaba8f43d2be59",
  arch: "6d9a64ab1af58fbdae2b2b3c351ed78ab36fe2e433deda0d9a384192f0092273",
  crystal: "19f47a4749bc3be9c02a287d3c1fb5eaefd2c436b5f7d14e76a32e5f3e0c062d",
  pond: "98e8cd026989ce4d45ba68e29741a4cc28fb3590a4a6e84553707c56a2702229",
  flower: "b100ee574558fb2f7965b32bafd19c8213f0a8a3e4c605e2af97f6dfa1003193",
  rock: "73b1073b4fe1dbbaf7c4381bead169e8a6f7561c3b18c02bef4ebfa2b96e1410",
  custom: "17bc260baadbfdcb1411aa9875bae23c1a220700ba9906dca3d3ae7ed77663f1",
};

/** sha256 of every refined build at 709e50ce, before the kit. */
const REFINED_HASHES: Record<string, string> = {
  tree: "d8cf6294aaa56f4872bf733f834bcd2946e9ac32d7fe0552cfa0238b0322b35e",
  mushroom: "a1970a661ee58a5320d2c52a8f034ce0b16eaeb5996f10fa6428b9c796203ef3",
  platform: "6ef36dbf4ead68cf8d388d1898a0b2f17ec978d1ff6f31ab6eaaba8f43d2be59",
  arch: "dff9b5e6984c40962d8ecd41b82f88cec76335b97d710ee7865d4f4c5fcbdd5e",
  crystal: "19f47a4749bc3be9c02a287d3c1fb5eaefd2c436b5f7d14e76a32e5f3e0c062d",
  pond: "1f99e4ba68b04e17e94b7aeada1dbaa028c3c5c04d2ad3e6c94548c5f5dfe8c6",
  flower: "751dbfc6015737ae90a048adc1bd8aea7e2c49bd6d6d5c0eda6041206061cf27",
  rock: "51718c786764df766835678855d99c7c7d92e8c32df51ae10a3da2c2612cfcce",
};

function entity(
  kind: string,
  extra: Record<string, unknown> = {},
  color = "#88aa66",
): Entity {
  return entitySchema.parse({
    id: `${kind}-entity`,
    label: kind,
    position: [0, 0, 0],
    color,
    stage: "ready",
    geometry: { kind, detail: "refined", ...extra },
  });
}

function hash(geometry: THREE.BufferGeometry) {
  const digest = createHash("sha256");
  for (const name of Object.keys(geometry.attributes).sort()) {
    const values = geometry.getAttribute(name).array as Float32Array;
    digest.update(name);
    digest.update(
      Buffer.from(values.buffer, values.byteOffset, values.byteLength),
    );
  }
  return digest.digest("hex");
}

/**
 * Top-down coverage of a geometry's bounding box: the share of a 200 x 200
 * grid over its x-z footprint whose highest surface reaches `level` (in
 * local y), for each level.
 */
function topCoverage(geometry: THREE.BufferGeometry, levels: number[]) {
  const size = 200;
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const dx = (max.x - min.x) / size;
  const dz = (max.z - min.z) / size;
  const top = new Float32Array(size * size).fill(-Infinity);
  const position = geometry.getAttribute("position");
  for (let t = 0; t < position.count; t += 3) {
    const xs = [0, 1, 2].map((k) => position.getX(t + k));
    const ys = [0, 1, 2].map((k) => position.getY(t + k));
    const zs = [0, 1, 2].map((k) => position.getZ(t + k));
    const d =
      (zs[1] - zs[2]) * (xs[0] - xs[2]) + (xs[2] - xs[1]) * (zs[0] - zs[2]);
    if (Math.abs(d) < 1e-12) continue;
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - min.x) / dx));
    const i1 = Math.min(size - 1, Math.floor((Math.max(...xs) - min.x) / dx));
    const j0 = Math.max(0, Math.floor((Math.min(...zs) - min.z) / dz));
    const j1 = Math.min(size - 1, Math.floor((Math.max(...zs) - min.z) / dz));
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const x = min.x + (i + 0.5) * dx;
        const z = min.z + (j + 0.5) * dz;
        const a =
          ((zs[1] - zs[2]) * (x - xs[2]) + (xs[2] - xs[1]) * (z - zs[2])) / d;
        const b =
          ((zs[2] - zs[0]) * (x - xs[2]) + (xs[0] - xs[2]) * (z - zs[2])) / d;
        if (a < 0 || b < 0 || a + b > 1) continue;
        const y = a * ys[0] + b * ys[1] + (1 - a - b) * ys[2];
        top[i * size + j] = Math.max(top[i * size + j], y);
      }
  }
  return levels.map(
    (level) => top.filter((y) => y >= level).length / top.length,
  );
}

afterEach(() => clearProceduralGeometryCache());

describe("built-in procedural kit", () => {
  it("is on by default and draws only the built-in kinds", () => {
    expect(PROCEDURAL_KIT_ENABLED).toBe(true);
    for (const kind of Object.keys(KINDS))
      expect(proceduralKitPieces(kind)?.length, kind).toBeGreaterThan(1);
    for (const kind of [
      undefined,
      "custom",
      "ramp",
      "decal",
      "asset",
      "generated",
      "toString",
      "constructor",
    ])
      expect(proceduralKitPieces(kind)).toBeUndefined();
    // One shared build per kind.
    expect(proceduralKitPieces("tree")).toBe(proceduralKitPieces("tree"));
  });

  it("fills each kind's old bounds exactly within its triangle cap", () => {
    for (const [kind, { before, cap, min, max }] of Object.entries(KINDS)) {
      const geometry = entityGeometry(entity(kind));
      geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      const bounds = proceduralRecipeBounds(entity(kind).geometry)!;
      // Navigation measures exactly what contact and rendering build.
      expect(bounds.min, kind).toEqual(box.min.toArray());
      expect(bounds.max, kind).toEqual(box.max.toArray());
      for (let axis = 0; axis < 3; axis++) {
        // At most 1 mm outside the old box, and filling it.
        expect(bounds.min[axis], `${kind} min ${axis}`).toBeGreaterThanOrEqual(
          min[axis] - 1e-3,
        );
        expect(bounds.max[axis], `${kind} max ${axis}`).toBeLessThanOrEqual(
          max[axis] + 1e-3,
        );
        expect(Math.abs(bounds.min[axis] - min[axis]), kind).toBeLessThan(1e-5);
        expect(Math.abs(bounds.max[axis] - max[axis]), kind).toBeLessThan(1e-5);
      }
      const triangles = geometry.getAttribute("position").count / 3;
      expect(triangles, kind).toBeLessThanOrEqual(cap);
      if (["tree", "flower", "mushroom", "rock"].includes(kind))
        expect(triangles, kind).toBeLessThan(before);
      // The design is fitted, not squashed, into the old bounds.
      const [designMin, designMax] = proceduralKitDesignBounds(kind)!;
      for (let axis = 0; axis < 3; axis++) {
        const factor =
          (max[axis] - min[axis]) / (designMax[axis] - designMin[axis]);
        expect(factor, `${kind} fit ${axis}`).toBeGreaterThan(0.9);
        expect(factor, `${kind} fit ${axis}`).toBeLessThan(1.11);
      }
      geometry.dispose();
    }
  });

  it("keeps the platform's walkable top at 0.52 and its box unchanged", () => {
    const bounds = proceduralRecipeBounds(entity("platform").geometry)!;
    expect(bounds.max[1]).toBe(Math.fround(0.52));
    for (let axis = 0; axis < 3; axis++) {
      expect(
        Math.abs(bounds.min[axis] - KINDS.platform.min[axis]),
      ).toBeLessThan(1e-6);
      expect(
        Math.abs(bounds.max[axis] - KINDS.platform.max[axis]),
      ).toBeLessThan(1e-6);
    }
    // The cap's flat top spans most of the slab at exactly that height.
    const position = entityGeometry(entity("platform")).getAttribute(
      "position",
    );
    let top = 0;
    for (let i = 0; i < position.count; i++)
      if (position.getY(i) === Math.fround(0.52)) top++;
    expect(top).toBeGreaterThanOrEqual(6);
  });

  it("builds byte-identical geometry in a fresh runtime", async () => {
    const first = Object.keys(KINDS).map((kind) =>
      hash(entityGeometry(entity(kind))),
    );
    vi.resetModules();
    const geometry = await import("../src/lib/geometry");
    const protocol = await import("../src/lib/protocol");
    const second = Object.keys(KINDS).map((kind) =>
      hash(
        geometry.entityGeometry(
          protocol.entitySchema.parse({
            id: `${kind}-entity`,
            label: kind,
            position: [0, 0, 0],
            color: "#88aa66",
            stage: "ready",
            geometry: { kind, detail: "refined" },
          }),
        ),
      ),
    );
    expect(second).toEqual(first);
  });

  it("keeps vertex counts through colour and tint edits", () => {
    for (const kind of Object.keys(KINDS)) {
      const counts = new Set(
        [
          entity(kind),
          entity(kind, {}, "#ff0000"),
          entity(kind, { tint: "#123456" }),
          entity(kind, { tint: "#123456" }, "#ff0000"),
        ].map(
          (edited) => entityGeometry(edited).getAttribute("position").count,
        ),
      );
      expect(counts.size, kind).toBe(1);
    }
  });

  it("gives faceted parts one normal per face and keeps trunks smooth", () => {
    const flatFaces = (
      geometry: THREE.BufferGeometry,
      from = 0,
      to?: number,
    ) => {
      const position = geometry.getAttribute("position");
      const normal = geometry.getAttribute("normal");
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const c = new THREE.Vector3();
      let flat = 0;
      let total = 0;
      for (let i = from; i < (to ?? position.count); i += 3) {
        a.fromBufferAttribute(position, i);
        b.fromBufferAttribute(position, i + 1).sub(a);
        c.fromBufferAttribute(position, i + 2).sub(a);
        const face = b.cross(c);
        if (face.lengthSq() < 1e-14) continue;
        face.normalize();
        total++;
        let same = true;
        for (let k = 0; k < 3; k++)
          same &&=
            new THREE.Vector3().fromBufferAttribute(normal, i + k).dot(face) >
            0.9999;
        if (same) flat++;
      }
      return { flat, total };
    };
    for (const kind of ["rock", "crystal"]) {
      const { flat, total } = flatFaces(entityGeometry(entity(kind)));
      expect(total, kind).toBeGreaterThan(100);
      expect(flat, kind).toBe(total);
    }
    // Tree: the bark slot is smooth, the canopy slots are faceted.
    const slots: ProceduralColorSlot[] = [];
    const tree = entityGeometry(entity("tree"), undefined, slots);
    const bark = slots.find((slot) => slot.color === "#98775a")!;
    const barkFaces = flatFaces(tree, bark.start, bark.start + bark.count);
    expect(barkFaces.flat).toBeLessThan(barkFaces.total / 4);
    for (const slot of slots.filter((slot) => slot.color === undefined)) {
      const leaves = flatFaces(tree, slot.start, slot.start + slot.count);
      expect(leaves.flat).toBe(leaves.total);
    }
  });

  it("winds solid parts outward, so their front faces render", () => {
    // The materials cull back faces: an inside-out part (for example a
    // mirrored placement) would show its far side. Each slot of these kinds
    // holds closed solids or up-facing surfaces above the origin, so its
    // signed volume is positive. (Tree, mushroom and flower slots hold
    // down-facing undersides on purpose and are left out.)
    for (const kind of ["arch", "crystal", "platform", "pond", "rock"])
      proceduralKitPieces(kind)!.forEach((piece, index) => {
        const geometry = piece.create();
        const p = geometry.getAttribute("position").array;
        let volume = 0;
        for (let i = 0; i < p.length; i += 9)
          volume +=
            p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) -
            p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) +
            p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]);
        expect(volume, `${kind} slot ${index}`).toBeGreaterThan(0);
        geometry.dispose();
      });
  });

  it("shades multi-tone parts from the entity colour", () => {
    for (const kind of ["crystal", "rock", "tree"]) {
      const slots: ProceduralColorSlot[] = [];
      entityGeometry(entity(kind), undefined, slots).dispose();
      const shades = new Set(slots.map((slot) => slot.shade ?? 1));
      // Crystal and rock follow the entity colour in every slot, so a
      // collectible crystal still counts as one colour for emphasis.
      if (kind !== "tree")
        expect(slots.every((slot) => slot.color === undefined)).toBe(true);
      expect(shades.size, kind).toBeGreaterThanOrEqual(3);
      for (const shade of shades) {
        expect(shade).toBeGreaterThan(0.3);
        expect(shade).toBeLessThanOrEqual(1);
      }
    }
  });

  it("shows the entity's own colour on every kind's lit surface", () => {
    // Darker shades are for undersides and recesses; the colour a creator
    // picked must still appear as is (a pond's shallows, a flower's petals).
    for (const kind of [
      "crystal",
      "rock",
      "tree",
      "flower",
      "mushroom",
      "platform",
      "arch",
      "pond",
    ]) {
      const slots: ProceduralColorSlot[] = [];
      entityGeometry(entity(kind), undefined, slots).dispose();
      expect(
        slots.some(
          (slot) => slot.color === undefined && (slot.shade ?? 1) === 1,
        ),
        kind,
      ).toBe(true);
    }
  });

  it("scales every shade in proportion through recolour and tint", () => {
    const crystal = entity("crystal", {}, "#a1f0d7");
    const source = proceduralGeometrySource(crystal.geometry);
    const appearance = proceduralAppearance(crystal.geometry, crystal.color);
    const geometry = instantiateProceduralGeometry(source, appearance);
    const particles = instantiateProceduralParticles(source, appearance, 256);
    expect(
      recolorProceduralInstance(
        { geometry, particles },
        source,
        { color: "#c9a0ff" },
        256,
        () => {},
      ),
    ).toBe(true);
    const colors = geometry.getAttribute("color");
    const violet = new THREE.Color("#c9a0ff");
    for (const { start, count, shade = 1 } of source.slots)
      for (const vertex of [start, start + count - 1]) {
        expect(colors.getX(vertex)).toBeCloseTo(violet.r * shade, 6);
        expect(colors.getY(vertex)).toBeCloseTo(violet.g * shade, 6);
        expect(colors.getZ(vertex)).toBeCloseTo(violet.b * shade, 6);
      }
    // Exactly what a fresh build of the recoloured entity holds.
    expect(Array.from(colors.array)).toEqual(
      Array.from(
        entityGeometry({ ...crystal, color: "#c9a0ff" }).getAttribute("color")
          .array,
      ),
    );
    // Particles take the same shaded slot colours.
    const shaded = new Set(
      source.slots.map(({ shade = 1 }) =>
        [violet.r, violet.g, violet.b]
          .map((channel) => Math.fround(channel * shade).toFixed(5))
          .join(),
      ),
    );
    const points = particles.getAttribute("color");
    for (let point = 0; point < points.count; point++)
      expect(
        shaded.has(
          [points.getX(point), points.getY(point), points.getZ(point)]
            .map((channel) => channel.toFixed(5))
            .join(),
        ),
      ).toBe(true);

    // A tint covers fixed slots too, still scaled by their shade.
    const tree = entity("tree", { tint: "#ed99b5" });
    const treeSource = proceduralGeometrySource(tree.geometry);
    const tinted = instantiateProceduralGeometry(
      treeSource,
      proceduralAppearance(tree.geometry, tree.color),
    );
    const tint = new THREE.Color("#ed99b5");
    const treeColors = tinted.getAttribute("color");
    for (const { start, shade = 1 } of treeSource.slots)
      expect(treeColors.getX(start)).toBeCloseTo(tint.r * shade, 6);
    expect(Array.from(treeColors.array)).toEqual(
      Array.from(entityGeometry(tree).getAttribute("color").array),
    );
  });

  it("restores the pre-kit refined recipes when the kit is switched off", async () => {
    // With PROCEDURAL_KIT_ENABLED false, proceduralKitPieces draws nothing.
    vi.resetModules();
    vi.doMock("../src/lib/procedural-kit", () => ({
      PROCEDURAL_KIT_ENABLED: false,
      proceduralKitPieces: () => undefined,
      proceduralKitDesignBounds: () => undefined,
    }));
    try {
      const geometry = await import("../src/lib/geometry");
      const protocol = await import("../src/lib/protocol");
      for (const [kind, expected] of Object.entries(REFINED_HASHES))
        expect(
          hash(
            geometry.entityGeometry(
              protocol.entitySchema.parse({
                id: `${kind}-entity`,
                label: kind,
                position: [0, 0, 0],
                color: "#88aa66",
                stage: "ready",
                geometry: { kind, detail: "refined" },
              }),
            ),
          ),
          kind,
        ).toBe(expected);
    } finally {
      vi.doUnmock("../src/lib/procedural-kit");
      vi.resetModules();
    }
  });

  it("keeps a rock's full, even top when it is scaled flat into ground", () => {
    // A rock is often an island: gateway-r5 scales one to [9, 0.6, 11] and
    // sinks it so the ground cuts it at local y 0.28 / 0.6. Its top must
    // cover at least as much of the footprint as the pre-kit two-sphere rock
    // did, at half height (0.728) and above that ground (0.649).
    const rock = entityGeometry(entity("rock"));
    const [half, ground] = topCoverage(rock, [0.35, 0.28 / 0.6]);
    expect(half).toBeGreaterThanOrEqual(0.728);
    expect(ground).toBeGreaterThanOrEqual(0.649);
  });

  it("leaves coarse previews byte-identical to the pre-kit build", () => {
    for (const [kind, expected] of Object.entries(COARSE_HASHES))
      expect(
        hash(entityGeometry(entity(kind, { detail: "coarse" }))),
        kind,
      ).toBe(expected);
  });
});

describe("rounded box", () => {
  it("keeps the plain box's exact bounds and a fixed topology", () => {
    const counts = new Set<number>();
    for (const [sx, sy, sz, radius] of [
      [1, 0.075, 1, 0.03],
      [0.65, 0.2, 0.65, 0.035],
      [12, 0.4, 7, 0.04],
      [0.1, 0.1, 0.1, 0.5],
    ]) {
      for (const segments of [1, 2]) {
        const geometry = roundedBox(sx, sy, sz, radius, segments);
        geometry.computeBoundingBox();
        expect(geometry.boundingBox!.min.toArray()).toEqual(
          [sx, sy, sz].map((size) => Math.fround(-size / 2)),
        );
        expect(geometry.boundingBox!.max.toArray()).toEqual(
          [sx, sy, sz].map((size) => Math.fround(size / 2)),
        );
        const triangles = geometry.index!.count / 3;
        expect(triangles).toBe(segments === 1 ? 108 : 300);
        if (segments === 1) counts.add(geometry.getAttribute("position").count);
        // Faces wind outward and match their normals.
        const position = geometry.getAttribute("position");
        const normal = geometry.getAttribute("normal");
        const index = geometry.index!;
        const a = new THREE.Vector3();
        const b = new THREE.Vector3();
        const c = new THREE.Vector3();
        for (let i = 0; i < index.count; i += 3) {
          a.fromBufferAttribute(position, index.getX(i));
          b.fromBufferAttribute(position, index.getX(i + 1)).sub(a);
          c.fromBufferAttribute(position, index.getX(i + 2)).sub(a);
          const face = b.cross(c);
          if (face.lengthSq() < 1e-12) continue;
          const n = new THREE.Vector3().fromBufferAttribute(
            normal,
            index.getX(i),
          );
          expect(face.dot(n)).toBeGreaterThan(0);
          expect(face.dot(a)).toBeGreaterThan(0);
        }
        geometry.dispose();
      }
    }
    expect(counts.size).toBe(1);
  });

  it("falls back to face normals when there is nothing to round", () => {
    for (const [sx, sy, sz, radius] of [
      [1, 0.5, 2, 0],
      [1, 0, 1, 0.1],
    ]) {
      const geometry = roundedBox(sx, sy, sz, radius);
      const position = geometry.getAttribute("position");
      const normal = geometry.getAttribute("normal");
      const n = new THREE.Vector3();
      for (let i = 0; i < normal.count; i++) {
        n.fromBufferAttribute(normal, i);
        expect(n.length()).toBeCloseTo(1, 6);
        // Each normal is a face axis, and the point sits on that face.
        const axis = [n.x, n.y, n.z].findIndex((value) => value !== 0);
        const size = [sx, sy, sz][axis];
        expect(Math.abs(position.getComponent(i, axis))).toBeCloseTo(
          size / 2,
          6,
        );
      }
      geometry.dispose();
    }
  });
});
