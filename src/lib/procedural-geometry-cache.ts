import * as THREE from "three";
import { formationRecipeIdentity } from "./formation-completion";
import { formationParticles } from "./formation-particles";
import type { FormationPreparationStep } from "./formation-preparation";
import { entityGeometry, type ProceduralColorSlot } from "./geometry";
import { cloneOwnedGeometry } from "./owned-geometry";
import type { Entity } from "./protocol";

/**
 * Procedural meshes depend only on their recipe, apart from per-part colors.
 * Build each distinct recipe once, keep the result immutable, and give every
 * entity an owned copy with its own colors. Formation and particle
 * preparation share one build instead of rebuilding per command. Navigation
 * bounds never build a mesh (see proceduralRecipeBounds), so only drawn
 * objects fill this cache and server code never touches it.
 */
export interface ProceduralGeometrySource {
  readonly key: string;
  /** Immutable template; never render or mutate it. */
  readonly geometry: THREE.BufferGeometry;
  readonly slots: readonly ProceduralColorSlot[];
  /** Total local triangle area, for callers that size particles by area. */
  readonly area: number;
  /** Cached bytes, including the particle sample once it exists. */
  readonly bytes: number;
}

interface ParticleSample {
  /** Immutable particle template; `color` holds slot indices, not colors. */
  readonly particles: THREE.BufferGeometry;
  readonly slots: Uint16Array;
}

interface CachedSource extends ProceduralGeometrySource {
  bytes: number;
  // Sampled on first Formation use per point budget.
  particles?: Map<number | undefined, ParticleSample>;
}

export type ProceduralRecipe = Entity["geometry"] | undefined;

export const PROCEDURAL_GEOMETRY_CACHE_MAX_ENTRIES = 64;
export const PROCEDURAL_GEOMETRY_CACHE_MAX_BYTES = 24 * 1024 * 1024;

const REFERENCE_COLOR = "#ffffff";
const sources = new Map<string, CachedSource>();
const keysByRecipe = new WeakMap<object, string>();
let cachedBytes = 0;

/** The colors an instance applies on top of the shared, color-free build. */
export interface ProceduralAppearance {
  readonly color: string;
  readonly tint?: string;
}

function shapeRecipe(recipe: ProceduralRecipe) {
  // entityGeometry draws the shared placeholder for catalog and generated
  // recipes whose model is unavailable; key them as that placeholder. A tint
  // only recolors vertices, so recolors share one build.
  if (!recipe || recipe.kind === "asset" || recipe.kind === "generated")
    return undefined;
  if (recipe.tint === undefined) return recipe;
  const { tint: _tint, ...shape } = recipe;
  return shape as typeof recipe;
}

/** The appearance an entity's recipe and color produce. */
export function proceduralAppearance(
  recipe: ProceduralRecipe,
  color: string,
): ProceduralAppearance {
  const tint =
    recipe && recipe.kind !== "asset" && recipe.kind !== "generated"
      ? recipe.tint
      : undefined;
  return tint === undefined ? { color } : { color, tint };
}

/** Geometry-only recipe identity: color and tint are applied per instance. */
export function proceduralRecipeKey(recipe: ProceduralRecipe): string {
  if (!recipe) return "placeholder";
  const known = keysByRecipe.get(recipe);
  if (known) return known;
  const shape = shapeRecipe(recipe);
  const key = shape
    ? formationRecipeIdentity({ geometry: shape, color: "" })
    : "placeholder";
  keysByRecipe.set(recipe, key);
  return key;
}

function attributeBytes(geometry: THREE.BufferGeometry): number {
  let bytes = geometry.index?.array.byteLength ?? 0;
  for (const attribute of Object.values(geometry.attributes))
    bytes += (attribute.array as ArrayLike<number> & ArrayBufferView)
      .byteLength;
  return bytes;
}

