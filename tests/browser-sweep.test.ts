import { describe, expect, it } from "vitest";
import Module from "manifold-3d";
import {
  browserModelRecipeSchema,
  parseBrowserModelRecipe,
} from "../src/lib/browser-modeling";
import {
  evaluateBrowserModelRecipe,
  type BrowserModelKernel,
} from "../src/lib/browser-modeling-kernel";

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
