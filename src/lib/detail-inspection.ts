/**
 * Structural detail inspection of a saved project: how much modelled detail
 * each entity carries, what role it plays in the scene and whether it clears
 * the detail floor for that role. Pure and inference-free; it reads only the
 * project JSON (no three.js, no GLBs), so the server, tests and the detail
 * bench (scripts/detail-bench) share one definition.
 *
 * Input is read tolerantly: recorded worlds from older builds and fixtures
 * that never passed projectSchema are accepted, and unknown fields are
 * ignored.
 */

export type DetailRole =
  | "hero"
  | "prop"
  | "structure"
  | "terrain"
  | "marker"
  | "gameplay-solid"
  | "catalog";

export const DETAIL_ROLES: readonly DetailRole[] = [
  "hero",
  "prop",
  "structure",
  "terrain",
  "marker",
  "gameplay-solid",
  "catalog",
];

/**
 * Minimum expanded primitive leaves per role. A surfaced (textured) entity
 * meets the floor of structure, terrain and gameplay-solid with fewer leaves,
 * since its material carries the detail. Catalog assets are authored meshes
 * and always pass.
 */
export const DETAIL_FLOORS: Readonly<
  Record<DetailRole, { leaves: number; surfacedLeaves?: number }>
> = {
  hero: { leaves: 8 },
  prop: { leaves: 3 },
  structure: { leaves: 3, surfacedLeaves: 1 },
  terrain: { leaves: 2, surfacedLeaves: 1 },
  marker: { leaves: 1 },
  "gameplay-solid": { leaves: 2, surfacedLeaves: 1 },
  catalog: { leaves: 0 },
};

/**
 * Triangle counts of the built-in kinds and custom part tessellation at
 * 709e50ce (src/lib/geometry.ts, refined detail). These are structural
 * estimates only; the detail bench measures rendered triangles separately.
 */
export const BASE_TESSELLATION = {
  kinds: {
    tree: 2296,
    rock: 1256,
    flower: 3352,
    mushroom: 2408,
    arch: 1392,
    platform: 60,
    crystal: 8,
    pond: 784,
    ramp: 8,
  } as Record<string, number>,
  parts: {
    box: 48,
    sphere: 728,
    cylinder: 112,
    cone: 56,
    torus: 784,
    segment: 64,
  } as Record<string, number>,
  /** Lathe parts: (profile points - 1) x 56. */
  latheSegmentTriangles: 56,
} as const;

/** Leaf node kinds of browser-manifold recipes (one primitive each). */
const RECIPE_PRIMITIVES = new Set([
  "box",
  "sphere",
  "cylinder",
  "extrude",
  "shell",
  "bevel",
  "revolve",
  "mesh",
  "tube",
  "sweep",
  "loft",
]);
const RECIPE_PASS_THROUGH = new Set([
  "material",
  "transform",
  "mirror",
  "twist",
  "taper",
  "vary",
]);
const RECIPE_ARRAYS = new Set(["linear-array", "path-array", "radial-array"]);
const PROCEDURAL_KINDS = new Set([
  "tree",
  "mushroom",
  "platform",
  "arch",
  "crystal",
  "pond",
  "flower",
  "rock",
  "custom",
]);
/** Shapes each built-in kind draws at refined detail (geometry.ts). */
const BUILTIN_LEAVES: Record<string, { leaves: number; spheres: number }> = {
  tree: { leaves: 4, spheres: 3 },
  mushroom: { leaves: 9, spheres: 8 },
  platform: { leaves: 1, spheres: 0 },
  arch: { leaves: 3, spheres: 0 },
  crystal: { leaves: 1, spheres: 0 },
  pond: { leaves: 2, spheres: 0 },
  flower: { leaves: 10, spheres: 9 },
  rock: { leaves: 2, spheres: 2 },
};
const GRID_ID = /-r\d+-c\d+$/;

const HERO_WORDS =
  /\b(character|hero|heroine|courier|robot|knight|wizard|witch|cat|kitten|dog|puppy|fox|bird|gull|crab|fish|dragon|creature|drummer|person|man|woman|girl|boy|princess|prince|king|queen|player|mascot|monster|bunny|rabbit|bear|frog|owl|duck|whale|turtle|astronaut|pirate|explorer|traveller|traveler|guardian|golem|sprite|fairy|elf|goblin|snail|bee|butterfly|unicorn|horse|deer|penguin|octopus|squid|chef|baker|merchant|keeper|villager|npc)\b/i;
