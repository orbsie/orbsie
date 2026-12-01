import { describe, expect, it } from "vitest";
import { inspectSceneAssemblies } from "../src/lib/assembly-inspection";
import { blankProject, projectSchema } from "../src/lib/protocol";

function part(id: string, x: number) {
  return {
    id,
    label: id,
    position: [x, 0, 0],
    parentId: "housing",
    scale: [1, 1, 1],
    color: "#908871",
    stage: "ready",
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [
        {
          shape: "box",
          position: [0, 0, 0],
          scale: [1, 1, 1],
          color: "#908871",
        },
      ],
    },
  };
}

describe("revision-bound assembly inspection", () => {
  it("measures world-space dimensions, separate clusters, overlap, and clearance", () => {
    const project = projectSchema.parse({
      ...blankProject(),
      revision: 7,
      groups: [
        {
          id: "base",
          label: "Mount",
          position: [15, 0, 0],
          scale: [1, 1, 2],
          rotation: [0, Math.PI / 2, 0],
        },
        {
          id: "housing",
          label: "Housing",
          parentId: "base",
          position: [0, 0, 0],
          scale: [2, 1, 1],
        },
      ],
      entities: [
        part("body", 0),
        part("boss", 0.75),
        {
          ...part("lid", 3),
          behavior: { type: "move", axis: "x", amplitude: 8, speed: 1 },
        },
        { ...part("placeholder", 9), stage: "seed" },
      ],
    });
    const report = inspectSceneAssemblies(project);
    expect(report).toMatchObject({
      projectId: project.id,
      revision: 7,
      basis: "resting-world-aabb",
      measurements: [
        { entityId: "body", dimensionsMeters: [2, 1, 2] },
        { entityId: "boss", dimensionsMeters: [2, 1, 2] },
        { entityId: "lid", dimensionsMeters: [2, 1, 2] },
      ],
    });
    expect(report.assemblies).toHaveLength(2);
    for (const assembly of report.assemblies)
      expect(assembly).toMatchObject({
        measuredPartCount: 3,
        boundsClusters: [["body", "boss"], ["lid"]],
        nearestPositiveClearance: {
          ids: ["boss", "lid"],
          lowerBoundMeters: 2.5,
        },
        overlapCandidates: [
          { ids: ["body", "boss"], overlapMeters: [2, 1, 0.5] },
        ],
      });
  });
});
