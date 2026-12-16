import {
  canonicalBrowserProceduralSource,
  hashBrowserProceduralSource,
} from "../browser-procedural";
import {
  color,
  projectSchema,
  type GeneratedGeometryRecipe,
  type Project,
} from "../protocol";
import {
  createSceneBinding,
  initialSceneProvenance,
  type SceneBinding,
  type SceneProvenance,
} from "../scene-binding";
import type { DetailGeneratorProvenance } from "../detail-generators/schema";
import {
  createManifoldPreflight,
  type ManifoldWorkerRequest,
} from "./manifold-preflight";

const MAX_INITIAL_GEOMETRY_BAKES = 16;
const INITIAL_GEOMETRY_TIMEOUT_MS = 30_000;

type BakeJob = Extract<ManifoldWorkerRequest, { type: "bake" }>["job"];
type BakeTarget = Pick<
  GeneratedGeometryRecipe,
  "kind" | "collision" | "detail" | "tint"
> & {
  id: string;
  generator?: DetailGeneratorProvenance;
};

/** Resolve derived geometry from the committed shadow without changing its scene binding. */
export async function materializeInitialAuthoringGeometry(
  project: Project,
  provenance: ReadonlyMap<string, SceneProvenance>,
  expected: Pick<SceneBinding, "revision" | "digest">,
  parentSignal: AbortSignal,
  bakeColors?: ReadonlyMap<string, string>,
): Promise<Project | undefined> {
  if (parentSignal.aborted || project.revision !== expected.revision) return;
  const signal = AbortSignal.any([
    parentSignal,
    AbortSignal.timeout(INITIAL_GEOMETRY_TIMEOUT_MS),
  ]);
  const worker = createManifoldPreflight(signal);
  try {
    const sidecar = new Map(provenance);
    const parsed = projectSchema.parse(project);
    const before = await createSceneBinding(parsed, sidecar);
    signal.throwIfAborted();
    if (before.digest !== expected.digest) return;

    const jobs = new Map<
      string,
      { job: BakeJob; color: string; targets: BakeTarget[] }
    >();
    for (const entity of parsed.entities) {
      const { geometry, id } = entity;
      if (entity.stage !== "ready" || geometry?.detail === "coarse") return;
      if (entity.geometrySourceId !== undefined) continue;
      if (geometry && (geometry.kind !== "generated" || geometry.model))
        continue;

      const authored = sidecar.get(id);
      const appearance = authored ?? geometry;
      if (!appearance || appearance.detail !== "refined") return;
      let job: BakeJob;
      if (authored) {
        job = {
          backend: "browser-procedural",
          source: canonicalBrowserProceduralSource(authored.source),
        };
      } else if (geometry?.kind === "generated" && "backend" in geometry.job) {
        job = { backend: "browser-manifold", recipe: geometry.job.recipe };
      } else return;

      const { collision, detail, tint } = appearance;
      // The browser uses entity.color when it bakes. A subsequent set_material
      // changes the tint and entity color without rebuilding the model.
      const bakeColor = color.parse(bakeColors?.get(id) ?? entity.color);
      const key = JSON.stringify({ job, color: bakeColor });
      // Detail generator provenance stays with its own recipe.
      const generator =
        !authored &&
        geometry?.kind === "generated" &&
        "backend" in geometry.job &&
        geometry.job.authoring &&
        "generator" in geometry.job.authoring
          ? geometry.job.authoring
          : undefined;
      const target: BakeTarget = {
        id,
        kind: "generated",
        collision,
        detail,
        ...(tint === undefined ? {} : { tint }),
        ...(generator ? { generator } : {}),
      };
      const existing = jobs.get(key);
      if (existing) existing.targets.push(target);
      else jobs.set(key, { job, color: bakeColor, targets: [target] });
      if (jobs.size > MAX_INITIAL_GEOMETRY_BAKES) return;
    }

    const bakedGeometry = new Map<string, GeneratedGeometryRecipe>();
    for (const { job, color, targets } of jobs.values()) {
      signal.throwIfAborted();
      const result = await worker.bake(job, color);
      signal.throwIfAborted();
      if (result.status !== "baked") return;
      const authoring =
        job.backend === "browser-procedural"
          ? {
              source: job.source,
              sourceHash: await hashBrowserProceduralSource(job.source),
            }
          : undefined;
      for (const { id, generator, ...geometry } of targets) {
        const provenance = authoring ?? generator;
        bakedGeometry.set(id, {
          ...geometry,
          job: {
            backend: "browser-manifold",
            recipe: result.recipe,
            ...(provenance === undefined ? {} : { authoring: provenance }),
          },
          model: result.metadata,
        });
      }
    }

    // For a compact snapshot, the parser supplies the source geometry for
    // linked copies. Keep existing entities as-is whenever no bake is needed.
    const entities = project.entities.map((entity, index) => {
      const geometry =
        bakedGeometry.get(entity.geometrySourceId ?? entity.id) ??
        entity.geometry ??
        parsed.entities[index].geometry;
      return geometry === entity.geometry ? entity : { ...entity, geometry };
    });
    const candidate = entities.some(
      (entity, index) => entity !== project.entities[index],
    )
      ? { ...project, entities }
      : project;
    // Linked copies derive authored source metadata from their root. Keep any
    // supplied sidecar entries for validation as well.
    const candidateProvenance = initialSceneProvenance(candidate);
    for (const [id, value] of sidecar) candidateProvenance.set(id, value);
    const after = await createSceneBinding(candidate, candidateProvenance);
    signal.throwIfAborted();
    if (
      after.revision === expected.revision &&
      after.digest === expected.digest
    )
      return candidate;
  } catch {
    // An unverified or cancelled bake cannot be used for detached review.
  } finally {
    await worker.close();
  }
}
