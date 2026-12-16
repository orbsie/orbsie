import { inspectSceneAssemblies } from "../assembly-inspection";
import { assemblyFitMatchesProject, type AssemblyFit } from "../assembly-fit";
import { modelingBuildingBlocks } from "../modeling-building-blocks";
import { compactDetailGeometry } from "../detail-generators/expand";
import { DETAIL_GENERATORS_MODEL_FACING } from "../detail-generators/flags";
import { compactSceneGeometry, type Entity, type Project } from "../protocol";

/**
 * A generator-built object as its compact spec, when its stored recipe is
 * exactly what that spec builds today. The selected object, a tinted one or
 * a recipe edited since its expansion keeps the full recipe, so the model
 * can still patch it.
 */
function compactGeneratorEntity(entity: Entity, selectedId?: string): Entity {
  const { geometry } = entity;
  if (
    entity.id === selectedId ||
    geometry?.kind !== "generated" ||
    geometry.tint !== undefined ||
    !("backend" in geometry.job) ||
    geometry.job.backend !== "browser-manifold" ||
    !geometry.job.authoring ||
    !("generator" in geometry.job.authoring)
  )
    return entity;
  const spec = compactDetailGeometry(
    geometry.job.recipe,
    geometry.job.authoring,
  );
  if (!spec) return entity;
  return {
    ...entity,
    // The snapshot is prompt context only; it is never applied.
    geometry: {
      ...spec,
      ...(geometry.collision !== "none"
        ? { collision: geometry.collision }
        : {}),
    } as unknown as Entity["geometry"],
  };
}

/**
 * The authoring snapshot sends a shared recipe once, on its source entity.
 * When generators are model-facing, generator-built objects other than the
 * selected one are sent as their ~60 token spec instead of their recipe.
 */
export function modelingSceneSnapshot(
  project: Project,
  options: { selectedId?: string; compactGenerators?: boolean } = {},
) {
  const compact = compactSceneGeometry(project);
  const compactGenerators =
    options.compactGenerators ?? DETAIL_GENERATORS_MODEL_FACING;
  return {
    ...(compactGenerators
      ? {
          ...compact,
          entities: compact.entities.map((entity) =>
            compactGeneratorEntity(entity, options.selectedId),
          ),
        }
      : compact),
    messages: [],
  };
}

export function modelingAgentContext(
  project: Project,
  browserModeling: boolean,
  assemblyFit?: AssemblyFit,
) {
  if (!browserModeling) return {};
  return {
    editableModelingBlocks: modelingBuildingBlocks,
    ...(project.entities.some(({ stage }) => stage === "ready")
      ? { assemblyInspection: inspectSceneAssemblies(project) }
      : {}),
    ...(assemblyFit && assemblyFitMatchesProject(assemblyFit, project)
      ? { assemblyFit }
      : {}),
  };
}
