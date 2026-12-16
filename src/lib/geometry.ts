import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Entity } from "./protocol";
import type { LocalBounds } from "./scene-transform";
import { GENERATED_SURFACE_ATTRIBUTE } from "./generated-materials";
import { SURFACE_DECAL_LIFT } from "./surface-decals";
import { RAMP_VERTICES, RAMP_TRIANGLES } from "./walkable-ramp";
import { proceduralKitPieces } from "./procedural-kit";

const DEFAULT_CUSTOM_ROUGHNESS = 0.76;
const DEFAULT_CUSTOM_METALNESS = 0.02;
const MIN_SPHERE_SEGMENTS = 8;
const MAX_SPHERE_SEGMENTS = 28;
/** Refined custom sphere parts: 28 x 14, independent of the part's scale. */
const CUSTOM_PART_SPHERE_SEGMENTS = MAX_SPHERE_SEGMENTS;

/**
 * Longitude segments for a refined unit sphere scaled to `partRadius`.
 * Small parts (mushroom spots, berries) need far fewer triangles than a
 * canopy. Rounding to a multiple of four keeps vertices on both axis extremes,
 * so an axis-aligned part keeps its exact bounds at every tessellation.
 * Only built-in recipe parts use this. The radius is in recipe units: the
 * entity's transform scale is not considered, because one shared build
 * serves every scale. A built-in object scaled far up (10x) therefore shows
 * its small parts, such as mushroom spots, at 16 segments.
 */
export function proceduralSphereSegments(partRadius: number): number {
  const radius = Number.isFinite(partRadius) ? Math.max(0, partRadius) : 1;
  const target = Math.min(
    MAX_SPHERE_SEGMENTS,
    Math.max(MIN_SPHERE_SEGMENTS, Math.round(8 + 24 * Math.sqrt(radius))),
  );
  return Math.max(MIN_SPHERE_SEGMENTS, Math.round(target / 4) * 4);
}

/** A run of merged procedural vertices that share one part color. */
export interface ProceduralColorSlot {
  readonly start: number;
  readonly count: number;
  /** A fixed part color, or undefined when the part follows `entity.color`. */
  readonly color: string | undefined;
  /**
   * Linear multiplier applied to the slot's color, tint included, so a
   * recolor keeps every tone of a multi-tone part in proportion. Absent
   * means 1. A slot that follows `entity.color` still counts as that color.
   */
  readonly shade?: number;
}

/**
 * One untransformed primitive mesh, built only when a consumer needs it.
 * Primitives with the same key have identical vertices, so a consumer that
 * only reads positions can reuse one build per key.
 */
interface ProceduralPrimitive {
  readonly key: string | undefined;
  create(): THREE.BufferGeometry;
}

const primitive = (
  key: string | undefined,
  create: () => THREE.BufferGeometry,
): ProceduralPrimitive => ({ key, create });

/**
 * Receives one primitive of a procedural recipe with its part transform,
 * fixed color (undefined follows the entity color), authored surface and
 * color shade (1 when absent).
 */
type ProceduralPartSink = (
  g: ProceduralPrimitive,
  p?: number[],
  s?: number[],
  color?: string,
  r?: number[],
  surface?: readonly [roughness: number, metalness: number],
  shade?: number,
) => void;

/**
 * Walk a procedural recipe's primitives in authored order. entityGeometry
 * merges them into one mesh and proceduralRecipeBounds only measures them, so
 * both always describe the same shape. Asset and generated recipes walk the
 * placeholder orb. `onCustomPart` runs after each custom part's primitive.
 */