function triangleArea(position: THREE.BufferAttribute): number {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let area = 0;
  for (let index = 0; index + 2 < position.count; index += 3) {
    a.fromBufferAttribute(position, index);
    b.fromBufferAttribute(position, index + 1).sub(a);
    c.fromBufferAttribute(position, index + 2).sub(a);
    area += b.cross(c).length() / 2;
  }
  return Number.isFinite(area) ? area : 0;
}

/**
 * Sample particles once per shape. Every procedural part is a run of
 * same-colored vertices, so a sampled point's color is its part's color.
 * Encode the part index as the color, then resolve indices per instance.
 */
function sampleParticleSlots(
  geometry: THREE.BufferGeometry,
  slots: readonly ProceduralColorSlot[],
  maxPoints: number | undefined,
) {
  const position = geometry.getAttribute("position");
  const encoded = new Float32Array(position.count * 3);
  slots.forEach(({ start, count }, slot) => {
    for (let vertex = start; vertex < start + count; vertex++)
      encoded[vertex * 3] = slot;
  });
  const sampling = new THREE.BufferGeometry();
  sampling.setAttribute("position", position);
  sampling.setAttribute("color", new THREE.BufferAttribute(encoded, 3));
  const particles = formationParticles(sampling, maxPoints);
  const slotColors = particles.getAttribute("color");
  const particleSlots = new Uint16Array(slotColors?.count ?? 0);
  const lastSlot = Math.max(0, slots.length - 1);
  for (let point = 0; point < particleSlots.length; point++) {
    const slot = Math.round(slotColors.getX(point));
    particleSlots[point] = Number.isFinite(slot)
      ? Math.min(lastSlot, Math.max(0, slot))
      : 0;
  }
  return { particles, slots: particleSlots };
}

function buildSource(key: string, recipe: ProceduralRecipe) {
  const slots: ProceduralColorSlot[] = [];
  const geometry = entityGeometry(
    { geometry: shapeRecipe(recipe), color: REFERENCE_COLOR } as Entity,
    undefined,
    slots,
  );
  const area = triangleArea(
    geometry.getAttribute("position") as THREE.BufferAttribute,
  );
  return {
    key,
    geometry,
    slots,
    area,
    bytes: attributeBytes(geometry),
  } satisfies CachedSource;
}

function disposeSource(source: CachedSource) {
  source.geometry.dispose();
  for (const sample of source.particles?.values() ?? [])
    sample.particles.dispose();
}

function evictOlderThan(newest: string) {
  for (const [key, source] of sources) {
    if (
      key === newest ||
      (sources.size <= PROCEDURAL_GEOMETRY_CACHE_MAX_ENTRIES &&
        cachedBytes <= PROCEDURAL_GEOMETRY_CACHE_MAX_BYTES)
    )
      return;
    // Instances own their copies, so dropping a template never affects
    // anything already displayed.
    sources.delete(key);
    cachedBytes -= source.bytes;
    disposeSource(source);
  }
}

/** Return the shared immutable build for a procedural or placeholder recipe. */
export function proceduralGeometrySource(
  recipe: ProceduralRecipe,
): ProceduralGeometrySource {
  const key = proceduralRecipeKey(recipe);
  const cached = sources.get(key);
  if (cached) {
    sources.delete(key);
    sources.set(key, cached);
    return cached;
  }
  const source = buildSource(key, recipe);
  sources.set(key, source);
  cachedBytes += source.bytes;
  // The newest entry stays even if it alone exceeds the byte budget; the
  // caller is about to use it.
  evictOlderThan(key);
  return source;
}

/**
 * The cached build for a key, refreshed as recently used, or undefined once
 * the cache has dropped it. Never builds one.
 */
export function cachedProceduralGeometrySource(
  key: string,
): ProceduralGeometrySource | undefined {
  const cached = sources.get(key);
  if (cached) {
    sources.delete(key);
    sources.set(key, cached);
  }
  return cached;
}

/**
 * Linear vertex colors per slot, matching entityGeometry's own colors: a
 * slot's shade scales whatever color it takes, so a recolor or tint keeps
 * every tone of a multi-tone part in proportion.
 */
