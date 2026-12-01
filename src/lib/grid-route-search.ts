export type GridSearchCell = readonly [column: number, row: number];

export type GridSearchDirection = "up" | "right" | "down" | "left";

export type GridRouteSearchInput = {
  maxSteps: number;
  shouldContinue: () => boolean;
  canStep: (from: GridSearchCell, to: GridSearchCell) => boolean;
  reachesTarget: (from: GridSearchCell, to: GridSearchCell) => boolean;
};

export type GridRouteSearchResult =
  | { status: "found"; directions: GridSearchDirection[] }
  | { status: "not-found" | "budget" };

const COORDINATE_LIMIT = 48;
const MAX_EXPANDED_CELLS = 4_096;
const MAX_EXAMINED_EDGES = MAX_EXPANDED_CELLS * 4;

const DIRECTIONS: readonly {
  direction: GridSearchDirection;
  columnDelta: number;
  rowDelta: number;
}[] = [
  { direction: "up", columnDelta: 0, rowDelta: -1 },
  { direction: "right", columnDelta: 1, rowDelta: 0 },
  { direction: "down", columnDelta: 0, rowDelta: 1 },
  { direction: "left", columnDelta: -1, rowDelta: 0 },
];

type SearchNode = {
  cell: GridSearchCell;
  distance: number;
  previousKey?: string;
  direction?: GridSearchDirection;
};

function cellKey([column, row]: GridSearchCell): string {
  return `${column},${row}`;
}

function routeToNode(
  nodes: ReadonlyMap<string, SearchNode>,
  key: string,
): GridSearchDirection[] {
  const reversed: GridSearchDirection[] = [];
  let currentKey = key;

  while (true) {
    const node = nodes.get(currentKey);
    if (
      !node ||
      node.previousKey === undefined ||
      node.direction === undefined
    ) {
      break;
    }
    reversed.push(node.direction);
    currentKey = node.previousKey;
  }

  reversed.reverse();
  return reversed;
}

/** Finds a deterministic cardinal route from the origin to a target touch. */
export function findGridRoute(
  input: GridRouteSearchInput,
): GridRouteSearchResult {
  const maxSteps = Number.isFinite(input.maxSteps)
    ? Math.max(0, Math.floor(input.maxSteps))
    : input.maxSteps === Number.POSITIVE_INFINITY
      ? Number.MAX_SAFE_INTEGER
      : 0;
  const startCell: GridSearchCell = [0, 0];

  if (input.reachesTarget(startCell, startCell)) {
    return { status: "found", directions: [] };
  }

  const startKey = cellKey(startCell);
  const nodes = new Map<string, SearchNode>([
    [startKey, { cell: startCell, distance: 0 }],
  ]);
  const queue: string[] = [startKey];
  let queueHead = 0;
  let expandedCells = 0;
  let examinedEdges = 0;
  let clippedFrontier = false;

  while (queueHead < queue.length) {
    if (!input.shouldContinue()) return { status: "budget" };
    if (expandedCells >= MAX_EXPANDED_CELLS) return { status: "budget" };

    const fromKey = queue[queueHead];
    queueHead += 1;
    const fromNode = nodes.get(fromKey);
    if (!fromNode) continue;
    expandedCells += 1;

    for (const { direction, columnDelta, rowDelta } of DIRECTIONS) {
      if (!input.shouldContinue()) return { status: "budget" };
      if (examinedEdges >= MAX_EXAMINED_EDGES) return { status: "budget" };

      const column = fromNode.cell[0] + columnDelta;
      const row = fromNode.cell[1] + rowDelta;
      if (
        column < -COORDINATE_LIMIT ||
        column > COORDINATE_LIMIT ||
        row < -COORDINATE_LIMIT ||
        row > COORDINATE_LIMIT
      ) {
        clippedFrontier = true;
        continue;
      }

      const toCell: GridSearchCell = [column, row];
      examinedEdges += 1;
      if (!input.canStep(fromNode.cell, toCell)) continue;

      const toKey = cellKey(toCell);
      const alreadyVisited = nodes.has(toKey);
      const isPastStepLimit = fromNode.distance >= maxSteps;
      const reached = input.reachesTarget(fromNode.cell, toCell);

      if (reached) {
        if (isPastStepLimit) {
          clippedFrontier = true;
          continue;
        }
        return {
          status: "found",
          directions: [...routeToNode(nodes, fromKey), direction],
        };
      }

      if (isPastStepLimit) {
        if (!alreadyVisited) clippedFrontier = true;
        continue;
      }
      if (alreadyVisited) continue;

      nodes.set(toKey, {
        cell: toCell,
        distance: fromNode.distance + 1,
        previousKey: fromKey,
        direction,
      });
      queue.push(toKey);
    }
  }

  return clippedFrontier ? { status: "budget" } : { status: "not-found" };
}
