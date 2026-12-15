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

// Scene derives every entity's identity whenever any entity changes; an
// entity whose recipe inputs are the same objects reuses its identity.
const recipeIdentities = new WeakMap<
  RecipeInputs,
  RecipeInputs & { readonly identity: string }
>();

/** Stable across project revisions and object key order; covers rendered inputs. */
export function formationRecipeIdentity(entity: RecipeInputs): string {
  const known = recipeIdentities.get(entity);
  if (
    known &&
    known.geometry === entity.geometry &&
    known.color === entity.color &&
    known.surface === entity.surface &&
    known.surfaceSlots === entity.surfaceSlots
  )
    return known.identity;
  const identity = canonicalRecipeIdentity(entity);
  recipeIdentities.set(entity, {
    geometry: entity.geometry,
    color: entity.color,
    surface: entity.surface,
    surfaceSlots: entity.surfaceSlots,
    identity,
  });
  if (!recipeShapes.has(identity)) {
    if (recipeShapes.size >= RECIPE_SHAPE_LIMIT)
      recipeShapes.delete(recipeShapes.keys().next().value!);
    recipeShapes.set(identity, canonicalShapeIdentity(entity));
  }
  return identity;
}

// The shape of each recipe identity seen, oldest first: a recipe's identity
// without its colours, so a recolor keeps the shape.
const RECIPE_SHAPE_LIMIT = 4096;
const recipeShapes = new Map<string, string>();

function canonicalShapeIdentity(entity: RecipeInputs): string {
  const geometry = entity.geometry && { ...entity.geometry, tint: undefined };
  return canonicalRecipeValue([
    geometry ?? null,
    entity.surface ?? null,
    entity.surfaceSlots ?? null,
  ]);
}

/**
 * The shape of a recipe identity from formationRecipeIdentity: what it draws
 * apart from its colour (the entity colour and the geometry tint). Undefined
 * for an identity not computed recently.
 */
export function formationRecipeShape(
  recipeIdentity: string | undefined,
): string | undefined {
  return recipeIdentity === undefined
    ? undefined
    : recipeShapes.get(recipeIdentity);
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
