import { createHash } from "node:crypto";
import Module from "manifold-3d";
import { expect, it } from "vitest";
import {
  browserModelRecipeSchema,
  parseBrowserModelRecipe,
  type BrowserModelRecipe,
} from "../src/lib/browser-modeling";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import {
  applyModelOperation,
  blankProject,
  modelCommandJSONSchemaForCapabilities,
  parseModelCommandForProcessing,
  projectSchema,
} from "../src/lib/protocol";
import {
  decodeStrictSceneCommand,
  strictSceneCommandJSONSchemaForCapabilities,
} from "../src/lib/server/strict-scene-schema";

const bevel = {
  id: "rim",
  kind: "bevel",
  profile: [
    [-1, -0.5],
    [1, -0.5],
    [1, 0.5],
    [-1, 0.5],
  ],
  depth: 1,
  radius: 0.125,
  segments: 3,
} as const;

function bevelRecipe(node: object = bevel) {
  return { version: 1, revision: 0, output: bevel.id, nodes: [node] };
}

function bake(
  recipe: BrowserModelRecipe,
  wasm: Awaited<ReturnType<typeof Module>>,
) {
  return bakeBrowserModelGLB(evaluateManifoldBrowserModelRecipe(recipe, wasm), {
    color: "#439aa1",
  });
}

type Point = [number, number, number];
type Face = [Point, Point, Point];

function bakedFaces(bytes: Uint8Array): Face[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonSize = view.getUint32(12, true);
  const document = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + jsonSize)),
  );
  const primitive = document.meshes[0].primitives[0];
  const position = document.accessors[primitive.attributes.POSITION];
  const index = document.accessors[primitive.indices];
  const binaryStart = bytes.byteOffset + 20 + jsonSize + 8;
  const vertices = new Float32Array(
    bytes.buffer,
    binaryStart + document.bufferViews[position.bufferView].byteOffset,
    position.count * 3,
  );
  const indices = new Uint32Array(
    bytes.buffer,
    binaryStart + document.bufferViews[index.bufferView].byteOffset,
    index.count,
  );
  const point = (corner: number): Point => {
    const offset = 3 * indices[corner];
    return [vertices[offset], vertices[offset + 1], vertices[offset + 2]];
  };
  return Array.from({ length: indices.length / 3 }, (_, face) => {
    const corner = 3 * face;
    return [point(corner), point(corner + 1), point(corner + 2)];
  });
}

function capCorners(faces: Face[], z: number) {
  return [
    ...new Set(
      faces
        .filter((face) => face.every((point) => point[2] === z && point[0] < 2))
        .flat()
        .map(([x, y]) => `${x},${y}`),
    ),
  ].sort();
}

function rectangle(left: number, right: number, bottom: number, top: number) {
  return [
    `${left},${bottom}`,
    `${left},${top}`,
    `${right},${bottom}`,
    `${right},${top}`,
  ].sort();
}

it("keeps the exact legacy two-rim bevel bake and wire shape", async () => {
  const recipe = parseBrowserModelRecipe(bevelRecipe());
  expect(recipe).toStrictEqual(bevelRecipe());
  const wasm = await Module();
  wasm.setup();
  const legacy = bake(recipe, wasm);
  expect(createHash("sha256").update(legacy).digest("hex")).toBe(
    "1e900b42ef5c1379983a4115d6bb7789d2d503aa732db372fa0879cfb879e096",
  );
  const explicit = parseBrowserModelRecipe(
    bevelRecipe({
      ...bevel,
      selection: { negativeZ: "all", positiveZ: "all" },
    }),
  );
  expect(bake(explicit, wasm)).toEqual(legacy);
});

it("bakes either rounded rim independently and leaves the opposite cap flush", async () => {
  const wasm = await Module();
  wasm.setup();
  for (const [selected, z] of [
    ["negativeZ", -0.5],
    ["positiveZ", 0.5],
  ] as const) {
    const recipe = parseBrowserModelRecipe(
      bevelRecipe({ ...bevel, selection: { [selected]: "all" } }),
    );
    const mesh = evaluateManifoldBrowserModelRecipe(recipe, wasm);
    expect(mesh.statistics).toMatchObject({ vertices: 20, triangles: 36 });
    const faces = bakedFaces(bakeBrowserModelGLB(mesh, { color: "#439aa1" }));
    expect(capCorners(faces, z)).toEqual(
      rectangle(-0.875, 0.875, -0.375, 0.375),
    );
    expect(capCorners(faces, -z)).toEqual(rectangle(-1, 1, -0.5, 0.5));
  }
});

