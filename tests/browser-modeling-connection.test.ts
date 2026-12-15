import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  evaluate: vi.fn(),
  bake: vi.fn(),
  save: vi.fn(),
}));

vi.mock("../src/lib/browser-modeling-queue", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../src/lib/browser-modeling-queue")
  >()),
  evaluateBrowserModelRecipeInWorker: mocks.evaluate,
}));
vi.mock("../src/lib/browser-modeling-glb", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/browser-modeling-glb")>()),
  bakeBrowserModelGLB: mocks.bake,
}));
vi.mock("../src/lib/generated-models", () => ({
  saveGeneratedModel: mocks.save,
}));

let buildBrowserModel: typeof import("../src/lib/browser-modeling-connection").buildBrowserModel;

const recipe = {
  version: 1 as const,
  revision: 4,
  output: "box",
  nodes: [
    {
      id: "box",
      kind: "box" as const,
      size: [2, 2, 2] as [number, number, number],
    },
  ],
};
const evaluation = {
  vertices: new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
  indices: new Uint32Array([0, 1, 2]),
  bounds: {
    min: [-1, -1, 0] as [number, number, number],
    max: [1, 1, 0] as [number, number, number],
  },
  statistics: { triangles: 1, vertices: 3, bytes: 48 },
};
const glb = new Uint8Array([1, 2, 3]);
const metadata = {
  version: 1,
  sha256: "c".repeat(64),
  bytes: 3,
  source: "browser-manifold" as const,
  kernelVersion: "3.3.2",
  bounds: evaluation.bounds,
  createdAt: "2026-09-08T00:00:00.000Z",
};

beforeEach(async () => {
  mocks.evaluate.mockReset().mockResolvedValue(evaluation);
  mocks.bake.mockReset().mockReturnValue(glb);
  mocks.save.mockReset().mockResolvedValue(metadata);
  vi.resetModules();
  ({ buildBrowserModel } =
    await import("../src/lib/browser-modeling-connection"));
});

