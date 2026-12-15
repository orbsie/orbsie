import { describe, expect, it } from "vitest";
import Module from "manifold-3d";
import {
  browserModelRecipeSchema,
  parseBrowserModelRecipe,
  replaceBrowserModelRecipeNode,
} from "../src/lib/browser-modeling";
import {
  evaluateBrowserModelRecipe,
  type BrowserModelKernel,
  type BrowserModelKernelBounds,
  type BrowserModelKernelManifold,
} from "../src/lib/browser-modeling-kernel";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { validateGeneratedGLB } from "../src/lib/generated-glb";

function manifoldKernel(wasm: Awaited<ReturnType<typeof Module>>) {
  return {
    cube: (size: readonly [number, number, number], center: boolean) =>
      wasm.Manifold.cube(size, center),
    sphere: (radius: number, segments: number) =>
      wasm.Manifold.sphere(radius, segments),
    cylinder: (
      depth: number,
      radiusLow: number,
      radiusHigh: number,
      segments: number,
      center: boolean,
    ) => wasm.Manifold.cylinder(depth, radiusLow, radiusHigh, segments, center),
    extrude: (profile: [number, number][], depth: number) =>
      wasm.Manifold.extrude(profile, depth),
    revolve: (profile: [number, number][], segments: number, degrees: number) =>
      wasm.Manifold.revolve(profile, segments, degrees),
    compose: (manifolds: ReturnType<typeof wasm.Manifold.cube>[]) =>
      wasm.Manifold.compose(manifolds),
    union: (manifolds: ReturnType<typeof wasm.Manifold.cube>[]) =>
      wasm.Manifold.union(manifolds),
    mesh: (vertices: Float32Array, triangles: Uint32Array) =>
      wasm.Manifold.ofMesh(
        new wasm.Mesh({
          numProp: 3,
          vertProperties: vertices,
          triVerts: triangles,
        }),
      ),
  } satisfies BrowserModelKernel;
}

function meshVolume(vertices: Float32Array, indices: Uint32Array) {
  let volume = 0;
  for (let index = 0; index < indices.length; index += 3) {
    const [a, b, c] = [
      indices[index],
      indices[index + 1],
      indices[index + 2],
    ].map((vertex) => vertex * 3);
    volume +=
      (vertices[a] *
        (vertices[b + 1] * vertices[c + 2] -
          vertices[b + 2] * vertices[c + 1]) +
        vertices[a + 1] *
          (vertices[b + 2] * vertices[c] - vertices[b] * vertices[c + 2]) +
        vertices[a + 2] *
          (vertices[b] * vertices[c + 1] - vertices[b + 1] * vertices[c])) /
      6;
  }
  return volume;
}

/** Count shells joined by shared vertex indices. */
function connectedComponents(indices: Uint32Array) {
  const parent = new Map<number, number>();
  const find = (vertex: number): number => {
    let root = vertex;
    while (parent.has(root) && parent.get(root) !== root)
      root = parent.get(root)!;
    parent.set(vertex, root);
    return root;
  };
  for (const vertex of indices)
    if (!parent.has(vertex)) parent.set(vertex, vertex);
  for (let index = 0; index < indices.length; index += 3) {
    const root = find(indices[index]);
    parent.set(find(indices[index + 1]), root);
    parent.set(find(indices[index + 2]), root);
  }
  return new Set([...parent.keys()].map(find)).size;
}

function boxRecipe(output: string, nodes: Record<string, unknown>[]) {
  return parseBrowserModelRecipe({
    version: 1,
    revision: 0,
    output,
    nodes,
  });
}

