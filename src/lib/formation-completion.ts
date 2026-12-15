import type { Entity } from "./protocol";

export type FormationCompletionRecords = Map<string, Map<string, string>>;

function canonicalRecipeValue(value: unknown): string {
  if (Array.isArray(value))
    return `[${value.map(canonicalRecipeValue).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map(
        (key) => `${JSON.stringify(key)}:${canonicalRecipeValue(record[key])}`,
      )
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

type RecipeInputs = Pick<
  Entity,
  "geometry" | "color" | "surface" | "surfaceSlots"
>;

type RecipeEntry = RecipeInputs & {
  readonly identity: string;
  /** The recipe's shape (formationRecipeShape), once asked for. */
  shape?: string;
};

// Scene derives every entity's identity whenever any entity changes; an
// entity whose recipe inputs are the same objects reuses its identity. Each
// entry lives only as long as its entity object.
const recipeEntries = new WeakMap<RecipeInputs, RecipeEntry>();

function recipeEntry(entity: RecipeInputs): RecipeEntry {
  const known = recipeEntries.get(entity);
  if (
    known &&
    known.geometry === entity.geometry &&
    known.color === entity.color &&
    known.surface === entity.surface &&
    known.surfaceSlots === entity.surfaceSlots
  )
    return known;
  const entry: RecipeEntry = {
    geometry: entity.geometry,
    color: entity.color,
    surface: entity.surface,
    surfaceSlots: entity.surfaceSlots,
    identity: canonicalRecipeIdentity(entity),
  };
  recipeEntries.set(entity, entry);
  return entry;
}

/** Stable across project revisions and object key order; covers rendered inputs. */
export function formationRecipeIdentity(entity: RecipeInputs): string {
  return recipeEntry(entity).identity;
}

/**
 * A short hash of a string (cyrb53: 53 bits), with its length. Equal
 * strings hash equally; two different shapes collide with a probability
 * near 2^-53 per pair.
 */
function shortHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `${text.length.toString(36)}:${hash.toString(36)}`;
}

/**
 * The shape an entity's recipe draws apart from its colour (the entity
 * colour and the geometry tint): equal for two recipes that differ only in
 * colour. A short hash, kept with the entity object's identity.
 */
export function formationRecipeShape(entity: RecipeInputs): string {
  const entry = recipeEntry(entity);
  entry.shape ??= shortHash(
    canonicalRecipeValue([
      entity.geometry ? { ...entity.geometry, tint: undefined } : null,
      entity.surface ?? null,
      entity.surfaceSlots ?? null,
    ]),
  );
  return entry.shape;
}

/** A recipe identity and the shape it draws (formationRecipeShape). */
export type FormationRecipeShape = {
  readonly recipeIdentity: string;
  readonly shape: string;
};

/**
 * The shape an entity has completed, while its current recipe still draws
 * it. Completion records keep the recipe identity that completed, which is
 * either the entity's current recipe or the one it had when Scene last
 * committed (`committed`); a shape completed before that is `carried` from
 * one colour change to the next. Undefined once the shape itself changes.
 */
export function completedFormationShape(
  completedRecipeIdentity: string | undefined,
  current: FormationRecipeShape,
  committed: FormationRecipeShape | undefined,
  carried: string | undefined,
): string | undefined {
  const shape =
    completedRecipeIdentity === current.recipeIdentity
      ? current.shape
      : completedRecipeIdentity !== undefined &&
          completedRecipeIdentity === committed?.recipeIdentity
        ? committed.shape
        : carried;
  return shape === current.shape ? shape : undefined;
}

function canonicalRecipeIdentity(entity: RecipeInputs): string {
  return canonicalRecipeValue(
    entity.surfaceSlots
      ? [
          entity.geometry ?? null,
          entity.color,
          entity.surface ?? null,
          entity.surfaceSlots,
        ]
      : entity.surface
        ? [entity.geometry ?? null, entity.color, entity.surface]
        : [entity.geometry ?? null, entity.color],
  );
}

export function formationResourceMatchesRecipe(
  resourceRecipeIdentity: string | undefined,
  recipeIdentity: string,
): boolean {
  return resourceRecipeIdentity === recipeIdentity;
}

/**
 * Whether a formation shows its finished shape: a ready entity whose shape on
 * screen is the one its recipe asks for. A ready entity whose shape is still
 * being prepared (queued behind other formations, or loading) keeps the seed
 * look until that shape commits. A shape that failed to load settles as it is.
 */
export function formationShapeSettled(
  stage: string | undefined,
  resourceMatchesRecipe: boolean,
  failedAsset: boolean,
): boolean {
  return stage === "ready" && (resourceMatchesRecipe || failedAsset);
}

export function formationCanHydrateComplete(
  records: ReadonlyMap<string, ReadonlyMap<string, string>>,
  projectId: string,
  entityId: string,
  recipeIdentity: string,
  resourceRecipeIdentity: string | undefined,
  stage: Entity["stage"],
  pending: boolean,
  failed: boolean,
): boolean {
  return (
    stage === "ready" &&
    formationResourceMatchesRecipe(resourceRecipeIdentity, recipeIdentity) &&
    !pending &&
    !failed &&
    records.get(projectId)?.get(entityId) === recipeIdentity
  );
}

export function markFormationComplete(
  records: FormationCompletionRecords,
  projectId: string,
  entityId: string,
  recipeIdentity: string,
  resourceRecipeIdentity: string | undefined,
  stage: Entity["stage"],
  pending: boolean,
  failed: boolean,
  progress: number,
): boolean {
  if (
    stage !== "ready" ||
    !formationResourceMatchesRecipe(resourceRecipeIdentity, recipeIdentity) ||
    pending ||
    failed ||
    !Number.isFinite(progress) ||
    progress < 1
  )
    return false;
  let projectRecords = records.get(projectId);
  if (!projectRecords) {
    projectRecords = new Map();
    records.set(projectId, projectRecords);
  }
  if (projectRecords.get(entityId) === recipeIdentity) return true;
  projectRecords.set(entityId, recipeIdentity);
  return true;
}

export function reconcileFormationCompletionRecords(
  records: FormationCompletionRecords,
  projectId: string,
  recipeByEntity: ReadonlyMap<string, string>,
): void {
  for (const id of records.keys()) if (id !== projectId) records.delete(id);
  let projectRecords = records.get(projectId);
  if (!projectRecords) {
    projectRecords = new Map();
    records.set(projectId, projectRecords);
  }
  for (const [entityId, recipeIdentity] of projectRecords)
    if (recipeByEntity.get(entityId) !== recipeIdentity)
      projectRecords.delete(entityId);
}
