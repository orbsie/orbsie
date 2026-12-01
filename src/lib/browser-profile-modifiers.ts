import { validateBrowserMesh } from "./browser-mesh-validation";
import { BrowserModelGeometryError } from "./browser-modeling-errors";

type Point = [number, number];
type Vertex = [number, number, number];
const EPSILON = 1e-6;

/** Offset a counterclockwise, strictly convex profile by a perpendicular
 * distance per edge. Reject collapsed profiles before meshing or CSG. */
export function insetConvexProfile(profile: Point[], amount: number): Point[] {
  const edges = profile.map(([x, y], index) => {
    const [nx, ny] = profile[(index + 1) % profile.length];
    const length = Math.hypot(nx - x, ny - y);
    return {
      normal: [-(ny - y) / length, (nx - x) / length] as Point,
      origin: [x, y] as Point,
    };
  });
  const inset = profile.map(([x, y], index): Point => {
    const a = edges[(index + profile.length - 1) % profile.length].normal;
    const b = edges[index].normal;
    const turn = a[0] * b[1] - a[1] * b[0];
    const divisor = 1 + a[0] * b[0] + a[1] * b[1];
    if (turn <= EPSILON || divisor <= EPSILON)
      throw new BrowserModelGeometryError(
        "Profile modifiers require a strictly convex polygon.",
      );
    return [
      x + ((a[0] + b[0]) * amount) / divisor,
      y + ((a[1] + b[1]) * amount) / divisor,
    ];
  });
  for (const [index, vertex] of inset.entries()) {
    const next = inset[(index + 1) % inset.length];
    const direction = edges[index].normal;
    if (
      (next[0] - vertex[0]) * direction[1] -
        (next[1] - vertex[1]) * direction[0] <=
      EPSILON
    )
      throw new BrowserModelGeometryError(
        "The modifier thickness collapses the profile.",
      );
    for (const { normal, origin } of edges) {
      const distance =
        (vertex[0] - origin[0]) * normal[0] +
        (vertex[1] - origin[1]) * normal[1];
      if (distance < amount - EPSILON)
        throw new BrowserModelGeometryError(
          "The modifier thickness collapses the profile.",
        );
    }
  }
  return inset;
}

export function bevelProfileMeshCounts(points: number, segments: number) {
  const ringCount = 2 * (segments + 1);
  return {
    vertices: points * ringCount,
    triangles: 2 * points * ringCount - 4,
  };
}

/** Round the end edges of a centered Z extrusion with concentric inset rings. */
export function buildBeveledProfile(
  profile: Point[],
  depth: number,
  radius: number,
  segments: number,
) {
  if (2 * radius >= depth)
    throw new BrowserModelGeometryError(
      "Bevel radius must be less than half the extrusion depth.",
    );
  const leading: Vertex[][] = [];
  for (let ring = 0; ring <= segments; ring++) {
    // One segment makes a straight chamfer. Additional segments approximate
    // a rounded transition while leaving the long side faces flat.
    const angle = (Math.PI * ring) / (2 * segments);
    const inset = radius * (1 - Math.sin(angle));
    const z = -depth / 2 + radius * (1 - Math.cos(angle));
    leading.push(
      insetConvexProfile(profile, inset).map(([x, y]): Vertex => [x, y, z]),
    );
  }
  const trailing = leading
    .toReversed()
    .map((ring) => ring.map(([x, y, z]): Vertex => [x, y, -z]));
  const rings = [...leading, ...trailing];
  const vertices = rings.flat();
  const triangles: Vertex[] = [];
  const count = profile.length;
  for (let ring = 0; ring < rings.length - 1; ring++) {
    for (let corner = 0; corner < count; corner++) {
      const next = (corner + 1) % count;
      const bottom = ring * count;
      const top = bottom + count;
      triangles.push(
        [bottom + corner, bottom + next, top + next],
        [bottom + corner, top + next, top + corner],
      );
    }
  }
  const end = vertices.length - count;
  for (let corner = 1; corner < count - 1; corner++) {
    triangles.push([0, corner + 1, corner]);
    triangles.push([end, end + corner, end + corner + 1]);
  }
  return validateBrowserMesh(vertices, triangles);
}
