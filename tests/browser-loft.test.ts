import Module from "manifold-3d";
import { Euler, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { validateBrowserLoft } from "../src/lib/browser-loft-validation";
import {
  browserModelRecipeSchema,
  parseBrowserModelRecipe,
  replaceBrowserModelRecipeNode,
  type BrowserModelNode,
} from "../src/lib/browser-modeling";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import { parseModelCommandForProcessing } from "../src/lib/protocol";
import { decodeStrictSceneCommand } from "../src/lib/server/strict-scene-schema";

type LoftNode = Extract<BrowserModelNode, { kind: "loft" }>;
const loft: LoftNode = {
  id: "loft",
  kind: "loft",
  sections: [
    {
      position: [0, 0, -1.2],
      profile: [
        [-1, -1],
        [1, -1],
        [1, 1],
        [0.3, 1],
        [0.3, 0],
        [-1, 0.7],
      ],
    },
    {
      position: [0.1, -0.05, 0.1],
      rotation: [0.15, 0.23, -0.12],
      profile: [
        [-1.3, -0.9],
        [1.1, -0.7],
        [1, 1.15],
        [0.35, 0.95],
        [0.1, 0.12],
        [-0.95, 0.9],
      ],
    },
    {
      position: [0.3, 0.15, 1.5],
      rotation: [-0.15, 0.12, 0.27],
      profile: [
        [-0.8, -0.9],
        [0.8, -0.75],
        [0.9, 0.8],
        [0.2, 0.9],
        [-0.25, 0.8],
        [-0.2, 0.1],
      ],
    },
  ],
};
const square: LoftNode["sections"][number]["profile"] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

function loftRecipe(sections: unknown = loft.sections) {
  return {
    version: 1,
    revision: 0,
    output: loft.id,
    nodes: [{ ...loft, sections }],
  };
}

describe("editable profile lofts", () => {
  it("matches XYZ section poses and deterministically closes independent concave caps in Manifold", async () => {
    const recipe = parseBrowserModelRecipe(loftRecipe());
    const mesh = validateBrowserLoft(loft.sections);
    expect(mesh).toEqual(validateBrowserLoft(loft.sections));
    expect(mesh).toEqual(validateBrowserLoft(loft.sections.toReversed()));
    const [startCap, endCap] = [
      mesh.triangles.slice(-24, -12),
      mesh.triangles.slice(-12),
    ];
    expect(startCap.toSorted()).not.toEqual(
      endCap.map((point) => point - 12).toSorted(),
    );
    const expected = loft.sections.flatMap(({ position, profile, rotation }) =>
      profile.map(([x, y]) =>
        new Vector3(x, y, 0)
          .applyEuler(new Euler(...(rotation ?? [0, 0, 0]), "XYZ"))
          .add(new Vector3(...position))
          .toArray(),
      ),
    );
    expected.flat().forEach((coordinate, index) => {
      expect(mesh.vertices[index]).toBeCloseTo(coordinate, 6);
    });

    const wasm = await Module();
    wasm.setup();
    const result = evaluateManifoldBrowserModelRecipe(recipe, wasm);
    expect(result.statistics.vertices).toBe(18);
    expect(result.statistics.triangles).toBe(32);
    for (const axis of [0, 1, 2] as const) {
      expect(result.bounds.min[axis]).toBeCloseTo(
        Math.min(...expected.map((vertex) => vertex[axis])),
        6,
      );
      expect(result.bounds.max[axis]).toBeCloseTo(
        Math.max(...expected.map((vertex) => vertex[axis])),
        6,
      );
    }
    const descending = evaluateManifoldBrowserModelRecipe(
      parseBrowserModelRecipe(loftRecipe(loft.sections.toReversed())),
      wasm,
    );
    expect(descending.statistics).toEqual(result.statistics);
    expect(descending.bounds).toEqual(result.bounds);
  });

  it("replaces the loft by stable ID through a Boolean and material graph", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = parseBrowserModelRecipe({
      ...loftRecipe(),
      output: "finish",
      nodes: [
        loft,
        { id: "cutter", kind: "box", size: [0.4, 0.4, 0.5] },
        {
          id: "cut-pose",
          kind: "transform",
          input: "cutter",
          position: [0, -0.5, -1.2],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        {
          id: "cut",
          kind: "boolean",
          operation: "subtract",
          operands: ["loft", "cut-pose"],
        },
        { id: "finish", kind: "material", input: "cut", color: "#223344" },
      ],
    });
    const edited = replaceBrowserModelRecipeNode(
      recipe,
      loft.id,
      {
        ...loft,
        sections: loft.sections.map((section, index) =>
          index === 2 ? { ...section, position: [0.3, 0.15, 2.5] } : section,
        ),
      },
      0,
    );
    const initial = evaluateManifoldBrowserModelRecipe(recipe, wasm);
    const updated = evaluateManifoldBrowserModelRecipe(edited, wasm);
    expect(edited.revision).toBe(1);
    expect(edited.nodes.slice(1)).toEqual(recipe.nodes.slice(1));
    expect(initial.statistics.triangles).toBeGreaterThan(32);
    expect(updated.bounds.max[2] - initial.bounds.max[2]).toBeCloseTo(1, 6);
    expect(updated.materialSpans).toEqual([
      expect.objectContaining({
        material: expect.objectContaining({ color: "#223344" }),
      }),
    ]);
  });

  it("accepts the loft in model commands and decodes optional rotation from strict responses", () => {
    const command = {
      type: "set_geometry",
      id: "shape",
      geometry: {
        kind: "generated",
        collision: "none",
        detail: "refined",
        job: { backend: "browser-manifold", recipe: loftRecipe() },
      },
    };
    const strictCommand = {
      ...command,
      assetPolicy: { present: false },
      geometry: {
        ...command.geometry,
        tint: { present: false },
        job: {
          ...command.geometry.job,
          recipe: loftRecipe(
            loft.sections.map((section) => ({
              ...section,
              rotation: section.rotation
                ? { present: true, value: section.rotation }
                : { present: false },
            })),
          ),
        },
      },
    };
    const canonical = parseModelCommandForProcessing(command, false, true);
    expect(decodeStrictSceneCommand(strictCommand, false, true)).toEqual(
      canonical,
    );
    expect(canonical).toMatchObject(command);
  });

  it.each([
    {
      name: "count",
      profile: square.slice(0, 3),
      message: /same number of vertices/,
    },
    {
      name: "winding",
      profile: square.toReversed(),
      message: /counterclockwise/,
    },
    {
      name: "repeated point",
      profile: [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, -1],
      ],
      message: /distinct/,
    },
    {
      name: "zero area",
      profile: [
        [-1, 0],
        [0, 0],
        [2, 0],
        [1, 0],
      ],
      message: /backtrack|nonzero area/,
    },
    {
      name: "self-intersection",
      profile: [
        [-1, -1],
        [1, 1],
        [-1, 2],
        [2, -1],
      ],
      message: /intersect/,
    },
  ])(
    "rejects a section with invalid $name before entering the worker",
    ({ profile, message }) => {
      expect(() =>
        parseBrowserModelRecipe(
          loftRecipe([
            { position: [0, 0, 0], profile: square },
            { position: [0, 0, 2], profile },
          ]),
        ),
      ).toThrow(message);
    },
  );

  it("rejects crossed sides, repeated or folded sections, and out-of-range generated vertices", async () => {
    const wasm = await Module();
    wasm.setup();
    const base = { position: [0, 0, 0], profile: square };
    const end = { position: [0, 0, 2], profile: square };
    const cases = [
      {
        sections: [
          base,
          { ...end, profile: [...square.slice(2), ...square.slice(0, 2)] },
        ],
        message: /crossed point correspondence/,
      },
      { sections: [base, base], message: /advance in a consistent direction/ },
      {
        sections: [base, end, { ...end, position: [0, 0, 1] }],
        message: /advance in a consistent direction/,
      },
      {
        sections: [base, { ...end, position: [100, 0, 2] }],
        message: /within ±100 meters/,
      },
    ];
    for (const { sections, message } of cases) {
      const recipe = parseBrowserModelRecipe(loftRecipe(sections));
      expect(() => evaluateManifoldBrowserModelRecipe(recipe, wasm)).toThrow(
        message,
      );
    }
  });

  it("charges lofts against the existing recipe mesh limits", () => {
    const profile = Array.from({ length: 24 }, (_, index) => {
      const angle = (index / 24) * 2 * Math.PI;
      return [Math.cos(angle), Math.sin(angle)];
    });
    const nodes = Array.from({ length: 29 }, (_, index) => ({
      id: `loft-${index}`,
      kind: "loft",
      sections: Array.from({ length: 12 }, (_, section) => ({
        position: [0, 0, section],
        profile,
      })),
    }));
    const result = browserModelRecipeSchema.safeParse({
      ...loftRecipe(),
      output: "whole",
      nodes: [
        ...nodes,
        { id: "whole", kind: "compose", inputs: nodes.map(({ id }) => id) },
      ],
    });
    expect(result.error?.issues.map(({ message }) => message)).toEqual([
      expect.stringMatching(/mesh vertices exceed/),
      expect.stringMatching(/mesh triangles exceed/),
    ]);
  });

  it("reports how to simplify a loft that exhausts the mesh validation work budget", async () => {
    const profile = Array.from({ length: 24 }, (_, index) => {
      const angle = (index / 24) * 2 * Math.PI;
      const radius = index % 2 === 0 ? 90 : 1;
      return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    });
    const sections = Array.from({ length: 12 }, (_, index) => ({
      position: [0, 0, index * 0.1],
      profile,
    }));
    const wasm = await Module();
    wasm.setup();
    expect(() =>
      evaluateManifoldBrowserModelRecipe(
        parseBrowserModelRecipe(loftRecipe(sections)),
        wasm,
      ),
    ).toThrow(/Reduce the number of sections or points per profile/);
    expect(
      evaluateManifoldBrowserModelRecipe(
        parseBrowserModelRecipe(loftRecipe(sections.slice(0, 2))),
        wasm,
      ).statistics.triangles,
    ).toBe(92);
  });
});