function emitProceduralParts(
  recipe: Entity["geometry"],
  sink: ProceduralPartSink,
  onCustomPart?: () => void,
): void {
  let emitted = 0;
  const add: ProceduralPartSink = (...primitive) => {
    emitted++;
    sink(...primitive);
  };
  const coarse = recipe?.detail === "coarse";
  const segments = coarse ? 6 : 28;
  const segmentSides = coarse ? 6 : 16;
  const torusTubeSegments = coarse ? 6 : 14;
  // Equal latitude and longitude steps: the side silhouette keeps the same
  // angular resolution as the top silhouette instead of doubling it.
  const sphereGeometry = (longitude: number) => {
    const width = coarse ? segments : longitude;
    const height = coarse ? segments : longitude / 2;
    return primitive(
      `sphere:${width}:${height}`,
      () => new THREE.SphereGeometry(1, width, height),
    );
  };
  const sphere = (
    p: number[],
    s: number[],
    c?: string,
    surface?: readonly [number, number],
  ) =>
    // Built-in parts have constant scales, so sizing them by part radius
    // never changes a recipe's vertex count between edits.
    add(
      sphereGeometry(proceduralSphereSegments(Math.max(...s.map(Math.abs)))),
      p,
      s,
      c,
      [0, 0, 0],
      surface,
    );
  const cylinder = (
    p: number[],
    s: number[],
    c?: string,
    surface?: readonly [number, number],
  ) =>
    add(
      primitive(
        `cylinder:0.65:${segments}`,
        () => new THREE.CylinderGeometry(0.65, 1, 1, segments),
      ),
      p,
      s,
      c,
      [0, 0, 0],
      surface,
    );
  const segment = (
    from: [number, number, number],
    to: [number, number, number],
    radius: number,
    c: string,
    surface?: readonly [number, number],
  ) => {
    const create = () => {
      const start = new THREE.Vector3(...from);
      const end = new THREE.Vector3(...to);
      const direction = new THREE.Vector3().subVectors(end, start);
      const midpoint = new THREE.Vector3()
        .addVectors(start, end)
        .multiplyScalar(0.5);
      const geometry = new THREE.CylinderGeometry(
        radius,
        radius,
        direction.length(),
        segmentSides,
      );
      geometry.applyMatrix4(
        new THREE.Matrix4().compose(
          midpoint,
          new THREE.Quaternion().setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            direction.normalize(),
          ),
          new THREE.Vector3(1, 1, 1),
        ),
      );
      return geometry;
    };
    add(
      primitive(undefined, create),
      [0, 0, 0],
      [1, 1, 1],
      c,
      [0, 0, 0],
      surface,
    );
  };
  // Refined built-in kinds draw their designed kit (procedural-kit.ts),
  // which fills the same bounds; coarse previews keep the recipes below.
  const kit = coarse ? undefined : proceduralKitPieces(recipe?.kind);
  for (const piece of kit ?? [])
    add(
      primitive(piece.key, piece.create),
      undefined,
      undefined,
      piece.color,
      undefined,
      piece.surface,
      piece.shade,
    );
  switch (recipe?.kind) {
    case "tree":
      if (kit) break;
      cylinder([0, 0.8, 0], [0.2, 1.6, 0.2], "#98775a");
      sphere([0, 2, 0], [0.95, 1.05, 0.9]);
      if (!coarse) {
        sphere([-0.55, 1.65, 0.15], [0.6, 0.75, 0.6]);
        sphere([0.55, 1.9, 0.15], [0.55, 0.7, 0.55]);
      }
      break;
    case "mushroom":
      if (kit) break;
      cylinder([0, 0.7, 0], [0.25, 1.4, 0.25], "#f6ebd3");
      sphere([0, 1.5, 0], [1.15, 0.65, 1.15]);
      if (!coarse)
        for (let i = 0; i < 7; i++)
          sphere(
            [
              Math.cos(i * 2.4) * 0.7,
              1.94 + Math.sin(i) * 0.05,
              Math.sin(i * 2.4) * 0.7,
            ],
            [0.13, 0.045, 0.13],
            "#fff1de",
          );
      break;
    case "platform":
      if (kit) break;
      add(
        primitive(
          "platform-base",
          () => new THREE.BoxGeometry(1, 0.45, 1, 2, 2, 2),
        ),
        [0, 0.2, 0],
      );
      add(
        primitive("platform-top", () => new THREE.BoxGeometry(0.9, 0.1, 0.9)),
        [0, 0.47, 0],
        [1, 1, 1],
        "#fff2cf",
      );
      break;
    case "ramp":
      add(
        primitive("ramp", () => {
          const ramp = new THREE.BufferGeometry();
          ramp.setAttribute(
            "position",
            new THREE.Float32BufferAttribute(
              RAMP_TRIANGLES.flatMap((index) => RAMP_VERTICES[index]),
              3,
            ),
          );
          ramp.computeVertexNormals();
          return ramp;
        }),
      );
      break;
    case "decal": {
      const { shape, width, height } = recipe;
      const geometry = primitive(`decal:${shape}`, () =>
        shape === "rectangle"
          ? new THREE.PlaneGeometry(1, 1, 8, 8)
          : shape === "ellipse"
            ? new THREE.CircleGeometry(0.5, 32)
            : new THREE.RingGeometry(0.29, 0.5, 32, 4),
      );
      add(geometry, [0, 0, SURFACE_DECAL_LIFT], [width, height, 1]);
      break;
    }
    case "arch":
      if (kit) break;
      for (const x of [-0.8, 0.8]) {
        cylinder([x, 1, 0], [0.24, 2, 0.25]);
        add(
          primitive("arch-base", () => new THREE.BoxGeometry(0.65, 0.2, 0.65)),
          [x, 0.1, 0],
        );
      }
      add(
        primitive(
          `arch-span:${torusTubeSegments}`,
          () =>
            new THREE.TorusGeometry(0.8, 0.23, torusTubeSegments, 28, Math.PI),
        ),
        [0, 1.85, 0],
      );
      if (!coarse)
        sphere([0, 2.75, 0], [0.16, 0.16, 0.16], "#f8d88d", [0.28, 0.65]);
      break;
    case "crystal":
      if (kit) break;
      add(
        primitive("crystal", () => new THREE.OctahedronGeometry(0.65, 0)),
        [0, 0.5, 0],
        [0.65, 1.25, 0.65],
        undefined,
        [0, 0, 0],
        [0.16, 0.14],
      );
      break;
    case "pond":
      if (kit) break;
      cylinder([0, 0.02, 0], [1.3, 0.055, 1], "#d3d7a8");
      cylinder([0, 0.06, 0], [1.2, 0.065, 0.9], undefined, [0.1, 0.08]);
      break;
    case "flower":
      if (kit) break;
      cylinder([0, 0.5, 0], [0.055, 1, 0.055], "#779963");
      for (let i = 0; i < (coarse ? 4 : 7); i++) {
        const a = (i * Math.PI * 2) / (coarse ? 4 : 7);
        sphere(
          [Math.cos(a) * 0.3, 1.04, Math.sin(a) * 0.3],
          [0.26, 0.15, 0.26],
        );
      }
      sphere([0, 1.12, 0], [0.19, 0.13, 0.19], "#ffdf92");
      sphere([0.19, 0.4, 0], [0.3, 0.08, 0.12], "#91b878");
      break;
    case "rock":
      if (kit) break;
      sphere([0, 0.35, 0], [0.7, 0.55, 0.6]);
      sphere([0.55, 0.18, 0.15], [0.35, 0.3, 0.4]);
      break;
    case "custom":
      break;
    default:
      sphere([0, 0.65, 0], [0.5, 0.5, 0.5], "#bceee0");
  }
  if (
    recipe &&
    recipe.kind !== "asset" &&
    recipe.kind !== "generated" &&
    recipe.kind !== "ramp" &&
    recipe.kind !== "decal"
  ) {
    for (const part of recipe.parts ?? []) {
      const partSurface: readonly [number, number] | undefined =
        part.roughness !== undefined || part.metalness !== undefined
          ? [
              part.roughness ?? DEFAULT_CUSTOM_ROUGHNESS,
              part.metalness ?? DEFAULT_CUSTOM_METALNESS,
            ]
          : undefined;
      if (part.shape === "segment") {
        segment(part.from, part.to, part.radius, part.color, partSurface);
      } else {
        const g =
          part.shape === "lathe"
            ? primitive(
                undefined,
                () =>
                  new THREE.LatheGeometry(
                    part.profile.map(
                      ([radius, height]) => new THREE.Vector2(radius, height),
                    ),
                    segments,
                  ),
              )
            : part.shape === "box"
              ? primitive("box", () => new THREE.BoxGeometry(1, 1, 1, 2, 2, 2))
              : part.shape === "cone"
                ? primitive(
                    `cone:${segments}`,
                    () => new THREE.ConeGeometry(1, 1, segments),
                  )
                : part.shape === "cylinder"
                  ? primitive(
                      `cylinder:1:${segments}`,
                      () => new THREE.CylinderGeometry(1, 1, 1, segments),
                    )
                  : part.shape === "torus"
                    ? primitive(
                        `torus:${torusTubeSegments}:${segments}`,
                        () =>
                          new THREE.TorusGeometry(
                            0.7,
                            0.25,
                            torusTubeSegments,
                            segments,
                          ),
                      )
                    : // An edit can resize a custom part. One fixed
                      // tessellation keeps its vertex count, so a resize
                      // morphs vertex for vertex instead of dissolving.
                      sphereGeometry(CUSTOM_PART_SPHERE_SEGMENTS);
        add(g, part.position, part.scale, part.color, part.rotation, partSurface);
      }
      onCustomPart?.();
    }
  }
  if (!emitted) sphere([0, 0.5, 0], [0.5, 0.5, 0.5]);
}

