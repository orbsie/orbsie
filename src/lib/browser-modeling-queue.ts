import {
  browserModelOutputLimits,
  browserModelKernelLimits,
  MAX_BROWSER_MODEL_WARNING_LENGTH,
  MAX_BROWSER_MODEL_WARNINGS,
  type BrowserModelEvaluation,
} from "./browser-modeling-kernel";
import {
  browserModelRecipeSchema,
  type BrowserModelRecipe,
} from "./browser-modeling";
import {
  browserModelWorkerPayloadBytes,
  MAX_BROWSER_MODEL_WORKER_MATERIAL_SPANS_BYTES,
  MAX_BROWSER_MODEL_WORKER_REQUEST_BYTES,
  validateBrowserModelMaterialSpans,
} from "./browser-modeling-materials";
import type {
  BrowserModelWorkerRequest,
  BrowserModelWorkerResponse,
  BrowserModelWorkerWarmReply,
  BrowserModelWorkerWarmRequest,
} from "./browser-modeling-worker";

const DEFAULT_MAX_PENDING = 8;
const DEFAULT_DEADLINE_MS = 15_000;
const MAX_ACTIVE_WORKERS = 2;
const WORKER_IDLE_TIMEOUT_MS = 30_000;
const MAX_JOBS_PER_WORKER = 16;
const DEFAULT_WORKER_URL = "/modeling/worker.js";
const REASON_CODE = /^[a-z][a-z0-9-]{0,47}$/;
const NODE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type BrowserModelWorkerErrorCode =
  | "aborted"
  | "queue-full"
  | "unavailable"
  | "timeout"
  | "worker"
  | "protocol"
  | "geometry";

export class BrowserModelWorkerError extends Error {
  readonly code: BrowserModelWorkerErrorCode;
  /** Kernel reason code for a `geometry` rejection, such as `open-edge`. */
  readonly reason?: string;
  /** Recipe node a `geometry` rejection is attributed to. */
  readonly nodeId?: string;

  constructor(
    code: BrowserModelWorkerErrorCode,
    message: string,
    options?: {
      readonly cause?: unknown;
      readonly reason?: string;
      readonly nodeId?: string;
    },
  ) {
    super(message, options);
    this.name = "BrowserModelWorkerError";
    this.code = code;
    if (options?.reason !== undefined) this.reason = options.reason;
    if (options?.nodeId !== undefined) this.nodeId = options.nodeId;
  }
}

export interface BrowserModelWorkerLike {
  onmessage:
    | ((
        event: MessageEvent<
          BrowserModelWorkerResponse | BrowserModelWorkerWarmReply
        >,
      ) => void)
    | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(
    message: BrowserModelWorkerRequest | BrowserModelWorkerWarmRequest,
    transfer?: Transferable[],
  ): void;
  terminate(): void;
}

export type BrowserModelWorkerFactory = (url: string) => BrowserModelWorkerLike;

export interface EvaluateBrowserModelOptions {
  readonly workerUrl?: string;
  readonly workerFactory?: BrowserModelWorkerFactory;
  readonly deadlineMs?: number;
  readonly maxPendingJobs?: number;
  /** Independent jobs can overlap with other opted-in jobs. */
  readonly allowParallel?: boolean;
  /** Apply checks that only newly authored geometry must pass. */
  readonly newBuild?: boolean;
}

interface Job {
  readonly id: string;
  readonly recipe: BrowserModelRecipe;
  readonly signal: AbortSignal;
  readonly options: EvaluateBrowserModelOptions;
  readonly deadlineMs: number;
  readonly resolve: (evaluation: BrowserModelEvaluation) => void;
  readonly reject: (error: unknown) => void;
  readonly cancel: () => void;
}

const pending: Job[] = [];
const active = new Map<Job, () => void>();
const idle = new Map<
  BrowserModelWorkerLike,
  { completed: number; timer: ReturnType<typeof setTimeout> }
