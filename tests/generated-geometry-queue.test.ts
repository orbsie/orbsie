import { afterEach, expect, it, vi } from "vitest";
import { BufferGeometry } from "three";
import { GeneratedGeometryLoader } from "../src/lib/generated-geometry";
import { prepareGeneratedGeometry } from "../src/lib/generated-geometry-queue";
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  onmessageerror?: () => void;
  terminate = vi.fn();
  postMessage =
    vi.fn<(message: { type?: string }, transfer?: Transferable[]) => void>();
  constructor() {
    FakeWorker.instances.push(this);
  }
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  FakeWorker.instances = [];
});
function setup() {
  vi.stubGlobal("window", {});
  vi.stubGlobal("Worker", FakeWorker);
}
function start(controller = new AbortController(), includeRenderLOD = false) {
  return {
    controller,
    promise: prepareGeneratedGeometry(
      new Uint8Array(20),
      "a".repeat(64),
      100000,
      1000000,
      controller.signal,
      includeRenderLOD,
    ),
  };
}
function workerGeometry(renderLODEligible = false) {
  return {
    attributes: {
      position: {
        array: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        itemSize: 3,
        normalized: false,
      },
    },
    box: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 0 } },
    sphere: { center: { x: 0.5, y: 0.5, z: 0 }, radius: 1 },
    userData: {},
    renderLODEligible,
  };
}
function workers(type: "exact" | "render-lod") {
  return FakeWorker.instances.filter((worker) =>
    worker.postMessage.mock.calls.some(([message]) =>
      type === "exact" ? !message.type : message.type === type,
    ),
  );
}

async function waitForWorker(type: "exact" | "render-lod", index = 0) {
  return vi.waitFor(() => {
    const worker = workers(type)[index];
    expect(worker).toBeDefined();
    return worker;
  });
}

function sendDetail(worker: FakeWorker) {
  worker.onmessage?.({
    data: {
      type: "render-lod",
      geometry: workerGeometry(),
      maxDisplacement: 0.02,
      boundsDrift: 0,
      silhouetteDifference: 0.01,
    },
  });
}
it("bounds the queue and removes cancelled queued work without starting it", async () => {
  setup();
  const jobs = Array.from({ length: 9 }, () => start());
  const settled = Promise.allSettled(jobs.map((j) => j.promise));
  expect(FakeWorker.instances).toHaveLength(1);
  await expect(start().promise).rejects.toThrow("queue is full");
  for (const job of jobs.slice(1)) job.controller.abort();
  expect(FakeWorker.instances).toHaveLength(1);
  jobs[0].controller.abort();
  await settled;
  expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce();
});
it("terminates active decoding on cancellation then starts the next job", async () => {
  setup();
  const first = start(),
    second = start();
  const result = Promise.allSettled([first.promise, second.promise]);
  first.controller.abort();
  expect(FakeWorker.instances).toHaveLength(2);
  FakeWorker.instances[1].onerror?.();
  const outcomes = await result;
  expect(outcomes.every((o) => o.status === "rejected")).toBe(true);
  expect(
    FakeWorker.instances.every((w) => w.terminate.mock.calls.length === 1),
  ).toBe(true);
});
it("does not decode on the browser main thread when Worker is unavailable", async () => {
  setup();
  vi.stubGlobal("Worker", undefined);
  await expect(start().promise).rejects.toThrow("Could not start");
});
it("wraps worker-transferred attributes without recomputing their bounds", async () => {
  setup();
  const job = start();
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  FakeWorker.instances[0].onmessage?.({
    data: {
      attributes: {
        position: { array: positions, itemSize: 3, normalized: false },
      },
      box: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 0 } },
      sphere: { center: { x: 0.5, y: 0.5, z: 0 }, radius: 1 },
      userData: { sourceTransformsPreserved: true },
    },
  });
  const { geometry } = await job.promise;
  expect(geometry.getAttribute("position").array).toBe(positions);
  expect(geometry.boundingBox?.max.toArray()).toEqual([1, 1, 0]);
  geometry.dispose();
});

