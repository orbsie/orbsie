import { resolve } from "node:path";
import { Worker, type WorkerOptions } from "node:worker_threads";
import type { BrowserModelRecipe } from "../browser-modeling";

export type ManifoldPreflightResult =
  | { status: "valid" }
  | { status: "rejected"; message: string }
  | { status: "unavailable" };

const MAX_ACTIVE_WORKERS = 2;
const VALIDATION_TIMEOUT_MS = 2_000;
const UNAVAILABLE = { status: "unavailable" } as const;
let activeWorkers = 0;

/** Limit preflight to one disposable worker per recipe and two per process. */
export function createManifoldPreflight(signal: AbortSignal) {
  let closed = false;
  let pending: Promise<ManifoldPreflightResult> | undefined;
  let abortEvaluation: (() => void) | undefined;

  function validate(
    recipe: BrowserModelRecipe,
  ): Promise<ManifoldPreflightResult> {
    if (
      closed ||
      pending ||
      signal.aborted ||
      activeWorkers >= MAX_ACTIVE_WORKERS
    )
      return Promise.resolve(UNAVAILABLE);

    let worker: Worker;
    try {
      // Next traces the packaged files explicitly. Load this bundle only in Node.
      worker = Reflect.construct(Worker, [
        resolve(process.cwd(), ".orbsie/manifold-preflight/worker.mjs"),
        {
          workerData: recipe,
          env: {},
          execArgv: [],
          resourceLimits: { maxOldGenerationSizeMb: 128 },
        } satisfies WorkerOptions,
      ]);
    } catch {
      return Promise.resolve(UNAVAILABLE);
    }
    activeWorkers++;

    pending = new Promise((resolveResult) => {
      let finished = false;
      function finish(result: ManifoldPreflightResult) {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
        // Keep the slot occupied until the worker has stopped executing WASM.
        const complete = (outcome: ManifoldPreflightResult) => {
          pending = undefined;
          abortEvaluation = undefined;
          resolveResult(outcome);
        };
        void worker.terminate().then(
          () => complete(result),
          () => complete(UNAVAILABLE),
        );
      }
      const abort = () => finish(UNAVAILABLE);
      const timeout = setTimeout(abort, VALIDATION_TIMEOUT_MS);
      abortEvaluation = abort;
      signal.addEventListener("abort", abort, { once: true });
      worker.once("message", finish);
      worker.once("error", abort);
      worker.once("messageerror", abort);
      worker.once("exit", () => {
        activeWorkers--;
        abort();
      });
    });
    return pending;
  }

  async function close() {
    closed = true;
    abortEvaluation?.();
    await pending;
  }

  return { validate, close };
}