export function entityGeometry(
  entity: Entity,
  customPartVertexCounts?: number[],
  colorSlots?: ProceduralColorSlot[],
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const surfacePairs: number[] = [];
  let hasAuthoredSurface = false;
  let vertexOffset = 0;
  const tint =
    entity.geometry?.kind !== "asset" && entity.geometry?.kind !== "generated"
      ? entity.geometry?.tint
      : undefined;
  const add: ProceduralPartSink = (
    primitive,
    p = [0, 0, 0],
    s = [1, 1, 1],
    color,
    r = [0, 0, 0],
    surface,
    shade = 1,
  ) => {
    const g = primitive.create();
    let geometry = g.index ? g.toNonIndexed() : g;
    if (geometry !== g) g.dispose();
    geometry.deleteAttribute("uv");
    geometry.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(...p),
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(...(r as [number, number, number])),
        ),
        new THREE.Vector3(...s),
      ),
    );
    const c = new THREE.Color(tint ?? color ?? entity.color);
    if (shade !== 1) c.multiplyScalar(shade);
    const count = geometry.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < colors.length; i += 3) {
      colors[i] = c.r;
      colors[i + 1] = c.g;
      colors[i + 2] = c.b;
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    colorSlots?.push(
      shade === 1
        ? { start: vertexOffset, count, color: tint ?? color }
        : { start: vertexOffset, count, color: tint ?? color, shade },
    );
    vertexOffset += count;
    const roughness = surface ? surface[0] : DEFAULT_CUSTOM_ROUGHNESS;
    const metalness = surface ? surface[1] : DEFAULT_CUSTOM_METALNESS;
    if (surface) hasAuthoredSurface = true;
    for (let i = 0; i < count; i++) surfacePairs.push(roughness, metalness);
    parts.push(geometry);
  };
  emitProceduralParts(entity.geometry, add, () =>
    customPartVertexCounts?.push(parts.at(-1)!.getAttribute("position").count),
  );
  const merged = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  if (hasAuthoredSurface) {
    merged.setAttribute(
      GENERATED_SURFACE_ATTRIBUTE,
      new THREE.BufferAttribute(new Float32Array(surfacePairs), 2),
    );
  }
  merged.computeBoundingSphere();
  return merged;
}

