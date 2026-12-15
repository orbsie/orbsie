import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import Module from "manifold-3d";
import {
  browserModelKernelLimits,
  browserModelOutputLimits,
} from "../src/lib/browser-modeling-kernel";
import {
  MAX_BROWSER_MESH_TRIANGLES,
  MAX_BROWSER_MESH_VERTICES,
} from "../src/lib/browser-mesh-validation";
import {
  evaluateBrowserModelRecipeInWorker,
  type BrowserModelWorkerLike,
} from "../src/lib/browser-modeling-queue";
import {
  browserModelRecipeLimits,
  parseBrowserModelRecipe,
} from "../src/lib/browser-modeling";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import { validateGeneratedGLB } from "../src/lib/generated-glb";
import { decodeGeneratedGeometry } from "../src/lib/generated-geometry-core";
import { browserModelingInstructions } from "../src/lib/modeling-policy";

// The modeling worker loads Manifold from the app origin; under Node the
// package resolves its bundled WASM file instead.
vi.mock("manifold-3d", async (importOriginal) => {
  const actual = await importOriginal<typeof import("manifold-3d")>();
  return { ...actual, default: () => actual.default() };
});

/** The world renderer's default loader limits in generated-geometry.ts. */
const RENDER_MAX_VERTICES = 100_000;
const RENDER_MAX_GEOMETRY_BYTES = 48 * 1024 * 1024;
const MIB = 1024 * 1024;

type WorkerHandler = (event: MessageEvent) => Promise<void> | void;
let deliver: ((value: unknown) => void) | undefined;
let modelingWorker: WorkerHandler;

/** Runs the real modeling worker module in this thread. */
class LoopbackWorker implements BrowserModelWorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  postMessage(request: unknown) {
    setTimeout(() => {
      deliver = (value) => this.onmessage?.({ data: value } as MessageEvent);
      void modelingWorker({ data: request } as MessageEvent);
    }, 0);
  }
  terminate() {}
}

beforeAll(async () => {
  vi.stubGlobal("postMessage", (value: unknown) => deliver?.(value));
  await import("../src/lib/browser-modeling-worker");
  modelingWorker = globalThis.onmessage as unknown as WorkerHandler;
});

afterAll(() => {
  vi.unstubAllGlobals();
});

function inWorker(
  recipe: ReturnType<typeof parseBrowserModelRecipe>,
  newBuild = true,
) {
  return evaluateBrowserModelRecipeInWorker(
    recipe,
    new AbortController().signal,
    { workerFactory: () => new LoopbackWorker(), newBuild },
  );
}

/**
 * Separated spheres of 2,048 triangles each, plus small parts that bring the
 * total to `extra` more triangles. Closed meshes have an even triangle count,
 * so 33,332 is the largest reachable output under the 33,333 ceiling.
 */
