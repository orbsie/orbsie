import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  browserModelKernelLimits,
  browserModelOutputLimits,
  BrowserModelNodeError,
  evaluateBrowserModelRecipe,
  isCleanBrowserModelGeometryError,
  type BrowserModelKernel,
  type BrowserModelKernelBounds,
  type BrowserModelKernelManifold,
} from "../src/lib/browser-modeling-kernel";
import { parseBrowserModelRecipe } from "../src/lib/browser-modeling";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import { BrowserModelGeometryError } from "../src/lib/browser-modeling-errors";

const triangleMesh = {
  numProp: 3,
  vertProperties: new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
  triVerts: new Uint32Array([0, 1, 2]),
};

function absoluteMeshVolume(vertices: Float32Array, indices: Uint32Array) {
  let volume = 0;
  for (let index = 0; index < indices.length; index += 3) {
    const a = indices[index] * 3;
    const b = indices[index + 1] * 3;
    const c = indices[index + 2] * 3;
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
  return Math.abs(volume);
}

class FakeManifold implements BrowserModelKernelManifold {
  static nextId = 0;
  readonly id = FakeManifold.nextId++;

  constructor(
    readonly label: string,
    private readonly log: string[],
    private readonly mesh = triangleMesh,
    private readonly statusValue = "NoError",
  ) {
    log.push(`create:${label}`);
  }

  private next(operation: string, other?: FakeManifold) {
    this.log.push(
      `${operation}:${this.label}${other ? `:${other.label}` : ""}`,
    );
    return new FakeManifold(
      `${this.label}.${operation}`,
      this.log,
      this.mesh,
      this.statusValue,
    );
  }

  add(other: BrowserModelKernelManifold) {
    return this.next("add", other as FakeManifold);
  }
  subtract(other: BrowserModelKernelManifold) {
    return this.next("subtract", other as FakeManifold);
  }
  intersect(other: BrowserModelKernelManifold) {
    return this.next("intersect", other as FakeManifold);
  }
  scale(value: readonly [number, number, number]) {
    this.log.push(`scale:${this.label}:${value.join(",")}`);
    return new FakeManifold(
      `${this.label}.scale`,
      this.log,
      this.mesh,
      this.statusValue,
    );
  }
  rotate(value: readonly [number, number, number]) {
    this.log.push(`rotate:${this.label}:${value.join(",")}`);
    return new FakeManifold(
      `${this.label}.rotate`,
      this.log,
      this.mesh,
      this.statusValue,
    );
  }
  translate(value: readonly [number, number, number]) {
    this.log.push(`translate:${this.label}:${value.join(",")}`);
    return new FakeManifold(
      `${this.label}.translate`,
      this.log,
      this.mesh,
      this.statusValue,
    );
  }
  mirror(value: readonly [number, number, number]) {
    this.log.push(`mirror:${this.label}:${value.join(",")}`);
    return new FakeManifold(
      `${this.label}.mirror`,
      this.log,
      this.mesh,
      this.statusValue,
    );
  }
  minGap(other: BrowserModelKernelManifold, searchLength: number) {
    this.log.push(
      `minGap:${this.label}:${(other as FakeManifold).label}:${searchLength}`,
    );
    return 1;
  }
  numVert() {
    return this.mesh.vertProperties.length / this.mesh.numProp;
  }
  numTri() {
    return this.mesh.triVerts.length / 3;
  }
  volume() {
    return 1;
  }
  status() {
    return this.statusValue;
  }
  boundingBox(): BrowserModelKernelBounds {
    return { min: [-1, -1, 0], max: [1, 1, 0] };
  }
  getMesh() {
    return this.mesh;
  }
  delete() {
    this.log.push(`delete:${this.label}`);
  }
}

function fakeKernel(
  log: string[],
  mesh = triangleMesh,
  status = "NoError",
): BrowserModelKernel {
  return {
    cube: (size, center) => {
      log.push(`cube:${size.join(",")}:${center}`);
      return new FakeManifold("cube", log, mesh, status);
    },
    sphere: (radius, segments) => {
      log.push(`sphere:${radius}:${segments}`);
      return new FakeManifold("sphere", log, mesh, status);
    },
    cylinder: (depth, radiusLow, radiusHigh, segments, center) => {
      log.push(
        `cylinder:${depth}:${radiusLow}:${radiusHigh}:${segments}:${center}`,
      );
      return new FakeManifold("cylinder", log, mesh, status);
    },
    extrude: (profile, depth) => {
      log.push(
        `extrude:${profile.map((point) => point.join(",")).join(";")}:${depth}`,
      );
      return new FakeManifold("extrude", log, mesh, status);
    },
    revolve: (profile, segments, degrees) => {
      log.push(
        `revolve:${profile.map((point) => point.join(",")).join(";")}:${segments}:${degrees}`,
      );
      return new FakeManifold("revolve", log, mesh, status);
    },
    compose: (manifolds) => {
      log.push(`compose:${manifolds.length}`);
      return new FakeManifold("compose", log, mesh, status);
    },
    mesh: (vertices, triangles) => {
      log.push(`mesh:${vertices.length}:${triangles.length}`);
      return new FakeManifold("mesh", log, mesh, status);
    },
  };
}

const archRecipe = parseBrowserModelRecipe({
  version: 1,
  revision: 0,
  output: "arch",
  nodes: [
    { id: "outer", kind: "box", size: [6, 4, 2] },
    {
      id: "opening",
      kind: "cylinder",
      radius: 1.25,
      depth: 2,
      axis: "z",
      segments: 48,
    },
    {
      id: "opening-placement",
      kind: "transform",
      input: "opening",
      position: [0, -0.6, 0],
      rotation: [0, Math.PI / 2, 0],
      scale: [1, 1, 1],
    },
    {
      id: "arch",
      kind: "boolean",
      operation: "subtract",
      operands: ["outer", "opening-placement"],
    },
  ],
});

describe("browser modeling kernel adapter", () => {
  it("evaluates the arch DAG with axis and transform order, then copies bounded mesh data", () => {
    const log: string[] = [];
    const result = evaluateBrowserModelRecipe(archRecipe, fakeKernel(log));

    expect(log).toContain("cube:6,4,2:true");
    expect(log).toContain("cylinder:2:1.25:1.25:48:true");
    expect(log).toContain("scale:cylinder:1,1,1");
    expect(log).toContain("rotate:cylinder.scale:0,90,0");
    expect(log).toContain("translate:cylinder.scale.rotate:0,-0.6,0");
    expect(log.some((entry) => entry.startsWith("subtract:"))).toBe(true);
    expect(log.indexOf("scale:cylinder:1,1,1")).toBeLessThan(
      log.indexOf("rotate:cylinder.scale:0,90,0"),
    );
    expect(log.indexOf("rotate:cylinder.scale:0,90,0")).toBeLessThan(
      log.indexOf("translate:cylinder.scale.rotate:0,-0.6,0"),
    );
    expect(result.vertices).toBeInstanceOf(Float32Array);
    expect(result.indices).toBeInstanceOf(Uint32Array);
    expect(result.statistics).toEqual({
      triangles: 1,
      vertices: 3,
      bytes: result.vertices.byteLength + result.indices.byteLength,
    });
    const deletes = log.filter((entry) => entry.startsWith("delete:"));
    expect(new Set(deletes).size).toBe(deletes.length);
    expect(deletes.length).toBe(
      log.filter((entry) => entry.startsWith("create:")).length,
    );
  });

  it("memoizes shared operands and applies multi-operand booleans left to right", () => {
    const log: string[] = [];
    // The recipe validator rejects duplicate operands; use a transform alias
    // to exercise shared memoization without changing the recipe contract.
    const sharedRecipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "result",
      nodes: [
        { id: "shared", kind: "sphere", radius: 1, segments: 12 },
        { id: "other", kind: "box", size: [1, 1, 1] },
        { id: "third", kind: "box", size: [2, 2, 2] },
        {
          id: "alias",
          kind: "transform",
          input: "shared",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        {
          id: "result",
          kind: "boolean",
          operation: "union",
          operands: ["shared", "other", "alias", "third"],
        },
      ],
    });
    const result = evaluateBrowserModelRecipe(sharedRecipe, fakeKernel(log));
    expect(result.statistics.triangles).toBe(1);
    expect(log.filter((entry) => entry === "sphere:1:12")).toHaveLength(1);
    expect(log.filter((entry) => entry.startsWith("add:")).length).toBe(3);
    expect(log.filter((entry) => entry.startsWith("delete:")).length).toBe(
      log.filter((entry) => entry.startsWith("create:")).length,
    );
  });

  it("normalizes extrusion winding and centers the Z extent", () => {
    const log: string[] = [];
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "profile",
      nodes: [
        {
          id: "profile",
          kind: "extrude",
          profile: [
            [-1, -1],
            [-1, 1],
            [1, 1],
            [1, -1],
          ],
          depth: 2,
        },
      ],
    });
    evaluateBrowserModelRecipe(recipe, fakeKernel(log));
    expect(log).toContain("extrude:1,-1;1,1;-1,1;-1,-1:2");
    expect(log).toContain("translate:extrude:0,0,-1");
  });

  it("normalizes revolve winding, rotates Z-up output to Y-up, and cleans both outputs", () => {
    const log: string[] = [];
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "profile",
      nodes: [
        {
          id: "profile",
          kind: "revolve",
          profile: [
            [0, -1],
            [1, -1],
            [1, 1],
            [0, 1],
          ],
          segments: 24,
        },
      ],
    });
    evaluateBrowserModelRecipe(recipe, fakeKernel(log));
    expect(log).toContain("revolve:0,-1;1,-1;1,1;0,1:24:360");
    expect(log).toContain("rotate:revolve:-90,0,0");
    const creates = log.filter((entry) => entry.startsWith("create:"));
    const deletes = log.filter((entry) => entry.startsWith("delete:"));
    expect(deletes).toEqual(
      creates
        .slice()
        .reverse()
        .map((entry) => entry.replace("create:", "delete:")),
    );
  });

  it("deletes every owned backend object when the backend reports an error", () => {
    const log: string[] = [];
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "box",
      nodes: [{ id: "box", kind: "box", size: [1, 1, 1] }],
    });
    expect(() =>
      evaluateBrowserModelRecipe(
        recipe,
        fakeKernel(log, triangleMesh, "NotManifold"),
      ),
    ).toThrow(/NotManifold/);
    const creates = log.filter((entry) => entry.startsWith("create:"));
    const deletes = log.filter((entry) => entry.startsWith("delete:"));
    expect(deletes).toEqual(
      creates
        .slice()
        .reverse()
        .map((entry) => entry.replace("create:", "delete:")),
    );
  });

  it("rejects non-finite or out-of-range mesh data while still cleaning ownership", () => {
    const log: string[] = [];
    const invalidMesh = {
      numProp: 3,
      vertProperties: new Float32Array([0, 0, Number.NaN, 1, 0, 0, 0, 1, 0]),
      triVerts: new Uint32Array([0, 1, 9]),
    };
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "box",
      nodes: [{ id: "box", kind: "box", size: [1, 1, 1] }],
    });
    expect(() =>
      evaluateBrowserModelRecipe(recipe, fakeKernel(log, invalidMesh)),
    ).toThrow(/non-finite|out of range/);
    expect(log.filter((entry) => entry.startsWith("delete:")).length).toBe(
      log.filter((entry) => entry.startsWith("create:")).length,
    );
  });

  it("redacts mesh backend failures and deletes the returned object", () => {
    const log: string[] = [];
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "mesh",
      nodes: [
        {
          id: "mesh",
          kind: "mesh",
          vertices: [
            [-1, 0, -1],
            [1, 0, -1],
            [0, 0, 1],
            [0, 1, 0],
          ],
          triangles: [
            [0, 1, 2],
            [0, 3, 1],
            [1, 3, 2],
            [2, 3, 0],
          ],
        },
      ],
    });
    expect(() =>
      evaluateBrowserModelRecipe(
        recipe,
        fakeKernel(log, triangleMesh, "NotManifold"),
      ),
    ).toThrow("Browser mesh is invalid.");
    expect(log.filter((entry) => entry.startsWith("delete:")).length).toBe(
      log.filter((entry) => entry.startsWith("create:")).length,
    );
  });

  it("enforces the declared output budgets", () => {
    expect(browserModelKernelLimits.maxTriangles).toBe(100_000);
    expect(browserModelKernelLimits.maxMeshBytes).toBe(8 * 1024 * 1024);

    const oversizedIndices = new Uint32Array(
      (browserModelKernelLimits.maxTriangles + 1) * 3,
    );
    for (let index = 0; index < oversizedIndices.length; index += 3)
      oversizedIndices.set([0, 1, 2], index);
    const log: string[] = [];
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "box",
      nodes: [{ id: "box", kind: "box", size: [1, 1, 1] }],
    });
    expect(() =>
      evaluateBrowserModelRecipe(
        recipe,
        fakeKernel(log, {
          numProp: 3,
          vertProperties: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
          triVerts: oversizedIndices,
        }),
      ),
    ).toThrow(/triangle budget/);
    expect(log.filter((entry) => entry.startsWith("delete:"))).toHaveLength(1);
  });

  it("deforms a solid with bounded Y-axis twist through the mesh validator", () => {
    const log: string[] = [];
    const tetraMesh = {
      numProp: 3,
      vertProperties: new Float32Array([
        -1, -1, -1, 1, -1, -1, 0, -1, 1, 0, 1, 0,
      ]),
      triVerts: new Uint32Array([0, 1, 2, 0, 3, 1, 1, 3, 2, 2, 3, 0]),
    };
    const captured: { vertices: Float32Array; triangles: Uint32Array }[] = [];
    const kernel = {
      ...fakeKernel(log, tetraMesh),
      mesh: (vertices: Float32Array, triangles: Uint32Array) => {
        log.push(`mesh:${vertices.length}:${triangles.length}`);
        captured.push({ vertices, triangles });
        return new FakeManifold("mesh", log, tetraMesh, "NoError");
      },
    };
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "twisted",
      nodes: [
        { id: "column", kind: "box", size: [1, 3, 2] },
        { id: "twisted", kind: "twist", input: "column", angle: 0.35 },
      ],
    });
    const result = evaluateBrowserModelRecipe(recipe, kernel);
    expect(log).toContain("mesh:12:12");
    expect(captured).toHaveLength(1);
    const deformed = captured[0].vertices;
    const source = tetraMesh.vertProperties;
    for (let index = 0; index < 4; index += 1) {
      const x = source[index * 3];
      const y = source[index * 3 + 1];
      const z = source[index * 3 + 2];
      const theta = (0.35 * y) / 2;
      expect(deformed[index * 3]).toBeCloseTo(
        Math.cos(theta) * x + Math.sin(theta) * z,
        5,
      );
      expect(deformed[index * 3 + 1]).toBe(y);
      expect(deformed[index * 3 + 2]).toBeCloseTo(
        -Math.sin(theta) * x + Math.cos(theta) * z,
        5,
      );
    }
    expect(result.bounds.min[1]).toBe(-1);
    expect(result.bounds.max[1]).toBe(1);
    const deletes = log.filter((entry) => entry.startsWith("delete:"));
    expect(deletes.length).toBe(
      log.filter((entry) => entry.startsWith("create:")).length,
    );
  });

  it("scales XZ per Y slice for taper and rejects zero-height inputs", () => {
    const log: string[] = [];
    const tetraMesh = {
      numProp: 3,
      vertProperties: new Float32Array([
        -1, -1, -1, 1, -1, -1, 0, -1, 1, 0, 1, 0,
      ]),
      triVerts: new Uint32Array([0, 1, 2, 0, 3, 1, 1, 3, 2, 2, 3, 0]),
    };
    const captured: { vertices: Float32Array; triangles: Uint32Array }[] = [];
    const kernel = {
      ...fakeKernel(log, tetraMesh),
      mesh: (vertices: Float32Array, triangles: Uint32Array) => {
        log.push(`mesh:${vertices.length}:${triangles.length}`);
        captured.push({ vertices, triangles });
        return new FakeManifold("mesh", log, tetraMesh, "NoError");
      },
    };
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "tapered",
      nodes: [
        { id: "column", kind: "box", size: [1, 3, 2] },
        {
          id: "tapered",
          kind: "taper",
          input: "column",
          bottomScale: 0.25,
          topScale: 4,
        },
      ],
    });
    evaluateBrowserModelRecipe(recipe, kernel);
    expect(captured).toHaveLength(1);
    const deformed = captured[0].vertices;
    const source = tetraMesh.vertProperties;
    for (let index = 0; index < 4; index += 1) {
      const x = source[index * 3];
      const y = source[index * 3 + 1];
      const z = source[index * 3 + 2];
      const scale = y < 0 ? 0.25 : 4;
      expect(deformed[index * 3]).toBeCloseTo(x * scale, 5);
      expect(deformed[index * 3 + 1]).toBe(y);
      expect(deformed[index * 3 + 2]).toBeCloseTo(z * scale, 5);
    }
    class FlatManifold extends FakeManifold {
      constructor() {
        super("flat", log, tetraMesh, "NoError");
      }
      boundingBox(): BrowserModelKernelBounds {
        return { min: [-1, 0, -1], max: [1, 0, 1] };
      }
    }
    const flatKernel = {
      ...kernel,
      cube: () => new FlatManifold(),
    };
    expect(() =>
      evaluateBrowserModelRecipe(
        parseBrowserModelRecipe({
          version: 1,
          revision: 0,
          output: "twisted",
          nodes: [
            { id: "column", kind: "box", size: [1, 3, 2] },
            { id: "twisted", kind: "twist", input: "column", angle: 0.35 },
          ],
        }),
        flatKernel,
      ),
    ).toThrow(/no extent along Y/);
    const deletes = log.filter((entry) => entry.startsWith("delete:"));
    expect(deletes.length).toBe(
      log.filter((entry) => entry.startsWith("create:")).length,
    );
  });

  it("deforms a solid with a deterministic seeded Y profile through vary", () => {
    const log: string[] = [];
    const tetraMesh = {
      numProp: 3,
      vertProperties: new Float32Array([
        -1, -1, -1, 1, -1, -1, 0, -1, 1, 0, 1, 0,
      ]),
      triVerts: new Uint32Array([0, 1, 2, 0, 3, 1, 1, 3, 2, 2, 3, 0]),
    };
    const captured: { vertices: Float32Array; triangles: Uint32Array }[] = [];
    const kernel = {
      ...fakeKernel(log, tetraMesh),
      mesh: (vertices: Float32Array, triangles: Uint32Array) => {
        log.push(`mesh:${vertices.length}:${triangles.length}`);
        captured.push({ vertices, triangles });
        return new FakeManifold("mesh", log, tetraMesh, "NoError");
      },
    };
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "varied",
      nodes: [
        { id: "column", kind: "box", size: [1, 3, 2] },
        { id: "varied", kind: "vary", input: "column", seed: 7, amplitude: 0.3 },
      ],
    });
    evaluateBrowserModelRecipe(recipe, kernel);
    expect(captured).toHaveLength(1);
    const firstRun = [...captured[0].vertices];
    captured.length = 0;
    evaluateBrowserModelRecipe(recipe, kernel);
    expect(captured).toHaveLength(1);
    expect([...captured[0].vertices]).toEqual(firstRun);
    const other = parseBrowserModelRecipe({
      ...recipe,
      revision: 1,
      nodes: recipe.nodes.map((node) =>
        node.id === "varied" ? { ...node, seed: 300 } : node,
      ),
    });
    captured.length = 0;
    evaluateBrowserModelRecipe(other, kernel);
    expect(captured).toHaveLength(1);
    expect([...captured[0].vertices]).not.toEqual(firstRun);
    const deformed = captured[0].vertices;
    const source = tetraMesh.vertProperties;
    for (let index = 0; index < 4; index += 1) {
      const x = source[index * 3];
      const y = source[index * 3 + 1];
      const z = source[index * 3 + 2];
      expect(deformed[index * 3 + 1]).toBe(y);
      const radius = Math.hypot(x, z);
      if (radius <= 1e-6) continue;
      const ratio = Math.hypot(deformed[index * 3], deformed[index * 3 + 2]) / radius;
      expect(ratio).toBeGreaterThanOrEqual(1 - 0.3 - 1e-6);
      expect(ratio).toBeLessThanOrEqual(1 + 0.3 + 1e-6);
    }
    const deletes = log.filter((entry) => entry.startsWith("delete:"));
    expect(deletes.length).toBe(
      log.filter((entry) => entry.startsWith("create:")).length,
    );
  });

  it("matches Three.js Euler XYZ bounds with the installed Manifold backend", async () => {
    const [{ default: Module }, THREE] = await Promise.all([
      import("manifold-3d"),
      import("three"),
    ]);
    const wasm = await Module();
    wasm.setup();
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "rotated",
      nodes: [
        { id: "box", kind: "box", size: [2, 4, 6] },
        {
          id: "rotated",
          kind: "transform",
          input: "box",
          position: [0, 0, 0],
          rotation: [0.3, 0.7, 0.2],
          scale: [1, 1, 1],
        },
      ],
    });
    const expectedMin = [Infinity, Infinity, Infinity];
    const expectedMax = [-Infinity, -Infinity, -Infinity];
    const euler = new THREE.Euler(0.3, 0.7, 0.2, "XYZ");
    for (const x of [-1, 1]) {
      for (const y of [-2, 2]) {
        for (const z of [-3, 3]) {
          const corner = new THREE.Vector3(x, y, z).applyEuler(euler);
          for (let axis = 0; axis < 3; axis += 1) {
            expectedMin[axis] = Math.min(
              expectedMin[axis],
              corner.getComponent(axis),
            );
            expectedMax[axis] = Math.max(
              expectedMax[axis],
              corner.getComponent(axis),
            );
          }
        }
      }
    }
    const result = evaluateBrowserModelRecipe(recipe, {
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
    for (let axis = 0; axis < 3; axis += 1) {
      expect(result.bounds.min[axis]).toBeCloseTo(expectedMin[axis], 6);
      expect(result.bounds.max[axis]).toBeCloseTo(expectedMax[axis], 6);
    }
  });

  it("evaluates a concave extrusion as a centered solid for both windings", async () => {
    const [{ default: Module }] = await Promise.all([import("manifold-3d")]);
    const wasm = await Module();
    wasm.setup();
    const counterClockwise = [
      [-1, -1],
      [1, -1],
      [1, 0],
      [0, 0],
      [0, 1],
      [-1, 1],
    ] as [number, number][];
    const clockwise = counterClockwise.slice().reverse();

    for (const profile of [counterClockwise, clockwise]) {
      const recipe = parseBrowserModelRecipe({
        version: 1,
        revision: 0,
        output: "profile",
        nodes: [{ id: "profile", kind: "extrude", profile, depth: 1 }],
      });
      const result = evaluateBrowserModelRecipe(recipe, {
        cube: (size, center) => wasm.Manifold.cube(size, center),
        sphere: (radius, segments) => wasm.Manifold.sphere(radius, segments),
        cylinder: (depth, radiusLow, radiusHigh, segments, center) =>
          wasm.Manifold.cylinder(
            depth,
            radiusLow,
            radiusHigh,
            segments,
            center,
          ),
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
      expect(result.statistics.triangles).toBeGreaterThan(0);
      expect(result.bounds.min).toEqual([-1, -1, -0.5]);
      expect(result.bounds.max).toEqual([1, 1, 0.5]);
      expect(result.indices.length % 3).toBe(0);
      expect(absoluteMeshVolume(result.vertices, result.indices)).toBeCloseTo(
        3,
        5,
      );
    }
  });

  it("revolves the vase profile around Y with equivalent winding and bounded width", async () => {
    const [{ default: Module }] = await Promise.all([import("manifold-3d")]);
    const wasm = await Module();
    wasm.setup();
    const counterClockwise = [
      [0, -1],
      [0.5, -1],
      [1.25, -0.4],
      [1.25, 0.3],
      [0.6, 1],
      [0, 1],
    ] as [number, number][];
    const evaluations = [];
    for (const profile of [
      counterClockwise,
      counterClockwise.slice().reverse(),
    ]) {
      const recipe = parseBrowserModelRecipe({
        version: 1,
        revision: 7,
        output: "vase",
        nodes: [{ id: "vase", kind: "revolve", profile }],
      });
      evaluations.push(
        evaluateBrowserModelRecipe(recipe, {
          cube: (size, center) => wasm.Manifold.cube(size, center),
          sphere: (radius, segments) => wasm.Manifold.sphere(radius, segments),
          cylinder: (depth, radiusLow, radiusHigh, segments, center) =>
            wasm.Manifold.cylinder(
              depth,
              radiusLow,
              radiusHigh,
              segments,
              center,
            ),
          extrude: (extrudeProfile, depth) =>
            wasm.Manifold.extrude(extrudeProfile, depth),
          revolve: (revolveProfile, segments, degrees) =>
            wasm.Manifold.revolve(revolveProfile, segments, degrees),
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
        }),
      );
    }
    for (const result of evaluations) {
      expect(result.bounds.min).toEqual([-1.25, -1, -1.25]);
      expect(result.bounds.max).toEqual([1.25, 1, 1.25]);
      expect(result.statistics.triangles).toBeGreaterThan(0);
    }
    expect(evaluations[0].statistics).toEqual(evaluations[1].statistics);
    expect(
      absoluteMeshVolume(evaluations[0].vertices, evaluations[0].indices),
    ).toBeCloseTo(
      absoluteMeshVolume(evaluations[1].vertices, evaluations[1].indices),
      5,
    );
  });

  it("applies deterministic seeded Y-profile variation to a real Manifold solid", async () => {
    const [{ default: Module }] = await Promise.all([import("manifold-3d")]);
    const wasm = await Module();
    wasm.setup();
    const kernel: BrowserModelKernel = {
      cube: (size, center) => wasm.Manifold.cube(size, center),
      sphere: (radius, segments) => wasm.Manifold.sphere(radius, segments),
      cylinder: (depth, radiusLow, radiusHigh, segments, center) =>
        wasm.Manifold.cylinder(
          depth,
          radiusLow,
          radiusHigh,
          segments,
          center,
        ),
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
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "varied",
      nodes: [
        {
          id: "cyl",
          kind: "cylinder",
          radius: 1,
          depth: 3,
          axis: "y",
          segments: 48,
        },
        { id: "varied", kind: "vary", input: "cyl", seed: 7, amplitude: 0.3 },
      ],
    });
    const first = evaluateBrowserModelRecipe(recipe, kernel);
    expect(first.bounds.min[1]).toBeCloseTo(-1.5, 5);
    expect(first.bounds.max[1]).toBeCloseTo(1.5, 5);
    expect(first.bounds.max[0]).toBeGreaterThan(1);
    expect(first.bounds.max[0]).toBeLessThanOrEqual(1.3 + 1e-6);
    for (let index = 0; index < first.vertices.length; index += 3) {
      expect(Math.abs(first.vertices[index + 1])).toBeCloseTo(1.5, 5);
    }
    const repeat = evaluateBrowserModelRecipe(recipe, kernel);
    expect(Buffer.from(repeat.vertices.buffer).equals(Buffer.from(first.vertices.buffer))).toBe(
      true,
    );
    const reseeded = evaluateBrowserModelRecipe(
      parseBrowserModelRecipe({
        ...recipe,
        revision: 1,
        nodes: recipe.nodes.map((node) =>
          node.id === "varied" ? { ...node, seed: 300 } : node,
        ),
      }),
      kernel,
    );
    expect(Buffer.from(reseeded.vertices.buffer).equals(Buffer.from(first.vertices.buffer))).toBe(
      false,
    );
  });
});