it("uses original edge indices in either winding, including the closing edge", async () => {
  const wasm = await Module();
  wasm.setup();
  for (const [profile, edges] of [
    [bevel.profile, [0, 3]],
    [bevel.profile.toReversed(), [2, 3]],
  ] as const) {
    const recipe = parseBrowserModelRecipe(
      bevelRecipe({ ...bevel, profile, selection: { positiveZ: edges } }),
    );
    const faces = bakedFaces(bake(recipe, wasm));
    expect(capCorners(faces, 0.5)).toEqual(rectangle(-0.875, 1, -0.375, 0.5));
    expect(capCorners(faces, -0.5)).toEqual(rectangle(-1, 1, -0.5, 0.5));
    // Positive-rim faces remain flush on the unselected top and right planes.
    for (const onSide of [(p: Point) => p[0] === 1, (p: Point) => p[1] === 0.5])
      expect(
        faces.some(
          (face) => face.every(onSide) && face.some((p) => p[2] === 0.5),
        ),
      ).toBe(true);
  }
});

it("offsets a slanted edge by the bevel radius measured perpendicular to it", async () => {
  const wasm = await Module();
  wasm.setup();
  const recipe = parseBrowserModelRecipe(
    bevelRecipe({
      ...bevel,
      profile: [
        [-1, -0.5],
        [1, -0.5],
        [1.5, 0.5],
        [-0.5, 0.5],
      ],
      selection: { positiveZ: [1] },
    }),
  );
  const cap = bakedFaces(bake(recipe, wasm))
    .filter((face) => face.every((point) => point[2] === 0.5))
    .flat();
  expect(cap).toHaveLength(6);
  const projections = cap.map(([x, y]) => x - y / 2);
  expect(Math.min(...projections)).toBe(-0.75);
  expect(Math.max(...projections)).toBeCloseTo(
    1.25 - bevel.radius * Math.hypot(1, 0.5),
    6,
  );
});

it("exposes rim selection in the model schema and decodes strict new and legacy commands", () => {
  const schema = JSON.stringify(
    modelCommandJSONSchemaForCapabilities(false, true, true, "shared"),
  );
  expect(schema).toContain("unique zero-based profile edge indices");
  expect(schema).toContain(
    '"examples":[{"positiveZ":"all"},{"negativeZ":[0,2]}]',
  );
  expect(
    JSON.stringify(
      strictSceneCommandJSONSchemaForCapabilities(false, true, true),
    ),
  ).toContain('"positiveZ"');

  const command = {
    type: "set_geometry",
    id: "model-1",
    geometry: {
      kind: "generated",
      collision: "none",
      detail: "refined",
      job: { backend: "browser-manifold", recipe: bevelRecipe() },
    },
  };
  const strict = {
    ...command,
    assetPolicy: { present: false },
    geometry: { ...command.geometry, tint: { present: false } },
  };
  expect(decodeStrictSceneCommand(strict, false, true, true)).toEqual(command);

  const selection = { positiveZ: [0, 3] };
  const node = { ...bevel, selection };
  const strictNode = {
    ...bevel,
    selection: {
      present: true,
      value: {
        negativeZ: { present: false },
        positiveZ: { present: true, value: selection.positiveZ },
      },
    },
  };
  expect(
    decodeStrictSceneCommand(
      {
        ...strict,
        geometry: {
          ...strict.geometry,
          job: { ...command.geometry.job, recipe: bevelRecipe(strictNode) },
        },
      },
      false,
      true,
      true,
    ),
  ).toEqual({
    ...command,
    geometry: {
      ...command.geometry,
      job: { ...command.geometry.job, recipe: bevelRecipe(node) },
    },
  });
  const patch = {
    type: "patch_model_recipe",
    id: command.id,
    expectedRevision: 0,
    replacements: [node],
  };
  expect(
    decodeStrictSceneCommand(
      { ...patch, replacements: [strictNode] },
      false,
      true,
      true,
    ),
  ).toEqual(patch);
  expect(
    decodeStrictSceneCommand(
      { ...patch, replacements: [bevel] },
      false,
      true,
      true,
    ),
  ).toEqual({ ...patch, replacements: [bevel] });
});

