import type { BufferGeometry } from "three";
import {
  restoreWorkerGeometry,
  type WorkerGeometry,
} from "./generated-geometry-transfer";
import { GENERATED_SURFACE_ATTRIBUTE } from "./generated-materials";
import { GeneratedGeometryError } from "./generated-geometry-error";
import type { GeneratedRenderLOD } from "./generated-render-lod";
// Static worker is bundled by build-player for both Next and standalone playback.
const MAX_QUEUED = 8;
type PreparedGeneratedGeometry = {
  geometry: BufferGeometry;
  renderLOD?: Promise<GeneratedRenderLOD | undefined>;
};

type Job = {
  bytes?: Uint8Array;
  hash: string;
  maxVertices: number;
  maxGeometryBytes: number;
  signal: AbortSignal;
  includeRenderLOD: boolean;
  resolve: (g: PreparedGeneratedGeometry) => void;
  reject: (e: unknown) => void;
  cancel: () => void;
  stop?: () => void;
};
type DetailJob = {
  source: WorkerGeometry;
  signal: AbortSignal;
  resolve: (detail: GeneratedRenderLOD | undefined) => void;
  cancel: () => void;
};
const queue: Job[] = [];
let activeDecode: Job | undefined;
let activeDetail: DetailJob | undefined;
let queuedDetail: DetailJob | undefined;
function aborted() {
  return new GeneratedGeometryError(
    "aborted",
    "Generated geometry loading was cancelled.",
  );
}

declare const ORBSIE_STANDALONE_WORKER: string | undefined;
function startWorker() {
  if (typeof Worker === "undefined")
    throw Error("Web Workers are unavailable in this browser.");
  // Export build substitutes the relative URL; editor uses the public runtime directory.
  return new Worker(
    typeof ORBSIE_STANDALONE_WORKER !== "undefined"
      ? ORBSIE_STANDALONE_WORKER
      : "/player/generated-geometry-worker.js",
    { type: "module" },
  );
}

function pumpDetail() {
  if (activeDetail || !queuedDetail) return;
  const job = queuedDetail;
  queuedDetail = undefined;
  activeDetail = job;
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout>;
  const finish = (detail?: GeneratedRenderLOD) => {
    if (activeDetail !== job) return;
    worker?.terminate();
    clearTimeout(timer);
    job.signal.removeEventListener("abort", job.cancel);
    activeDetail = undefined;
    job.resolve(detail);
    pumpDetail();
  };
  job.signal.removeEventListener("abort", job.cancel);
  job.cancel = () => finish();
  job.signal.addEventListener("abort", job.cancel, { once: true });
  // Let exact delivery and admission of the next decode run before copying
  // attributes for optional detail. No worker or copies are held while queued.
  timer = setTimeout(() => {
    try {
      worker = startWorker();
      worker.onerror = worker.onmessageerror = () => finish();
      worker.onmessage = ({ data }) => {
        if (activeDetail !== job) return;
        try {
          if (
            data?.type === "render-lod" &&
            data.geometry &&
            [
              data.maxDisplacement,
              data.silhouetteDifference,
              data.boundsDrift,
            ].every(
              (metric) =>
                typeof metric === "number" &&
                Number.isFinite(metric) &&
                metric >= 0,
            )
          )
            return finish({
              geometry: restoreWorkerGeometry(data.geometry),
              maxDisplacement: data.maxDisplacement,
              silhouetteDifference: data.silhouetteDifference,
              boundsDrift: data.boundsDrift,
            });
        } catch {
          // A failed optional response leaves the exact mesh available.
        }
        finish();
      };
      timer = setTimeout(() => finish(), 1500);
      // Structured clone keeps exact buffers on the main thread for the cache.
      worker.postMessage({ type: "render-lod", geometry: job.source });
    } catch {
      finish();
    }
  }, 0);
}

