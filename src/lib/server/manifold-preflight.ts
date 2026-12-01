import { resolve } from "node:path";
import { Worker, type WorkerOptions } from "node:worker_threads";
import type { BrowserModelRecipe } from "../browser-modeling";
import type { BrowserProceduralSource } from "../browser-procedural";
import type { GeneratedModel } from "../generated-models";
import type { ObjectMeshSummary } from "../object-mesh-inspection";

type RejectedBake = { status: "rejected"; message: string };
const UNAVAILABLE = { status: "unavailable" } as const;

export type ManifoldPreflightResult =
  { status: "valid" } | RejectedBake | typeof UNAVAILABLE;

export type ManifoldBakeResult =
  | ({
      status: "baked";
      recipe: BrowserModelRecipe;
      summary?: ObjectMeshSummary;
    } & GeneratedModel)
  | RejectedBake
  | typeof UNAVAILABLE;

type ModeledSource =
  | { backend: "browser-manifold"; recipe: BrowserModelRecipe }
  | { backend: "browser-procedural"; source: BrowserProceduralSource };

export type ManifoldWorkerRequest =
  | { type: "validate"; recipe: BrowserModelRecipe }
  | { type: "bake"; job: ModeledSource; color: string };

const MAX_ACTIVE_WORKERS = 2;
const VALIDATION_TIMEOUT_MS = 2_000;
const BAKE_TIMEOUT_MS = 4_000;
let activeWorkers = 0;

/** Limit preflight to one disposable worker per recipe and two per process. */
export function createManifoldPreflight(signal: AbortSignal) {
  let closed = false;
  let pending: Promise<unknown> | undefined;
  let abortEvaluation: (() => void) | undefined;

  function evaluate<Result>(
    request: ManifoldWorkerRequest,
    timeoutMs: number,
  ): Promise<Result | typeof UNAVAILABLE> {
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
          workerData: request,
          env: {},
          execArgv: [],
          resourceLimits: { maxOldGenerationSizeMb: 128 },
        } satisfies WorkerOptions,
      ]);
    } catch {
      return Promise.resolve(UNAVAILABLE);
    }
    activeWorkers++;

    const evaluation = new Promise<Result | typeof UNAVAILABLE>(
      (resolveResult) => {
        let finished = false;
        function finish(result: Result | typeof UNAVAILABLE) {
          if (finished) return;
          finished = true;
          clearTimeout(timeout);
          signal.removeEventListener("abort", abort);
          // Keep the slot occupied until the worker has stopped executing WASM.
          const complete = (outcome: Result | typeof UNAVAILABLE) => {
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
        const timeout = setTimeout(abort, timeoutMs);
        abortEvaluation = abort;
        signal.addEventListener("abort", abort, { once: true });
        worker.once("message", finish);
        worker.once("error", abort);
        worker.once("messageerror", abort);
        worker.once("exit", () => {
          activeWorkers--;
          abort();
        });
      },
    );
    pending = evaluation;
    return evaluation;
  }

  async function close() {
    closed = true;
    abortEvaluation?.();
    await pending;
  }

  return {
    validate: (recipe: BrowserModelRecipe) =>
      evaluate<ManifoldPreflightResult>(
        { type: "validate", recipe },
        VALIDATION_TIMEOUT_MS,
      ),
    bake: (job: ModeledSource, color: string) =>
      evaluate<ManifoldBakeResult>(
        { type: "bake", job, color },
        BAKE_TIMEOUT_MS,
      ),
    close,
  };
}