// Untransformed positions of keyed primitives. Keys come from a small fixed
// set (tessellation levels and built-in parts), so this never grows large.
const primitivePositions = new Map<string, Float32Array>();

function positionsOf(geometry: THREE.BufferGeometry): Float32Array {
  const position = geometry.getAttribute("position");
  const values = new Float32Array(position.count * 3);
  for (let index = 0; index < position.count; index++) {
    values[index * 3] = position.getX(index);
    values[index * 3 + 1] = position.getY(index);
    values[index * 3 + 2] = position.getZ(index);
  }
  return values;
}

function primitivePositionsOf(primitive: ProceduralPrimitive): Float32Array {
  const known = primitive.key && primitivePositions.get(primitive.key);
  if (known) return known;
  const geometry = primitive.create();
  const values = positionsOf(geometry);
  geometry.dispose();
  if (primitive.key) primitivePositions.set(primitive.key, values);
  return values;
}

/**
 * Local bounds of the mesh entityGeometry builds for `recipe`, without
 * building it. Each primitive's vertices are transformed into a running box,
 * with no non-indexed copy, colors, surfaces or merge, and keyed primitives
 * are read from one shared build. The arithmetic matches
 * Vector3.applyMatrix4 and rounds to float32 like the merged mesh positions.
 * Navigation bounds call this for every changed recipe, on the main thread
 * and on the server.
 */
