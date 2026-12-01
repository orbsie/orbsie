import { z } from "zod";
import library from "./surface-material-library.json";
import legacyMaterials from "./surface-material-legacy.json";
import { MAX_SCENE_ENTITIES } from "./scene-transform";
import { MAX_BROWSER_MODEL_MATERIAL_SLOTS } from "./browser-modeling-materials";

declare const ORBSIE_SCOPED_PLAYBACK: boolean | undefined;

const scopedPlayback =
  typeof ORBSIE_SCOPED_PLAYBACK !== "undefined" && ORBSIE_SCOPED_PLAYBACK;
export type SurfaceMaterial = (typeof library.materials)[number];
export const surfaceMaterials: readonly SurfaceMaterial[] =
  typeof ORBSIE_SCOPED_PLAYBACK !== "undefined" && ORBSIE_SCOPED_PLAYBACK
    ? []
    : library.materials;

export const surfaceMaterialIdSchema = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const repeatMeters = z.number().finite().min(0.05).max(100);
const playbackMaterialSchema = z.strictObject({
  id: surfaceMaterialIdSchema,
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z
    .number()
    .int()
    .positive()
    .max(2 * 1024 * 1024),
  size: z
    .number()
    .int()
    .min(64)
    .max(512)
    .refine((size) => (size & (size - 1)) === 0),
  repeatMeters,
});
export type SurfacePlaybackMaterial = z.infer<typeof playbackMaterialSchema>;

const surfaceMaterialIndexSchema = z.strictObject({
  version: z.literal(1),
  materials: z
    .array(playbackMaterialSchema)
    .max(MAX_SCENE_ENTITIES * (1 + MAX_BROWSER_MODEL_MATERIAL_SLOTS)),
});
export type SurfaceMaterialIndex = z.infer<typeof surfaceMaterialIndexSchema>;

const legacyMaterialsById = new Map(
  legacyMaterials.map((material) => [material.id, material]),
);
let materialsById = scopedPlayback
  ? legacyMaterialsById
  : new Map<string, SurfacePlaybackMaterial>(
      surfaceMaterials.map((material) => [material.id, material]),
    );

export const surfaceAssignmentSchema = z.strictObject({
  id: surfaceMaterialIdSchema.refine(
    (id) => materialsById.has(id),
    "Unknown surface material.",
  ),
  repeatMeters: repeatMeters.optional(),
});

export type SurfaceAssignment = z.infer<typeof surfaceAssignmentSchema>;
export const surfaceSlotIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const surfaceSlotAssignmentSchema = z.strictObject({
  slot: surfaceSlotIdSchema,
  surface: surfaceAssignmentSchema,
});
export type SurfaceSlotAssignment = z.infer<typeof surfaceSlotAssignmentSchema>;
type SurfaceReference = {
  surface?: Pick<SurfaceAssignment, "id">;
  surfaceSlots?: readonly { surface: Pick<SurfaceAssignment, "id"> }[];
};

export function findSurfaceMaterial(
  id: string,
): SurfacePlaybackMaterial | undefined {
  return materialsById.get(id);
}

export function surfaceMaterialPath(
  material: Pick<SurfacePlaybackMaterial, "sha256">,
) {
  return `materials/${material.sha256}.pbr`;
}

const editorMaterialsByPath = new Map(
  surfaceMaterials.map((material) => [surfaceMaterialPath(material), material]),
);

export function findSurfaceMaterialByPath(
  path: string,
): SurfaceMaterial | undefined {
  return editorMaterialsByPath.get(path);
}

export function referencedSurfaceMaterialIds(
  entities: readonly SurfaceReference[],
) {
  return [
    ...new Set(
      entities.flatMap(({ surface, surfaceSlots }) => [
        ...(surface ? [surface.id] : []),
        ...(surfaceSlots?.map(({ surface }) => surface.id) ?? []),
      ]),
    ),
  ].sort();
}

export function referencedSurfaceMaterials(
  entities: readonly SurfaceReference[],
) {
  return referencedSurfaceMaterialIds(entities).map((id) => {
    const material = findSurfaceMaterial(id);
    if (!material) throw Error("A surface material is unavailable.");
    return material;
  });
}

