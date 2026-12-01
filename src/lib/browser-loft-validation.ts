import {
  BROWSER_MESH_EPSILON,
  validateBrowserMesh,
} from "./browser-mesh-validation";
import { BrowserModelGeometryError } from "./browser-modeling-errors";

export const MAX_BROWSER_LOFT_SECTIONS = 12;
export const MAX_BROWSER_LOFT_PROFILE_POINTS = 24;

type Point2 = readonly [number, number];
type Vec3 = readonly [number, number, number];
type Triangle = [number, number, number];

interface LoftSection {
  readonly position: Vec3;
  readonly profile: readonly Point2[];
  readonly rotation?: Vec3;
}

export function browserLoftMeshCounts(
  sections: readonly Pick<LoftSection, "profile">[],
) {
  const vertices = sections.reduce(
    (sum, section) => sum + section.profile.length,
    0,
  );
  return { vertices, triangles: Math.max(0, 2 * vertices - 4) };
}

function turn(a: Point2, b: Point2, c: Point2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** Choose ears in profile order and retain every authored boundary edge. */
function triangulateCap(profile: readonly Point2[]): Triangle[] {
  const epsilon = 1e-10;
  const remaining = profile.map((_, index) => index);
  const triangles: Triangle[] = [];
  while (remaining.length > 3) {
    const ear = remaining.findIndex((b, index) => {
      const a = remaining[(index + remaining.length - 1) % remaining.length];
      const c = remaining[(index + 1) % remaining.length];
      if (turn(profile[a], profile[b], profile[c]) <= epsilon) return false;
      return !remaining.some((point) => {
        if (point === a || point === b || point === c) return false;
        return (
          turn(profile[a], profile[b], profile[point]) >= -epsilon &&
          turn(profile[b], profile[c], profile[point]) >= -epsilon &&
          turn(profile[c], profile[a], profile[point]) >= -epsilon
        );
      });
    });
    if (ear === -1)
      throw new BrowserModelGeometryError(
        "Loft cap triangulation failed. Increase the spacing between profile corners.",
      );
    triangles.push([
      remaining[(ear + remaining.length - 1) % remaining.length],
      remaining[ear],
      remaining[(ear + 1) % remaining.length],
    ]);
    remaining.splice(ear, 1);
  }
  triangles.push([remaining[0], remaining[1], remaining[2]]);
  return triangles;
}

function transformSection({ position, profile, rotation }: LoftSection) {
  const [rx, ry, rz] = rotation ?? [0, 0, 0];
  const sinX = Math.sin(rx);
  const sinY = Math.sin(ry);
  const sinZ = Math.sin(rz);
  const cosX = Math.cos(rx);
  const cosY = Math.cos(ry);
  const cosZ = Math.cos(rz);
  // Three.js XYZ Euler order uses Rx * Ry * Rz on column vectors.
  const normal: Vec3 = [sinY, -sinX * cosY, cosX * cosY];
  const vertices = profile.map(([x, y]): Vec3 => {
    const u = x * cosZ - y * sinZ;
    const v = x * sinZ + y * cosZ;
    return [
      position[0] + u * cosY,
      position[1] + v * cosX + u * sinX * sinY,
      position[2] + v * sinX - u * cosX * sinY,
    ];
  });
  const center: [number, number, number] = [0, 0, 0];
  for (const [x, y, z] of vertices) {
    center[0] += x / vertices.length;
    center[1] += y / vertices.length;
    center[2] += z / vertices.length;
  }
  return { normal, vertices, center, profile };
}

/** Join matching vertices with fixed side diagonals and separately cap both ends. */
export function validateBrowserLoft(sections: readonly LoftSection[]) {
  const rings = sections.map(transformSection);
  let direction = 0;
  for (let ring = 0; ring < rings.length - 1; ring++) {
    const first = rings[ring];
    const next = rings[ring + 1];
    const offset = next.center.map((value, axis) => value - first.center[axis]);
    const advance = ([x, y, z]: Vec3) =>
      x * offset[0] + y * offset[1] + z * offset[2];
    const firstAdvance = advance(first.normal);
    if (ring === 0) direction = Math.sign(firstAdvance);
    if (
      direction * firstAdvance <= BROWSER_MESH_EPSILON ||
      direction * advance(next.normal) <= BROWSER_MESH_EPSILON
    )
      throw new BrowserModelGeometryError(
        `Loft sections ${ring + 1} and ${ring + 2} must advance in a consistent direction through both section planes. Separate repeated sections or adjust their positions and rotations.`,
      );
  }
  // Orient the mesh along local +Z so reversing a valid traversal keeps the
  // same diagonal across each possibly nonplanar side quad.
  if (direction < 0) rings.reverse();
  const vertices = rings.flatMap((ring) => ring.vertices);
  const triangles: Triangle[] = [];
  const count = rings[0].profile.length;
  for (let ring = 0; ring < rings.length - 1; ring++) {
    const start = ring * count;
    const end = start + count;
    for (let point = 0; point < count; point++) {
      const neighbor = (point + 1) % count;
      triangles.push(
        [start + point, start + neighbor, end + neighbor],
        [start + point, end + neighbor, end + point],
      );
    }
  }

  const end = vertices.length - count;
  for (const [a, b, c] of triangulateCap(rings[0].profile))
    triangles.push([a, c, b]);
  for (const [a, b, c] of triangulateCap(rings[rings.length - 1].profile))
    triangles.push([end + a, end + b, end + c]);
  return validateBrowserMesh(vertices, triangles);
}
