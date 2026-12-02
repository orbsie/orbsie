import type { BrowserModelRecipe } from "./browser-modeling";
import type { ModelCommand } from "./protocol";

// These are editable source examples. Only the recipe and command values go on the wire.
export const modelingBuildingBlocks = {
  coordinates:
    "Y up. Recipe points and parent-local positions are XYZ meters, rotations are XYZ radians, and scale is unitless. Adapt dimensions and IDs to the requested design.",
  profilesAndPaths: {
    edit: "Move the centerline control points to shape the smooth bend. Each matching pair sets the full section width and depth. Each rollDegrees entry turns its section about the tangent at that control point. Use an ellipse for a rounded tube or a rounded rectangle for broad faces and soft corners.",
    recipe: {
      version: 1,
      revision: 0,
      output: "bent-section",
      nodes: [
        {
          id: "bent-section",
          kind: "sweep",
          path: [
            [0, 0, 0],
            [0, 0.8, 0],
            [0.55, 1.3, 0],
          ],
          profiles: [
            [0.4, 0.2],
            [0.32, 0.2],
            [0.18, 0.12],
          ],
          rollDegrees: [0, 30, 90],
          interpolation: { kind: "catmull-rom", samplesPerSpan: 6 },
          section: { kind: "ellipse", segments: 16 },
          widthDirection: [1, 0, 0],
        },
      ],
    } satisfies BrowserModelRecipe,
  },
  solidModifiers: {
    edit: "Open-top shell. For wall thickness t, reduce the cavity width and depth by 2t. Set the cutter bottom one floor thickness above the outside bottom and extend its top through the opening.",
    recipe: {
      version: 1,
      revision: 0,
      output: "open-shell",
      nodes: [
        { id: "outer-blank", kind: "box", size: [2, 1, 1.2] },
        { id: "cavity", kind: "box", size: [1.8, 1, 1] },
        {
          id: "placed-cavity",
          kind: "transform",
          input: "cavity",
          position: [0, 0.1, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        {
          id: "open-shell",
          kind: "boolean",
          operation: "subtract",
          operands: ["outer-blank", "placed-cavity"],
        },
      ],
    } satisfies BrowserModelRecipe,
  },
  assemblyConnections: {
    edit: "Sliding fit along Y. Create a shared group, then reserve sleeve and pin as children at the parent-local positions below. Each anchor is in its own entity's coordinates. Align the pin tip with the mouth and move it inward by the insertion depth. Keep both parts separately editable.",
    insertionDepth: 0.15,
    radialClearance: 0.01,
    parts: {
      sleeve: {
        position: [0, 0, 0],
        mouth: [0, 0.25, 0],
        recipe: {
          version: 1,
          revision: 0,
          output: "sleeve-wall",
          nodes: [
            {
              id: "sleeve-stock",
              kind: "cylinder",
              axis: "y",
              radius: 0.36,
              depth: 0.5,
              segments: 32,
            },
            {
              id: "through-bore",
              kind: "cylinder",
              axis: "y",
              radius: 0.21,
              depth: 0.6,
              segments: 32,
            },
            {
              id: "sleeve-wall",
              kind: "boolean",
              operation: "subtract",
              operands: ["sleeve-stock", "through-bore"],
            },
          ],
        } satisfies BrowserModelRecipe,
      },
      pin: {
        position: [0, 0.45, 0],
        tip: [0, -0.35, 0],
        recipe: {
          version: 1,
          revision: 0,
          output: "pin-shaft",
          nodes: [
            {
              id: "pin-shaft",
              kind: "cylinder",
              axis: "y",
              radius: 0.2,
              depth: 0.7,
              segments: 32,
            },
          ],
        } satisfies BrowserModelRecipe,
      },
    },
  },
  instancesAndPatterns: {
    edit: "The row repeats one rib at a center-to-center pitch of 0.5 m. The explicit transforms stagger two copies of the row. Leave a positive surface gap between every copy. For repeated holes or slots, subtract an array of separated cutters from the stock. Extend the cutters past both faces for through-cuts. Change the cutter profile, count, or spacing without replacing the rest of the recipe.",
    recipe: {
      version: 1,
      revision: 0,
      output: "staggered-rows",
      nodes: [
        { id: "rib", kind: "box", size: [0.1, 0.4, 0.3] },
        {
          id: "rib-row",
          kind: "linear-array",
          input: "rib",
          count: 3,
          offset: [0.5, 0, 0],
        },
        {
          id: "staggered-rows",
          kind: "instances",
          input: "rib-row",
          transforms: [
            { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
            { position: [0.25, 0, 0.6], rotation: [0, 0, 0], scale: [1, 1, 1] },
          ],
        },
      ],
    } satisfies BrowserModelRecipe,
    cutRecipe: {
      version: 1,
      revision: 0,
      output: "perforated-stock",
      nodes: [
        { id: "stock", kind: "box", size: [2.6, 0.2, 0.65] },
        {
          id: "cutter",
          kind: "cylinder",
          axis: "y",
          radius: 0.09,
          depth: 0.3,
          segments: 24,
        },
        {
          id: "first-cut",
          kind: "transform",
          input: "cutter",
          position: [-0.5, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        {
          id: "cut-pattern",
          kind: "linear-array",
          input: "first-cut",
          count: 3,
          offset: [0.5, 0, 0],
        },
        {
          id: "perforated-stock",
          kind: "boolean",
          operation: "subtract",
          operands: ["stock", "cut-pattern"],
        },
      ],
    } satisfies BrowserModelRecipe,
  },
  surfaceAssignments: {
    edit: "Wrap each modeled region in a material node to name its slot inside one generated mesh. Edit the stable slot node to adjust color, roughness, and metalness. For independently movable entities such as the sleeve and pin, use the per-entity roles.",
    recipe: {
      version: 1,
      revision: 0,
      output: "finished-parts",
      nodes: [
        { id: "plate", kind: "box", size: [1, 0.2, 0.65] },
        {
          id: "painted-plate",
          kind: "material",
          input: "plate",
          color: "#385368",
          roughness: 0.68,
          metalness: 0,
        },
        {
          id: "spacer",
          kind: "cylinder",
          radius: 0.12,
          depth: 0.3,
          axis: "y",
          segments: 24,
        },
        {
          id: "spacer-offset",
          kind: "transform",
          input: "spacer",
          position: [0.68, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        {
          id: "brass-spacer",
          kind: "material",
          input: "spacer-offset",
          color: "#c89458",
          roughness: 0.32,
          metalness: 0.74,
        },
        {
          id: "finished-parts",
          kind: "compose",
          inputs: ["painted-plate", "brass-spacer"],
        },
      ],
    } satisfies BrowserModelRecipe,
    roles: {
      housing: { type: "set_material", id: "sleeve", color: "#385368" },
      slidingContact: { type: "set_material", id: "pin", color: "#C89458" },
    } satisfies Record<string, Extract<ModelCommand, { type: "set_material" }>>,
  },
} as const;
