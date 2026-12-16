import { createHash } from "node:crypto";
import type { BrowserModelRecipe } from "../browser-modeling";
import type { ModelCommand } from "../protocol";
import { detailGeneratorById } from "./registry";
import { createDetailRng } from "./rng";
import {
  detailGeometrySchema,
  detailParamsSchema,
  type DetailGeneratorParams,
  type DetailGeneratorProvenance,
  type DetailGeometry,
} from "./schema";
import type { DetailBuildResult, Generator } from "./types";

/** Sorted-key JSON, so equal specs and recipes always compare equal. */
export function canonicalDetailJson(value: unknown): string {
  if (Array.isArray(value))
    return `[${value.map((item) => canonicalDetailJson(item)).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalDetailJson((value as Record<string, unknown>)[key])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value);
}

export class DetailSpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DetailSpecError";
  }
}

export interface DetailExpansion {
  readonly generator: Generator;
  readonly provenance: DetailGeneratorProvenance;
  readonly build: DetailBuildResult;
}

const CACHE_LIMIT = 192;
const cache = new Map<string, DetailExpansion>();

function issueText(error: {
  issues: readonly { path: PropertyKey[]; message: string }[];
}) {
  return error.issues
    .slice(0, 3)
    .map(({ path, message }) =>
      path.length ? `${path.map(String).join(".")}: ${message}` : message,
    )
    .join("; ");
}

function resolve(spec: DetailGeometry): {
  generator: Generator;
  params: DetailGeneratorParams;
} {
  const generator = detailGeneratorById(spec.generator);
  if (!generator)
    throw new DetailSpecError(
      `Unknown detail generator ${spec.generator}. Use one listed in the generator catalogue.`,
    );
  const parsed = generator.paramSchema.safeParse(spec.params ?? {});
  if (!parsed.success)
    throw new DetailSpecError(
      `Detail generator ${generator.id} rejected its params: ${issueText(parsed.error)}.`,
    );
  // A generator never widens the shared params shape.
  const params = detailParamsSchema.parse(parsed.data);
  const { min, max } = generator.sizeRange;
  spec.size.forEach((value, axis) => {
    if (value < min[axis] || value > max[axis])
      throw new DetailSpecError(
        `Detail generator ${generator.id} needs size within [${min.join(", ")}] to [${max.join(", ")}] meters.`,
      );
  });
  return { generator, params };
}

/** SHA-256 of a recipe's canonical JSON, recorded in generator provenance. */
export function detailRecipeHash(recipe: BrowserModelRecipe) {
  return createHash("sha256").update(canonicalDetailJson(recipe)).digest("hex");
}

/** Stable identity of a generator spec: id, version, seed, size and params. */
export function detailSpecHash(
  generator: Pick<Generator, "id" | "version">,
  spec: Pick<DetailGeometry, "seed" | "size">,
  params: DetailGeneratorParams,
) {
  return createHash("sha256")
    .update(
      canonicalDetailJson({
        id: generator.id,
        version: generator.version,
        seed: spec.seed,
        size: spec.size,
        params,
      }),
    )
    .digest("hex");
}

/**
 * Build the recipe for a generator spec. Identical specs return identical
 * recipes; results are cached by spec hash and cloned for each caller.
 */
export function expandDetailSpec(input: unknown): DetailExpansion {
  const checked = detailGeometrySchema.safeParse(input);
  if (!checked.success)
    throw new DetailSpecError(
      `The detail geometry is invalid: ${issueText(checked.error)}.`,
    );
  const spec = checked.data;
  const { generator, params } = resolve(spec);
  const specHash = detailSpecHash(generator, spec, params);
  let expansion = cache.get(specHash);
  if (expansion) {
    cache.delete(specHash);
  } else {
    const build = generator.build(
      { size: spec.size, params },
      createDetailRng(generator.id, generator.version, spec.seed),
    );
    expansion = {
      generator,
      build,
      provenance: {
        generator: {
          id: generator.id,
          version: generator.version,
          seed: spec.seed,
          size: [...spec.size],
          params,
        },
        specHash,
        recipeHash: detailRecipeHash(build.recipe),
      },
    };
    if (cache.size >= CACHE_LIMIT)
      cache.delete(cache.keys().next().value as string);
  }
  cache.set(specHash, expansion);
  // Callers may mutate recipes; the cache keeps its own copy.
  return {
    generator: expansion.generator,
    provenance: structuredClone(expansion.provenance),
    build: structuredClone(expansion.build),
  };
}

type DetailSetGeometry = {
  type: "set_geometry";
  id: string;
  geometry: DetailGeometry;
};

const MAX_TEXTURED_SLOTS = 2;

/**
 * Expand one `set_geometry` command whose geometry is a detail generator
 * spec into a generated browser-manifold recipe, plus at most two named
 * surface assignments when the spec asks for a textured finish.
 */
export function expandDetailCommand(
  command: DetailSetGeometry | Record<string, unknown>,
  options: { surfaceSlotEditing: boolean },
): ModelCommand[] {
  const { type, id, geometry, ...rest } = command as DetailSetGeometry;
  if (type !== "set_geometry" || typeof id !== "string")
    throw new DetailSpecError("A detail geometry belongs in set_geometry.");
  if (Object.keys(rest).length)
    throw new DetailSpecError(
      `set_geometry with a detail generator does not accept ${Object.keys(rest).join(", ")}.`,
    );
  const { build, provenance } = expandDetailSpec(geometry);
  const commands: ModelCommand[] = [
    {
      type: "set_geometry",
      id,
      geometry: {
        kind: "generated",
        collision: geometry.collision ?? "none",
        detail: "refined",
        job: {
          backend: "browser-manifold",
          recipe: build.recipe,
          authoring: provenance,
        },
      },
    } as ModelCommand,
  ];
  if (
    provenance.generator.params.finish === "textured" &&
    options.surfaceSlotEditing
  )
    for (const slot of build.slots
      .filter(({ surface }) => surface)
      .slice(0, MAX_TEXTURED_SLOTS))
      commands.push({
        type: "set_surface",
        id,
        slot: slot.id,
        surface: { id: slot.surface! },
      } as ModelCommand);
  return commands;
}

/**
 * The compact spec for a stored recipe, or undefined when the recipe is not
 * exactly what its recorded generator spec built. Snapshots call this for
 * every generator object, so it never rebuilds the recipe: the spec must
 * hash to its recorded specHash, at the generator's current version, and the
 * stored recipe must hash to the recipeHash recorded at expansion.
 */
export function compactDetailGeometry(
  recipe: BrowserModelRecipe,
  provenance: DetailGeneratorProvenance,
): DetailGeometry | undefined {
  const { id, version, seed, size, params } = provenance.generator;
  const generator = detailGeneratorById(id);
  if (!generator || generator.version !== version) return undefined;
  const spec: DetailGeometry = {
    kind: "detail",
    generator: id,
    seed,
    size,
    ...(Object.keys(params).length ? { params } : {}),
  };
  try {
    const checked = detailGeometrySchema.parse(spec);
    if (
      detailSpecHash(generator, checked, resolve(checked).params) !==
      provenance.specHash
    )
      return undefined;
  } catch {
    return undefined;
  }
  if (detailRecipeHash(recipe) !== provenance.recipeHash) return undefined;
  return spec;
}
