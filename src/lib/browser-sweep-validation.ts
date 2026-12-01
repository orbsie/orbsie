import {
  BROWSER_MESH_EPSILON,
  BROWSER_MESH_INVALID_ERROR,
  validateBrowserMesh,
} from "./browser-mesh-validation";
import { BrowserModelGeometryError } from "./browser-modeling-errors";

export const MAX_BROWSER_SWEEP_PATH_POINTS = 63;

type Vec3 = readonly [number, number, number];
type MutableVec3 = [number, number, number];
type Triangle = [number, number, number];
type Profile = readonly [number, number];

export interface BrowserSweepMesh {
  readonly vertices: Float32Array;
  readonly triangles: Uint32Array;
}

function invalid(): never {
  throw new BrowserModelGeometryError(BROWSER_MESH_INVALID_ERROR);
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function subtract(a: Vec3, b: Vec3): MutableVec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): MutableVec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function length(value: Vec3): number {
  return Math.sqrt(dot(value, value));
}

function normalize(value: Vec3): MutableVec3 {
  const magnitude = length(value);
  if (!Number.isFinite(magnitude) || magnitude <= BROWSER_MESH_EPSILON)
    invalid();
  return [value[0] / magnitude, value[1] / magnitude, value[2] / magnitude];
}

function addScaled(a: Vec3, b: Vec3, scale: number): MutableVec3 {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
}

function rotateAroundAxis(
  value: Vec3,
  axis: Vec3,
  sin: number,
  cos: number,
): MutableVec3 {
  const axisCross = cross(axis, value);
  const axisDot = dot(axis, value);
  return [
    value[0] * cos + axisCross[0] * sin + axis[0] * axisDot * (1 - cos),
    value[1] * cos + axisCross[1] * sin + axis[1] * axisDot * (1 - cos),
    value[2] * cos + axisCross[2] * sin + axis[2] * axisDot * (1 - cos),
  ];
}

