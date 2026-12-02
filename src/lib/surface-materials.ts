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

const surfaceProjectionSchema = z.enum(["box", "xy", "xz", "yz"]);
export type SurfaceProjection = z.infer<typeof surfaceProjectionSchema>;

const uvScale = z.number().min(0.05).max(20);
const uvOffset = z.number().min(-10).max(10);
const surfaceUvTransformSchema = z.strictObject({
  scale: z.tuple([uvScale, uvScale]).optional(),
  rotationDegrees: z.number().min(-180).max(180).optional(),
  offset: z.tuple([uvOffset, uvOffset]).optional(),
});
export type SurfaceUvTransform = z.infer<typeof surfaceUvTransformSchema>;

const atlasCoordinate = z.number().min(0).max(1);
export const surfaceAtlasRegionSchema = z
  .strictObject({
    u0: atlasCoordinate,
    v0: atlasCoordinate,
    u1: atlasCoordinate,
    v1: atlasCoordinate,
  })
  .refine(
    // Leave room for a full texel even on a 64px map with unaligned bounds.
    ({ u0, v0, u1, v1 }) => u1 - u0 >= 1 / 32 && v1 - v0 >= 1 / 32,
    "An atlas region must span at least 1/32 along each axis.",
  );
export type SurfaceAtlasRegion = z.infer<typeof surfaceAtlasRegionSchema>;

export const layoutSurfaceAssignmentSchema = z.strictObject({
  id: surfaceMaterialIdSchema.refine(
    (id) => materialsById.has(id),
    "Unknown surface material.",
  ),
  // One texture repeat per this distance in mesh-local meters. Entity and
  // parent transforms carry the texture with the mesh.
  repeatMeters: repeatMeters.optional(),
  // Box uses each triangle's dominant plane. Named planes map their two
  // positive axes to U and V from the local origin, regardless of winding.
  projection: surfaceProjectionSchema.optional(),
});

export const surfaceAssignmentSchema = layoutSurfaceAssignmentSchema.extend({
  uvTransform: surfaceUvTransformSchema.optional(),
});
export type SurfaceAssignment = z.infer<typeof surfaceAssignmentSchema>;
export const namedSurfaceAssignmentSchema = surfaceAssignmentSchema
  .extend({ atlas: surfaceAtlasRegionSchema.optional() })
  .refine(
    ({ atlas, projection }) =>
      !atlas || (projection !== undefined && projection !== "box"),
    { path: ["projection"], message: "An atlas region needs a named plane." },
  );
export type NamedSurfaceAssignment = z.infer<
  typeof namedSurfaceAssignmentSchema