export function makeSurfaceMaterialIndex(
  materials: readonly SurfacePlaybackMaterial[],
): SurfaceMaterialIndex | undefined {
  if (!materials.length) return undefined;
  return {
    version: 1,
    materials: materials.map(({ id, sha256, bytes, size, repeatMeters }) => ({
      id,
      sha256,
      bytes,
      size,
      repeatMeters,
    })),
  };
}

export function sameSurfaceMaterial(
  a: SurfacePlaybackMaterial,
  b: SurfacePlaybackMaterial,
) {
  return (
    a.id === b.id &&
    a.sha256 === b.sha256 &&
    a.bytes === b.bytes &&
    a.size === b.size &&
    a.repeatMeters === b.repeatMeters
  );
}

export function readWorldSurfaceMaterials(
  value: unknown,
  expectedIds: readonly string[],
): Map<string, SurfacePlaybackMaterial> {
  const expected = new Set(expectedIds);
  if (value === undefined) {
    // An editor tab opened during the pilot may request a newer runtime when
    // exporting. Existing pilot packages already contain these exact files.
    const legacy = new Map<string, SurfacePlaybackMaterial>();
    for (const id of expected) {
      const material = legacyMaterialsById.get(id);
      if (!material)
        throw Error("This world is missing its surface material index.");
      legacy.set(id, material);
    }
    return legacy;
  }
  const index = surfaceMaterialIndexSchema.safeParse(value);
  if (!index.success || index.data.materials.length !== expected.size)
    throw Error("This world's surface material index is invalid.");
  const byId = new Map<string, SurfacePlaybackMaterial>();
  const hashes = new Set<string>();
  for (const material of index.data.materials) {
    const legacy = legacyMaterialsById.get(material.id);
    if (
      !expected.has(material.id) ||
      byId.has(material.id) ||
      hashes.has(material.sha256) ||
      (legacy && !sameSurfaceMaterial(legacy, material))
    )
      throw Error(
        "This world's surface material index does not match its objects.",
      );
    hashes.add(material.sha256);
    byId.set(material.id, material);
  }
  return byId;
}

export function installWorldSurfaceMaterials(
  value: unknown,
  expectedIds: readonly string[],
) {
  const next = readWorldSurfaceMaterials(value, expectedIds);
  if (scopedPlayback) materialsById = next;
}

export function shortlistSurfaceMaterials(prompt: string, limit = 8) {
  if (limit <= 0) return [];
  const query = prompt.toLowerCase();
  const terms = new Set(query.match(/[a-z0-9]+/g) ?? []);
  const explicitIds = new Set(query.match(/[a-z0-9]+(?:-[a-z0-9]+)+/g) ?? []);
  const ranked = surfaceMaterials
    .map((material) => {
      const name = material.label.toLowerCase().split(/[\s-]+/);
      const tags = new Set(
        [material.family, ...material.tags].flatMap((tag) =>
          tag.toLowerCase().split(/[\s-]+/),
        ),
      );
      const score = [...terms].reduce(
        (total, term) =>
          total + (name.includes(term) ? 4 : tags.has(term) ? 2 : 0),
        explicitIds.has(material.id) ? 100 : 0,
      );
      return { material, score };
    })
    .sort((a, b) => b.score - a.score);
  const matches = ranked.filter(({ score }) => score > 0);
  const matchesPrompt = matches.length > 0;
  const top: typeof ranked = [];
  const seen = new Set<string>();
  for (const entry of matchesPrompt ? matches : ranked) {
    const { material } = entry;
    const pattern =
      "pattern" in material && typeof material.pattern === "string"
        ? material.pattern
        : material.id;
    const key = matchesPrompt ? pattern : material.family;
    if (seen.has(key)) continue;
    seen.add(key);
    top.push(entry);
    if (top.length === limit) break;
  }
  return top.map(
    ({ material: { id, label, family, repeatMeters, color } }) => ({
      id,
      label,
      family,
      repeatMeters,
      color,
    }),
  );
}
