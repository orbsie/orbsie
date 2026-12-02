import Module, { type ManifoldToplevel } from "manifold-3d";
import { Vector3 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import { generatedGLBBounds } from "../src/lib/generated-glb";
import {
  compileParametricAssembly,
  PARAMETRIC_ASSEMBLY_LIMITS,
  type ParametricAssemblyInput,
} from "../src/lib/parametric-assembly";
import {
  applyModelOperation,
  blankProject,
  committed,
  modelCommandSchemaForCapabilities,
  parseModelCommandForProcessing,
  projectSchema,
  type Cursor,
} from "../src/lib/protocol";
import { resolveSceneTransforms } from "../src/lib/scene-transform";

const frameSpec = {
  version: 1,
  template: "opening-frame",
  id: "gallery-frame",
  parameters: {
    openingWidth: 2,
    openingHeight: 1.8,
    memberWidth: 0.12,
    depth: 0.2,
  },
} satisfies ParametricAssemblyInput;

const shaftSpec = {
  version: 1,
  template: "shaft-and-sleeve",
  id: "spindle",
  parameters: {
    shaftRadius: 0.2,
    shaftLength: 0.7,
    sleeveLength: 0.5,
    wallThickness: 0.15,
    radialClearance: 0.01,
    insertionDepth: 0.15,
  },
} satisfies ParametricAssemblyInput;

const railingSpec = {
  version: 1,
  template: "curved-railing",
  id: "balcony-rail",
  parameters: {
    radius: 2.5,
    sweepDegrees: 110,
    height: 1.05,
    railRadius: 0.08,
    postRadius: 0.035,
    sections: 3,
  },
} satisfies ParametricAssemblyInput;

let manifold: ManifoldToplevel;
beforeAll(async () => {
  manifold = await Module();
  manifold.setup();
});

describe("parametric assemblies", () => {
  it.each([frameSpec, shaftSpec, railingSpec])(
    "compiles $template to accepted editable operations and evaluated GLBs",
    (spec) => {
      const assembly = compileParametricAssembly(spec);
      const schema = modelCommandSchemaForCapabilities(false, true);
      const ordinaryCommands = assembly.commands.filter(
        ({ type }) => type !== "record_parametric_assembly",
      );
      expect(ordinaryCommands.map((command) => schema.parse(command))).toEqual(
        ordinaryCommands,
      );
      const finalGeometry = assembly.commands.findLastIndex(
        ({ type }) => type === "set_geometry",
      );
      expect(
        assembly.commands.findIndex(({ type }) => type === "set_anchor"),
      ).toBeGreaterThan(finalGeometry);
      expect(assembly.commands.at(-1)).toMatchObject({
        type: "record_parametric_assembly",
        id: spec.id,
        expectedRevision: null,
        assembly: {
          version: 1,
          revision: 0,
          template: spec.template,
          parameters: spec.parameters,
        },
      });
      let project = blankProject();
      let cursor: Cursor = {
        runId: "assembly-run",
        sequence: 0,
        seen: new Set(),
      };
      for (const command of assembly.commands) {
        ({ project, cursor } = applyModelOperation(
          project,
          {
            version: 1,
            projectId: project.id,
            runId: cursor.runId,
            operationId: `op-${cursor.sequence + 1}`,
            sequence: cursor.sequence + 1,
            baseRevision: project.revision,
            command,
          },
          cursor,
        ));
      }

      const saved = projectSchema.parse(
        JSON.parse(JSON.stringify(committed(project))),
      );
      expect(saved.groups).toEqual([assembly.group]);
      expect(saved.entities.map(({ id }) => id)).toEqual(
        assembly.components.map(({ id }) => id),
      );
      for (const [index, component] of assembly.components.entries()) {
        const entity = saved.entities[index];
        expect(entity.stage).toBe("ready");
        expect(entity.parentId).toBe(spec.id);
        expect(entity.anchors).toEqual(component.anchors);
        expect(entity.geometrySourceId).toBeUndefined();
        expect(entity.geometry).toMatchObject({
          kind: "generated",
          job: { backend: "browser-manifold", recipe: component.recipe },
        });
        const mesh = evaluateManifoldBrowserModelRecipe(
          component.recipe,
          manifold,
        );
        expect(mesh.statistics.triangles).toBeGreaterThan(0);
        const bytes = bakeBrowserModelGLB(mesh, { color: entity.color });
        expect(generatedGLBBounds(bytes)).toEqual({
          min: mesh.bounds.min.map(Math.fround),
          max: mesh.bounds.max.map(Math.fround),
        });
      }
    },
  );

  it("changes jamb positions and only rebuilds the rails when widening an opening", () => {
    const initial = compileParametricAssembly(frameSpec);
    const wider = compileParametricAssembly({
      ...frameSpec,
      parameters: { ...frameSpec.parameters, openingWidth: 3.5 },
    });
    expect(
      wider.components.map(({ id, recipe }) => [id, recipe.output]),
    ).toEqual(initial.components.map(({ id, recipe }) => [id, recipe.output]));
    const editedRecipes = wider.components.filter(
      (part, index) =>
        JSON.stringify(part.recipe) !==
        JSON.stringify(initial.components[index].recipe),
    );
    expect(editedRecipes.map(({ key }) => key)).toEqual(["head", "sill"]);
    expect(wider.components[0].position[0]).toBeCloseTo(-1.81);
    expect(wider.components[1].position[0]).toBeCloseTo(1.81);
    for (const { sourcePosition, targetPosition } of wider.attachments) {
      expect(sourcePosition).toEqual(targetPosition);
    }

    const door = compileParametricAssembly({
      ...frameSpec,
      parameters: { ...frameSpec.parameters, sill: false },
    });
    expect(door.components.map(({ id }) => id)).toEqual(
      initial.components
        .filter(({ key }) => key !== "sill")
        .map(({ id }) => id),
    );
    expect(door.attachments.map(({ id }) => id)).toEqual([
      "head-left",
      "head-right",
    ]);
  });

  it("changes sleeve wall independently and positions the shaft tip inside the bore", () => {
    const initial = compileParametricAssembly(shaftSpec);
    const thicker = compileParametricAssembly({
      ...shaftSpec,
      parameters: { ...shaftSpec.parameters, wallThickness: 0.26 },
    });
    const [sleeve, shaft] = thicker.components;
    expect(shaft).toEqual(initial.components[1]);
    expect(sleeve.recipe.nodes).toEqual([
      expect.objectContaining({
        id: "sleeve-stock",
        radius: expect.closeTo(0.47),
      }),
      ...initial.components[0].recipe.nodes.slice(1),
    ]);
    const [fit] = thicker.attachments;
    expect(fit).toMatchObject({
      source: { id: shaft.id, name: "tip" },
      target: { id: sleeve.id, name: "bore-mouth" },
      offset: [0, -0.15, 0],
      targetPosition: [0, 0.25, 0],
    });
    expect(fit.sourcePosition[1]).toBeCloseTo(0.1, 9);

    const meshes = [sleeve, shaft].map(({ recipe }) => {
      const mesh = evaluateManifoldBrowserModelRecipe(recipe, manifold);
      return manifold.Manifold.ofMesh(
        new manifold.Mesh({
          numProp: 3,
          vertProperties: mesh.vertices,
          triVerts: mesh.indices,
        }),
      );
    });
    const placedShaft = meshes[1].translate(shaft.position);
    try {
      expect(placedShaft.boundingBox().min[1]).toBeCloseTo(
        fit.sourcePosition[1],
      );
      expect(meshes[0].minGap(placedShaft, 1)).toBeCloseTo(
        shaftSpec.parameters.radialClearance * Math.cos(Math.PI / 32),
        5,
      );
    } finally {
      placedShaft.delete();
      meshes.forEach((mesh) => mesh.delete());
    }
  });

  it("matches actual rail cap endpoints to post sockets after group rotation", () => {
    const assembly = compileParametricAssembly({
      ...railingSpec,
      position: [8, 2, -4],
      rotation: [0.2, 0.7, -0.1],
    });
    const scene = resolveSceneTransforms({
      groups: [assembly.group],
      entities: assembly.components,
    });
    for (const { source, target, sourcePosition } of assembly.attachments) {
      const rail = assembly.components.find(({ id }) => id === source.id)!;
      const post = assembly.components.find(({ id }) => id === target.id)!;
      const railMatrix = scene.entities.get(rail.id)!.worldMatrix;
      const postMatrix = scene.entities.get(post.id)!.worldMatrix;
      const railAnchor = rail.anchors.find(({ name }) => name === source.name)!;
      const postAnchor = post.anchors.find(({ name }) => name === target.name)!;
      const railPoint = new Vector3(...railAnchor.position).applyMatrix4(
        railMatrix,
      );
      const postPoint = new Vector3(...postAnchor.position).applyMatrix4(
        postMatrix,
      );
      expect(railPoint.distanceTo(postPoint)).toBeLessThan(1e-8);
      expect(
        railPoint.distanceTo(
          new Vector3(...sourcePosition).applyMatrix4(
            scene.groups.get(assembly.group.id)!.worldMatrix,
          ),
        ),
      ).toBeLessThan(1e-8);

      const expectedCapTop = new Vector3(...railAnchor.position);
      expectedCapTop.y += railingSpec.parameters.railRadius;
      const { vertices } = evaluateManifoldBrowserModelRecipe(
        rail.recipe,
        manifold,
      );
      let capDistance = Infinity;
      for (let index = 0; index < vertices.length; index += 3) {
        const point = new Vector3().fromArray(vertices, index);
        capDistance = Math.min(capDistance, point.distanceTo(expectedCapTop));
      }
      expect(capDistance).toBeLessThan(1e-6);
    }
  });

  it("keeps repeated rail recipes independently patchable", () => {
    const assembly = compileParametricAssembly(railingSpec);
    const [first, second] = assembly.components.filter(({ key }) =>
      key.startsWith("rail-"),
    );
    expect(first.recipe).toEqual(second.recipe);
    expect(first.recipe).not.toBe(second.recipe);
    const original = first.recipe.nodes.find(
      (node) => node.kind === "revolve",
    )!;
    const command = parseModelCommandForProcessing(
      {
        type: "patch_model_recipe",
        id: first.id,
        expectedRevision: 0,
        replacements: [{ ...original, segments: 48 }],
      },
      false,
      true,
      {
        entities: [first, second].map((part) => ({
          ...part,
          stage: "ready",
          geometry: {
            kind: "generated",
            detail: "refined",
            collision: "none",
            job: { backend: "browser-manifold", recipe: part.recipe },
          },
        })),
      },
    );
    expect(command).toMatchObject({
      type: "set_geometry",
      id: first.id,
      geometry: {
        job: {
          recipe: {
            revision: 1,
            nodes: [
              expect.objectContaining({ id: original.id, segments: 48 }),
              first.recipe.nodes[1],
            ],
          },
        },
      },
    });
    expect(second.recipe.revision).toBe(0);
    expect(second.recipe.nodes[0]).toEqual(original);
  });

  it("bounds the number of separately addressable curved rail parts and joins", () => {
    const full = compileParametricAssembly({
      ...railingSpec,
      parameters: { ...railingSpec.parameters, sections: 8 },
    });
    expect(full.components).toHaveLength(
      PARAMETRIC_ASSEMBLY_LIMITS.maxComponents,
    );
    expect(full.attachments).toHaveLength(
      PARAMETRIC_ASSEMBLY_LIMITS.maxAttachments,
    );
    expect(new Set(full.components.map(({ id }) => id)).size).toBe(
      full.components.length,
    );
  });

  it.each([
    { ...frameSpec, template: "unknown-module" },
    { ...frameSpec, version: 2 },
    { ...frameSpec, id: "reserved--namespace" },
    { ...frameSpec, parentId: "gallery-frame" },
    {
      ...frameSpec,
      parameters: { ...frameSpec.parameters, openingWidth: Infinity },
    },
    { ...frameSpec, parameters: { ...frameSpec.parameters, depth: 0.001 } },
    {
      ...frameSpec,
      parameters: { ...frameSpec.parameters, caption: "unknown field" },
    },
    {
      ...shaftSpec,
      parameters: { ...shaftSpec.parameters, insertionDepth: 0.6 },
    },
    { ...railingSpec, parameters: { ...railingSpec.parameters, sections: 9 } },
    {
      ...railingSpec,
      parameters: { ...railingSpec.parameters, radius: 0.5, postRadius: 0.4 },
    },
    {
      ...railingSpec,
      parameters: { ...railingSpec.parameters, height: 0.1, railRadius: 0.15 },
    },
  ])(
    "rejects an invalid template, parameter, or placement %#",
    (invalidSpec) => {
      expect(() => compileParametricAssembly(invalidSpec)).toThrow();
    },
  );
});
