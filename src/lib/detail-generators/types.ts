import type { z } from "zod";
import type { BrowserModelRecipe } from "../browser-modeling";
import type { DetailGeneratorParams } from "./schema";

export type DetailVec3 = [number, number, number];

/** Generator families. Each family lives in its own module under this folder. */
export type DetailFamily =
  "nature" | "characters" | "creatures" | "architecture" | "props";

/** Seeded, platform-independent random stream for one generator spec. */
export interface DetailRng {
  /** Uniform value in [0, 1). */
  next(): number;
  /** Uniform value in [min, max). */
  range(min: number, max: number): number;
  /** Uniform integer in [min, max]. */
  int(min: number, max: number): number;
  /** Symmetric jitter in [-amount, amount). */
  jitter(amount: number): number;
  pick<T>(items: readonly T[]): T;
  chance(probability: number): boolean;
}

/** Which palette entry recolors a slot when the spec supplies one. */
export type DetailSlotRole = "primary" | "secondary" | "accent" | "fixed";

/** One material slot of a generated recipe; its id is the material node id. */
export interface DetailSlot {
  readonly id: string;
  readonly color: string;
  readonly roughness: number;
  readonly metalness: number;
  readonly role: DetailSlotRole;
  /** Surface material applied when the spec asks for a textured finish. */
  readonly surface?: string;
}

/** A named attachment point in final model space (meters, base at y = 0). */
export interface DetailAnchor {
  readonly name: string;
  readonly position: DetailVec3;
}

/** Build statistics, checked against the browser-manifold caps. */
export interface DetailRecipeStats {
  readonly nodes: number;
  readonly leaves: number;
  readonly slots: number;
  readonly depth: number;
  readonly maxComposeInputs: number;
  readonly maxCopies: number;
}

export interface DetailBuildResult {
  readonly recipe: BrowserModelRecipe;
  readonly anchors: readonly DetailAnchor[];
  readonly slots: readonly DetailSlot[];
  readonly stats: DetailRecipeStats;
}

/** Inputs a generator receives after its params were validated. */
export interface DetailBuildInput<Params> {
  readonly size: DetailVec3;
  readonly params: Params;
}

/**
 * A versioned, deterministic, developer-written generator. The same id,
 * version, seed, size and params always build the same recipe, so a spec is
 * baked once and saved worlds keep their geometry when a newer version ships.
 */
export interface Generator<
  Params extends DetailGeneratorParams = DetailGeneratorParams,
> {
  readonly id: string;
  readonly version: number;
  readonly family: DetailFamily;
  /** One short catalogue phrase: what it makes and its main options. */
  readonly summary: string;
  readonly styles: readonly string[];
  /** Inclusive size bounds in meters, as [width, height, depth]. */
  readonly sizeRange: { readonly min: DetailVec3; readonly max: DetailVec3 };
  readonly defaultSize: DetailVec3;
  /** Precise validation of the shared params for this generator. */
  readonly paramSchema: z.ZodType<Params, unknown>;
  build(input: DetailBuildInput<Params>, rng: DetailRng): DetailBuildResult;
}