>();
let nextId = 0;
/** Prewarmed workers whose one reply to the warm message has not arrived. */
const warmReplyDue = new WeakSet<BrowserModelWorkerLike>();

/**
 * Consume a prewarmed worker's first message when it answers the warm
 * request: this worker's acknowledgement, or the invalid-request error with
 * no job ID that a stale cached worker script sends. Either arrives before
 * any job result.
 */
function consumeWarmReply(
  worker: BrowserModelWorkerLike,
  data: unknown,
): boolean {
  if (!warmReplyDue.delete(worker)) return false;
  const reply = data as { type?: unknown; jobId?: unknown } | null;
  return (
    reply?.type === "warm" || (reply?.type === "error" && reply.jobId === "")
  );
}

function abortError(): BrowserModelWorkerError {
  return new BrowserModelWorkerError(
    "aborted",
    "Browser modeling was cancelled.",
  );
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new RangeError(`${name} must be a positive integer.`);
  return value;
}

function boundedPositiveInteger(
  value: number,
  name: string,
  maximum: number,
): number {
  const bounded = positiveInteger(value, name);
  if (bounded > maximum)
    throw new RangeError(`${name} must be at most ${maximum}.`);
  return bounded;
}

function defaultWorkerFactory(url: string): BrowserModelWorkerLike {
  if (typeof Worker === "undefined")
    throw new BrowserModelWorkerError(
      "unavailable",
      "Browser modeling workers are unavailable.",
    );
  return new Worker(url, { type: "module" });
}

function protocolError(message: string): BrowserModelWorkerError {
  return new BrowserModelWorkerError("protocol", message);
}

function finiteVector(value: unknown, name: string): [number, number, number] {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    value.some(
      (coordinate) =>
        typeof coordinate !== "number" || !Number.isFinite(coordinate),
    )
  )
    throw protocolError(`Browser modeling worker returned invalid ${name}.`);
  return [value[0], value[1], value[2]];
}

