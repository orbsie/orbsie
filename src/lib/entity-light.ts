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

/** Coarse-pointer devices pay for fewer per-fragment point-light loops. */
export const COARSE_POINTER_ENTITY_LIGHTS = 4;

export function entityLightPoolSize(coarsePointer: boolean): number {
  return coarsePointer
    ? Math.min(COARSE_POINTER_ENTITY_LIGHTS, MAX_ENTITY_LIGHTS)
    : MAX_ENTITY_LIGHTS;
}

export type EntityLightCandidate = Readonly<{
  id: string;
  /** Squared distance from the viewer. */
  distanceSquared: number;
  /** A full formation wins over a proxy shown for the same entity. */
  primary: boolean;
}>;

/**
 * Lit entities that get a pool light this frame: nearest first, one per
 * entity id, at most `size`. Ties keep registration order, so assignment
 * does not flicker between equally distant lamps.
 */
export function assignEntityLights<T extends EntityLightCandidate>(
  candidates: readonly T[],
  size: number,
): T[] {
  const byId = new Map<string, T>();
  for (const candidate of candidates) {
    if (!Number.isFinite(candidate.distanceSquared)) continue;
    const current = byId.get(candidate.id);
    if (!current || (candidate.primary && !current.primary))
      byId.set(candidate.id, candidate);
  }
  return [...byId.values()]
    .sort((a, b) => a.distanceSquared - b.distanceSquared)
    .slice(0, Math.max(0, size));
}
