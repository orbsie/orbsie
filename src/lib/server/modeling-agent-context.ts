import { inspectSceneAssemblies } from "../assembly-inspection";
import { assemblyFitMatchesProject, type AssemblyFit } from "../assembly-fit";
import { modelingBuildingBlocks } from "../modeling-building-blocks";
import type { Project } from "../protocol";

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
