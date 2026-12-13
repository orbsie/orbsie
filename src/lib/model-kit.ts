import { z } from "zod";
import {
  parseBrowserModelRecipe,
  type BrowserModelRecipe,
} from "./browser-modeling";
import {
  modelKitDressingKinds,
  modelKitLandmarkKinds,
  modelKitShape,
  modelKitStyles,
} from "./model-kit-landmarks";
import type { Command } from "./protocol";

export const MODEL_KIT_LIMITS = {
  landmarks: 6,
  dressingSites: 12,
  protectedAreas: 12,
  entities: 14,
  recipeNodes: 104,
  commands: 68,
  placementGap: 0.04,
} as const;

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/);
const coordinate = z.number().finite().min(-5000).max(5000);
const span = z.number().finite().min(0.1).max(500);
const placement = z.strictObject({
  id,
  position: z.tuple([coordinate, coordinate, coordinate]),
  turn: z
    .union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)])
    .default(0),
});
const landmark = placement.extend({
  kind: z.enum(modelKitLandmarkKinds),
  scale: z.number().finite().min(0.5).max(2).default(1),
});
const dressingSite = placement.extend({
  kind: z.enum(modelKitDressingKinds),
});
const protectedArea = z.strictObject({
  center: z.tuple([coordinate, coordinate]),
  size: z.tuple([span, span]),
  clearance: z.number().finite().min(0).max(5).default(0.15),
});

export const modelKitSpecSchema = z
  .strictObject({
    version: z.literal(1),
    id,
    style: z.enum(modelKitStyles),
    dressing: z.enum(["normal", "reduced"]).default("normal"),
    landmarks: z.array(landmark).min(1).max(MODEL_KIT_LIMITS.landmarks),
    dressingSites: z
      .array(dressingSite)
      .max(MODEL_KIT_LIMITS.dressingSites)
      .default([]),
    protectedAreas: z
      .array(protectedArea)
      .max(MODEL_KIT_LIMITS.protectedAreas)
      .default([]),
  })
  .superRefine(({ landmarks, dressingSites }, ctx) => {
    const ids = new Set<string>();
    for (const [key, placements] of [
      ["landmarks", landmarks],
      ["dressingSites", dressingSites],
    ] as const) {
      for (const [index, placement] of placements.entries()) {
        if (ids.has(placement.id)) {
          ctx.addIssue({
            code: "custom",
            path: [key, index, "id"],
            message: `Duplicate model kit part ID "${placement.id}".`,
          });
        }
        ids.add(placement.id);
      }
    }
  });

export type ModelKitSpec = z.input<typeof modelKitSpecSchema>;
type ModelKitPlacement =
  z.infer<typeof landmark> | z.infer<typeof dressingSite>;
type Vec3 = [number, number, number];
type Bounds = { min: Vec3; max: Vec3 };
export type ModelKitCommand = Extract<
  Command,
  { type: "reserve_entity" | "set_geometry" | "set_anchor" | "set_surface" }
>;
export type ModelKitPart = {
  id: string;
  kind: ModelKitPlacement["kind"];
  worldBounds: Bounds;
  recipe: BrowserModelRecipe;
};

export type CompiledModelKit = {
  commands: ModelKitCommand[];
  parts: ModelKitPart[];
  costs: { entities: number; recipeNodes: number; commands: number };
};

function transformedBounds(
  bounds: Bounds,
  { position: [x, y, z], turn }: ModelKitPlacement,
  scale: number,
): Bounds {
  const {
    min: [left, floor, near],
    max: [right, top, far],
  } = bounds;
  const horizontal = [
    [left, right, near, far],
    [near, far, -right, -left],
    [-right, -left, -far, -near],
    [-far, -near, left, right],
  ] as const;
  const [x0, x1, z0, z1] = horizontal[turn];
  return {
    min: [x + scale * x0, y + scale * floor, z + scale * z0],
    max: [x + scale * x1, y + scale * top, z + scale * z1],
  };
}

