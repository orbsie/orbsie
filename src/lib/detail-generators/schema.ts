import { z } from "zod";

// Shared, closed shapes only. This module is imported by protocol.ts, so it
// must never import generator build code (registry, families or helpers).

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const word = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const dimension = z.number().finite().min(0.05).max(60);

export const DETAIL_MAX_SEED = 1023;

export const detailGeneratorIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,47}$/);
export const detailSeedSchema = z.number().int().min(0).max(DETAIL_MAX_SEED);
/** Final bounding-box size in meters: width (x), height (y), depth (z). */
export const detailSizeSchema = z.tuple([dimension, dimension, dimension]);

export const detailPaletteSchema = z.strictObject({
  primary: hexColor.optional(),
  secondary: hexColor.optional(),
  accent: hexColor.optional(),
});

/**
 * The parameters every generator understands. Each generator validates them
 * precisely (its own styles, counts and ranges) before it builds.
 */
export const detailParamsSchema = z.strictObject({
  style: word.optional(),
  species: word.optional(),
  count: z.number().int().min(1).max(32).optional(),
  tiers: z.number().int().min(1).max(12).optional(),
  lean: z.number().finite().min(-1).max(1).optional(),
  age: z.number().finite().min(0).max(1).optional(),
  density: z.number().finite().min(0).max(1).optional(),
  palette: detailPaletteSchema.optional(),
  finish: z.enum(["painted", "textured"]).optional(),
});
export type DetailGeneratorParams = z.infer<typeof detailParamsSchema>;

/**
 * Compact generator shorthand: about 60 tokens that the server expands into a
 * complete browser-manifold recipe whose base sits at y = 0. One closed object
 * so strict-schema providers can emit it.
 */
export const detailGeometrySchema = z.strictObject({
  kind: z.literal("detail"),
  generator: detailGeneratorIdSchema,
  seed: detailSeedSchema,
  size: detailSizeSchema,
  params: detailParamsSchema.optional(),
  collision: z.enum(["none", "platform"]).optional(),
});
export type DetailGeometry = z.infer<typeof detailGeometrySchema>;

/** Provenance of a recipe expanded from a generator spec. */
export const detailGeneratorProvenanceSchema = z.strictObject({
  generator: z.strictObject({
    id: detailGeneratorIdSchema,
    version: z.number().int().min(1).max(10_000),
    seed: detailSeedSchema,
    size: detailSizeSchema,
    params: detailParamsSchema,
  }),
  specHash: z.string().regex(/^[a-f0-9]{64}$/),
});
export type DetailGeneratorProvenance = z.infer<
  typeof detailGeneratorProvenanceSchema
>;
