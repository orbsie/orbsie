import { describe, expect, it, vi } from "vitest";
import Module from "manifold-3d";
import {
  browserModelRecipeSchema,
  parseBrowserModelRecipe,
  replaceBrowserModelRecipeNode,
} from "../src/lib/browser-modeling";
import { measureAssemblySolidPair } from "../src/lib/assembly-solid-kernel";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { generatedGLBBounds } from "../src/lib/generated-glb";
import {
  evaluateBrowserModelRecipe,
  type BrowserModelKernel,
} from "../src/lib/browser-modeling-kernel";
import { MAX_BROWSER_SWEEP_POLYGON_POINTS } from "../src/lib/browser-sweep-validation";
import {
  applyModelOperation,
  blankProject,
  modelCommandJSONSchemaForCapabilities,
  parseModelCommandForProcessing,
  projectSchema,
} from "../src/lib/protocol";

function manifoldKernel(wasm: Awaited<ReturnType<typeof Module>>) {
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
  } satisfies BrowserModelKernel;
}

const bentSweep = {
  id: "sweep",
  kind: "sweep",
  path: [
    [0, 0, 0],
    [0, 2, 0],
    [2, 2, 0],
  ],
  profiles: [
    [0.6, 0.3],
    [0.9, 0.5],
    [0.5, 0.8],
  ],
} as const;

const convexSection = {
  kind: "polygon",
  points: [
    [-0.25, -1],
    [0.25, 0],
    [-0.25, 1],
  ],
} as const;

const concaveSection = {
  kind: "polygon",
  points: [
    [-1, -1],
    [1, -1],
    [1, 1],
    [0.123456789, 0.25],
    [-1, 1],
  ],
} as const;

