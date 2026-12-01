import { z } from "zod";

const materialIdentifier = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);

export const MAX_BROWSER_MODEL_MATERIAL_SLOTS = 16;
export const MAX_BROWSER_MODEL_MATERIAL_SPANS = 128;
export const MAX_BROWSER_MODEL_MATERIAL_RUNS = 512;
export const MAX_BROWSER_MODEL_WORKER_REQUEST_BYTES = 1024 * 1024;
export const MAX_BROWSER_MODEL_WORKER_MATERIAL_SPANS_BYTES = 32 * 1024;
export const DEFAULT_BROWSER_MODEL_MATERIAL_ROUGHNESS = 0.76;
export const DEFAULT_BROWSER_MODEL_MATERIAL_METALNESS = 0.02;

const materialPropertiesSchema = z
  .object({
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    roughness: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .default(DEFAULT_BROWSER_MODEL_MATERIAL_ROUGHNESS),
    metalness: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .default(DEFAULT_BROWSER_MODEL_MATERIAL_METALNESS),
  })
  .strict();

export const browserModelMaterialSchema = materialPropertiesSchema.extend({
  id: materialIdentifier,
});

export const browserModelMaterialNodeSchema = z
  .object({
    id: materialIdentifier,
    kind: z.literal("material"),
    input: materialIdentifier,
    color: materialPropertiesSchema.shape.color,
    roughness: materialPropertiesSchema.shape.roughness,
    metalness: materialPropertiesSchema.shape.metalness,
  })
  .strict();

export const browserModelMaterialSpanSchema = z
  .object({
    startIndex: z.number().int().nonnegative(),
    indexCount: z.number().int().positive(),
    material: browserModelMaterialSchema.optional(),
  })
  .strict();

export type BrowserModelMaterial = z.infer<typeof browserModelMaterialSchema>;
export type BrowserModelMaterialSpan = z.infer<
  typeof browserModelMaterialSpanSchema
>;

export function browserModelWorkerPayloadBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

/** Validate bounded spans and require exact, ordered triangle-index coverage. */
export function validateBrowserModelMaterialSpans(
  input: unknown,
  indexCount: number,
): BrowserModelMaterialSpan[] {
  if (!Number.isSafeInteger(indexCount) || indexCount <= 0 || indexCount % 3)
    throw new Error(
      "Material spans require a positive triangle-aligned index count.",
    );

  const spans = z
    .array(browserModelMaterialSpanSchema)
    .min(1)
    .max(MAX_BROWSER_MODEL_MATERIAL_SPANS)
    .parse(input);
  const slots = new Map<string, string>();
  let nextIndex = 0;
  for (const span of spans) {
    if (
      span.startIndex !== nextIndex ||
      span.startIndex % 3 !== 0 ||
      span.indexCount % 3 !== 0 ||
      span.startIndex + span.indexCount > indexCount
    )
      throw new Error(
        "Material spans must be ordered, contiguous, and triangle-aligned.",
      );

    nextIndex += span.indexCount;
    if (span.material) {
      const fingerprint = JSON.stringify({
        color: span.material.color.toLowerCase(),
        roughness: span.material.roughness,
        metalness: span.material.metalness,
      });
      const previous = slots.get(span.material.id);
      if (previous !== undefined && previous !== fingerprint)
        throw new Error("A material slot has inconsistent properties.");
      slots.set(span.material.id, fingerprint);
    }
  }
  if (nextIndex !== indexCount)
    throw new Error("Material spans do not cover the complete index buffer.");
  if (slots.size > MAX_BROWSER_MODEL_MATERIAL_SLOTS)
    throw new Error("Material spans exceed the authored slot budget.");
  return spans;
}
