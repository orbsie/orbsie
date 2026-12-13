import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import Module from "manifold-3d";
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Mesh,
  MeshStandardMaterial,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { evaluateBrowserModelRecipe } from "../src/lib/browser-modeling-kernel";
import type { BrowserModelKernel } from "../src/lib/browser-modeling-kernel";
import {
  BROWSER_MANIFOLD_KERNEL_VERSION,
  parseBrowserModelRecipe,
} from "../src/lib/browser-modeling";
import {
  bakeBrowserModelGLB,
  BrowserModelAssetSizeBudgetError,
} from "../src/lib/browser-modeling-glb";
import { bundleGeneratedAssets } from "../src/lib/generated-bundle";
import { generatedGLBBounds } from "../src/lib/generated-glb";
import {
  describeGeneratedModel,
  generatedModelPath,
} from "../src/lib/generated-models";

function manifoldKernel(
  wasm: Awaited<ReturnType<typeof Module>>,
): BrowserModelKernel {
  return {
    cube: (size, center) => wasm.Manifold.cube(size, center),
    sphere: (radius, segments) => wasm.Manifold.sphere(radius, segments),
    cylinder: (depth, radiusLow, radiusHigh, segments, center) =>
      wasm.Manifold.cylinder(depth, radiusLow, radiusHigh, segments, center),
    extrude: (profile, depth) => wasm.Manifold.extrude(profile, depth),
    revolve: (profile, segments, degrees) =>
      wasm.Manifold.revolve(profile, segments, degrees),
    compose: (manifolds) =>
      wasm.Manifold.compose(
        manifolds as unknown as ReturnType<typeof wasm.Manifold.cube>[],
      ),
    mesh: (vertices, triangles) =>
      wasm.Manifold.ofMesh(
        new wasm.Mesh({
          numProp: 3,
          vertProperties: vertices,
          triVerts: triangles,
        }),
      ),
  };
}

