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
  });
});
