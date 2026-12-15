import * as THREE from "three";

/**
 * A box of size `sx` x `sy` x `sz` centred on the origin, with every edge
 * and corner rounded to `radius`. Each face is a fixed (2 * segments + 1)^2
 * quad grid, so the topology depends only on `segments` (segments 1 is 108
 * triangles, 2 is 300), never on the size: a resize morphs vertex for vertex.
 *
 * Vertices are placed by clamp-and-push: a point on the plain box is clamped
 * into the inner box shrunk by `radius`, then pushed back out by `radius`
 * along the offset. Flat face regions are written as exactly +-size/2, so the
 * bounding box equals the plain box. Normals are the push directions: smooth
 * across the bevels, flat on the faces.
 */
export function roundedBox(
  sx: number,
  sy: number,
  sz: number,
  radius: number,
  segments = 1,
): THREE.BufferGeometry {
  const half = [sx / 2, sy / 2, sz / 2].map((value) =>
    Number.isFinite(value) ? Math.abs(value) : 0,
  );
  const r = Math.min(
    Math.max(0, Number.isFinite(radius) ? radius : 0),
    Math.min(...half) * 0.999,
  );
  const steps = Math.max(1, Math.round(segments));
  // Grid stops along one face axis, from -half to +half. The bevel stops are
  // placed so that pushed vertices fall at equal angles of the 45-degree arc
  // each face owns; the flat middle is one quad.
  const stops = (h: number) => {
    const inner = h - r;
    const bevel = Array.from(
      { length: steps },
      (_, k) => inner + r * Math.tan(((steps - k) / steps) * (Math.PI / 4)),
    );
    return [...bevel.map((v) => -v), -inner, inner, ...bevel.reverse()];
  };
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const point = [0, 0, 0];
  const offset = [0, 0, 0];
  // Each face: its normal axis and sign, then two in-plane axes ordered so
  // that u x v points outward (counter-clockwise front faces).
  const faces: [axis: number, sign: number, u: number, v: number][] = [
    [0, 1, 1, 2],
    [0, -1, 2, 1],
    [1, 1, 2, 0],
    [1, -1, 0, 2],
    [2, 1, 0, 1],
    [2, -1, 1, 0],
  ];
  for (const [axis, sign, u, v] of faces) {
    const us = stops(half[u]);
    const vs = stops(half[v]);
    const base = positions.length / 3;
    for (const pv of vs)
      for (const pu of us) {
        point[axis] = sign * half[axis];
        point[u] = pu;
        point[v] = pv;
        let length = 0;
        for (let a = 0; a < 3; a++) {
          const limit = half[a] - r;
          offset[a] = point[a] - Math.min(limit, Math.max(-limit, point[a]));
          length += offset[a] * offset[a];
        }
        length = Math.sqrt(length) || 1;
        for (let a = 0; a < 3; a++) {
          const limit = half[a] - r;
          const n = offset[a] / length;
          const inner = Math.min(limit, Math.max(-limit, point[a]));
          // A face's flat region sits exactly on the plain box.
          positions.push(
            n === 1 || n === -1
              ? n * half[a]
              : Math.min(half[a], Math.max(-half[a], inner + n * r)),
          );
          normals.push(n);
        }
      }
    const row = us.length;
    for (let j = 0; j + 1 < vs.length; j++)
      for (let i = 0; i + 1 < row; i++) {
        const a = base + j * row + i;
        const b = a + 1;
        const c = a + row + 1;
        const d = a + row;
        indices.push(a, b, d, b, c, d);
      }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return geometry;
}
