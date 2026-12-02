import { createHash } from "node:crypto";
import Module from "manifold-3d";
import { describe, expect, it } from "vitest";
import {
  parseBrowserModelRecipe,
  type BrowserModelNode,
} from "../src/lib/browser-modeling";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import {
  BlenderModelingAbortError,
  runBlenderModelingJob,
  type ModelingProgress,
} from "../scripts/blender-modeling";

const tetrahedron = {
  id: "mesh",
  shape: "mesh" as const,
  color: "#ff8844",
  vertices: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  faces: [
    [0, 2, 1],
    [0, 1, 3],
    [1, 2, 3],
    [2, 0, 3],
  ],
};

const allShapes = {
  version: 1 as const,
  parts: [
    {
      id: "box",
      shape: "box" as const,
      position: [1, 2, 3] as [number, number, number],
      scale: [1, 2, 1] as [number, number, number],
      color: "#ff3344",
      bevel: 0.05,
    },
    {
      id: "sphere",
      shape: "sphere" as const,
      position: [-2, 1, 0] as [number, number, number],
      color: "#33cc66",
      subdivision: 1,
    },
    {
      id: "cylinder",
      shape: "cylinder" as const,
      position: [0, 0, -2] as [number, number, number],
      color: "#3366ff",
      segments: 12,
    },
    {
      id: "cone",
      shape: "cone" as const,
      position: [2, 0, -2] as [number, number, number],
      color: "#ffcc33",
      segments: 12,
    },
    {
      id: "torus",
      shape: "torus" as const,
      position: [-2, 0, -2] as [number, number, number],
      color: "#aa66ff",
      segments: 12,
    },
    {
      ...tetrahedron,
      position: [0, 1, 2] as [number, number, number],
    },
    {
      id: "extrude",
      shape: "extrude" as const,
      color: "#22bbbb",
      profile: [
        [-1, -1],
        [1, -1],
        [0, 1],
      ],
      depth: 1.5,
      position: [3, 0, 2] as [number, number, number],
    },
    {
      id: "lathe",
      shape: "lathe" as const,
      color: "#ee66aa",
      profile: [
        [0, -1],
        [0.6, -0.4],
        [0.45, 0.4],
        [0, 1],
      ],
      segments: 12,
      position: [-3, 0, 2] as [number, number, number],
    },
  ],
};

type GlbAccessor = {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
};
type GlbBufferView = {
  byteOffset?: number;
  byteStride?: number;
};
type GlbPrimitive = {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
};
type GlbDocument = {
  accessors: GlbAccessor[];
  bufferViews: GlbBufferView[];
  meshes: { primitives: GlbPrimitive[] }[];
  materials: {
    name: string;
    pbrMetallicRoughness: {
      baseColorFactor: number[];
      roughnessFactor?: number;
      metallicFactor?: number;
    };
  }[];
  nodes: {
    name?: string;
    mesh?: number;
    children?: number[];
    matrix?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
  }[];
  scene?: number;
  scenes: { nodes: number[] }[];
  animations?: unknown[];
};
type Vec3 = [number, number, number];
type Matrix4 = number[];
type Triangle = [Vec3, Vec3, Vec3];

function multiplyMatrix(a: Matrix4, b: Matrix4): Matrix4 {
  const result = Array<number>(16).fill(0);
  for (let column = 0; column < 4; column++)
    for (let row = 0; row < 4; row++)
      for (let index = 0; index < 4; index++)
        result[column * 4 + row] += a[index * 4 + row] * b[column * 4 + index];
  return result;
}

function nodeMatrix(node: GlbDocument["nodes"][number]): Matrix4 {
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}

function transformPoint(matrix: Matrix4, point: Vec3): Vec3 {
  return [
    matrix[0] * point[0] +
      matrix[4] * point[1] +
      matrix[8] * point[2] +
      matrix[12],
    matrix[1] * point[0] +
      matrix[5] * point[1] +
      matrix[9] * point[2] +
      matrix[13],
    matrix[2] * point[0] +
      matrix[6] * point[1] +
      matrix[10] * point[2] +
      matrix[14],
  ];
}

function readGlbDocument(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  return JSON.parse(
    new TextDecoder()
      .decode(bytes.subarray(20, 20 + jsonLength))
      .replace(/\u0000+$/g, "")
      .trim(),
  ) as GlbDocument;
}