function slotPalette(
  source: ProceduralGeometrySource,
  { color, tint }: ProceduralAppearance,
) {
  const shared = new Map<string, THREE.Color>();
  return source.slots.map(({ color: fixed, shade = 1 }) => {
    const hex = tint ?? fixed ?? color;
    const key = shade === 1 ? hex : `${hex}*${shade}`;
    let value = shared.get(key);
    if (!value) {
      value = new THREE.Color(hex);
      if (shade !== 1) value.multiplyScalar(shade);
      shared.set(key, value);
    }
    return value;
  });
}

/** Writes one color over `count` vertices from `start`. */
function fillVertexColor(
  target: Float32Array,
  start: number,
  count: number,
  value: THREE.Color,
) {
  const begin = start * 3;
  const length = count * 3;
  if (count < 16) {
    for (let index = begin; index < begin + length; index += 3) {
      target[index] = value.r;
      target[index + 1] = value.g;
      target[index + 2] = value.b;
    }
    return;
  }
  // A large part: write one vertex, then double the written run with native
  // copies of those same values.
  target[begin] = value.r;
  target[begin + 1] = value.g;
  target[begin + 2] = value.b;
  for (let filled = 3; filled < length; filled *= 2)
    target.copyWithin(
      begin + filled,
      begin,
      begin + Math.min(filled, length - filled),
    );
}

/** Colors a copy of the template's vertex colors for one appearance. */
function colorVertices(
  target: Float32Array,
  source: ProceduralGeometrySource,
  appearance: ProceduralAppearance,
) {
  const palette = slotPalette(source, appearance);
  source.slots.forEach(({ start, count, color: fixed }, slot) => {
    // The template already holds fixed part colors unless a tint covers them.
    if (fixed !== undefined && appearance.tint === undefined) return;
    fillVertexColor(target, start, count, palette[slot]);
  });
}

/** An owned, mutable copy of the shared build colored for one entity. */
export function instantiateProceduralGeometry(
  source: ProceduralGeometrySource,
  appearance: ProceduralAppearance,
): THREE.BufferGeometry {
  const geometry = cloneOwnedGeometry(source.geometry);
  colorVertices(
    (geometry.getAttribute("color") as THREE.BufferAttribute)
      .array as Float32Array,
    source,
    appearance,
  );
  return geometry;
}

function particleSample(
  source: ProceduralGeometrySource,
  maxPoints: number | undefined,
): ParticleSample {
  const cached = source as CachedSource;
  const existing = cached.particles?.get(maxPoints);
  if (existing) return existing;
  const sample = sampleParticleSlots(source.geometry, source.slots, maxPoints);
  (cached.particles ??= new Map()).set(maxPoints, sample);
  const bytes = attributeBytes(sample.particles) + sample.slots.byteLength;
  cached.bytes += bytes;
  if (sources.get(source.key) === cached) {
    cachedBytes += bytes;
    sources.delete(source.key);
    sources.set(source.key, cached);
    evictOlderThan(source.key);
  }
  return sample;
}

/**
 * Samples and caches the particles for one point budget without making an
 * instance, so a caller can spread sampling and instantiation over frames.
 */
export function prepareProceduralParticles(
  source: ProceduralGeometrySource,
  maxPoints?: number,
): void {
  particleSample(source, maxPoints);
}

/**
 * The placeholder's point budgets for seeds up to about 1.3x scale, then up
 * to about 0.9x and 1.8x (see formationPointBudget), most common first.
 */
const SEED_PLACEHOLDER_BUDGETS = [512, 256, 1024];

/**
 * Builds the shared seed placeholder, then samples its particles at the
 * budgets everyday seeds use, one budget per step, so a build's first seed
 * only copies them instead of preparing them inside its streamed record.
 */
export function prepareSeedPlaceholder(): FormationPreparationStep {
  const source = proceduralGeometrySource(undefined);
  let next = 0;
  const sample: FormationPreparationStep = () => {
    prepareProceduralParticles(source, SEED_PLACEHOLDER_BUDGETS[next]);
    next += 1;
    if (next < SEED_PLACEHOLDER_BUDGETS.length) return sample;
  };
  return sample;
}

