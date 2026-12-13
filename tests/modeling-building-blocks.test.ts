import Module from "manifold-3d";
import { Matrix4 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { measureAssemblySolidPair } from "../src/lib/assembly-solid-kernel";
import {
  BROWSER_MANIFOLD_KERNEL_VERSION,
  parseBrowserModelRecipe,
  patchBrowserModelRecipe,
  type BrowserModelRecipe,
} from "../src/lib/browser-modeling";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { bundleGeneratedAssets } from "../src/lib/generated-bundle";
import { generatedGLBBounds } from "../src/lib/generated-glb";
import {
  describeGeneratedModel,
  generatedModelPath,
} from "../src/lib/generated-models";
import { modelingBuildingBlocks as blocks } from "../src/lib/modeling-building-blocks";
import { inspectObjectMesh } from "../src/lib/object-mesh-inspection";
import {
  blankProject,
  modelCommandSchemaForCapabilities,
  projectSchema,
} from "../src/lib/protocol";

let manifold: Awaited<ReturnType<typeof Module>>;
beforeAll(async () => {
  manifold = await Module();
  manifold.setup();
});

function evaluate(recipe: BrowserModelRecipe) {
  return evaluateManifoldBrowserModelRecipe(
    parseBrowserModelRecipe(recipe),
    manifold,
  );
}

function solid(recipe: BrowserModelRecipe) {
  const mesh = evaluate(recipe);
  return manifold.Manifold.ofMesh(
    new manifold.Mesh({
      numProp: 3,
      vertProperties: mesh.vertices,
      triVerts: mesh.indices,
    }),
  );
}

const { sleeve, pin } = blocks.assemblyConnections.parts;

describe("editable modeling building blocks", () => {
  it.each([
    blocks.profilesAndPaths.recipe,
    blocks.solidModifiers.recipe,
    sleeve.recipe,
    pin.recipe,
    blocks.instancesAndPatterns.recipe,
    blocks.instancesAndPatterns.cutRecipe,
    blocks.surfaceAssignments.recipe,
    blocks.stylizedFigure.recipe,
    blocks.architecturalLantern.recipe,
  ])("bakes $output to a valid GLB from its serialized source", (recipe) => {
    const mesh = evaluate(JSON.parse(JSON.stringify(recipe)));
    const glb = bakeBrowserModelGLB(mesh, { color: "#ffffff" });
    expect(generatedGLBBounds(glb)).toEqual({
      min: mesh.bounds.min.map(Math.fround),
      max: mesh.bounds.max.map(Math.fround),
    });
  });

  it("leaves the specified shell walls and floor and repeats six separated ribs", () => {
    const shell = solid(blocks.solidModifiers.recipe);
    const pattern = solid(blocks.instancesAndPatterns.recipe);
    try {
      expect(shell.volume()).toBeCloseTo(2 * 1 * 1.2 - 1.8 * 0.9 * 1, 5);
      expect(pattern.volume()).toBeCloseTo(6 * 0.1 * 0.4 * 0.3, 5);
    } finally {
      pattern.delete();
      shell.delete();
    }
  });

  it("adds a through-hole with a count-only edit and preserves the stock bounds", () => {
    const recipe = blocks.instancesAndPatterns.cutRecipe;
    const original = solid(recipe);
    const revised = solid(
      patchBrowserModelRecipe(
        recipe,
        {
          parameters: [{ id: "cut-pattern", path: "count", value: 4 }],
        },
        recipe.revision,
      ),
    );
    const holeVolume =
      (24 / 2) * 0.09 ** 2 * Math.sin((2 * Math.PI) / 24) * 0.2;
    try {
      expect(original.volume()).toBeCloseTo(
        2.6 * 0.2 * 0.65 - 3 * holeVolume,
        6,
      );
      expect(original.volume() - revised.volume()).toBeCloseTo(holeVolume, 6);
      expect(revised.boundingBox()).toEqual(original.boundingBox());
    } finally {
      revised.delete();
      original.delete();
    }
  });

  it("places the pin tip inside the bore with the specified radial clearance", () => {
    const receiver = solid(sleeve.recipe);
    const shaft = solid(pin.recipe);
    const placed = shaft.translate([...pin.position]);
    try {
      const tipY = placed.boundingBox().min[1];
      const mouthY = receiver.boundingBox().max[1];
      expect(tipY).toBeCloseTo(pin.position[1] + pin.tip[1], 6);
      expect(mouthY).toBeCloseTo(sleeve.mouth[1], 6);
      expect(mouthY - tipY).toBeCloseTo(
        blocks.assemblyConnections.insertionDepth,
        6,
      );
      // Both cylinders have the same 32-sided section. Measure clearance at the flats.
      expect(receiver.minGap(placed, 1)).toBeCloseTo(
        blocks.assemblyConnections.radialClearance * Math.cos(Math.PI / 32),
        5,
      );
    } finally {
      placed.delete();
      shaft.delete();
      receiver.delete();
    }
  });

  it("measures changed mechanical clearance from the generated solid pair", () => {
    const edited = patchBrowserModelRecipe(
      sleeve.recipe,
      {
        parameters: [{ id: "through-bore", path: "radius", value: 0.225 }],
      },
      sleeve.recipe.revision,
    );
    expect(edited.nodes.filter(({ id }) => id !== "through-bore")).toEqual(
      sleeve.recipe.nodes.filter(({ id }) => id !== "through-bore"),
    );
    const pinMesh = evaluate(pin.recipe);
    const pairs = [sleeve.recipe, edited].map((recipe) => {
      const sleeveMesh = evaluate(recipe);
      return measureAssemblySolidPair(
        manifold,
        {
          positions: sleeveMesh.vertices,
          indices: sleeveMesh.indices,
          matrix: new Matrix4().makeTranslation(...sleeve.position).elements,
        },
        {
          positions: pinMesh.vertices,
          indices: pinMesh.indices,
          matrix: new Matrix4().makeTranslation(...pin.position).elements,
        },
      );
    });
    for (const [index, result] of pairs.entries()) {
      expect(result.status).toBe("separated");
      if (result.status !== "separated")
        throw Error("Expected a measurable pin clearance.");
      expect(result.gapMeters).toBeCloseTo(
        [0.01, 0.025][index] * Math.cos(Math.PI / 32),
        5,
      );
    }
  });

  it("extends the curved section and preserves its profiles", () => {
    const recipe = blocks.profilesAndPaths.recipe;
    const edited = patchBrowserModelRecipe(
      recipe,
      {
        parameters: [{ id: "bent-section", path: "path.2.0", value: 0.95 }],
      },
      recipe.revision,
    );
    expect(edited.nodes[0]).toEqual({
      ...recipe.nodes[0],
      path: [
        [0, 0, 0],
        [0, 0.8, 0],
        [0.95, 1.3, 0],
      ],
    });
    const before = generatedGLBBounds(
      bakeBrowserModelGLB(evaluate(recipe), { color: "#5a6c6e" }),
    );
    const after = generatedGLBBounds(
      bakeBrowserModelGLB(evaluate(edited), { color: "#5a6c6e" }),
    );
    expect(after.max[0] - before.max[0]).toBeGreaterThan(0.35);
    // Interpolation also moves samples between the two fixed path knots.
    expect(Math.abs(after.min[0] - before.min[0])).toBeLessThan(0.025);
  });

  it("updates both arms of a sculpted figure through their shared source", () => {
    const recipe = blocks.stylizedFigure.recipe;
    const edited = patchBrowserModelRecipe(
      recipe,
      {
        parameters: [{ id: "arm-right-raw", path: "path.2.0", value: 0.5 }],
      },
      recipe.revision,
    );
    const before = evaluate(recipe);
    const after = evaluate(edited);
    expect(after.bounds.max[0]).toBeGreaterThan(before.bounds.max[0] + 0.1);
    expect(after.bounds.min[0]).toBeLessThan(before.bounds.min[0] - 0.1);
    expect(after.bounds.max[1]).toBe(before.bounds.max[1]);
    expect(after.bounds.min[1]).toBe(before.bounds.min[1]);
    expect(edited.nodes.filter(({ id }) => id !== "arm-right-raw")).toEqual(
      recipe.nodes.filter(({ id }) => id !== "arm-right-raw"),
    );
    expect(
      inspectObjectMesh(after.vertices, after.indices, true)?.silhouette
        .threeQuarter,
    ).not.toBe(
      inspectObjectMesh(before.vertices, before.indices, true)?.silhouette
        .threeQuarter,
    );
  });

  it("counts the added ribs and round-trips the edited source and exact GLB", async () => {
    const recipe = blocks.instancesAndPatterns.recipe;
    const edited = patchBrowserModelRecipe(
      recipe,
      {
        parameters: [{ id: "rib-row", path: "count", value: 4 }],
      },
      recipe.revision,
    );
    const original = evaluate(recipe);
    const mesh = evaluate(edited);
    const before = inspectObjectMesh(original.vertices, original.indices)!;
    const after = inspectObjectMesh(mesh.vertices, mesh.indices)!;
    expect([before.connectedComponents, after.connectedComponents]).toEqual([
      6, 8,
    ]);
    expect(after.triangleCount).toBe(8 * 12);
    expect(after.dimensionsMeters[0] - before.dimensionsMeters[0]).toBeCloseTo(
      0.5,
      5,
    );
    expect(after.dimensionsMeters.slice(1)).toEqual(
      before.dimensionsMeters.slice(1),
    );

    const appearance = { color: "#596876" };
    const glb = bakeBrowserModelGLB(mesh, appearance);
    const metadata = await describeGeneratedModel(glb, {
      source: "browser-manifold",
      kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
      bounds: mesh.bounds,
    });
    const saved = JSON.stringify({
      ...blankProject(),
      entities: [
        {
          id: "ribs",
          label: "Staggered ribs",
          position: [0, 0, 0],
          color: appearance.color,
          stage: "ready",
          geometry: {
            kind: "generated",
            detail: "refined",
            job: { backend: "browser-manifold", recipe: edited },
            model: metadata,
          },
        },
      ],
    });
    const restored = projectSchema.parse(JSON.parse(saved));
    const geometry = restored.entities[0].geometry;
    if (
      geometry?.kind !== "generated" ||
      !("backend" in geometry.job) ||
      geometry.job.backend !== "browser-manifold"
    )
      throw Error("Expected a saved browser recipe.");
    expect(geometry.job.recipe).toEqual(edited);
    expect(
      bakeBrowserModelGLB(evaluate(geometry.job.recipe), appearance),
    ).toEqual(glb);
    const files = await bundleGeneratedAssets(restored, async () => ({
      glb,
      metadata,
    }));
    expect(files[generatedModelPath(metadata.sha256)]).toEqual(glb);
  });

  it("targets a distinct assembly entity with each surface role", () => {
    const commands = Object.values(blocks.surfaceAssignments.roles);
    const schema = modelCommandSchemaForCapabilities(false, true);
    expect(commands.map((command) => schema.parse(command))).toEqual(commands);
    expect(commands.map((command) => command.id).sort()).toEqual(
      Object.keys(blocks.assemblyConnections.parts).sort(),
    );
    expect(new Set(commands.map((command) => command.color)).size).toBe(2);
  });
});
