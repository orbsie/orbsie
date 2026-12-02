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
const MAX_WAITING_VALIDATIONS = 2;
const VALIDATION_SLOT_WAIT_MS = 250;
const VALIDATION_TIMEOUT_MS = 2_000;
const BAKE_TIMEOUT_MS = 4_000;
let activeWorkers = 0;
const waitingValidations = new Set<() => void>();

function startWaitingValidations() {
  for (const start of waitingValidations) {
    if (activeWorkers >= MAX_ACTIVE_WORKERS) break;
    waitingValidations.delete(start);
    start();
  }
}

/** Run one evaluation per request and at most two workers across requests. */
export function createManifoldPreflight(signal: AbortSignal) {
  let closed = false;
  let pending: Promise<unknown> | undefined;
  let abortEvaluation: (() => void) | undefined;

  function evaluate<Result>(
    request: ManifoldWorkerRequest,
  ): Promise<Result | typeof UNAVAILABLE> {
    if (closed || pending || signal.aborted)
      return Promise.resolve(UNAVAILABLE);

    const waitForSlot = activeWorkers >= MAX_ACTIVE_WORKERS;
    if (
      waitForSlot &&
      (request.type === "bake" ||
        waitingValidations.size >= MAX_WAITING_VALIDATIONS)
    )
      return Promise.resolve(UNAVAILABLE);

    const submittedAt = performance.now();
    const slotDeadline = submittedAt + VALIDATION_SLOT_WAIT_MS;
    const validationDeadline =
      request.type === "validate"
        ? submittedAt + VALIDATION_TIMEOUT_MS
        : undefined;
    const evaluation = Promise.withResolvers<Result | typeof UNAVAILABLE>();
    let worker: Worker | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let finished = false;

    function complete(result: Result | typeof UNAVAILABLE) {
      pending = undefined;
      abortEvaluation = undefined;
      evaluation.resolve(result);
    }

    function finish(result: Result | typeof UNAVAILABLE) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      waitingValidations.delete(start);
      if (!worker) {
        complete(result);
        return;
      }
      // Keep the slot occupied until the worker has stopped executing WASM.
      void worker.terminate().then(
        () => complete(result),
        () => complete(UNAVAILABLE),
      );
    }

    const abort = () => finish(UNAVAILABLE);

    function start() {
      clearTimeout(timeout);
      if (
        signal.aborted ||
        (waitForSlot && performance.now() >= slotDeadline)
      ) {
        abort();
        return;
      }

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
        abort();
        return;
      }
      activeWorkers++;

      // Validation spends the same budget on admission, startup, and evaluation.
      const remainingMs =
        validationDeadline === undefined
          ? BAKE_TIMEOUT_MS
          : Math.ceil(validationDeadline - performance.now());
      timeout = setTimeout(abort, remainingMs);
      worker.once("message", (result) => {
        if (
          validationDeadline !== undefined &&
          performance.now() >= validationDeadline
        )
          abort();
        else finish(result);
      });
      worker.once("error", abort);
      worker.once("messageerror", abort);
      worker.once("exit", () => {
        activeWorkers--;
        abort();
        startWaitingValidations();
      });
    }

    pending = evaluation.promise;
    abortEvaluation = abort;
    signal.addEventListener("abort", abort, { once: true });
    if (waitForSlot) {
      waitingValidations.add(start);
      timeout = setTimeout(abort, Math.ceil(slotDeadline - performance.now()));
    } else {
      start();
    }
    return evaluation.promise;
  }

  async function close() {
    closed = true;
    abortEvaluation?.();
    await pending;
  }

  return {
    validate: (recipe: BrowserModelRecipe) =>
      evaluate<ManifoldPreflightResult>({ type: "validate", recipe }),
    bake: (job: ModeledSource, color: string) =>
      evaluate<ManifoldBakeResult>({ type: "bake", job, color }),
    close,
  };
}
