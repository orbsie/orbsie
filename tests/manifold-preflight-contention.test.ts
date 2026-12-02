import { EventEmitter } from "node:events";
import type { WorkerOptions } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseBrowserModelRecipe } from "../src/lib/browser-modeling";
import { createManifoldPreflight } from "../src/lib/server/manifold-preflight";

const { Worker } = vi.hoisted(() => ({
  Worker:
    vi.fn<(filename: string, options: WorkerOptions) => ControlledWorker>(),
}));
vi.mock("node:worker_threads", () => ({ Worker }));

const recipe = parseBrowserModelRecipe({
  version: 1,
  revision: 0,
  output: "box",
  nodes: [{ id: "box", kind: "box", size: [1, 1, 1] }],
});
const valid = { status: "valid" };
const unavailable = { status: "unavailable" };

class ControlledWorker extends EventEmitter {
  private readonly stopped = Promise.withResolvers<number>();
  readonly terminate = vi.fn(() => this.stopped.promise);

  exit() {
    this.emit("exit", 0);
    this.stopped.resolve(0);
  }

  reply(result = valid) {
    this.emit("message", result);
    this.exit();
  }
}

describe("Node Manifold preflight contention", () => {
  const workers: ControlledWorker[] = [];
  const runs: ReturnType<typeof createManifoldPreflight>[] = [];

  function run(signal = new AbortController().signal) {
    const preflight = createManifoldPreflight(signal);
    runs.push(preflight);
    return preflight;
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    Worker.mockImplementation(function () {
      const worker = new ControlledWorker();
      workers.push(worker);
      return worker;
    });
  });

  afterEach(async () => {
    const closing = runs.splice(0).map((preflight) => preflight.close());
    for (const worker of workers.splice(0)) worker.exit();
    await Promise.all(closing);
    Worker.mockReset();
    vi.useRealTimers();
  });

  it("hands a slot to the waiting validation only after the old worker exits", async () => {
    const first = run();
    const waiting = run();
    const active = [first.validate(recipe), run().validate(recipe)];
    const queued = waiting.validate(recipe);
    const settled = vi.fn();
    void queued.then(settled);

    await expect(waiting.validate(recipe)).resolves.toEqual(unavailable);
    expect(settled).not.toHaveBeenCalled();
    expect(workers).toHaveLength(2);

    const closing = first.close();
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(workers).toHaveLength(2);
    vi.advanceTimersByTime(100);
    workers[0].exit();
    await closing;
    await expect(active[0]).resolves.toEqual(unavailable);

    expect(workers).toHaveLength(3);
    expect(Worker.mock.calls[2][1]).toMatchObject({
      workerData: { type: "validate", recipe },
    });
    const rejection = { status: "rejected", message: "Invalid solid." };
    workers[2].reply(rejection);
    await expect(queued).resolves.toEqual(rejection);
    workers[1].reply();
    await expect(active[1]).resolves.toEqual(valid);
    expect(Worker).toHaveBeenCalledTimes(3);
  });

  it("charges time spent waiting against the original validation deadline", async () => {
    void run().validate(recipe);
    void run().validate(recipe);
    const queued = run().validate(recipe);

    vi.advanceTimersByTime(200);
    workers[0].reply();
    expect(workers).toHaveLength(3);

    vi.advanceTimersByTime(1_799);
    expect(workers[2].terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(workers[2].terminate).toHaveBeenCalledOnce();
    workers[2].reply();
    await expect(queued).resolves.toEqual(unavailable);
  });

  it("discards late validation results even if the timeout callback has not run", async () => {
    const pending = run().validate(recipe);
    const clock = vi.spyOn(performance, "now").mockReturnValue(2_000);
    try {
      workers[0].reply();
      await expect(pending).resolves.toEqual(unavailable);
    } finally {
      clock.mockRestore();
    }
  });

  it("admits two waiters in order and keeps bakes fail-fast under contention", async () => {
    void run().validate(recipe);
    void run().validate(recipe);
    const firstWaiting = run().validate(recipe);
    const secondWaiting = run().validate(recipe);
    const bake = run();
    const job = { backend: "browser-manifold", recipe } as const;

    await expect(run().validate(recipe)).resolves.toEqual(unavailable);
    const bakeOnce = () => bake.bake(job, "#504030");
    await expect(bakeOnce()).resolves.toEqual(unavailable);
    expect(Worker).toHaveBeenCalledTimes(2);

    workers[0].reply();
    expect(Worker).toHaveBeenCalledTimes(3);
    workers[2].reply();
    await expect(firstWaiting).resolves.toEqual(valid);

    expect(Worker).toHaveBeenCalledTimes(4);
    workers[3].reply();
    await expect(secondWaiting).resolves.toEqual(valid);
    expect(Worker).toHaveBeenCalledTimes(4);

    const pending = bakeOnce();
    vi.advanceTimersByTime(3_999);
    expect(workers[4].terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(workers[4].terminate).toHaveBeenCalledOnce();
    workers[4].exit();
    await expect(pending).resolves.toEqual(unavailable);
  });

  it("expires a wait after 250 ms and allows the same request to validate again", async () => {
    void run().validate(recipe);
    const other = run().validate(recipe);
    const waiting = run();
    const queued = waiting.validate(recipe);
    const settled = vi.fn();
    void queued.then(settled);

    await vi.advanceTimersByTimeAsync(249);
    expect(settled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await expect(queued).resolves.toEqual(unavailable);
    workers[1].reply();
    await expect(other).resolves.toEqual(valid);
    expect(Worker).toHaveBeenCalledTimes(2);

    const next = waiting.validate(recipe);
    workers[2].reply();
    await expect(next).resolves.toEqual(valid);
  });

  it("removes aborted and closed waiters before either active worker exits", async () => {
    void run().validate(recipe);
    void run().validate(recipe);
    const parent = new AbortController();
    const aborted = run(AbortSignal.any([parent.signal]));
    const waiting = run();
    const queued = [aborted.validate(recipe), waiting.validate(recipe)];

    parent.abort();
    await waiting.close();
    await expect(Promise.all(queued)).resolves.toEqual([
      unavailable,
      unavailable,
    ]);
    await expect(aborted.validate(recipe)).resolves.toEqual(unavailable);
    await expect(waiting.validate(recipe)).resolves.toEqual(unavailable);
    expect(Worker).toHaveBeenCalledTimes(2);
    expect(workers[0].terminate).not.toHaveBeenCalled();
    expect(workers[1].terminate).not.toHaveBeenCalled();

    const next = run().validate(recipe);
    workers[0].reply();
    expect(Worker).toHaveBeenCalledTimes(3);
    workers[2].reply();
    await expect(next).resolves.toEqual(valid);
    expect(Worker).toHaveBeenCalledTimes(3);
  });

  it("hands off the free slot again after a queued worker fails to start", async () => {
    void run().validate(recipe);
    void run().validate(recipe);
    const waiting = run();
    const failed = waiting.validate(recipe);
    const queued = run().validate(recipe);
    Worker.mockImplementationOnce(function () {
      throw new Error("Worker start failed");
    });

    workers[0].reply();
    await expect(failed).resolves.toEqual(unavailable);
    workers[2].reply();
    await expect(queued).resolves.toEqual(valid);

    const next = waiting.validate(recipe);
    workers[3].reply();
    await expect(next).resolves.toEqual(valid);
  });
});