const MARKER_WORDS =
  /\b(marker|target|indicator|sign|signpost|arrow|spawn|checkpoint|flag|beacon|waypoint|label|decal|goal ring)\b/i;
const TERRAIN_WORDS =
  /\b(floor|ground|terrain|path|road|street|island|grass|lawn|field|plaza|courtyard|water|pond|lake|sea|ocean|sand|beach|meadow|hill|cliff|plinth|base|tile|tiles|pavement|carpet|rug|stage floor|arena)\b/i;
const STRUCTURE_WORDS =
  /\b(wall|walls|house|tower|gate|bridge|arch|stage|building|castle|fence|door|roof|hut|cottage|temple|pillar|column|stairs?|staircase|barrier|dock|pedestal|theatre|theater|tent|canopy|stall|shop|booth|market|lighthouse|windmill|well|ruin|ruins|portal|proscenium|cage|shrine|station|kiosk|pavilion|gazebo|archway|wharf|pier)\b/i;

type Vec3 = readonly [number, number, number];
type Bounds = { min: [number, number, number]; max: [number, number, number] };
// Tolerant structural views of the protocol types.
type AnyRecord = Record<string, unknown>;
type RecipeNode = AnyRecord & { id?: string; kind?: string };
type PartLike = AnyRecord & {
  shape?: string;
  position?: Vec3;
  scale?: Vec3;
  from?: Vec3;
  to?: Vec3;
  radius?: number;
  profile?: readonly (readonly [number, number])[];
  color?: string;
  roughness?: number;
  metalness?: number;
};
export type InspectableEntity = AnyRecord & {
  id: string;
  label?: string;
  position?: Vec3;
  scale?: Vec3;
  color?: string;
  geometry?: AnyRecord;
  geometrySourceId?: string;
  behavior?: { type?: string };
  surface?: unknown;
  surfaceSlots?: unknown[];
  parentId?: string | null;
};
export type InspectableProject = AnyRecord & {
  entities?: readonly InspectableEntity[];
  authoring?: AnyRecord;
};

export type GeneratorProvenance = {
  id: string;
  version?: number | string;
  seed?: number;
};

export type EntityDetail = {
  id: string;
  label: string;
  /** custom, tree, ..., ramp, asset, decal, linked-copy, none, or
   * generated:browser-manifold, generated:browser-procedural,
   * generated:blender. */
  kind: string;
  role: DetailRole;
  /** Geometry-bearing and drawn as an object (not a decal or empty). */
  visible: boolean;
  /** Member of a generated grid (id ends in -r<row>-c<col>). */
  grid: boolean;
  /** Primitive leaves after arrays and instances are expanded. */
  leaves: number;
  /** Recipe nodes (generated), parts (custom, blender) or 0. */
  nodes: number;
  nodeKinds: Record<string, number>;
  /** Material slots: recipe material nodes, or distinct custom part colours. */
  materialSlots: number;
  /** Parts of a custom object; undefined for other kinds. */
  customParts: number | undefined;
  /** Share of primitive leaves that are spheres (0 when there are none). */
  sphereShare: number;
  /** One primitive only (the program's reference definition). */
  singlePrimitive: boolean;
  generator: GeneratorProvenance | undefined;
  surfaced: boolean;
  /** Mean authored part roughness/metalness, when any part sets them. */
  roughness: number | undefined;
  metalness: number | undefined;
  /** Estimated triangles at base tessellation, when known structurally. */
  estimatedTriangles: number | undefined;
  /** Approximate local-to-world bounds from position, scale and geometry. */
  bounds: Bounds | undefined;
  floor: { leaves: number; passes: boolean };
};

