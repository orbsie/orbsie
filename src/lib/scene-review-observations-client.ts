import type { SceneReviewCaptureResult } from "./scene-review-capture";
import type { AssemblyFit } from "./assembly-fit";
import type { ObjectReviewEvidence } from "./object-review-evidence";
import type { SceneReviewStructuralObservations } from "./server/scene-review-observations";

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