function glbTriangles(bytes: Uint8Array, partId?: string): Triangle[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const document = readGlbDocument(bytes);
  const binStart = 28 + view.getUint32(12, true);
  const readVertex = (accessorId: number, index: number): Vec3 => {
    const accessor = document.accessors[accessorId];
    const bufferView = document.bufferViews[accessor.bufferView];
    const stride = bufferView.byteStride ?? 12;
    const offset =
      binStart +
      (bufferView.byteOffset ?? 0) +
      (accessor.byteOffset ?? 0) +
      index * stride;
    return [
      view.getFloat32(offset, true),
      view.getFloat32(offset + 4, true),
      view.getFloat32(offset + 8, true),
    ];
  };
  const readIndex = (accessorId: number, index: number): number => {
    const accessor = document.accessors[accessorId];
    const bufferView = document.bufferViews[accessor.bufferView];
    const size =
      accessor.componentType === 5121
        ? 1
        : accessor.componentType === 5123
          ? 2
          : 4;
    const offset =
      binStart +
      (bufferView.byteOffset ?? 0) +
      (accessor.byteOffset ?? 0) +
      index * size;
    if (size === 1) return view.getUint8(offset);
    if (size === 2) return view.getUint16(offset, true);
    return view.getUint32(offset, true);
  };
  const triangles: Triangle[] = [];
  const identity: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const visit = (nodeId: number, parent: Matrix4) => {
    const node = document.nodes[nodeId];
    const world = multiplyMatrix(parent, nodeMatrix(node));
    if (
      node.mesh !== undefined &&
      (partId === undefined || node.name === partId)
    ) {
      for (const primitive of document.meshes[node.mesh].primitives) {
        const positionAccessor = primitive.attributes.POSITION;
        const position = document.accessors[positionAccessor];
        const indices = primitive.indices;
        const count =
          indices === undefined
            ? position.count
            : document.accessors[indices].count;
        const read = (index: number) =>
          transformPoint(
            world,
            readVertex(
              positionAccessor,
              indices === undefined ? index : readIndex(indices, index),
            ),
          );
        for (let index = 0; index < count; index += 3)
          triangles.push([read(index), read(index + 1), read(index + 2)]);
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  for (const nodeId of document.scenes[document.scene ?? 0].nodes)
    visit(nodeId, identity);
  return triangles;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

describe("local Blender modeling runner", () => {
  it("reopens editable transform curves and bakes only the frame-one pose to GLB", async () => {
    const arm = {
      id: "signal-arm",
      shape: "box",
      color: "#ff8844",
      position: [1, 2, 3],
      rotation: [0.1, 0.2, -0.3],
      scale: [1, 0.5, 1.5],
      bevel: 0.05,
    };
    const pedestal = {
      id: "pedestal",
      shape: "box",
      color: "#3333ff",
      position: [-3, 0, 1],
      rotation: [0.12, -0.1, 0.02],
      scale: [1.2, 1.7, 0.8],
    };
    const firstPose = {
      position: [1.5, 2, 3],
      rotation: [0.3, -0.2, 0.14],
    };
    const keyframes = [
      { frame: 1, ...firstPose },
      { frame: 13, scale: [1, 2, 1.5] },
      { frame: 25, position: [2, 3, -4], rotation: [0.2, 6.4, 0.5] },
    ];
    const input = { version: 1, parts: [{ ...arm, keyframes }, pedestal] };
    const snapshot = await runBlenderModelingJob({
      version: 1,
      parts: [{ ...arm, ...firstPose }, pedestal],
    });
    // The isolated Blender job inspects the reopened .blend for its real curves,
    // including the implicit initial scale, preserved full turns and static part.
    const editable = await runBlenderModelingJob(input, { includeBlend: true });
    const baked = await runBlenderModelingJob(input);
    expect(Buffer.from(editable.blend!.bytes.subarray(0, 7)).toString()).toBe(
      "BLENDER",
    );
    // Blender's bevel UV rounding can vary across runs. Check the frame-one
    // geometry, transforms and materials.
    const snapshotDocument = readGlbDocument(snapshot.glb);
    const snapshotTriangles = glbTriangles(snapshot.glb);
    for (const result of [editable, baked]) {
      expect(readGlbDocument(result.glb)).toEqual(snapshotDocument);
      expect(glbTriangles(result.glb)).toEqual(snapshotTriangles);
    }
    expect(baked.blend).toBeUndefined();
    expect(snapshot.animation).toBeUndefined();
    expect(editable.animation).toEqual({
      framesPerSecond: 24,
      firstFrame: 1,
      lastFrame: 25,
      glbFrame: 1,
      parts: [{ id: "signal-arm", keyframes: [1, 13, 25] }],
    });
    expect(baked.animation).toEqual(editable.animation);
    expect(readGlbDocument(editable.glb).animations ?? []).toEqual([]);
    expect(editable.bounds).toEqual(snapshot.bounds);
    expect(editable.objects).toEqual(snapshot.objects);
    expect(editable.materialStats).toEqual(snapshot.materialStats);
  }, 30_000);

  it("rejects invalid typed jobs before starting Blender", async () => {
    await expect(
      runBlenderModelingJob({
        version: 1,
        parts: [
          {
            id: "not-a-shape",
            shape: "python" as never,
            color: "#ffffff",
          },
        ],
      }),
    ).rejects.toThrow();
  });

  it("honors an already-cancelled signal without starting a job", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      runBlenderModelingJob(allShapes, { signal: controller.signal }),
    ).rejects.toBeInstanceOf(BlenderModelingAbortError);
  });

  it("builds the legacy shapes and preserves the baked GLB when saving a project", async () => {
    const progress: ModelingProgress[] = [];
    const result = await runBlenderModelingJob(allShapes, {
      onProgress: (event) => progress.push(event),
    });
    const digest = createHash("sha256").update(result.glb).digest("hex");
    const stages = new Set(progress.map((event) => event.stage));

    expect(result.glb.byteLength).toBeGreaterThan(20);
    expect(String.fromCharCode(...result.glb.slice(0, 4))).toBe("glTF");
    expect(result.sha256).toBe(digest);
    expect(result.blenderVersion).toMatch(/^[45]\./);
    expect(result.objects.map((object) => object.shape)).toEqual(
      allShapes.parts.map((part) => part.shape),
    );
    expect(result.materialStats).toHaveLength(allShapes.parts.length);
    expect(result.bounds.min.every(Number.isFinite)).toBe(true);
    expect(result.bounds.max.every(Number.isFinite)).toBe(true);
    expect(result.bounds.size.every((value) => value > 0)).toBe(true);
    expect(stages).toEqual(
      new Set(["validation", "modeling", "exporting", "complete"]),
    );
    expect(result.blend).toBeUndefined();

    const editable = await runBlenderModelingJob(allShapes, {
      includeBlend: true,
    });
    expect(editable.bounds).toEqual(result.bounds);
    expect(editable.objects).toEqual(result.objects);
    expect(editable.materialStats).toEqual(result.materialStats);
    expect(editable.blend).toBeDefined();
    const blend = editable.blend!;
    expect(Buffer.from(blend.bytes.subarray(0, 7)).toString()).toBe("BLENDER");
    expect(blend.sha256).toBe(
      createHash("sha256").update(blend.bytes).digest("hex"),
    );
  }, 30_000);

  it("keeps same-color finishes distinct and shares identical materials in both exports", async () => {
    const parts = [
      { id: "polished", roughness: 0 },
      { id: "metal", metalness: 1 },
      { id: "polished-twin", color: "#4A92C5", roughness: 0, metalness: 0 },
      { id: "default" },
      { id: "explicit-default", roughness: 0.48, metalness: 0 },
    ].map((finish, index) => ({
      color: "#4a92c5",
      shape: "box" as const,
      position: [index * 3, 0, 0],
      bevel: index === 0 ? 0.05 : 0,
      ...finish,
    }));
    const legacy = await runBlenderModelingJob({
      version: 1,
      parts: parts.map(({ roughness, metalness, ...part }) => part),
    });
    // The worker reopens this project inside the same sandbox and validates
    // its saved Principled materials and part assignments before returning it.
    const result = await runBlenderModelingJob(
      { version: 1, parts },
      { includeBlend: true },
    );
    expect(result.blend?.bytes.byteLength).toBeGreaterThan(0);
    expect(result.objects).toEqual(legacy.objects);
    expect(result.bounds).toEqual(legacy.bounds);
    expect(glbTriangles(result.glb)).toEqual(glbTriangles(legacy.glb));
    expect(legacy.materialStats).toEqual([
      {
        name: "orbsie_4a92c5",
        color: "#4a92c5",
        parts: parts.map(({ id }) => id),
      },
    ]);
    expect(result.materialStats).toHaveLength(3);
    const document = readGlbDocument(result.glb);
    expect(document.materials).toHaveLength(3);
    const [legacyMaterial] = readGlbDocument(legacy.glb).materials;
    const legacyPbr = legacyMaterial.pbrMetallicRoughness;
    for (const [ids, roughness, metalness] of [
      [["polished", "polished-twin"], 0, 0],
      [["metal"], 0.48, 1],
      [["default", "explicit-default"], 0.48, 0],
    ] as const) {
      const stat = result.materialStats.find((material) =>
        material.parts.includes(ids[0]),
      );
      expect(stat?.parts).toEqual(ids);
      expect(stat?.roughness).toBe(roughness === 0.48 ? undefined : roughness);
      expect(stat?.metalness).toBe(metalness === 0 ? undefined : metalness);
      for (const id of ids) {
        const node = document.nodes.find((node) => node.name === id)!;
        const primitives = document.meshes[node.mesh!].primitives;
        for (const primitive of primitives) {
          const material = document.materials[primitive.material!];
          expect(material.name).toBe(stat?.name);
          const pbr = material.pbrMetallicRoughness;
          expect(pbr.baseColorFactor).toEqual(legacyPbr.baseColorFactor);
          expect(pbr.roughnessFactor ?? 1).toBeCloseTo(roughness, 6);
          expect(pbr.metallicFactor ?? 1).toBeCloseTo(metalness, 6);
        }
      }
    }
  }, 30_000);

  it("preserves asymmetric Y-up mesh coordinates in the exported GLB", async () => {
    const result = await runBlenderModelingJob({
      version: 1,
      parts: [
        {
          id: "asymmetric",
          shape: "mesh",
          color: "#ffffff",
          position: [10, 20, 30],
          vertices: [
            [1, 2, 3],
            [2, 2, 3],
            [1, 4, 3],
          ],
          faces: [[0, 1, 2]],
        },
      ],
    });
    expect(result.bounds.min.map((value) => Number(value.toFixed(5)))).toEqual([
      11, 22, 33,
    ]);
    expect(result.bounds.max.map((value) => Number(value.toFixed(5)))).toEqual([
      12, 24, 33,
    ]);
    const triangle = glbTriangles(result.glb)[0];
    expect(triangle).toBeDefined();
    if (!triangle) return;
    for (const [actual, expected] of triangle[0].map(
      (value, index) => [value, [11, 22, 33][index]] as const,
    ))
      expect(actual).toBeCloseTo(expected, 4);
    for (const [actual, expected] of triangle[1].map(
      (value, index) => [value, [12, 22, 33][index]] as const,
    ))
      expect(actual).toBeCloseTo(expected, 4);
    for (const [actual, expected] of triangle[2].map(
      (value, index) => [value, [11, 24, 33][index]] as const,
    ))
      expect(actual).toBeCloseTo(expected, 4);
  }, 30_000);

  it("exports lathe cylinder triangles with outward winding", async () => {
    const result = await runBlenderModelingJob({
      version: 1,
      parts: [
        {
          id: "cylinder-profile",
          shape: "lathe",
          color: "#ffffff",
          segments: 8,
          profile: [
            [1, -1],
            [1, 0],
            [1, 1],
          ],
        },
      ],
    });
    const triangles = glbTriangles(result.glb);
    expect(triangles.length).toBeGreaterThan(8);
    for (const [first, second, third] of triangles) {
      const normal = cross(subtract(second, first), subtract(third, first));
      const center: Vec3 = [
        (first[0] + second[0] + third[0]) / 3,
        (first[1] + second[1] + third[1]) / 3,
        (first[2] + second[2] + third[2]) / 3,
      ];
      const expected: Vec3 =
        Math.abs(Math.abs(center[1]) - 1) < 1e-4
          ? [0, Math.sign(center[1]), 0]
          : [center[0], 0, center[2]];
      expect(dot(normal, expected)).toBeGreaterThan(0.001);
    }
  }, 30_000);

  it.each([
    {
      id: "annular-sector",
      sweepDegrees: 90,
      profile: [
        [1, 2],
        [3, 2],
        [3, 5],
        [1, 5],
      ] as [number, number][],
    },
    {
      id: "concave-axis-sector",
      sweepDegrees: 270,
      profile: [
        [0, 4],
        [2, 4],
        [2, 2],
        [1, 2],
        [1, 1],
        [3, 1],
        [3, 0],
        [0, 0],
        [0, 2],
      ] as [number, number][],
    },
  ])(
    "exports $id with capped topology and browser-compatible coordinates",
    async ({ id, profile, sweepDegrees }) => {
      const segments = 32;
      const result = await runBlenderModelingJob(
        {
          version: 1,
          parts: [
            {
              id,
              shape: "revolve",
              color: "#c08040",
              profile,
              sweepDegrees,
              segments,
            },
          ],
        },
        { includeBlend: true },
      );
      expect(result.blend?.bytes.byteLength).toBeGreaterThan(0);
      expect(result.materialStats[0].parts).toEqual([id]);
      expect(result.objects[0]).toMatchObject({ id, shape: "revolve" });

      const wasm = await Module();
      wasm.setup();
      const browser = evaluateManifoldBrowserModelRecipe(
        parseBrowserModelRecipe({
          version: 1,
          revision: 0,
          output: id,
          nodes: [{ id, kind: "revolve", profile, sweepDegrees, segments }],
        }),
        wasm,
      );
      for (const bound of ["min", "max"] as const)
        result.bounds[bound].forEach((coordinate, index) => {
          expect(coordinate).toBeCloseTo(browser.bounds[bound][index], 5);
        });

      const angle = (sweepDegrees * Math.PI) / 180;
      const endpoints = [0, angle].map(
        (theta) => [Math.cos(theta), 0, -Math.sin(theta)] as Vec3,
      );
      const planeNormals = [0, angle].map(
        (theta) => [Math.sin(theta), 0, Math.cos(theta)] as Vec3,
      );
      const capTriangles = [0, 0];
      const directedEdges = new Set<string>();
      let volume = 0;
      const triangles = glbTriangles(result.glb);
      for (const triangle of triangles) {
        const [a, b, c] = triangle;
        const normal = cross(subtract(b, a), subtract(c, a));
        expect(dot(normal, normal)).toBeGreaterThan(0);
        for (let index = 0; index < 3; index++)
          directedEdges.add(`${triangle[index]}:${triangle[(index + 1) % 3]}`);
        planeNormals.forEach((planeNormal, index) => {
          if (
            triangle.every(
              (point) =>
                Math.abs(dot(point, planeNormal)) < 1e-7 &&
                dot(point, endpoints[index]) >= 0,
            )
          ) {
            capTriangles[index]++;
            expect(
              dot(normal, planeNormal) * (index === 0 ? 1 : -1),
            ).toBeGreaterThan(0);
          }
        });
        volume += dot(a, cross(b, c)) / 6;
      }
      expect(capTriangles).toEqual([profile.length - 2, profile.length - 2]);
      expect(directedEdges.size).toBe(3 * triangles.length);
      for (const edge of directedEdges) {
        const [from, to] = edge.split(":");
        expect(directedEdges.has(`${to}:${from}`)).toBe(true);
      }

      let browserVolume = 0;
      const { vertices, indices } = browser;
      const vertex = (index: number) =>
        Array.from(vertices.subarray(index * 3, index * 3 + 3)) as Vec3;
      for (let index = 0; index < indices.length; index += 3) {
        const a = vertex(indices[index]);
        const b = vertex(indices[index + 1]);
        const c = vertex(indices[index + 2]);
        browserVolume += dot(a, cross(b, c)) / 6;
      }
      expect(volume).toBeGreaterThan(0);
      expect(volume).toBeCloseTo(browserVolume, 5);
    },
    30_000,
  );

  it("rejects a partial revolve that collapses at Blender mesh precision", async () => {
    await expect(
      runBlenderModelingJob({
        version: 1,
        parts: [
          {
            id: "collapsed",
            shape: "revolve",
            color: "#ffffff",
            sweepDegrees: Number.MIN_VALUE,
            profile: [
              [1, 0],
              [2, 0],
              [2, 1],
            ],
          },
        ],
      }),
    ).rejects.toThrow(
      "Revolve sweep or profile collapses at Blender mesh precision",
    );
  }, 30_000);

  it("preserves a rotated, capped loft and a scoped profile edit through native Blender export", async () => {
    const profile: [number, number][] = [
      [-2, -1],
      [2, -1],
      [2, 1],
      [0.2, 0.15],
      [-2, 1],
    ];
    const sections: Extract<BrowserModelNode, { kind: "loft" }>["sections"] = [
      { position: [0, 0, -2], profile },
      {
        position: [0.2, 0.3, 0.1],
        rotation: [0.11, 0.23, -0.16],
        profile: profile.map(([x, y]) => [x * 0.8, y * 0.85]),
      },
      {
        position: [-0.2, 0.45, 2.4],
        rotation: [-0.19, 0.12, 0.31],
        profile: profile.map(([x, y]) => [x * 0.4, y * 0.3]),
      },
    ];
    const id = "tapered-loft";
    const companion = {
      id: "companion",
      shape: "loft",
      color: "#1133ff",
      position: [8, 0, 0],
      sections: sections.slice(0, 2),
    };
    const wasm = await Module();
    wasm.setup();
    const verify = async (
      sections: Extract<BrowserModelNode, { kind: "loft" }>["sections"],
    ) => {
      const result = await runBlenderModelingJob(
        {
          version: 1,
          parts: [{ id, shape: "loft", color: "#ca6211", sections }, companion],
        },
        { includeBlend: true },
      );
      // The runner reopens the saved file and verifies each loft mesh by ID.
      expect(Buffer.from(result.blend!.bytes.subarray(0, 7)).toString()).toBe(
        "BLENDER",
      );
      expect(result.objects[0]).toEqual({
        id,
        shape: "loft",
        vertices: 15,
        triangles: 26,
      });
      const browser = evaluateManifoldBrowserModelRecipe(
        parseBrowserModelRecipe({
          version: 1,
          revision: 0,
          output: id,
          nodes: [{ id, kind: "loft", sections }],
        }),
        wasm,
      );
      const triangles = glbTriangles(result.glb, id);
      for (const axis of [0, 1, 2] as const) {
        const coordinates = triangles.flatMap((face) =>
          face.map((point) => point[axis]),
        );
        expect(coordinates.every(Number.isFinite)).toBe(true);
        expect(Math.min(...coordinates)).toBeCloseTo(
          browser.bounds.min[axis],
          6,
        );
        expect(Math.max(...coordinates)).toBeCloseTo(
          browser.bounds.max[axis],
          6,
        );
      }
      // Cyclic rotations preserve triangle winding while allowing reindexing.
      const triangleKey = ([a, b, c]: Triangle) =>
        [`${a}:${b}:${c}`, `${b}:${c}:${a}`, `${c}:${a}:${b}`].sort()[0];
      const vertex = (index: number) =>
        Array.from(browser.vertices.subarray(index * 3, index * 3 + 3)) as Vec3;
      const expected = [];
      for (let i = 0; i < browser.indices.length; i += 3)
        expected.push(
          triangleKey([
            vertex(browser.indices[i]),
            vertex(browser.indices[i + 1]),
            vertex(browser.indices[i + 2]),
          ]),
        );
      expect(triangles.map(triangleKey).sort()).toEqual(expected.sort());
      return { result, triangles };
    };

    const baseline = await verify(sections);
    const edited = await verify(
      sections.map((section, index) =>
        index === 2
          ? {
              ...section,
              profile: section.profile.map(([x, y]) => [x * 1.5, y]),
            }
          : section,
      ),
    );
    expect(edited.triangles).not.toEqual(baseline.triangles);
    expect(glbTriangles(edited.result.glb, companion.id)).toEqual(
      glbTriangles(baseline.result.glb, companion.id),
    );
    expect(edited.result.objects[1]).toEqual(baseline.result.objects[1]);
    expect(edited.result.materialStats).toEqual(baseline.result.materialStats);
  }, 30_000);

  it("kills the isolated job when cancellation arrives during startup", async () => {
    const controller = new AbortController();
    const promise = runBlenderModelingJob(allShapes, {
      signal: controller.signal,
      onProgress: (event) => {
        if (event.stage === "modeling" && event.progress === 0)
          controller.abort();
      },
    });
    await expect(promise).rejects.toBeInstanceOf(BlenderModelingAbortError);
  }, 30_000);

  it("rejects a throwing progress callback after terminating Blender", async () => {
    await expect(
      runBlenderModelingJob(
        {
          version: 1,
          parts: [{ id: "box", shape: "box", color: "#ffffff" }],
        },
        {
          onProgress: (event) => {
            if (event.stage === "modeling" && event.progress > 0)
              throw new Error("progress callback failed");
          },
        },
      ),
    ).rejects.toThrow("progress callback failed");
  }, 30_000);
});