describe("browser mesh baked asset bridge", () => {
  it("bakes real boolean geometry into a self-contained validated GLB", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "arch",
      nodes: [
        { id: "box", kind: "box", size: [6, 4, 1.5] },
        { id: "cutter", kind: "cylinder", radius: 1.8, depth: 2, axis: "z" },
        {
          id: "placed",
          kind: "transform",
          input: "cutter",
          position: [0, -1, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        {
          id: "arch",
          kind: "boolean",
          operation: "subtract",
          operands: ["box", "placed"],
        },
      ],
    });
    const mesh = evaluateBrowserModelRecipe(recipe, {
      cube: (size, center) => wasm.Manifold.cube(size, center),
      sphere: (radius, segments) => wasm.Manifold.sphere(radius, segments),
      cylinder: (depth, radiusLow, radiusHigh, segments, center) =>
        wasm.Manifold.cylinder(depth, radiusLow, radiusHigh, segments, center),
      extrude: (profile, depth) => wasm.Manifold.extrude(profile, depth),
      revolve: (profile, segments, degrees) =>
        wasm.Manifold.revolve(profile, segments, degrees),
      compose: (manifolds) =>
        wasm.Manifold.compose(
          manifolds as unknown as ReturnType<typeof wasm.Manifold.cube>[],
        ),
      mesh: (vertices, triangles) =>
        wasm.Manifold.ofMesh(
          new wasm.Mesh({
            numProp: 3,
            vertProperties: vertices,
            triVerts: triangles,
          }),
        ),
    });
    const before = new Float32Array(mesh.vertices);
    const bytes = bakeBrowserModelGLB(mesh, {
      color: "#E4C79B",
      roughness: 0.9,
    });
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      "a13b6f33837aa6ff3c2405af040586191921edca0ef782f138ca8f8ea3f3fe53",
    );
    expect(generatedGLBBounds(bytes)).toEqual(mesh.bounds);
    expect(mesh.vertices).toEqual(before);
    const jsonSize = new DataView(bytes.buffer).getUint32(12, true);
    const doc = JSON.parse(
      new TextDecoder().decode(bytes.slice(20, 20 + jsonSize)),
    );
    const binaryStart = 20 + jsonSize + 8;
    const positions = new Float32Array(
      bytes.buffer,
      binaryStart + doc.bufferViews[0].byteOffset,
      doc.accessors[0].count * 3,
    );
    const normals = new Float32Array(
      bytes.buffer,
      binaryStart + doc.bufferViews[1].byteOffset,
      doc.accessors[1].count * 3,
    );
    const indices = new Uint32Array(
      bytes.buffer,
      binaryStart + doc.bufferViews[2].byteOffset,
      doc.accessors[2].count,
    );
    let frontFaces = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const face = Array.from(indices.slice(i, i + 3));
      if (face.every((index) => positions[index * 3 + 2] === 0.75)) {
        frontFaces++;
        for (const index of face) {
          expect(normals[index * 3]).toBeCloseTo(0, 5);
          expect(normals[index * 3 + 1]).toBeCloseTo(0, 5);
          expect(normals[index * 3 + 2]).toBeCloseTo(1, 5);
        }
      }
    }
    expect(frontFaces).toBeGreaterThan(0);
    expect(doc.buffers[0].uri).toBeUndefined();
    expect(doc.meshes[0].primitives[0].attributes.NORMAL).toBe(1);
    expect(doc.materials[0].pbrMetallicRoughness.roughnessFactor).toBe(0.9);
    expect(() =>
      bakeBrowserModelGLB(
        { ...mesh, indices: new Uint32Array([0, 1, 999999]) },
        { color: "#ffffff" },
      ),
    ).toThrow(/Invalid browser mesh/);
    expect(() =>
      bakeBrowserModelGLB(mesh, { color: "javascript:bad" }),
    ).toThrow();
    expect(() =>
      bakeBrowserModelGLB(
        { ...mesh, bounds: { min: [0, 0, 0], max: [1, 1, 1] } },
        { color: "#ffffff" },
      ),
    ).toThrow();
  });

  it("bakes two named material slots through transforms and a boolean union", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 1,
      output: "joined",
      nodes: [
        { id: "left-box", kind: "box", size: [2, 2, 2] },
        {
          id: "left-slot",
          kind: "material",
          input: "left-box",
          color: "#dc3545",
          roughness: 0.31,
          metalness: 0.12,
        },
        {
          id: "left-place",
          kind: "transform",
          input: "left-slot",
          position: [-0.75, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        { id: "right-box", kind: "box", size: [2, 2, 2] },
        {
          id: "right-slot",
          kind: "material",
          input: "right-box",
          color: "#2878d0",
          roughness: 0.67,
          metalness: 0.81,
        },
        {
          id: "right-place",
          kind: "transform",
          input: "right-slot",
          position: [0.75, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        { id: "plain-box", kind: "box", size: [1, 1, 1] },
        {
          id: "plain-place",
          kind: "transform",
          input: "plain-box",
          position: [4, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        {
          id: "joined",
          kind: "boolean",
          operation: "union",
          operands: ["left-place", "right-place", "plain-place"],
        },
      ],
    });
    const mesh = evaluateBrowserModelRecipe(recipe, manifoldKernel(wasm));
    expect(mesh.materialSpans?.map((span) => span.material?.id)).toEqual(
      expect.arrayContaining(["left-slot", "right-slot"]),
    );
    expect(mesh.materialSpans?.some((span) => !span.material)).toBe(true);
    expect(
      mesh.materialSpans?.reduce((total, span) => total + span.indexCount, 0),
    ).toBe(mesh.indices.length);

    const bytes = bakeBrowserModelGLB(mesh, { color: "#aaaaaa" });
    const jsonSize = new DataView(bytes.buffer).getUint32(12, true);
    const document = JSON.parse(
      new TextDecoder().decode(bytes.slice(20, 20 + jsonSize)),
    );
    expect(
      document.materials.map((material: { name?: string }) => material.name),
    ).toEqual(
      expect.arrayContaining([
        undefined,
        "orbsie:material:left-slot",
        "orbsie:material:right-slot",
      ]),
    );
    const fallbackMaterial = document.materials.find(
      (material: { name?: string }) => material.name === undefined,
    );
    expect(fallbackMaterial.pbrMetallicRoughness.roughnessFactor).toBe(0.8);
    expect(fallbackMaterial.pbrMetallicRoughness.metallicFactor).toBe(0);
    expect(document.meshes[0].primitives).toHaveLength(
      mesh.materialSpans!.length,
    );
    const materialsByName = new Map(
      document.materials.map((material: { name?: string }, index: number) => [
        material.name,
        { ...material, index },
      ]),
    );
    for (const slot of [
      { id: "left-slot", roughness: 0.31, metalness: 0.12 },
      { id: "right-slot", roughness: 0.67, metalness: 0.81 },
    ]) {
      const material = materialsByName.get(`orbsie:material:${slot.id}`) as {
        pbrMetallicRoughness: {
          roughnessFactor: number;
          metallicFactor: number;
        };
      };
      expect(material.pbrMetallicRoughness.roughnessFactor).toBe(
        slot.roughness,
      );
      expect(material.pbrMetallicRoughness.metallicFactor).toBe(slot.metalness);
    }
    expect(() =>
      bakeBrowserModelGLB(
        {
          ...mesh,
          materialSpans: [
            {
              startIndex: 0,
              indexCount: mesh.indices.length - 3,
              material: mesh.materialSpans![0].material,
            },
          ],
        },
        { color: "#aaaaaa" },
      ),
    ).toThrow(/material spans/i);
  });

  it("skips zero-triangle Manifold provenance runs", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 2,
      output: "cut",
      nodes: [
        { id: "solid", kind: "box", size: [2, 2, 2] },
        {
          id: "solid-slot",
          kind: "material",
          input: "solid",
          color: "#4caf50",
        },
        { id: "far-box", kind: "box", size: [2, 2, 2] },
        {
          id: "far-place",
          kind: "transform",
          input: "far-box",
          position: [10, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        {
          id: "cut",
          kind: "boolean",
          operation: "subtract",
          operands: ["solid-slot", "far-place"],
        },
      ],
    });
    const mesh = evaluateBrowserModelRecipe(recipe, manifoldKernel(wasm));
    expect(mesh.materialSpans).toEqual([
      {
        startIndex: 0,
        indexCount: mesh.indices.length,
        material: {
          id: "solid-slot",
          color: "#4caf50",
          roughness: 0.76,
          metalness: 0.02,
        },
      },
    ]);
  });

  it.each([true, false])(
    "preserves a detailed model above the expanded bake size with named materials=%s",
    async (namedMaterials) => {
      const wasm = await Module();
      wasm.setup();
      const parts = Array.from({ length: 16 }, (_, index) => ({
        id: `part-${index}`,
        kind: "transform",
        input: "shape",
        position: [(index % 4) * 2, Math.floor(index / 4) * 2, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      }));
      const recipe = parseBrowserModelRecipe({
        version: 1,
        revision: 1,
        output: "character",
        nodes: [
          { id: "shape", kind: "sphere", radius: 0.8, segments: 64 },
          ...parts,
          { id: "base-shape", kind: "box", size: [2, 1, 2] },
          {
            id: "base",
            kind: "transform",
            input: "base-shape",
            position: [0, -2, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          },
          {
            id: "coat",
            kind: "compose",
            inputs: parts.slice(0, 8).map(({ id }) => id),
          },
          {
            id: "scarf",
            kind: "compose",
            inputs: parts.slice(8).map(({ id }) => id),
          },
          ...(namedMaterials
            ? [
                {
                  id: "green-coat",
                  kind: "material",
                  input: "coat",
                  color: "#355647",
                  roughness: 0.66,
                  metalness: 0,
                },
                {
                  id: "gold-scarf",
                  kind: "material",
                  input: "scarf",
                  color: "#efa233",
                  roughness: 0.48,
                  metalness: 0,
                },
              ]
            : []),
          {
            id: "character",
            kind: "compose",
            inputs: namedMaterials
              ? ["green-coat", "gold-scarf", "base"]
              : ["coat", "scarf", "base"],
          },
        ],
      });
      const mesh = evaluateBrowserModelRecipe(recipe, manifoldKernel(wasm));
      const original = new BufferGeometry();
      original.setAttribute("position", new BufferAttribute(mesh.vertices, 3));
      original.setIndex(new BufferAttribute(mesh.indices, 1));
      const shaded = toCreasedNormals(original, Math.PI / 3);
      expect(mesh.statistics.triangles).toBe(32780);
      expect(mesh.indices.length * 24).toBeGreaterThan(2 * 1024 * 1024);

      const fallbackColor = "#476657";
      const bytes = bakeBrowserModelGLB(mesh, { color: fallbackColor });
      expect(bytes.byteLength).toBeLessThan(2 * 1024 * 1024);
      expect(generatedGLBBounds(bytes)).toEqual({
        min: mesh.bounds.min.map(Math.fround),
        max: mesh.bounds.max.map(Math.fround),
      });
      const model = await describeGeneratedModel(bytes, {
        source: "browser-manifold",
        kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
        bounds: mesh.bounds,
      });
      const worldAssets = await bundleGeneratedAssets(
        {
          entities: [
            {
              id: "character",
              label: "Detailed character",
              position: [0, 0, 0],
              scale: [1, 1, 1],
              stage: "ready",
              color: fallbackColor,
              geometry: {
                kind: "generated",
                detail: "refined",
                collision: "none",
                job: { backend: "browser-manifold", recipe },
                model,
              },
            },
          ],
        },
        async () => ({ metadata: model, glb: bytes }),
      );
      const exportBytes = worldAssets[generatedModelPath(model.sha256)];
      const gltf = await new GLTFLoader().parseAsync(
        new Uint8Array(exportBytes).buffer,
        "",
      );
      const primitives: Mesh[] = [];
      gltf.scene.traverse((node) => {
        if (node instanceof Mesh) primitives.push(node);
      });
      const spans = mesh.materialSpans ?? [
        { startIndex: 0, indexCount: mesh.indices.length, material: undefined },
      ];
      expect(primitives).toHaveLength(namedMaterials ? 3 : 1);
      expect(primitives).toHaveLength(spans.length);
      for (const [index, primitive] of primitives.entries()) {
        const { startIndex, indexCount, material } = spans[index];
        expect(primitive.geometry.index?.count).toBe(indexCount);
        expect(primitive.material).toBeInstanceOf(MeshStandardMaterial);
        const appearance = primitive.material as MeshStandardMaterial;
        if (material)
          expect(appearance.name).toBe(`orbsie:material:${material.id}`);
        expect(appearance.color.toArray()).toEqual(
          new Color(material?.color ?? fallbackColor).toArray(),
        );
        expect(appearance.roughness).toBe(material?.roughness ?? 0.8);
        expect(appearance.metalness).toBe(material?.metalness ?? 0);
        const decoded = primitive.geometry.toNonIndexed();
        for (const attribute of ["position", "normal"]) {
          const actual = decoded.getAttribute(attribute).array;
          const expected = shaded.getAttribute(attribute).array;
          expect(actual.length).toBe(indexCount * 3);
          expect(
            actual.every((value, offset) =>
              Object.is(value, expected[startIndex * 3 + offset]),
            ),
          ).toBe(true);
        }
        decoded.dispose();
        primitive.geometry.dispose();
        appearance.dispose();
      }
      shaded.dispose();
      original.dispose();
    },
  );

  it("keeps the asset size bound when exact indexing cannot reduce the mesh enough", () => {
    const triangles = 30_000;
    const vertices = new Float32Array(triangles * 9);
    const indices = Uint32Array.from(
      { length: triangles * 3 },
      (_, index) => index,
    );
    for (let triangle = 0; triangle < triangles; triangle += 1) {
      const x = (triangle % 200) * 2;
      const y = Math.floor(triangle / 200) * 2;
      vertices.set([x, y, 0, x + 1, y, 0, x, y + 1, 0], triangle * 9);
    }
    expect(() =>
      bakeBrowserModelGLB(
        {
          vertices,
          indices,
          bounds: { min: [0, 0, 0], max: [399, 299, 0] },
          statistics: {
            triangles,
            vertices: indices.length,
            bytes: vertices.byteLength + indices.byteLength,
          },
        },
        { color: "#ffffff" },
      ),
    ).toThrow(BrowserModelAssetSizeBudgetError);
  });
});