describe("editable sweep roll", () => {
  it("advertises signed per-knot degrees and rejects mismatched counts", () => {
    const schema = JSON.stringify(
      modelCommandJSONSchemaForCapabilities(false, true, true, "shared"),
    );
    expect(schema).toContain('"rollDegrees"');
    expect(schema).toContain(
      "One signed right-hand angle in degrees per path knot",
    );
    expect(schema).toContain('"examples":[[0,30,90]]');
    for (const rollDegrees of [
      [0, 30],
      [0, 30, 90, 120],
    ]) {
      const result = browserModelRecipeSchema.safeParse({
        version: 1,
        revision: 0,
        output: bentSweep.id,
        nodes: [{ ...bentSweep, rollDegrees }],
      });
      expect(result.error?.issues).toEqual([
        expect.objectContaining({ path: ["nodes", 0, "rollDegrees"] }),
      ]);
    }
  });

  it("reopens a one-node roll patch with the same other nodes and a valid manifold", async () => {
    const sweep = {
      ...bentSweep,
      path: [
        [0, 0, 0],
        [0, 0.8, 0.1],
        [0.55, 1.3, 0.3],
      ],
      profiles: [
        [0.4, 0.2],
        [0.32, 0.2],
        [0.18, 0.12],
      ],
      interpolation: { kind: "catmull-rom", samplesPerSpan: 6 },
      section: { kind: "ellipse", segments: 16 },
      widthDirection: [1, 0, 0],
      rollDegrees: [0, 15, 45],
    } as const;
    const otherNodes = [
      { id: "knob", kind: "box", size: [0.4, 0.3, 0.2] },
      {
        id: "placed-knob",
        kind: "transform",
        input: "knob",
        position: [2, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      { id: "handle", kind: "compose", inputs: [sweep.id, "placed-knob"] },
    ];
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "handle",
      nodes: [sweep, ...otherNodes],
    });
    const project = projectSchema.parse({
      ...blankProject(),
      entities: [
        {
          id: "model-1",
          label: "Rolled handle",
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
    const rollEdit = { ...sweep, rollDegrees: [0, -30, 45] };
    const command = parseModelCommandForProcessing(
      {
        type: "patch_model_recipe",
        id: "model-1",
        expectedRevision: 0,
        replacements: [rollEdit],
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
      throw new Error("Expected the saved rolled sweep recipe.");
    const updated = geometry.job.recipe;
    expect(updated).toStrictEqual({
      ...recipe,
      revision: 1,
      nodes: [rollEdit, ...otherNodes],
    });

    const wasm = await Module();
    wasm.setup();
    const kernel = manifoldKernel(wasm);
    const initial = evaluateBrowserModelRecipe(recipe, kernel);
    const revised = evaluateBrowserModelRecipe(updated, kernel);
    expect(revised.vertices).not.toEqual(initial.vertices);
    expect(revised.statistics).toEqual(initial.statistics);
    const solid = kernel.mesh(revised.vertices, revised.indices);
    try {
      expect(solid.status()).toBe("NoError");
      expect(solid.volume()).toBeGreaterThan(0);
    } finally {
      solid.delete();
    }
    const baked = bakeBrowserModelGLB(revised, { color: "#439aa1" });
    expect(generatedGLBBounds(baked)).toEqual({
      min: revised.bounds.min.map(Math.fround),
      max: revised.bounds.max.map(Math.fround),
    });
    expect(
      bakeBrowserModelGLB(evaluateBrowserModelRecipe(updated, kernel), {
        color: "#439aa1",
      }),
    ).toEqual(baked);
  });
});

describe("editable polygon sweep sections", () => {
  it("advertises the polygon section in the model tool schema", () => {
    const schema = JSON.stringify(
      modelCommandJSONSchemaForCapabilities(false, true, true, "shared"),
    );
    expect(schema).toContain('"const":"polygon"');
    expect(schema).toContain("multiplier of its section half-dimension");
    expect(schema).toContain(
      '"examples":[[[-1,-1],[1,-1],[1,1],[0,0.25],[-1,1]]]',
    );
  });

  it.each([
    ["convex", convexSection, 9, 14],
    ["concave", concaveSection, 15, 26],
  ] as const)(
    "creates and bakes a %s polygon sweep",
    async (_, section, vertices, triangles) => {
      const create = parseModelCommandForProcessing(
        {
          type: "set_geometry",
          id: "model-1",
          assetPolicy: "new-only",
          geometry: {
            kind: "generated",
            detail: "refined",
            collision: "none",
            job: {
              backend: "browser-manifold",
              recipe: {
                version: 1,
                revision: 0,
                output: bentSweep.id,
                nodes: [{ ...bentSweep, section }],
              },
            },
          },
        },
        false,
        true,
      );
      if (
        create.type !== "set_geometry" ||
        create.geometry.kind !== "generated" ||
        !("recipe" in create.geometry.job)
      )
        throw new Error("Expected a browser-manifold geometry command.");
      const recipe = create.geometry.job.recipe;
      expect(recipe.nodes[0]).toStrictEqual({ ...bentSweep, section });
      const wasm = await Module();
      wasm.setup();
      const result = evaluateBrowserModelRecipe(recipe, manifoldKernel(wasm));
      expect(result.statistics).toMatchObject({ vertices, triangles });
      const glb = bakeBrowserModelGLB(result, { color: "#439aa1" });
      expect(generatedGLBBounds(glb)).toEqual(result.bounds);
    },
  );

  it("preserves exact section points through a curve patch and supports a subsequent point edit", async () => {
    const sweep = {
      ...bentSweep,
      path: [
        [0, 0, 0],
        [0, 0.65, 0],
        [0.5, 1.4, 0],
      ],
      profiles: [
        [0.18, 0.2],
        [0.2, 0.2],
        [0.22, 0.2],
      ],
      interpolation: { kind: "catmull-rom", samplesPerSpan: 6 },
      widthDirection: [1, 0, 0],
      section: concaveSection,
    } as const;
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: sweep.id,
      nodes: [sweep],
    });
    const project = projectSchema.parse({
      ...blankProject(),
      entities: [
        {
          id: "model-1",
          label: "Polygon sweep",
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
    const curveEdit = {
      ...sweep,
      path: [
        [0, 0, 0],
        [0.1, 0.65, 0],
        [0.6, 1.5, 0],
      ],
    };
    const command = parseModelCommandForProcessing(
      {
        type: "patch_model_recipe",
        id: "model-1",
        expectedRevision: 0,
        replacements: [curveEdit],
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
      throw new Error("Expected the saved polygon sweep recipe.");
    const updated = geometry.job.recipe;
    expect(updated.revision).toBe(1);
    expect(updated.nodes[0]).toStrictEqual(curveEdit);
    const wasm = await Module();
    wasm.setup();
    const kernel = manifoldKernel(wasm);
    const result = evaluateBrowserModelRecipe(updated, kernel);
    expect(result.bounds).not.toEqual(
      evaluateBrowserModelRecipe(recipe, kernel).bounds,
    );
    expect(
      generatedGLBBounds(bakeBrowserModelGLB(result, { color: "#439aa1" })),
    ).toEqual(result.bounds);

    const points = concaveSection.points.map(([x, y], index) =>
      index === 3 ? [x, -0.125] : [x, y],
    );
    const section = { kind: "polygon", points };
    const pointEdit = parseModelCommandForProcessing(
      {
        type: "patch_model_recipe",
        id: "model-1",
        expectedRevision: 1,
        replacements: [{ ...curveEdit, section }],
      },
      false,
      true,
      reopened,
    );
    if (
      pointEdit.type !== "set_geometry" ||
      pointEdit.geometry.kind !== "generated" ||
      !("recipe" in pointEdit.geometry.job)
    )
      throw new Error("Expected a browser-manifold point edit.");
    const reshaped = pointEdit.geometry.job.recipe;
    expect(reshaped.revision).toBe(2);
    expect(reshaped.nodes[0]).toStrictEqual({ ...curveEdit, section });
    expect(evaluateBrowserModelRecipe(reshaped, kernel).vertices).not.toEqual(
      result.vertices,
    );
  });

  it("rejects a crossed ring in the recipe with the section point path", () => {
    const result = browserModelRecipeSchema.safeParse({
      version: 1,
      revision: 0,
      output: bentSweep.id,
      nodes: [
        {
          ...bentSweep,
          section: {
            kind: "polygon",
            points: [
              [-1, -1],
              [1, 1],
              [-1, 1],
              [0.5, -1],
            ],
          },
        },
      ],
    });
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({
        message: "Sweep polygon edges must not intersect.",
        path: ["nodes", 0, "section", "points"],
      }),
    );
  });

  it("rejects a valid normalized ring whose scaled end cap collapses", () => {
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: bentSweep.id,
      nodes: [
        {
          ...bentSweep,
          path: [
            [0, 0, 0],
            [0, 0, 2],
          ],
          profiles: [
            [1, 1],
            [0.000002, 1],
          ],
          section: convexSection,
        },
      ],
    });
    const kernel = manifoldKernelShapeForTypecheck();
    const mesh = vi.spyOn(kernel, "mesh");
    expect(() => evaluateBrowserModelRecipe(recipe, kernel)).toThrow(
      "Browser mesh is invalid.",
    );
    expect(mesh).not.toHaveBeenCalled();
  });

  it("includes polygon ring vertices and triangles in the aggregate mesh budgets", () => {
    const points = Array.from(
      { length: MAX_BROWSER_SWEEP_POLYGON_POINTS },
      (_, index) => {
        const angle = (index * 2 * Math.PI) / MAX_BROWSER_SWEEP_POLYGON_POINTS;
        return [Math.cos(angle), Math.sin(angle)];
      },
    );
    const path = Array.from({ length: 63 }, (_, index) => [0, 0, index]);
    const nodes = Array.from({ length: 6 }, (_, index) => ({
      ...bentSweep,
      id: `sweep-${index}`,
      path,
      profiles: path.map(() => [0.2, 0.2]),
      section: { kind: "polygon", points },
    }));
    const result = browserModelRecipeSchema.safeParse({
      version: 1,
      revision: 0,
      output: "group",
      nodes: [
        ...nodes,
        { id: "group", kind: "compose", inputs: nodes.map(({ id }) => id) },
      ],
    });
    expect(result.error?.issues.map(({ message }) => message)).toEqual([
      "Browser recipe mesh vertices exceed 8192.",
      "Browser recipe mesh triangles exceed 16384.",
    ]);
  });
});

describe("browser variable-profile sweep", () => {
  it("accepts bounded ordered width/depth tuples and rejects malformed profiles", () => {
    expect(
      browserModelRecipeSchema.safeParse({
        version: 1,
        revision: 0,
        output: "sweep",
        nodes: [bentSweep],
      }).success,
    ).toBe(true);
    expect(
      browserModelRecipeSchema.safeParse({
        version: 1,
        revision: 0,
        output: "sweep",
        nodes: [
          {
            ...bentSweep,
            profiles: [
              [0.6, 0.3, 0.1],
              [0.9, 0.5],
              [0.5, 0.8],
            ],
          },
        ],
      }).success,
    ).toBe(false);
    expect(() =>
      parseBrowserModelRecipe({
        version: 1,
        revision: 0,
        output: "sweep",
        nodes: [{ ...bentSweep, profiles: [[0.6, 0.3]] }],
      }),
    ).toThrow(/same number of sections/);
  });

  it("builds a closed, repeatable bent solid with independently varying section dimensions", async () => {
    const wasm = await Module();
    wasm.setup();
    const kernel = manifoldKernel(wasm);
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "sweep",
      nodes: [bentSweep],
    });
    const first = evaluateBrowserModelRecipe(recipe, kernel);
    const repeat = evaluateBrowserModelRecipe(recipe, kernel);

    expect(first.statistics.vertices).toBe(12);
    expect(first.statistics.triangles).toBe(20);
    expect(first.bounds.min[0]).toBeLessThan(-0.29);
    expect(first.bounds.min[1]).toBeCloseTo(0, 5);
    expect(first.bounds.max[0]).toBeCloseTo(2, 5);
    expect(first.bounds.max[1]).toBeGreaterThan(2.24);
    expect(first.bounds.max[2] - first.bounds.min[2]).toBeGreaterThan(0.7);
    expect(first.bounds.max[0] - first.bounds.min[0]).toBeGreaterThan(2.29);
    expect(first.indices).toEqual(repeat.indices);
    expect(first.vertices).toEqual(repeat.vertices);
  });

  it("bakes an editable spline sweep and measures deliberate clearance after a section edit", async () => {
    const wasm = await Module();
    wasm.setup();
    const kernel = manifoldKernel(wasm);
    const sweep = {
      ...bentSweep,
      path: [
        [0, 0, 0],
        [0, 0.65, 0],
        [0.5, 1.4, 0],
      ],
      profiles: [
        [0.18, 0.2],
        [0.2, 0.2],
        [0.22, 0.2],
      ],
      interpolation: { kind: "catmull-rom", samplesPerSpan: 6 },
      section: { kind: "ellipse", segments: 16 },
      widthDirection: [1, 0, 0],
    } as const;
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: sweep.id,
      nodes: [sweep],
    });
    const plate = evaluateBrowserModelRecipe(
      parseBrowserModelRecipe({
        version: 1,
        revision: 0,
        output: "plate",
        nodes: [
          { id: "slab", kind: "box", size: [2, 2, 0.05] },
          {
            id: "plate",
            kind: "transform",
            input: "slab",
            position: [0.25, 0.65, 0.16],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          },
        ],
      }),
      kernel,
    );
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const initial = evaluateBrowserModelRecipe(recipe, kernel);
    const edited = replaceBrowserModelRecipeNode(
      recipe,
      sweep.id,
      {
        ...sweep,
        profiles: [
          [0.18, 0.2],
          [0.2, 0.24],
          [0.22, 0.2],
        ],
      },
      0,
    );
    const reopened = parseBrowserModelRecipe(
      JSON.parse(JSON.stringify(edited)),
    );
    const result = evaluateBrowserModelRecipe(reopened, kernel);
    const clearanceFromPlate = (part: typeof initial) =>
      measureAssemblySolidPair(
        wasm,
        { positions: part.vertices, indices: part.indices, matrix },
        { positions: plate.vertices, indices: plate.indices, matrix },
      );
    expect(edited.revision).toBe(1);
    expect(reopened.nodes[0]).toMatchObject({
      id: sweep.id,
      interpolation: sweep.interpolation,
      section: sweep.section,
      widthDirection: sweep.widthDirection,
    });
    expect(initial.statistics.vertices).toBe(208);
    expect(clearanceFromPlate(initial)).toMatchObject({
      status: "separated",
      gapMeters: expect.closeTo(0.035, 5),
    });
    expect(clearanceFromPlate(result)).toMatchObject({
      status: "separated",
      gapMeters: expect.closeTo(0.015, 5),
    });
    expect(
      generatedGLBBounds(bakeBrowserModelGLB(result, { color: "#439aa1" })),
    ).toEqual(result.bounds);
  });

  it("rejects invalid sections and more than 63 baked rings before mesh evaluation", () => {
    const recipe = (node: unknown) => ({
      version: 1,
      revision: 0,
      output: bentSweep.id,
      nodes: [node],
    });
    const oversizedPath = Array.from({ length: 9 }, (_, index) => [
      0,
      index,
      0,
    ]);
    expect(() =>
      parseBrowserModelRecipe(
        recipe({
          ...bentSweep,
          path: oversizedPath,
          profiles: oversizedPath.map(() => [0.5, 0.5]),
          interpolation: { kind: "catmull-rom", samplesPerSpan: 8 },
        }),
      ),
    ).toThrow(/exceeds 63 section rings/);
    expect(
      browserModelRecipeSchema.safeParse(
        recipe({ ...bentSweep, section: { kind: "ellipse", segments: 10 } }),
      ).success,
    ).toBe(false);
    expect(
      browserModelRecipeSchema.safeParse(
        recipe({
          ...bentSweep,
          section: {
            kind: "rounded-rectangle",
            cornerFraction: 1,
            segmentsPerCorner: 3,
          },
        }),
      ).success,
    ).toBe(false);
  });

  it("reports how to reduce a thin spline that exhausts the mesh validation budget", () => {
    const path = Array.from({ length: 32 }, (_, index) => [0, index * 0.5, 0]);
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: bentSweep.id,
      nodes: [
        {
          ...bentSweep,
          path,
          profiles: path.map(() => [0.2, 0.3]),
          interpolation: { kind: "catmull-rom", samplesPerSpan: 2 },
          section: { kind: "ellipse", segments: 32 },
        },
      ],
    });
    expect(() =>
      evaluateBrowserModelRecipe(recipe, manifoldKernelShapeForTypecheck()),
    ).toThrow(/Reduce its path samples or section segments/);
  });

  it("bakes consistent-wall shells and rounded end bevels from editable profiles", async () => {
    const wasm = await Module();
    wasm.setup();
    const kernel = manifoldKernel(wasm);
    const profile = [
      [-1, -0.5],
      [1, -0.5],
      [1, 0.5],
      [-1, 0.5],
    ];
    const evaluate = (node: Record<string, unknown>) =>
      evaluateBrowserModelRecipe(
        parseBrowserModelRecipe({
          version: 1,
          revision: 0,
          output: "part",
          nodes: [{ id: "part", profile, depth: 1, ...node }],
        }),
        kernel,
      );
    const shell = evaluate({ kind: "shell", wall: 0.1, floor: 0.2 });
    expect(shell.bounds).toEqual({ min: [-1, -0.5, -0.5], max: [1, 0.5, 0.5] });
    expect(Array.from(shell.vertices)).toContain(Math.fround(0.9));
    expect(Array.from(shell.vertices)).toContain(Math.fround(-0.3));
    const chamfer = evaluate({ kind: "bevel", radius: 0.12 });
    const rounded = evaluate({ kind: "bevel", radius: 0.12, segments: 4 });
    expect(rounded.bounds).toEqual(shell.bounds);
    expect(rounded.statistics.triangles).toBeGreaterThan(
      chamfer.statistics.triangles,
    );
    expect(() => evaluate({ kind: "shell", wall: 0.6, floor: 0.2 })).toThrow(
      /collapses/,
    );
    expect(() => evaluate({ kind: "bevel", radius: 0.51 })).toThrow(
      /less than half/,
    );
  });

  it("works as a transformed Boolean operand", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "placed-cut",
      nodes: [
        {
          id: "beam",
          kind: "sweep",
          path: [
            [0, -1, 0],
            [0, 1, 0],
          ],
          profiles: [
            [0.8, 0.6],
            [0.8, 0.6],
          ],
        },
        {
          id: "cutter",
          kind: "sphere",
          radius: 0.2,
          segments: 16,
        },
        {
          id: "cut",
          kind: "boolean",
          operation: "subtract",
          operands: ["beam", "cutter"],
        },
        {
          id: "placed-cut",
          kind: "transform",
          input: "cut",
          position: [1, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
    });
    const result = evaluateBrowserModelRecipe(recipe, manifoldKernel(wasm));
    expect(result.statistics.triangles).toBeGreaterThan(12);
    expect(result.bounds.min[0]).toBeCloseTo(0.6, 5);
    expect(result.bounds.max[0]).toBeCloseTo(1.4, 5);
  });

  it("rejects reversing paths and a graph over the aggregate mesh budget", () => {
    const reversing = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "sweep",
      nodes: [
        {
          id: "sweep",
          kind: "sweep",
          path: [
            [0, 0, 0],
            [0, 1, 0],
            [0.00001, 0, 0],
          ],
          profiles: [
            [0.2, 0.2],
            [0.2, 0.2],
            [0.2, 0.2],
          ],
        },
      ],
    });
    expect(() =>
      evaluateBrowserModelRecipe(reversing, manifoldKernelShapeForTypecheck()),
    ).toThrow(/Browser mesh is invalid/);

    const longPath = Array.from({ length: 63 }, (_, index) => [
      0,
      index - 31,
      0,
    ]);
    const nodes: unknown[] = Array.from({ length: 33 }, (_, index) => ({
      id: `sweep-${index}`,
      kind: "sweep",
      path: longPath,
      profiles: longPath.map(() => [0.1, 0.1]),
    }));
    nodes.push({
      id: "group-a",
      kind: "compose",
      inputs: Array.from({ length: 32 }, (_, index) => `sweep-${index}`),
    });
    nodes.push({
      id: "output",
      kind: "compose",
      inputs: ["group-a", "sweep-32"],
    });
    expect(
      browserModelRecipeSchema.safeParse({
        version: 1,
        revision: 0,
        output: "output",
        nodes,
      }).success,
    ).toBe(false);
  });
});

function manifoldKernelShapeForTypecheck(): BrowserModelKernel {
  const unavailable = () => {
    throw new Error("primitive backend should not be reached");
  };
  return {
    cube: unavailable,
    sphere: unavailable,
    cylinder: unavailable,
    extrude: unavailable,
    revolve: unavailable,
    compose: unavailable,
    mesh: unavailable,
  };
}