>;
export const surfaceSlotIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const surfaceSlotAssignmentSchema = z.strictObject({
  slot: surfaceSlotIdSchema,
  surface: namedSurfaceAssignmentSchema,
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

// Neutral starting points for named substances that don't specify a catalog
// design. Keep generic object names and color words out of this index.
const generalFinishes = {
  "white-oak-grain": ["wood", "wooden", "timber", "oak", "hardwood"],
  "dark-walnut-planks": ["walnut"],
  "charred-cedar-cladding": ["charred wood", "charred cedar"],
  "silvered-bark": ["bark"],
  "cast-iron-skin": ["iron", "cast iron", "wrought iron"],
  "brushed-nickel-sheet": [
    "metal",
    "metallic",
    "steel",
    "stainless steel",
    "brushed steel",
    "nickel",
    "brushed metal",
  ],
  "spun-aluminum": ["aluminum", "aluminium"],
  "satin-brass": ["brass"],
  "hammered-copper": ["copper", "hammered copper"],
  "oxidized-bronze": ["bronze"],
  "split-slate": ["stone", "slate"],
  "honed-basalt-blocks": ["basalt"],
  "banded-canyon-sandstone": ["sandstone"],
  "ivory-marble-gray-veins": ["marble"],
  "pink-granite-spall": ["granite"],
  "saltwashed-coursed-brick": ["brick", "bricks", "brickwork"],
  "smooth-concrete-screed": ["concrete", "cement"],
  "asphalt-with-aggregate": ["asphalt"],
  "unglazed-wheel-thrown-clay": [
    "clay",
    "unglazed clay",
    "terracotta",
    "terra cotta",
  ],
  "natural-linen": ["linen"],
  "indigo-denim": ["denim"],
  "unbleached-burlap": ["burlap", "hessian"],
  "natural-vegetable-leather": ["leather"],
  "graphite-rubber": ["rubber"],
  "packed-earth": ["dirt", "packed dirt", "soil"],
  "raked-shell-sand": ["sand", "sandy"],
  "crusted-snow": ["snow", "snowy"],
  "blue-glacial-ice": ["ice", "glacial ice"],
} satisfies Record<string, readonly string[]>;

export function surfaceWords(text: string) {
  return (
    text
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? []
  );
}

type SurfaceFinish = { material: SurfaceMaterial; exact: boolean };
type SurfaceFinishMention = SurfaceFinish & { start: number; end: number };
let finishIndex:
  { byPhrase: Map<string, SurfaceFinish>; maxWords: number } | undefined;

function indexFinishes() {
  const byPhrase = new Map<string, SurfaceFinish>();
  let maxWords = 0;
  function add(name: string, material: SurfaceMaterial, exact: boolean) {
    const words = surfaceWords(name);
    const phrase = words.join(" ");
    maxWords = Math.max(maxWords, words.length);
    if (!byPhrase.has(phrase)) byPhrase.set(phrase, { material, exact });
  }
  for (const material of surfaceMaterials) {
    add(material.id, material, true);
    add(material.label, material, true);
  }
  for (const [id, aliases] of Object.entries(generalFinishes)) {
    const material = byPhrase.get(surfaceWords(id).join(" "))?.material;
    if (material) for (const alias of aliases) add(alias, material, false);
  }
  return { byPhrase, maxWords };
}

export function surfaceFinishMentions(
  words: readonly string[],
): SurfaceFinishMention[] {
  const { byPhrase, maxWords } = (finishIndex ??= indexFinishes());
  const matches: SurfaceFinishMention[] = [];
  for (let start = 0; start < words.length; start++) {
    for (
      let end = Math.min(start + maxWords, words.length);
      end > start;
      end--
    ) {
      const finish = byPhrase.get(words.slice(start, end).join(" "));
      if (!finish) continue;
      matches.push({ ...finish, start, end });
      start = end - 1;
      break;
    }
  }
  return matches;
}

type SelectedSurface = {
  surface?: SurfaceAssignment;
  surfaceSlots?: readonly SurfaceSlotAssignment[];
};

// A finish adjective or color can match an unrelated catalog design, e.g.
// "polished" matches terrazzo even when the selected object is copper.
const genericFinishWord =
  /^(?:aged|black|blue|brushed|clean|coarse|dark|fine|glossy?|gold|gray|green|grey|light|matte|natural|orange|panel|pale|pink|polish(?:ed|ing)?|purple|red|rough(?:er)?|satin|shiny|silver|smooth(?:er)?|soft|warm|weathered|white|yellow)$/;

export function shortlistSurfaceMaterials(
  prompt: string,
  limit = 8,
  selected?: SelectedSurface,
) {
  if (limit <= 0) return [];
  const query = prompt.toLowerCase();
  const words = surfaceWords(prompt);
  const terms = new Set(words);
  const explicitIds = new Set(query.match(/[a-z0-9]+(?:-[a-z0-9]+)+/g) ?? []);
  const currentIds = new Set([
    selected?.surface?.id,
    ...(selected?.surfaceSlots?.map(({ surface }) => surface.id) ?? []),
  ]);
  const currentMaterials = [...currentIds].flatMap((id) => {
    const material = id && surfaceMaterials.find((entry) => entry.id === id);
    return material ? [material] : [];
  });
  const substanceTerms = currentMaterials.length
    ? [...terms].filter((term) => !genericFinishWord.test(term))
    : [];
  const mentions = surfaceFinishMentions(words);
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
      const namesSubstance = substanceTerms.some(
        (term) =>
          term === material.family || (name.includes(term) && tags.has(term)),
      );
      return { material, score, namesSubstance };
    })
    .sort((a, b) => b.score - a.score);
  const matches = ranked.filter(({ score }) => score > 0);
  const useSelection =
    currentMaterials.length > 0 &&
    !mentions.length &&
    !matches.some(
      ({ material, namesSubstance }) =>
        namesSubstance || explicitIds.has(material.id),
    );
  const top: SurfaceMaterial[] = [];
  const seen = new Set<string>();
  function add(material: SurfaceMaterial, exact = false) {
    if (top.length >= limit) return;
    const pattern =
      "pattern" in material && typeof material.pattern === "string"
        ? material.pattern
        : material.id;
    const key = useSelection || matches.length ? pattern : material.family;
    if (top.some(({ id }) => id === material.id) || (!exact && seen.has(key)))
      return;
    seen.add(key);
    top.push(material);
  }
  if (useSelection) {
    for (const material of currentMaterials) add(material, true);
    const families = new Set(currentMaterials.map(({ family }) => family));
    const currentTags = new Set(currentMaterials.flatMap(({ tags }) => tags));
    const options = ranked
      .filter(({ material }) => families.has(material.family))
      .map(({ material, score }) => ({
        material,
        score:
          score + material.tags.filter((tag) => currentTags.has(tag)).length,
      }))
      .sort((a, b) => b.score - a.score);
    for (const { material } of options) add(material);
  } else {
    for (const { material, exact } of mentions) if (exact) add(material, true);
    for (const { material } of mentions) add(material);
    for (const { material } of matches.length ? matches : ranked) add(material);
  }
  return top.map(({ id, label, family, repeatMeters, color }) => ({
    id,
    label,
    family,
    repeatMeters,
    color,
  }));
}