/**
 * Owned formation particles for one entity, without resampling the mesh.
 * Each distinct `maxPoints` budget (formationParticles' default when omitted)
 * is sampled once per shape; callers that size by `area` should bucket it.
 */
export function instantiateProceduralParticles(
  source: ProceduralGeometrySource,
  appearance: ProceduralAppearance,
  maxPoints?: number,
): THREE.BufferGeometry {
  const sample = particleSample(source, maxPoints);
  const particles = cloneOwnedGeometry(sample.particles);
  const palette = slotPalette(source, appearance);
  for (const name of ["color", "aFromColor"]) {
    const attribute = particles.getAttribute(name);
    if (!attribute) continue;
    colorParticles(attribute.array as Float32Array, sample, palette);
  }
  return particles;
}

function colorParticles(
  values: Float32Array,
  sample: ParticleSample,
  palette: readonly THREE.Color[],
) {
  if (!palette.length) return;
  // The palette's components as the float32 values the points take.
  const components = new Float32Array(palette.length * 3);
  palette.forEach(({ r, g, b }, slot) => components.set([r, g, b], slot * 3));
  const { slots } = sample;
  for (let point = 0; point < slots.length; point++) {
    // A point's slot is always in range; the first part covers any other.
    const slot = slots[point] < palette.length ? slots[point] * 3 : 0;
    values[point * 3] = components[slot];
    values[point * 3 + 1] = components[slot + 1];
    values[point * 3 + 2] = components[slot + 2];
  }
}

/** An owned float color attribute holding `length` values, if it is one. */
function ownedColors(
  geometry: THREE.BufferGeometry,
  shared: THREE.BufferGeometry,
  length: number,
): THREE.BufferAttribute | undefined {
  const color = geometry.getAttribute("color");
  return color instanceof THREE.BufferAttribute &&
    color.array instanceof Float32Array &&
    color.array !== shared.getAttribute("color")?.array &&
    color.array.length === length
    ? color
    : undefined;
}

/**
 * Recolors an entity's instance of `source` (its geometry from
 * instantiateProceduralGeometry and its particles from
 * instantiateProceduralParticles at `maxPoints`) for a new appearance, in
 * place: the vertex and particle colors become those fresh copies would
 * have, with nothing rebuilt or sampled. `beforeWrite` runs just before the
 * colors change, so the caller can restart the morph from what is shown.
 * Returns false, without calling it or changing anything, when the
 * instance does not match the build.
 */
export function recolorProceduralInstance(
  instance: {
    readonly geometry: THREE.BufferGeometry;
    readonly particles: THREE.BufferGeometry;
  },
  source: ProceduralGeometrySource,
  appearance: ProceduralAppearance,
  maxPoints: number | undefined,
  beforeWrite: () => void,
): boolean {
  const template = source.geometry.getAttribute("color");
  const sample = particleSample(source, maxPoints);
  const vertices =
    template &&
    ownedColors(instance.geometry, source.geometry, template.array.length);
  const points = ownedColors(
    instance.particles,
    sample.particles,
    sample.slots.length * 3,
  );
  if (!template || !vertices || !points) return false;
  beforeWrite();
  const vertexColors = vertices.array as Float32Array;
  vertexColors.set(template.array);
  colorVertices(vertexColors, source, appearance);
  vertices.needsUpdate = true;
  colorParticles(
    points.array as Float32Array,
    sample,
    slotPalette(source, appearance),
  );
  points.needsUpdate = true;
  return true;
}

export function proceduralGeometryCacheStats() {
  return {
    entries: sources.size,
    bytes: cachedBytes,
    maxEntries: PROCEDURAL_GEOMETRY_CACHE_MAX_ENTRIES,
    maxBytes: PROCEDURAL_GEOMETRY_CACHE_MAX_BYTES,
  };
}

/** Test hook: forget every cached build. */
export function clearProceduralGeometryCache(): void {
  for (const source of sources.values()) disposeSource(source);
  sources.clear();
  cachedBytes = 0;
}