function chooseInitialNormal(tangent: Vec3): MutableVec3 {
  const axes: Vec3[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  axes.sort(
    (first, second) =>
      Math.abs(dot(first, tangent)) - Math.abs(dot(second, tangent)),
  );
  const projection = tangent.map(
    (value) => value * dot(axes[0], tangent),
  ) as MutableVec3;
  return normalize(subtract(axes[0], projection));
}

function signedVolume(
  vertices: Float32Array,
  triangles: readonly Triangle[],
): number {
  let result = 0;
  for (const [aIndex, bIndex, cIndex] of triangles) {
    const a: Vec3 = [
      vertices[aIndex * 3],
      vertices[aIndex * 3 + 1],
      vertices[aIndex * 3 + 2],
    ];
    const b: Vec3 = [
      vertices[bIndex * 3],
      vertices[bIndex * 3 + 1],
      vertices[bIndex * 3 + 2],
    ];
    const c: Vec3 = [
      vertices[cIndex * 3],
      vertices[cIndex * 3 + 1],
      vertices[cIndex * 3 + 2],
    ];
    result += dot(a, cross(b, c)) / 6;
  }
  return result;
}

function reverseWinding(triangles: Triangle[]): void {
  for (const triangle of triangles)
    [triangle[1], triangle[2]] = [triangle[2], triangle[1]];
}

export function browserSweepMeshCounts(pathPoints: number) {
  return {
    vertices: pathPoints * 4,
    triangles: pathPoints * 8 - 4,
  };
}

/** Build a closed rectangular-profile sweep; profile widths/depths are full dimensions. */
export function validateBrowserSweep(
  pathInput: readonly (readonly [number, number, number])[],
  profilesInput: readonly Profile[],
): BrowserSweepMesh {
  if (
    pathInput.length < 2 ||
    pathInput.length > MAX_BROWSER_SWEEP_PATH_POINTS ||
    profilesInput.length !== pathInput.length
  )
    invalid();

  const path = pathInput.map((source) => {
    if (!Array.isArray(source) || source.length !== 3) invalid();
    const point: MutableVec3 = [
      Math.fround(source[0]),
      Math.fround(source[1]),
      Math.fround(source[2]),
    ];
    if (point.some((value) => !Number.isFinite(value) || Math.abs(value) > 100))
      invalid();
    return point;
  });
  const pointKeys = new Set<string>();
  for (const point of path) {
    const key = point.join(",");
    if (pointKeys.has(key)) invalid();
    pointKeys.add(key);
  }

  const profiles = profilesInput.map((profile) => {
    if (
      !Array.isArray(profile) ||
      profile.length !== 2 ||
      profile.some(
        (value) =>
          !Number.isFinite(value) ||
          value <= BROWSER_MESH_EPSILON ||
          value > 100,
      )
    )
      invalid();
    return [Math.fround(profile[0]), Math.fround(profile[1])] as const;
  });

  const segmentTangents: MutableVec3[] = [];
  for (let index = 0; index < path.length - 1; index += 1)
    segmentTangents.push(normalize(subtract(path[index + 1], path[index])));
  for (let index = 0; index < segmentTangents.length - 1; index += 1)
    if (dot(segmentTangents[index], segmentTangents[index + 1]) <= -1 + 1e-5)
      invalid();

  const tangents: MutableVec3[] = path.map((_, index) => {
    if (index === 0) return [...segmentTangents[0]];
    if (index === path.length - 1) return [...segmentTangents.at(-1)!];
    return normalize(
      addScaled(segmentTangents[index - 1], segmentTangents[index], 1),
    );
  });
  const normals: MutableVec3[] = [chooseInitialNormal(tangents[0])];
  const binormals: MutableVec3[] = [normalize(cross(tangents[0], normals[0]))];
  for (let index = 1; index < path.length; index += 1) {
    const previousTangent = tangents[index - 1];
    const tangent = tangents[index];
    const axis = cross(previousTangent, tangent);
    const sin = length(axis);
    const cos = Math.max(-1, Math.min(1, dot(previousTangent, tangent)));
    if (sin <= BROWSER_MESH_EPSILON) {
      if (cos < 0) invalid();
      normals.push([...normals[index - 1]]);
    } else {
      const transported = rotateAroundAxis(
        normals[index - 1],
        normalize(axis),
        sin,
        cos,
      );
      const projected = subtract(
        transported,
        tangent.map(
          (value) => value * dot(transported, tangent),
        ) as MutableVec3,
      );
      normals.push(normalize(projected));
    }
    binormals.push(normalize(cross(tangent, normals[index])));
  }

  const counts = browserSweepMeshCounts(path.length);
  const vertices = new Float32Array(counts.vertices * 3);
  const triangles: Triangle[] = [];
  const ringIndex = (pathIndex: number, corner: number) =>
    pathIndex * 4 + corner;
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;
  for (let pathIndex = 0; pathIndex < path.length; pathIndex += 1) {
    const [width, depth] = profiles[pathIndex];
    for (let corner = 0; corner < 4; corner += 1) {
      const [normalScale, binormalScale] = corners[corner];
      const point = addScaled(
        addScaled(
          path[pathIndex],
          normals[pathIndex],
          (normalScale * width) / 2,
        ),
        binormals[pathIndex],
        (binormalScale * depth) / 2,
      );
      if (
        point.some((value) => !Number.isFinite(value) || Math.abs(value) > 100)
      )
        invalid();
      vertices.set(point.map(Math.fround), ringIndex(pathIndex, corner) * 3);
    }
  }

  for (let pathIndex = 0; pathIndex < path.length - 1; pathIndex += 1) {
    for (let corner = 0; corner < 4; corner += 1) {
      const next = (corner + 1) % 4;
      const a = ringIndex(pathIndex, corner);
      const b = ringIndex(pathIndex, next);
      const c = ringIndex(pathIndex + 1, next);
      const d = ringIndex(pathIndex + 1, corner);
      triangles.push([a, b, c], [a, c, d]);
    }
  }
  const lastRing = path.length - 1;
  triangles.push(
    [ringIndex(0, 0), ringIndex(0, 2), ringIndex(0, 1)],
    [ringIndex(0, 0), ringIndex(0, 3), ringIndex(0, 2)],
    [ringIndex(lastRing, 0), ringIndex(lastRing, 1), ringIndex(lastRing, 2)],
    [ringIndex(lastRing, 0), ringIndex(lastRing, 2), ringIndex(lastRing, 3)],
  );

  if (signedVolume(vertices, triangles) < 0) reverseWinding(triangles);
  const validated = validateBrowserMesh(
    Array.from(
      { length: counts.vertices },
      (_, index) =>
        [
          vertices[index * 3],
          vertices[index * 3 + 1],
          vertices[index * 3 + 2],
        ] as [number, number, number],
    ),
    triangles,
  );
  return { vertices: validated.vertices, triangles: validated.triangles };
}
