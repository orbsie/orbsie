import { expect, it } from "vitest";
import {
  applyModelOperation,
  blankProject,
  hasEditableModelRecipes,
  modelCommandJSONSchemaForCapabilities,
  modelCommandSchemaForCapabilities,
  parseModelCommandForProcessing,
  projectSchema,
} from "../src/lib/protocol";
import { SceneApplicationError } from "../src/lib/scene-application-error";

const recipe = {
  version: 1 as const,
  revision: 4,
  output: "result",
  nodes: [
    {
      id: "base",
      kind: "box" as const,
      size: [2, 2, 2] as [number, number, number],
    },
    { id: "side", kind: "sphere" as const, radius: 1, segments: 16 },
    { id: "result", kind: "compose" as const, inputs: ["base", "side"] },
  ],
};

const bakedMetadata = {
  version: 1 as const,
  sha256: "a".repeat(64),
  bytes: 128,
  source: "browser-manifold" as const,
  kernelVersion: "fixture",
  bounds: { min: [-1, -1, -1], max: [1, 1, 1] },
  createdAt: "2026-11-30T00:00:00.000Z",
};

function projectWithGeometry(
  geometry: Record<string, unknown> = {
    kind: "generated",
    collision: "platform",
    detail: "refined",
    tint: "#abcdef",
    job: { backend: "browser-manifold", recipe },
    model: bakedMetadata,
  },
  stage: "ready" | "coarse" = "ready",
) {
  return projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: "model-1",
        label: "Model",
        position: [0, 0, 0],
        color: "#6ead60",
        stage,
        assetPolicy: "new-only",
        geometry,
      },
    ],
  });
}

function patch(replacements: unknown[], expectedRevision = recipe.revision) {
  return {
    type: "patch_model_recipe",
    id: "model-1",
    expectedRevision,
    replacements,
  };
}

function reasonFromPatch(
  project: ReturnType<typeof projectWithGeometry>,
  command: unknown,
) {
  try {
    parseModelCommandForProcessing(command, false, true, project);
  } catch (error) {
    if (error instanceof SceneApplicationError) return error.detail.reason;
    throw error;
  }
  throw new Error("Expected recipe patch rejection.");
}

it("lowers a revision-checked multi-node edit to canonical geometry", () => {
  const project = projectWithGeometry();
  expect(hasEditableModelRecipes(project)).toBe(true);

  const command = parseModelCommandForProcessing(
    patch([
      { id: "base", kind: "box", size: [3, 2, 2] },
      { id: "side", kind: "sphere", radius: 1.25, segments: 20 },
    ]),
    false,
    true,
    project,
  );
  if (command.type !== "set_geometry")
    throw new Error("Expected a canonical geometry command.");

  expect(command).toMatchObject({
    type: "set_geometry",
    id: "model-1",
    geometry: {
      kind: "generated",
      collision: "platform",
      detail: "refined",
      tint: "#abcdef",
      job: {
        backend: "browser-manifold",
        recipe: {
          version: 1,
          revision: 5,
          output: "result",
          nodes: [
            { id: "base", kind: "box", size: [3, 2, 2] },
            { id: "side", kind: "sphere", radius: 1.25, segments: 20 },
            { id: "result", kind: "compose", inputs: ["base", "side"] },
          ],
        },
      },
    },
  });
  expect(command).not.toHaveProperty("assetPolicy");
  if (command.geometry.kind !== "generated")
    throw new Error("Expected generated geometry.");
  expect(command.geometry).not.toHaveProperty("model");
  expect(command.geometry.job).not.toHaveProperty("authoring");
});

it("advertises an unbaked recipe when its entity is ready and refined", () => {
  const project = projectWithGeometry({
    kind: "generated",
    collision: "none",
    detail: "refined",
    job: { backend: "browser-manifold", recipe },
  });
  expect(hasEditableModelRecipes(project)).toBe(true);
  expect(
    hasEditableModelRecipes(projectWithGeometry(undefined, "coarse")),
  ).toBe(false);
  expect(
    hasEditableModelRecipes(
      projectWithGeometry({
        kind: "generated",
        detail: "coarse",
        job: { backend: "browser-manifold", recipe },
      }),
    ),
  ).toBe(false);
});

it("applies a recipe patch once while preserving the entity and policy", () => {
  const project = projectWithGeometry();
  const command = parseModelCommandForProcessing(
    patch([{ id: "base", kind: "box", size: [4, 2, 2] }]),
    false,
    true,
    project,
  );
  const result = applyModelOperation(
    project,
    {
      version: 1,
      projectId: project.id,
      runId: "run-1",
      operationId: "op-1",
      sequence: 1,
      baseRevision: project.revision,
      command,
    },
    { runId: "run-1", sequence: 0, seen: new Set() },
  );

  expect(result.project.revision).toBe(project.revision + 1);
  expect(result.project.entities[0]).toMatchObject({
    id: "model-1",
    stage: "ready",
    assetPolicy: "new-only",
    geometry: {
      kind: "generated",
      collision: "platform",
      tint: "#abcdef",
      job: { recipe: { revision: 5 } },
    },
  });
  expect(result.project.entities[0].geometry).not.toHaveProperty("model");
});

it("reports stale, ineligible, and invalid graph patches distinctly", () => {
  const project = projectWithGeometry();
  expect(
    reasonFromPatch(
      project,
      patch([{ id: "base", kind: "box", size: [3, 2, 2] }], 3),
    ),
  ).toBe("stale-model-recipe");

  const proceduralAuthoring = projectWithGeometry({
    kind: "generated",
    detail: "refined",
    job: {
      backend: "browser-manifold",
      recipe,
      authoring: {
        source: {
          version: 1,
          language: "quickjs",
          seed: 1,
          code: `({version:1,revision:0,output:"base",nodes:[{id:"base",kind:"box",size:[2,2,2]}]})`,
        },
        sourceHash: "b".repeat(64),
      },
    },
  });
  expect(hasEditableModelRecipes(proceduralAuthoring)).toBe(false);
  expect(
    reasonFromPatch(
      proceduralAuthoring,
      patch([{ id: "base", kind: "box", size: [3, 2, 2] }]),
    ),
  ).toBe("ineligible-model-recipe");

  expect(
    reasonFromPatch(
      project,
      patch([
        {
          id: "result",
          kind: "transform",
          input: "missing",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ]),
    ),
  ).toBe("invalid-model-recipe-patch");
});

it("advertises patches only in the opt-in browser model JSON schema", () => {
  const command = patch([{ id: "base", kind: "box", size: [3, 2, 2] }]);
  expect(
    modelCommandSchemaForCapabilities(false, true).safeParse(command).success,
  ).toBe(false);
  expect(
    JSON.stringify(modelCommandJSONSchemaForCapabilities(false, true)),
  ).not.toContain("patch_model_recipe");
  const advertised = modelCommandJSONSchemaForCapabilities(false, true, true);
  expect(JSON.stringify(advertised)).toContain("patch_model_recipe");
  expect(modelCommandJSONSchemaForCapabilities(false, true, true)).toBe(
    advertised,
  );
  expect(() => parseModelCommandForProcessing(command, false, true)).toThrow();
});
