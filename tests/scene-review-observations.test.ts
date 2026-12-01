import { describe, expect, it } from "vitest";
import {
  MAX_SCENE_POSITION,
  blankProject,
  entitySchema,
} from "../src/lib/protocol";
import {
  sceneReviewStructuralObservationsSchema,
  sceneReviewFeedback,
  validateSceneReviewStructuralObservations,
} from "../src/lib/server/scene-review-observations";

describe("review structural observations", () => {
  it("binds renderer feedback to the reviewed world and revision", () => {
    const project = blankProject();
    const observations = {
      projectId: project.id,
      revision: project.revision,
      renderer: "software" as const,
      cameraView: {
        position: [3, 4, 8] as [number, number, number],
        forward: [0, -0.2, -0.98] as [number, number, number],
      },
      renderedRevision: project.revision,
    };
    expect(() =>
      validateSceneReviewStructuralObservations(project, observations),
    ).not.toThrow();
    expect(sceneReviewFeedback("Check the horizon", observations)).toContain(
      `"projectId":"${project.id}"`,
    );
    expect(() =>
      validateSceneReviewStructuralObservations(project, {
        ...observations,
        revision: project.revision + 1,
      }),
    ).toThrow("another scene revision");
    expect(() =>
      validateSceneReviewStructuralObservations(project, {
        ...observations,
        bounds: [{ entityId: "missing", min: [0, 0, 0], max: [1, 1, 1] }],
      }),
    ).toThrow("unknown object");
  });

  it("rejects combined feedback that exceeds the private transport limit", () => {
    expect(() =>
      sceneReviewFeedback("x".repeat(64 * 1024 + 1), undefined),
    ).toThrow("too large");
  });

  it("binds mesh measurements to the displayed asset and content hash", () => {
    const sha256 = "a".repeat(64);
    const entity = entitySchema.parse({
      id: "enclosure",
      label: "Enclosure",
      position: [0, 0, 0],
      stage: "ready",
      geometry: {
        kind: "generated",
        detail: "refined",
        collision: "none",
        job: {
          backend: "browser-manifold",
          recipe: {
            version: 1,
            revision: 0,
            output: "shell",
            nodes: [{ id: "shell", kind: "box", size: [1, 1, 1] }],
          },
        },
        model: {
          version: 1,
          source: "browser-manifold",
          kernelVersion: "3.3.2",
          sha256,
          bytes: 800,
          createdAt: "2026-12-01T00:00:00.000Z",
          bounds: { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
        },
      },
    });
    const project = { ...blankProject(), revision: 3, entities: [entity] };
    const identity = { projectId: project.id, revision: project.revision };
    const observations = sceneReviewStructuralObservationsSchema.parse({
      ...identity,
      renderedRevision: project.revision,
      readyAssetIds: [entity.id],
      objectInspection: {
        ...identity,
        candidateCount: 1,
        basis: "baked-model-local",
        objects: [
          {
            entityId: entity.id,
            sha256,
            dimensionsMeters: [1, 1, 1],
            connectedComponents: 1,
            triangleCount: 12,
            silhouette: {
              front: "ffffffffffffffff",
              right: "ffffffffffffffff",
              top: "ffffffffffffffff",
            },
            materialSlotIds: [],
          },
        ],
      },
    });
    expect(() =>
      validateSceneReviewStructuralObservations(project, observations),
    ).not.toThrow();
    for (const patch of [{ readyAssetIds: [] }, { renderedRevision: 2 }])
      expect(() =>
        validateSceneReviewStructuralObservations(project, {
          ...observations,
          ...patch,
        }),
      ).toThrow("another rendered scene revision");
    const baked = sceneReviewStructuralObservationsSchema.parse({
      ...identity,
      objectInspection: observations.objectInspection,
      objectInspectionSource: "baked-mesh",
    });
    expect(() =>
      validateSceneReviewStructuralObservations(project, baked),
    ).not.toThrow();
    baked.objectInspection!.objects[0].sha256 = "b".repeat(64);
    expect(() =>
      validateSceneReviewStructuralObservations(project, baked),
    ).toThrow("mesh identities");
    observations.objectInspection!.objects[0].sha256 = "b".repeat(64);
    expect(() =>
      validateSceneReviewStructuralObservations(project, observations),
    ).toThrow("another rendered scene revision");
  });

  it("accepts finite distant world bounds without widening the evidence budget", () => {
    const entity = entitySchema.parse({
      id: "far-tree",
      label: "Far tree",
      position: [MAX_SCENE_POSITION, 0, -MAX_SCENE_POSITION],
      stage: "ready",
    });
    const project = { ...blankProject(), entities: [entity] };
    const observations = sceneReviewStructuralObservationsSchema.parse({
      projectId: project.id,
      revision: project.revision,
      bounds: [
        {
          entityId: entity.id,
          min: [MAX_SCENE_POSITION - 5, -2, -MAX_SCENE_POSITION - 5],
          max: [MAX_SCENE_POSITION + 5, 8, -MAX_SCENE_POSITION + 5],
        },
      ],
    });
    expect(() =>
      validateSceneReviewStructuralObservations(project, observations),
    ).not.toThrow();
    expect(() =>
      sceneReviewStructuralObservationsSchema.parse({
        ...observations,
        bounds: [
          {
            entityId: entity.id,
            min: [Number.MAX_VALUE, 0, 0],
            max: [Number.MAX_VALUE, 1, 1],
          },
        ],
      }),
    ).toThrow();
  });

  it("strictly bounds optional camera position and normalized forward direction", () => {
    const project = blankProject();
    const cameraView = {
      position: [0, 2, 8] as [number, number, number],
      forward: [0, -0.2, -0.98] as [number, number, number],
    };
    const observations = {
      projectId: project.id,
      revision: project.revision,
      cameraView,
    };
    expect(sceneReviewStructuralObservationsSchema.parse(observations)).toEqual(
      observations,
    );
    expect(() =>
      sceneReviewStructuralObservationsSchema.parse({
        ...observations,
        cameraView: { ...observations.cameraView, extra: true },
      }),
    ).toThrow();
    expect(() =>
      sceneReviewStructuralObservationsSchema.parse({
        ...observations,
        cameraView: {
          position: [0, 2, Number.POSITIVE_INFINITY],
          forward: [0, 0, -1],
        },
      }),
    ).toThrow();
    expect(() =>
      sceneReviewStructuralObservationsSchema.parse({
        ...observations,
        cameraView: {
          position: [0, 2, 8],
          forward: [0, 0, -0.5],
        },
      }),
    ).toThrow("normalized");
    expect(() =>
      validateSceneReviewStructuralObservations(project, {
        projectId: project.id,
        revision: project.revision + 1,
        cameraView: observations.cameraView,
      }),
    ).toThrow("another scene revision");
  });
});
