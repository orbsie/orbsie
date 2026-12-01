/** A point in the game's horizontal navigation plane. */
export type NavigationPoint = readonly [number, number];

/** An axis-aligned obstacle. Bounds are expected to include actor padding. */
export type NavigationObstacle = {
  min: NavigationPoint;
  max: NavigationPoint;
};

const MAX_OBSTACLES = 160;
const MAX_CORNER_OBSTACLES = 12;
const CORNER_CLEARANCE = 1e-4;

function validPoint(point: NavigationPoint): boolean {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1])
  );
}

function validObstacles(obstacles: readonly NavigationObstacle[]): boolean {
  return (
    Array.isArray(obstacles) &&
    obstacles.length <= MAX_OBSTACLES &&
    obstacles.every(
      (obstacle) =>
        obstacle !== null &&
        typeof obstacle === "object" &&
        validPoint(obstacle.min) &&
        validPoint(obstacle.max) &&
        obstacle.min[0] <= obstacle.max[0] &&
        obstacle.min[1] <= obstacle.max[1],
    )
  );
}

function containsPoint(
  point: NavigationPoint,
  obstacle: NavigationObstacle,
): boolean {
  return (
    point[0] >= obstacle.min[0] &&
    point[0] <= obstacle.max[0] &&
    point[1] >= obstacle.min[1] &&
    point[1] <= obstacle.max[1]
  );
}

/** Returns true when the closed segment touches or enters the closed box. */
function segmentIntersectsObstacle(
  start: NavigationPoint,
  end: NavigationPoint,
  obstacle: NavigationObstacle,
): boolean {
  let enter = 0;
  let exit = 1;

  for (let axis = 0; axis < 2; axis += 1) {
    const origin = start[axis];
    const delta = end[axis] - origin;
    const min = obstacle.min[axis];
    const max = obstacle.max[axis];

    // Fail closed if finite endpoint coordinates overflow during subtraction.
    if (!Number.isFinite(delta)) return true;
    if (delta === 0) {
      if (origin < min || origin > max) return false;
      continue;
    }

    let first = (min - origin) / delta;
    let last = (max - origin) / delta;
    if (!Number.isFinite(first) || !Number.isFinite(last)) return true;
    if (first > last) [first, last] = [last, first];
    enter = Math.max(enter, first);
    exit = Math.min(exit, last);
    if (enter > exit) return false;
  }

  return exit >= 0 && enter <= 1;
}

function clearValidatedSegment(
  start: NavigationPoint,
  end: NavigationPoint,
  obstacles: readonly NavigationObstacle[],
): boolean {
  // Check every supplied box. The small candidate graph never narrows collision
  // checks to just the obstacles that contributed corners.
  for (const obstacle of obstacles)
    if (segmentIntersectsObstacle(start, end, obstacle)) return false;
  return true;
}

/**
 * Tests a continuous segment against every supplied padded obstacle. Touching
 * an obstacle counts as blocked. Invalid input or more than 160 obstacles
 * fails closed.
 */
export function clearGameAgentSegment(
  start: NavigationPoint,
  end: NavigationPoint,
  obstacles: readonly NavigationObstacle[],
): boolean {
  if (!validPoint(start) || !validPoint(end) || !validObstacles(obstacles))
    return false;
  return clearValidatedSegment(start, end, obstacles);
}

type ObstacleCandidate = {
  obstacle: NavigationObstacle;
  index: number;
  directEntry: number | undefined;
  proximity: number;
};

function pointSegmentDistance(
  point: NavigationPoint,
  start: NavigationPoint,
  end: NavigationPoint,
): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  if (!Number.isFinite(lengthSquared)) return Number.POSITIVE_INFINITY;
  if (lengthSquared === 0)
    return Math.hypot(point[0] - start[0], point[1] - start[1]);
  const projection = Math.max(
    0,
    Math.min(
      1,
      ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared,
    ),
  );
  return Math.hypot(
    point[0] - (start[0] + projection * dx),
    point[1] - (start[1] + projection * dy),
  );
}

function segmentEntry(
  start: NavigationPoint,
  end: NavigationPoint,
  obstacle: NavigationObstacle,
): number | undefined {
  let enter = 0;
  let exit = 1;
  for (let axis = 0; axis < 2; axis += 1) {
    const delta = end[axis] - start[axis];
    if (!Number.isFinite(delta)) return 0;
    if (delta === 0) {
      if (start[axis] < obstacle.min[axis] || start[axis] > obstacle.max[axis])
        return undefined;
      continue;
    }
    let first = (obstacle.min[axis] - start[axis]) / delta;
    let last = (obstacle.max[axis] - start[axis]) / delta;
    if (!Number.isFinite(first) || !Number.isFinite(last)) return 0;
    if (first > last) [first, last] = [last, first];
    enter = Math.max(enter, first);
    exit = Math.min(exit, last);
    if (enter > exit) return undefined;
  }
  return exit >= 0 && enter <= 1 ? Math.max(0, enter) : undefined;
}

function obstacleProximity(
  obstacle: NavigationObstacle,
  start: NavigationPoint,
  goal: NavigationPoint,
): number {
  const center: NavigationPoint = [
    obstacle.min[0] / 2 + obstacle.max[0] / 2,
    obstacle.min[1] / 2 + obstacle.max[1] / 2,
  ];
  const halfDiagonal = Math.hypot(
    (obstacle.max[0] - obstacle.min[0]) / 2,
    (obstacle.max[1] - obstacle.min[1]) / 2,
  );
  return pointSegmentDistance(center, start, goal) - halfDiagonal;
}

