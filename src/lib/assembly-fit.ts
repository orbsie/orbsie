import { z } from "zod";
import type { Project } from "./protocol";
import { resolveRuntimeScene } from "./scene-runtime";

export const MAX_ASSEMBLY_FIT_PAIRS = 6;

export const assemblySolidResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("penetrating"),
      overlapVolumeCubicMeters: z.number().positive().max(1e24),
    })
    .strict(),
  z
    .object({
      status: z.literal("touching"),
      gapMeters: z.number().min(0).max(0.0001),
    })
    .strict(),
  z
    .object({
      status: z.literal("separated"),
      gapMeters: z.number().gt(0.0001).max(1),
    })
    .strict(),
  z
    .object({
      status: z.literal("beyond-range"),
      minimumGapMeters: z.literal(1),
    })
    .strict(),
  z
    .object({
      status: z.literal("inconclusive"),
      reason: z.enum([
        "unsupported-solid",
        "numeric-range",
        "kernel-error",
        "mesh-unavailable",
        "measurement-timeout",
      ]),
    })
    .strict(),
]);

const part = z
  .object({
    entityId: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[\w-]+$/),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    // Earlier clients supplied only the mesh identity. Repair checks require placement.
    worldMatrix: z.array(z.number().finite()).length(16).optional(),
  })
  .strict();

const assemblyFitPairSchema = z.strictObject({
  parts: z.tuple([part, part]),
  result: assemblySolidResultSchema,
});

export type AssemblyFitPair = z.infer<typeof assemblyFitPairSchema>;

export const assemblyFitSchema = z
  .object({
    projectId: z.string().min(1).max(80),
    revision: z.number().int().nonnegative(),
    basis: z.literal("resting-baked-solids"),
    candidatePairCount: z.number().int().min(1).max(12_720),
    pairs: z.array(assemblyFitPairSchema).min(1).max(MAX_ASSEMBLY_FIT_PAIRS),
  })
  .strict()
  .refine(
    ({ candidatePairCount, pairs }) =>
      candidatePairCount >= pairs.length &&
      new Set(pairs.map((pair) => assemblyFitPairKey(assemblyFitPairIds(pair))))
        .size === pairs.length &&
      pairs.every(
        ({ parts: [left, right] }) => left.entityId !== right.entityId,
      ),
  );

export type AssemblyFit = z.infer<typeof assemblyFitSchema>;
export type AssemblyFitPairIds = readonly [string, string];

export function assemblyFitPairIds({
  parts: [left, right],
}: AssemblyFitPair): AssemblyFitPairIds {
  return [left.entityId, right.entityId];
}

export function assemblyFitPairKey(ids: AssemblyFitPairIds) {
  return [...ids].sort().join(":");
}

export function assemblyFitMatchesProject(
  fit: AssemblyFit,
  project: Pick<Project, "id" | "revision" | "entities" | "groups">,
  requirePlacement = false,
) {
  if (fit.projectId !== project.id || fit.revision !== project.revision)
    return false;
  const hashes = new Map(
    project.entities.flatMap(({ id, stage, geometry }) =>
      stage === "ready" &&
      geometry?.kind === "generated" &&
      geometry.model?.source === "browser-manifold"
        ? [[id, geometry.model.sha256] as const]
        : [],
    ),
  );
  const hasPlacement = fit.pairs.some(({ parts }) =>
    parts.some(({ worldMatrix }) => worldMatrix !== undefined),
  );
  const scene = hasPlacement ? resolveRuntimeScene(project) : undefined;
  return fit.pairs.every(({ parts }) =>
    parts.every(({ entityId, sha256, worldMatrix }) => {
      if (hashes.get(entityId) !== sha256) return false;
      if (!worldMatrix) return !requirePlacement;
      const expected = scene?.entities.get(entityId)?.worldMatrix.elements;
      return (
        expected?.every((value, index) => {
          // Browser and server trig implementations can round composed rotations
          // differently. Allow arithmetic noise well below the fit tolerance.
          const observed = worldMatrix[index];
          const tolerance = Math.min(
            1e-7,
            32 *
              Number.EPSILON *
              Math.max(1, Math.abs(value), Math.abs(observed)),
          );
          return Math.abs(value - observed) <= tolerance;
        }) === true
      );
    }),
  );
}

export const assemblyFitInstructions =
  "assemblyFit is bounded browser evidence from the revision's baked solids in resting world coordinates. Penetrating reports intersecting volume in cubic meters. Touching is within 0.1 mm. Separated reports the measured gap in meters within a 1 m search. Beyond-range reports only that lower bound. Omitted or inconclusive pairs are unverified. Compare the evidence with the requested fit and preserve intentional contacts and overlaps.";
