import { z } from "zod";
import {
  BROWSER_MESH_EPSILON,
  MAX_BROWSER_MESH_RECIPE_TRIANGLES,
  MAX_BROWSER_MESH_RECIPE_VERTICES,
  MAX_BROWSER_MESH_TRIANGLES,
  MAX_BROWSER_MESH_VERTICES,
} from "./browser-mesh-validation";
import {
  DEFAULT_BROWSER_TUBE_SEGMENTS,
  MAX_BROWSER_TUBE_PATH_POINTS,
  MAX_BROWSER_TUBE_RADIUS,
  MAX_BROWSER_TUBE_SEGMENTS,
  MIN_BROWSER_TUBE_RADIUS,
  browserTubeMeshCounts,
} from "./browser-tube-validation";
import {
  MAX_BROWSER_SWEEP_PATH_POINTS,
  MAX_BROWSER_SWEEP_POLYGON_POINTS,
  MAX_BROWSER_SWEEP_ROLL_DEGREES,
  browserSweepMeshCounts,
  browserSweepPolygonIssue,
  browserSweepRingCount,
} from "./browser-sweep-validation";
import {
  MAX_BROWSER_LOFT_PROFILE_POINTS,
  MAX_BROWSER_LOFT_SECTIONS,
  browserLoftMeshCounts,
} from "./browser-loft-validation";
import { bevelProfileMeshCounts } from "./browser-profile-modifiers";
import { polygonProfileIssue } from "./browser-polygon-profile";
import {
  browserModelMaterialNodeSchema,
  MAX_BROWSER_MODEL_MATERIAL_SLOTS,
} from "./browser-modeling-materials";

export const BROWSER_MANIFOLD_KERNEL_VERSION = "3.3.2";

const MAX_NODES = 64;
const MAX_PATCH_ACTIONS = 8;
const MAX_DEPTH = 16;
const MAX_SEGMENTS = 64;
const MAX_COORDINATE_METERS = 100;
const MAX_DIMENSION_METERS = 100;
const MAX_ROTATION_RADIANS = 100;
const MAX_SCALE = 20;
const MAX_COMPOSE_INPUTS = 32;
const MAX_COPY_COUNT = 32;
const MAX_ARRAY_PATH_POINTS = 32;
const MAX_EXPANDED_LEAVES = 64;
const MIN_DEFORMATION_SCALE = 0.25;
const MAX_DEFORMATION_SCALE = 4;
const MAX_VARY_SEED = 1023;
const MAX_VARY_AMPLITUDE = 0.5;

const DUPLICATE_RECIPE_NODE_ID = "duplicate_recipe_node_id" as const;
const UNREACHABLE_RECIPE_NODE = "unreachable_recipe_node" as const;

const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const coordinate = z
  .number()
  .finite()
  .min(-MAX_COORDINATE_METERS)
  .max(MAX_COORDINATE_METERS);
const rotation = z
  .number()
  .finite()
  .min(-MAX_ROTATION_RADIANS)
  .max(MAX_ROTATION_RADIANS);
const dimension = z.number().finite().gt(0).max(MAX_DIMENSION_METERS);
const positiveScale = z.number().finite().gt(0).max(MAX_SCALE);
const vector3 = z.tuple([coordinate, coordinate, coordinate]);
const size3 = z.tuple([dimension, dimension, dimension]);
const scale3 = z.tuple([positiveScale, positiveScale, positiveScale]);
const segments = z.number().int().min(3).max(MAX_SEGMENTS);

const boxNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("box"),
    size: size3,
  })
  .strict();

const sphereNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("sphere"),
    radius: dimension,
    segments: segments.default(32),
  })
  .strict();

const cylinderNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("cylinder"),
    radius: dimension,
    depth: dimension,
    axis: z.enum(["x", "y", "z"]),
    segments: segments.default(32),
  })
  .strict();

const extrudeNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("extrude"),
    profile: z
      .array(z.tuple([coordinate, coordinate]))
      .min(3)
      .max(64),
    depth: dimension,
  })
  .strict();

const MAX_MODIFIER_PROFILE_POINTS = 32;
const modifierProfile = z
  .array(z.tuple([coordinate, coordinate]))
  .min(3)
  .max(MAX_MODIFIER_PROFILE_POINTS);
const shellNodeSchema = z.strictObject({
  id: identifier,
  kind: z.literal("shell"),
  profile: modifierProfile,
  depth: dimension,
  wall: dimension,
  floor: dimension,
});
const bevelRimSchema = z.union([
  z.literal("all"),
  z
    .array(
      z
        .number()
        .int()
        .min(0)
        .max(MAX_MODIFIER_PROFILE_POINTS - 1),
    )
    .min(1)
    .max(MAX_MODIFIER_PROFILE_POINTS),
]);
const bevelNodeSchema = z
  .strictObject({
    id: identifier,
    kind: z.literal("bevel"),
    profile: modifierProfile,
    depth: dimension,
    radius: dimension,
    segments: z.number().int().min(1).max(6).default(1),
    selection: z
      .strictObject({
        negativeZ: bevelRimSchema.optional(),
        positiveZ: bevelRimSchema.optional(),
      })
      .meta({
        description:
          'Select at least one extrusion rim. Use "all" for the whole rim or unique zero-based profile edge indices, each joining point i to point (i+1) modulo the profile length in the supplied order. An omitted rim stays square. Omit selection to bevel both entire rims.',
        examples: [{ positiveZ: "all" }, { negativeZ: [0, 2] }],
      })
      .optional(),
  })
  .superRefine(({ profile, selection }, context) => {
    if (!selection) return;
    if (selection.negativeZ === undefined && selection.positiveZ === undefined)
      context.addIssue(
        graphIssue("Bevel selection must include at least one rim.", [
          "selection",
        ]),
      );
    for (const rim of ["negativeZ", "positiveZ"] as const) {
      const edges = selection[rim];
      if (!Array.isArray(edges)) continue;
      if (new Set(edges).size !== edges.length)
        context.addIssue(
          graphIssue("Bevel edge indices must be unique on each rim.", [
            "selection",
            rim,
          ]),
        );
      for (const [index, edge] of edges.entries()) {
        if (edge >= profile.length)
          context.addIssue(
            graphIssue("Bevel edge index is out of range for the profile.", [
              "selection",
              rim,
              index,
            ]),
          );
      }
    }
  });

