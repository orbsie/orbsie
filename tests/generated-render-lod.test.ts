import {
  BufferAttribute,
  Matrix4,
  PerspectiveCamera,
  SphereGeometry,
} from "three";
import { describe, expect, it } from "vitest";
import {
  generatedMaterialSpans,
  GENERATED_SURFACE_ATTRIBUTE,
} from "../src/lib/generated-materials";
import { deriveGeneratedRenderLOD } from "../src/lib/generated-render-lod-core";
import { shouldUseGeneratedRenderLOD } from "../src/lib/generated-render-lod";

function sphere(segments = 96) {
  const indexed = new SphereGeometry(1, segments, 64);
  const mesh = indexed.toNonIndexed();
  indexed.dispose();
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  return mesh;
}

describe("generated model render detail", () => {
  it("reduces and measures a dense, two-material shape deterministically", () => {
    const source = sphere();
    const count = source.getAttribute("position").count;
    const midpoint = Math.floor(count / 6) * 3;
    const colors = new Float32Array(count * 3);
    const pbr = new Float32Array(count * 2);
    for (let index = 0; index < count; index++) {
      colors.set(index < midpoint ? [1, 0, 0] : [0, 0, 1], index * 3);
      pbr.set(index < midpoint ? [0.75, 0] : [0.25, 1], index * 2);
    }
    source.setAttribute("color", new BufferAttribute(colors, 3));
    source.setAttribute(
      GENERATED_SURFACE_ATTRIBUTE,
      new BufferAttribute(pbr, 2),
    );
    source.userData.orbsieMaterialSpans = [
      {
        start: 0,
        count: midpoint,
        name: "upper",
        roughness: 0.75,
        metalness: 0,
      },
      {
        start: midpoint,
        count: count - midpoint,
        name: "lower",
        roughness: 0.25,
        metalness: 1,
      },
    ];

    const a = deriveGeneratedRenderLOD(source);
    const b = deriveGeneratedRenderLOD(source);
    expect(a).toBeDefined();
    const { geometry, silhouetteDifference, boundsDrift, maxDisplacement } = a!;
    const reducedPositions = geometry.getAttribute("position");
    expect(reducedPositions.count).toBeLessThan(count * 0.72);
    expect(geometry.boundingBox).toEqual(source.boundingBox);
    expect(geometry.boundingSphere).toEqual(source.boundingSphere);
    expect(silhouetteDifference).toBeLessThan(0.06);
    expect(boundsDrift).toBeLessThanOrEqual(0.012);
    expect(maxDisplacement).toBeLessThan(0.1);
    expect(reducedPositions.array).toEqual(
      b!.geometry.getAttribute("position").array,
    );
    const [upper, lower] = generatedMaterialSpans(geometry)!;
    expect(upper).toMatchObject({
      name: "upper",
      start: 0,
      roughness: 0.75,
      metalness: 0,
    });
    expect(lower).toMatchObject({
      name: "lower",
      start: upper.count,
      roughness: 0.25,
      metalness: 1,
    });
    expect(upper.count + lower.count).toBe(reducedPositions.count);
    expect(geometry.getAttribute("color").getX(upper.count - 1)).toBe(1);
    expect(geometry.getAttribute("color").getZ(lower.start)).toBe(1);
    expect(
      geometry.getAttribute(GENERATED_SURFACE_ATTRIBUTE).getX(lower.start),
    ).toBe(0.25);
    expect(source.getAttribute("position").count).toBe(count);
    geometry.dispose();
    b?.geometry.dispose();
    source.dispose();
  });

  it("retains exact geometry when a small material region would disappear", () => {
    const source = sphere();
    const count = source.getAttribute("position").count;
    source.userData.orbsieMaterialSpans = [
      { start: 0, count: 3, name: "mark", roughness: 0.5, metalness: 0 },
      {
        start: 3,
        count: count - 3,
        name: "shell",
        roughness: 0.5,
        metalness: 0,
      },
    ];
    expect(deriveGeneratedRenderLOD(source)).toBeUndefined();
    source.dispose();
  });

  it("refines for close cameras and scaled objects while preserving far detail", () => {
    const source = sphere();
    const detail = deriveGeneratedRenderLOD(source)!;
    const camera = new PerspectiveCamera(45, 1.5, 0.1, 1000);
    camera.position.z = 65;
    camera.updateMatrixWorld(true);
    const world = new Matrix4();
    expect(
      shouldUseGeneratedRenderLOD(source, detail, world, camera, 800),
    ).toBe(true);
    expect(
      shouldUseGeneratedRenderLOD(
        source,
        detail,
        world.makeScale(5, 5, 5),
        camera,
        800,
      ),
    ).toBe(false);
    camera.position.z = 5;
    camera.updateMatrixWorld(true);
    world.identity();
    expect(
      shouldUseGeneratedRenderLOD(source, detail, world, camera, 800),
    ).toBe(false);
    detail.geometry.dispose();
    source.dispose();
  });
});
