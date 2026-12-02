import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { bakeSoftwareSurfaceSpanColors } from "../src/components/software-world";
import {
  BROWSER_MATERIAL_NAME_PREFIX,
  GENERATED_SURFACE_ATTRIBUTE,
} from "../src/lib/generated-materials";
import { entitySchema } from "../src/lib/protocol";
import { softwareGeometryMatchesEntity } from "../src/lib/software-formation-residency";
import type { LoadedSurfaceMaps } from "../src/lib/surface-material-loader";
import {
  prepareAssignedSurfaceMaterialSpans,
  prepareSurfaceMaterialGeometry,
  prepareSurfaceMaterialSpanGeometry,
  resolveSurfaceMaterialSpans,
} from "../src/lib/surface-material-uv";

const wood = { id: "white-oak-grain", repeatMeters: 2 };
const metal = { id: "brushed-nickel-sheet", repeatMeters: 4 };
const slots = [{ slot: "shell", surface: wood }];

function mesh() {
  const geometry = new THREE.BufferGeometry();
  const triangle = [0, 0, 0, 2, 0, 0, 0, 2, 0];
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [...triangle, ...triangle, ...triangle],
      3,
    ),
  );
  geometry.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(new Float32Array(27).fill(0.25), 3),
  );
  geometry.setAttribute(
    GENERATED_SURFACE_ATTRIBUTE,
    new THREE.Float32BufferAttribute(new Float32Array(18).fill(0.5), 2),
  );
  geometry.setAttribute(
    "formationColor",
    geometry.getAttribute("color").clone(),
  );
  const shell = {
    count: 3,
    name: BROWSER_MATERIAL_NAME_PREFIX + "shell",
    roughness: 0.5,
    metalness: 0.5,
  };
  geometry.userData.orbsieMaterialSpans = [
    { ...shell, start: 0 },
    { count: 3, start: 3, roughness: 0.5, metalness: 0.5 },
    { ...shell, start: 6 },
  ];
  return geometry;
}

function texture(color: [number, number, number]): LoadedSurfaceMaps {
  return {
    base: {
      pixels: new Uint8Array([...color, 255]),
      width: 1,
      height: 1,
      colorSpace: "srgb",
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
      channel: 0,
    },
    surface: { normalScale: 1, roughness: 1, metalness: 1 },
    byteLength: 4,
  };
}

describe("surface material projection", () => {
  const boxUvs = [1, 2, 5, 2, 1, 4, 5, -3, 1, -3, 1, -6].map(
    (value) => value / 2,
  );

  function smoothFront() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [0, 0, 0, 2, 0, 0, 0, 2, 0, 0, -1, 3],
        3,
      ),
    );
    geometry.setIndex([0, 1, 2, 1, 0, 3]);
    geometry.computeVertexNormals();
    return geometry.scale(2, 1, 1).translate(1, 2, 3).toNonIndexed();
  }

  it("reproduces the box seam across a smooth front and preserves its original UV bytes", () => {
    const legacy = prepareSurfaceMaterialGeometry(smoothFront(), 2);
    expect([...legacy.getAttribute("uv").array]).toEqual(boxUvs);
    const explicit = prepareSurfaceMaterialGeometry(smoothFront(), 2, "box");
    expect(explicit.getAttribute("uv").array).toEqual(
      legacy.getAttribute("uv").array,
    );
  });

  it.each([
    ["xy", [1, 2, 5, 2, 1, 4, 5, 2, 1, 2, 1, 1]],
    ["xz", [1, 3, 5, 3, 1, 3, 5, 3, 1, 3, 1, 6]],
    ["yz", [2, 3, 2, 3, 4, 3, 2, 3, 2, 3, 1, 6]],
  ] as const)(
    "keeps %s orientation and two-meter repeats across the shared edge",
    (projection, positions) => {
      const geometry = smoothFront();
      const normals = geometry.getAttribute("normal").array.slice();
      const result = prepareSurfaceMaterialGeometry(geometry, 2, projection);
      expect([...result.getAttribute("uv").array]).toEqual(
        positions.map((value) => value / 2),
      );
      expect(result.getAttribute("normal").array).toEqual(normals);
    },
  );

  it("scales, rotates and offsets tiled UVs in mesh-local space", () => {
    const geometry = prepareSurfaceMaterialGeometry(smoothFront(), 2, "xy", {
      scale: [2, 0.5],
      rotationDegrees: 90,
      offset: [0.5, -0.5],
    });
    const expected = [0, 0.5, 0, 4.5, -0.5, 0.5, 0, 4.5, 0, 0.5, 0.25, 0.5];
    geometry.getAttribute("uv").array.forEach((value, index) => {
      expect(value).toBeCloseTo(expected[index]);
    });
  });
});

