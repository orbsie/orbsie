import { z } from "zod";
import { validateReviewImageDataUrl } from "./review-image";

const id = z.string().min(1).max(120);
export const catalogVisualReferenceSchema = z.strictObject({
  version: z.literal(1),
  assetId: id,
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  projectId: id,
  revision: z.number().int().nonnegative(),
  selectedId: id.optional(),
  images: z
    .array(
      z.strictObject({
        angle: z.enum(["front", "three-quarter"]),
        image: z.string().max(64 * 1024),
      }),
    )
    .min(1)
    .max(2),
});
export type CatalogVisualReference = z.infer<
  typeof catalogVisualReferenceSchema
>;

/** Pixels come from the client. A matching asset digest binds the requested
 * reference, not a claim that the server has authenticated its rendering. */
export function validateCatalogVisualReference(
  input: unknown,
  expected: {
    projectId: string;
    revision: number;
    selectedId?: string;
    assetId: string;
    sha256: string;
  },
): CatalogVisualReference {
  const value = catalogVisualReferenceSchema.parse(input);
  for (const field of [
    "projectId",
    "revision",
    "selectedId",
    "assetId",
    "sha256",
  ] as const)
    if (value[field] !== expected[field])
      throw Error("The catalog reference no longer matches this edit.");
  if (
    new Set(value.images.map(({ angle }) => angle)).size !== value.images.length
  )
    throw Error("Repeated catalog reference view.");
  for (const { image } of value.images) {
    const { width, height } = validateReviewImageDataUrl(image);
    if (width > 512 || height > 512)
      throw Error("Catalog reference views must fit 512 pixels.");
  }
  return value;
}