it("accepts exact data sent by an older combined worker", async () => {
  setup();
  const job = start(undefined, true);
  const worker = workers("exact")[0];
  const { renderLODEligible: _, ...exact } = workerGeometry();
  worker.onmessage?.({ data: { ...exact, detailPending: true } });
  const { geometry, renderLOD } = await job.promise;
  expect(geometry.getAttribute("position").count).toBe(3);
  expect(renderLOD).toBeUndefined();
  expect(worker.terminate).toHaveBeenCalledOnce();
  geometry.dispose();
});

it("delivers the exact mesh before the optional worker detail", async () => {
  setup();
  const job = start(undefined, true);
  const worker = FakeWorker.instances[0];
  const raw = workerGeometry(true);
  worker.onmessage?.({ data: raw });
  const { geometry, renderLOD } = await job.promise;
  expect(geometry.getAttribute("position").array).toBe(
    raw.attributes.position.array,
  );
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(workers("render-lod")).toHaveLength(0);
  const detailWorker = await waitForWorker("render-lod");
  expect(detailWorker.postMessage).toHaveBeenCalledWith({
    type: "render-lod",
    geometry: expect.objectContaining({ attributes: raw.attributes }),
  });
  sendDetail(detailWorker);
  const variant = await renderLOD;
  expect(variant?.maxDisplacement).toBe(0.02);
  expect(detailWorker.terminate).toHaveBeenCalledOnce();
  variant?.geometry.dispose();
  geometry.dispose();
});