export type SceneDetail = {
  entities: EntityDetail[];
  summary: {
    entities: number;
    visible: number;
    grid: number;
    kinds: Record<string, number>;
    roles: Record<string, number>;
    medianLeaves: number | undefined;
    medianNodes: number | undefined;
    medianCustomParts: number | undefined;
    medianMaterialSlots: number | undefined;
    /** Single-primitive share of visible non-grid objects, in percent. */
    singlePrimitiveNonGridPercent: number | undefined;
    /** Single-primitive share of visible props (role prop), in percent. */
    singlePrimitivePropPercent: number | undefined;
    sphereShare: number | undefined;
    surfacedPercent: number | undefined;
    generatorAdoptionPercent: number | undefined;
    floorPassRate: Partial<Record<DetailRole, number>>;
  };
  underFloor: { id: string; label: string; role: DetailRole; leaves: number; floor: number }[];
};

const isRecord = (value: unknown): value is AnyRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const vec3 = (value: unknown, fallback: Vec3): Vec3 =>
  Array.isArray(value) && value.length === 3 && value.every(finite)
    ? (value as unknown as Vec3)
    : fallback;

export function median(values: readonly number[]): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = (sorted.length - 1) / 2;
  return (sorted[Math.floor(mid)] + sorted[Math.ceil(mid)]) / 2;
}

/** Tolerant read of generator provenance (job.authoring.generator). */
export function readGeneratorProvenance(
  geometry: AnyRecord | undefined,
): GeneratorProvenance | undefined {
  const job = isRecord(geometry?.job) ? geometry.job : undefined;
  const candidates = [
    isRecord(job?.authoring) ? job.authoring.generator : undefined,
    job?.generator,
    geometry?.generator,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate)
      return { id: candidate };
    if (isRecord(candidate) && typeof candidate.id === "string" && candidate.id)
      return {
        id: candidate.id,
        ...(finite(candidate.version) || typeof candidate.version === "string"
          ? { version: candidate.version as number | string }
          : {}),
        ...(finite(candidate.seed) ? { seed: candidate.seed } : {}),
      };
  }
  return undefined;
}

type RecipeStats = {
  leaves: number;
  spheres: number;
  nodeKinds: Record<string, number>;
  materials: number;
};

/** Expanded leaves of a browser-manifold recipe, as the kernel counts them. */
export function recipeStats(recipe: unknown): RecipeStats {
  const nodes = isRecord(recipe) && Array.isArray(recipe.nodes) ? recipe.nodes : [];
  const byId = new Map<string, RecipeNode>();
  const nodeKinds: Record<string, number> = {};
  let materials = 0;
  for (const node of nodes) {
    if (!isRecord(node)) continue;
    const kind = typeof node.kind === "string" ? node.kind : "unknown";
    nodeKinds[kind] = (nodeKinds[kind] ?? 0) + 1;
    if (kind === "material") materials++;
    if (typeof node.id === "string") byId.set(node.id, node as RecipeNode);
  }
  const memo = new Map<string, { leaves: number; spheres: number }>();
  const walk = (id: unknown, depth: number): { leaves: number; spheres: number } => {
    if (typeof id !== "string" || depth > 64) return { leaves: 0, spheres: 0 };
    const cached = memo.get(id);
    if (cached) return cached;
    memo.set(id, { leaves: 0, spheres: 0 }); // cycle guard
    const node = byId.get(id);
    let result = { leaves: 0, spheres: 0 };
    if (node) {
      const kind = node.kind ?? "";
      const scaled = (factor: number, input: unknown) => {
        const inner = walk(input, depth + 1);
        return { leaves: factor * inner.leaves, spheres: factor * inner.spheres };
      };
      if (RECIPE_PRIMITIVES.has(kind))
        result = { leaves: 1, spheres: kind === "sphere" ? 1 : 0 };
      else if (RECIPE_PASS_THROUGH.has(kind)) result = walk(node.input, depth + 1);
      else if (RECIPE_ARRAYS.has(kind))
        result = scaled(finite(node.count) ? node.count : 1, node.input);
      else if (kind === "instances")
        result = scaled(
          Array.isArray(node.transforms) ? node.transforms.length : 1,
          node.input,
        );
      else if (kind === "boolean" || kind === "compose") {
        const inputs = (kind === "boolean" ? node.operands : node.inputs) as unknown;
        for (const input of Array.isArray(inputs) ? inputs : []) {
          const inner = walk(input, depth + 1);
          result = {
            leaves: result.leaves + inner.leaves,
            spheres: result.spheres + inner.spheres,
          };
        }
      }
    }
    memo.set(id, result);
    return result;
  };
  const out = walk(isRecord(recipe) ? recipe.output : undefined, 0);
  return { ...out, nodeKinds, materials };
}