function sphereRow(
  count: number,
  extra: {
    ball?: boolean;
    sphere?: boolean;
    boxes?: number;
    tetra?: boolean;
  } = {},
) {
  const nodes: Record<string, unknown>[] = [
    { id: "ball", kind: "sphere", radius: 0.5, segments: 64 },
    {
      id: "row",
      kind: "linear-array",
      input: "ball",
      count,
      offset: [1.5, 0, 0],
    },
  ];
  const parts = ["row"];
  if (extra.ball) {
    nodes.push({
      id: "spare",
      kind: "transform",
      input: "ball",
      position: [0, 3, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    });
    parts.push("spare");
  }
  if (extra.sphere) {
    nodes.push(
      { id: "pebble-shape", kind: "sphere", radius: 0.4, segments: 32 },
      {
        id: "pebble",
        kind: "transform",
        input: "pebble-shape",
        position: [0, 3, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
    );
    parts.push("pebble");
  }
  if (extra.boxes) {
    nodes.push(
      { id: "crate", kind: "box", size: [0.5, 0.5, 0.5] },
      {
        id: "crates-start",
        kind: "transform",
        input: "crate",
        position: [0, -3, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: "crates",
        kind: "linear-array",
        input: "crates-start",
        count: extra.boxes,
        offset: [1, 0, 0],
      },
    );
    parts.push("crates");
  }
  if (extra.tetra) {
    nodes.push({
      id: "shard",
      kind: "mesh",
      vertices: [
        [0, 0, 5],
        [1, 0, 5],
        [0, 1, 5],
        [0, 0, 6],
      ],
      triangles: [
        [0, 2, 1],
        [0, 1, 3],
        [0, 3, 2],
        [1, 2, 3],
      ],
    });
    parts.push("shard");
  }
  nodes.push({ id: "out", kind: "compose", inputs: parts });
  return parseBrowserModelRecipe({
    version: 1,
    revision: 0,
    output: "out",
    nodes,
  });
}

/** Grow a GLB's JSON chunk with trailing spaces to an exact total size. */
function padGLB(glb: Uint8Array, totalBytes: number) {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLength = view.getUint32(12, true);
  const extra = totalBytes - glb.byteLength;
  expect(extra % 4).toBe(0);
  const padded = new Uint8Array(totalBytes);
  padded.set(glb.subarray(0, 20 + jsonLength), 0);
  padded.fill(0x20, 20 + jsonLength, 20 + jsonLength + extra);
  padded.set(glb.subarray(20 + jsonLength), 20 + jsonLength + extra);
  const out = new DataView(padded.buffer);
  out.setUint32(8, totalBytes, true);
  out.setUint32(12, jsonLength + extra, true);
  return padded;
}

describe("browser model budget parity", () => {
  it("builds, bakes, validates, and decodes an output at the triangle ceiling", async () => {
    const recipe = sphereRow(16, { sphere: true, boxes: 4, tetra: true });
    const evaluation = await inWorker(recipe);
    expect(evaluation.statistics.triangles).toBe(
      browserModelOutputLimits.maxTriangles - 1,
    );
    const glb = bakeBrowserModelGLB(evaluation, { color: "#6ead60" });
    expect(glb.byteLength).toBeLessThanOrEqual(2 * MIB);
    expect(() => validateGeneratedGLB(glb, evaluation.bounds)).not.toThrow();
    const geometry = await decodeGeneratedGeometry(
      glb,
      createHash("sha256").update(glb).digest("hex"),
      RENDER_MAX_VERTICES,
      RENDER_MAX_GEOMETRY_BYTES,
    );
    try {
      expect(geometry.index?.count ?? geometry.attributes.position.count).toBe(
        evaluation.indices.length,
      );
    } finally {
      geometry.dispose();
    }
  });

  it("rejects 34,816 triangles in the worker with the measured count and the limit", async () => {
    const error = await inWorker(sphereRow(16, { ball: true })).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toMatchObject({
      code: "geometry",
      reason: "triangle-budget",
      nodeId: "out",
    });
    expect((error as Error).message).toBe(
      "[browser-modeling-kernel] node out: 34,816 triangles > 33,333 output triangle budget; lower segments, subdivisions, or copy count.",
    );
  });

  it("rejects a 2,000 m output for new builds and still rebuilds saved ones", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "wall",
      nodes: [
        { id: "slab", kind: "box", size: [100, 1, 1] },
        {
          id: "wall",
          kind: "transform",
          input: "slab",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [20, 1, 1],
        },
      ],
    });
    const saved = evaluateManifoldBrowserModelRecipe(recipe, wasm);
    expect(saved.bounds.max[0] - saved.bounds.min[0]).toBeCloseTo(2_000, 3);
    const error = await inWorker(recipe).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toMatchObject({
      code: "geometry",
      reason: "model-extent",
      nodeId: "wall",
    });
    expect((error as Error).message).toContain(
      "output reaches 1,000 m > ±100 m model space",
    );
    await expect(inWorker(recipe, false)).resolves.toMatchObject({
      statistics: { triangles: 12 },
    });

    const edge = parseBrowserModelRecipe({
      ...recipe,
      nodes: [
        { id: "slab", kind: "box", size: [100, 1, 1] },
        {
          id: "wall",
          kind: "transform",
          input: "slab",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [2, 1, 1],
        },
      ],
    });
    await expect(inWorker(edge)).resolves.toMatchObject({
      bounds: { min: [-100, -0.5, -0.5], max: [100, 0.5, 0.5] },
    });
  });

  it("enforces the 2 MiB baked GLB limit it states", async () => {
    const wasm = await Module();
    wasm.setup();
    const evaluation = evaluateManifoldBrowserModelRecipe(
      parseBrowserModelRecipe({
        version: 1,
        revision: 0,
        output: "box",
        nodes: [{ id: "box", kind: "box", size: [1, 1, 1] }],
      }),
      wasm,
    );
    const glb = bakeBrowserModelGLB(evaluation, { color: "#6ead60" });
    expect(() => validateGeneratedGLB(padGLB(glb, 2 * MIB))).not.toThrow();
    expect(() => validateGeneratedGLB(padGLB(glb, 2 * MIB + 4))).toThrow(
      /size budget/,
    );
  });

  it("states every enforced number in the modeling prompt", () => {
    const text = browserModelingInstructions;
    const count = (value: number) => value.toLocaleString("en-US");
    const deformation =
      /move the input's own vertices when it is one closed shell within ([\d,]+) vertices and ([\d,]+) triangles; .* within the ([\d,]+)-triangle output limit/.exec(
        text,
      );
    expect(deformation?.slice(1)).toEqual([
      count(MAX_BROWSER_MESH_VERTICES),
      count(MAX_BROWSER_MESH_TRIANGLES),
      count(browserModelOutputLimits.maxTriangles),
    ]);
    const intermediate =
      /the evaluator's ([\d,]+)-triangle and (\d+) MiB intermediate mesh limits/.exec(
        text,
      );
    expect(intermediate?.slice(1)).toEqual([
      count(browserModelKernelLimits.maxTriangles),
      String(browserModelKernelLimits.maxMeshBytes / MIB),
    ]);
    const output =
      /The final output must stay within ([\d,]+) triangles and ±(\d+) meters, and the baked GLB within (\d+) MiB\./.exec(
        text,
      );
    expect(output?.slice(1)).toEqual([
      count(browserModelOutputLimits.maxTriangles),
      String(browserModelOutputLimits.maxExtentMeters),
      "2",
    ]);
    expect(text).toContain(
      `Mesh nodes use 4–${browserModelRecipeLimits.maxMeshVertices} finite Y-up vertices`,
    );
    expect(browserModelRecipeLimits.maxMeshVertices).toBe(
      MAX_BROWSER_MESH_VERTICES,
    );
    expect(browserModelRecipeLimits.maxMeshTriangles).toBe(
      MAX_BROWSER_MESH_TRIANGLES,
    );
    // The output ceiling is the GLB validator's 100,000 index corners.
    expect(browserModelOutputLimits.maxTriangles).toBe(Math.floor(100_000 / 3));
  });
});
