import { inspectSceneAssemblies } from "../assembly-inspection";
import { assemblyFitMatchesProject, type AssemblyFit } from "../assembly-fit";
import { modelingBuildingBlocks } from "../modeling-building-blocks";
import { compactSceneGeometry, type Project } from "../protocol";

/** The authoring snapshot sends a shared recipe once, on its source entity. */
export function modelingSceneSnapshot(project: Project) {
  return {
    ...compactSceneGeometry(project),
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