describe("browser modeling radial arrays", () => {
  const part = { id: "part", kind: "box", size: [1, 0.4, 0.2] };
  const source = {
    id: "source",
    kind: "transform",
    input: "part",
    position: [7, 2, 3],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
  const radial = {
    id: "arc",
    kind: "radial-array",
    input: "source",
    center: [1, 2, 3],
    axis: "z",
    count: 3,
    sweepDegrees: 90,
    orientation: "fixed",
  };
  const build = (changes = {}, sourceChanges = {}) =>
    boxRecipe("arc", [
      part,
      { ...source, ...sourceChanges },
      { ...radial, ...changes },
    ]);

  it("replicates the authored source along a partial arc through its endpoint", async () => {
    const wasm = await Module();
    wasm.setup();
    const result = evaluateBrowserModelRecipe(build(), manifoldKernel(wasm));
    expect(result.statistics.triangles).toBe(36);
    expect(result.bounds.min).toEqual([0.5, 1.8, 2.9]);
    expect(result.bounds.max).toEqual([7.5, 8.2, 3.1]);
    expect(result.vertices).toContain(Math.fround(1 + 6 / Math.sqrt(2) - 0.5));
  });

  it("changes the sweep direction through a targeted patch and keeps the part and starting transform", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = build();
    const replacement = { ...radial, sweepDegrees: -90 };
    const changed = replaceBrowserModelRecipeNode(
      recipe,
      "arc",
      replacement,
      0,
    );
    expect(changed).toEqual({
      ...recipe,
      revision: 1,
      nodes: [part, source, replacement],
    });
    expect(recipe.nodes[2]).toEqual(radial);
    const result = evaluateBrowserModelRecipe(changed, manifoldKernel(wasm));
    expect(result.statistics.triangles).toBe(36);
    expect(result.bounds.min).toEqual([0.5, -4.2, 2.9]);
    expect(result.bounds.max).toEqual([7.5, 2.2, 3.1]);
  });

  it.each([
    ["x", [7, 8, 3], [6.5, 1.8, 2.9], [7.5, 8.2, 9.1]],
    ["y", [7, 2, 3], [0.5, 1.8, -3.1], [7.5, 2.2, 3.1]],
  ])(
    "orbits right-handed about the %s axis",
    async (axis, position, min, max) => {
      const wasm = await Module();
      wasm.setup();
      const result = evaluateBrowserModelRecipe(
        build({ axis, count: 2 }, { position }),
        manifoldKernel(wasm),
      );
      expect(result.bounds.min).toEqual(
        min.map((value) => expect.closeTo(value, 8)),
      );
      expect(result.bounds.max).toEqual(
        max.map((value) => expect.closeTo(value, 8)),
      );
    },
  );

  it("keeps the first copy exact and can turn an asymmetric source with the arc", async () => {
    const wasm = await Module();
    wasm.setup();
    const kernel = manifoldKernel(wasm);
    const placed = {
      ...source,
      rotation: [0, 0, Math.PI / 2],
      scale: [2, 1, 1],
    };
    const paint = {
      id: "paint",
      kind: "material",
      input: "source",
      color: "#ff3311",
    };
    const authored = evaluateBrowserModelRecipe(
      boxRecipe("paint", [part, placed, paint]),
      kernel,
    );
    for (const orientation of ["fixed", "rotate-with-array"]) {
      const result = evaluateBrowserModelRecipe(
        boxRecipe("arc", [
          part,
          placed,
          paint,
          { ...radial, input: "paint", count: 2, orientation },
        ]),
        kernel,
      );
      const vertices = [];
      const endpointX = [];
      for (let index = 0; index < result.vertices.length; index += 3) {
        const vertex = result.vertices.slice(index, index + 3);
        if (vertex[0] > 5) vertices.push(vertex.join(","));
        else endpointX.push(vertex[0]);
      }
      const originalVertices = [];
      for (let index = 0; index < authored.vertices.length; index += 3)
        originalVertices.push(
          authored.vertices.slice(index, index + 3).join(","),
        );
      expect(vertices.sort()).toEqual(originalVertices.sort());
      const endpointWidth = orientation === "fixed" ? 0.4 : 2;
      expect(Math.min(...endpointX)).toBeCloseTo(1 - endpointWidth / 2);
      expect(Math.max(...endpointX)).toBeCloseTo(1 + endpointWidth / 2);
      expect(result.materialSpans).toEqual([
        {
          material: authored.materialSpans?.[0].material,
          startIndex: 0,
          indexCount: 72,
        },
      ]);
      expect(result.materialSpans?.[0].material?.id).toBe("paint");
    }
  });

  it.each([360, -360])(
    "places four distinct copies on a %s-degree ring",
    async (sweepDegrees) => {
      const wasm = await Module();
      wasm.setup();
      const result = evaluateBrowserModelRecipe(
        build({ count: 4, sweepDegrees }),
        manifoldKernel(wasm),
      );
      expect(result.statistics.triangles).toBe(48);
      expect(result.bounds.min).toEqual([-5.5, -4.2, 2.9]);
      expect(result.bounds.max).toEqual([7.5, 8.2, 3.1]);
    },
  );

  it("repeats a separated group with its original material assignments", async () => {
    const wasm = await Module();
    wasm.setup();
    const result = evaluateBrowserModelRecipe(
      boxRecipe("arc", [
        part,
        { id: "paint", kind: "material", input: "part", color: "#ff3311" },
        { ...source, id: "bare", position: [0, 0, 1] },
        { id: "group", kind: "compose", inputs: ["paint", "bare"] },
        { ...source, input: "group" },
        { ...radial, orientation: "rotate-with-array" },
      ]),
      manifoldKernel(wasm),
    );
    expect(result.statistics.triangles).toBe(72);
    const paintedIndices = result.materialSpans?.reduce(
      (count, span) =>
        count + (span.material?.id === "paint" ? span.indexCount : 0),
      0,
    );
    expect(paintedIndices).toBe(108);
    expect(result.bounds.max[2]).toBeCloseTo(4.1);
  });

  it("rejects invalid fields and expanded leaf counts", () => {
    for (const changes of [
      { count: 1 },
      { count: 2.5 },
      { count: 33 },
      { sweepDegrees: -0 },
      { sweepDegrees: 360.1 },
      { sweepDegrees: -360.1 },
      { sweepDegrees: Number.NaN },
      { sweepDegrees: Number.POSITIVE_INFINITY },
      { center: [0, 0, 101] },
      { axis: "w" },
      { orientation: "heading" },
    ])
      expect(() => build(changes)).toThrow();
    expect(() => build({ input: "missing" })).toThrow(
      /reference does not exist/,
    );
    expect(() =>
      boxRecipe("outer", [
        part,
        source,
        { ...radial, count: 8 },
        { ...source, id: "outer-source", input: "arc" },
        { ...radial, id: "outer", input: "outer-source", count: 9 },
      ]),
    ).toThrow(/geometry leaves/);
  });

  it("rejects unpositioned and on-axis sources and out-of-bounds placements, and heals touching or overlapping copies", async () => {
    const wasm = await Module();
    wasm.setup();
    const kernel = manifoldKernel(wasm);
    expect(() =>
      evaluateBrowserModelRecipe(
        boxRecipe("arc", [part, { ...radial, input: "part" }]),
        kernel,
      ),
    ).toThrow(/outer source transform/);
    expect(() =>
      evaluateBrowserModelRecipe(build({}, { position: [1, 2, 12] }), kernel),
    ).toThrow(/off the pivot axis/);
    // Touching (6.5) and overlapping (6.75) half-turn copies merge into one
    // solid with a warning instead of failing the whole build.
    for (const [center, volume] of [
      [[6.5, 2, 3], 0.16],
      [[6.75, 2, 3], 0.12],
    ] as const) {
      const healed = evaluateBrowserModelRecipe(
        build({ center, sweepDegrees: 180, count: 2 }),
        kernel,
      );
      expect(meshVolume(healed.vertices, healed.indices)).toBeCloseTo(
        volume,
        6,
      );
      expect(healed.warnings).toEqual([
        expect.stringMatching(
          /^node arc: merged touching or overlapping copy 1, copy 2 into one solid with union/,
        ),
      ]);
    }
    expect(() =>
      evaluateBrowserModelRecipe(
        build(
          { center: [10, 2, 3], sweepDegrees: 180, count: 2 },
          { position: [-99, 2, 3] },
        ),
        kernel,
      ),
    ).toThrow(/model-space coordinate budget/);
  });
});

