import { z } from "zod";

export const MAX_ENTITY_LIGHTS = 8;
export const entityLightIntensitySchema = z.number().finite().min(0).max(20);
export const entityLightSchema = z.strictObject({
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  intensity: entityLightIntensitySchema,
  distance: z.number().finite().min(0.1).max(30),
});
export type EntityLight = z.infer<typeof entityLightSchema>;

/** Runtime intensity is separate from the saved starting light state. */
export function resolvedEntityLightIntensity(
  entity: { light?: EntityLight },
  override?: { lightIntensity?: number; visible?: boolean },
) {
  if (!entity.light || override?.visible === false) return 0;
  return override?.lightIntensity ?? entity.light.intensity;
}
