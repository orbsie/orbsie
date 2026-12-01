export type ObjectMeshSummary = {
  dimensionsMeters: [number, number, number];
  triangleCount: number;
  connectedComponents: number;
  silhouette: { front: string; right: string; top: string };
};

const MAX_VERTICES = 75_000;
const MAX_CORNERS = 75_000;
const GRID_SIZE = 8;
type Projection = readonly [
  uAxis: number,
  vAxis: number,
  uSign: number,
  vSign: number,
];

// Screen coordinates follow the scene review cameras, with rows increasing down.
const FRONT: Projection = [0, 1, 1, -1];
const RIGHT: Projection = [2, 1, -1, -1];
const TOP: Projection = [0, 2, 1, 1];

function findRoot(parent: Uint32Array, vertex: number): number {
  while (parent[vertex] !== vertex) {
    parent[vertex] = parent[parent[vertex]];
    vertex = parent[vertex];
  }
  return vertex;
}

function edge(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  x: number,
  y: number,
): number {
  return (bx - ax) * (y - ay) - (by - ay) * (x - ax);
}

function projectSilhouette(
  positions: Float32Array,
  indices: Uint32Array | undefined,
  dimensions: ObjectMeshSummary["dimensionsMeters"],
  min: number[],
  [uAxis, vAxis, uSign, vSign]: Projection,
): string {
  const rows = new Uint8Array(GRID_SIZE);
  const span = Math.max(dimensions[uAxis], dimensions[vAxis]);
  if (span === 0) return "0000000000000000";

  const scale = GRID_SIZE / span;
  const uCenter = min[uAxis] + dimensions[uAxis] / 2;
  const vCenter = min[vAxis] + dimensions[vAxis] / 2;
  const halfGrid = GRID_SIZE / 2;
  const cornerCount = indices?.length ?? positions.length / 3;
  for (let corner = 0; corner < cornerCount; corner += 3) {
    const a = (indices ? indices[corner] : corner) * 3;
    const b = (indices ? indices[corner + 1] : corner + 1) * 3;
    const c = (indices ? indices[corner + 2] : corner + 2) * 3;
    const ax = halfGrid + (positions[a + uAxis] - uCenter) * scale * uSign;
    const ay = halfGrid + (positions[a + vAxis] - vCenter) * scale * vSign;
    const bx = halfGrid + (positions[b + uAxis] - uCenter) * scale * uSign;
    const by = halfGrid + (positions[b + vAxis] - vCenter) * scale * vSign;
    const cx = halfGrid + (positions[c + uAxis] - uCenter) * scale * uSign;
    const cy = halfGrid + (positions[c + vAxis] - vCenter) * scale * vSign;
    const winding = Math.sign(edge(ax, ay, bx, by, cx, cy));
    if (winding === 0) continue;

    const firstColumn = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
    const lastColumn = Math.min(
      GRID_SIZE - 1,
      Math.floor(Math.max(ax, bx, cx) - 0.5),
    );
    const firstRow = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
    const lastRow = Math.min(
      GRID_SIZE - 1,
      Math.floor(Math.max(ay, by, cy) - 0.5),
    );
    for (let row = firstRow; row <= lastRow; row += 1) {
      if (rows[row] === 0xff) continue;
      for (let column = firstColumn; column <= lastColumn; column += 1) {
        const mask = 0x80 >> column;
        if (rows[row] & mask) continue;
        const x = column + 0.5;
        const y = row + 0.5;
        // Include shared edges despite floating-point rounding.
        if (
          edge(ax, ay, bx, by, x, y) * winding >= -1e-12 &&
          edge(bx, by, cx, cy, x, y) * winding >= -1e-12 &&
          edge(cx, cy, ax, ay, x, y) * winding >= -1e-12
        ) {
          rows[row] |= mask;
        }
      }
    }
  }
  return Array.from(rows, (row) => row.toString(16).padStart(2, "0")).join("");
}

/**
 * Inspect packed model-space XYZ positions and optional triangle indices.
 * Accepts up to 75,000 vertices and triangle corners each. Unreferenced
 * vertices must be finite and contribute neither bounds nor connectivity.
 * Connectivity includes triangles touching at a position, rounded into
 * cells one ten-millionth of the largest dimension (Float32 precision).
 * Silhouettes sample cell centers in aspect-preserving square view bounds.
 * Edge-on triangles add no occupancy. Each hex byte is one row, top first,
 * with the leftmost cell in its high bit.
 */
export function inspectObjectMesh(
  positions: Float32Array,
  indices?: Uint32Array,
): ObjectMeshSummary | undefined {
  const vertexCount = positions.length / 3;
  const cornerCount = indices?.length ?? vertexCount;
  if (
    positions.length % 3 !== 0 ||
    vertexCount > MAX_VERTICES ||
    cornerCount < 3 ||
    cornerCount % 3 !== 0 ||
    cornerCount > MAX_CORNERS
  ) {
    return undefined;
  }
  for (const position of positions) {
    if (!Number.isFinite(position)) return undefined;
  }

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const referenced = new Uint8Array(vertexCount);
  for (let corner = 0; corner < cornerCount; corner += 1) {
    const vertex = indices ? indices[corner] : corner;
    if (vertex >= vertexCount) return undefined;
    if (referenced[vertex]) continue;
    referenced[vertex] = 1;
    for (let axis = 0; axis < 3; axis += 1) {
      const position = positions[vertex * 3 + axis];
      min[axis] = Math.min(min[axis], position);
      max[axis] = Math.max(max[axis], position);
    }
  }

  const dimensionsMeters: ObjectMeshSummary["dimensionsMeters"] = [
    max[0] - min[0],
    max[1] - min[1],
    max[2] - min[2],
  ];
  const weldScale = Math.max(...dimensionsMeters) * 1e-7;
  const inverseWeldScale = weldScale > 0 ? 1 / weldScale : 0;
  const parent = new Uint32Array(vertexCount);
  const componentSize = new Uint32Array(vertexCount);
  const welded = new Map<string, number>();
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    if (!referenced[vertex]) continue;
    const offset = vertex * 3;
    const x = Math.round((positions[offset] - min[0]) * inverseWeldScale);
    const y = Math.round((positions[offset + 1] - min[1]) * inverseWeldScale);
    const z = Math.round((positions[offset + 2] - min[2]) * inverseWeldScale);
    const key = `${x},${y},${z}`;
    const match = welded.get(key);
    if (match === undefined) {
      welded.set(key, vertex);
      parent[vertex] = vertex;
      componentSize[vertex] = 1;
    } else {
      parent[vertex] = match;
    }
  }
  let connectedComponents = welded.size;
  for (let corner = 0; corner < cornerCount; corner += 3) {
    const first = indices ? indices[corner] : corner;
    for (let offset = 1; offset < 3; offset += 1) {
      const vertex = indices ? indices[corner + offset] : corner + offset;
      let root = findRoot(parent, first);
      let other = findRoot(parent, vertex);
      if (root === other) continue;
      if (componentSize[root] < componentSize[other])
        [root, other] = [other, root];
      parent[other] = root;
      componentSize[root] += componentSize[other];
      connectedComponents -= 1;
    }
  }

  return {
    dimensionsMeters,
    triangleCount: cornerCount / 3,
    connectedComponents,
    silhouette: {
      front: projectSilhouette(
        positions,
        indices,
        dimensionsMeters,
        min,
        FRONT,
      ),
      right: projectSilhouette(
        positions,
        indices,
        dimensionsMeters,
        min,
        RIGHT,
      ),
      top: projectSilhouette(positions, indices, dimensionsMeters, min, TOP),
    },
  };
}