it("reopens a compact bevel edit with the other rim and neighboring solid intact", async () => {
  const initial = { ...bevel, selection: { negativeZ: [0], positiveZ: "all" } };
  const otherNodes = [
    { id: "block", kind: "box", size: [0.5, 0.5, 0.5] },
    {
      id: "placed-block",
      kind: "transform",
      input: "block",
      position: [3, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    },
    { id: "assembly", kind: "compose", inputs: [bevel.id, "placed-block"] },
  ];
  const recipe = parseBrowserModelRecipe({
    ...bevelRecipe(initial),
    output: "assembly",
    nodes: [initial, ...otherNodes],
  });
  const project = projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: "model-1",
        label: "Beveled enclosure",
        position: [0, 0, 0],
        color: "#439aa1",
        stage: "ready",
        geometry: {
          kind: "generated",
          collision: "none",
          detail: "refined",
          job: { backend: "browser-manifold", recipe },
        },
      },
    ],
  });
  const replacement = {
    ...initial,
    selection: { ...initial.selection, negativeZ: [0, 3] },
  };
  const command = parseModelCommandForProcessing(
    {
      type: "patch_model_recipe",
      id: "model-1",
      expectedRevision: 0,
      replacements: [replacement],
    },
    false,
    true,
    project,
  );
  const { project: edited } = applyModelOperation(
    project,
    {
      version: 1,
      projectId: project.id,
      runId: "run-1",
      operationId: "op-1",
      sequence: 1,
      baseRevision: project.revision,
      command,
    },
    { runId: "run-1", sequence: 0, seen: new Set() },
  );
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(edited)));
  const geometry = reopened.entities[0].geometry;
  if (geometry?.kind !== "generated" || !("recipe" in geometry.job))
    throw new Error("Expected the saved browser bevel recipe.");
  expect(geometry.job.recipe).toStrictEqual({
    ...recipe,
    revision: 1,
    nodes: [replacement, ...otherNodes],
  });

  const wasm = await Module();
  wasm.setup();
  const before = bakedFaces(bake(recipe, wasm));
  const after = bakedFaces(bake(geometry.job.recipe, wasm));
  expect(capCorners(before, -0.5)).toEqual(rectangle(-1, 1, -0.375, 0.5));
  expect(capCorners(after, -0.5)).toEqual(rectangle(-0.875, 1, -0.375, 0.5));
  expect(capCorners(after, 0.5)).toEqual(capCorners(before, 0.5));
  const faceSignatures = (faces: Face[], include: (point: Point) => boolean) =>
    faces
      .filter((face) => face.every(include))
      .map((face) =>
        face
          .map((point) => point.join(","))
          .sort()
          .join(";"),
      )
      .sort();
  const neighboringFaces = (faces: Face[]) =>
    faceSignatures(faces, ([x]) => x > 2);
  const positiveRimFaces = (faces: Face[]) =>
    faceSignatures(faces, ([x, , z]) => x < 2 && z >= 0.375);
  expect(positiveRimFaces(before)).toHaveLength(26);
  expect(positiveRimFaces(after)).toEqual(positiveRimFaces(before));
  expect(neighboringFaces(before)).toHaveLength(12);
  expect(neighboringFaces(after)).toEqual(neighboringFaces(before));
});

it("rejects malformed selections, collapsed insets, and over-budget recipes", async () => {
  for (const selection of [
    {},
    { positiveZ: [] },
    { negativeZ: [0, 0] },
    { negativeZ: [4] },
    { positiveZ: [-1] },
    { positiveZ: [0.5] },
    { positiveZ: "all", side: [1] },
  ])
    expect(
      browserModelRecipeSchema.safeParse(bevelRecipe({ ...bevel, selection }))
        .success,
    ).toBe(false);

  const profile = bevel.profile.map(([x, y]) => [x, y / 10]);
  const collapsed = parseBrowserModelRecipe(
    bevelRecipe({ ...bevel, profile, selection: { positiveZ: [0] } }),
  );
  const wasm = await Module();
  wasm.setup();
  expect(() => bake(collapsed, wasm)).toThrow(/collapses the profile/);

  const manyBevels = (selection?: object) => {
    const profile = Array.from({ length: 32 }, (_, index) => {
      const angle = (index * Math.PI) / 16;
      return [Math.cos(angle), Math.sin(angle)];
    });
    const nodes = Array.from({ length: 20 }, (_, index) => ({
      ...bevel,
      id: `rim-${index}`,
      profile,
      segments: 6,
      ...(selection && { selection }),
    }));
    return {
      version: 1,
      revision: 0,
      output: "assembly",
      nodes: [
        ...nodes,
        { id: "assembly", kind: "compose", inputs: nodes.map(({ id }) => id) },
      ],
    };
  };
  expect(
    browserModelRecipeSchema.safeParse(manyBevels()).error?.issues,
  ).toEqual([
    expect.objectContaining({
      message: expect.stringMatching(/mesh vertices exceed/),
    }),
    expect.objectContaining({
      message: expect.stringMatching(/mesh triangles exceed/),
    }),
  ]);
  expect(
    browserModelRecipeSchema.safeParse(manyBevels({ positiveZ: "all" }))
      .success,
  ).toBe(true);
});
