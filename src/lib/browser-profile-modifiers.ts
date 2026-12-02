import { validateBrowserMesh } from "./browser-mesh-validation";
import { BrowserModelGeometryError } from "./browser-modeling-errors";
import { signedDoubleArea } from "./browser-polygon-profile";

type Point = [number, number];
type Vertex = [number, number, number];
const EPSILON = 1e-6;

type BevelRim = "all" | readonly number[];
export type BevelProfileSelection = {
  negativeZ?: BevelRim;
  positiveZ?: BevelRim;
};

/** Offset a counterclockwise, strictly convex profile by a perpendicular
 * distance per edge. Reject collapsed profiles before meshing or CSG. */
export function insetConvexProfile(
  profile: Point[],
  amount: number,
  selectedEdges?: ReadonlySet<number>,
): Point[] {
  const edges = profile.map(([x, y], index) => {
    const [nx, ny] = profile[(index + 1) % profile.length];
    const length = Math.hypot(nx - x, ny - y);
    return {
      normal: [-(ny - y) / length, (nx - x) / length] as Point,
      origin: [x, y] as Point,
      offset:
        selectedEdges === undefined || selectedEdges.has(index) ? amount : 0,
    };
  });
  const inset = profile.map(([x, y], index): Point => {
    const { normal: a, offset: aOffset } =
      edges[(index + profile.length - 1) % profile.length];
    const { normal: b, offset: bOffset } = edges[index];
    const turn = a[0] * b[1] - a[1] * b[0];
    const divisor = 1 + a[0] * b[0] + a[1] * b[1];
    if (turn <= EPSILON || divisor <= EPSILON)
      throw new BrowserModelGeometryError(
        "Profile modifiers require a strictly convex polygon.",
      );
    if (aOffset !== bOffset)
      return [
        x + (aOffset * b[1] - bOffset * a[1]) / turn,
        y + (a[0] * bOffset - b[0] * aOffset) / turn,
      ];
    return [
      x + ((a[0] + b[0]) * aOffset) / divisor,
      y + ((a[1] + b[1]) * aOffset) / divisor,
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
    for (const { normal, origin, offset } of edges) {
      const distance =
        (vertex[0] - origin[0]) * normal[0] +
        (vertex[1] - origin[1]) * normal[1];
      if (distance < offset - EPSILON)
        throw new BrowserModelGeometryError(
          "The modifier thickness collapses the profile.",
        );
    }
  }
  return inset;
}

export function bevelProfileMeshCounts(
  points: number,
  segments: number,
  selection?: BevelProfileSelection,
) {
  const selectedRims = selection
    ? Number(selection.negativeZ !== undefined) +
      Number(selection.positiveZ !== undefined)
    : 2;
  const ringCount = 2 + segments * selectedRims;
  return {
    vertices: points * ringCount,
    triangles: 2 * points * ringCount - 4,
  };
}

/** Round selected rim edges of a centered Z extrusion with inset rings. */
export function buildBeveledProfile(
  profile: Point[],
  depth: number,
  radius: number,
  segments: number,
  selection?: BevelProfileSelection,
) {
  if (2 * radius >= depth)
    throw new BrowserModelGeometryError(
      "Bevel radius must be less than half the extrusion depth.",
    );
  const count = profile.length;
  const reversed = signedDoubleArea(profile) < 0;
  const oriented = reversed ? profile.toReversed() : profile;
  const endRings = (rim: BevelRim | undefined): Vertex[][] => {
    if (rim === undefined)
      return [oriented.map(([x, y]) => [x, y, -depth / 2])];
    // Reversing the profile moves original edge i to edge count - 2 - i.
    const edges =
      rim === "all"
        ? undefined
        : new Set(
            rim.map((edge) =>
              reversed ? (2 * count - 2 - edge) % count : edge,
            ),
          );
    return Array.from({ length: segments + 1 }, (_, ring) => {
      const angle = (Math.PI * ring) / (2 * segments);
      const inset = radius * (1 - Math.sin(angle));
      const z = -depth / 2 + radius * (1 - Math.cos(angle));
      return insetConvexProfile(oriented, inset, edges).map(
        ([x, y]): Vertex => [x, y, z],
      );
    });
  };
  const leading = endRings(selection ? selection.negativeZ : "all");
  const trailing = (selection ? endRings(selection.positiveZ) : leading)
    .toReversed()
    .map((ring) => ring.map(([x, y, z]): Vertex => [x, y, -z]));
  const rings = [...leading, ...trailing];
  const vertices = rings.flat();
  const triangles: Vertex[] = [];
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
