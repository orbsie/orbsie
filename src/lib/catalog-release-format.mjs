import {
  catalogDetailBinding,
  parseCatalogDetailFamily,
} from "./catalog-detail-family.mjs";
import { parseCatalogMaterialProfile } from "./catalog-material-profile.mjs";
import { z } from "zod";
import {
  MAX_ARTICULATION_CLIPS,
  parseCatalogRuntimeProfile,
} from "./catalog-runtime-profile.mjs";

const runtimeProfile = z.unknown().transform((input, context) => {
  try {
    return parseCatalogRuntimeProfile(input);
  } catch {
    context.addIssue({
      code: "custom",
      message: "Invalid catalog runtime profile",
    });
    return z.NEVER;
  }
});

const materialProfile = z.unknown().transform((input, context) => {
  try {
    return parseCatalogMaterialProfile(input);
  } catch {
    context.addIssue({
      code: "custom",
      message: "Invalid catalog material profile",
    });
    return z.NEVER;
  }
});

const detailFamily = z.unknown().transform((input, context) => {
  try {
    return parseCatalogDetailFamily(input);
  } catch {
    context.addIssue({
      code: "custom",
      message: "Invalid catalog detail family",
    });
    return z.NEVER;
  }
});

const assetId = z
  .string()
  .max(120)
  .regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().min(1).max(512);
const https = z
  .url()
  .max(512)
  .refine((url) => url.startsWith("https://"));
const axis = z.tuple([z.number(), z.number(), z.number()]);
const count = z.number().int().nonnegative();
const hashes = z
  .object({
    path: text,
    sizeBytes: count.positive(),
    sha256,
  })
  .strict();

export const catalogAssetSchema = z
  .object({
    id: assetId,
    label: text,
    sourceId: text,
    format: z.literal("glb"),
    path: text,
    storage: z.literal("gcs"),
    tags: z.array(z.string().min(1).max(64)).max(64),
    promptSummary: text,
    archiveEntry: text,
    sourceFiles: z.array(hashes).min(1).max(16),
    sizeBytes: count.positive().max(2 * 1024 * 1024),
    sha256,
    runtimeProfile: runtimeProfile.optional(),
    materialProfile: materialProfile.optional(),
    detailFamily: detailFamily.optional(),
    gltf: z
      .object({
        version: z.literal("2.0"),
        meshes: count.positive(),
        nodes: count.positive(),
        primitives: count.positive(),
        triangles: count.positive(),
        vertices: count.positive(),
        materials: z.array(text).max(64),
        textureCount: count,
        embeddedTextures: z.boolean(),
        animationCount: count.max(MAX_ARTICULATION_CLIPS),
      })
      .strict(),
    bounds: z
      .object({
        min: axis,
        max: axis,
        size: axis,
        origin: text,
      })
      .strict(),
    scale: z
      .object({
        axis: text,
        units: text,
        sourceToRuntime: z.number().positive(),
        normalization: text,
      })
      .strict(),
    collision: z
      .object({
        recommended: z.enum(["none", "box", "platform", "visual-only"]),
        source: text,
        embedded: z.boolean(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (asset) =>
      !asset.materialProfile ||
      (!asset.runtimeProfile &&
        asset.gltf.embeddedTextures &&
        asset.gltf.textureCount >= (asset.materialProfile.emissiveMap ? 2 : 1)),
    {
      message:
        "Catalog surface profiles require a compatible static textured asset.",
      path: ["materialProfile"],
    },
  )
  .refine(
    (asset) =>
      !asset.detailFamily ||
      (!asset.runtimeProfile &&
        !asset.materialProfile &&
        asset.gltf.embeddedTextures &&
        asset.gltf.textureCount === 3 &&
        catalogDetailBinding(asset.detailFamily, asset)?.tier === "mobile"),
    {
      message:
        "Catalog detail families must bind to the compatible mobile asset.",
      path: ["detailFamily"],
    },
  )
  .refine((asset) => asset.path === `/models/catalog/${asset.sha256}.glb`)
  .refine(
    (asset) =>
      asset.gltf.animationCount === (asset.runtimeProfile?.clips.length ?? 0),
    {
      message: "Catalog clip count must match the runtime profile.",
      path: ["gltf", "animationCount"],
    },
  );

export const catalogSourceSchema = z
  .object({
    sourceId: text,
    title: text,
    publisher: text,
    authorAttribution: text,
    sourcePageUrl: https,
    downloadUrl: https,
    license: z
      .object({
        spdx: z.literal("CC0-1.0"),
        name: text,
        url: https,
        textFile: text.refine(
          (path) =>
            /^assets\/catalog\/licenses\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(
              path,
            ) && !path.includes(".."),
        ),
        textSha256: sha256,
        storage: z.literal("gcs"),
        commercialUse: z.literal(true),
        redistribution: z.literal(true),
        attributionRequired: z.boolean(),
        attributionRecommended: z.boolean(),
      })
      .strict(),
    version: text,
    downloadedAt: z.iso.date(),
    archive: z
      .object({
        fileName: text,
        sha256,
        sizeBytes: count.positive(),
        storedInRepository: z.boolean(),
        entryRoot: text,
      })
      .strict(),
    notes: text,
  })
  .strict();

export const catalogVersionSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/);
const fields = {
  version: catalogVersionSchema,
  assets: z.array(catalogAssetSchema).max(20_000),
  sources: z.array(catalogSourceSchema).max(10_000),
  searchIds: z.array(assetId).max(20_000),
};

export const catalogSnapshotSchema = z
  .object({
    schemaVersion: z.literal("orbsie.catalog-release/v1"),
    previous: sha256.nullable(),
    ...fields,
  })
  .strict();
export const scopedCatalogSchema = z
  .object({
    ...fields,
    assets: fields.assets.max(172),
    sources: fields.sources.max(172),
    searchIds: fields.searchIds.max(12),
  })
  .strict();
export const catalogPointerSchema = z
  .object({
    schemaVersion: z.literal(1),
    sha256,
  })
  .strict();