const revolveRadius = z
  .number()
  .finite()
  .max(MAX_COORDINATE_METERS)
  .refine((value) => value >= 0, {
    message: "Revolve profile radius must be nonnegative.",
  });

const revolveNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("revolve"),
    profile: z
      .array(z.tuple([revolveRadius, coordinate]))
      .min(3)
      .max(64),
    segments: segments.default(32),
    sweepDegrees: z.number().finite().gt(0).max(360).optional(),
  })
  .strict();

const meshIndex = z
  .number()
  .int()
  .nonnegative()
  .max(MAX_BROWSER_MESH_VERTICES - 1);
const meshNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("mesh"),
    vertices: z.array(vector3).min(4).max(MAX_BROWSER_MESH_VERTICES),
    triangles: z
      .array(z.tuple([meshIndex, meshIndex, meshIndex]))
      .min(4)
      .max(MAX_BROWSER_MESH_TRIANGLES),
  })
  .strict();

const tubeNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("tube"),
    path: z.array(vector3).min(2).max(MAX_BROWSER_TUBE_PATH_POINTS),
    radius: z
      .number()
      .finite()
      .gt(MIN_BROWSER_TUBE_RADIUS)
      .max(MAX_BROWSER_TUBE_RADIUS),
    segments: z
      .number()
      .int()
      .min(3)
      .max(MAX_BROWSER_TUBE_SEGMENTS)
      .default(DEFAULT_BROWSER_TUBE_SEGMENTS),
  })
  .strict();

const normalizedSectionCoordinate = z.number().finite().min(-1).max(1);
const sweepPolygonSectionSchema = z.strictObject({
  kind: z.literal("polygon"),
  points: z
    .array(z.tuple([normalizedSectionCoordinate, normalizedSectionCoordinate]))
    .min(3)
    .max(MAX_BROWSER_SWEEP_POLYGON_POINTS)
    .superRefine((points, context) => {
      const issue = browserSweepPolygonIssue(points);
      if (issue) context.addIssue(graphIssue(issue));
    })
    .meta({
      description:
        "Simple convex or concave perimeter in either winding. Each [width, depth] coordinate is a multiplier of its section half-dimension. The last point connects to the first implicitly.",
      examples: [
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [0, 0.25],
          [-1, 1],
        ],
      ],
    }),
});

const sweepNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("sweep"),
    path: z.array(vector3).min(2).max(MAX_BROWSER_SWEEP_PATH_POINTS),
    /** Full width and depth for each section, ordered with path. */
    profiles: z
      .array(z.tuple([dimension, dimension]))
      .min(2)
      .max(MAX_BROWSER_SWEEP_PATH_POINTS),
    rollDegrees: z
      .array(
        z
          .number()
          .finite()
          .min(-MAX_BROWSER_SWEEP_ROLL_DEGREES)
          .max(MAX_BROWSER_SWEEP_ROLL_DEGREES),
      )
      .min(2)
      .max(MAX_BROWSER_SWEEP_PATH_POINTS)
      .meta({
        description:
          "One signed right-hand angle in degrees per path knot, measured around its tangent from the transported section axes. Catmull–Rom samples interpolate these angles linearly without wrapping.",
        examples: [[0, 30, 90]],
      })
      .optional(),
    interpolation: z
      .strictObject({
        kind: z.literal("catmull-rom"),
        samplesPerSpan: z.number().int().min(2).max(8),
      })
      .optional(),
    section: z
      .discriminatedUnion("kind", [
        z.strictObject({
          kind: z.literal("ellipse"),
          segments: z.number().int().min(8).max(32).multipleOf(4),
        }),
        z.strictObject({
          kind: z.literal("rounded-rectangle"),
          cornerFraction: z.number().finite().min(0.05).max(0.95),
          segmentsPerCorner: z.number().int().min(1).max(6),
        }),
        sweepPolygonSectionSchema,
      ])
      .optional(),
    widthDirection: vector3
      .refine(
        ([x, y, z]) => x * x + y * y + z * z > 1e-12,
        "Sweep width direction must be nonzero.",
      )
      .optional(),
  })
  .strict();

const loftNodeSchema = z.strictObject({
  id: identifier,
  kind: z.literal("loft"),
  sections: z
    .array(
      z.strictObject({
        position: vector3,
        profile: z
          .array(z.tuple([coordinate, coordinate]))
          .min(3)
          .max(MAX_BROWSER_LOFT_PROFILE_POINTS),
        rotation: z.tuple([rotation, rotation, rotation]).optional(),
      }),
    )
    .min(2)
    .max(MAX_BROWSER_LOFT_SECTIONS),
});

const composeNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("compose"),
    inputs: z.array(identifier).min(2).max(MAX_COMPOSE_INPUTS),
  })
  .strict();

const mirrorNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("mirror"),
    input: identifier,
    normal: vector3.refine(
      ([x, y, z]) => x * x + y * y + z * z > 1e-12,
      "Mirror normal must be nonzero.",
    ),
    origin: vector3.optional(),
  })
  .strict();

const linearArrayNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("linear-array"),
    input: identifier,
    count: z.number().int().min(2).max(MAX_COPY_COUNT),
    offset: vector3.refine(
      ([x, y, z]) => x * x + y * y + z * z > 1e-12,
      "Linear array offset must be nonzero.",
    ),
  })
  .strict();

const pathArrayNodeSchema = z.strictObject({
  id: identifier,
  kind: z.literal("path-array"),
  input: identifier,
  path: z.array(vector3).min(2).max(MAX_ARRAY_PATH_POINTS),
  count: z.number().int().min(2).max(MAX_COPY_COUNT),
  closed: z.boolean().optional(),
  orientation: z.enum(["fixed", "heading", "tangent"]).optional(),
});

const radialArrayAxes = ["x", "y", "z"] as const;
const radialArrayNodeSchema = z
  .strictObject({
    id: identifier,
    kind: z.literal("radial-array"),
    input: identifier,
    center: vector3,
    axis: z.enum(radialArrayAxes),
    count: z.number().int().min(2).max(MAX_COPY_COUNT),
    sweepDegrees: z
      .number()
      .finite()
      .min(-360)
      .max(360)
      .refine((value) => value !== 0, "Radial array sweep must be nonzero."),
    orientation: z.enum(["fixed", "rotate-with-array"]),
  })
  .meta({
    description:
      "Makes separated copies of an already positioned source. Use an outer transform, optionally wrapped in material, with its position off the axis through center. That transform position is the starting point in recipe coordinates. The first copy is the authored source. Sweep is nonzero in right-handed degrees about the named positive axis. Partial arcs include the endpoint; ±360° rings omit the duplicate endpoint. Fixed orientation preserves the source's world orientation; rotate-with-array turns the whole source around center.",
  });

const instanceTransformSchema = z
  .object({
    position: vector3,
    rotation: z.tuple([rotation, rotation, rotation]),
    scale: scale3,
  })
  .strict();

const instancesNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("instances"),
    input: identifier,
    transforms: z.array(instanceTransformSchema).min(1).max(MAX_COPY_COUNT),
  })
  .strict();

const transformNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("transform"),
    input: identifier,
    position: vector3,
    rotation: z.tuple([rotation, rotation, rotation]),
    scale: scale3,
  })
  .strict();

const deformationAngle = z
  .number()
  .finite()
  .min(-Math.PI / 2)
  .max(Math.PI / 2);
const deformationScale = z
  .number()
  .finite()
  .min(MIN_DEFORMATION_SCALE)
  .max(MAX_DEFORMATION_SCALE);

const twistNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("twist"),
    input: identifier,
    angle: deformationAngle,
  })
  .strict();

const taperNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("taper"),
    input: identifier,
    bottomScale: deformationScale,
    topScale: deformationScale,
  })
  .strict();

const varyNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("vary"),
    input: identifier,
    seed: z.number().int().min(0).max(MAX_VARY_SEED),
    amplitude: z.number().finite().gt(0).max(MAX_VARY_AMPLITUDE),
  })
  .strict();

const booleanNodeSchema = z
  .object({
    id: identifier,
    kind: z.literal("boolean"),
    operation: z.enum(["union", "subtract", "intersect"]),
    operands: z.array(identifier).min(2).max(MAX_NODES),
  })
  .strict();

/** A centered primitive or a data-only graph operation in the browser recipe. */
export const browserModelNodeSchema = z.discriminatedUnion("kind", [
  boxNodeSchema,
  sphereNodeSchema,
  cylinderNodeSchema,
  extrudeNodeSchema,
  shellNodeSchema,
  bevelNodeSchema,
  revolveNodeSchema,
  meshNodeSchema,
  tubeNodeSchema,
  sweepNodeSchema,
  loftNodeSchema,
  composeNodeSchema,
  browserModelMaterialNodeSchema,
  mirrorNodeSchema,
  linearArrayNodeSchema,
  pathArrayNodeSchema,
  radialArrayNodeSchema,
  instancesNodeSchema,
  transformNodeSchema,
  twistNodeSchema,
  taperNodeSchema,
  varyNodeSchema,
  booleanNodeSchema,
]);

const browserModelRecipeBaseSchema = z
  .object({
    version: z.literal(1),
    revision: z.number().int().min(0).max(2_147_483_647),
    output: identifier,
    nodes: z.array(browserModelNodeSchema).min(1).max(MAX_NODES),
  })
  .strict();

export type BrowserModelNode = z.infer<typeof browserModelNodeSchema>;

