import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { z } from "zod";
import {
  isAssetId,
  requirePlaybackAsset,
  type PlaybackAsset,
} from "./asset-playback-catalog";
import type { GameProgram } from "./game-program";
import type { Entity } from "./protocol";
import {
  catalogArticulationNodeIndex,
  CATALOG_NODE_ID_PATTERN,
  MAX_CATALOG_EDITABLE_PARTS,
} from "./catalog-runtime-profile.mjs";

export const CATALOG_PART_OFFSET_MAX = 2;
export const CATALOG_PART_SCALE_MIN = 0.25;
export const CATALOG_PART_SCALE_MAX = 4;

export const catalogPartIdSchema = z
  .string()
  .regex(CATALOG_NODE_ID_PATTERN)
  .refine((id) => catalogArticulationNodeIndex(id) !== undefined);

const offset = z
  .number()
  .finite()
  .min(-CATALOG_PART_OFFSET_MAX)
  .max(CATALOG_PART_OFFSET_MAX);
const rotation = z.number().finite().min(-Math.PI).max(Math.PI);
const scale = z
  .number()
  .finite()
  .min(CATALOG_PART_SCALE_MIN)
  .max(CATALOG_PART_SCALE_MAX);
const fields = {
  offset: z.tuple([offset, offset, offset]).optional(),
  rotation: z.tuple([rotation, rotation, rotation]).optional(),
  scale: z.tuple([scale, scale, scale]).optional(),
  tint: z
    .string()
    .regex(/^#[a-f\d]{6}$/i)
    .optional(),
};

export function catalogPartHasTransform(
  edit: CatalogPartEditFields | undefined,
): boolean {
  return Boolean(edit?.offset || edit?.rotation || edit?.scale);
}

function catalogPartHasEdit(edit: CatalogPartEditFields): boolean {
  return catalogPartHasTransform(edit) || edit.tint !== undefined;
}

const partEditFieldsSchema = z.strictObject(fields);
export const catalogPartEditFieldsSchema = partEditFieldsSchema.refine(
  catalogPartHasEdit,
  "Choose a transform or tint for this catalog part.",
);
export type CatalogPartEditFields = z.infer<typeof partEditFieldsSchema>;

export const catalogPartEditsSchema = z
  .array(
    partEditFieldsSchema
      .extend({ partId: catalogPartIdSchema })
      .refine(catalogPartHasEdit, "Catalog part edits cannot be empty."),
  )
  .min(1)
  .max(MAX_CATALOG_EDITABLE_PARTS)
  .refine(
    (edits) => new Set(edits.map(({ partId }) => partId)).size === edits.length,
    {
      error: "Edit a catalog part at most once per model.",
    },
  );

export type CatalogPartEdit = z.infer<typeof catalogPartEditsSchema>[number];

export function catalogPartLocalMatrix(
  edit: CatalogPartEditFields | undefined,
): Matrix4 | undefined {
  if (!edit || !catalogPartHasTransform(edit)) return undefined;
  return new Matrix4().compose(
    new Vector3(...(edit.offset ?? [0, 0, 0])),
    new Quaternion().setFromEuler(
      new Euler(...(edit.rotation ?? [0, 0, 0]), "XYZ"),
    ),
    new Vector3(...(edit.scale ?? [1, 1, 1])),
  );
}

/** Visual part transforms cannot resize collision geometry derived from the source asset. */
export function canTransformCatalogPart(
  entity: Pick<Entity, "id" | "geometry" | "behavior">,
  game?: GameProgram,
  playback?: Pick<PlaybackAsset, "id" | "tags">,
): boolean {
  const recipe = entity.geometry;
  if (recipe?.kind !== "asset") return false;
  const tags =
    playback?.id === recipe.assetId
      ? playback.tags
      : isAssetId(recipe.assetId)
        ? requirePlaybackAsset(recipe.assetId).tags
        : undefined;
  if (!tags) return false;
  return (
    !tags.includes("platform") &&
    !tags.includes("bridge") &&
    (!entity.behavior ||
      !["solid", "collect", "portal", "bounce"].includes(
        entity.behavior.type,
      )) &&
    !game?.physics?.bodies.some(({ id }) => id === entity.id) &&
    !game?.rules.some(
      ({ trigger }) =>
        ((trigger.type === "collision" || trigger.type === "collect") &&
          trigger.entityId === entity.id) ||
        (trigger.type === "object-contact" &&
          (trigger.firstId === entity.id || trigger.secondId === entity.id)),
    )
  );
}
