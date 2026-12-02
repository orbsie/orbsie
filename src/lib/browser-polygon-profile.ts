type Point2 = readonly [number, number];
type PolygonProfile = readonly Point2[];
type Triangle = [number, number, number];

const PROFILE_EPSILON = 1e-10;

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function orientation(a: Point2, b: Point2, c: Point2): number {
  return cross(b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]);
}

function onSegment(a: Point2, b: Point2, point: Point2): boolean {
  return (
    point[0] >= Math.min(a[0], b[0]) - PROFILE_EPSILON &&
    point[0] <= Math.max(a[0], b[0]) + PROFILE_EPSILON &&
    point[1] >= Math.min(a[1], b[1]) - PROFILE_EPSILON &&
    point[1] <= Math.max(a[1], b[1]) + PROFILE_EPSILON
  );
}

function segmentsIntersect(
  a: Point2,
  b: Point2,
  c: Point2,
  d: Point2,
): boolean {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  if (
    Math.abs(abC) <= PROFILE_EPSILON &&
    Math.abs(abD) <= PROFILE_EPSILON &&
    Math.abs(cdA) <= PROFILE_EPSILON &&
    Math.abs(cdB) <= PROFILE_EPSILON
  )
    return (
      onSegment(a, b, c) ||
      onSegment(a, b, d) ||
      onSegment(c, d, a) ||
      onSegment(c, d, b)
    );
  return (
    ((abC > PROFILE_EPSILON && abD < -PROFILE_EPSILON) ||
      (abC < -PROFILE_EPSILON && abD > PROFILE_EPSILON) ||
      (Math.abs(abC) <= PROFILE_EPSILON && onSegment(a, b, c)) ||
      (Math.abs(abD) <= PROFILE_EPSILON && onSegment(a, b, d))) &&
    ((cdA > PROFILE_EPSILON && cdB < -PROFILE_EPSILON) ||
      (cdA < -PROFILE_EPSILON && cdB > PROFILE_EPSILON) ||
      (Math.abs(cdA) <= PROFILE_EPSILON && onSegment(c, d, a)) ||
      (Math.abs(cdB) <= PROFILE_EPSILON && onSegment(c, d, b)))
  );
}

export function polygonProfileIssue(
  profile: PolygonProfile,
  profileName: string,
  requireCounterclockwise = false,
): string | undefined {
  const points = profile;
  for (let first = 0; first < points.length; first += 1) {
    for (let second = first + 1; second < points.length; second += 1) {
      if (
        points[first][0] === points[second][0] &&
        points[first][1] === points[second][1]
      )
        return `${profileName} vertices must be distinct.`;
    }
  }

  for (let index = 0; index < points.length; index += 1) {
    const next = points[(index + 1) % points.length];
    const edgeX = next[0] - points[index][0];
    const edgeY = next[1] - points[index][1];
    if (edgeX * edgeX + edgeY * edgeY <= PROFILE_EPSILON)
      return `${profileName} edges must have nonzero length.`;

    const previous = points[(index + points.length - 1) % points.length];
    const previousX = points[index][0] - previous[0];
    const previousY = points[index][1] - previous[1];
    if (
      Math.abs(cross(previousX, previousY, edgeX, edgeY)) <= PROFILE_EPSILON &&
      previousX * edgeX + previousY * edgeY < -PROFILE_EPSILON
    )
      return `${profileName} must not backtrack along an edge.`;
  }
  const twiceArea = signedDoubleArea(points);
  if (Math.abs(twiceArea) <= PROFILE_EPSILON)
    return `${profileName} must enclose a nonzero area.`;

  for (let first = 0; first < points.length; first += 1) {
    const firstEnd = (first + 1) % points.length;
    for (let second = first + 1; second < points.length; second += 1) {
      const secondEnd = (second + 1) % points.length;
      const adjacent =
        first === second || firstEnd === second || secondEnd === first;
      if (
        !adjacent &&
        segmentsIntersect(
          points[first],
          points[firstEnd],
          points[second],
          points[secondEnd],
        )
      )
        return `${profileName} edges must not intersect.`;
    }
  }
  if (requireCounterclockwise && twiceArea < 0)
    return `${profileName} vertices must be ordered counterclockwise.`;
  return undefined;
}

export function signedDoubleArea(profile: PolygonProfile): number {
  let area = 0;
  for (let index = 0; index < profile.length; index += 1) {
    const [x, y] = profile[index];
    const [nextX, nextY] = profile[(index + 1) % profile.length];
    area += cross(x, y, nextX, nextY);
  }
  return area;
}

/** Clip ears from a validated simple ring, keeping its winding and boundary indices. */
export function triangulatePolygonProfile(
  profile: PolygonProfile,
): Triangle[] | undefined {
  const winding = Math.sign(signedDoubleArea(profile));
  const turn = (a: number, b: number, c: number) =>
    winding * orientation(profile[a], profile[b], profile[c]);
  const remaining = profile.map((_, index) => index);
  const triangles: Triangle[] = [];
  const previous = (index: number) =>
    remaining[(index + remaining.length - 1) % remaining.length];
  const next = (index: number) => remaining[(index + 1) % remaining.length];
  while (remaining.length > 3) {
    const ear = remaining.findIndex((b, index) => {
      const a = previous(index);
      const c = next(index);
      if (turn(a, b, c) <= PROFILE_EPSILON) return false;
      // A point on the ear's diagonal also blocks clipping that ear.
      return !remaining.some(
        (point) =>
          point !== a &&
          point !== b &&
          point !== c &&
          turn(a, b, point) >= -PROFILE_EPSILON &&
          turn(b, c, point) >= -PROFILE_EPSILON &&
          turn(c, a, point) >= -PROFILE_EPSILON,
      );
    });
    if (ear === -1) return;
    triangles.push([previous(ear), remaining[ear], next(ear)]);
    remaining.splice(ear, 1);
  }
  const [a, b, c] = remaining;
  if (turn(a, b, c) <= PROFILE_EPSILON) return;
  triangles.push([a, b, c]);
  return triangles;
}
