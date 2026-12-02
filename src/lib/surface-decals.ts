import { Euler, Quaternion, Vector3 } from "three";
import { z } from "zod";
import type { Entity } from "./protocol";
import {
  surfaceAssignmentSchema,
  surfaceAtlasRegionSchema,
} from "./surface-materials";

export const SURFACE_DECAL_LIFT = 0.003;
const decalSize = z.number().min(0.03).max(20);
const localCoordinate = z.number().min(-100).max(100);
const normalComponent = z.number().min(-1).max(1);
const decalColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const nodeId = z.string().regex(/^[\w-]{1,80}$/);
const footprint = {
  targetId: nodeId,
  shape: z.enum(["rectangle", "ellipse", "ring"]),
  width: decalSize,
  height: decalSize,
};

export const surfaceDecalGeometrySchema = z.strictObject({
  kind: z.literal("decal"),
  detail: z.literal("refined"),
  ...footprint,
  tint: decalColor.optional(),
});

export const setSurfaceDecalCommandSchema = z.strictObject({
  type: z.literal("set_surface_decal"),
  id: nodeId,
  label: z.string().max(100).regex(/\S/),
  ...footprint,
  color: decalColor,
  position: z.tuple([localCoordinate, localCoordinate, localCoordinate]),
  normal: z
    .tuple([normalComponent, normalComponent, normalComponent])
    .refine(
      (normal) => Math.hypot(...normal) >= 0.001,
      "Provide a nonzero surface normal.",
    ),
  rollDegrees: z.number().min(-180).max(180).optional(),
  surface: surfaceAssignmentSchema
    .omit({ projection: true })
    .extend({ atlas: surfaceAtlasRegionSchema.optional() })
    .optional(),
});

export type SetSurfaceDecalCommand = z.infer<
  typeof setSurfaceDecalCommandSchema
>;

export function surfaceDecalRotation(
  normal: SetSurfaceDecalCommand["normal"],
  rollDegrees = 0,
): [number, number, number] {
  const forward = new Vector3(0, 0, 1);
  const orientation = new Quaternion().setFromUnitVectors(
    forward,
    new Vector3(...normal).normalize(),
  );
  orientation.multiply(
    new Quaternion().setFromAxisAngle(forward, (rollDegrees * Math.PI) / 180),
  );
  const { x, y, z } = new Euler().setFromQuaternion(orientation, "XYZ");
  return [x, y, z];
}

/** Keep stamps only when the ready snapshot still contains their receiver. */
export function keepAttachedSurfaceDecals(entities: Entity[]): Entity[] {
  if (!entities.some(({ geometry }) => geometry?.kind === "decal"))
    return entities;
  const receivers = new Set(
    entities.flatMap(({ id, geometry }) =>
      geometry?.kind === "decal" ? [] : [id],
    ),
  );
  return entities.filter(
    ({ geometry }) =>
      geometry?.kind !== "decal" || receivers.has(geometry.targetId),
  );
}
