import { hashBrowserProceduralSource } from "../browser-procedural";
import type { GeneratedModel } from "../generated-models";
import type { ObjectMeshSummary } from "../object-mesh-inspection";
import {
  applyOperation,
  commandSchema,
  type Cursor,
  type ModelCommand,
  type Project,
} from "../protocol";
import { createSceneBinding, type SceneBinding } from "../scene-binding";
import { createManifoldPreflight } from "./manifold-preflight";

const MAX_REVIEW_GEOMETRY_JOBS = 4;
const REVIEW_GEOMETRY_TIMEOUT_MS = 5_000;

type BakedCorrectionScene = {
  status: "baked";
  project: Project;
  assets: ReadonlyMap<string, GeneratedModel>;
  measurements: ReadonlyMap<string, ObjectMeshSummary>;
};

type CorrectionGeometryResult =
  | BakedCorrectionScene
  | { status: "unavailable" }
  | { status: "rejected"; entityId: string; message: string };

/** Replay the entire correction against the same scene and asset baker as the editor. */
export async function materializeReviewCorrectionGeometry(
  original: Project,
  corrections: readonly ModelCommand[],
  expected: Pick<SceneBinding, "revision" | "digest">,
  parentSignal: AbortSignal,
): Promise<CorrectionGeometryResult | undefined> {
  const jobs = corrections.filter(
    (command) =>
      command.type === "set_geometry" && command.geometry.kind === "generated",
  );
  if (!jobs.length) return;
  const unavailable = { status: "unavailable" } as const;
  if (jobs.length > MAX_REVIEW_GEOMETRY_JOBS || parentSignal.aborted)
    return unavailable;

  const signal = AbortSignal.any([
    parentSignal,
    AbortSignal.timeout(REVIEW_GEOMETRY_TIMEOUT_MS),
  ]);
  const worker = createManifoldPreflight(signal);
  const assets = new Map<string, GeneratedModel>();
  const measurements = new Map<string, ObjectMeshSummary>();
  let project = original;
  let cursor: Cursor = {
    runId: crypto.randomUUID(),
    sequence: 0,
    seen: new Set(),
  };
  try {
    for (const correction of corrections) {
      signal.throwIfAborted();
      let input: unknown = correction;
      if (
        correction.type === "remove_entity" ||
        correction.type === "set_geometry"
      )
        measurements.delete(correction.id);
      if (
        correction.type === "set_geometry" &&
        correction.geometry.kind === "generated"
      ) {
        const { geometry, id } = correction;
        const { job } = geometry;
        if (!("backend" in job)) return unavailable;
        const entity = project.entities.find((item) => item.id === id);
        if (!entity) return unavailable;
        const baked = await worker.bake(job, entity.color);
        signal.throwIfAborted();
        if (baked.status !== "baked")
          return baked.status === "rejected"
            ? { ...baked, entityId: id }
            : unavailable;
        const { metadata, glb, recipe, summary } = baked;
        assets.set(metadata.sha256, { metadata, glb });
        if (summary) measurements.set(id, summary);
        input = {
          ...correction,
          geometry: {
            ...geometry,
            job: {
              backend: "browser-manifold",
              recipe,
              ...(job.backend === "browser-procedural"
                ? {
                    authoring: {
                      source: job.source,
                      sourceHash: await hashBrowserProceduralSource(job.source),
                    },
                  }
                : {}),
            },
            model: metadata,
          },
        };
      }
      const result = applyOperation(
        project,
        {
          version: 1,
          projectId: project.id,
          runId: cursor.runId,
          operationId: crypto.randomUUID(),
          sequence: cursor.sequence + 1,
          baseRevision: project.revision,
          command: commandSchema.parse(input),
        },
        cursor,
      );
      project = result.project;
      cursor = result.cursor;
    }
    const binding = await createSceneBinding(project);
    signal.throwIfAborted();
    if (
      binding.revision !== expected.revision ||
      binding.digest !== expected.digest
    )
      return unavailable;

    const retained = new Set(
      project.entities.flatMap(({ geometry }) =>
        geometry?.kind === "generated" && geometry.model
          ? [geometry.model.sha256]
          : [],
      ),
    );
    for (const hash of assets.keys())
      if (!retained.has(hash)) assets.delete(hash);
    return { status: "baked", project, assets, measurements };
  } catch {
    // The browser still owns the fallback path for unavailable worker resources
    // or a replay that does not bind to the exact reviewed revision.
    return unavailable;
  } finally {
    await worker.close();
  }
}
