import { describe, expect, it } from "vitest";
import { inspectSceneAssemblies } from "../src/lib/assembly-inspection";
import { assemblyFitSchema } from "../src/lib/assembly-fit";
import { deriveAssetPolicy } from "../src/lib/asset-policy";
import { blankProject, projectSchema } from "../src/lib/protocol";
import { buildProviderMessages } from "../src/lib/server/generation";
import {
  sceneReviewStructuralObservationsSchema,
  validateSceneReviewStructuralObservations,
} from "../src/lib/server/scene-review-observations";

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

  it("supplies fit evidence only for the ready baked parts in that revision", () => {
    const makePart = (id: string, sha256: string) => ({
      ...part(id, 0),
      parentId: undefined,
      geometry: {
        kind: "generated",
        detail: "refined",
        job: {
          backend: "browser-manifold",
          recipe: {
            version: 1,
            revision: 0,
            output: "body",
            nodes: [{ id: "body", kind: "box", size: [2, 2, 2] }],
          },
        },
        model: {
          source: "browser-manifold",
          version: 1,
          sha256,
          bytes: 200,
          createdAt: "2026-11-30T00:00:00.000Z",
          bounds: { min: [-1, -1, -1], max: [1, 1, 1] },
          kernelVersion: "fixture",
        },
      },
    });
    const project = projectSchema.parse({
      ...blankProject(),
      revision: 7,
      entities: [
        makePart("pin", "a".repeat(64)),
        makePart("sleeve", "b".repeat(64)),
      ],
    });
    const assemblyFit = assemblyFitSchema.parse({
      projectId: project.id,
      revision: project.revision,
      basis: "resting-baked-solids",
      candidatePairCount: 1,
      pairs: [
        {
          parts: [
            { entityId: "pin", sha256: "a".repeat(64) },
            { entityId: "sleeve", sha256: "b".repeat(64) },
          ],
          result: { status: "separated", gapMeters: 0.199 },
        },
      ],
    });
    const prompt = "Check the clearance within the sleeve.";
    const providerInput = (fit = assemblyFit) => {
      const messages = buildProviderMessages({
        prompt,
        project,
        localModeling: false,
        browserModeling: true,
        assetPolicy: deriveAssetPolicy(prompt, undefined, project),
        outputFormat: "ndjson",
        assemblyFit: fit,
      });
      return JSON.parse(
        String(messages.find(({ role }) => role === "user")!.content),
      );
    };
    expect(providerInput().assemblyFit).toEqual(assemblyFit);
    expect(
      providerInput({ ...assemblyFit, revision: 6 }).assemblyFit,
    ).toBeUndefined();
    const replaced = structuredClone(assemblyFit);
    replaced.pairs[0].parts[1].sha256 = "c".repeat(64);
    expect(providerInput(replaced).assemblyFit).toBeUndefined();
    const observations = sceneReviewStructuralObservationsSchema.parse({
      projectId: project.id,
      revision: project.revision,
      assemblyFit,
    });
    expect(() =>
      validateSceneReviewStructuralObservations(project, observations),
    ).not.toThrow();
    expect(() =>
      validateSceneReviewStructuralObservations(project, {
        ...observations,
        assemblyFit: replaced,
      }),
    ).toThrow("another scene revision");
  });
});