function validateEvaluation(data: unknown, job: Job): BrowserModelEvaluation {
  if (!data || typeof data !== "object")
    throw protocolError("Browser modeling worker returned an invalid message.");
  const response = data as Partial<BrowserModelWorkerResponse> & {
    vertices?: unknown;
    indices?: unknown;
    bounds?: unknown;
    statistics?: unknown;
    materialSpans?: unknown;
  };
  if (response.jobId !== job.id || response.revision !== job.recipe.revision)
    throw protocolError("Browser modeling worker returned a stale result.");
  if (response.type === "error") {
    if (typeof response.error !== "string")
      throw protocolError("Browser modeling worker returned an invalid error.");
    const { code, nodeId, healthy } = response;
    if (
      (healthy !== undefined && healthy !== true) ||
      (code !== undefined &&
        (typeof code !== "string" || !REASON_CODE.test(code))) ||
      (nodeId !== undefined &&
        (typeof nodeId !== "string" || !NODE_ID.test(nodeId)))
    )
      throw protocolError("Browser modeling worker returned an invalid error.");
    // A clean geometry rejection leaves the worker usable; anything else is
    // treated as a worker failure and the worker is recycled.
    throw healthy
      ? new BrowserModelWorkerError("geometry", response.error, {
          ...(code ? { reason: code } : {}),
          ...(nodeId ? { nodeId } : {}),
        })
      : new BrowserModelWorkerError("worker", response.error);
  }
  if (response.type !== "result")
    throw protocolError(
      "Browser modeling worker returned an unknown response.",
    );
  if (!(response.vertices instanceof Float32Array))
    throw protocolError("Browser modeling worker returned invalid vertices.");
  if (!(response.indices instanceof Uint32Array))
    throw protocolError("Browser modeling worker returned invalid indices.");
  if (response.vertices.length % 3 !== 0 || response.indices.length % 3 !== 0)
    throw protocolError(
      "Browser modeling worker returned incomplete mesh data.",
    );

  const vertices = response.vertices.length / 3;
  const triangles = response.indices.length / 3;
  if (
    vertices === 0 ||
    triangles === 0 ||
    vertices > browserModelKernelLimits.maxVertices ||
    triangles > browserModelOutputLimits.maxTriangles
  )
    throw protocolError("Browser modeling worker exceeded the mesh budget.");
  for (const value of response.vertices)
    if (!Number.isFinite(value))
      throw protocolError(
        "Browser modeling worker returned non-finite vertices.",
      );
  for (const index of response.indices)
    if (index >= vertices)
      throw protocolError(
        "Browser modeling worker returned an out-of-range index.",
      );

  if (!response.bounds || typeof response.bounds !== "object")
    throw protocolError("Browser modeling worker returned invalid bounds.");
  const bounds = response.bounds as { min?: unknown; max?: unknown };
  const min = finiteVector(bounds.min, "bounds");
  const max = finiteVector(bounds.max, "bounds");
  for (let axis = 0; axis < 3; axis += 1)
    if (min[axis] > max[axis])
      throw protocolError("Browser modeling worker returned unordered bounds.");

  const measuredMin = [Infinity, Infinity, Infinity];
  const measuredMax = [-Infinity, -Infinity, -Infinity];
  for (let vertex = 0; vertex < vertices; vertex += 1)
    for (let axis = 0; axis < 3; axis += 1) {
      const value = response.vertices[vertex * 3 + axis];
      measuredMin[axis] = Math.min(measuredMin[axis], value);
      measuredMax[axis] = Math.max(measuredMax[axis], value);
    }
  for (let axis = 0; axis < 3; axis += 1) {
    const tolerance =
      1e-4 *
      Math.max(1, Math.abs(measuredMin[axis]), Math.abs(measuredMax[axis]));
    if (
      Math.abs(min[axis] - measuredMin[axis]) > tolerance ||
      Math.abs(max[axis] - measuredMax[axis]) > tolerance
    )
      throw protocolError(
        "Browser modeling worker returned bounds that do not match its vertices.",
      );
  }

  if (!response.statistics || typeof response.statistics !== "object")
    throw protocolError("Browser modeling worker returned invalid statistics.");
  const statistics = response.statistics as {
    triangles?: unknown;
    vertices?: unknown;
    bytes?: unknown;
  };
  const bytes = response.vertices.byteLength + response.indices.byteLength;
  if (
    statistics.triangles !== triangles ||
    statistics.vertices !== vertices ||
    statistics.bytes !== bytes ||
    !Number.isSafeInteger(statistics.triangles) ||
    !Number.isSafeInteger(statistics.vertices) ||
    !Number.isSafeInteger(statistics.bytes) ||
    bytes > browserModelKernelLimits.maxMeshBytes
  )
    throw protocolError(
      "Browser modeling worker returned inconsistent statistics.",
    );

  let materialSpans: BrowserModelEvaluation["materialSpans"];
  if (response.materialSpans !== undefined) {
    try {
      materialSpans = validateBrowserModelMaterialSpans(
        response.materialSpans,
        response.indices.length,
      );
    } catch {
      throw protocolError(
        "Browser modeling worker returned invalid material spans.",
      );
    }
    if (
      browserModelWorkerPayloadBytes(materialSpans) >
      MAX_BROWSER_MODEL_WORKER_MATERIAL_SPANS_BYTES
    )
      throw protocolError(
        "Browser modeling worker material spans exceed their payload budget.",
      );
  }

  let warnings: string[] | undefined;
  if (response.warnings !== undefined) {
    if (
      !Array.isArray(response.warnings) ||
      response.warnings.length > MAX_BROWSER_MODEL_WARNINGS ||
      response.warnings.some(
        (warning) =>
          typeof warning !== "string" ||
          warning.length === 0 ||
          warning.length > MAX_BROWSER_MODEL_WARNING_LENGTH,
      )
    )
      throw protocolError("Browser modeling worker returned invalid warnings.");
    warnings = [...response.warnings];
  }

  return {
    vertices: response.vertices,
    indices: response.indices,
    bounds: { min, max },
    statistics: { triangles, vertices, bytes },
    ...(materialSpans ? { materialSpans } : {}),
    ...(warnings?.length ? { warnings } : {}),
  };
}

