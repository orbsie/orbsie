import { z } from "zod";
import {
  gameplayFeedbackPatchSchema,
  gameplayFeedbackSchema,
  type GameplayFeedbackSettings,
} from "./game-feedback";
import type { Entity } from "./protocol";

// Keep palette links explicit. Similar-looking pieces may have different jobs.
export const materialRoleSchema = z.enum([
  "primary",
  "secondary",
  "accent",
  "neutral",
  "hazard",
  "goal",
]);
export const cameraCompositionSchema = z.enum([
  "showcase",
  "overview",
  "low-angle",
]);

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i);
const paletteSchema = z.strictObject({
  primary: hexColor.optional(),
  secondary: hexColor.optional(),
  accent: hexColor.optional(),
  neutral: hexColor.optional(),
  hazard: hexColor.optional(),
  goal: hexColor.optional(),
});
const lightingSchema = z.strictObject({
  keyColor: hexColor.optional(),
  keyIntensity: z.number().min(0.4).max(3).optional(),
  ambient: z.number().min(0.45).max(1.7).optional(),
  horizon: hexColor.optional(),
});

export const artDirectionSchema = z.strictObject({
  palette: paletteSchema.optional(),
  lighting: lightingSchema.optional(),
  camera: cameraCompositionSchema.optional(),
  feedback: gameplayFeedbackSchema.optional(),
});
export const artDirectionPatchSchema = z.strictObject({
  palette: z
    .strictObject({
      primary: hexColor.nullish(),
      secondary: hexColor.nullish(),
      accent: hexColor.nullish(),
      neutral: hexColor.nullish(),
      hazard: hexColor.nullish(),
      goal: hexColor.nullish(),
    })
    .nullish(),
  lighting: z
    .strictObject({
      keyColor: lightingSchema.shape.keyColor.nullable(),
      keyIntensity: lightingSchema.shape.keyIntensity.nullable(),
      ambient: lightingSchema.shape.ambient.nullable(),
      horizon: lightingSchema.shape.horizon.nullable(),
    })
    .nullish(),
  camera: cameraCompositionSchema.nullish(),
  feedback: gameplayFeedbackPatchSchema.nullish(),
});

export type ArtDirection = z.infer<typeof artDirectionSchema>;
type ArtDirectionPatch = z.infer<typeof artDirectionPatchSchema>;
export type CameraComposition = z.infer<typeof cameraCompositionSchema>;

function applyFields<T extends object>(
  current: T | undefined,
  patch: { [K in keyof T]?: T[K] | null } | null | undefined,
): T | undefined {
  if (patch === undefined) return current;
  if (patch === null) return undefined;
  const merged = { ...current } as T;
  for (const key of Object.keys(patch) as (keyof T)[]) {
    const value = patch[key];
    if (value === null) delete merged[key];
    else if (value !== undefined) merged[key] = value;
  }
  return Object.keys(merged).length ? merged : undefined;
}

function applyFeedbackPatch(
  current: GameplayFeedbackSettings | undefined,
  patch: ArtDirectionPatch["feedback"],
): GameplayFeedbackSettings | undefined {
  if (patch == null) return patch === null ? undefined : current;
  return applyFields(current, {
    score: patch.score && { ...current?.score, ...patch.score },
    win: patch.win && { ...current?.win, ...patch.win },
    loss: patch.loss && { ...current?.loss, ...patch.loss },
    gateOpen: patch.gateOpen && { ...current?.gateOpen, ...patch.gateOpen },
    damage: patch.damage && { ...current?.damage, ...patch.damage },
    pursuit: patch.pursuit && { ...current?.pursuit, ...patch.pursuit },
  });
}

export function applyArtDirectionPatch(
  current: ArtDirection | undefined,
  patch: ArtDirectionPatch | null | undefined,
): ArtDirection | undefined {
  if (patch === undefined) return current;
  if (patch === null) return undefined;
  const palette = applyFields(current?.palette, patch.palette);
  const lighting = applyFields(current?.lighting, patch.lighting);
  const camera = patch.camera === undefined ? current?.camera : patch.camera;
  const feedback = applyFeedbackPatch(current?.feedback, patch.feedback);
  if (!palette && !lighting && !camera && !feedback) return undefined;
  return {
    ...(palette && { palette }),
    ...(lighting && { lighting }),
    ...(camera && { camera }),
    ...(feedback && { feedback }),
  };
}

type RecipeGraphNode = {
  readonly id: string;
  readonly kind: string;
  readonly color?: string;
  readonly input?: string;
  readonly inputs?: readonly string[];
  readonly operands?: readonly string[];
};

/**
 * The colours a browser-manifold recipe paints on its output: each material
 * node reached from the output (an outer material repaints everything under
 * it), plus `undefined` when some primitive reaches the output through no
 * material node, because the bake paints those faces in the entity colour.
 * Nodes the output never reaches do not count.
 */
