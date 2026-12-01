import { fileURLToPath } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import Module, { type ManifoldToplevel } from "manifold-3d";
import { browserModelRecipeSchema } from "../browser-modeling";
import { BrowserModelGeometryError } from "../browser-modeling-errors";
import { evaluateManifoldBrowserModelRecipe } from "../browser-modeling-manifold";
import {
  browserModelWorkerPayloadBytes,
  MAX_BROWSER_MODEL_WORKER_REQUEST_BYTES,
} from "../browser-modeling-materials";
import type { ManifoldPreflightResult } from "./manifold-preflight";

function rejected(message: string): ManifoldPreflightResult {
  return { status: "rejected", message: message.slice(0, 320) };
}

async function validateRecipe(): Promise<ManifoldPreflightResult> {
  const parsed = browserModelRecipeSchema.safeParse(workerData);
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

  try {
    evaluateManifoldBrowserModelRecipe(recipe, manifold);
    return { status: "valid" };
  } catch (error) {
    if (
      error instanceof BrowserModelGeometryError &&
      (error.cause === undefined ||
        error.cause instanceof BrowserModelGeometryError)
    )
      return rejected(error.message);
    return { status: "unavailable" };
  }
}

if (parentPort) parentPort.postMessage(await validateRecipe());