async function manifoldWasm() {
  const { default: Module } = await import("manifold-3d");
  const wasm = await Module();
  wasm.setup();
  return wasm;
}

function connectedShells(indices: Uint32Array) {
  const parent = new Map<number, number>();
  const find = (vertex: number): number => {
    let root = vertex;
    while (parent.has(root) && parent.get(root) !== root)
      root = parent.get(root)!;
    parent.set(vertex, root);
    return root;
  };
  for (const vertex of indices) if (!parent.has(vertex)) parent.set(vertex, vertex);
  for (let index = 0; index < indices.length; index += 3) {
    const root = find(indices[index]);
    parent.set(find(indices[index + 1]), root);
    parent.set(find(indices[index + 2]), root);
  }
  return new Set([...parent.keys()].map(find)).size;
}

describe("browser modeling deformation fallback with Manifold", () => {
  const box = { id: "box", kind: "box", size: [1, 4, 1] };

  it("twists a box by a quarter turn through refinement and warp", async () => {
    const wasm = await manifoldWasm();
    const result = evaluateManifoldBrowserModelRecipe(
      parseBrowserModelRecipe({
        version: 1,
        revision: 0,
        output: "tower",
        nodes: [box, { id: "tower", kind: "twist", input: "box", angle: Math.PI / 2 }],
      }),
      wasm,
    );
    expect(result.statistics.triangles).toBeGreaterThan(1_000);
    expect(result.statistics.triangles).toBeLessThanOrEqual(
      browserModelOutputLimits.maxTriangles,
    );
    expect(absoluteMeshVolume(result.vertices, result.indices)).toBeCloseTo(4, 2);
    expect(Math.abs(absoluteMeshVolume(result.vertices, result.indices) - 4)).toBeLessThan(0.01);
    expect(result.bounds.min[1]).toBeCloseTo(-2, 5);
    expect(result.bounds.max[1]).toBeCloseTo(2, 5);
    // Each end face turns 45° from the untwisted middle slice, so its corners
    // move onto the X and Z axes at the half-diagonal.
    const reachAlongX = (y: number) => {
      let reach = 0;
      for (let index = 0; index < result.vertices.length; index += 3)
        if (Math.abs(result.vertices[index + 1] - y) < 1e-5)
          reach = Math.max(reach, Math.abs(result.vertices[index]));
      return reach;
    };
    expect(reachAlongX(-2)).toBeCloseTo(Math.SQRT1_2, 4);
    expect(reachAlongX(2)).toBeCloseTo(Math.SQRT1_2, 4);
    expect(result.warnings).toEqual([
      expect.stringMatching(/^node tower: twist subdivided its input to [\d,]+ triangles/),
    ]);
  });

  it("splits flat twist inputs vertically and rejects a twist that loses volume", async () => {
    const wasm = await manifoldWasm();
    const twisted = (size: number[]) => {
      try {
        return evaluateManifoldBrowserModelRecipe(
          parseBrowserModelRecipe({
            version: 1,
            revision: 0,
            output: "plate",
            nodes: [
              { id: "slab", kind: "box", size },
              { id: "plate", kind: "twist", input: "slab", angle: Math.PI / 2 },
            ],
          }),
          wasm,
        );
      } catch (error) {
        return error;
      }
    };
    // Twist preserves volume, so the subdivided result must as well.
    const moderate = twisted([2, 0.5, 2]);
    expect(moderate).not.toBeInstanceOf(Error);
    const { vertices, indices, warnings } = moderate as Awaited<
      ReturnType<typeof evaluateManifoldBrowserModelRecipe>
    >;
    expect(Math.abs(absoluteMeshVolume(vertices, indices) - 2) / 2).toBeLessThan(
      0.02,
    );
    expect(warnings?.[0]).toMatch(/^node plate: twist subdivided/);

    // A ring of columns folds at the first subdivision and is split finer.
    const columns = evaluateManifoldBrowserModelRecipe(
      parseBrowserModelRecipe({
        version: 1,
        revision: 0,
        output: "spiral",
        nodes: [
          { id: "column", kind: "box", size: [0.4, 3, 0.4] },
          {
            id: "placed",
            kind: "transform",
            input: "column",
            position: [1.5, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          },
          {
            id: "ring",
            kind: "radial-array",
            input: "placed",
            center: [0, 0, 0],
            axis: "y",
            count: 6,
            sweepDegrees: 360,
            orientation: "rotate-with-array",
          },
          { id: "spiral", kind: "twist", input: "ring", angle: Math.PI / 2 },
        ],
      }),
      wasm,
    );
    const columnVolume = 6 * 0.4 * 3 * 0.4;
    expect(
      Math.abs(absoluteMeshVolume(columns.vertices, columns.indices) - columnVolume) /
        columnVolume,
    ).toBeLessThan(0.02);
    expect(columns.statistics.triangles).toBeLessThanOrEqual(
      browserModelOutputLimits.maxTriangles,
    );

    // A thin wide slab cannot be split finely enough within the output budget;
    // the coarse result pinches, so it is rejected rather than returned.
    const thin = twisted([4, 0.1, 4]);
    expect(thin).toBeInstanceOf(BrowserModelNodeError);
    expect(thin).toMatchObject({
      nodeId: "plate",
      reason: "deformation-accuracy",
    });
    expect((thin as Error).message).toMatch(
      /^\[browser-modeling-kernel\] node plate: twist changed the input volume by \d+% after subdivision/,
    );
    expect(isCleanBrowserModelGeometryError(thin)).toBe(true);
  });

  it("tapers a separated trunk and canopy compose", async () => {
    const wasm = await manifoldWasm();
    const result = evaluateManifoldBrowserModelRecipe(
      parseBrowserModelRecipe({
        version: 1,
        revision: 0,
        output: "tree",
        nodes: [
          { id: "trunk", kind: "cylinder", radius: 0.2, depth: 2, axis: "y", segments: 16 },
          { id: "canopy-shape", kind: "sphere", radius: 1, segments: 24 },
          {
            id: "canopy",
            kind: "transform",
            input: "canopy-shape",
            position: [0, 2.5, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          },
          { id: "parts", kind: "compose", inputs: ["trunk", "canopy"] },
          { id: "tree", kind: "taper", input: "parts", bottomScale: 1, topScale: 0.6 },
        ],
      }),
      wasm,
    );
    expect(connectedShells(result.indices)).toBe(2);
    expect(result.bounds.min[1]).toBeCloseTo(-1, 5);
    expect(result.bounds.max[1]).toBeCloseTo(3.5, 5);
    // The canopy narrows with height: its widest slice is below its top.
    expect(result.bounds.max[0]).toBeLessThan(1);
    expect(result.warnings?.[0]).toMatch(/^node tree: taper subdivided/);
  });

  it("keeps deformations that already succeed byte-identical", async () => {
    const wasm = await manifoldWasm();
    // Hashes recorded from main (d942bdab) before the fallback existed.
    const recorded = {
      twist: {
        nodes: [box, { id: "t", kind: "twist", input: "box", angle: 0.35 }],
        sha256: "d2bbe82e86a7ae49e1abd5c783b72a16335b997f3946e6fc3bf87cef5bfe2af0",
      },
      taper: {
        nodes: [
          { id: "c", kind: "cylinder", radius: 0.5, depth: 3, axis: "y", segments: 24 },
          { id: "t", kind: "taper", input: "c", bottomScale: 1.2, topScale: 0.4 },
        ],
        sha256: "5274f498f83dde00e8621055b86cf8aa8932d22a5fe4f980b2916dea93d4ea11",
      },
      vary: {
        nodes: [
          { id: "c", kind: "cylinder", radius: 1, depth: 3, axis: "y", segments: 48 },
          { id: "t", kind: "vary", input: "c", seed: 11, amplitude: 0.25 },
        ],
        sha256: "fe58002bdb77510456681a529095924af8ad344a6e231d60a1b589795310ab4a",
      },
    };
    for (const { nodes, sha256 } of Object.values(recorded)) {
      const evaluation = evaluateManifoldBrowserModelRecipe(
        parseBrowserModelRecipe({ version: 1, revision: 0, output: "t", nodes }),
        wasm,
      );
      expect(evaluation.warnings).toBeUndefined();
      const glb = bakeBrowserModelGLB(evaluation, { color: "#7a8b9c" });
      expect(createHash("sha256").update(glb).digest("hex")).toBe(sha256);
    }
  });
});

describe("browser modeling node diagnostics", () => {
  it("names the node, kind, reason, and offending edge of a broken mesh", async () => {
    const wasm = await manifoldWasm();
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "placed",
      nodes: [
        {
          id: "shard",
          kind: "mesh",
          vertices: [
            [0, 0, 0],
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ],
          // The last triangle repeats the 1→3 edge direction of the second.
          triangles: [
            [0, 2, 1],
            [0, 1, 3],
            [0, 3, 2],
            [1, 3, 2],
          ],
        },
        {
          id: "placed",
          kind: "transform",
          input: "shard",
          position: [0, 1, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
    });
    let error: unknown;
    try {
      evaluateManifoldBrowserModelRecipe(recipe, wasm);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BrowserModelNodeError);
    expect(error).toMatchObject({
      nodeId: "shard",
      nodeKind: "mesh",
      reason: "flipped-triangle",
    });
    expect((error as Error).message).toBe(
      "[browser-modeling-kernel] node shard (mesh): Browser mesh is invalid. flipped-triangle: triangles 1 and 3 wind edge 1-3 the same way.",
    );
    expect(isCleanBrowserModelGeometryError(error)).toBe(true);
  });

  it("reports validation budget exhaustion separately from an invalid mesh", () => {
    const log: string[] = [];
    // A valid cone whose 4,000 side triangles all meet at the apex: the
    // intersection check runs out of work before it can finish.
    const rim = 4_000;
    const vertices: [number, number, number][] = Array.from(
      { length: rim },
      (_, index) => {
        const angle = (2 * Math.PI * index) / rim;
        return [Math.cos(angle), 0, Math.sin(angle)];
      },
    );
    const apex = vertices.push([0, 1, 0]) - 1;
    const center = vertices.push([0, 0, 0]) - 1;
    const triangles: [number, number, number][] = [];
    for (let index = 0; index < rim; index += 1) {
      const next = (index + 1) % rim;
      triangles.push([index, apex, next], [index, next, center]);
    }
    let error: unknown;
    try {
      evaluateBrowserModelRecipe(
        parseBrowserModelRecipe({
          version: 1,
          revision: 0,
          output: "cone",
          nodes: [{ id: "cone", kind: "mesh", vertices, triangles }],
        }),
        fakeKernel(log),
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BrowserModelNodeError);
    expect(error).toMatchObject({ nodeId: "cone", reason: "validation-budget" });
    expect((error as Error).message).toMatch(
      /^\[browser-modeling-kernel\] node cone \(mesh\): Browser mesh validation budget exhausted \(more than [\d,]+ [a-z ]+\); use fewer vertices/,
    );
    expect((error as Error).message).not.toContain("Browser mesh is invalid");
  });

  it("leaves backend and WASM failures unattributed so they stay unavailable", () => {
    const log: string[] = [];
    const wasmAbort = new Error("RuntimeError: Aborted()");
    const kernel = {
      ...fakeKernel(log),
      cube: () => {
        throw wasmAbort;
      },
    };
    expect(() =>
      evaluateBrowserModelRecipe(
        parseBrowserModelRecipe({
          version: 1,
          revision: 0,
          output: "box",
          nodes: [{ id: "box", kind: "box", size: [1, 1, 1] }],
        }),
        kernel,
      ),
    ).toThrow(wasmAbort);

    const composeAbort = {
      ...fakeKernel(log),
      compose: () => {
        throw wasmAbort;
      },
    };
    let error: unknown;
    try {
      evaluateBrowserModelRecipe(
        parseBrowserModelRecipe({
          version: 1,
          revision: 0,
          output: "array",
          nodes: [
            { id: "box", kind: "box", size: [1, 1, 1] },
            { id: "array", kind: "linear-array", input: "box", count: 2, offset: [3, 0, 0] },
          ],
        }),
        composeAbort,
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BrowserModelGeometryError);
    expect(error).not.toBeInstanceOf(BrowserModelNodeError);
    expect((error as Error).cause).toBe(wasmAbort);
    expect(isCleanBrowserModelGeometryError(error)).toBe(false);
  });

  it("does not report a clean rejection when backend cleanup then fails", () => {
    const log: string[] = [];
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "box",
      nodes: [{ id: "box", kind: "box", size: [1, 1, 1] }],
    });
    const clean = (() => {
      try {
        evaluateBrowserModelRecipe(
          recipe,
          fakeKernel(log, triangleMesh, "NotManifold"),
        );
      } catch (error) {
        return error;
      }
    })();
    expect(isCleanBrowserModelGeometryError(clean)).toBe(true);

    // A WASM abort during cleanup may leave the backend unusable, so the
    // worker must not report itself healthy and stay pooled.
    const cleanupAbort = Error("RuntimeError: Aborted()");
    const failingCleanup: BrowserModelKernel = {
      ...fakeKernel(log, triangleMesh, "NotManifold"),
      cube: () => {
        const object = new FakeManifold("cube", log, triangleMesh, "NotManifold");
        object.delete = () => {
          throw cleanupAbort;
        };
        return object;
      },
    };
    let error: unknown;
    try {
      evaluateBrowserModelRecipe(recipe, failingCleanup);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "backend object cleanup failed after evaluation.",
    );
    expect(isCleanBrowserModelGeometryError(error)).toBe(false);
    expect(isCleanBrowserModelGeometryError((error as Error).cause)).toBe(true);
  });

  it("keeps kernel messages that already name their node", () => {
    const log: string[] = [];
    expect(() =>
      evaluateBrowserModelRecipe(
        parseBrowserModelRecipe({
          version: 1,
          revision: 0,
          output: "box",
          nodes: [{ id: "box", kind: "box", size: [1, 1, 1] }],
        }),
        fakeKernel(log, triangleMesh, "NotManifold"),
      ),
    ).toThrow(
      "[browser-modeling-kernel] node box (box): backend rejected node box with status NotManifold.",
    );
  });
});
