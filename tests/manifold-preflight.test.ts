import { execFileSync } from "node:child_process";
import { Worker } from "node:worker_threads";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { parseBrowserModelRecipe } from "../src/lib/browser-modeling";
import { createManifoldPreflight } from "../src/lib/server/manifold-preflight";

function tableRecipe(topHeight: number, join: "compose" | "union" = "compose") {
  return parseBrowserModelRecipe({
    version: 1,
    revision: 0,
    output: "assembly",
    nodes: [
      { id: "base", kind: "box", size: [1, 1, 1] },
      { id: "top", kind: "box", size: [2, 0.2, 2] },
      {
        id: "raised-top",
        kind: "transform",
        input: "top",
        position: [0, topHeight, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      join === "compose"
        ? { id: "assembly", kind: "compose", inputs: ["base", "raised-top"] }
        : {
            id: "assembly",
            kind: "boolean",
            operation: "union",
            operands: ["base", "raised-top"],
          },
    ],
  });
}

describe("Node Manifold preflight", () => {
  beforeAll(() => {
    execFileSync(process.execPath, ["scripts/build-modeling-worker.mjs"]);
  });

  it("evaluates the packaged WASM and reports the browser kernel's exact rejection", async () => {
    const worker = createManifoldPreflight(new AbortController().signal);
    try {
      await expect(worker.validate(tableRecipe(0.7))).resolves.toEqual({
        status: "valid",
      });
      await expect(worker.validate(tableRecipe(0.6))).resolves.toEqual({
        status: "rejected",
        message:
          "[browser-modeling-kernel] node assembly contains touching or overlapping solids.",
      });
      await expect(
        worker.validate(tableRecipe(0.58, "union")),
      ).resolves.toEqual({
        status: "valid",
      });
    } finally {
      await worker.close();
    }
  });

  it("preserves geometry errors raised while creating profiles", async () => {
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "beveled",
      nodes: [
        {
          id: "beveled",
          kind: "bevel",
          profile: [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ],
          depth: 1,
          radius: 1,
        },
      ],
    });
    const worker = createManifoldPreflight(new AbortController().signal);
    try {
      await expect(worker.validate(recipe)).resolves.toEqual({
        status: "rejected",
        message: "Bevel radius must be less than half the extrusion depth.",
      });
    } finally {
      await worker.close();
    }
  });

  it("terminates a worker on timeout or request cancellation", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const terminate = vi.spyOn(Worker.prototype, "terminate");
    const controller = new AbortController();
    const worker = createManifoldPreflight(controller.signal);
    try {
      const timedOut = worker.validate(tableRecipe(0.7));
      vi.advanceTimersByTime(2_000);
      expect(terminate).toHaveBeenCalledTimes(1);
      await expect(timedOut).resolves.toEqual({ status: "unavailable" });

      const aborted = worker.validate(tableRecipe(0.7));
      controller.abort();
      expect(terminate).toHaveBeenCalledTimes(2);
      await expect(aborted).resolves.toEqual({ status: "unavailable" });
    } finally {
      await worker.close();
      terminate.mockRestore();
      vi.useRealTimers();
    }
  });

  it("bounds active threads across runs and releases slots on close", async () => {
    const signal = new AbortController().signal;
    const runs = Array.from({ length: 3 }, () =>
      createManifoldPreflight(signal),
    );
    const [first, second, third] = runs;
    const recipe = tableRecipe(0.7);
    try {
      const active = [first.validate(recipe), second.validate(recipe)];
      await expect(third.validate(recipe)).resolves.toEqual({
        status: "unavailable",
      });
      await first.close();
      await expect(active[0]).resolves.toEqual({ status: "unavailable" });
      await expect(third.validate(recipe)).resolves.toEqual({
        status: "valid",
      });
      await expect(active[1]).resolves.toEqual({ status: "valid" });
    } finally {
      await Promise.all(runs.map((run) => run.close()));
    }
  });
});