const parameterPath = z
  .string()
  .max(80)
  .regex(
    /^[a-zA-Z][a-zA-Z0-9]*(?:\.(?:[a-zA-Z][a-zA-Z0-9]*|0|[1-9][0-9]*)){0,5}$/,
  )
  .meta({
    description:
      "Existing scalar field of the named node, using dots and zero-based array indices (e.g. size.0 or sections.1.profile.2.0). Edit graph references with replacements.",
  });
const browserModelParameterEditSchema = z.strictObject({
  id: identifier,
  path: parameterPath,
  value: z.union([z.number().finite(), z.string().max(64), z.boolean()]),
});

export const browserModelRecipePatchFieldsSchema = z.strictObject({
  replacements: z
    .array(browserModelNodeSchema)
    .min(1)
    .max(MAX_PATCH_ACTIONS)
    .optional(),
  parameters: z
    .array(browserModelParameterEditSchema)
    .min(1)
    .max(MAX_PATCH_ACTIONS)
    .optional(),
  additions: z
    .array(browserModelNodeSchema)
    .min(1)
    .max(MAX_PATCH_ACTIONS)
    .optional(),
  removals: z.array(identifier).min(1).max(MAX_PATCH_ACTIONS).optional(),
  output: identifier.optional(),
});

export function browserRadialArrayFrame(
  node: Extract<BrowserModelNode, { kind: "radial-array" }>,
  byId: ReadonlyMap<string, BrowserModelNode>,
) {
  let source = byId.get(node.input);
  for (let depth = 0; source?.kind === "material" && depth < byId.size; depth++)
    source = byId.get(source.input);
  if (source?.kind !== "transform") return undefined;
  const [cx, cy, cz] = node.center;
  const [px, py, pz] = source.position;
  const relative = [px - cx, py - cy, pz - cz];
  const axis = radialArrayAxes.indexOf(node.axis);
  // Cyclic plane axes make positive angles follow the right-hand rule.
  return { relative, axis, u: (axis + 1) % 3, v: (axis + 2) % 3 };
}

function references(node: BrowserModelNode): string[] {
  if (
    node.kind === "material" ||
    node.kind === "transform" ||
    node.kind === "mirror" ||
    node.kind === "linear-array" ||
    node.kind === "path-array" ||
    node.kind === "radial-array" ||
    node.kind === "instances" ||
    node.kind === "twist" ||
    node.kind === "taper" ||
    node.kind === "vary"
  )
    return [node.input];
  if (node.kind === "boolean") return node.operands;
  if (node.kind === "compose") return node.inputs;
  return [];
}
/**
 * Bake-time normal shading. Faces that meet at more than creaseDegrees keep
 * separate normals, so faceted rocks and crystals stay crisp. Omitting it
 * keeps the default 60 degree crease and byte-identical GLBs.
 */
export const browserModelShadingSchema = z.strictObject({
  creaseDegrees: z.number().finite().min(0).max(90),
});
export type BrowserModelRecipe = z.infer<typeof browserModelRecipeSchema>;

function graphIssue(
  message: string,
  path: (string | number)[] = [],
  reason?: typeof DUPLICATE_RECIPE_NODE_ID | typeof UNREACHABLE_RECIPE_NODE,
) {
  return {
    code: "custom" as const,
    message,
    path,
    ...(reason ? { params: { diagnosticReason: reason } } : {}),
  };
}

/**
 * A browser recipe is a directed acyclic graph. Primitive dimensions are
 * meters, positions are Y-up meters, and rotations are radians.
 */
