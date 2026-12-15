import {
  browserModelRecipeLimits,
  browserModelRecipeSchema,
  type BrowserModelNode,
  type BrowserModelRecipe,
} from "../browser-modeling";
import { measureDetailRecipe } from "./bounds";
import type { DetailGeneratorParams } from "./schema";
import type {
  DetailAnchor,
  DetailBuildResult,
  DetailRecipeStats,
  DetailSlot,
  DetailSlotRole,
  DetailVec3,
} from "./types";

/** Sentinel for bundle checks: generator build code must stay server-only. */
export const DETAIL_GENERATOR_BUILD_SENTINEL = "orbsie-generator-build";

const ZERO: DetailVec3 = [0, 0, 0];
const ONE: DetailVec3 = [1, 1, 1];
/** The fit transform plus up to two stretches for extreme proportions. */
const FIT_RESERVE_NODES = 3;
/** Largest per-axis scale one fitting transform takes before stretching. */
const FIT_STRETCH_THRESHOLD = 16;

/** Round to 0.1 mm (or 1e-4 of a unit), keeping recipes compact and stable. */
export function r4(value: number): number {
  const rounded = Math.round(value * 1e4) / 1e4;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function v3(x: number, y: number, z: number): DetailVec3 {
  return [r4(x), r4(y), r4(z)];
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function channel(hex: string, offset: number) {
  return Number.parseInt(hex.slice(offset, offset + 2), 16);
}

function hex(r: number, g: number, b: number) {
  return `#${[r, g, b]
    .map((value) =>
      Math.round(clamp(value, 0, 255))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Mix two #rrggbb colors; t = 0 keeps the first. */
export function mixColor(a: string, b: string, t: number) {
  return hex(
    lerp(channel(a, 1), channel(b, 1), t),
    lerp(channel(a, 3), channel(b, 3), t),
    lerp(channel(a, 5), channel(b, 5), t),
  );
}

/** Scale a color toward black (factor < 1) or white (factor > 1). */
export function shadeColor(color: string, factor: number) {
  return factor <= 1
    ? mixColor(color, "#000000", 1 - factor)
    : mixColor(color, "#ffffff", Math.min(1, factor - 1));
}

type SlotState = DetailSlot & { parts: string[] };

export interface DetailTransform {
  readonly position?: DetailVec3;
  readonly rotation?: DetailVec3;
  readonly scale?: DetailVec3;
}

function transformFields({ position, rotation, scale }: DetailTransform) {
  return {
    position: (position ?? ZERO).map(r4) as DetailVec3,
    rotation: (rotation ?? ZERO).map(r4) as DetailVec3,
    scale: (scale ?? ONE).map(r4) as DetailVec3,
  };
}

export class DetailCapError extends Error {
  constructor(generator: string, message: string) {
    super(`Detail generator ${generator}: ${message}`);
    this.name = "DetailCapError";
  }
}

/**
 * Efficient recipe encoding for generators: one material node per slot, parts
 * grouped by material, one `instances` node per repeated primitive, `mirror`
 * for symmetric parts and one compose per slot. `finish` measures the result,
 * appends one fitting transform so the bounding box equals the requested
 * size with its base at y = 0, and asserts every browser-manifold cap.
 */
export class DetailRecipeBuilder {
  private readonly nodes: BrowserModelNode[] = [];
  private readonly ids = new Set<string>();
  private readonly slots = new Map<string, SlotState>();
  private readonly anchors: DetailAnchor[] = [];
  private counter = 0;

  constructor(private readonly generator: string) {}

  private fail(message: string): never {
    throw new DetailCapError(this.generator, message);
  }

  /** Validate a recipe; a cap or graph violation is a generator bug. */
  private parseRecipe(input: unknown) {
    const parsed = browserModelRecipeSchema.safeParse(input);
    if (!parsed.success)
      this.fail(
        `invalid recipe: ${parsed.error.issues
          .slice(0, 2)
          .map(({ message }) => message)
          .join("; ")}`,
      );
    return parsed.data;
  }

  /** A fresh, readable node id built from a prefix. */
  id(prefix: string) {
    let candidate = prefix;
    while (this.ids.has(candidate)) candidate = `${prefix}-${++this.counter}`;
    return candidate;
  }

  /** Add any validated node and return its id. */
  add(node: BrowserModelNode): string {
    if (this.ids.has(node.id)) this.fail(`duplicate node id ${node.id}.`);
    this.ids.add(node.id);
    this.nodes.push(node);
    return node.id;
  }

  box(prefix: string, size: DetailVec3) {
    return this.add({
      id: this.id(prefix),
      kind: "box",
      size: size.map(r4) as DetailVec3,
    });
  }

  cylinder(
    prefix: string,
    radius: number,
    depth: number,
    segments: number,
    axis: "x" | "y" | "z" = "y",
  ) {
    return this.add({
      id: this.id(prefix),
      kind: "cylinder",
      radius: r4(radius),
      depth: r4(depth),
      axis,
      segments,
    });
  }

  /** Revolve a [radius, height] profile about +Y; segments sets the facets. */
  revolve(prefix: string, profile: [number, number][], segments: number) {
    return this.add({
      id: this.id(prefix),
      kind: "revolve",
      profile: profile.map(([radius, height]) => [
        r4(Math.max(0, radius)),
        r4(height),
      ]),
      segments,
    });
  }

  /** Extrude an XY profile along Z, centered on z = 0. */
  extrude(prefix: string, profile: [number, number][], depth: number) {
    return this.add({
      id: this.id(prefix),
      kind: "extrude",
      profile: profile.map(([x, y]) => [r4(x), r4(y)]),
      depth: r4(depth),
    });
  }

  sweep(
    prefix: string,
    path: DetailVec3[],
    profiles: [number, number][],
    options: {
      segments?: number;
      /** Section outline as [width, depth] multipliers; default ellipse. */
      polygon?: [number, number][];
      samplesPerSpan?: number;
      widthDirection?: DetailVec3;
      rollDegrees?: number[];
    } = {},
  ) {
    return this.add({
      id: this.id(prefix),
      kind: "sweep",
      path: path.map((point) => point.map(r4) as DetailVec3),
      profiles: profiles.map(([width, depth]) => [
        r4(Math.max(0.0005, width)),
        r4(Math.max(0.0005, depth)),
      ]),
      ...(options.rollDegrees
        ? { rollDegrees: options.rollDegrees.map(r4) }
        : {}),
      ...(options.samplesPerSpan
        ? {
            interpolation: {
              kind: "catmull-rom" as const,
              samplesPerSpan: options.samplesPerSpan,
            },
          }
        : {}),
      section: options.polygon
        ? { kind: "polygon" as const, points: options.polygon }
        : { kind: "ellipse" as const, segments: options.segments ?? 8 },
      ...(options.widthDirection
        ? { widthDirection: options.widthDirection.map(r4) as DetailVec3 }
        : {}),
    });
  }

  /** A closed triangle mesh; vertices are rounded but never merged. */
  mesh(
    prefix: string,
    vertices: DetailVec3[],
    triangles: [number, number, number][],
  ) {
    return this.add({
      id: this.id(prefix),
      kind: "mesh",
      vertices: vertices.map((point) => point.map(r4) as DetailVec3),
      triangles,
    });
  }

  transform(input: string, transform: DetailTransform, prefix = `${input}-at`) {
    return this.add({
      id: this.id(prefix),
      kind: "transform",
      input,
      ...transformFields(transform),
    });
  }

  /** One node per repeated primitive; each copy carries its own transform. */
  instances(
    input: string,
    transforms: DetailTransform[],
    prefix = `${input}-set`,
  ) {
    if (transforms.length < 1) this.fail(`instances of ${input} need a copy.`);
    if (transforms.length > browserModelRecipeLimits.maxCopyCount)
      this.fail(
        `instances of ${input} exceed ${browserModelRecipeLimits.maxCopyCount} copies.`,
      );
    return this.add({
      id: this.id(prefix),
      kind: "instances",
      input,
      transforms: transforms.map(transformFields),
    });
  }

  /** Copies of a placed source turned about an axis through center. */
  radial(
    source: string,
    center: DetailVec3,
    count: number,
    options: {
      axis?: "x" | "y" | "z";
      sweepDegrees?: number;
      prefix?: string;
    } = {},
  ) {
    return this.add({
      id: this.id(options.prefix ?? `${source}-ring`),
      kind: "radial-array",
      input: source,
      center: center.map(r4) as DetailVec3,
      axis: options.axis ?? "y",
      count,
      sweepDegrees: options.sweepDegrees ?? 360,
      orientation: "rotate-with-array",
    });
  }

  /** Copies along a polyline; tangent orientation pitches and heads copies. */
  pathArray(
    input: string,
    path: DetailVec3[],
    count: number,
    orientation: "fixed" | "heading" | "tangent" = "tangent",
    prefix = `${input}-along`,
  ) {
    return this.add({
      id: this.id(prefix),
      kind: "path-array",
      input,
      path: path.map((point) => point.map(r4) as DetailVec3),
      count,
      orientation,
    });
  }

  /** The source plus its reflection across the plane through origin. */
  mirrorPair(
    input: string,
    normal: DetailVec3 = [1, 0, 0],
    prefix = `${input}-mirror`,
  ) {
    const mirrored = this.add({
      id: this.id(`${prefix}-copy`),
      kind: "mirror",
      input,
      normal,
    });
    return this.compose([input, mirrored], prefix);
  }

  compose(inputs: string[], prefix = "group") {
    if (inputs.length === 1) return inputs[0];
    if (inputs.length > browserModelRecipeLimits.maxComposeInputs)
      this.fail(
        `a compose exceeds ${browserModelRecipeLimits.maxComposeInputs} inputs.`,
      );
    return this.add({ id: this.id(prefix), kind: "compose", inputs });
  }

  /** Declare a material slot; its id becomes the material node id. */
  slot(
    id: string,
    color: string,
    options: {
      role?: DetailSlotRole;
      roughness?: number;
      metalness?: number;
      surface?: string;
    } = {},
  ) {
    if (this.slots.has(id) || this.ids.has(id))
      this.fail(`slot ${id} collides with another slot or node.`);
    // Reserve the id: the slot's material node takes it in finish().
    this.ids.add(id);
    this.slots.set(id, {
      id,
      color: color.toLowerCase(),
      roughness: r4(options.roughness ?? 0.8),
      metalness: r4(options.metalness ?? 0),
      role: options.role ?? "fixed",
      ...(options.surface ? { surface: options.surface } : {}),
      parts: [],
    });
    return id;
  }

  /** Assign geometry nodes to a declared slot. */
  part(slot: string, ...nodeIds: string[]) {
    const state = this.slots.get(slot);
    if (!state) this.fail(`unknown slot ${slot}.`);
    state.parts.push(...nodeIds);
  }

  anchor(name: string, position: DetailVec3) {
    this.anchors.push({ name, position });
  }

  /**
   * Close the graph, fit it to `size` and validate it. The fitted output
   * spans exactly [-w/2, w/2] x [0, h] x [-d/2, d/2].
   */
  finish(
    size: DetailVec3,
    options: {
      creaseDegrees?: number;
      /** Whole-model rotation (radians) applied before fitting. */
      tilt?: DetailVec3;
    } = {},
  ): DetailBuildResult {
    const materials: string[] = [];
    for (const state of this.slots.values()) {
      if (!state.parts.length) continue;
      if (state.parts.length > browserModelRecipeLimits.maxComposeInputs)
        this.fail(
          `slot ${state.id} has more than ${browserModelRecipeLimits.maxComposeInputs} parts.`,
        );
      const input = this.compose(state.parts, `${state.id}-parts`);
      this.nodes.push({
        id: state.id,
        kind: "material",
        input,
        color: state.color,
        roughness: state.roughness,
        metalness: state.metalness,
      });
      materials.push(state.id);
    }
    if (!materials.length) this.fail("no geometry was assigned to a slot.");
    if (materials.length > browserModelRecipeLimits.maxMaterialSlots)
      this.fail(
        `more than ${browserModelRecipeLimits.maxMaterialSlots} material slots.`,
      );
    let root = this.compose(materials, "model");
    if (options.tilt && options.tilt.some((value) => r4(value) !== 0))
      root = this.transform(root, { rotation: options.tilt }, "model-tilt");
    if (
      this.nodes.length + FIT_RESERVE_NODES >
      browserModelRecipeLimits.maxNodes
    )
      this.fail(
        `${this.nodes.length + 1} nodes exceed ${browserModelRecipeLimits.maxNodes}.`,
      );

    // Generators model natural proportions; the fit scales each axis so the
    // model spans exactly the requested box. A request far from those
    // proportions first passes through at most two stretch transforms, so
    // every scale stays within the recipe schema's bounds.
    const stretches: DetailVec3[] = [];
    let fitScale: DetailVec3;
    let bounds: { min: DetailVec3; max: DetailVec3 };
    for (;;) {
      const draft = this.parseRecipe({
        version: 1,
        revision: 0,
        output: root,
        nodes: this.nodes,
      });
      bounds = measureDetailRecipe(draft).bounds;
      const extent = [0, 1, 2].map(
        (axis) => bounds.max[axis] - bounds.min[axis],
      );
      if (extent.some((value) => !(value > 1e-6)))
        this.fail("the model has a degenerate bounding box.");
      // Keep 6 significant digits so the fitted box matches within float32.
      fitScale = extent.map((value, axis) =>
        Number((size[axis] / value).toPrecision(6)),
      ) as DetailVec3;
      const extreme = fitScale.some(
        (value) =>
          value > FIT_STRETCH_THRESHOLD || value < 1 / FIT_STRETCH_THRESHOLD,
      );
      if (!extreme || stretches.length === 2) break;
      const stretch = fitScale.map((value) =>
        value > FIT_STRETCH_THRESHOLD
          ? Number((value / 8).toPrecision(6))
          : value < 1 / FIT_STRETCH_THRESHOLD
            ? Number((value * 8).toPrecision(6))
            : 1,
      ) as DetailVec3;
      stretches.push(stretch);
      root = this.transform(root, { scale: stretch }, "model-stretch");
    }
    const position: DetailVec3 = [
      -((bounds.min[0] + bounds.max[0]) / 2) * fitScale[0],
      -bounds.min[1] * fitScale[1],
      -((bounds.min[2] + bounds.max[2]) / 2) * fitScale[2],
    ];
    if (
      fitScale.some(
        (value) => value > browserModelRecipeLimits.maxScale || value < 1e-4,
      )
    )
      this.fail(`fitting needs scale ${fitScale.join(", ")}.`);
    const output = this.add({
      id: this.id(this.generator),
      kind: "transform",
      input: root,
      position: position.map((value) => Number(value.toFixed(6))) as DetailVec3,
      rotation: [0, 0, 0],
      scale: fitScale,
    });
    const recipe = this.parseRecipe({
      version: 1,
      revision: 0,
      output,
      nodes: this.nodes,
      ...(options.creaseDegrees === undefined
        ? {}
        : { shading: { creaseDegrees: options.creaseDegrees } }),
    });
    const stats = recipeStats(recipe);
    if (stats.leaves > browserModelRecipeLimits.maxExpandedLeaves)
      this.fail(
        `${stats.leaves} leaves exceed ${browserModelRecipeLimits.maxExpandedLeaves}.`,
      );
    if (stats.depth > browserModelRecipeLimits.maxDepth)
      this.fail(
        `depth ${stats.depth} exceeds ${browserModelRecipeLimits.maxDepth}.`,
      );
    const fit = (point: DetailVec3): DetailVec3 => {
      let at = options.tilt
        ? applyTransform(point, { rotation: options.tilt })
        : point;
      for (const stretch of stretches)
        at = [at[0] * stretch[0], at[1] * stretch[1], at[2] * stretch[2]];
      return v3(
        at[0] * fitScale[0] + position[0],
        at[1] * fitScale[1] + position[1],
        at[2] * fitScale[2] + position[2],
      );
    };
    return {
      recipe,
      stats,
      anchors: this.anchors.map(({ name, position: at }) => ({
        name,
        position: fit(at),
      })),
      slots: [...this.slots.values()]
        .filter(({ parts }) => parts.length)
        .map(({ parts: _parts, ...slot }) => slot),
    };
  }
}

/** Count nodes, expanded leaves, slots, depth, compose inputs and copies. */
export function recipeStats(recipe: BrowserModelRecipe): DetailRecipeStats {
  const byId = new Map(recipe.nodes.map((node) => [node.id, node]));
  const leaves = new Map<string, number>();
  const depths = new Map<string, number>();
  const inputsOf = (node: BrowserModelNode): string[] =>
    node.kind === "compose"
      ? node.inputs
      : node.kind === "boolean"
        ? node.operands
        : "input" in node
          ? [node.input]
          : [];
  const leafCount = (id: string): number => {
    const cached = leaves.get(id);
    if (cached !== undefined) return cached;
    const node = byId.get(id)!;
    let count: number;
    if (node.kind === "compose" || node.kind === "boolean")
      count = inputsOf(node).reduce(
        (total, input) => total + leafCount(input),
        0,
      );
    else if (
      node.kind === "linear-array" ||
      node.kind === "path-array" ||
      node.kind === "radial-array"
    )
      count = node.count * leafCount(node.input);
    else if (node.kind === "instances")
      count = node.transforms.length * leafCount(node.input);
    else if ("input" in node) count = leafCount(node.input);
    else count = 1;
    leaves.set(id, count);
    return count;
  };
  const depthOf = (id: string): number => {
    const cached = depths.get(id);
    if (cached !== undefined) return cached;
    const inputs = inputsOf(byId.get(id)!);
    const depth = inputs.length ? 1 + Math.max(...inputs.map(depthOf)) : 1;
    depths.set(id, depth);
    return depth;
  };
  let maxComposeInputs = 0;
  let maxCopies = 0;
  for (const node of recipe.nodes) {
    if (node.kind === "compose")
      maxComposeInputs = Math.max(maxComposeInputs, node.inputs.length);
    if (
      node.kind === "linear-array" ||
      node.kind === "path-array" ||
      node.kind === "radial-array"
    )
      maxCopies = Math.max(maxCopies, node.count);
    if (node.kind === "instances")
      maxCopies = Math.max(maxCopies, node.transforms.length);
  }
  return {
    nodes: recipe.nodes.length,
    leaves: leafCount(recipe.output),
    slots: recipe.nodes.filter(({ kind }) => kind === "material").length,
    depth: depthOf(recipe.output),
    maxComposeInputs,
    maxCopies,
  };
}

/** Resolve a slot's color from the spec palette by its role. */
export function paletteColor(
  params: DetailGeneratorParams,
  role: DetailSlotRole,
  fallback: string,
) {
  if (role === "fixed") return fallback;
  return params.palette?.[role]?.toLowerCase() ?? fallback;
}

/**
 * Apply a recipe transform to a point: scale, then Three.js XYZ Euler
 * rotation (radians), then translation, exactly as the kernel does.
 */
export function applyTransform(
  point: DetailVec3,
  { position, rotation, scale }: DetailTransform,
): DetailVec3 {
  let [x, y, z] = point;
  if (scale) {
    x *= scale[0];
    y *= scale[1];
    z *= scale[2];
  }
  if (rotation) {
    const [ax, ay, az] = rotation;
    // Z, then Y, then X: the column order of R = Rx * Ry * Rz.
    let c = Math.cos(az);
    let s = Math.sin(az);
    [x, y] = [c * x - s * y, s * x + c * y];
    c = Math.cos(ay);
    s = Math.sin(ay);
    [x, z] = [c * x + s * z, -s * x + c * z];
    c = Math.cos(ax);
    s = Math.sin(ax);
    [y, z] = [c * y - s * z, s * y + c * z];
  }
  if (position) {
    x += position[0];
    y += position[1];
    z += position[2];
  }
  return [x, y, z];
}

/**
 * Euler rotation (radians) that turns +Y toward the horizontal heading
 * `azimuth` (0 = +X, toward +Z as it grows) by `tilt`, after spinning the
 * part about its own axis by `spin`.
 */
export function tiltToward(
  azimuth: number,
  tilt: number,
  spin = 0,
): DetailVec3 {
  // R = Ry(-azimuth) * Rz(-tilt) * Ry(spin) expressed as XYZ Euler angles.
  const matrix = multiply(
    multiply(rotationY(-azimuth), rotationZ(-tilt)),
    rotationY(spin),
  );
  return eulerXYZ(matrix);
}

/** Euler rotation that turns +X toward heading `azimuth` and pitch `pitch`. */
export function headingPitch(
  azimuth: number,
  pitch: number,
  roll = 0,
): DetailVec3 {
  const matrix = multiply(
    multiply(rotationY(-azimuth), rotationZ(pitch)),
    rotationX(roll),
  );
  return eulerXYZ(matrix);
}

type Matrix3 = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

function rotationX(angle: number): Matrix3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}
function rotationY(angle: number): Matrix3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}
function rotationZ(angle: number): Matrix3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
function multiply(a: Matrix3, b: Matrix3): Matrix3 {
  const out = new Array(9).fill(0) as Matrix3;
  for (let row = 0; row < 3; row += 1)
    for (let column = 0; column < 3; column += 1)
      for (let k = 0; k < 3; k += 1)
        out[row * 3 + column] += a[row * 3 + k] * b[k * 3 + column];
  return out;
}
/** Three.js Euler XYZ decomposition of a rotation matrix (row-major). */
function eulerXYZ(m: Matrix3): DetailVec3 {
  const y = Math.asin(clamp(m[2], -1, 1));
  if (Math.abs(m[2]) < 0.9999999)
    return [Math.atan2(-m[5], m[8]), y, Math.atan2(-m[1], m[0])];
  return [Math.atan2(m[7], m[4]), y, 0];
}

// ---- Mesh helpers --------------------------------------------------------

type Mesh = { vertices: DetailVec3[]; triangles: [number, number, number][] };

const ICOSAHEDRON: Mesh = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  const raw: DetailVec3[] = [
    [-1, t, 0],
    [1, t, 0],
    [-1, -t, 0],
    [1, -t, 0],
    [0, -1, t],
    [0, 1, t],
    [0, -1, -t],
    [0, 1, -t],
    [t, 0, -1],
    [t, 0, 1],
    [-t, 0, -1],
    [-t, 0, 1],
  ];
  return {
    vertices: raw.map((point) => {
      const length = Math.hypot(...point);
      return point.map((value) => value / length) as DetailVec3;
    }),
    triangles: [
      [0, 11, 5],
      [0, 5, 1],
      [0, 1, 7],
      [0, 7, 10],
      [0, 10, 11],
      [1, 5, 9],
      [5, 11, 4],
      [11, 10, 2],
      [10, 7, 6],
      [7, 1, 8],
      [3, 9, 4],
      [3, 4, 2],
      [3, 2, 6],
      [3, 6, 8],
      [3, 8, 9],
      [4, 9, 5],
      [2, 4, 11],
      [6, 2, 10],
      [8, 6, 7],
      [9, 8, 1],
    ],
  };
})();

/** Unit icosphere (radius 1); detail 0 has 20 faces, 1 has 80, 2 has 320. */
export function icosphere(detail: 0 | 1 | 2): Mesh {
  let vertices = ICOSAHEDRON.vertices.map((point) => [...point] as DetailVec3);
  let triangles = ICOSAHEDRON.triangles.map(
    (face) => [...face] as [number, number, number],
  );
  for (let level = 0; level < detail; level += 1) {
    const cache = new Map<string, number>();
    const midpoint = (a: number, b: number) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const known = cache.get(key);
      if (known !== undefined) return known;
      const point = vertices[a].map(
        (value, axis) => (value + vertices[b][axis]) / 2,
      );
      const length = Math.hypot(...point);
      vertices.push(point.map((value) => value / length) as DetailVec3);
      cache.set(key, vertices.length - 1);
      return vertices.length - 1;
    };
    const next: [number, number, number][] = [];
    for (const [a, b, c] of triangles) {
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    triangles = next;
    vertices = [...vertices];
  }
  return { vertices, triangles };
}

/** Flip every triangle when the shell encloses negative volume. */
export function orientOutward(mesh: Mesh): Mesh {
  let volume = 0;
  for (const [a, b, c] of mesh.triangles) {
    const [ax, ay, az] = mesh.vertices[a];
    const [bx, by, bz] = mesh.vertices[b];
    const [cx, cy, cz] = mesh.vertices[c];
    volume +=
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);
  }
  return volume >= 0
    ? mesh
    : {
        vertices: mesh.vertices,
        triangles: mesh.triangles.map(([a, b, c]) => [a, c, b]),
      };
}

/** Map every vertex, keeping the triangles. */
export function mapMesh(
  mesh: Mesh,
  change: (point: DetailVec3, index: number) => DetailVec3,
): Mesh {
  return { triangles: mesh.triangles, vertices: mesh.vertices.map(change) };
}

export type { Mesh as DetailMesh };

/**
 * Displace a unit sphere mesh along its own radial directions only. Each
 * vertex keeps its direction, so a star-shaped surface can never fold onto
 * itself (non-radial jitter self-intersected in the prototypes).
 */
export function radialJitter(
  mesh: Mesh,
  radius: (direction: DetailVec3, index: number) => number,
): Mesh {
  return {
    triangles: mesh.triangles,
    vertices: mesh.vertices.map((direction, index) => {
      const length = Math.max(0.05, radius(direction, index));
      return [
        direction[0] * length,
        direction[1] * length,
        direction[2] * length,
      ];
    }),
  };
}
