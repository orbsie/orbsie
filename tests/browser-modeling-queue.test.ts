import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BROWSER_MODEL_MAX_PENDING,
  evaluateBrowserModelRecipeInWorker,
  prewarmBrowserModeling,
  type BrowserModelWorkerLike,
} from "../src/lib/browser-modeling-queue";
import { parseBrowserModelRecipe } from "../src/lib/browser-modeling";
import type {
  BrowserModelWorkerRequest,
  BrowserModelWorkerResponse,
  BrowserModelWorkerSuccess,
  BrowserModelWorkerWarmReply,
} from "../src/lib/browser-modeling-worker";

const recipe = parseBrowserModelRecipe({
  version: 1,
  revision: 3,
  output: "box",
  nodes: [{ id: "box", kind: "box", size: [2, 2, 2] }],
});

const positions = new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]);
const indices = new Uint32Array([0, 1, 2]);

class FakeWorker implements BrowserModelWorkerLike {
  static instances: FakeWorker[] = [];
  onmessage:
    | ((
        event: MessageEvent<
          BrowserModelWorkerResponse | BrowserModelWorkerWarmReply
        >,
      ) => void)
    | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  readonly terminate = vi.fn();
  readonly postMessage = vi.fn((message: BrowserModelWorkerRequest) => {
    this.request = message;
  });
  request?: BrowserModelWorkerRequest;

  constructor() {
    FakeWorker.instances.push(this);
  }

  emit(response: BrowserModelWorkerResponse | BrowserModelWorkerWarmReply) {
    this.onmessage?.({
      data: response,
    } as MessageEvent<BrowserModelWorkerResponse>);
  }

  emitError() {
    this.onerror?.({ message: "failed" } as ErrorEvent);
  }

  reject(fields: Record<string, unknown> = {}) {
    const request = this.request!;
    this.emit({
      type: "error",
      jobId: request.jobId,
      revision: request.recipe.revision,
      error:
        "[browser-modeling-kernel] node box (box): Browser mesh is invalid. open-edge: edge 1-2 has one triangle.",
      ...fields,
    } as BrowserModelWorkerResponse);
  }
}

const workerFactory = () => new FakeWorker();
const controllers: AbortController[] = [];
const promises: Promise<unknown>[] = [];

function start(
  overrides: Parameters<typeof evaluateBrowserModelRecipeInWorker>[2] = {},
  input = recipe,
) {
  const controller = new AbortController();
  const promise = evaluateBrowserModelRecipeInWorker(input, controller.signal, {
    workerFactory,
    ...overrides,
  });
  controllers.push(controller);
  promises.push(promise);
  return { controller, promise };
}

function success(
  worker: FakeWorker,
  overrides: Partial<BrowserModelWorkerSuccess> = {},
) {
  const request = worker.request!;
  worker.emit({
    type: "result",
    jobId: request.jobId,
    revision: request.recipe.revision,
    vertices: positions,
    indices,
    bounds: { min: [-1, -1, 0], max: [1, 1, 0] },
    statistics: {
      triangles: 1,
      vertices: 3,
      bytes: positions.byteLength + indices.byteLength,
    },
    ...overrides,
  } as BrowserModelWorkerResponse);
}

afterEach(async () => {
  for (const controller of controllers) controller.abort();
  await Promise.allSettled(promises);
  controllers.length = 0;
  promises.length = 0;
  FakeWorker.instances = [];
  vi.useRealTimers();
});