function partBounds(part: PartLike): Bounds | undefined {
  if (part.shape === "segment") {
    const from = vec3(part.from, [0, 0, 0]);
    const to = vec3(part.to, [0, 0, 0]);
    const r = finite(part.radius) ? part.radius : 0;
    return {
      min: [0, 1, 2].map((i) => Math.min(from[i], to[i]) - r) as Bounds["min"],
      max: [0, 1, 2].map((i) => Math.max(from[i], to[i]) + r) as Bounds["max"],
    };
  }
  const p = vec3(part.position, [0, 0, 0]);
  const s = vec3(part.scale, [1, 1, 1]);
  if (part.shape === "lathe" && Array.isArray(part.profile)) {
    const radius = Math.max(0, ...part.profile.map((point) => point[0] ?? 0));
    const ys = part.profile.map((point) => point[1] ?? 0);
    return {
      min: [p[0] - radius * s[0], p[1] + Math.min(...ys) * s[1], p[2] - radius * s[2]],
      max: [p[0] + radius * s[0], p[1] + Math.max(...ys) * s[1], p[2] + radius * s[2]],
    };
  }
  const half = part.shape === "torus" ? 0.95 : 0.5;
  return {
    min: [p[0] - half * Math.abs(s[0]), p[1] - half * Math.abs(s[1]), p[2] - half * Math.abs(s[2])],
    max: [p[0] + half * Math.abs(s[0]), p[1] + half * Math.abs(s[1]), p[2] + half * Math.abs(s[2])],
  };
}

function union(a: Bounds | undefined, b: Bounds | undefined): Bounds | undefined {
  if (!a) return b;
  if (!b) return a;
  return {
    min: [0, 1, 2].map((i) => Math.min(a.min[i], b.min[i])) as Bounds["min"],
    max: [0, 1, 2].map((i) => Math.max(a.max[i], b.max[i])) as Bounds["max"],
  };
}

/** Nominal local bounds of a built-in kind at scale 1 (geometry.ts). */
const BUILTIN_BOUNDS: Record<string, Bounds> = {
  tree: { min: [-1.1, 0, -0.5], max: [1.1, 2.55, 0.6] },
  mushroom: { min: [-0.6, 0, -0.6], max: [0.6, 1.85, 0.6] },
  platform: { min: [-1, 0, -1], max: [1, 0.35, 1] },
  arch: { min: [-1, 0, -0.25], max: [1, 1.8, 0.25] },
  crystal: { min: [-0.65, 0, -0.65], max: [0.65, 1.3, 0.65] },
  pond: { min: [-1.2, 0, -1.2], max: [1.2, 0.1, 1.2] },
  flower: { min: [-0.4, 0, -0.4], max: [0.4, 1.2, 0.4] },
  rock: { min: [-0.6, 0, -0.5], max: [0.6, 0.7, 0.5] },
  ramp: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
};

function worldBounds(entity: InspectableEntity, local: Bounds | undefined): Bounds | undefined {
  if (!local) return undefined;
  const p = vec3(entity.position, [0, 0, 0]);
  const s = vec3(entity.scale, [1, 1, 1]);
  const min = [0, 1, 2].map((i) => p[i] + Math.min(local.min[i] * s[i], local.max[i] * s[i]));
  const max = [0, 1, 2].map((i) => p[i] + Math.max(local.min[i] * s[i], local.max[i] * s[i]));
  return { min: min as Bounds["min"], max: max as Bounds["max"] };
}

type Structure = Omit<EntityDetail, "role" | "floor" | "label" | "id" | "grid" | "bounds"> & {
  localBounds: Bounds | undefined;
};