export const authoredBrowserModelRecipeSchema =
  browserModelRecipeBaseSchema.superRefine((recipe, context) => {
    const byId = new Map<string, BrowserModelNode>();
    recipe.nodes.forEach((node, index) => {
      if (byId.has(node.id)) {
        context.addIssue(
          graphIssue(
            `Duplicate browser recipe node ID: ${node.id}.`,
            ["nodes", index, "id"],
            DUPLICATE_RECIPE_NODE_ID,
          ),
        );
      } else byId.set(node.id, node);
    });

    if (!byId.has(recipe.output))
      context.addIssue(
        graphIssue(
          `Browser recipe output node does not exist: ${recipe.output}.`,
          ["output"],
        ),
      );

    const authoredMaterialSlots = recipe.nodes.filter(
      (node) => node.kind === "material",
    ).length;
    if (authoredMaterialSlots > MAX_BROWSER_MODEL_MATERIAL_SLOTS)
      context.addIssue(
        graphIssue(
          `Browser recipe uses more than ${MAX_BROWSER_MODEL_MATERIAL_SLOTS} material slots.`,
          ["nodes"],
        ),
      );

    recipe.nodes.forEach((node, index) => {
      if (node.kind === "mesh") {
        const meshVertices = new Set<number>();
        node.triangles.forEach((triangle, triangleIndex) => {
          const [a, b, c] = triangle;
          if (
            a >= node.vertices.length ||
            b >= node.vertices.length ||
            c >= node.vertices.length
          )
            context.addIssue(
              graphIssue("Browser mesh triangle index is out of range.", [
                "nodes",
                index,
                "triangles",
                triangleIndex,
              ]),
            );
          if (a === b || b === c || c === a)
            context.addIssue(
              graphIssue("Browser mesh triangles must use distinct vertices.", [
                "nodes",
                index,
                "triangles",
                triangleIndex,
              ]),
            );
          meshVertices.add(a);
          meshVertices.add(b);
          meshVertices.add(c);
        });
        if (meshVertices.size !== node.vertices.length)
          context.addIssue(
            graphIssue("Browser mesh vertices must all be referenced.", [
              "nodes",
              index,
              "vertices",
            ]),
          );
      }
      if (
        node.kind === "extrude" ||
        node.kind === "revolve" ||
        node.kind === "shell" ||
        node.kind === "bevel"
      ) {
        const issue = polygonProfileIssue(
          node.profile,
          node.kind === "extrude"
            ? "Extrude profile"
            : node.kind === "revolve"
              ? "Revolve profile"
              : node.kind === "shell"
                ? "Shell profile"
                : "Bevel profile",
        );
        if (issue)
          context.addIssue(graphIssue(issue, ["nodes", index, "profile"]));
      }
      if (node.kind === "sweep") {
        if (node.path.length !== node.profiles.length)
          context.addIssue(
            graphIssue(
              "Sweep path and profiles must contain the same number of sections.",
              ["nodes", index, "profiles"],
            ),
          );
        if (
          node.rollDegrees !== undefined &&
          node.rollDegrees.length !== node.path.length
        )
          context.addIssue(
            graphIssue(
              "Sweep rollDegrees must contain one angle per path knot.",
              ["nodes", index, "rollDegrees"],
            ),
          );
        if (
          browserSweepRingCount(node.path.length, node) >
          MAX_BROWSER_SWEEP_PATH_POINTS
        )
          context.addIssue(
            graphIssue(
              `Sweep interpolation exceeds ${MAX_BROWSER_SWEEP_PATH_POINTS} section rings. Reduce the control points or samples per span.`,
              ["nodes", index, "interpolation"],
            ),
          );
      }
      if (node.kind === "loft") {
        const pointCount = node.sections[0]?.profile.length;
        node.sections.forEach(({ profile }, sectionIndex) => {
          const issue =
            profile.length === pointCount
              ? polygonProfileIssue(profile, "Loft profile", true)
              : "Loft profiles must contain the same number of vertices.";
          if (issue)
            context.addIssue(
              graphIssue(issue, [
                "nodes",
                index,
                "sections",
                sectionIndex,
                "profile",
              ]),
            );
        });
      }
      if (node.kind === "path-array") {
        if (node.closed && node.path.length < 3)
          context.addIssue(
            graphIssue("A closed array path needs at least three points.", [
              "nodes",
              index,
              "path",
            ]),
          );
        const start = node.closed ? 0 : 1;
        for (let point = start; point < node.path.length; point += 1) {
          const [x, y, z] = node.path[point];
          const [px, py, pz] =
            node.path[(point + node.path.length - 1) % node.path.length];
          if (Math.hypot(x - px, y - py, z - pz) <= BROWSER_MESH_EPSILON)
            context.addIssue(
              graphIssue(
                "Array path spans must have nonzero length. A closed path connects to its first point automatically.",
                ["nodes", index, "path", point],
              ),
            );
        }
      }
      if (node.kind === "radial-array" && byId.has(node.input)) {
        const frame = browserRadialArrayFrame(node, byId);
        const issue = !frame
          ? "A radial array needs an outer source transform to define the starting position."
          : frame.relative[frame.u] === 0 && frame.relative[frame.v] === 0
            ? "Place the radial array source transform off the pivot axis."
            : undefined;
        if (issue)
          context.addIssue(graphIssue(issue, ["nodes", index, "input"]));
      }
      const refs = references(node);
      const seenRefs = new Set<string>();
      const referenceField =
        node.kind === "boolean"
          ? "operands"
          : node.kind === "compose"
            ? "inputs"
            : "input";
      refs.forEach((reference, refIndex) => {
        if (seenRefs.has(reference))
          context.addIssue(
            graphIssue(`Browser recipe node repeats operand: ${reference}.`, [
              "nodes",
              index,
              referenceField,
              ...(node.kind === "boolean" || node.kind === "compose"
                ? [refIndex]
                : []),
            ]),
          );
        seenRefs.add(reference);
        if (!byId.has(reference))
          context.addIssue(
            graphIssue(
              `Browser recipe reference does not exist: ${reference}.`,
              [
                "nodes",
                index,
                referenceField,
                ...(node.kind === "boolean" || node.kind === "compose"
                  ? [refIndex]
                  : []),
              ],
            ),
          );
      });
    });

    const hasMaterialUpstream = (
      id: string,
      visited = new Set<string>(),
    ): boolean => {
      if (visited.has(id)) return false;
      visited.add(id);
      const node = byId.get(id);
      if (!node) return false;
      if (node.kind === "material") return true;
      return references(node).some((reference) =>
        hasMaterialUpstream(reference, visited),
      );
    };
    recipe.nodes.forEach((node, index) => {
      if (
        (node.kind === "twist" ||
          node.kind === "taper" ||
          node.kind === "vary") &&
        hasMaterialUpstream(node.input)
      )
        context.addIssue(
          graphIssue(
            `Material assignments cannot precede ${node.kind} node ${node.id}; place the material node after the deformation.`,
            ["nodes", index, "input"],
          ),
        );
    });

    const meshVertices = recipe.nodes.reduce((total, node) => {
      if (node.kind === "mesh") return total + node.vertices.length;
      if (node.kind === "tube")
        return (
          total +
          browserTubeMeshCounts(node.path.length, node.segments).vertices
        );
      if (node.kind === "sweep")
        return total + browserSweepMeshCounts(node.path.length, node).vertices;
      if (node.kind === "loft")
        return total + browserLoftMeshCounts(node.sections).vertices;
      if (node.kind === "bevel")
        return (
          total +
          bevelProfileMeshCounts(
            node.profile.length,
            node.segments,
            node.selection,
          ).vertices
        );
      return total;
    }, 0);
    const meshTriangles = recipe.nodes.reduce((total, node) => {
      if (node.kind === "mesh") return total + node.triangles.length;
      if (node.kind === "tube")
        return (
          total +
          browserTubeMeshCounts(node.path.length, node.segments).triangles
        );
      if (node.kind === "sweep")
        return total + browserSweepMeshCounts(node.path.length, node).triangles;
      if (node.kind === "loft")
        return total + browserLoftMeshCounts(node.sections).triangles;
      if (node.kind === "bevel")
        return (
          total +
          bevelProfileMeshCounts(
            node.profile.length,
            node.segments,
            node.selection,
          ).triangles
        );
      return total;
    }, 0);
    if (meshVertices > MAX_BROWSER_MESH_RECIPE_VERTICES)
      context.addIssue(
        graphIssue(
          `Browser recipe mesh vertices exceed ${MAX_BROWSER_MESH_RECIPE_VERTICES}.`,
          ["nodes"],
        ),
      );
    if (meshTriangles > MAX_BROWSER_MESH_RECIPE_TRIANGLES)
      context.addIssue(
        graphIssue(
          `Browser recipe mesh triangles exceed ${MAX_BROWSER_MESH_RECIPE_TRIANGLES}.`,
          ["nodes"],
        ),
      );

    const state = new Map<string, "visiting" | "visited">();
    let hasCycle = false;
    const visit = (
      id: string,
      path: string[],
      cyclePath: (string | number)[],
    ) => {
      const currentState = state.get(id);
      if (currentState === "visiting") {
        hasCycle = true;
        context.addIssue(
          graphIssue(
            `Browser recipe graph contains a cycle: ${[...path, id].join(" -> ")}.`,
            cyclePath,
          ),
        );
        return;
      }
      if (currentState === "visited") return;
      const node = byId.get(id);
      if (!node) return;
      state.set(id, "visiting");
      const refs = references(node);
      refs.forEach((reference) => visit(reference, [...path, id], cyclePath));
      state.set(id, "visited");
    };

    if (byId.has(recipe.output)) visit(recipe.output, [], ["output"]);

    if (!hasCycle && byId.has(recipe.output)) {
      const heights = new Map<string, number>();
      const heightOf = (id: string): number => {
        const cached = heights.get(id);
        if (cached !== undefined) return cached;
        const node = byId.get(id);
        if (!node) return 0;
        const refs = references(node);
        const height =
          refs.length === 0
            ? 1
            : 1 + Math.max(...refs.map((reference) => heightOf(reference)));
        heights.set(id, height);
        return height;
      };
      const depth = heightOf(recipe.output);
      if (depth > MAX_DEPTH)
        context.addIssue(
          graphIssue(
            `Browser recipe graph depth exceeds ${MAX_DEPTH} nodes (found ${depth}).`,
            ["output"],
          ),
        );

      const expandedLeaves = new Map<string, number>();
      const expandedLeavesOf = (id: string): number => {
        const cached = expandedLeaves.get(id);
        if (cached !== undefined) return cached;
        const node = byId.get(id);
        if (!node) return 0;
        let count: number;
        if (node.kind === "compose")
          count = node.inputs.reduce(
            (total, reference) => total + expandedLeavesOf(reference),
            0,
          );
        else if (node.kind === "boolean")
          count = node.operands.reduce(
            (total, reference) => total + expandedLeavesOf(reference),
            0,
          );
        else if (
          node.kind === "linear-array" ||
          node.kind === "path-array" ||
          node.kind === "radial-array"
        )
          count = node.count * expandedLeavesOf(node.input);
        else if (node.kind === "instances")
          count = node.transforms.length * expandedLeavesOf(node.input);
        else if (
          node.kind === "material" ||
          node.kind === "transform" ||
          node.kind === "mirror" ||
          node.kind === "twist" ||
          node.kind === "taper" ||
          node.kind === "vary"
        )
          count = expandedLeavesOf(node.input);
        else count = 1;
        expandedLeaves.set(id, count);
        return count;
      };
      const outputLeaves = expandedLeavesOf(recipe.output);
      if (outputLeaves > MAX_EXPANDED_LEAVES)
        context.addIssue(
          graphIssue(
            `Browser recipe expands beyond ${MAX_EXPANDED_LEAVES} geometry leaves.`,
            ["output"],
          ),
        );
    }

    const reachable = new Set(state.keys());
    recipe.nodes.forEach((node, index) => {
      if (reachable.has(node.id)) return;
      const path = ["nodes", index, "id"];
      // A disconnected cycle is invalid even when the output omits it.
      visit(node.id, [], path);
      context.addIssue(
        graphIssue(
          `Browser recipe node is unreachable from output: ${node.id}.`,
          path,
          UNREACHABLE_RECIPE_NODE,
        ),
      );
    });
  });