function browserRecipeOutputColors(recipe: {
  readonly output: string;
  readonly nodes: readonly RecipeGraphNode[];
}): Set<string | undefined> {
  const byId = new Map<string, RecipeGraphNode>();
  for (const node of recipe.nodes) if (!byId.has(node.id)) byId.set(node.id, node);
  const colors = new Set<string | undefined>();
  const visited = new Set<string>();
  const pending = [recipe.output];
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = byId.get(id);
    if (!node) continue;
    if (node.kind === "material" && typeof node.color === "string") {
      colors.add(node.color.toLowerCase());
      continue;
    }
    const references = [
      ...(typeof node.input === "string" ? [node.input] : []),
      ...(Array.isArray(node.inputs) ? node.inputs : []),
      ...(Array.isArray(node.operands) ? node.operands : []),
    ];
    if (!references.length) colors.add(undefined);
    else pending.push(...references);
  }
  return colors;
}

/**
 * A recipe's own colours (lower case), and whether it also draws faces in
 * the entity colour. Geometry objects are replaced, never edited, so this
 * is computed once per recipe however often a scene renders.
 */
type AuthoredRecipeColors = {
  readonly colors: ReadonlySet<string>;
  readonly entityColor: boolean;
};
const authoredRecipeColorCache = new WeakMap<object, AuthoredRecipeColors>();
const ENTITY_COLOR_ONLY: AuthoredRecipeColors = {
  colors: new Set(),
  entityColor: true,
};

function authoredRecipeColors(
  geometry: NonNullable<Entity["geometry"]>,
): AuthoredRecipeColors {
  const cached = authoredRecipeColorCache.get(geometry);
  if (cached) return cached;
  let result = ENTITY_COLOR_ONLY;
  if (
    geometry.kind !== "asset" &&
    geometry.tint === undefined &&
    geometry.kind !== "ramp" &&
    geometry.kind !== "decal"
  ) {
    const colors = new Set<string>();
    let entityColor = false;
    if (geometry.kind === "generated") {
      const job = geometry.job;
      if ("backend" in job) {
        for (const color of browserRecipeOutputColors(job.recipe))
          if (color === undefined) entityColor = true;
          else colors.add(color);
      } else {
        for (const part of job.parts) colors.add(part.color.toLowerCase());
        entityColor = !colors.size;
      }
    } else {
      const parts = geometry.parts ?? [];
      for (const part of parts) colors.add(part.color.toLowerCase());
      // A built-in kind (or a custom recipe without parts) draws a body in
      // the entity colour beside any parts.
      entityColor = geometry.kind !== "custom" || !parts.length;
    }
    result = { colors, entityColor };
  }
  authoredRecipeColorCache.set(geometry, result);
  return result;
}

/**
 * Distinct colours an entity's model shows of its own: custom part colours,
 * the material colours a generated recipe's output reaches, modeling-job
 * part colours, and the entity colour wherever the model draws faces in it.
 * Everything that follows the entity colour (a built-in kind's body, its
 * fixed kit accents and shade slots, a recipe's unmaterialed primitives)
 * counts once, as the entity colour; a recipe tint paints every part and
 * leaves one colour.
 */
export function authoredRecipeColorCount(entity: Entity): number {
  const geometry = entity.geometry;
  if (!geometry) return 1;
  const { colors, entityColor } = authoredRecipeColors(geometry);
  const count =
    colors.size +
    (entityColor &&
    !(typeof entity.color === "string" && colors.has(entity.color.toLowerCase()))
      ? 1
      : 0);
  return Math.max(1, count);
}

/**
 * The palette colour an entity's role mixes over its whole body, or
 * undefined where that would repaint what was asked for: catalog textures,
 * explicitly assigned surfaces, and recipes that author two or more colours
 * of their own (a navy cap on a gold courier stays navy).
 */
export function paletteColorForEntity(
  style: ArtDirection | undefined,
  entity: Entity,
): string | undefined {
  if (
    !entity.materialRole ||
    entity.stage !== "ready" ||
    entity.geometry?.kind === "asset" ||
    entity.surface ||
    entity.surfaceSlots?.length
  )
    return undefined;
  const color = style?.palette?.[entity.materialRole];
  if (color === undefined || authoredRecipeColorCount(entity) >= 2)
    return undefined;
  return color;
}

const CAMERA_COMPOSITIONS = {
  showcase: { distance: 16, heading: 0.58, elevation: Math.PI / 6 },
  overview: { distance: 25, heading: 0.18, elevation: Math.PI / 4 },
  "low-angle": { distance: 14, heading: 5.9, elevation: (24 * Math.PI) / 180 },
} as const;

export function authoredCameraComposition(
  camera: CameraComposition | undefined,
) {
  return camera === undefined ? undefined : CAMERA_COMPOSITIONS[camera];
}

export const MATERIAL_ROLE_BLEND = 0.82;