function inspectStructure(entity: InspectableEntity): Structure {
  const geometry = isRecord(entity.geometry) ? entity.geometry : undefined;
  const kindName = typeof geometry?.kind === "string" ? geometry.kind : undefined;
  const surfaced =
    entity.surface !== undefined ||
    (Array.isArray(entity.surfaceSlots) && entity.surfaceSlots.length > 0);
  const base: Structure = {
    kind: kindName ?? (entity.geometrySourceId ? "linked-copy" : "none"),
    visible: false,
    leaves: 0,
    nodes: 0,
    nodeKinds: {},
    materialSlots: 0,
    customParts: undefined,
    sphereShare: 0,
    singlePrimitive: false,
    generator: readGeneratorProvenance(geometry),
    surfaced,
    roughness: undefined,
    metalness: undefined,
    estimatedTriangles: undefined,
    localBounds: undefined,
  };
  if (!geometry || !kindName) return base;
  if (kindName === "decal") return { ...base, kind: "decal" };
  if (kindName === "asset")
    return { ...base, visible: true, leaves: 1, localBounds: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] } };
  if (kindName === "ramp")
    return {
      ...base,
      visible: true,
      leaves: 1,
      singlePrimitive: true,
      estimatedTriangles: BASE_TESSELLATION.kinds.ramp,
      localBounds: BUILTIN_BOUNDS.ramp,
    };
  if (PROCEDURAL_KINDS.has(kindName)) {
    const parts = (Array.isArray(geometry.parts) ? geometry.parts : []).filter(isRecord) as PartLike[];
    const rough = parts.map((p) => p.roughness).filter(finite);
    const metal = parts.map((p) => p.metalness).filter(finite);
    const meanOf = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
    if (kindName === "custom" || parts.length) {
      const shapes: Record<string, number> = {};
      let triangles = 0;
      let bounds: Bounds | undefined;
      for (const part of parts) {
        const shape = typeof part.shape === "string" ? part.shape : "unknown";
        shapes[shape] = (shapes[shape] ?? 0) + 1;
        triangles +=
          shape === "lathe" && Array.isArray(part.profile)
            ? (part.profile.length - 1) * BASE_TESSELLATION.latheSegmentTriangles
            : (BASE_TESSELLATION.parts[shape] ?? 0);
        bounds = union(bounds, partBounds(part));
      }
      const builtin = kindName !== "custom" ? BUILTIN_LEAVES[kindName] : undefined;
      const leaves = parts.length + (builtin?.leaves ?? 0);
      const spheres = (shapes.sphere ?? 0) + (builtin?.spheres ?? 0);
      return {
        ...base,
        visible: true,
        leaves,
        nodes: parts.length,
        nodeKinds: shapes,
        materialSlots: new Set(parts.map((p) => String(p.color ?? "").toLowerCase())).size,
        customParts: kindName === "custom" ? parts.length : undefined,
        sphereShare: leaves ? spheres / leaves : 0,
        singlePrimitive: kindName === "custom" ? parts.length <= 1 : false,
        roughness: meanOf(rough),
        metalness: meanOf(metal),
        estimatedTriangles: triangles + (BASE_TESSELLATION.kinds[kindName] ?? 0),
        localBounds: kindName === "custom" ? bounds : union(BUILTIN_BOUNDS[kindName], bounds),
      };
    }
    const builtin = BUILTIN_LEAVES[kindName] ?? { leaves: 1, spheres: 0 };
    return {
      ...base,
      visible: true,
      leaves: builtin.leaves,
      nodes: 0,
      nodeKinds: { [`builtin:${kindName}`]: 1 },
      materialSlots: 1,
      sphereShare: builtin.leaves ? builtin.spheres / builtin.leaves : 0,
      // The reference definition counts only a bare platform as one primitive.
      singlePrimitive: kindName === "platform",
      estimatedTriangles: BASE_TESSELLATION.kinds[kindName],
      localBounds: BUILTIN_BOUNDS[kindName],
    };
  }
  if (kindName === "generated") {
    const job = isRecord(geometry.job) ? geometry.job : {};
    const model = isRecord(geometry.model) ? geometry.model : undefined;
    const modelBounds =
      model && isRecord(model.bounds)
        ? ({
            min: vec3(model.bounds.min, [-0.5, 0, -0.5]) as Bounds["min"],
            max: vec3(model.bounds.max, [0.5, 1, 0.5]) as Bounds["max"],
          } satisfies Bounds)
        : undefined;
    if (job.backend === "browser-manifold") {
      const stats = recipeStats(job.recipe);
      const nodes = isRecord(job.recipe) && Array.isArray(job.recipe.nodes) ? job.recipe.nodes.length : 0;
      return {
        ...base,
        kind: isRecord(job.authoring) && job.authoring.source !== undefined
          ? "generated:browser-procedural"
          : "generated:browser-manifold",
        visible: true,
        leaves: stats.leaves,
        nodes,
        nodeKinds: stats.nodeKinds,
        materialSlots: Math.max(1, stats.materials),
        sphereShare: stats.leaves ? stats.spheres / stats.leaves : 0,
        singlePrimitive: stats.leaves <= 1,
        localBounds: modelBounds,
      };
    }
    if (job.backend === "browser-procedural")
      return {
        ...base,
        kind: "generated:browser-procedural",
        visible: true,
        leaves: 1,
        localBounds: modelBounds,
      };
    const parts = (Array.isArray(job.parts) ? job.parts : []).filter(isRecord) as PartLike[];
    const shapes: Record<string, number> = {};
    for (const part of parts) {
      const shape = `blender:${typeof part.shape === "string" ? part.shape : "unknown"}`;
      shapes[shape] = (shapes[shape] ?? 0) + 1;
    }
    return {
      ...base,
      kind: "generated:blender",
      visible: true,
      leaves: parts.length,
      nodes: parts.length,
      nodeKinds: shapes,
      materialSlots: 1,
      sphereShare: parts.length ? (shapes["blender:sphere"] ?? 0) / parts.length : 0,
      singlePrimitive: parts.length <= 1,
      localBounds: modelBounds,
    };
  }
  return { ...base, visible: true, leaves: 1 };
}