/**
 * The stored recipe, which the kernel, workers, bake paths and saved worlds
 * read. Model-authored recipes keep the advertised wire shape above;
 * `shading` is written only by server-side generators, so every advertised
 * schema and system prompt stays unchanged.
 */
export const browserModelRecipeSchema =
  authoredBrowserModelRecipeSchema.safeExtend({
    shading: browserModelShadingSchema.optional(),
  });

/**
 * Parse a recipe that a model wrote, directly or through procedural source,
 * an assembly or a kit. It never accepts the stored-only `shading` field.
 */
export function parseBrowserModelRecipe(input: unknown): BrowserModelRecipe {
  return authoredBrowserModelRecipeSchema.parse(input);
}

/** Resolve a dangling provider output only if the graph has one valid root. */
export function recoverBrowserModelRecipeOutput(
  input: unknown,
): BrowserModelRecipe | undefined {
  const parsed = browserModelRecipeBaseSchema.safeParse(input);
  if (!parsed.success) return;
  const recipe = parsed.data;
  if (recipe.nodes.some(({ id }) => id === recipe.output)) return;
  const inputs = new Set(recipe.nodes.flatMap(references));
  const roots = recipe.nodes.filter(({ id }) => !inputs.has(id));
  if (roots.length !== 1) return;
  return authoredBrowserModelRecipeSchema.safeParse({
    ...recipe,
    output: roots[0].id,
  }).data;
}

