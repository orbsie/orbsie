import { z } from "zod";
import type { Project } from "./protocol";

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
  })
  .strict();

export const assemblyFitSchema = z
  .object({
    projectId: z.string().min(1).max(80),
    revision: z.number().int().nonnegative(),
    basis: z.literal("resting-baked-solids"),
    candidatePairCount: z.number().int().min(1).max(12_720),
    pairs: z
      .array(
        z
          .object({
            parts: z.tuple([part, part]),
            result: assemblySolidResultSchema,
          })
          .strict(),
      )
      .min(1)
      .max(MAX_ASSEMBLY_FIT_PAIRS),
  })
  .strict()
  .refine(
    ({ candidatePairCount, pairs }) =>
      candidatePairCount >= pairs.length &&
      new Set(
        pairs.map(({ parts }) =>
          parts
            .map(({ entityId }) => entityId)
            .sort()
            .join(":"),
        ),
      ).size === pairs.length &&
      pairs.every(
        ({ parts: [left, right] }) => left.entityId !== right.entityId,
      ),
  );

export type AssemblyFit = z.infer<typeof assemblyFitSchema>;

export function assemblyFitMatchesProject(
  fit: AssemblyFit,
  project: Pick<Project, "id" | "revision" | "entities">,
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
  return fit.pairs.every(({ parts }) =>
    parts.every(({ entityId, sha256 }) => hashes.get(entityId) === sha256),
  );
}

export const assemblyFitInstructions =
  "assemblyFit is bounded browser evidence from the revision's baked solids in resting world coordinates. Penetrating reports intersecting volume in cubic meters. Touching is within 0.1 mm. Separated reports the measured gap in meters within a 1 m search. Beyond-range reports only that lower bound. Omitted or inconclusive pairs are unverified. Compare the evidence with the requested fit and preserve intentional contacts and overlaps.";