export function proceduralRecipeBounds(
  recipe: Entity["geometry"],
): LocalBounds | undefined {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  const matrix = new THREE.Matrix4();
  const translation = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  emitProceduralParts(
    recipe,
    (primitive, p = [0, 0, 0], s = [1, 1, 1], _color, r = [0, 0, 0]) => {
      const e = matrix.compose(
        translation.set(p[0], p[1], p[2]),
        rotation.setFromEuler(euler.set(r[0], r[1], r[2])),
        scale.set(s[0], s[1], s[2]),
      ).elements;
      const values = primitivePositionsOf(primitive);
      for (let index = 0; index < values.length; index += 3) {
        const x = values[index];
        const y = values[index + 1];
        const z = values[index + 2];
        const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
        const tx = Math.fround((e[0] * x + e[4] * y + e[8] * z + e[12]) * w);
        const ty = Math.fround((e[1] * x + e[5] * y + e[9] * z + e[13]) * w);
        const tz = Math.fround((e[2] * x + e[6] * y + e[10] * z + e[14]) * w);
        if (tx < minX) minX = tx;
        if (tx > maxX) maxX = tx;
        if (ty < minY) minY = ty;
        if (ty > maxY) maxY = ty;
        if (tz < minZ) minZ = tz;
        if (tz > maxZ) maxZ = tz;
      }
    },
  );
  const min: [number, number, number] = [minX, minY, minZ];
  const max: [number, number, number] = [maxX, maxY, maxZ];
  if (
    !min.every(Number.isFinite) ||
    !max.every(Number.isFinite) ||
    min.some((value, axis) => value > max[axis])
  )
    return undefined;
  return { min, max };
}

export interface FormationSnapshot {
  positions: Float32Array;
  colors: Float32Array;
}

function validTriplets(values: unknown): values is Float32Array {
  return (
    values instanceof Float32Array &&
    values.length > 0 &&
    values.length % 3 === 0 &&
    values.every((value) => Number.isFinite(value))
  );
}

type FormationAttribute =
  THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

function finiteAttribute(
  attribute: FormationAttribute | undefined,
  count: number,
  fallback: number,
) {
  const values = new Float32Array(count * 3);
  if (!attribute || attribute.count !== count || attribute.itemSize < 3) {
    values.fill(fallback);
    return values;
  }
  for (let index = 0; index < count; index++) {
    const targetIndex = index * 3;
    const x = attribute.getX(index);
    const y = attribute.getY(index);
    const z = attribute.getZ(index);
    values[targetIndex] = Number.isFinite(x) ? x : fallback;
    values[targetIndex + 1] = Number.isFinite(y) ? y : fallback;
    values[targetIndex + 2] = Number.isFinite(z) ? z : fallback;
  }
  return values;
}

function validFormationAttribute(
  attribute: FormationAttribute | undefined,
  count: number,
) {
  if (!attribute || attribute.count !== count || attribute.itemSize < 3)
    return false;
  for (let index = 0; index < count; index++) {
    if (
      !Number.isFinite(attribute.getX(index)) ||
      !Number.isFinite(attribute.getY(index)) ||
      !Number.isFinite(attribute.getZ(index))
    )
      return false;
  }
  return true;
}

/** How far a formation's morph has eased toward its target at `progress`. */
export function formationEase(progress: number) {
  if (!Number.isFinite(progress)) return 1;
  const clamped = Math.min(1, Math.max(0, progress));
  return clamped * clamped * (3 - 2 * clamped);
}

