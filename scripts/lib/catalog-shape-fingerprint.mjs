import { createHash } from "node:crypto";
import { Matrix4, Quaternion, Vector3 } from "three";
import { parseCatalogGlb } from "./catalog-glb-inspection.mjs";

const readComponent = {
  5121: ["getUint8", 1],
  5123: ["getUint16", 2],
  5125: ["getUint32", 4],
  5126: ["getFloat32", 4],
};

// Call only after the production inspector has validated the GLB.
export function catalogShapeFingerprint(bytes) {
  const { json, binary } = parseCatalogGlb(bytes);
  const document = new DataView(
    binary.buffer,
    binary.byteOffset,
    binary.byteLength,
  );
  const point = new Vector3();
  const minimum = new Vector3(Infinity, Infinity, Infinity);
  const maximum = new Vector3(-Infinity, -Infinity, -Infinity);
  const triangles = [];
  const pending = json.scenes[json.scene ?? 0].nodes.map((index) => ({
    index,
    parent: new Matrix4(),
  }));

  function accessorReader(index, dimensions) {
    const accessor = json.accessors[index];
    const view = json.bufferViews[accessor.bufferView];
    const [method, componentBytes] = readComponent[accessor.componentType];
    const stride = view.byteStride ?? componentBytes * dimensions;
    const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    return (vertex, axis = 0) =>
      document[method](offset + vertex * stride + axis * componentBytes, true);
  }

  while (pending.length) {
    const { index, parent } = pending.pop();
    const node = json.nodes[index];
    const local = new Matrix4();
    if (node.matrix) local.fromArray(node.matrix);
    else
      local.compose(
        new Vector3(...(node.translation ?? [0, 0, 0])),
        new Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
        new Vector3(...(node.scale ?? [1, 1, 1])),
      );
    const world = local.premultiply(parent);
    for (const child of node.children ?? [])
      pending.push({ index: child, parent: world });

    if (node.mesh === undefined) continue;
    for (const primitive of json.meshes[node.mesh].primitives) {
      const positionIndex = primitive.attributes.POSITION;
      const readPosition = accessorReader(positionIndex, 3);
      const indices = primitive.indices;
      const readIndex =
        indices === undefined ? (vertex) => vertex : accessorReader(indices, 1);
      const count = json.accessors[indices ?? positionIndex].count;
      for (let start = 0; start < count; start += 3) {
        const triangle = [];
        for (let offset = 0; offset < 3; offset++) {
          const vertex = readIndex(start + offset);
          point
            .set(
              readPosition(vertex, 0),
              readPosition(vertex, 1),
              readPosition(vertex, 2),
            )
            .applyMatrix4(world);
          minimum.min(point);
          maximum.max(point);
          triangle.push(point.toArray());
        }
        triangles.push(triangle);
      }
    }
  }

  const extent = maximum.sub(minimum);
  const span = Math.max(extent.x, extent.y, extent.z);
  if (!(span > 0)) throw Error("Cannot fingerprint geometry with no extent.");
  const origin = minimum.toArray();
  // Materials, names, winding, vertex order, origin and uniform scale do not
  // distinguish a model. Keep orientation and proportions for modular pieces.
  const vertices = new Set();
  const encoded = triangles
    .map((triangle) =>
      triangle
        .map((vertex) => {
          const point = vertex
            .map((coordinate, axis) =>
              Math.round(((coordinate - origin[axis]) / span) * 10_000),
            )
            .join(",");
          vertices.add(point);
          return point;
        })
        .sort()
        .join(";"),
    )
    .sort();
  const fingerprint = (strings) =>
    createHash("sha256").update(strings.join("\n")).digest("hex");
  return {
    triangles: fingerprint(encoded),
    vertices: fingerprint([String(triangles.length), ...[...vertices].sort()]),
  };
}