function pump(): void {
  while (pending.length > 0 && active.size < MAX_ACTIVE_WORKERS) {
    const job = pending[0];
    const firstActive = active.keys().next().value;
    // A serial job waits for earlier work and runs on its own.
    if (
      firstActive &&
      (job.options.allowParallel !== true ||
        firstActive.options.allowParallel !== true)
    )
      return;

    pending.shift();
    startJob(job);
  }
}

function releaseIdle(worker: BrowserModelWorkerLike) {
  const entry = idle.get(worker);
  if (!entry) return;
  clearTimeout(entry.timer);
  idle.delete(worker);
  return entry.completed;
}

function keepWorkerWarm(worker: BrowserModelWorkerLike, completed: number) {
  const dispose = () => {
    if (releaseIdle(worker) === undefined) return;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  };
  idle.set(worker, {
    completed,
    timer: setTimeout(dispose, WORKER_IDLE_TIMEOUT_MS),
  });
  worker.onmessage = ({ data }) => {
    if (!consumeWarmReply(worker, data)) dispose();
  };
  worker.onerror = dispose;
  worker.onmessageerror = dispose;
}

function startJob(job: Job): void {
  const pooled = !job.options.workerFactory && !job.options.workerUrl;
  const idleWorker = idle.keys().next().value;
  let worker = pooled ? idleWorker : undefined;
  let completed = worker ? (releaseIdle(worker) ?? 0) : 0;
  // Custom factories and worker URLs never share initialized module state.
  if (!pooled && idleWorker && active.size + idle.size >= MAX_ACTIVE_WORKERS) {
    releaseIdle(idleWorker);
    idleWorker.terminate();
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  const finish = (error?: unknown, evaluation?: BrowserModelEvaluation) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    job.signal.removeEventListener("abort", job.cancel);
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      completed += 1;
      // Only a clean geometry rejection, never a timeout, abort, protocol,
      // or WASM failure, leaves a pooled worker reusable.
      const reusable =
        error === undefined ||
        (error instanceof BrowserModelWorkerError && error.code === "geometry");
      if (pooled && reusable && completed < MAX_JOBS_PER_WORKER)
        keepWorkerWarm(worker, completed);
      else worker.terminate();
    }
    active.delete(job);
    if (error) job.reject(error);
    else job.resolve(evaluation!);
    pump();
  };

  active.set(job, () => {
    if (worker) finish(abortError());
  });
  try {
    worker ??= (job.options.workerFactory ?? defaultWorkerFactory)(
      job.options.workerUrl ?? DEFAULT_WORKER_URL,
    );
  } catch (error) {
    const failure =
      error instanceof BrowserModelWorkerError
        ? error
        : new BrowserModelWorkerError(
            "worker",
            "Could not start the browser modeling worker.",
            { cause: error },
          );
    finish(job.signal.aborted ? abortError() : failure);
    return;
  }
  if (job.signal.aborted) {
    finish(abortError());
    return;
  }
  timer = setTimeout(() => {
    finish(
      new BrowserModelWorkerError(
        "timeout",
        "Browser modeling worker timed out.",
      ),
    );
  }, job.deadlineMs);
  worker.onerror = () =>
    finish(
      new BrowserModelWorkerError("worker", "Browser modeling worker failed."),
    );
  worker.onmessageerror = () =>
    finish(
      new BrowserModelWorkerError(
        "protocol",
        "Browser modeling worker returned unreadable data.",
      ),
    );
  const jobWorker = worker;
  worker.onmessage = ({ data }) => {
    if (consumeWarmReply(jobWorker, data)) return;
    try {
      finish(undefined, validateEvaluation(data, job));
    } catch (error) {
      finish(error);
    }
  };
  try {
    const request = {
      type: "evaluate" as const,
      jobId: job.id,
      recipe: job.recipe,
      ...(job.options.newBuild === true ? { newBuild: true } : {}),
    };
    if (
      browserModelWorkerPayloadBytes(request) >
      MAX_BROWSER_MODEL_WORKER_REQUEST_BYTES
    )
      throw protocolError(
        "Browser modeling worker request exceeds its payload budget.",
      );
    worker.postMessage(request);
  } catch (error) {
    finish(
      new BrowserModelWorkerError(
        "worker",
        "Could not send browser modeling work to the worker.",
        { cause: error },
      ),
    );
  }
}