function cornerClearance(
  points: readonly NavigationPoint[],
  obstacles: readonly NavigationObstacle[],
): number {
  let magnitude = 1;
  for (const point of points)
    magnitude = Math.max(magnitude, Math.abs(point[0]), Math.abs(point[1]));
  for (const obstacle of obstacles)
    magnitude = Math.max(
      magnitude,
      Math.abs(obstacle.min[0]),
      Math.abs(obstacle.min[1]),
      Math.abs(obstacle.max[0]),
      Math.abs(obstacle.max[1]),
    );
  // A few ULPs keep the offset representable at large world coordinates.
  return Math.max(CORNER_CLEARANCE, magnitude * Number.EPSILON * 4);
}

function corners(
  obstacle: NavigationObstacle,
  clearance: number,
): NavigationPoint[] {
  const left = obstacle.min[0] - clearance;
  const right = obstacle.max[0] + clearance;
  const bottom = obstacle.min[1] - clearance;
  const top = obstacle.max[1] + clearance;
  return [
    [left, bottom],
    [left, top],
    [right, bottom],
    [right, top],
  ];
}

function graphPath(
  start: NavigationPoint,
  goal: NavigationPoint,
  candidates: readonly ObstacleCandidate[],
  obstacles: readonly NavigationObstacle[],
): NavigationPoint[] | undefined {
  const clearance = cornerClearance(
    [start, goal],
    candidates.map(({ obstacle }) => obstacle),
  );
  const nodes: NavigationPoint[] = [start, goal];
  for (const candidate of candidates)
    nodes.push(...corners(candidate.obstacle, clearance));

  const adjacency: { node: number; distance: number }[][] = nodes.map(() => []);
  for (let first = 0; first < nodes.length; first += 1) {
    for (let second = first + 1; second < nodes.length; second += 1) {
      if (!clearValidatedSegment(nodes[first], nodes[second], obstacles))
        continue;
      const distance = Math.hypot(
        nodes[second][0] - nodes[first][0],
        nodes[second][1] - nodes[first][1],
      );
      if (!Number.isFinite(distance)) continue;
      adjacency[first].push({ node: second, distance });
      adjacency[second].push({ node: first, distance });
    }
  }

  const distances = nodes.map(() => Number.POSITIVE_INFINITY);
  const previous = nodes.map(() => -1);
  const visited = nodes.map(() => false);
  distances[0] = 0;

  for (let step = 0; step < nodes.length; step += 1) {
    let current = -1;
    for (let node = 0; node < nodes.length; node += 1) {
      if (visited[node]) continue;
      if (current < 0 || distances[node] < distances[current]) current = node;
    }
    if (current < 0 || !Number.isFinite(distances[current])) break;
    if (current === 1) break;
    visited[current] = true;

    for (const edge of adjacency[current]) {
      if (visited[edge.node]) continue;
      const candidateDistance = distances[current] + edge.distance;
      // Strict comparison preserves the first route in stable node order on ties.
      if (candidateDistance < distances[edge.node]) {
        distances[edge.node] = candidateDistance;
        previous[edge.node] = current;
      }
    }
  }

  if (!Number.isFinite(distances[1])) return undefined;
  const reversePath: NavigationPoint[] = [];
  let cursor = 1;
  for (let count = 0; cursor !== 0 && count < nodes.length; count += 1) {
    reversePath.push(nodes[cursor]);
    cursor = previous[cursor];
    if (cursor < 0) return undefined;
  }
  if (cursor !== 0) return undefined;
  reversePath.reverse();
  return reversePath.map(([x, y]) => [x, y]);
}

/**
 * Finds a deterministic shortest path through a compact visibility graph.
 * The route excludes start and includes goal; an already-reached goal returns
 * an empty list. If start is inside a newly appeared obstacle, this returns
 * `undefined` until the caller moves the actor to a safe point. Inputs over
 * 160 obstacles fail closed; at most 12 obstacles contribute graph corners,
 * while every path edge is checked against all supplied obstacles.
 */
export function findGameAgentPath(
  start: NavigationPoint,
  goal: NavigationPoint,
  obstacles: readonly NavigationObstacle[],
): NavigationPoint[] | undefined {
  if (!validPoint(start) || !validPoint(goal) || !validObstacles(obstacles))
    return undefined;
  if (obstacles.some((obstacle) => containsPoint(start, obstacle)))
    return undefined;
  if (obstacles.some((obstacle) => containsPoint(goal, obstacle)))
    return undefined;
  if (start[0] === goal[0] && start[1] === goal[1]) return [];
  if (clearValidatedSegment(start, goal, obstacles))
    return [[goal[0], goal[1]]];

  const candidates: ObstacleCandidate[] = obstacles.map((obstacle, index) => ({
    obstacle,
    index,
    directEntry: segmentEntry(start, goal, obstacle),
    proximity: obstacleProximity(obstacle, start, goal),
  }));
  candidates.sort((first, second) => {
    const firstBlocks = first.directEntry !== undefined;
    const secondBlocks = second.directEntry !== undefined;
    if (firstBlocks && secondBlocks)
      return (
        first.directEntry! - second.directEntry! || first.index - second.index
      );
    if (firstBlocks !== secondBlocks) return firstBlocks ? -1 : 1;
    return first.proximity - second.proximity || first.index - second.index;
  });

  return graphPath(
    start,
    goal,
    candidates.slice(0, MAX_CORNER_OBSTACLES),
    obstacles,
  );
}