describe("browser modeling worker queue", () => {
  it("starts one worker, transfers a typed result, and validates its shape", async () => {
    const job = start();
    expect(FakeWorker.instances).toHaveLength(1);
    const worker = FakeWorker.instances[0];
    expect(worker.request).toMatchObject({ type: "evaluate", recipe });
    success(worker);
    const result = await job.promise;
    expect(result.vertices).toBe(positions);
    expect(result.indices).toBe(indices);
    expect(result.statistics).toEqual({
      triangles: 1,
      vertices: 3,
      bytes: positions.byteLength + indices.byteLength,
    });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("accepts a complete material span from the worker", async () => {
    const job = start();
    success(FakeWorker.instances[0], {
      materialSpans: [
        {
          startIndex: 0,
          indexCount: 3,
          material: { id: "paint", color: "#abcdef" },
        },
      ] as unknown as BrowserModelWorkerSuccess["materialSpans"],
    });
    await expect(job.promise).resolves.toMatchObject({
      materialSpans: [
        {
          startIndex: 0,
          indexCount: 3,
          material: {
            id: "paint",
            color: "#abcdef",
            roughness: 0.76,
            metalness: 0.02,
          },
        },
      ],
    });
  });

  it("allows one active job and bounds pending work", async () => {
    const first = start();
    const waiting = Array.from({ length: BROWSER_MODEL_MAX_PENDING }, () =>
      start(),
    );
    await expect(start().promise).rejects.toMatchObject({ code: "queue-full" });
    expect(FakeWorker.instances).toHaveLength(1);
    first.controller.abort();
    await expect(first.promise).rejects.toMatchObject({ code: "aborted" });
    for (const job of waiting) job.controller.abort();
    await Promise.all(
      waiting.map((job) =>
        expect(job.promise).rejects.toMatchObject({ code: "aborted" }),
      ),
    );
  });

  it("overlaps two opted-in jobs and replaces only the cancelled worker", async () => {
    const first = start({ allowParallel: true });
    const second = start({ allowParallel: true }, { ...recipe, revision: 4 });
    const third = start({ allowParallel: true }, { ...recipe, revision: 5 });
    expect(FakeWorker.instances).toHaveLength(2);
    const [firstWorker, secondWorker] = FakeWorker.instances;
    expect(firstWorker.request?.recipe.revision).toBe(3);
    expect(secondWorker.request?.recipe.revision).toBe(4);

    first.controller.abort();
    await expect(first.promise).rejects.toMatchObject({ code: "aborted" });
    expect(firstWorker.terminate).toHaveBeenCalledOnce();
    expect(secondWorker.terminate).not.toHaveBeenCalled();
    expect(FakeWorker.instances).toHaveLength(3);
    const thirdWorker = FakeWorker.instances[2];
    expect(thirdWorker.request?.recipe.revision).toBe(5);

    for (const [worker, job] of [
      [thirdWorker, third],
      [secondWorker, second],
    ] as const) {
      success(worker);
      await expect(job.promise).resolves.toMatchObject({
        statistics: { triangles: 1 },
      });
      expect(worker.terminate).toHaveBeenCalledOnce();
    }
  });

  it("keeps a default job exclusive and preserves the queue order", async () => {
    const first = start({ allowParallel: true });
    const second = start();
    const third = start({ allowParallel: true });
    expect(FakeWorker.instances).toHaveLength(1);

    success(FakeWorker.instances[0]);
    await first.promise;
    expect(FakeWorker.instances).toHaveLength(2);

    success(FakeWorker.instances[1]);
    await second.promise;
    expect(FakeWorker.instances).toHaveLength(3);

    success(FakeWorker.instances[2]);
    await expect(third.promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });
  });

  it("removes only the queued cancellation and ignores stale active output", async () => {
    const first = start();
    const second = start();
    const third = start();
    const firstWorker = FakeWorker.instances[0];
    const staleHandler = firstWorker.onmessage;
    second.controller.abort();
    first.controller.abort();
    await expect(first.promise).rejects.toMatchObject({ code: "aborted" });
    expect(FakeWorker.instances).toHaveLength(2);
    const thirdWorker = FakeWorker.instances[1];
    staleHandler?.({
      data: {
        type: "result",
        jobId: firstWorker.request!.jobId,
        revision: recipe.revision,
        vertices: positions,
        indices,
        bounds: { min: [-1, -1, 0], max: [1, 1, 0] },
        statistics: { triangles: 1, vertices: 3, bytes: 48 },
      },
    } as MessageEvent<BrowserModelWorkerResponse>);
    success(thirdWorker);
    await expect(second.promise).rejects.toMatchObject({ code: "aborted" });
    await expect(third.promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });
  });

  it("times out, terminates the worker, and recovers for the next job", async () => {
    vi.useFakeTimers();
    const first = start({ deadlineMs: 10 });
    vi.advanceTimersByTime(10);
    await expect(first.promise).rejects.toMatchObject({ code: "timeout" });
    expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce();
    const second = start();
    success(FakeWorker.instances[1]);
    await expect(second.promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });
  });

  it("recovers when the worker reports an execution error", async () => {
    const first = start();
    FakeWorker.instances[0].emitError();
    await expect(first.promise).rejects.toMatchObject({ code: "worker" });
    const second = start();
    success(FakeWorker.instances[1]);
    await expect(second.promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });
  });

  it("surfaces a clean geometry rejection with its reason and node", async () => {
    const first = start();
    FakeWorker.instances[0].reject({
      code: "open-edge",
      nodeId: "box",
      healthy: true,
    });
    await expect(first.promise).rejects.toMatchObject({
      name: "BrowserModelWorkerError",
      code: "geometry",
      reason: "open-edge",
      nodeId: "box",
      message: expect.stringMatching(/^\[browser-modeling-kernel\] node box /),
    });
  });

  it.each([
    ["a non-boolean health flag", { healthy: "yes" }],
    ["an unsafe reason code", { code: "Open Edge!", healthy: true }],
    ["an unsafe node ID", { nodeId: "a b", healthy: true }],
  ])("rejects %s as a protocol error", async (_label, fields) => {
    const first = start();
    FakeWorker.instances[0].reject(fields);
    await expect(first.promise).rejects.toMatchObject({ code: "protocol" });
  });

  it("passes bounded warnings through and rejects malformed ones", async () => {
    const warned = start();
    success(FakeWorker.instances[0], {
      warnings: [
        "node box: merged touching or overlapping a, b into one solid with union.",
      ],
    });
    await expect(warned.promise).resolves.toMatchObject({
      warnings: [expect.stringContaining("merged touching")],
    });
    for (const warnings of [
      Array.from({ length: 9 }, () => "w"),
      ["x".repeat(201)],
      [""],
      [3],
    ]) {
      const job = start();
      success(FakeWorker.instances.at(-1)!, {
        warnings,
      } as unknown as Partial<BrowserModelWorkerSuccess>);
      await expect(job.promise).rejects.toMatchObject({ code: "protocol" });
    }
  });

  it("forwards the new-build flag only when requested", async () => {
    const rebuild = start();
    expect(FakeWorker.instances[0].request).not.toHaveProperty("newBuild");
    success(FakeWorker.instances[0]);
    await rebuild.promise;
    const fresh = start({ newBuild: true });
    expect(FakeWorker.instances[1].request).toMatchObject({ newBuild: true });
    success(FakeWorker.instances[1]);
    await fresh.promise;
  });

  it.each([
    ["job ID", { jobId: "stale-job" }],
    ["revision", { revision: recipe.revision + 1 }],
  ])("rejects a wrong %s and recovers", async (_label, mismatch) => {
    const first = start();
    success(FakeWorker.instances[0], mismatch);
    await expect(first.promise).rejects.toMatchObject({ code: "protocol" });
    const second = start();
    success(FakeWorker.instances[1]);
    await expect(second.promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });
  });

  it.each([
    ["non-finite vertices", { vertices: new Float32Array([NaN, 0, 0]) }],
    ["out-of-range index", { indices: new Uint32Array([0, 1, 9]) }],
    [
      "false bounds",
      {
        bounds: {
          min: [-2, -1, 0] as [number, number, number],
          max: [1, 1, 0] as [number, number, number],
        },
      },
    ],
    [
      "empty mesh",
      { vertices: new Float32Array(), indices: new Uint32Array() },
    ],
  ])("rejects malformed %s and recovers", async (_label, malformed) => {
    const first = start();
    success(FakeWorker.instances[0], malformed);
    await expect(first.promise).rejects.toMatchObject({ code: "protocol" });
    const second = start();
    success(FakeWorker.instances[1]);
    await expect(second.promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });
  });

  it.each([
    ["a gap", [{ startIndex: 0, indexCount: 2 }]],
    [
      "an unaligned span",
      [
        {
          startIndex: 0,
          indexCount: 2,
          material: { id: "paint", color: "#abcdef" },
        },
      ],
    ],
    [
      "invalid material values",
      [
        {
          startIndex: 0,
          indexCount: 3,
          material: {
            id: "paint",
            color: "#abc",
            roughness: 1.5,
            metalness: 0,
          },
        },
      ],
    ],
  ])("rejects material spans with %s", async (_label, materialSpans) => {
    const job = start();
    success(FakeWorker.instances[0], {
      materialSpans:
        materialSpans as unknown as BrowserModelWorkerSuccess["materialSpans"],
    });
    await expect(job.promise).rejects.toMatchObject({ code: "protocol" });
  });

  it("snapshots the recipe and validates options before starting work", async () => {
    const holding = start();
    const mutable = {
      version: 1 as const,
      revision: 3,
      output: "box",
      nodes: [
        {
          id: "box",
          kind: "box" as const,
          size: [2, 2, 2] as [number, number, number],
        },
      ],
    };
    const controller = new AbortController();
    const promise = evaluateBrowserModelRecipeInWorker(
      mutable,
      controller.signal,
      {
        workerFactory,
      },
    );
    mutable.nodes[0].size[0] = 99;
    expect(FakeWorker.instances).toHaveLength(1);
    holding.controller.abort();
    await expect(holding.promise).rejects.toMatchObject({ code: "aborted" });
    expect(FakeWorker.instances[1].request?.recipe.nodes[0]).toMatchObject({
      size: [2, 2, 2],
    });
    success(FakeWorker.instances[1]);
    await expect(promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });

    await expect(
      evaluateBrowserModelRecipeInWorker(recipe, new AbortController().signal, {
        workerFactory,
        deadlineMs: DEFAULT_TEST_DEADLINE + 1,
      }),
    ).rejects.toThrow("deadlineMs");
    const recovery = start();
    success(FakeWorker.instances[2]);
    await expect(recovery.promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });
  });
});

