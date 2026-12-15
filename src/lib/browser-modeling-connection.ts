import {
  BROWSER_MANIFOLD_KERNEL_VERSION,
  browserModelRecipeSchema,
  type BrowserModelRecipe,
} from "./browser-modeling";
import {
  BrowserModelWorkerError,
  evaluateBrowserModelRecipeInWorker,
} from "./browser-modeling-queue";
import {
  bakeBrowserModelGLB,
  BrowserModelAssetSizeBudgetError,
} from "./browser-modeling-glb";
import { BrowserModelBuildError } from "./browser-modeling-errors";
import { GeneratedGLBValidationError } from "./generated-glb";
import {
  browserModelOutputLimits,
  type BrowserModelEvaluation,
  type BrowserModelMeshBounds,
} from "./browser-modeling-kernel";
import { browserModelWorkerPayloadBytes } from "./browser-modeling-materials";
import { saveGeneratedModel } from "./generated-models";

export interface BrowserModelBuildOptions {
  readonly color: string;
  readonly signal?: AbortSignal;
  /** Enable overlapping worker evaluation for independent model builds. */
  readonly allowParallel?: boolean;
  /**
   * Newly authored geometry, as opposed to rebuilding a saved recipe. New
   * builds must also keep their output inside the ±100 m model space.
   */
  readonly newBuild?: boolean;
}

const MAX_CACHE_ENTRIES = 24;

class BrowserModelCache<T> {
  private readonly entries = new Map<string, { value: T; bytes: number }>();
  private bytes = 0;

  constructor(private readonly maxBytes: number) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, bytes: number) {
    if (bytes > this.maxBytes) return;
    const existing = this.entries.get(key);
    if (existing) {
      this.entries.delete(key);
      this.bytes -= existing.bytes;
    }
    this.entries.set(key, { value, bytes });
    this.bytes += bytes;
    while (
      this.entries.size > MAX_CACHE_ENTRIES ||
      this.bytes > this.maxBytes
    ) {
      const [oldestKey, oldest] = this.entries.entries().next().value!;
      this.entries.delete(oldestKey);
      this.bytes -= oldest.bytes;
    }
  }
}

type BakedModel = { glb: Uint8Array; bounds: BrowserModelMeshBounds };

// The caches belong to this tab's module instance. Keep separate byte budgets
// since several colors can share one evaluated mesh.
const evaluatedModels = new BrowserModelCache<BrowserModelEvaluation>(
  6 * 1024 * 1024,
);
const bakedModels = new BrowserModelCache<BakedModel>(8 * 1024 * 1024);

async function modelContentKey({ version, output, nodes }: BrowserModelRecipe) {
  // The validated recipe normalizes fields and defaults. Revision controls
  // edit ordering and is never consumed by the kernel to produce geometry.
  const content = JSON.stringify([
    BROWSER_MANIFOLD_KERNEL_VERSION,
    version,
    output,
    nodes,
  ]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(content),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function assertNewBuildExtent(bounds: BrowserModelMeshBounds, output: string) {
  const limit = browserModelOutputLimits.maxExtentMeters;
  if ([...bounds.min, ...bounds.max].every((value) => Math.abs(value) <= limit))
    return;
  throw new BrowserModelWorkerError(
    "geometry",
    `[browser-modeling-kernel] node ${output}: output reaches beyond ±${limit} m model space; lower its scale or move it closer to the origin.`,
    { reason: "model-extent", nodeId: output },
  );
}

function evaluationBytes(evaluation: BrowserModelEvaluation): number {
  const spans = evaluation.materialSpans;
  return (
    evaluation.vertices.buffer.byteLength +
    evaluation.indices.buffer.byteLength +
    (spans ? 2 * browserModelWorkerPayloadBytes(spans) + 128 * spans.length : 0)
  );
}

/** Construct and persist a browser-manifold model behind the store boundary. */
export async function buildBrowserModel(
  input: BrowserModelRecipe,
  options: BrowserModelBuildOptions,
) {
  const validation = browserModelRecipeSchema.safeParse(input);
  if (!validation.success)
    throw new BrowserModelBuildError(
      { stage: "model-source", code: "invalid-recipe" },
      validation.error,
    );
  const recipe = validation.data;
  const signal = options.signal;
  signal?.throwIfAborted();
  const color = options.color;
  if (typeof color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(color))
    throw Error("Invalid browser model color.");

  const modelKey = await modelContentKey(recipe).catch((error) => {
    throw new BrowserModelBuildError(
      { stage: "model-source", code: "digest" },
      error,
    );
  });
  signal?.throwIfAborted();
  // Evaluation ignores shading; the baked normals depend on it.
  const crease = recipe.shading?.creaseDegrees;
  const bakeKey = `${modelKey}:${color.toLowerCase()}${crease === undefined ? "" : `:crease-${crease}`}`;
  let baked = bakedModels.get(bakeKey);
  let freshEvaluation: BrowserModelEvaluation | undefined;
  if (!baked) {
    let evaluation = evaluatedModels.get(modelKey);
    if (!evaluation) {
      // Keep in-flight work owned by its caller and populate the cache only
      // once a completed build has been persisted.
      const workerSignal = signal ?? new AbortController().signal;
      const workerOptions = {
        ...(options.allowParallel === true ? { allowParallel: true } : {}),
        ...(options.newBuild === true ? { newBuild: true } : {}),
      };
      freshEvaluation = await (Object.keys(workerOptions).length > 0
        ? evaluateBrowserModelRecipeInWorker(
            recipe,
            workerSignal,
            workerOptions,
          )
        : evaluateBrowserModelRecipeInWorker(recipe, workerSignal));
      signal?.throwIfAborted();
      evaluation = freshEvaluation;
    }
    try {
      baked = {
        glb: bakeBrowserModelGLB(evaluation, {
          color,
          ...(crease === undefined ? {} : { creaseDegrees: crease }),
        }),
        bounds: evaluation.bounds,
      };
    } catch (error) {
      if (error instanceof BrowserModelAssetSizeBudgetError) throw error;
      throw new BrowserModelBuildError(
        {
          stage: "asset-bake",
          code:
            error instanceof GeneratedGLBValidationError
              ? error.code
              : "unknown",
        },
        error,
      );
    }
  }

  signal?.throwIfAborted();
  // A cached rebuild of a saved recipe skipped the new-build extent check.
  if (options.newBuild === true)
    assertNewBuildExtent(baked.bounds, recipe.output);
  // Persist even on a hit. This restores evicted records and performs the
  // same byte and provenance checks as a new build.
  const metadata = await saveGeneratedModel(baked.glb, {
    source: "browser-manifold",
    kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
    bounds: baked.bounds,
  }).catch((error) => {
    throw new BrowserModelBuildError(
      {
        stage: "asset-storage",
        code:
          error instanceof Error && error.name === "QuotaExceededError"
            ? "quota"
            : "unknown",
      },
      error,
    );
  });
  signal?.throwIfAborted();
  if (freshEvaluation)
    evaluatedModels.set(
      modelKey,
      freshEvaluation,
      evaluationBytes(freshEvaluation),
    );
  bakedModels.set(bakeKey, baked, baked.glb.buffer.byteLength);
  return metadata;
}