export function captureFormationSnapshot(
  geometry: THREE.BufferGeometry,
  progress: number,
): FormationSnapshot {
  const positionAttribute = geometry.getAttribute("position");
  const count = positionAttribute?.count ?? 0;
  const positions = finiteAttribute(positionAttribute, count, 0);
  const colors = finiteAttribute(geometry.getAttribute("color"), count, 1);
  const fromPositions = finiteAttribute(
    geometry.getAttribute("aFrom"),
    count,
    0,
  );
  const fromColors = finiteAttribute(
    geometry.getAttribute("aFromColor"),
    count,
    1,
  );
  const fromPositionAttribute = geometry.getAttribute("aFrom");
  const fromColorAttribute = geometry.getAttribute("aFromColor");
  const positionSource = validFormationAttribute(fromPositionAttribute, count)
    ? fromPositions
    : positions;
  const colorSource = validFormationAttribute(fromColorAttribute, count)
    ? fromColors
    : colors;
  const ease = formationEase(progress);
  if (ease === 0)
    return {
      positions: positionSource.slice(),
      colors: colorSource.slice(),
    };
  if (ease === 1)
    return { positions: positions.slice(), colors: colors.slice() };
  const visiblePositions = new Float32Array(positions.length);
  const visibleColors = new Float32Array(colors.length);
  for (let index = 0; index < positions.length; index++)
    visiblePositions[index] =
      positionSource[index] + (positions[index] - positionSource[index]) * ease;
  for (let index = 0; index < colors.length; index++)
    visibleColors[index] =
      colorSource[index] + (colors[index] - colorSource[index]) * ease;
  return { positions: visiblePositions, colors: visibleColors };
}

export function addFormationSource(
  geometry: THREE.BufferGeometry,
  previous?: Float32Array | FormationSnapshot,
) {
  const position = geometry.getAttribute("position");
  const count = position?.count ?? 0;
  const targetPositions = finiteAttribute(position, count, 0);
  const targetColors = finiteAttribute(
    geometry.getAttribute("color"),
    count,
    1,
  );
  const snapshot =
    previous && !(previous instanceof Float32Array) ? previous : undefined;
  const previousPositions = snapshot?.positions ?? previous;
  const previousColors = snapshot?.colors;
  const hasPreviousPositions = validTriplets(previousPositions);
  const hasPreviousColors = validTriplets(previousColors);
  const previousPositionCount = hasPreviousPositions
    ? previousPositions.length / 3
    : 0;
  const previousColorCount = hasPreviousColors ? previousColors.length / 3 : 0;
  const matchingPreviousColors =
    snapshot &&
    hasPreviousPositions &&
    hasPreviousColors &&
    previousColorCount === previousPositionCount;
  const source = new Float32Array(targetPositions.length);
  const sourceColors = new Float32Array(targetColors.length);
  sourceColors.set(targetColors);
  for (let index = 0; index < count; index++) {
    const targetIndex = index * 3;
    if (hasPreviousPositions) {
      const sourceCount = previousPositionCount;
      const sourceIndex = (index % Math.max(1, sourceCount)) * 3;
      source[targetIndex] = previousPositions[sourceIndex];
      source[targetIndex + 1] = previousPositions[sourceIndex + 1];
      source[targetIndex + 2] = previousPositions[sourceIndex + 2];
    } else if (!previous) {
      const y = count ? 1 - (2 * (index + 0.5)) / count : 0;
      const a = index * 2.399963;
      const r = Math.sqrt(Math.max(0, 1 - y * y)) * 0.58;
      source[targetIndex] = Math.cos(a) * r;
      source[targetIndex + 1] = y * 0.58 + 0.7;
      source[targetIndex + 2] = Math.sin(a) * r;
    } else {
      source[targetIndex] = targetPositions[targetIndex];
      source[targetIndex + 1] = targetPositions[targetIndex + 1];
      source[targetIndex + 2] = targetPositions[targetIndex + 2];
    }
    if (matchingPreviousColors && previousColors) {
      const sourceIndex = (index % previousColorCount) * 3;
      sourceColors[targetIndex] = previousColors[sourceIndex];
      sourceColors[targetIndex + 1] = previousColors[sourceIndex + 1];
      sourceColors[targetIndex + 2] = previousColors[sourceIndex + 2];
    }
  }
  geometry.setAttribute("aFrom", new THREE.BufferAttribute(source, 3));
  geometry.setAttribute(
    "aFromColor",
    new THREE.BufferAttribute(sourceColors, 3),
  );
  return geometry;
}
export function terrainValue(x: number, y: number, z: number) {
  return (
    Math.sin(x * 2.3 + Math.cos(z * 3.1)) * Math.cos(y * 2.8 - z) +
    Math.sin(z * 4 + x * 1.3) * 0.32 +
    Math.sin(y * 7 - z * 4) * 0.15
  );
}