describe("decoded surface material spans", () => {
  it("projects only exact assigned ranges and preserves other authored attributes", () => {
    const geometry = mesh();
    const spans = resolveSurfaceMaterialSpans(geometry, slots, undefined)!;
    expect(spans.map(({ surface }) => surface?.id)).toEqual([
      wood.id,
      undefined,
      wood.id,
    ]);
    expect(
      resolveSurfaceMaterialSpans(geometry, slots, metal)?.map(
        ({ surface }) => surface?.id,
      ),
    ).toEqual([wood.id, metal.id, wood.id]);
    const owned = geometry.clone();
    prepareSurfaceMaterialSpanGeometry(
      owned,
      spans
        .filter(({ surface }) => !!surface)
        .map(({ start, count }) => ({
          start,
          count,
          repeatMeters: wood.repeatMeters,
        })),
    );
    expect([...owned.getAttribute("uv").array]).toEqual([
      0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1,
    ]);
    expect([
      owned.getAttribute("color").getX(0),
      owned.getAttribute("color").getX(3),
      owned.getAttribute("color").getX(6),
    ]).toEqual([1, 0.25, 1]);
    expect(owned.getAttribute(GENERATED_SURFACE_ATTRIBUTE).getX(3)).toBe(0.5);
    expect(owned.hasAttribute("formationColor")).toBe(false);
    expect(geometry.getAttribute("color").getX(0)).toBe(0.25);
  });

  it("samples independent Canvas2D maps for overrides and fallback spans", () => {
    const geometry = mesh();
    bakeSoftwareSurfaceSpanColors(
      geometry,
      resolveSurfaceMaterialSpans(geometry, slots, metal)!,
      new Map([
        [wood.id, texture([255, 0, 0])],
        [metal.id, texture([0, 0, 255])],
      ]),
    );
    const color = geometry.getAttribute("color");
    expect([color.getX(0), color.getZ(0)]).toEqual([1, 0]);
    expect([color.getX(3), color.getZ(3)]).toEqual([0, 1]);
    expect([color.getX(6), color.getZ(6)]).toEqual([1, 0]);

    const authored = mesh();
    bakeSoftwareSurfaceSpanColors(
      authored,
      resolveSurfaceMaterialSpans(authored, slots, undefined)!,
      new Map([[wood.id, texture([255, 0, 0])]]),
      "#00ff00",
    );
    expect(authored.getAttribute("color").getY(3)).toBe(1);
    expect(authored.getAttribute("color").getY(0)).toBe(0);
  });

  it("samples a named XY assignment and its box fallback using their own UVs", () => {
    const geometry = mesh();
    const triangle = [0.5, 0, 0.25, 0.5, 1, 0.25, 0.5, 0, 0.75];
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [...triangle, ...triangle, ...triangle],
        3,
      ),
    );
    const spans = resolveSurfaceMaterialSpans(
      geometry,
      [{ slot: "shell", surface: { ...wood, projection: "xy" } }],
      wood,
    )!;
    const { base, surface } = texture([255, 0, 0]);
    const stripedMap = {
      base: {
        ...base,
        width: 2,
        pixels: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]),
      },
      surface,
      byteLength: 8,
    };
    bakeSoftwareSurfaceSpanColors(
      geometry,
      spans,
      new Map([[wood.id, stripedMap]]),
    );
    const { uv, color } = geometry.attributes;
    const xyUvs = [0.25, 0, 0.25, 0.5, 0.25, 0];
    const boxUvs = [-0.125, 0, -0.125, 0.5, -0.375, 0];
    expect([...uv.array]).toEqual([...xyUvs, ...boxUvs, ...xyUvs]);
    const redTriangle = [1, 0, 0, 1, 0, 0, 1, 0, 0];
    const blueTriangle = [0, 0, 1, 0, 0, 1, 0, 0, 1];
    expect([...color.array]).toEqual([
      ...redTriangle,
      ...blueTriangle,
      ...redTriangle,
    ]);
  });

  it("fits split spans as one region and keeps linear Canvas2D samples inside it", () => {
    const geometry = mesh();
    const positions = geometry.getAttribute("position");
    for (let i = 6; i < 9; i++) positions.setX(i, positions.getX(i) + 2);
    const assignment = {
      ...wood,
      projection: "xy",
      uvTransform: { rotationDegrees: 90 },
      atlas: { u0: 0.25, v0: 0, u1: 0.75, v1: 1 },
    } as const;
    const spans = resolveSurfaceMaterialSpans(
      geometry,
      [{ slot: "shell", surface: assignment }],
      wood,
    )!;
    prepareAssignedSurfaceMaterialSpans(geometry, spans);
    const uv = geometry.getAttribute("uv");
    // A shared projected position between two noncontiguous spans maps once.
    expect(uv.getY(1)).toBe(0.5);
    expect(uv.getY(6)).toBe(0.5);
    expect(uv.getY(7)).toBe(1 - 0.5 / 256);
    expect(uv.getY(0)).toBe(0.5 / 256);
    expect(uv.getX(0)).toBe(0.75 - 0.5 / 256);
    expect(uv.getX(2)).toBe(0.25 + 0.5 / 256);
    expect([...uv.array.slice(6, 12)]).toEqual([0, 0, 1, 0, 0, 1]);

    const map = texture([255, 0, 0]);
    const pixels = new Uint8Array(256 * 256 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      const x = (i / 4) % 256;
      pixels[i + (x >= 64 && x < 192 ? 0 : 2)] = 255;
      pixels[i + 3] = 255;
    }
    bakeSoftwareSurfaceSpanColors(
      geometry,
      spans,
      new Map([
        [
          wood.id,
          {
            ...map,
            base: { ...map.base, pixels, width: 256, height: 256 },
          },
        ],
      ]),
    );
    expect(geometry.getAttribute("color").getX(0)).toBe(1);
    expect(geometry.getAttribute("color").getX(6)).toBe(1);
  });

  it("keeps a software draw pending while the displayed finish is stale", () => {
    const entity = entitySchema.parse({
      id: "panel",
      label: "Panel",
      position: [0, 0, 0],
      stage: "ready",
    });
    const displayed = {
      sourceRecipe: entity.geometry,
      sourceStage: entity.stage,
      sourceAppearance: { surfaceSlots: slots },
      ready: true,
    };
    expect(
      softwareGeometryMatchesEntity(
        { ...entity, surfaceSlots: slots },
        displayed,
      ),
    ).toBe(true);
    expect(
      softwareGeometryMatchesEntity(
        { ...entity, surfaceSlots: [{ slot: "shell", surface: metal }] },
        displayed,
      ),
    ).toBe(false);
    expect(
      softwareGeometryMatchesEntity(
        {
          ...entity,
          surfaceSlots: [
            { slot: "shell", surface: { ...wood, projection: "xy" } },
          ],
        },
        displayed,
      ),
    ).toBe(false);
  });
});
