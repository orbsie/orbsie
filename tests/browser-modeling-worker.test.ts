import { afterEach, describe, expect, it, vi } from "vitest";
import { parseBrowserModelRecipe } from "../src/lib/browser-modeling";

/** Scripted failures for the next Manifold loads, consumed in order. */
const loads = vi.hoisted(() => ({
  calls: 0,
  next: [] as ("download" | "setup")[],
}));

// The worker loads Manifold from the app origin; under Node the package
// resolves its bundled WASM file instead.
vi.mock("manifold-3d", async (importOriginal) => {
  const actual = await importOriginal<typeof import("manifold-3d")>();
  return {
    ...actual,
    default: () => {
      loads.calls += 1;
      const failure = loads.next.shift();
      if (failure === "download")
        return Promise.reject(new Error("Failed to fetch manifold.wasm"));
      if (failure === "setup")
        return Promise.resolve({
          setup() {
            throw new Error("Manifold setup failed");
          },
        });
      return actual.default();
    },
  };
});

const recipe = parseBrowserModelRecipe({
  version: 1,
  revision: 2,
  output: "box",
  nodes: [{ id: "box", kind: "box", size: [1, 1, 1] }],
});

function evaluate(jobId: string) {
  return { type: "evaluate", jobId, recipe };
}

/** Load a fresh copy of the worker module with its own Manifold state. */
async function freshWorker() {
  vi.resetModules();
  loads.calls = 0;
  const posted: { type: string; [key: string]: unknown }[] = [];
  vi.stubGlobal("postMessage", (value: (typeof posted)[number]) =>
    posted.push(value),
  );
  await import("../src/lib/browser-modeling-worker");
  const handler = globalThis.onmessage as unknown as (
    event: MessageEvent,
  ) => Promise<void>;
  return {
    posted,
    send: (data: unknown) => handler({ data } as MessageEvent),
  };
}

afterEach(() => {
  loads.next.length = 0;
  vi.unstubAllGlobals();
});

describe("browser modeling worker module", () => {
  it("acknowledges warm at once and reuses its Manifold load for the first job", async () => {
    const worker = await freshWorker();
    const warming = worker.send({ type: "warm" });
    // The acknowledgement is posted before the load, so it always precedes
    // a job result on the same worker.
    expect(worker.posted).toEqual([{ type: "warm" }]);
    await warming;
    expect(loads.calls).toBe(1);
    expect(worker.posted).toHaveLength(1);

    await worker.send(evaluate("job-1"));
    expect(worker.posted[1]).toMatchObject({
      type: "result",
      jobId: "job-1",
      revision: 2,
      statistics: { triangles: 12 },
    });
    expect(loads.calls).toBe(1);
  });

  it("answers a failed warm-up with only its acknowledgement and loads again for the job", async () => {
    const worker = await freshWorker();
    loads.next.push("download");
    await worker.send({ type: "warm" });
    expect(worker.posted).toEqual([{ type: "warm" }]);

    await worker.send(evaluate("job-1"));
    expect(worker.posted[1]).toMatchObject({ type: "result", jobId: "job-1" });
    expect(loads.calls).toBe(2);
  });

  it.each(["download", "setup"] as const)(
    "retries Manifold after a failed %s instead of caching the rejection",
    async (failure) => {
      const worker = await freshWorker();
      loads.next.push(failure);
      await worker.send(evaluate("job-1"));
      expect(worker.posted).toHaveLength(1);
      const [rejected] = worker.posted;
      expect(rejected).toMatchObject({ type: "error", jobId: "job-1" });
      // An infrastructure failure is never reported as a healthy worker.
      expect(rejected).not.toHaveProperty("healthy");
      expect(rejected).not.toHaveProperty("code");

      await worker.send(evaluate("job-2"));
      expect(worker.posted[1]).toMatchObject({
        type: "result",
        jobId: "job-2",
      });
      expect(loads.calls).toBe(2);
    },
  );

  it("reports a clean geometry rejection as healthy with its reason and node", async () => {
    const worker = await freshWorker();
    await worker.send({
      type: "evaluate",
      jobId: "job-1",
      recipe: parseBrowserModelRecipe({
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
            scale: [3, 1, 1],
          },
        ],
      }),
      newBuild: true,
    });
    expect(worker.posted).toEqual([
      expect.objectContaining({
        type: "error",
        jobId: "job-1",
        code: "model-extent",
        nodeId: "wall",
        healthy: true,
      }),
    ]);
  });
});
