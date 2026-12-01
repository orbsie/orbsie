import { z } from "zod";
import library from "./surface-material-library.json";

export type SurfaceMaterial = (typeof library.materials)[number];
export const surfaceMaterials: readonly SurfaceMaterial[] = library.materials;
const materialById = new Map(
  surfaceMaterials.map((material) => [material.id, material]),
);
const materialByPath = new Map(
  surfaceMaterials.map((material) => [surfaceMaterialPath(material), material]),
);

export const surfaceAssignmentSchema = z.strictObject({
  id: z
    .string()
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .refine((id) => materialById.has(id), "Unknown surface material."),
  repeatMeters: z.number().finite().min(0.05).max(100).optional(),
});

export type SurfaceAssignment = z.infer<typeof surfaceAssignmentSchema>;

export function findSurfaceMaterial(id: string): SurfaceMaterial | undefined {
  return materialById.get(id);
}

export function surfaceMaterialPath(material: Pick<SurfaceMaterial, "sha256">) {
  return `materials/${material.sha256}.pbr`;
}

export function findSurfaceMaterialByPath(path: string) {
  return materialByPath.get(path);
}

export function referencedSurfaceMaterials(
  entities: readonly { surface?: SurfaceAssignment }[],
) {
  const ids = new Set(
    entities.flatMap(({ surface }) => (surface ? [surface.id] : [])),
  );
  return [...ids].sort().map((id) => {
    const material = findSurfaceMaterial(id);
    if (!material) throw Error("A surface material is unavailable.");
    return material;
  });
}

export function shortlistSurfaceMaterials(prompt: string, limit = 8) {
  const terms = new Set(prompt.toLowerCase().match(/[a-z0-9]+/g) ?? []);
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
        0,
      );
      return { material, score };
    })
    .sort((a, b) => b.score - a.score);
  const top = ranked.filter(({ score }) => score > 0).slice(0, limit);
  if (top.length === 0) {
    const families = new Set<string>();
    for (const entry of ranked) {
      if (families.has(entry.material.family)) continue;
      families.add(entry.material.family);
      top.push(entry);
      if (top.length === limit) break;
    }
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