function assertPlacementClearance(
  id: string,
  bounds: Bounds,
  protectedAreas: readonly z.infer<typeof protectedArea>[],
  existingParts: readonly ModelKitPart[],
) {
  for (const [
    i,
    {
      center: [x, z],
      size: [w, d],
      clearance,
    },
  ] of protectedAreas.entries()) {
    if (
      bounds.min[0] <= x + w / 2 + clearance &&
      bounds.max[0] >= x - w / 2 - clearance &&
      bounds.min[2] <= z + d / 2 + clearance &&
      bounds.max[2] >= z - d / 2 - clearance
    )
      throw Error(
        `Model kit part "${id}" intersects protected area ${i + 1} or its clearance.`,
      );
  }

  for (const part of existingParts) {
    const separated = bounds.min.some((min, axis) => {
      const gap = Math.max(
        min - part.worldBounds.max[axis],
        part.worldBounds.min[axis] - bounds.max[axis],
      );
      return gap >= MODEL_KIT_LIMITS.placementGap;
    });
    if (!separated) {
      throw Error(
        `Model kit parts "${id}" and "${part.id}" need at least 0.04 m of clearance.`,
      );
    }
  }
}

/** Expand a complete kit into the existing reservation, geometry and surface operations. */
export function compileModelKit(input: ModelKitSpec): CompiledModelKit {
  const spec = modelKitSpecSchema.parse(input);
  const dressing =
    spec.dressing === "reduced"
      ? spec.dressingSites.filter((_, index) => index % 4 === 0)
      : spec.dressingSites;
  const placements = [...spec.landmarks, ...dressing];
  if (placements.length > MODEL_KIT_LIMITS.entities)
    throw Error(
      `A model kit can expand to at most ${MODEL_KIT_LIMITS.entities} objects. Reduce dressing or landmarks.`,
    );

  const parts: ModelKitPart[] = [];
  const commands: ModelKitCommand[] = [];
  let recipeNodes = 0;
  for (const placement of placements) {
    const id = `${spec.id}-${placement.id}`;
    const { kind, position, turn } = placement;
    const scale = "scale" in placement ? placement.scale : 1;
    const shape = modelKitShape(kind, spec.style);
    const worldBounds = transformedBounds(shape.bounds, placement, scale);
    assertPlacementClearance(id, worldBounds, spec.protectedAreas, parts);

    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "kit-scale",
      nodes: [
        ...shape.nodes,
        {
          id: "kit-scale",
          kind: "transform",
          input: shape.output,
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [scale, scale, scale],
        },
      ],
    });
    parts.push({ id, kind, worldBounds, recipe });
    recipeNodes += recipe.nodes.length;
    commands.push(
      {
        type: "reserve_entity",
        entity: {
          id,
          label: shape.label,
          position,
          rotation: [0, (turn * Math.PI) / 2, 0],
          scale: [1, 1, 1],
          color: shape.color,
          stage: "seed",
          assetPolicy: "new-only",
        },
      },
      {
        type: "set_geometry",
        id,
        geometry: {
          kind: "generated",
          detail: "refined",
          collision: "none",
          job: { backend: "browser-manifold", recipe },
        },
      },
    );
    for (const {
      name,
      position: [x, y, z],
    } of shape.contacts)
      commands.push({
        type: "set_anchor",
        id,
        anchor: { name, position: [x * scale, y * scale, z * scale] },
      });
    for (const { slot, surface } of shape.surfaceSlots)
      commands.push({ type: "set_surface", id, slot, surface: { ...surface } });
  }

  if (
    recipeNodes > MODEL_KIT_LIMITS.recipeNodes ||
    commands.length > MODEL_KIT_LIMITS.commands
  )
    throw Error(
      "Model kit expansion exceeds the recipe node or command budget. Reduce dressing or landmarks.",
    );
  return {
    commands,
    parts,
    costs: { entities: parts.length, recipeNodes, commands: commands.length },
  };
}
