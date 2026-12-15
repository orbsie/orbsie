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

/**
 * Distinct colours an entity's recipe authors for its own parts: custom part
 * colours, generated-recipe material colours and modeling-job part colours.
 * Everything that follows the entity colour (a built-in kind's body, its
 * fixed kit accents and shade slots) counts once, as the entity colour; a
 * recipe tint paints every part and leaves one colour.
 */
export function authoredRecipeColorCount(entity: Entity): number {
  const geometry = entity.geometry;
  if (!geometry || geometry.kind === "asset") return 1;
  if (geometry.tint !== undefined) return 1;
  const colors = new Set<string>();
  if (geometry.kind === "generated") {
    const job = geometry.job;
    if ("backend" in job) {
      for (const node of job.recipe.nodes)
        if (node.kind === "material") colors.add(node.color.toLowerCase());
    } else for (const part of job.parts) colors.add(part.color.toLowerCase());
    return Math.max(1, colors.size);
  }
  if (geometry.kind === "ramp" || geometry.kind === "decal") return 1;
  const parts = geometry.parts ?? [];
  for (const part of parts) colors.add(part.color.toLowerCase());
  // A built-in kind (or a custom recipe without parts) draws a body in the
  // entity colour beside any parts.
  if (geometry.kind !== "custom" || !parts.length)
    colors.add(entity.color.toLowerCase());
  return colors.size;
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
