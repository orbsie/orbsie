import { z } from "zod";
import type { Project } from "./protocol";

export const MAX_INSPECTED_OBJECTS = 4;
const dimension = z.number().min(0).max(2_000_000);
const view = z.string().regex(/^[\da-f]{16}$/);
const entityId = z.string().regex(/^[\w-]{1,80}$/);

export const objectReviewEvidenceSchema = z
  .strictObject({
    projectId: z.string().min(1).max(80),
    revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    basis: z.literal("baked-model-local"),
    candidateCount: z.number().int().min(1).max(160),
    objects: z
      .array(
        z.strictObject({
          entityId,
          sha256: z.string().regex(/^[a-f0-9]{64}$/),
          dimensionsMeters: z.tuple([dimension, dimension, dimension]),
          triangleCount: z.number().int().min(1).max(25_000),
          connectedComponents: z.number().int().min(1).max(25_000),
          silhouette: z.strictObject({ front: view, right: view, top: view }),
          materialSlotIds: z.array(entityId).max(16),
          materialRegions: z
            .array(
              z.strictObject({
                slot: entityId,
                dimensionsMeters: z.tuple([dimension, dimension, dimension]),
                surface: z
                  .strictObject({
                    id: entityId,
                    repeatMeters: z.number().finite().min(0.05).max(100),
                  })
                  .optional(),
              }),
            )
            .max(16)
            .optional(),
        }),
      )
      .min(1)
      .max(MAX_INSPECTED_OBJECTS),
  })
  .refine(
    ({ candidateCount, objects }) =>
      candidateCount >= objects.length &&
      new Set(objects.map((object) => object.entityId)).size ===
        objects.length &&
      objects.every(
        (object) => object.connectedComponents <= object.triangleCount,
      ),
  );

export type ObjectReviewEvidence = z.infer<typeof objectReviewEvidenceSchema>;

export function objectReviewEvidenceMatchesProject(
  evidence: ObjectReviewEvidence,
  project: Pick<Project, "id" | "revision" | "entities">,
) {
  if (
    evidence.projectId !== project.id ||
    evidence.revision !== project.revision
  )
    return false;
  const hashes = new Map(
    project.entities.flatMap(({ id, stage, geometry }) =>
      stage === "ready" && geometry?.kind === "generated" && geometry.model
        ? [[id, geometry.model.sha256] as const]
        : [],
    ),
  );
  return (
    evidence.candidateCount === hashes.size &&
    evidence.objects.every(
      ({ entityId, sha256 }) => hashes.get(entityId) === sha256,
    )
  );
}

export const objectReviewEvidenceInstructions =
  "objectInspection reports bounded measurements of the exact hashed baked meshes. Dimensions are model-local XYZ extents in meters before entity and group transforms; assemblyInspection gives resting world dimensions. Connected components are welded triangle islands, not a fit or watertightness test. Preserve intentional islands. Material slot IDs list named regions observed on the baked geometry. Front (+Z), right (+X) and top (+Y) silhouettes are approximate 8×8 orthographic occupancy masks, two hex digits per row from top to bottom, high bit on the left, with aspect preserved within each view. An empty cell can miss thin details or small openings. Treat omitted objects as unmeasured and use stronger image or fit evidence when available.";