const DEFAULT_TEST_DEADLINE = 15_000;

describe("the default browser worker pool", () => {
  function setup() {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", FakeWorker);
    return (input = recipe, overrides: Parameters<typeof start>[0] = {}) =>
      start({ workerFactory: undefined, ...overrides }, input);
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reuses the warm worker for a follow-up and terminates it after the idle interval", async () => {
    const next = setup();
    const first = next();
    const [worker] = FakeWorker.instances;
    success(worker);
    await first.promise;

    const followUp = next({ ...recipe, revision: 4 });
    expect(FakeWorker.instances).toEqual([worker]);
    expect(worker.request?.recipe.revision).toBe(4);
    success(worker);
    await followUp.promise;
    expect(worker.terminate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(30_000);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("replaces a cancelled warm worker without accepting its old response", async () => {
    const next = setup();
    const first = next();
    const [worker] = FakeWorker.instances;
    success(worker);
    await first.promise;

    const cancelled = next();
    const stale = worker.onmessage;
    const rejection = expect(cancelled.promise).rejects.toMatchObject({
      code: "aborted",
    });
    cancelled.controller.abort();
    await rejection;
    expect(worker.terminate).toHaveBeenCalledOnce();

    const subsequent = next();
    const replacement = FakeWorker.instances[1];
    stale?.({
      data: null,
    } as unknown as MessageEvent<BrowserModelWorkerResponse>);
    success(replacement);
    await expect(subsequent.promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });
    vi.advanceTimersByTime(30_000);
    expect(replacement.terminate).toHaveBeenCalledOnce();
  });

  it("keeps the pooled worker after a clean geometry rejection", async () => {
    const next = setup();
    const rejected = next();
    const [worker] = FakeWorker.instances;
    worker.reject({ code: "open-edge", nodeId: "box", healthy: true });
    await expect(rejected.promise).rejects.toMatchObject({ code: "geometry" });
    expect(worker.terminate).not.toHaveBeenCalled();

    const retry = next({ ...recipe, revision: 4 });
    expect(FakeWorker.instances).toEqual([worker]);
    expect(worker.request?.recipe.revision).toBe(4);
    success(worker);
    await expect(retry.promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });
    vi.advanceTimersByTime(30_000);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "a WASM abort reported without the health flag",
      (worker: FakeWorker) =>
        worker.reject({
          error:
            "RuntimeError: Aborted(). Build with -sASSERTIONS for more info.",
        }),
    ],
    ["an uncaught worker error", (worker: FakeWorker) => worker.emitError()],
  ])("recycles the pooled worker after %s", async (_label, fail) => {
    const next = setup();
    const failed = next();
    const [worker] = FakeWorker.instances;
    fail(worker);
    await expect(failed.promise).rejects.toMatchObject({ code: "worker" });
    expect(worker.terminate).toHaveBeenCalledOnce();

    const retry = next({ ...recipe, revision: 4 });
    expect(FakeWorker.instances).toHaveLength(2);
    success(FakeWorker.instances[1]);
    await retry.promise;
    vi.advanceTimersByTime(30_000);
    expect(FakeWorker.instances[1].terminate).toHaveBeenCalledOnce();
  });

  it("prewarms one pooled worker that the first job then reuses", async () => {
    const next = setup();
    prewarmBrowserModeling();
    prewarmBrowserModeling();
    expect(FakeWorker.instances).toHaveLength(1);
    const [worker] = FakeWorker.instances;
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "warm" });

    const first = next();
    expect(FakeWorker.instances).toEqual([worker]);
    success(worker);
    await first.promise;
    vi.advanceTimersByTime(30_000);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("keeps a prewarmed worker through its warm acknowledgement", async () => {
    const next = setup();
    prewarmBrowserModeling();
    const [worker] = FakeWorker.instances;
    // Acknowledged while idle: not mistaken for a stray message.
    worker.emit({ type: "warm" });
    expect(worker.terminate).not.toHaveBeenCalled();
    const first = next();
    expect(FakeWorker.instances).toEqual([worker]);
    success(worker);
    await first.promise;

    // Acknowledged while the first job runs: the job keeps waiting.
    vi.advanceTimersByTime(30_000);
    prewarmBrowserModeling();
    const prewarmed = FakeWorker.instances[1];
    const second = next();
    expect(prewarmed.request?.type).toBe("evaluate");
    prewarmed.emit({ type: "warm" });
    success(prewarmed);
    await expect(second.promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });
    expect(prewarmed.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(prewarmed.terminate).toHaveBeenCalledOnce();
  });

  it("ignores a stale worker script's rejection of the warm message once", async () => {
    const next = setup();
    prewarmBrowserModeling();
    const [worker] = FakeWorker.instances;
    const staleReply = {
      type: "error",
      jobId: "",
      revision: -1,
      error: "Browser modeling worker received an invalid request.",
    } as const;
    // The first job is queued behind warm while the old script loads.
    const first = next();
    worker.emit(staleReply);
    success(worker);
    await expect(first.promise).resolves.toMatchObject({
      statistics: { triangles: 1 },
    });

    // Only the first reply can answer warm; later ones fail the job.
    const second = next({ ...recipe, revision: 4 });
    expect(FakeWorker.instances).toEqual([worker]);
    worker.emit(staleReply);
    await expect(second.promise).rejects.toMatchObject({ code: "protocol" });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("lets an unused prewarmed worker expire", () => {
    setup();
    prewarmBrowserModeling();
    const [worker] = FakeWorker.instances;
    vi.advanceTimersByTime(30_000);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("only uses a ready worker a bounded number of times", async () => {
    const next = setup();
    const first = next();
    const [worker] = FakeWorker.instances;
    success(worker);
    await first.promise;
    for (let revision = 1; revision < 16; revision++) {
      const job = next({ ...recipe, revision });
      expect(FakeWorker.instances).toEqual([worker]);
      success(worker);
      await job.promise;
    }
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