describe("browser modeling composition nodes", () => {
  it("composes separated solids and preserves disconnected output geometry", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = boxRecipe("group", [
      { id: "a", kind: "box", size: [1, 1, 1] },
      { id: "b", kind: "box", size: [1, 1, 1] },
      {
        id: "placed",
        kind: "transform",
        input: "b",
        position: [2, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: "group",
        kind: "compose",
        inputs: ["a", "placed"],
      },
    ]);
    const result = evaluateBrowserModelRecipe(recipe, manifoldKernel(wasm));
    expect(result.statistics.triangles).toBe(24);
    expect(result.bounds.min).toEqual([-0.5, -0.5, -0.5]);
    expect(result.bounds.max).toEqual([2.5, 0.5, 0.5]);
  });

  it("merges touching, overlapping, and nested solids that native compose would accept", async () => {
    const wasm = await Module();
    wasm.setup();
    const nativeLarge = wasm.Manifold.cube([4, 4, 4], true);
    const nativeSmall = wasm.Manifold.cube([1, 1, 1], true);
    const nativeComposed = wasm.Manifold.compose([nativeLarge, nativeSmall]);
    expect(nativeComposed.status()).toBe("NoError");
    expect(nativeLarge.minGap(nativeSmall, 20)).toBe(0);
    nativeComposed.delete();
    nativeLarge.delete();
    nativeSmall.delete();

    // A touching face, a protruding overlap, and a nested box all merge.
    for (const [size, position, volume] of [
      [[1, 1, 1], [2.5, 0, 0], 65],
      [[1, 1, 1], [2.25, 0, 0], 64.75],
      [[1, 1, 1], [0, 0, 0], 64],
    ] as const) {
      const recipe = boxRecipe("group", [
        { id: "a", kind: "box", size: [4, 4, 4] },
        { id: "b", kind: "box", size },
        {
          id: "placed",
          kind: "transform",
          input: "b",
          position,
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        { id: "group", kind: "compose", inputs: ["a", "placed"] },
      ]);
      const result = evaluateBrowserModelRecipe(recipe, manifoldKernel(wasm));
      expect(meshVolume(result.vertices, result.indices)).toBeCloseTo(
        volume,
        6,
      );
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings?.[0]).toContain(
        "merged touching or overlapping a, placed",
      );
    }
  });

  it("merges two touching unit boxes into one solid and keeps both material runs", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = boxRecipe("pair", [
      { id: "left-box", kind: "box", size: [1, 1, 1] },
      { id: "left", kind: "material", input: "left-box", color: "#cc3311" },
      { id: "right-box", kind: "box", size: [1, 1, 1] },
      {
        id: "right-paint",
        kind: "material",
        input: "right-box",
        color: "#1133cc",
      },
      {
        id: "right",
        kind: "transform",
        input: "right-paint",
        position: [1, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      { id: "pair", kind: "compose", inputs: ["left", "right"] },
    ]);
    const result = evaluateBrowserModelRecipe(recipe, manifoldKernel(wasm));
    expect(meshVolume(result.vertices, result.indices)).toBeCloseTo(2, 6);
    expect(connectedComponents(result.indices)).toBe(1);
    expect(result.warnings).toEqual([
      "node pair: merged touching or overlapping left, right into one solid with union; space parts apart to keep them separate.",
    ]);
    const painted = new Map<string, number>();
    for (const span of result.materialSpans ?? [])
      if (span.material)
        painted.set(
          span.material.id,
          (painted.get(span.material.id) ?? 0) + span.indexCount,
        );
    expect([...painted.keys()].sort()).toEqual(["left", "right-paint"]);
    expect(
      [...painted.values()].reduce((total, count) => total + count, 0),
    ).toBe(result.indices.length);
  });

  it("merges only the touching cluster and composes it with separated parts", async () => {
    const wasm = await Module();
    wasm.setup();
    const place = (id: string, input: string, x: number) => ({
      id,
      kind: "transform",
      input,
      position: [x, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    });
    const result = evaluateBrowserModelRecipe(
      boxRecipe("row", [
        { id: "unit", kind: "box", size: [1, 1, 1] },
        place("a", "unit", 0),
        place("b", "unit", 1),
        place("c", "unit", 4),
        { id: "row", kind: "compose", inputs: ["a", "b", "c"] },
      ]),
      manifoldKernel(wasm),
    );
    expect(connectedComponents(result.indices)).toBe(2);
    expect(meshVolume(result.vertices, result.indices)).toBeCloseTo(3, 6);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings?.[0]).toContain("a, b");
  });

  it("mirrors through the origin plane with positive volume", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = boxRecipe("reflected", [
      { id: "box", kind: "box", size: [1, 1, 1] },
      {
        id: "reflected",
        kind: "mirror",
        input: "box",
        normal: [1, 0, 0],
      },
    ]);
    const result = evaluateBrowserModelRecipe(recipe, manifoldKernel(wasm));
    expect(result.bounds.min).toEqual([-0.5, -0.5, -0.5]);
    expect(result.bounds.max).toEqual([0.5, 0.5, 0.5]);
    expect(result.statistics.triangles).toBeGreaterThan(0);
  });

  it("evaluates the exact two-row mirrored-column fixture", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = boxRecipe("rows", [
      { id: "column", kind: "box", size: [0.5, 1, 0.5] },
      {
        id: "array",
        kind: "linear-array",
        input: "column",
        count: 3,
        offset: [1.25, 0, 0],
      },
      {
        id: "left",
        kind: "transform",
        input: "array",
        position: [-4, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      { id: "right", kind: "mirror", input: "left", normal: [1, 0, 0] },
      { id: "pair", kind: "compose", inputs: ["left", "right"] },
      {
        id: "rows",
        kind: "instances",
        input: "pair",
        transforms: [
          { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          { position: [0, 0, 2], rotation: [0, 0, 0], scale: [1, 1, 1] },
        ],
      },
    ]);
    const result = evaluateBrowserModelRecipe(recipe, manifoldKernel(wasm));
    expect(result.statistics.triangles).toBe(144);
    expect(result.bounds.min).toEqual([-4.25, -0.5, -0.25]);
    expect(result.bounds.max).toEqual([4.25, 0.5, 2.25]);
  });

  it("builds separated linear arrays and explicit baked instances", async () => {
    const wasm = await Module();
    wasm.setup();
    const array = evaluateBrowserModelRecipe(
      boxRecipe("array", [
        { id: "box", kind: "box", size: [1, 1, 1] },
        {
          id: "array",
          kind: "linear-array",
          input: "box",
          count: 3,
          offset: [2, 0, 0],
        },
      ]),
      manifoldKernel(wasm),
    );
    expect(array.statistics.triangles).toBe(36);
    expect(array.bounds.min).toEqual([-0.5, -0.5, -0.5]);
    expect(array.bounds.max).toEqual([4.5, 0.5, 0.5]);

    const instances = evaluateBrowserModelRecipe(
      boxRecipe("instances", [
        { id: "box", kind: "box", size: [1, 1, 1] },
        {
          id: "instances",
          kind: "instances",
          input: "box",
          transforms: [
            {
              position: [0, 0, 0],
              rotation: [0, 0, 0],
              scale: [1, 1, 1],
            },
            {
              position: [0, 0, 2],
              rotation: [0, 0, 0],
              scale: [1, 1, 1],
            },
          ],
        },
      ]),
      manifoldKernel(wasm),
    );
    expect(instances.statistics.triangles).toBe(24);
    expect(instances.bounds.min).toEqual([-0.5, -0.5, -0.5]);
    expect(instances.bounds.max).toEqual([0.5, 0.5, 2.5]);
  });

  it("places separated parts at even distances along an editable open path", async () => {
    const wasm = await Module();
    wasm.setup();
    const kernel = manifoldKernel(wasm);
    const placement = {
      id: "placement",
      kind: "path-array",
      input: "part",
      path: [
        [0, 0, 0],
        [2, 0, 0],
        [2, 0, 4],
      ],
      count: 4,
    };
    const recipe = boxRecipe("placement", [
      { id: "part", kind: "box", size: [0.5, 0.5, 0.5] },
      placement,
    ]);
    const centers = (positions: Float32Array) => {
      const result = new Set<string>();
      for (let i = 0; i < positions.length; i += 3)
        result.add(Array.from(positions.slice(i, i + 3), Math.round).join(","));
      return [...result].sort();
    };
    const built = evaluateBrowserModelRecipe(recipe, kernel);
    expect(centers(built.vertices)).toEqual([
      "0,0,0",
      "2,0,0",
      "2,0,2",
      "2,0,4",
    ]);
    expect(built.statistics.triangles).toBe(48);
    const changed = replaceBrowserModelRecipeNode(
      recipe,
      "placement",
      {
        ...placement,
        path: [
          [0, 0, 0],
          [0, 0, 6],
        ],
      },
      0,
    );
    expect(changed.revision).toBe(1);
    expect(changed.nodes[0]).toEqual(recipe.nodes[0]);
    expect(
      centers(evaluateBrowserModelRecipe(changed, kernel).vertices),
    ).toEqual(["0,0,0", "0,0,2", "0,0,4", "0,0,6"]);
  });

  it("aligns the +Z axis along sloped spans and loops without duplicating the join", async () => {
    const wasm = await Module();
    wasm.setup();
    const kernel = manifoldKernel(wasm);
    const part = { id: "part", kind: "box", size: [0.2, 0.2, 1] };
    const pattern = {
      id: "route",
      kind: "path-array",
      input: "part",
      count: 4,
    };
    const ring = evaluateBrowserModelRecipe(
      boxRecipe("route", [
        part,
        {
          ...pattern,
          closed: true,
          orientation: "heading",
          path: [
            [0, 0, 0],
            [2, 0, 0],
            [2, 0, 2],
            [0, 0, 2],
          ],
        },
      ]),
      kernel,
    );
    expect(ring.statistics.triangles).toBe(48);
    expect(ring.bounds.min[0]).toBeCloseTo(-0.5);
    expect(ring.bounds.max[0]).toBeCloseTo(2.5);
    const sloped = evaluateBrowserModelRecipe(
      boxRecipe("route", [
        part,
        {
          ...pattern,
          count: 2,
          orientation: "tangent",
          path: [
            [0, 0, 0],
            [3, 3, 0],
          ],
        },
      ]),
      kernel,
    );
    expect(sloped.bounds.max[0]).toBeCloseTo(3 + 0.6 / Math.sqrt(2));
    expect(sloped.bounds.max[1]).toBeCloseTo(3 + 0.6 / Math.sqrt(2));
    expect(sloped.bounds.max[2]).toBeCloseTo(0.1);
  });

  it("preserves a repeated material slot and enforces array safety limits", async () => {
    const wasm = await Module();
    wasm.setup();
    const kernel = manifoldKernel(wasm);
    const input = { id: "part", kind: "box", size: [1, 1, 1] };
    const material = {
      id: "paint",
      kind: "material",
      input: "part",
      color: "#ff3311",
    };
    const node = {
      id: "route",
      kind: "path-array",
      input: "paint",
      count: 3,
      path: [
        [0, 0, 0],
        [6, 0, 0],
      ],
    };
    const build = (changes = {}) =>
      boxRecipe("route", [input, material, { ...node, ...changes }]);
    const result = evaluateBrowserModelRecipe(build(), kernel);
    expect(
      new Set(result.materialSpans?.map((span) => span.material?.id)),
    ).toEqual(new Set(["paint"]));
    expect(result.statistics.triangles).toBe(36);

    expect(() => build({ closed: true })).toThrow(/at least three points/);
    expect(() =>
      build({
        closed: true,
        path: [
          [0, 0, 0],
          [6, 0, 0],
          [0, 0, 0],
        ],
      }),
    ).toThrow(/nonzero length/);
    expect(() =>
      boxRecipe("outer", [
        input,
        material,
        { ...node, count: 8 },
        { ...node, id: "outer", input: "route", count: 9 },
      ]),
    ).toThrow(/geometry leaves/);
    const touching = evaluateBrowserModelRecipe(
      build({
        path: [
          [0, 0, 0],
          [1, 0, 0],
        ],
      }),
      kernel,
    );
    expect(meshVolume(touching.vertices, touching.indices)).toBeCloseTo(2, 6);
    expect(touching.warnings?.[0]).toMatch(/^node route: merged touching/);
    expect(
      new Set(touching.materialSpans?.map((span) => span.material?.id)),
    ).toEqual(new Set(["paint"]));
  });

  it("rejects invalid normals, offsets, scales, overlaps, and expansion leaves", () => {
    const invalid = [
      {
        version: 1,
        revision: 0,
        output: "mirror",
        nodes: [
          { id: "box", kind: "box", size: [1, 1, 1] },
          {
            id: "mirror",
            kind: "mirror",
            input: "box",
            normal: [0, 0, 0],
          },
        ],
      },
      {
        version: 1,
        revision: 0,
        output: "array",
        nodes: [
          { id: "box", kind: "box", size: [1, 1, 1] },
          {
            id: "array",
            kind: "linear-array",
            input: "box",
            count: 2,
            offset: [0, 0, 0],
          },
        ],
      },
      {
        version: 1,
        revision: 0,
        output: "instances",
        nodes: [
          { id: "box", kind: "box", size: [1, 1, 1] },
          {
            id: "instances",
            kind: "instances",
            input: "box",
            transforms: [
              { position: [0, 0, 0], rotation: [0, 0, 0], scale: [0, 1, 1] },
            ],
          },
        ],
      },
    ];
    for (const value of invalid)
      expect(browserModelRecipeSchema.safeParse(value).success).toBe(false);

    const tooManyLeaves = {
      version: 1,
      revision: 0,
      output: "outer",
      nodes: [
        { id: "box", kind: "box", size: [1, 1, 1] },
        {
          id: "inner",
          kind: "linear-array",
          input: "box",
          count: 32,
          offset: [2, 0, 0],
        },
        {
          id: "outer",
          kind: "linear-array",
          input: "inner",
          count: 3,
          offset: [0, 2, 0],
        },
      ],
    };
    expect(browserModelRecipeSchema.safeParse(tooManyLeaves).success).toBe(
      false,
    );
  });

  it("preserves composition node IDs and revisions", () => {
    const recipe = boxRecipe("array", [
      { id: "box", kind: "box", size: [1, 1, 1] },
      {
        id: "array",
        kind: "linear-array",
        input: "box",
        count: 2,
        offset: [2, 0, 0],
      },
    ]);
    const revised = replaceBrowserModelRecipeNode(
      recipe,
      "array",
      { ...recipe.nodes[1], count: 3 },
      recipe.revision,
    );
    expect(revised.revision).toBe(1);
    expect(revised.nodes[1]).toMatchObject({ id: "array", count: 3 });
  });

  class TrackingManifold implements BrowserModelKernelManifold {
    constructor(
      private readonly log: string[],
      private readonly vertices = 8,
      private readonly triangles = 12,
      private readonly gap = 1,
    ) {}
    add() {
      this.log.push("add");
      return new TrackingManifold(this.log);
    }
    subtract() {
      return new TrackingManifold(this.log);
    }
    intersect() {
      return new TrackingManifold(this.log);
    }
    scale() {
      this.log.push("scale");
      return new TrackingManifold(
        this.log,
        this.vertices,
        this.triangles,
        this.gap,
      );
    }
    rotate() {
      this.log.push("rotate");
      return new TrackingManifold(
        this.log,
        this.vertices,
        this.triangles,
        this.gap,
      );
    }
    translate() {
      this.log.push("translate");
      return new TrackingManifold(
        this.log,
        this.vertices,
        this.triangles,
        this.gap,
      );
    }
    mirror() {
      this.log.push("mirror");
      return new TrackingManifold(
        this.log,
        this.vertices,
        this.triangles,
        this.gap,
      );
    }
    minGap() {
      this.log.push("minGap");
      return this.gap;
    }
    numVert() {
      return this.vertices;
    }
    numTri() {
      return this.triangles;
    }
    volume() {
      return 1;
    }
    status() {
      return "NoError";
    }
    boundingBox(): BrowserModelKernelBounds {
      return { min: [-1, -1, -1], max: [1, 1, 1] };
    }
    getMesh() {
      return {
        numProp: 3,
        vertProperties: new Float32Array(this.vertices * 3),
        triVerts: new Uint32Array(this.triangles * 3),
      };
    }
    delete() {
      this.log.push("delete");
    }
  }

  function trackingKernel(
    log: string[],
    vertices = 8,
    triangles = 12,
    gap = 1,
  ): BrowserModelKernel {
    const make = () => new TrackingManifold(log, vertices, triangles, gap);
    return {
      cube: make,
      sphere: make,
      cylinder: make,
      extrude: make,
      revolve: make,
      compose: () => make(),
      mesh: make,
    } as BrowserModelKernel;
  }

  it("checks the radial copy budget before allocating orbit copies", () => {
    const log: string[] = [];
    const recipe = boxRecipe("ring", [
      { id: "part", kind: "box", size: [1, 1, 1] },
      {
        id: "source",
        kind: "transform",
        input: "part",
        position: [2, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: "ring",
        kind: "radial-array",
        input: "source",
        center: [0, 0, 0],
        axis: "y",
        count: 2,
        sweepDegrees: 360,
        orientation: "rotate-with-array",
      },
    ]);
    expect(() =>
      evaluateBrowserModelRecipe(recipe, trackingKernel(log, 50_001, 12)),
    ).toThrow(/expanded geometry budget/);
    expect(log).toEqual(["scale", "translate", "delete", "delete", "delete"]);
  });

  it("checks copy budgets before allocation and cleans owned copies on rejection", () => {
    const overBudgetLog: string[] = [];
    const overBudget = boxRecipe("array", [
      { id: "box", kind: "box", size: [1, 1, 1] },
      {
        id: "array",
        kind: "linear-array",
        input: "box",
        count: 2,
        offset: [2, 0, 0],
      },
    ]);
    expect(() =>
      evaluateBrowserModelRecipe(
        overBudget,
        trackingKernel(overBudgetLog, 100_001, 12),
      ),
    ).toThrow(/expanded geometry budget/);
    expect(overBudgetLog).not.toContain("translate");
    expect(overBudgetLog).toContain("delete");

    const overlapLog: string[] = [];
    const overlap = boxRecipe("array", [
      { id: "box", kind: "box", size: [1, 1, 1] },
      {
        id: "array",
        kind: "linear-array",
        input: "box",
        count: 2,
        offset: [2, 0, 0],
      },
    ]);
    // Without a batch union the kernel merges touching copies pairwise and
    // still deletes every backend object it created.
    const merged = evaluateBrowserModelRecipe(
      overlap,
      trackingKernel(overlapLog, 8, 12, 0),
    );
    expect(merged.warnings).toHaveLength(1);
    expect(overlapLog).toContain("translate");
    expect(overlapLog).toContain("add");
    // The source box, its translated copy, and their merged result.
    expect(overlapLog.filter((entry) => entry === "delete")).toHaveLength(3);
  });

  it("checks each overlapping copy against its cluster once instead of every pair", () => {
    const recipe = boxRecipe("array", [
      { id: "box", kind: "box", size: [1, 1, 1] },
      {
        id: "array",
        kind: "linear-array",
        input: "box",
        count: 8,
        offset: [2, 0, 0],
      },
    ]);
    const gapChecks = (gap: number) => {
      const log: string[] = [];
      const evaluation = evaluateBrowserModelRecipe(
        recipe,
        trackingKernel(log, 8, 12, gap),
      );
      return {
        checks: log.filter((entry) => entry === "minGap").length,
        warnings: evaluation.warnings ?? [],
      };
    };
    // Seven checks join all eight mutually overlapping copies into one
    // cluster; the 21 pairs already inside it are skipped.
    expect(gapChecks(0)).toEqual({
      checks: 7,
      warnings: [expect.stringMatching(/^node array: merged touching/)],
    });
    // Separated copies still check every pair, exactly as before healing.
    expect(gapChecks(1)).toEqual({ checks: 28, warnings: [] });
  });
});

describe("recorded touching tree failures", () => {
  // docs/evidence/provider-e2e/{gateway-input-game-approved,
  // input-game-authorized-sep11,input-game-feedback-approved} each ended with
  // "node tree contains touching or overlapping solids." The sanitized reports
  // keep only that error, so these are the recorded shape of each failure: a
  // `tree` compose whose trunk and canopy parts touch or overlap.
  const place = (
    id: string,
    input: string,
    position: number[],
    scale = [1, 1, 1],
  ) => ({ id, kind: "transform", input, position, rotation: [0, 0, 0], scale });
  // Each case lists its recipe and the shells left after healing. A sphere
  // resting on a flat top touches at one point, which stays two shells.
  const trees = {
    "canopy resting on the trunk top": [
      2,
      [
        {
          id: "trunk",
          kind: "cylinder",
          radius: 0.25,
          depth: 2,
          axis: "y",
          segments: 16,
        },
        { id: "crown", kind: "sphere", radius: 1, segments: 24 },
        place("canopy", "crown", [0, 2, 0]),
        { id: "tree", kind: "compose", inputs: ["trunk", "canopy"] },
      ],
    ],
    "canopy sunk into the trunk with bark and leaf materials": [
      1,
      [
        {
          id: "trunk-shape",
          kind: "cylinder",
          radius: 0.3,
          depth: 2.4,
          axis: "y",
          segments: 20,
        },
        {
          id: "trunk",
          kind: "material",
          input: "trunk-shape",
          color: "#6b4a2b",
        },
        { id: "crown", kind: "sphere", radius: 1.1, segments: 24 },
        { id: "leaves", kind: "material", input: "crown", color: "#3f8f3a" },
        place("canopy", "leaves", [0, 1.6, 0], [1, 0.85, 1]),
        { id: "tree", kind: "compose", inputs: ["trunk", "canopy"] },
      ],
    ],
    "stacked canopy tiers overlapping each other and the trunk": [
      1,
      [
        { id: "trunk", kind: "box", size: [0.4, 1.6, 0.4] },
        {
          id: "tier",
          kind: "cylinder",
          radius: 1,
          depth: 0.8,
          axis: "y",
          segments: 12,
        },
        place("lower", "tier", [0, 1, 0]),
        place("upper", "tier", [0, 1.6, 0], [0.7, 1, 0.7]),
        { id: "tree", kind: "compose", inputs: ["trunk", "lower", "upper"] },
      ],
    ],
  } as const;

  it.each(Object.entries(trees))(
    "bakes a %s",
    async (_label, [shells, nodes]) => {
      const wasm = await Module();
      wasm.setup();
      const evaluation = evaluateBrowserModelRecipe(
        boxRecipe("tree", nodes as unknown as Record<string, unknown>[]),
        manifoldKernel(wasm),
      );
      expect(connectedComponents(evaluation.indices)).toBe(shells);
      expect(evaluation.warnings).toEqual([
        expect.stringMatching(/^node tree: merged touching or overlapping /),
      ]);
      const glb = bakeBrowserModelGLB(evaluation, { color: "#6ead60" });
      expect(() => validateGeneratedGLB(glb, evaluation.bounds)).not.toThrow();
    },
  );
});
