import Module, { type ManifoldToplevel } from "manifold-3d";
import {
  measureAssemblySolidPair,
  type AssemblySolidInput,
  type AssemblySolidResult,
} from "./assembly-solid-kernel";
import type { BrowserModelEvaluation } from "./browser-modeling-kernel";
import { evaluateManifoldBrowserModelRecipe } from "./browser-modeling-manifold";
import {
  browserModelRecipeSchema,
  type BrowserModelRecipe,
} from "./browser-modeling";
import {
  browserModelWorkerPayloadBytes,
  MAX_BROWSER_MODEL_WORKER_REQUEST_BYTES,
} from "./browser-modeling-materials";
import {
  inspectObjectMesh,
  type ObjectMeshSummary,
} from "./object-mesh-inspection";

export interface BrowserModelWorkerRequest {
  readonly type: "evaluate";
  readonly jobId: string;
  readonly recipe: BrowserModelRecipe;
}

export interface BrowserModelWorkerSuccess {
  readonly type: "result";
  readonly jobId: string;
  readonly revision: number;
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly bounds: BrowserModelEvaluation["bounds"];
  readonly statistics: BrowserModelEvaluation["statistics"];
  readonly materialSpans?: BrowserModelEvaluation["materialSpans"];
}

export interface BrowserModelWorkerFailure {
  readonly type: "error";
  readonly jobId: string;
  readonly revision: number;
  readonly error: string;
}

export type BrowserModelWorkerResponse =
  BrowserModelWorkerSuccess | BrowserModelWorkerFailure;

export type BrowserAssemblyFitRequest = {
  type: "assembly-fit";
  pairs: [AssemblySolidInput, AssemblySolidInput][];
};

export type BrowserAssemblyFitResponse = {
  type: "assembly-fit-result";
  index: number;
  result: AssemblySolidResult;
};

export type BrowserObjectInspectionRequest = {
  type: "inspect-object-meshes";
  meshes: { positions: Float32Array; indices?: Uint32Array }[];
};

export type BrowserObjectInspectionResponse = {
  type: "object-mesh-summaries";
  summaries: (ObjectMeshSummary | undefined)[];
};

let manifoldPromise: Promise<ManifoldToplevel> | undefined;

function getManifold(): Promise<ManifoldToplevel> {
  manifoldPromise ??= Module({
    locateFile: () =>
      new URL("/modeling/manifold.wasm", globalThis.location.origin).href,
  }).then((manifold) => {
    manifold.setup();
    return manifold;
  });
  return manifoldPromise;
}

function requestFrom(value: unknown): BrowserModelWorkerRequest {
  if (!value || typeof value !== "object")
    throw new Error("Browser modeling worker received an invalid request.");
  const request = value as Partial<BrowserModelWorkerRequest>;
  if (
    request.type !== "evaluate" ||
    typeof request.jobId !== "string" ||
    request.jobId.length > 64
  )
    throw new Error("Browser modeling worker received an invalid request.");
  const recipe = browserModelRecipeSchema.parse(request.recipe);
  const normalized = {
    type: "evaluate" as const,
    jobId: request.jobId,
    recipe,
  };
  if (
    browserModelWorkerPayloadBytes(normalized) >
    MAX_BROWSER_MODEL_WORKER_REQUEST_BYTES
  )
    throw new Error(
      "Browser modeling worker request exceeds its payload budget.",
    );
  return normalized;
}

function failure(
  value: unknown,
  jobId = "",
  revision = -1,
): BrowserModelWorkerFailure {
  return {
    type: "error",
    jobId,
    revision,
    error: value instanceof Error ? value.message : "Browser modeling failed.",
  };
}

const scope = globalThis as unknown as {
  onmessage: (
    event: MessageEvent<
      | BrowserModelWorkerRequest
      | BrowserAssemblyFitRequest
      | BrowserObjectInspectionRequest
    >,
  ) => void;
  postMessage: (
    value:
      | BrowserModelWorkerResponse
      | BrowserAssemblyFitResponse
      | BrowserObjectInspectionResponse,
    transfer?: Transferable[],
  ) => void;
};

scope.onmessage = async ({ data }) => {
  let request: BrowserModelWorkerRequest | undefined;
  try {
    if (data?.type === "inspect-object-meshes") {
      if (!Array.isArray(data.meshes) || data.meshes.length > 4)
        throw Error("Object inspection exceeds its mesh budget.");
      scope.postMessage({
        type: "object-mesh-summaries",
        summaries: data.meshes.map(({ positions, indices }) =>
          inspectObjectMesh(positions, indices),
        ),
      });
      return;
    }
    if (data?.type === "assembly-fit") {
      if (!Array.isArray(data.pairs) || data.pairs.length > 6)
        throw Error("Assembly measurement exceeds its pair budget.");
      const manifold = await getManifold();
      for (const [index, [left, right]] of data.pairs.entries()) {
        scope.postMessage({
          type: "assembly-fit-result",
          index,
          result: measureAssemblySolidPair(manifold, left, right),
        });
      }
      return;
    }
    request = requestFrom(data);
    const manifold = await getManifold();
    const evaluation = evaluateManifoldBrowserModelRecipe(
      request.recipe,
      manifold,
    );
    const response: BrowserModelWorkerSuccess = {
      type: "result",
      jobId: request.jobId,
      revision: request.recipe.revision,
      vertices: evaluation.vertices,
      indices: evaluation.indices,
      bounds: evaluation.bounds,
      statistics: evaluation.statistics,
      ...(evaluation.materialSpans
        ? { materialSpans: evaluation.materialSpans }
        : {}),
    };
    scope.postMessage(response, [
      response.vertices.buffer,
      response.indices.buffer,
    ]);
  } catch (error) {
    scope.postMessage(failure(error, request?.jobId, request?.recipe.revision));
  }
};
