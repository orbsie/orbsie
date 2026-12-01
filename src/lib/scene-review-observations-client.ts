import type { SceneReviewCaptureResult } from "./scene-review-capture";
import type { AssemblyFit } from "./assembly-fit";
import type { SceneReviewStructuralObservations } from "./server/scene-review-observations";

/** Send only bounded renderer facts; the PNG travels in its separate field. */
export function sceneReviewObservationsFromCapture(
  capture: SceneReviewCaptureResult,
  assemblyFit?: AssemblyFit,
): SceneReviewStructuralObservations {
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
  };
}