/** Evaluate a validated recipe in a bounded, cancellable browser worker. */
export function evaluateBrowserModelRecipeInWorker(
  recipe: BrowserModelRecipe,
  signal: AbortSignal,
  options: EvaluateBrowserModelOptions = {},
): Promise<BrowserModelEvaluation> {
  if (signal.aborted) return Promise.reject(abortError());
  let maxPending: number;
  let deadlineMs: number;
  let validatedRecipe: BrowserModelRecipe;
  try {
    maxPending = boundedPositiveInteger(
      options.maxPendingJobs ?? DEFAULT_MAX_PENDING,
      "maxPendingJobs",
      DEFAULT_MAX_PENDING,
    );
    deadlineMs = boundedPositiveInteger(
      options.deadlineMs ?? DEFAULT_DEADLINE_MS,
      "deadlineMs",
      DEFAULT_DEADLINE_MS,
    );
    validatedRecipe = browserModelRecipeSchema.parse(recipe);
    if (
      browserModelWorkerPayloadBytes({
        type: "evaluate",
        jobId: "x".repeat(64),
        recipe: validatedRecipe,
      }) > MAX_BROWSER_MODEL_WORKER_REQUEST_BYTES
    )
      throw new RangeError(
        "Browser modeling worker request exceeds its payload budget.",
      );
  } catch (error) {
    return Promise.reject(error);
  }
  if (pending.length >= maxPending)
    return Promise.reject(
      new BrowserModelWorkerError(
        "queue-full",
        "Browser modeling queue is full.",
      ),
    );

  const id = `browser-model-${++nextId}`;
  return new Promise((resolve, reject) => {
    const job = {
      id,
      recipe: validatedRecipe,
      signal,
      options: { ...options },
      deadlineMs,
      resolve,
      reject,
      cancel: () => {
        const stop = active.get(job);
        if (stop) {
          stop();
          return;
        }
        const index = pending.indexOf(job);
        if (index >= 0) pending.splice(index, 1);
        signal.removeEventListener("abort", job.cancel);
        reject(abortError());
        pump();
      },
    } satisfies Job;
    signal.addEventListener("abort", job.cancel, { once: true });
    pending.push(job);
    pump();
  });
}

/**
 * Start the pooled modeling worker and its Manifold download and compile
 * before the first recipe arrives, so that work overlaps model latency. A
 * no-op while any pooled worker is active or idle, or without Worker support.
 */
export function prewarmBrowserModeling(): void {
  if (active.size > 0 || idle.size > 0 || typeof Worker === "undefined")
    return;
  let worker: BrowserModelWorkerLike;
  try {
    worker = defaultWorkerFactory(DEFAULT_WORKER_URL);
  } catch {
    return;
  }
  try {
    worker.postMessage({ type: "warm" });
  } catch {
    worker.terminate();
    return;
  }
  warmReplyDue.add(worker);
  keepWorkerWarm(worker, 0);
}

export const BROWSER_MODEL_MAX_PENDING = DEFAULT_MAX_PENDING;
export const BROWSER_MODEL_DEADLINE_MS = DEFAULT_DEADLINE_MS;