/** Remove unused nodes from a provider recipe that has no other errors. */
export function pruneUnusedModelRecipeNodes(
  input: unknown,
): BrowserModelRecipe | undefined {
  const validation = authoredBrowserModelRecipeSchema.safeParse(input);
  if (validation.success) return;

  const unused = new Set<number>();
  for (const issue of validation.error.issues) {
    const [field, index, property] = issue.path;
    if (
      issue.code !== "custom" ||
      issue.params?.diagnosticReason !== UNREACHABLE_RECIPE_NODE ||
      issue.path.length !== 3 ||
      field !== "nodes" ||
      typeof index !== "number" ||
      !Number.isInteger(index) ||
      index < 0 ||
      property !== "id"
    )
      return;
    unused.add(index);
  }
  if (!unused.size) return;

  const parsed = browserModelRecipeBaseSchema.safeParse(input);
  if (!parsed.success) return;
  const recipe = parsed.data;
  if ([...unused].some((index) => index >= recipe.nodes.length)) return;

  const normalized = authoredBrowserModelRecipeSchema.safeParse({
    ...recipe,
    nodes: recipe.nodes.filter((_, index) => !unused.has(index)),
  });
  return normalized.data;
}

/**
 * Replace exactly one already-identified node without mutating the recipe.
 * The replacement must keep the node ID and produce a valid whole graph before
 * the revision is incremented.
 */
export function replaceBrowserModelRecipeNode(
  recipe: BrowserModelRecipe,
  nodeId: string,
  replacement: unknown,
  expectedRevision: number,
): BrowserModelRecipe {
  const current = browserModelRecipeSchema.parse(recipe);
  if (current.revision !== expectedRevision)
    throw new Error(
      `Browser recipe revision is stale: expected ${expectedRevision}, current ${current.revision}.`,
    );
  if (!current.nodes.some((node) => node.id === nodeId))
    throw new Error(`Browser recipe node does not exist: ${nodeId}.`);
  const nextNode = browserModelNodeSchema.parse(replacement);
  if (nextNode.id !== nodeId)
    throw new Error(
      `Browser recipe replacement must preserve node ID ${nodeId}; received ${nextNode.id}.`,
    );
  return replaceBrowserModelRecipeNodes(current, [nextNode], expectedRevision);
}

/**
 * Replace a bounded set of already-identified nodes as one recipe edit. The
 * node order and output stay fixed, and the whole resulting graph is validated
 * before its revision advances once.
 */
export function replaceBrowserModelRecipeNodes(
  recipe: BrowserModelRecipe,
  replacements: readonly unknown[],
  expectedRevision: number,
): BrowserModelRecipe {
  return patchBrowserModelRecipe(recipe, { replacements }, expectedRevision);
}

function hasBrowserModelParameterField(
  value: unknown,
  key: string,
): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    (!Array.isArray(value) || /^\d+$/.test(key)) &&
    Object.hasOwn(value, key)
  );
}

function setBrowserModelParameter(
  node: BrowserModelNode,
  { path, value }: z.infer<typeof browserModelParameterEditSchema>,
) {
  const fields = path.split(".");
  if (
    ["id", "input", "inputs", "operands"].includes(fields[0]) ||
    fields.includes("kind")
  )
    throw new Error(
      `Browser recipe parameter ${node.id}.${path} cannot change graph identity or references.`,
    );

  const field = fields.pop()!;
  let container: unknown = node;
  for (const key of fields) {
    if (!hasBrowserModelParameterField(container, key))
      throw new Error(
        `Browser recipe parameter does not exist: ${node.id}.${path}.`,
      );
    container = container[key];
  }
  if (!hasBrowserModelParameterField(container, field))
    throw new Error(
      `Browser recipe parameter does not exist: ${node.id}.${path}.`,
    );

  if (typeof container[field] !== typeof value)
    throw new Error(
      `Browser recipe parameter ${node.id}.${path} requires a matching scalar type.`,
    );
  container[field] = value;
}

