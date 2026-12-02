import { createHash } from "node:crypto";
import Module from "manifold-3d";
import { Vector3 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { parseBrowserModelRecipe } from "../src/lib/browser-modeling";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import { generatedGLBBounds } from "../src/lib/generated-glb";
import {
  applyModelOperation,
  blankProject,
  parseModelCommandForProcessing,
  projectSchema,
} from "../src/lib/protocol";

const part = {
  id: "part",
  kind: "mesh",
  vertices: [
    [0, 0, 0],
    [2, 0, 0],
    [0, 1, 0],
    [0, 0, 3],
  ],
  triangles: [
    [0, 2, 1],
    [0, 1, 3],
    [0, 3, 2],
    [1, 2, 3],
  ],
};
const source = {
  id: "source",
  kind: "transform",
  input: "part",
  position: [5, 2, -3],
  scale: [1, 1, 1],
  rotation: [0, 0, 0],
};
const mirror = {
  id: "reflected",
  kind: "mirror",
  input: "source",
  normal: [1, 0, 0],
};
const appearance = { color: "#ffffff" };

function recipe(node: Record<string, unknown> = mirror) {
  return parseBrowserModelRecipe({
    version: 1,
    revision: 4,
    output: mirror.id,
    nodes: [part, source, node],
  });
}

function meshPoints(vertices: Float32Array) {
  const points = [];
  for (let offset = 0; offset < vertices.length; offset += 3)
    points.push(Array.from(vertices.subarray(offset, offset + 3)));
  return points;
}

describe("browser modeling mirror planes", () => {
  let wasm: Awaited<ReturnType<typeof Module>>;
  beforeAll(async () => {
    wasm = await Module();
    wasm.setup();
  });

  it("reflects a translated asymmetric mesh and applies an origin-only follow-up", () => {
    const original = recipe({ ...mirror, origin: [2, 9, -11] });
    const before = evaluateManifoldBrowserModelRecipe(original, wasm);
    expect(before.bounds).toEqual({ min: [-3, 2, -3], max: [-1, 3, 0] });
    expect(meshPoints(before.vertices)).toEqual(
      expect.arrayContaining([
        [-1, 2, -3],
        [-3, 2, -3],
        [-1, 3, -3],
        [-1, 2, 0],
      ]),
    );
    expect(before.statistics).toEqual({ vertices: 4, triangles: 4, bytes: 96 });

    const project = projectSchema.parse({
      ...blankProject(),
      entities: [
        {
          id: "fixture",
          label: "Asymmetric part",
          position: [0, 0, 0],
          color: "#ffffff",
          stage: "ready",
          geometry: {
            kind: "generated",
            detail: "refined",
            job: { backend: "browser-manifold", recipe: original },
          },
        },
      ],
    });
    const replacement = { ...mirror, origin: [4, 9, -11] };
    const command = parseModelCommandForProcessing(
      {
        type: "patch_model_recipe",
        id: "fixture",
        expectedRevision: original.revision,
        replacements: [replacement],
      },
      false,
      true,
      project,
    );
    const result = applyModelOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        runId: "fixture-run",
        operationId: "shift-plane",
        sequence: 1,
        baseRevision: project.revision,
        command,
      },
      { runId: "fixture-run", sequence: 0, seen: new Set() },
    );
    const entity = result.project.entities[0];
    expect(entity.id).toBe("fixture");
    const { geometry } = entity;
    if (
      geometry?.kind !== "generated" ||
      !("backend" in geometry.job) ||
      geometry.job.backend !== "browser-manifold"
    )
      throw new Error("Expected an editable browser-manifold result.");
    const edited = geometry.job.recipe;
    expect(edited).toEqual({
      ...original,
      revision: original.revision + 1,
      nodes: [part, source, replacement],
    });
    expect(original.nodes[2]).toMatchObject({ origin: [2, 9, -11] });
    const after = evaluateManifoldBrowserModelRecipe(edited, wasm);
    expect(after.bounds).toEqual({ min: [1, 2, -3], max: [3, 3, 0] });
    expect(after.statistics).toEqual(before.statistics);
    expect(after.indices).toEqual(before.indices);
  });

  it("preserves vertex positions, material assignments, winding, and normals on an oblique reflection", () => {
    const oblique = {
      ...mirror,
      normal: [2, 2, 2],
      origin: [2, 3, 1],
      input: "pair",
    };
    const fixture = parseBrowserModelRecipe({
      ...recipe(),
      nodes: [
        part,
        source,
        { ...source, id: "second", position: [-4, 2, -3] },
        { id: "red", kind: "material", input: "source", color: "#ff0000" },
        { id: "blue", kind: "material", input: "second", color: "#0000ff" },
        { id: "pair", kind: "compose", inputs: ["red", "blue"] },
        oblique,
      ],
    });
    const mesh = evaluateManifoldBrowserModelRecipe(fixture, wasm);
    const expected = [
      [19 / 3, 10 / 3, -5 / 3],
      [7, 2, -3],
      [17 / 3, 11 / 3, -7 / 3],
      [13 / 3, 4 / 3, -2 / 3],
    ];
    expect(mesh.bounds.min).toEqual(
      [4 / 3, 4 / 3, -3].map((n) => expect.closeTo(n, 12)),
    );
    expect(mesh.bounds.max).toEqual(
      [7, 29 / 3, 16 / 3].map((n) => expect.closeTo(n, 12)),
    );
    expect(mesh.statistics).toEqual({ vertices: 8, triangles: 8, bytes: 192 });

    const points = meshPoints(mesh.vertices);
    expect(mesh.materialSpans).toHaveLength(2);
    expect(mesh.materialSpans?.map((span) => span.material?.id).sort()).toEqual(
      ["blue", "red"],
    );
    const bytes = bakeBrowserModelGLB(mesh, appearance);
    const jsonSize = new DataView(bytes.buffer, bytes.byteOffset).getUint32(
      12,
      true,
    );
    const document = JSON.parse(
      new TextDecoder().decode(bytes.subarray(20, 20 + jsonSize)),
    );
    const binaryStart = bytes.byteOffset + 20 + jsonSize + 8;
    for (const [spanIndex, span] of mesh.materialSpans!.entries()) {
      const primitive = document.meshes[0].primitives[spanIndex];
      expect(document.materials[primitive.material].name).toBe(
        `orbsie:material:${span.material?.id}`,
      );
      const accessor = document.accessors[primitive.attributes.NORMAL];
      const normalOffset =
        document.bufferViews[accessor.bufferView].byteOffset +
        accessor.byteOffset;
      const normals = new Float32Array(
        bytes.buffer,
        binaryStart + normalOffset,
        accessor.count * 3,
      );
      const offset = span.material?.id === "red" ? [0, 0, 0] : [-3, 6, 6];
      const expectedPoints = expected.map((point) =>
        point.map((n, axis) => n + offset[axis]),
      );
      expect(span.material?.color).toBe(
        span.material?.id === "red" ? "#ff0000" : "#0000ff",
      );
      expect(span.indexCount).toBe(12);
      const indices = mesh.indices.subarray(
        span.startIndex,
        span.startIndex + span.indexCount,
      );
      const used = [...new Set(indices)].map((index) => points[index]);
      expect(used).toHaveLength(4);
      expect(used).toEqual(
        expect.arrayContaining(
          expectedPoints.map((point) => point.map((n) => expect.closeTo(n, 6))),
        ),
      );
      const interior = expectedPoints
        .reduce(
          (center, point) => center.add(new Vector3(...point)),
          new Vector3(),
        )
        .multiplyScalar(0.25);
      for (let index = 0; index < indices.length; index += 3) {
        const [a, b, c] = Array.from(
          indices.subarray(index, index + 3),
          (vertex) => new Vector3(...points[vertex]),
        );
        const outward = b.sub(a).cross(c.sub(a)).normalize();
        expect(outward.dot(a.sub(interior))).toBeGreaterThan(0);
        for (let corner = 0; corner < 3; corner += 1) {
          const normal = new Vector3().fromArray(normals, (index + corner) * 3);
          expect(normal.dot(outward)).toBeCloseTo(1, 5);
        }
      }
    }
  });

  it("retains the exact legacy mirror mesh and baked asset when origin is omitted", () => {
    const normal = [2, 2, 2];
    const legacy = recipe({ ...mirror, normal });
    const omitted = evaluateManifoldBrowserModelRecipe(legacy, wasm);
    const explicitZero = evaluateManifoldBrowserModelRecipe(
      recipe({ ...mirror, normal, origin: [0, 0, 0] }),
      wasm,
    );
    expect(legacy.nodes[2]).not.toHaveProperty("origin");
    expect(explicitZero).toEqual(omitted);
    const bytes = bakeBrowserModelGLB(omitted, appearance);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      "6fa06a462a9725906aafed175ff063ff446f37178bd5f235ca494d047c4a02dd",
    );
  });

  it.each([null, [1, 2], [1, 2, 3, 4], [0, Infinity, 0], [0, 101, 0]])(
    "rejects invalid plane points in the recipe: %j",
    (origin) => expect(() => recipe({ ...mirror, origin })).toThrow(),
  );

  it("enforces the model-space bounds on the reflected output", () => {
    const bounded = evaluateManifoldBrowserModelRecipe(
      recipe({ ...mirror, origin: [52.5, 0, 0] }),
      wasm,
    );
    expect(bounded.bounds.max).toEqual([100, 3, 0]);
    expect(
      generatedGLBBounds(bakeBrowserModelGLB(bounded, appearance)),
    ).toEqual(bounded.bounds);
    expect(() =>
      evaluateManifoldBrowserModelRecipe(
        recipe({ ...mirror, origin: [53, 0, 0] }),
        wasm,
      ),
    ).toThrow(/node reflected exceeds the model-space coordinate budget/);
  });
});