/** Role of an entity from behavior, grid membership, bounds and label words. */
export function detailRole(
  entity: InspectableEntity,
  structure: Pick<Structure, "kind" | "visible">,
  bounds: Bounds | undefined,
  context: { objectIntent?: boolean; largestId?: string } = {},
): DetailRole {
  const label = String(entity.label ?? "");
  const behavior = entity.behavior?.type;
  if (structure.kind === "asset") return "catalog";
  if (structure.kind === "decal" || !structure.visible) return "marker";
  if (GRID_ID.test(entity.id) || behavior === "solid") return "gameplay-solid";
  const size = bounds
    ? [0, 1, 2].map((i) => bounds.max[i] - bounds.min[i])
    : undefined;
  const flat =
    size !== undefined &&
    size[1] < 0.3 * Math.min(size[0], size[2]) &&
    size[0] * size[2] >= 6;
  if (flat || (TERRAIN_WORDS.test(label) && !HERO_WORDS.test(label)))
    return "terrain";
  if (MARKER_WORDS.test(label) && !HERO_WORDS.test(label)) return "marker";
  if (HERO_WORDS.test(label)) return "hero";
  if (context.objectIntent && context.largestId === entity.id) return "hero";
  if (STRUCTURE_WORDS.test(label)) return "structure";
  if (size && (size[1] >= 2.5 || size[0] * size[2] >= 6)) return "structure";
  return "prop";
}

const percent = (part: number, whole: number) =>
  whole > 0 ? Math.round((1000 * part) / whole) / 10 : undefined;

