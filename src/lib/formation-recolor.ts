import {
  formationPointBudget,
  formationWorldArea,
} from "./formation-particles";
import {
  cachedProceduralGeometrySource,
  proceduralRecipeKey,
  type ProceduralGeometrySource,
} from "./procedural-geometry-cache";
import type { Entity } from "./protocol";

/**
 * The shared procedural build an unmapped procedural shape on screen was
 * instantiated from, and the particle budget it sampled. The build is held
 * weakly: a shape on screen never keeps a build the cache has dropped.
 */
export type FormationRecolorBuild = {
  readonly source: WeakRef<ProceduralGeometrySource>;
  readonly maxPoints: number;
};

/** What a formation shows now, as far as a recolor in place cares. */
export type FormationRecolorDisplayed = {
  /** Set only for an unmapped procedural instance. */
  readonly procedural?: FormationRecolorBuild;
  readonly disposed: boolean;
};

/** The recipe a formation is asked to show next. */
export type FormationRecolorTarget = {
  readonly geometry: Entity["geometry"];
  readonly scale: Entity["scale"];
  /** Whether it draws surface maps, or waits for them to load. */
  readonly surfaced: boolean;
};

/**
 * The build to recolor a formation's displayed shape from, in place, so it
 * shows `next`; undefined when `next` must be prepared as a new shape.
 *
 * That needs a live, unmapped procedural instance on screen, and a
 * procedural recipe (not a model) without surface maps whose shape is that
 * build's (its procedural key; only colours differ). The cache must still
 * hold that exact build, whose template and particle sample made the
 * instance, and the entity's size must still give the sampled budget.
 */
export function formationRecolorSource(
  displayed: FormationRecolorDisplayed,
  next: FormationRecolorTarget,
  cached: (
    key: string,
  ) => ProceduralGeometrySource | undefined = cachedProceduralGeometrySource,
): ProceduralGeometrySource | undefined {
  const build = displayed.procedural;
  const recipe = next.geometry;
  if (
    !build ||
    displayed.disposed ||
    next.surfaced ||
    recipe?.kind === "asset" ||
    recipe?.kind === "generated"
  )
    return undefined;
  const source = build.source.deref();
  if (
    !source ||
    proceduralRecipeKey(recipe) !== source.key ||
    cached(source.key) !== source ||
    formationPointBudget(formationWorldArea(source.area, next.scale)) !==
      build.maxPoints
  )
    return undefined;
  return source;
}