/** Apply bounded edits to a single revision and validate the resulting graph. */
export function patchBrowserModelRecipe(
  recipe: BrowserModelRecipe,
  patch: {
    [
      Field in keyof z.input<typeof browserModelRecipePatchFieldsSchema>
    ]?: unknown;
  },
  expectedRevision: number,
): BrowserModelRecipe {
  const current = browserModelRecipeSchema.parse(recipe);
  if (current.revision !== expectedRevision)
    throw new Error(
      `Browser recipe revision is stale: expected ${expectedRevision}, current ${current.revision}.`,
    );
  if (current.revision >= 2_147_483_647)
    throw new Error("Browser recipe revision cannot be incremented further.");

  const { replacements, parameters, additions, removals, output } = patch;
  const edits = browserModelRecipePatchFieldsSchema.parse({
    replacements,
    parameters,
    additions,
    removals,
    output,
  });
  const actionCount =
    (edits.replacements?.length ?? 0) +
    (edits.parameters?.length ?? 0) +
    (edits.additions?.length ?? 0) +
    (edits.removals?.length ?? 0) +
    Number(edits.output !== undefined);
  if (actionCount < 1 || actionCount > MAX_PATCH_ACTIONS)
    throw new Error(
      `A browser recipe patch must contain between 1 and ${MAX_PATCH_ACTIONS} edits.`,
    );

  const nodes = new Map(current.nodes.map((node) => [node.id, node]));
  const replaced = new Set<string>();
  const removed = new Set<string>();
  for (const id of edits.removals ?? []) {
    if (!nodes.has(id))
      throw new Error(`Browser recipe node does not exist: ${id}.`);
    if (removed.has(id))
      throw new Error(`Browser recipe patch removes node twice: ${id}.`);
    removed.add(id);
  }
  for (const node of edits.replacements ?? []) {
    if (!nodes.has(node.id))
      throw new Error(`Browser recipe node does not exist: ${node.id}.`);
    if (removed.has(node.id) || replaced.has(node.id))
      throw new Error(
        `Browser recipe patch has conflicting edits for node: ${node.id}.`,
      );
    replaced.add(node.id);
    nodes.set(node.id, node);
  }
  const editedParameters = new Set<string>();
  for (const parameter of edits.parameters ?? []) {
    const { id, path } = parameter;
    const node = nodes.get(id);
    if (!node) throw new Error(`Browser recipe node does not exist: ${id}.`);
    if (
      removed.has(id) ||
      replaced.has(id) ||
      editedParameters.has(`${id}.${path}`)
    )
      throw new Error(
        `Browser recipe patch has conflicting edits for parameter: ${id}.${path}.`,
      );
    editedParameters.add(`${id}.${path}`);
    setBrowserModelParameter(node, parameter);
  }
  for (const node of edits.additions ?? []) {
    if (nodes.has(node.id))
      throw new Error(`Browser recipe node already exists: ${node.id}.`);
    nodes.set(node.id, node);
  }
  for (const id of removed) nodes.delete(id);

  return browserModelRecipeSchema.parse({
    ...current,
    revision: current.revision + 1,
    output: edits.output ?? current.output,
    nodes: [...nodes.values()],
  });
}

export const browserModelRecipeLimits = Object.freeze({
  maxNodes: MAX_NODES,
  maxDepth: MAX_DEPTH,
  maxMaterialSlots: MAX_BROWSER_MODEL_MATERIAL_SLOTS,
  maxSegments: MAX_SEGMENTS,
  maxCoordinateMeters: MAX_COORDINATE_METERS,
  maxDimensionMeters: MAX_DIMENSION_METERS,
  maxRotationRadians: MAX_ROTATION_RADIANS,
  maxScale: MAX_SCALE,
  maxMeshVertices: MAX_BROWSER_MESH_VERTICES,
  maxMeshTriangles: MAX_BROWSER_MESH_TRIANGLES,
  maxMeshRecipeVertices: MAX_BROWSER_MESH_RECIPE_VERTICES,
  maxMeshRecipeTriangles: MAX_BROWSER_MESH_RECIPE_TRIANGLES,
  minTubeRadius: MIN_BROWSER_TUBE_RADIUS,
  maxTubeRadius: MAX_BROWSER_TUBE_RADIUS,
  maxTubePathPoints: MAX_BROWSER_TUBE_PATH_POINTS,
  defaultTubeSegments: DEFAULT_BROWSER_TUBE_SEGMENTS,
  maxTubeSegments: MAX_BROWSER_TUBE_SEGMENTS,
  maxSweepPathPoints: MAX_BROWSER_SWEEP_PATH_POINTS,
  maxSweepPolygonPoints: MAX_BROWSER_SWEEP_POLYGON_POINTS,
  maxSweepRollDegrees: MAX_BROWSER_SWEEP_ROLL_DEGREES,
  maxLoftSections: MAX_BROWSER_LOFT_SECTIONS,
  maxLoftProfilePoints: MAX_BROWSER_LOFT_PROFILE_POINTS,
  maxComposeInputs: MAX_COMPOSE_INPUTS,
  maxCopyCount: MAX_COPY_COUNT,
  maxArrayPathPoints: MAX_ARRAY_PATH_POINTS,
  maxExpandedLeaves: MAX_EXPANDED_LEAVES,
  minDeformationScale: MIN_DEFORMATION_SCALE,
  maxDeformationScale: MAX_DEFORMATION_SCALE,
  minTwistAngle: -Math.PI / 2,
  maxTwistAngle: Math.PI / 2,
  maxVarySeed: MAX_VARY_SEED,
  maxVaryAmplitude: MAX_VARY_AMPLITUDE,
});