/** Inspect every entity of a project and summarize the scene. */
export function inspectSceneDetail(project: InspectableProject): SceneDetail {
  const entities = (Array.isArray(project.entities) ? project.entities : []).filter(
    (e): e is InspectableEntity => isRecord(e) && typeof e.id === "string",
  );
  const structures = entities.map((entity) => {
    const structure = inspectStructure(entity);
    return { entity, structure, bounds: worldBounds(entity, structure.localBounds) };
  });
  const plan = isRecord(project.authoring) && isRecord(project.authoring.plan)
    ? project.authoring.plan
    : undefined;
  const objectIntent = plan?.intent === "object";
  let largestId: string | undefined;
  let largestVolume = -1;
  for (const { entity, structure, bounds } of structures) {
    if (!structure.visible || !bounds || structure.kind === "asset") continue;
    const volume = [0, 1, 2].reduce((v, i) => v * Math.max(1e-3, bounds.max[i] - bounds.min[i]), 1);
    if (volume > largestVolume) {
      largestVolume = volume;
      largestId = entity.id;
    }
  }
  const details: EntityDetail[] = structures.map(({ entity, structure, bounds }) => {
    const role = detailRole(entity, structure, bounds, { objectIntent, largestId });
    const floor = DETAIL_FLOORS[role];
    const needed =
      structure.surfaced && floor.surfacedLeaves !== undefined
        ? floor.surfacedLeaves
        : floor.leaves;
    const { localBounds: _local, ...rest } = structure;
    return {
      id: entity.id,
      label: String(entity.label ?? ""),
      ...rest,
      role,
      grid: GRID_ID.test(entity.id),
      bounds,
      floor: { leaves: needed, passes: role === "catalog" || structure.leaves >= needed },
    };
  });
  const visible = details.filter((d) => d.visible);
  const kinds: Record<string, number> = {};
  const roles: Record<string, number> = {};
  for (const d of details) {
    kinds[d.kind] = (kinds[d.kind] ?? 0) + 1;
    roles[d.role] = (roles[d.role] ?? 0) + 1;
  }
  const nonGrid = visible.filter((d) => !d.grid && d.kind !== "decal");
  const props = visible.filter((d) => d.role === "prop");
  const modelled = visible.filter((d) => d.kind !== "asset");
  const leavesOf = modelled.map((d) => d.leaves);
  const sphereLeaves = modelled.reduce((s, d) => s + d.sphereShare * d.leaves, 0);
  const totalLeaves = leavesOf.reduce((a, b) => a + b, 0);
  const floorPassRate: Partial<Record<DetailRole, number>> = {};
  for (const role of DETAIL_ROLES) {
    const inRole = visible.filter((d) => d.role === role);
    if (inRole.length)
      floorPassRate[role] = percent(inRole.filter((d) => d.floor.passes).length, inRole.length);
  }
  return {
    entities: details,
    summary: {
      entities: details.length,
      visible: visible.length,
      grid: details.filter((d) => d.grid).length,
      kinds,
      roles,
      medianLeaves: median(leavesOf),
      medianNodes: median(modelled.filter((d) => d.nodes > 0).map((d) => d.nodes)),
      medianCustomParts: median(
        details.filter((d) => d.customParts !== undefined).map((d) => d.customParts!),
      ),
      medianMaterialSlots: median(modelled.map((d) => d.materialSlots)),
      singlePrimitiveNonGridPercent: percent(
        nonGrid.filter((d) => d.singlePrimitive).length,
        nonGrid.length,
      ),
      singlePrimitivePropPercent: percent(
        props.filter((d) => d.singlePrimitive).length,
        props.length,
      ),
      sphereShare: totalLeaves ? Math.round((1000 * sphereLeaves) / totalLeaves) / 1000 : undefined,
      surfacedPercent: percent(visible.filter((d) => d.surfaced).length, visible.length),
      generatorAdoptionPercent: percent(
        modelled.filter((d) => d.generator).length,
        modelled.length,
      ),
      floorPassRate,
    },
    underFloor: details
      .filter((d) => d.visible && !d.floor.passes)
      .map((d) => ({ id: d.id, label: d.label, role: d.role, leaves: d.leaves, floor: d.floor.leaves })),
  };
}

/**
 * Aggregate several scenes the way the program's reference facts were
 * computed: entities pooled across worlds, then medians and shares.
 */
export function aggregateSceneDetail(scenes: readonly SceneDetail[]) {
  const all = scenes.flatMap((s) => s.entities);
  const visible = all.filter((d) => d.visible && d.kind !== "decal");
  const nonGrid = visible.filter((d) => !d.grid);
  const props = visible.filter((d) => d.role === "prop");
  return {
    worlds: scenes.length,
    entities: all.length,
    visible: visible.length,
    grid: visible.length - nonGrid.length,
    medianCustomParts: median(
      all.filter((d) => d.customParts !== undefined).map((d) => d.customParts!),
    ),
    medianRecipeNodes: median(
      all.filter((d) => d.kind.startsWith("generated:browser")).map((d) => d.nodes),
    ),
    singlePrimitiveNonGridPercent: percent(
      nonGrid.filter((d) => d.singlePrimitive).length,
      nonGrid.length,
    ),
    singlePrimitivePropPercent: percent(
      props.filter((d) => d.singlePrimitive).length,
      props.length,
    ),
    underFloorPercent: percent(
      visible.filter((d) => !d.floor.passes).length,
      visible.length,
    ),
  };
}