it("delivers the next exact mesh while stalled detail reaches its own deadline", async () => {
  setup();
  vi.useFakeTimers();
  try {
    const first = start(undefined, true);
    const second = start();
    FakeWorker.instances[0].onmessage?.({ data: workerGeometry(true) });
    const { geometry, renderLOD } = await first.promise;
    expect(FakeWorker.instances).toHaveLength(2);
    expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce();
    FakeWorker.instances[1].onmessage?.({ data: workerGeometry() });
    const next = await second.promise;
    expect(next.geometry.getAttribute("position").count).toBe(3);
    expect(renderLOD).toBeDefined();
    await vi.advanceTimersByTimeAsync(1500);
    await expect(renderLOD).resolves.toBeUndefined();
    expect(workers("render-lod")[0].terminate).toHaveBeenCalledOnce();
    next.geometry.dispose();
    geometry.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it("defers one optional reduction without delaying further exact meshes", async () => {
  setup();
  const first = start(undefined, true);
  const second = start(undefined, true);
  const third = start(undefined, true);
  const firstWorker = workers("exact")[0];
  firstWorker.onmessage?.({ data: workerGeometry(true) });
  const initial = await first.promise;
  const firstDetail = await waitForWorker("render-lod");
  const secondWorker = workers("exact")[1];
  secondWorker.onmessage?.({ data: workerGeometry(true) });
  const next = await second.promise;
  expect(next.renderLOD).toBeDefined();
  expect(secondWorker.terminate).toHaveBeenCalledOnce();
  expect(firstDetail.terminate).not.toHaveBeenCalled();
  const thirdWorker = workers("exact")[2];
  expect(workers("render-lod")).toHaveLength(1);
  thirdWorker.onmessage?.({ data: workerGeometry(true) });
  const last = await third.promise;
  expect(last.renderLOD).toBeUndefined();
  expect(thirdWorker.terminate).toHaveBeenCalledOnce();
  sendDetail(firstDetail);
  const secondDetail = await waitForWorker("render-lod", 1);
  // Stale detail arriving after termination cannot release the next slot.
  sendDetail(firstDetail);
  expect(secondDetail.terminate).not.toHaveBeenCalled();
  sendDetail(secondDetail);
  for (const result of [initial, next]) {
    const variant = await result.renderLOD;
    expect(variant?.maxDisplacement).toBe(0.02);
    variant?.geometry.dispose();
    result.geometry.dispose();
  }
  last.geometry.dispose();
});

it("removes cancelled deferred detail while leaving the active detail available", async () => {
  setup();
  const first = start(undefined, true);
  const second = start(undefined, true);
  workers("exact")[0].onmessage?.({ data: workerGeometry(true) });
  const initial = await first.promise;
  const firstDetail = await waitForWorker("render-lod");
  workers("exact")[1].onmessage?.({ data: workerGeometry(true) });
  const next = await second.promise;
  second.controller.abort();
  await expect(next.renderLOD).resolves.toBeUndefined();
  expect(firstDetail.terminate).not.toHaveBeenCalled();
  sendDetail(firstDetail);
  (await initial.renderLOD)?.geometry.dispose();
  expect(workers("render-lod")).toHaveLength(1);
  initial.geometry.dispose();
  next.geometry.dispose();
});

it.each([
  ["cancellation", (_worker, controller) => controller.abort()],
  ["worker failure", (worker) => worker.onerror?.()],
  ["message failure", (worker) => worker.onmessageerror?.()],
  [
    "coded failure",
    (worker) =>
      worker.onmessage?.({
        data: { code: "too-large", error: "Exceeded geometry budget." },
      }),
  ],
  ["malformed response", (worker) => worker.onmessage?.({ data: null })],
] satisfies [
  string,
  (worker: FakeWorker, controller: AbortController) => void,
][])(
  "preserves delivered geometry and the next decode after optional detail %s",
  async (_case, failDetail) => {
    setup();
    const first = start(undefined, true);
    const second = start();
    const firstWorker = FakeWorker.instances[0];
    firstWorker.onmessage?.({ data: workerGeometry(true) });
    const { geometry, renderLOD } = await first.promise;
    const disposed = vi.fn();
    geometry.addEventListener("dispose", disposed);
    const detailWorker = await waitForWorker("render-lod");
    failDetail(detailWorker, first.controller);
    expect(renderLOD).toBeDefined();
    await expect(renderLOD).resolves.toBeUndefined();
    expect(detailWorker.terminate).toHaveBeenCalledOnce();
    const secondWorker = workers("exact")[1];
    expect(secondWorker.terminate).not.toHaveBeenCalled();
    secondWorker.onmessage?.({ data: workerGeometry() });
    const next = await second.promise;
    expect(disposed).not.toHaveBeenCalled();
    expect(geometry.getAttribute("position").count).toBe(3);
    next.geometry.dispose();
    geometry.dispose();
  },
);

it("reports exact worker budget errors and releases the next queued decode", async () => {
  setup();
  const first = start();
  const second = start();
  const worker = FakeWorker.instances[0];
  expect(worker.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ maxVertices: 100000, maxGeometryBytes: 1000000 }),
    expect.any(Array),
  );
  worker.onmessage?.({
    data: { code: "too-large", error: "Exceeded geometry budget." },
  });
  await expect(first.promise).rejects.toMatchObject({ code: "too-large" });
  FakeWorker.instances[1].onmessage?.({ data: workerGeometry() });
  const next = await second.promise;
  next.geometry.dispose();
});

it("keeps a second eligible mesh's deferred detail on cache hits", async () => {
  setup();
  const resolveBytes = vi.fn(async () => new Uint8Array(20));
  const loader = new GeneratedGeometryLoader({
    includeRenderLOD: true,
    resolveBytes,
  });
  const first = loader.load("a".repeat(64));
  const secondHash = "b".repeat(64);
  const second = loader.load(secondHash);
  try {
    for (let index = 0; index < 2; index++) {
      const worker = await waitForWorker("exact", index);
      const exact = workerGeometry(true);
      exact.attributes.position.array = new Float32Array(12_096 * 9);
      worker.onmessage?.({ data: exact });
    }
    const [initial, next] = await Promise.all([first, second]);
    expect(next.geometry.getAttribute("position").count).toBe(12_096 * 3);
    expect(next.renderLOD).toBeDefined();
    const cached = await loader.load(secondHash);
    expect(cached.geometry).toBe(next.geometry);
    expect(cached.renderLOD).toBe(next.renderLOD);
    expect(resolveBytes).toHaveBeenCalledTimes(2);
    sendDetail(await waitForWorker("render-lod"));
    sendDetail(await waitForWorker("render-lod", 1));
    await expect(cached.renderLOD).resolves.toHaveProperty(
      "maxDisplacement",
      0.02,
    );
    expect(next.geometry.getAttribute("position").count).toBe(12_096 * 3);
    initial.release();
    next.release();
    cached.release();
  } finally {
    loader.dispose();
  }
});

it("keeps cached detail independent of consumer signals and disposes late detail", async () => {
  setup();
  const dispose = vi.spyOn(BufferGeometry.prototype, "dispose");
  const loader = new GeneratedGeometryLoader({
    includeRenderLOD: true,
    resolveBytes: async () => new Uint8Array(20),
  });
  const hash = "a".repeat(64);
  const abandoned = new AbortController();
  const owner = new AbortController();
  const abandonedLoad = loader.load(hash, { signal: abandoned.signal });
  const first = loader.load(hash, { signal: owner.signal });
  const second = loader.load("b".repeat(64));
  abandoned.abort();
  await expect(abandonedLoad).rejects.toMatchObject({ code: "aborted" });
  const firstWorker = FakeWorker.instances[0];
  firstWorker.onmessage?.({ data: workerGeometry(true) });
  const initial = await first;
  owner.abort();
  initial.release();
  const cached = await loader.load(hash);
  expect(cached.geometry).toBe(initial.geometry);
  expect(cached.renderLOD).toBeDefined();
  sendDetail(await waitForWorker("render-lod"));
  const retained = await cached.renderLOD;
  expect(retained?.maxDisplacement).toBe(0.02);
  cached.release();

  const secondWorker = workers("exact")[1];
  secondWorker.onmessage?.({ data: workerGeometry(true) });
  const next = await second;
  expect(next.renderLOD).toBeDefined();
  const secondDetail = await waitForWorker("render-lod", 1);
  loader.dispose();
  expect(dispose.mock.contexts).toEqual([
    initial.geometry,
    retained?.geometry,
    next.geometry,
  ]);
  sendDetail(secondDetail);
  await expect(next.renderLOD).resolves.toBeUndefined();
  expect(secondDetail.terminate).toHaveBeenCalledOnce();
  next.release();
  expect(dispose.mock.contexts).toHaveLength(3);
});

it("drops deferred work as soon as its cache entry is evicted", async () => {
  setup();
  const loader = new GeneratedGeometryLoader({
    includeRenderLOD: true,
    maxCacheEntries: 2,
    resolveBytes: async () => new Uint8Array(20),
  });
  const firstHash = "a".repeat(64);
  const first = loader.load(firstHash);
  const second = loader.load("b".repeat(64));
  try {
    (await waitForWorker("exact")).onmessage?.({ data: workerGeometry(true) });
    const initial = await first;
    const firstDetail = await waitForWorker("render-lod");
    (await waitForWorker("exact", 1)).onmessage?.({
      data: workerGeometry(true),
    });
    const next = await second;
    next.release();
    (await loader.load(firstHash)).release();
    const third = loader.load("c".repeat(64));
    (await waitForWorker("exact", 2)).onmessage?.({ data: workerGeometry() });
    (await third).release();
    await expect(next.renderLOD).resolves.toBeUndefined();
    expect(firstDetail.terminate).not.toHaveBeenCalled();
    sendDetail(firstDetail);
    expect(await initial.renderLOD).toBeDefined();
    initial.release();
  } finally {
    loader.dispose();
  }
});

it("terminates a stalled worker at the deadline and releases the queue", async () => {
  setup();
  vi.useFakeTimers();
  try {
    const job = start();
    const failure = expect(job.promise).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(30000);
    await failure;
    expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
