import { fileURLToPath } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import Module, { type ManifoldToplevel } from "manifold-3d";
import {
  BROWSER_MANIFOLD_KERNEL_VERSION,
  browserModelRecipeSchema,
} from "../browser-modeling";
import { BrowserModelGeometryError } from "../browser-modeling-errors";
import { evaluateManifoldBrowserModelRecipe } from "../browser-modeling-manifold";
import { bakeBrowserModelGLB } from "../browser-modeling-glb";
import { BrowserProceduralError } from "../browser-procedural";
import { evaluateBrowserProceduralSource } from "../browser-procedural-evaluator";
import { describeGeneratedModel } from "../generated-models";
import { inspectObjectMesh } from "../object-mesh-inspection";
import {
  browserModelWorkerPayloadBytes,
  MAX_BROWSER_MODEL_WORKER_REQUEST_BYTES,
} from "../browser-modeling-materials";
import type {
  ManifoldBakeResult,
  ManifoldPreflightResult,
  ManifoldWorkerRequest,
} from "./manifold-preflight";

function rejected(message: string): ManifoldPreflightResult {
  return { status: "rejected", message: message.slice(0, 320) };
}

async function evaluateRequest(
  request: ManifoldWorkerRequest,
): Promise<ManifoldPreflightResult | ManifoldBakeResult> {
  let candidate: unknown;
  try {
    candidate =
      request.type === "validate"
        ? request.recipe
        : request.job.backend === "browser-manifold"
          ? request.job.recipe
          : await evaluateBrowserProceduralSource(request.job.source);
  } catch (error) {
    if (
      error instanceof BrowserProceduralError &&
      error.code !== "timeout" &&
      error.code !== "aborted"
    )
      return rejected(
        `Procedural source did not produce a valid solid recipe (${error.code}).`,
      );
    return { status: "unavailable" };
  }
  const parsed = browserModelRecipeSchema.safeParse(candidate);
  if (!parsed.success) return rejected(parsed.error.message);
  const recipe = parsed.data;
  if (
    browserModelWorkerPayloadBytes({
      type: "evaluate",
      jobId: "x".repeat(64),
      recipe,
    }) > MAX_BROWSER_MODEL_WORKER_REQUEST_BYTES
  )
    return rejected(
      "Browser modeling worker request exceeds its payload budget.",
    );

  let manifold: ManifoldToplevel;
  try {
    const wasm = fileURLToPath(
      new URL("../../public/modeling/manifold.wasm", import.meta.url),
    );
    manifold = await Module({ locateFile: () => wasm });
    manifold.setup();
  } catch {
    return { status: "unavailable" };
  }

  let evaluation;
  try {
    // Preflight only checks newly authored geometry.
    evaluation = evaluateManifoldBrowserModelRecipe(recipe, manifold, {
      newBuild: true,
    });
  } catch (error) {
    if (
      error instanceof BrowserModelGeometryError &&
      (error.cause === undefined ||
        error.cause instanceof BrowserModelGeometryError)
    )
      return rejected(error.message);
    return { status: "unavailable" };
  }
  if (request.type === "validate") return { status: "valid" };
  try {
    const glb = bakeBrowserModelGLB(evaluation, {
      color: request.color,
      ...(recipe.shading
        ? { creaseDegrees: recipe.shading.creaseDegrees }
        : {}),
    });
    const metadata = await describeGeneratedModel(glb, {
      source: "browser-manifold",
      kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
      bounds: evaluation.bounds,
    });
    const summary = inspectObjectMesh(evaluation.vertices, evaluation.indices);
    return { status: "baked", recipe, metadata, glb, summary };
  } catch (error) {
    if (error instanceof Error && error.message.includes("asset size budget"))
      return rejected("The model exceeds the generated GLB size limit.");
    return { status: "unavailable" };
  }
}

if (parentPort) {
  const result = await evaluateRequest(workerData as ManifoldWorkerRequest);
  parentPort.postMessage(
    result,
    result.status === "baked" ? [result.glb.buffer as ArrayBuffer] : [],
  );
}