function deferDetail(source: WorkerGeometry, signal: AbortSignal) {
  if (queuedDetail || signal.aborted) return;
  return new Promise<GeneratedRenderLOD | undefined>((resolve) => {
    const job: DetailJob = {
      source: {
        ...source,
        attributes: Object.fromEntries(
          ["position", "normal", "color", GENERATED_SURFACE_ATTRIBUTE]
            .filter((name) => source.attributes[name])
            .map((name) => [name, source.attributes[name]]),
        ),
        userData: { orbsieMaterialSpans: source.userData?.orbsieMaterialSpans },
      },
      signal,
      resolve,
      cancel: () => {
        queuedDetail = undefined;
        resolve(undefined);
      },
    };
    signal.addEventListener("abort", job.cancel, { once: true });
    queuedDetail = job;
    pumpDetail();
  });
}

function pumpDecode() {
  if (activeDecode || !queue.length) return;
  const job = queue.shift()!;
  activeDecode = job;
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finish = (error?: unknown) => {
    if (!job.stop) return;
    job.stop = undefined;
    worker?.terminate();
    clearTimeout(timer);
    job.signal.removeEventListener("abort", job.cancel);
    activeDecode = undefined;
    if (error) job.reject(error);
    pumpDecode();
  };
  job.stop = () => finish(aborted());
  try {
    worker = startWorker();
    worker.onerror = () =>
      finish(
        new GeneratedGeometryError(
          "parse-failed",
          "Generated geometry worker failed. Reload and try again.",
        ),
      );
    worker.onmessageerror = () =>
      finish(
        new GeneratedGeometryError(
          "parse-failed",
          "Generated geometry worker returned unreadable data.",
        ),
      );
    worker.onmessage = ({ data }) => {
      if (!job.stop) return;
      try {
        if (data?.error)
          return finish(new GeneratedGeometryError(data.code, data.error));
        const geometry = restoreWorkerGeometry(data);
        const renderLOD =
          data.renderLODEligible === true && job.includeRenderLOD
            ? deferDetail(data, job.signal)
            : undefined;
        job.resolve({ geometry, renderLOD });
        finish();
      } catch (error) {
        finish(error);
      }
    };
    timer = setTimeout(
      () =>
        finish(
          new GeneratedGeometryError(
            "parse-failed",
            "Generated geometry worker timed out.",
          ),
        ),
      30000,
    );
    worker.postMessage(
      {
        bytes: job.bytes,
        hash: job.hash,
        maxVertices: job.maxVertices,
        maxGeometryBytes: job.maxGeometryBytes,
        includeRenderLOD: job.includeRenderLOD,
      },
      job.bytes ? [job.bytes.buffer as ArrayBuffer] : [],
    );
  } catch (error) {
    finish(
      new GeneratedGeometryError(
        "parse-failed",
        "Could not start generated geometry worker.",
        { cause: error },
      ),
    );
  }
}

export async function prepareGeneratedGeometry(
  bytes: Uint8Array | undefined,
  hash: string,
  maxVertices: number,
  maxGeometryBytes: number,
  signal: AbortSignal,
  includeRenderLOD = false,
): Promise<PreparedGeneratedGeometry> {
  if (signal.aborted) throw aborted();
  if (typeof window === "undefined") {
    // Explicit non-browser test/server path. Browser failures never fall back here.
    if (!bytes) throw Error("Node geometry decoding requires explicit bytes.");
    const { decodeGeneratedGeometry } =
      await import("./generated-geometry-core");
    return {
      geometry: await decodeGeneratedGeometry(
        bytes,
        hash,
        maxVertices,
        maxGeometryBytes,
      ),
    };
  }
  if (queue.length >= MAX_QUEUED)
    throw new GeneratedGeometryError(
      "too-large",
      "Generated geometry queue is full. Try again after current models finish.",
    );
  return new Promise((resolve, reject) => {
    const job: Job = {
      bytes,
      hash,
      maxVertices,
      maxGeometryBytes,
      signal,
      includeRenderLOD,
      resolve,
      reject,
      cancel: () => {
        if (job.stop) return job.stop();
        const index = queue.indexOf(job);
        if (index >= 0) queue.splice(index, 1);
        signal.removeEventListener("abort", job.cancel);
        reject(aborted());
      },
    };
    signal.addEventListener("abort", job.cancel, { once: true });
    queue.push(job);
    pumpDecode();
  });
}
