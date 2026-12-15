import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Entity } from "./protocol";
import { GENERATED_SURFACE_ATTRIBUTE } from "./generated-materials";
import { SURFACE_DECAL_LIFT } from "./surface-decals";
import { RAMP_VERTICES, RAMP_TRIANGLES } from "./walkable-ramp";

const DEFAULT_CUSTOM_ROUGHNESS = 0.76;
const DEFAULT_CUSTOM_METALNESS = 0.02;
const MIN_SPHERE_SEGMENTS = 8;
const MAX_SPHERE_SEGMENTS = 28;

/**
 * Longitude segments for a refined unit sphere scaled to `partRadius`.
 * Small parts (mushroom spots, berries) need far fewer triangles than a
 * canopy. Rounding to a multiple of four keeps vertices on both axis extremes,
 * so an axis-aligned part keeps its exact bounds at every tessellation.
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
  const coarse = entity.geometry?.detail === "coarse";
  const segments = coarse ? 6 : 28;
  const segmentSides = coarse ? 6 : 16;
  const torusTubeSegments = coarse ? 6 : 14;
  const sphereGeometry = (scale: readonly number[]) => {
    if (coarse) return new THREE.SphereGeometry(1, segments, segments);
    // Equal latitude and longitude steps: the side silhouette keeps the same
    // angular resolution as the top silhouette instead of doubling it.
    const longitude = proceduralSphereSegments(
      Math.max(...scale.map(Math.abs)),
    );
    return new THREE.SphereGeometry(1, longitude, longitude / 2);
  };
  const add = (
    g: THREE.BufferGeometry,
    p = [0, 0, 0],
    s = [1, 1, 1],
    color?: string,
    r = [0, 0, 0],
    surface?: readonly [roughness: number, metalness: number],
  ) => {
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
    const count = geometry.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < colors.length; i += 3) {
      colors[i] = c.r;
      colors[i + 1] = c.g;
      colors[i + 2] = c.b;
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    colorSlots?.push({ start: vertexOffset, count, color: tint ?? color });
    vertexOffset += count;
    const roughness = surface ? surface[0] : DEFAULT_CUSTOM_ROUGHNESS;
    const metalness = surface ? surface[1] : DEFAULT_CUSTOM_METALNESS;
    if (surface) hasAuthoredSurface = true;
    for (let i = 0; i < count; i++) surfacePairs.push(roughness, metalness);
    parts.push(geometry);
  };
  const sphere = (
    p: number[],
    s: number[],
    c?: string,
    surface?: readonly [number, number],
  ) => add(sphereGeometry(s), p, s, c, [0, 0, 0], surface);
  const cylinder = (
    p: number[],
    s: number[],
    c?: string,
    surface?: readonly [number, number],
  ) =>
    add(
      new THREE.CylinderGeometry(0.65, 1, 1, segments),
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
    add(geometry, [0, 0, 0], [1, 1, 1], c, [0, 0, 0], surface);
  };
  switch (entity.geometry?.kind) {
    case "tree":
      cylinder([0, 0.8, 0], [0.2, 1.6, 0.2], "#98775a");
      sphere([0, 2, 0], [0.95, 1.05, 0.9]);
      if (!coarse) {
        sphere([-0.55, 1.65, 0.15], [0.6, 0.75, 0.6]);
        sphere([0.55, 1.9, 0.15], [0.55, 0.7, 0.55]);
      }
      break;
    case "mushroom":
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
      add(new THREE.BoxGeometry(1, 0.45, 1, 2, 2, 2), [0, 0.2, 0]);
      add(
        new THREE.BoxGeometry(0.9, 0.1, 0.9),
        [0, 0.47, 0],
        [1, 1, 1],
        "#fff2cf",
      );
      break;
    case "ramp": {
      const ramp = new THREE.BufferGeometry();
      ramp.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(
          RAMP_TRIANGLES.flatMap((index) => RAMP_VERTICES[index]),
          3,
        ),
      );
      ramp.computeVertexNormals();
      add(ramp);
      break;
    }
    case "decal": {
      const { shape, width, height } = entity.geometry;
      const geometry =
        shape === "rectangle"
          ? new THREE.PlaneGeometry(1, 1, 8, 8)
          : shape === "ellipse"
            ? new THREE.CircleGeometry(0.5, 32)
            : new THREE.RingGeometry(0.29, 0.5, 32, 4);
      add(geometry, [0, 0, SURFACE_DECAL_LIFT], [width, height, 1]);
      break;
    }
    case "arch":
      for (const x of [-0.8, 0.8]) {
        cylinder([x, 1, 0], [0.24, 2, 0.25]);
        add(new THREE.BoxGeometry(0.65, 0.2, 0.65), [x, 0.1, 0]);
      }
      add(
        new THREE.TorusGeometry(0.8, 0.23, torusTubeSegments, 28, Math.PI),
        [0, 1.85, 0],
      );
      if (!coarse)
        sphere([0, 2.75, 0], [0.16, 0.16, 0.16], "#f8d88d", [0.28, 0.65]);
      break;
    case "crystal":
      add(
        new THREE.OctahedronGeometry(0.65, 0),
        [0, 0.5, 0],
        [0.65, 1.25, 0.65],
        undefined,
        [0, 0, 0],
        [0.16, 0.14],
      );
      break;
    case "pond":
      cylinder([0, 0.02, 0], [1.3, 0.055, 1], "#d3d7a8");
      cylinder([0, 0.06, 0], [1.2, 0.065, 0.9], undefined, [0.1, 0.08]);
      break;
    case "flower":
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
      sphere([0, 0.35, 0], [0.7, 0.55, 0.6]);
      sphere([0.55, 0.18, 0.15], [0.35, 0.3, 0.4]);
      break;
    case "custom":
      break;
    default:
      sphere([0, 0.65, 0], [0.5, 0.5, 0.5], "#bceee0");
  }
  if (
    entity.geometry &&
    entity.geometry.kind !== "asset" &&
    entity.geometry.kind !== "generated" &&
    entity.geometry.kind !== "ramp" &&
    entity.geometry.kind !== "decal"
  ) {
    for (const part of entity.geometry.parts ?? []) {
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
            ? new THREE.LatheGeometry(
                part.profile.map(
                  ([radius, height]) => new THREE.Vector2(radius, height),
                ),
                segments,
              )
            : part.shape === "box"
              ? new THREE.BoxGeometry(1, 1, 1, 2, 2, 2)
              : part.shape === "cone"
                ? new THREE.ConeGeometry(1, 1, segments)
                : part.shape === "cylinder"
                  ? new THREE.CylinderGeometry(1, 1, 1, segments)
                  : part.shape === "torus"
                    ? new THREE.TorusGeometry(
                        0.7,
                        0.25,
                        torusTubeSegments,
                        segments,
                      )
                    : sphereGeometry(part.scale);
        add(g, part.position, part.scale, part.color, part.rotation, partSurface);
      }
      customPartVertexCounts?.push(
        parts.at(-1)!.getAttribute("position").count,
      );
    }
  }
  if (!parts.length) sphere([0, 0.5, 0], [0.5, 0.5, 0.5]);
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

function formationEase(progress: number) {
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
