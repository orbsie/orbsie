/** A deterministic recipe rejection, as opposed to an unavailable kernel. */
export class BrowserModelGeometryError extends Error {}

const modelingStages = [
  "model-source",
  "procedural-worker",
  "manifold-worker",
  "asset-bake",
  "asset-storage",
  "command-schema",
  "scene-application",
  "model-preparation",
] as const;
const modelingCodes = [
  "aborted",
  "queue-full",
  "unavailable",
  "timeout",
  "worker",
  "protocol",
  "invalid-source",
  "source-limit",
  "invalid-recipe",
  "output-limit",
  "execution",
  "geometry",
  "digest",
  "size-budget",
  "mesh-workload",
  "invalid-glb",
  "quota",
  "validation",
  "unknown",
] as const;

export type BrowserModelFailure = {
  stage: (typeof modelingStages)[number];
  code: (typeof modelingCodes)[number];
};

export function safeBrowserModelFailure(
  value: unknown,
): BrowserModelFailure | undefined {
  if (!value || typeof value !== "object") return;
  const { stage, code } = value as Record<string, unknown>;
  if (
    !(modelingStages as readonly unknown[]).includes(stage) ||
    !(modelingCodes as readonly unknown[]).includes(code)
  )
    return;
  return { stage, code } as BrowserModelFailure;
}

/** Annotate local build boundaries while retaining the existing recovery text. */
export class BrowserModelBuildError extends Error {
  constructor(
    readonly failure: BrowserModelFailure,
    error: unknown,
  ) {
    super(error instanceof Error ? error.message : "Browser modeling failed.", {
      cause: error,
    });
  }
}

export function browserModelWorkerFailure(error: unknown) {
  if (!(error instanceof Error) || !("code" in error)) return;
  const stage =
    error.name === "BrowserModelWorkerError"
      ? "manifold-worker"
      : error.name === "BrowserProceduralQueueError"
        ? "procedural-worker"
        : undefined;
  return safeBrowserModelFailure({ stage, code: error.code });
}
