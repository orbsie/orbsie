import { measureAssemblyFit } from "./assembly-fit-client";
import { measureObjectReviewEvidence } from "./object-review-evidence-client";
import type { Project } from "./protocol";
import type { SceneReviewImage, SceneReviewRenderer } from "./review-image";
import {
  captureSceneReview,
  type SceneReviewCaptureResult,
} from "./scene-review-capture";
import type { AssemblyFit } from "./assembly-fit";
import type { ObjectReviewEvidence } from "./object-review-evidence";
import type { SceneReviewStructuralObservations } from "./server/scene-review-observations";

export type AuthoringReviewEvidence = {
  structuralObservations?: SceneReviewStructuralObservations;
  reviewImage?: SceneReviewImage;
};

export async function collectAuthoringReviewEvidence({
  project,
  selected,
  renderer,
  includeImage,
  signal,
  onCaptureFailure,
}: {
  project: Project;
  selected?: string;
  renderer?: SceneReviewRenderer;
  includeImage: boolean;
  signal: AbortSignal;
  onCaptureFailure?: (error: unknown) => void;
}): Promise<AuthoringReviewEvidence> {
  signal.throwIfAborted();
  const [capture, assemblyFit, objectInspection] = await Promise.all([
    includeImage
      ? captureSceneReview({
          projectId: project.id,
          revision: project.revision,
          timeoutMs: 10_000,
          modelViews: { selectedEntityId: selected },
          renderer,
          signal,
        }).catch((error: unknown) => {
          signal.throwIfAborted();
          onCaptureFailure?.(error);
          return undefined;
        })
      : undefined,
    measureAssemblyFit(project, selected, signal),
    measureObjectReviewEvidence(project, selected, signal),
  ]);
  signal.throwIfAborted();
  if (capture)
    return {
      structuralObservations: sceneReviewObservationsFromCapture(
        capture,
        assemblyFit,
        objectInspection,
      ),
      reviewImage: {
        projectId: capture.projectId,
        revision: capture.revision,
        renderer: capture.renderer,
        width: capture.width,
        height: capture.height,
        image: capture.image,
      },
    };
  if (assemblyFit || objectInspection)
    return {
      structuralObservations: {
        projectId: project.id,
        revision: project.revision,
        ...(assemblyFit ? { assemblyFit } : {}),
        ...(objectInspection
          ? { objectInspection, objectInspectionSource: "baked-mesh" }
          : {}),
      },
    };
  return {};
}

/** Send only bounded renderer facts; the PNG travels in its separate field. */
export function sceneReviewObservationsFromCapture(
  capture: SceneReviewCaptureResult,
  assemblyFit?: AssemblyFit,
  objectInspection?: ObjectReviewEvidence,
): SceneReviewStructuralObservations {
  const readyAssets = new Set(capture.readiness.readyAssetIds);
  return {
    projectId: capture.projectId,
    revision: capture.revision,
    renderer: capture.renderer,
    ...(capture.cameraView
      ? {
          cameraView: {
            position: [...capture.cameraView.position],
            forward: [...capture.cameraView.forward],
          },
        }
      : {}),
    renderedRevision: capture.readiness.renderedRevision,
    transitionSettled: capture.readiness.transitionSettled,
    readyAssetIds: [...capture.readiness.readyAssetIds],
    pendingAssetIds: [...capture.readiness.pendingAssetIds],
    failedAssetIds: [...capture.readiness.failedAssetIds],
    ...(assemblyFit?.projectId === capture.projectId &&
    assemblyFit.revision === capture.revision
      ? { assemblyFit }
      : {}),
    ...(objectInspection?.projectId === capture.projectId &&
    objectInspection.revision === capture.revision &&
    capture.readiness.renderedRevision === capture.revision &&
    objectInspection.objects.every(({ entityId }) => readyAssets.has(entityId))
      ? { objectInspection }
      : {}),
  };
}