describe("browser modeling connection", () => {
  it("evaluates, bakes with the requested color, and saves browser provenance", async () => {
    const controller = new AbortController();
    await expect(
      buildBrowserModel(recipe, {
        color: "#d18e5a",
        signal: controller.signal,
      }),
    ).resolves.toBe(metadata);
    expect(mocks.evaluate).toHaveBeenCalledWith(recipe, controller.signal);
    expect(mocks.bake).toHaveBeenCalledWith(evaluation, { color: "#d18e5a" });
    expect(mocks.save).toHaveBeenCalledWith(glb, {
      source: "browser-manifold",
      kernelVersion: "3.3.2",
      bounds: evaluation.bounds,
    });
  });

  it("opts independent builds into parallel worker evaluation", async () => {
    const controller = new AbortController();
    await buildBrowserModel(recipe, {
      color: "#ffffff",
      signal: controller.signal,
      allowParallel: true,
    });
    expect(mocks.evaluate).toHaveBeenCalledWith(recipe, controller.signal, {
      allowParallel: true,
    });
  });

  it("forwards new builds to the worker alongside parallel opt-in", async () => {
    const controller = new AbortController();
    await buildBrowserModel(recipe, {
      color: "#ffffff",
      signal: controller.signal,
      newBuild: true,
    });
    await buildBrowserModel(
      { ...recipe, nodes: [{ ...recipe.nodes[0], size: [3, 2, 2] }] },
      {
        color: "#ffffff",
        signal: controller.signal,
        allowParallel: true,
        newBuild: true,
      },
    );
    expect(mocks.evaluate.mock.calls.map((call) => call.slice(1))).toEqual([
      [controller.signal, { newBuild: true }],
      [controller.signal, { allowParallel: true, newBuild: true }],
    ]);
  });

  it("rejects a new build beyond model space even from a cached rebuild", async () => {
    const { BrowserModelWorkerError } =
      await import("../src/lib/browser-modeling-queue");
    const farBounds = {
      min: [-1, -1, -1] as [number, number, number],
      max: [1, 150, 1] as [number, number, number],
    };
    mocks.evaluate.mockResolvedValue({ ...evaluation, bounds: farBounds });
    mocks.save.mockResolvedValue({ ...metadata, bounds: farBounds });
    const options = { color: "#d18e5a" };
    // Rebuilding a saved recipe keeps working beyond ±100 m.
    await buildBrowserModel(recipe, options);
    expect(mocks.save).toHaveBeenCalledOnce();

    // A new build of the same content hits both caches and is still checked.
    const rejection = buildBrowserModel(recipe, { ...options, newBuild: true });
    await expect(rejection).rejects.toBeInstanceOf(BrowserModelWorkerError);
    await expect(rejection).rejects.toMatchObject({
      code: "geometry",
      reason: "model-extent",
      nodeId: "box",
      message: expect.stringMatching(
        /^\[browser-modeling-kernel\] node box: output reaches beyond ±100 m model space/,
      ),
    });
    expect(mocks.evaluate).toHaveBeenCalledOnce();
    expect(mocks.bake).toHaveBeenCalledOnce();
    expect(mocks.save).toHaveBeenCalledOnce();

    // A worker that ignores newBuild, such as a stale cached script, is
    // caught after the bake as well, and nothing is persisted.
    const fresh = {
      ...recipe,
      nodes: [
        { ...recipe.nodes[0], size: [3, 2, 2] as [number, number, number] },
      ],
    };
    await expect(
      buildBrowserModel(fresh, { ...options, newBuild: true }),
    ).rejects.toMatchObject({ code: "geometry", reason: "model-extent" });
    expect(mocks.evaluate).toHaveBeenCalledTimes(2);
    expect(mocks.save).toHaveBeenCalledOnce();
    // Exactly ±100 m is inside model space.
    mocks.evaluate.mockResolvedValue({
      ...evaluation,
      bounds: { min: [-100, -100, -100], max: [100, 100, 100] },
    });
    await expect(
      buildBrowserModel(
        { ...recipe, nodes: [{ ...recipe.nodes[0], size: [4, 2, 2] }] },
        { ...options, newBuild: true },
      ),
    ).resolves.toMatchObject({ sha256: metadata.sha256 });
  });

  it("rejects before queueing when already aborted and does not persist", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      buildBrowserModel(recipe, {
        color: "#ffffff",
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    expect(mocks.evaluate).not.toHaveBeenCalled();
    expect(mocks.bake).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("checks cancellation after worker evaluation before baking or saving", async () => {
    let finish!: (value: typeof evaluation) => void;
    mocks.evaluate.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const controller = new AbortController();
    const building = buildBrowserModel(recipe, {
      color: "#ffffff",
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(mocks.evaluate).toHaveBeenCalledOnce());
    controller.abort();
    finish(evaluation);
    await expect(building).rejects.toThrow();
    expect(mocks.bake).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("reuses the bake after the editable revision changes and still saves the actual bytes", async () => {
    await buildBrowserModel(recipe, { color: "#d18e5a" });
    await buildBrowserModel(
      {
        output: "box",
        version: 1,
        revision: 5,
        nodes: [{ size: [2, 2, 2], kind: "box", id: "box" }],
      },
      { color: "#D18E5A" },
    );
    expect(mocks.evaluate).toHaveBeenCalledOnce();
    expect(mocks.bake).toHaveBeenCalledOnce();
    expect(mocks.save).toHaveBeenCalledTimes(2);
    expect(mocks.save.mock.calls[1]).toEqual(mocks.save.mock.calls[0]);
  });

  it("rebakes new appearance colors from the existing evaluation", async () => {
    await buildBrowserModel(recipe, { color: "#d18e5a" });
    await buildBrowserModel(recipe, { color: "#b28e5a" });
    await buildBrowserModel(recipe, { color: "#d18e5a" });
    expect(mocks.evaluate).toHaveBeenCalledOnce();
    expect(mocks.bake.mock.calls).toEqual([
      [evaluation, { color: "#d18e5a" }],
      [evaluation, { color: "#b28e5a" }],
    ]);
    expect(mocks.save).toHaveBeenCalledTimes(3);
  });

  it("evaluates changes to recipe dimensions, scale and named materials", async () => {
    const transformed = {
      ...recipe,
      output: "finish",
      nodes: [
        ...recipe.nodes,
        {
          id: "scaled",
          kind: "transform" as const,
          input: "box",
          position: [0, 0, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          scale: [1, 1, 1] as [number, number, number],
        },
        {
          id: "finish",
          kind: "material" as const,
          input: "scaled",
          color: "#444444",
          roughness: 0.8,
          metalness: 0.2,
        },
      ],
    };
    const options = { color: "#d18e5a" };
    await buildBrowserModel(transformed, options);
    await buildBrowserModel(
      {
        ...transformed,
        nodes: transformed.nodes.map((node) =>
          node.kind === "box" ? { ...node, size: [3, 2, 2] } : node,
        ),
      },
      options,
    );
    await buildBrowserModel(
      {
        ...transformed,
        nodes: transformed.nodes.map((node) =>
          node.kind === "transform" ? { ...node, scale: [1.5, 1, 1] } : node,
        ),
      },
      options,
    );
    await buildBrowserModel(
      {
        ...transformed,
        nodes: transformed.nodes.map((node) =>
          node.kind === "material" ? { ...node, roughness: 0.25 } : node,
        ),
      },
      options,
    );
    expect(mocks.evaluate).toHaveBeenCalledTimes(4);
    expect(mocks.bake).toHaveBeenCalledTimes(4);
  });

  it("validates recipes and bake color before using cached data", async () => {
    const options = { color: "#d18e5a" };
    await buildBrowserModel(recipe, options);
    await expect(
      buildBrowserModel({ ...recipe, revision: -1 }, options),
    ).rejects.toThrow();
    await expect(
      buildBrowserModel(recipe, { color: "sky blue" }),
    ).rejects.toThrow();
    expect(mocks.evaluate).toHaveBeenCalledOnce();
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it.each(["evaluate", "bake", "save"] as const)(
    "does not populate either cache after a failed %s",
    async (stage) => {
      const error = new Error(`${stage} failed`);
      if (stage === "bake")
        mocks.bake.mockImplementationOnce(() => {
          throw error;
        });
      else mocks[stage].mockRejectedValueOnce(error);
      const options = { color: "#d18e5a" };
      await expect(buildBrowserModel(recipe, options)).rejects.toThrow(
        error.message,
      );
      await expect(buildBrowserModel(recipe, options)).resolves.toBe(metadata);
      expect(mocks.evaluate).toHaveBeenCalledTimes(2);
      expect(mocks.bake).toHaveBeenCalledTimes(stage === "evaluate" ? 1 : 2);
    },
  );

  it("does not bypass a failed provenance or storage check on a bake hit", async () => {
    const options = { color: "#d18e5a" };
    await buildBrowserModel(recipe, options);
    mocks.save.mockRejectedValueOnce(new Error("Provenance conflict"));
    await expect(buildBrowserModel(recipe, options)).rejects.toThrow(
      /Provenance conflict/,
    );
    expect(mocks.evaluate).toHaveBeenCalledOnce();
    expect(mocks.bake).toHaveBeenCalledOnce();
    expect(mocks.save).toHaveBeenCalledTimes(2);
  });

  it("keeps stable diagnostics for GLB workload and storage quota failures", async () => {
    const { GeneratedGLBValidationError } =
      await import("../src/lib/generated-glb");
    const budget = new GeneratedGLBValidationError(
      "mesh workload",
      "mesh-workload",
    );
    mocks.bake.mockImplementationOnce(() => {
      throw budget;
    });
    const options = { color: "#d18e5a" };
    await expect(buildBrowserModel(recipe, options)).rejects.toMatchObject({
      cause: budget,
      failure: { stage: "asset-bake", code: "mesh-workload" },
    });
    const quota = new DOMException(
      "Private storage error",
      "QuotaExceededError",
    );
    mocks.save.mockRejectedValueOnce(quota);
    await expect(buildBrowserModel(recipe, options)).rejects.toMatchObject({
      cause: quota,
      failure: { stage: "asset-storage", code: "quota" },
    });
  });

  it("checks cancellation during storage and does not retain the aborted build", async () => {
    const controller = new AbortController();
    mocks.save.mockImplementationOnce(async () => {
      controller.abort();
      return metadata;
    });
    await expect(
      buildBrowserModel(recipe, {
        color: "#d18e5a",
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    await expect(buildBrowserModel(recipe, { color: "#d18e5a" })).resolves.toBe(
      metadata,
    );
    expect(mocks.evaluate).toHaveBeenCalledTimes(2);
    expect(mocks.bake).toHaveBeenCalledTimes(2);
  });

  it("keeps parallel misses cancellable without affecting another build", async () => {
    let finish!: (value: typeof evaluation) => void;
    mocks.evaluate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const controller = new AbortController();
    const options = { color: "#d18e5a", allowParallel: true };
    const cancelled = buildBrowserModel(recipe, {
      ...options,
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(mocks.evaluate).toHaveBeenCalledOnce());
    const other = await buildBrowserModel({ ...recipe, revision: 5 }, options);
    const cancellation = expect(cancelled).rejects.toThrow();
    controller.abort();
    finish(evaluation);
    await cancellation;
    expect(other).toBe(metadata);
    await buildBrowserModel({ ...recipe, revision: 6 }, options);
    expect(mocks.evaluate).toHaveBeenCalledTimes(2);
    expect(mocks.bake).toHaveBeenCalledOnce();
    expect(mocks.save).toHaveBeenCalledTimes(2);
  });

  it("evicts older geometry after the entry limit", async () => {
    const options = { color: "#d18e5a" };
    await buildBrowserModel(recipe, options);
    for (let index = 0; index < 24; index += 1) {
      await buildBrowserModel(
        { ...recipe, nodes: [{ ...recipe.nodes[0], size: [3 + index, 2, 2] }] },
        options,
      );
    }
    await buildBrowserModel(recipe, options);
    expect(mocks.evaluate).toHaveBeenCalledTimes(26);
    expect(mocks.bake).toHaveBeenCalledTimes(26);
  });

  it("bounds baked bytes independently of reusable evaluations", async () => {
    mocks.bake.mockReturnValue(new Uint8Array(2 * 1024 * 1024));
    for (const color of ["#000000", "#000001", "#000002", "#000003", "#000004"])
      await buildBrowserModel(recipe, { color });
    await buildBrowserModel(recipe, { color: "#000004" });
    await buildBrowserModel(recipe, { color: "#000000" });
    expect(mocks.evaluate).toHaveBeenCalledOnce();
    expect(mocks.bake).toHaveBeenCalledTimes(6);
  });

  it("does not retain a worker mesh that exceeds the evaluation cache budget", async () => {
    mocks.evaluate.mockResolvedValue({
      ...evaluation,
      vertices: new Float32Array(new ArrayBuffer(7 * 1024 * 1024), 0, 9),
    });
    await buildBrowserModel(recipe, { color: "#000000" });
    await buildBrowserModel(recipe, { color: "#000001" });
    await buildBrowserModel(recipe, { color: "#000000" });
    expect(mocks.evaluate).toHaveBeenCalledTimes(2);
    expect(mocks.bake).toHaveBeenCalledTimes(2);
  });
});
