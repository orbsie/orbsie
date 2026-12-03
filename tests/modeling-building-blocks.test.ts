import Module from "manifold-3d";
import { beforeAll, describe, expect, it } from "vitest";
import {
  parseBrowserModelRecipe,
  type BrowserModelRecipe,
} from "../src/lib/browser-modeling";
import {
  evaluateBrowserModelRecipe,
  type BrowserModelKernel,
} from "../src/lib/browser-modeling-kernel";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { generatedGLBBounds } from "../src/lib/generated-glb";
import { modelingBuildingBlocks as blocks } from "../src/lib/modeling-building-blocks";
import { modelCommandSchemaForCapabilities } from "../src/lib/protocol";

let kernel: BrowserModelKernel;
beforeAll(async () => {
  const wasm = await Module();
  wasm.setup();
  const { Manifold } = wasm;
  kernel = {
    cube: Manifold.cube,
    sphere: Manifold.sphere,
    cylinder: Manifold.cylinder,
    extrude: Manifold.extrude,
    revolve: Manifold.revolve,
    compose: (parts) =>
      Manifold.compose(parts as ReturnType<typeof Manifold.cube>[]),
    mesh: (vertices, indices) =>
      Manifold.ofMesh(
        new wasm.Mesh({
          numProp: 3,
          vertProperties: vertices,
          triVerts: indices,
        }),
      ),
  };
});

function evaluate(recipe: BrowserModelRecipe) {
  return evaluateBrowserModelRecipe(parseBrowserModelRecipe(recipe), kernel);
}

function solid(recipe: BrowserModelRecipe) {
  const mesh = evaluate(recipe);
  return kernel.mesh(mesh.vertices, mesh.indices);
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
    const revised = solid({
      ...recipe,
      revision: recipe.revision + 1,
      nodes: recipe.nodes.map((node) =>
        node.kind === "linear-array" ? { ...node, count: 4 } : node,
      ),
    });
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
