import * as THREE from "three";
import { GeneratedGeometryError } from "./generated-geometry-error";
import type { GeneratedRenderLOD } from "./generated-render-lod";
// Static worker is bundled by build-player for both Next and standalone playback.
const MAX_QUEUED = 8;
type PreparedGeneratedGeometry = {
  geometry: THREE.BufferGeometry;
  renderLOD?: Promise<GeneratedRenderLOD | undefined>;
};
type WorkerGeometry = {
  attributes: Record<
    string,
    { array: Float32Array; itemSize: number; normalized: boolean }
  >;
  box: { min: THREE.Vector3; max: THREE.Vector3 };
  sphere: { center: THREE.Vector3; radius: number };
  userData: Record<string, unknown>;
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
const queue: Job[] = [];
let activeDecode: Job | undefined;
let activeDetail: Job | undefined;
function aborted() {
  return new GeneratedGeometryError(
    "aborted",
    "Generated geometry loading was cancelled.",
  );
}

function restoreWorkerGeometry(data: WorkerGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  try {
    for (const [name, attribute] of Object.entries(data.attributes))
      geometry.setAttribute(
        name,
        new THREE.BufferAttribute(
          attribute.array,
          attribute.itemSize,
          attribute.normalized,
        ),
      );
    geometry.boundingBox = new THREE.Box3(
      new THREE.Vector3().copy(data.box.min),
      new THREE.Vector3().copy(data.box.max),
    );
    geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3().copy(data.sphere.center),
      data.sphere.radius,
    );
    geometry.userData = data.userData;
    return geometry;
  } catch (error) {
    geometry.dispose();
    throw error;
  }
}

function pump() {
  if (activeDecode || !queue.length) return;
  const job = queue.shift()!;
  activeDecode = job;
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolveRenderLOD:
    ((detail: GeneratedRenderLOD | undefined) => void) | undefined;
  const finish = (error?: unknown, detail?: GeneratedRenderLOD) => {
    if (!job.stop) return;
    job.stop = undefined;
    worker?.terminate();
    clearTimeout(timer);
    job.signal.removeEventListener("abort", job.cancel);
    if (activeDetail === job) {
      activeDetail = undefined;
      resolveRenderLOD?.(detail);
    } else {
      activeDecode = undefined;
      if (error) job.reject(error);
    }
    pump();
  };
  job.stop = () => finish(aborted());
  try {
    if (typeof Worker === "undefined")
      throw Error("Web Workers are unavailable in this browser.");
    // Export build substitutes the relative URL; editor uses the public runtime directory.
    worker = new Worker(
      typeof ORBSIE_STANDALONE_WORKER !== "undefined"
        ? ORBSIE_STANDALONE_WORKER
        : "/player/generated-geometry-worker.js",
      { type: "module" },
    );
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
        if (resolveRenderLOD) {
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
            return finish(undefined, {
              geometry: restoreWorkerGeometry(data.geometry),
              maxDisplacement: data.maxDisplacement,
              silhouetteDifference: data.silhouetteDifference,
              boundsDrift: data.boundsDrift,
            });
          return finish();
        }
        const geometry = restoreWorkerGeometry(data);
        if (!data.detailPending || !job.includeRenderLOD || activeDetail) {
          job.resolve({ geometry });
          return finish();
        }
        const renderLOD = new Promise<GeneratedRenderLOD | undefined>(
          (resolve) => {
            resolveRenderLOD = resolve;
          },
        );
        // Keep one optional continuation and immediately admit the next exact decode.
        activeDecode = undefined;
        activeDetail = job;
        clearTimeout(timer);
        timer = setTimeout(() => finish(), 1500);
        job.resolve({ geometry, renderLOD });
        pump();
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
declare const ORBSIE_STANDALONE_WORKER: string | undefined;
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
    pump();
  });
}
