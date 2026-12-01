import { BufferAttribute, type BufferGeometry } from "three";
import { GENERATED_SURFACE_ATTRIBUTE } from "./generated-materials";

/** Take ownership of a cloned geometry and project each triangle's dominant plane. */
export function prepareSurfaceMaterialGeometry(
  owned: BufferGeometry,
  repeatMeters: number,
): BufferGeometry {
  const geometry = owned.index ? owned.toNonIndexed() : owned;
  if (geometry !== owned) {
    geometry.userData = owned.userData;
    owned.dispose();
  }
  const position = geometry.getAttribute("position");
  const uv = new Float32Array(position.count * 2);
  const colors = new Float32Array(position.count * 3).fill(1);
  for (let i = 0; i < position.count; i += 3) {
    const ax = position.getX(i + 1) - position.getX(i);
    const ay = position.getY(i + 1) - position.getY(i);
    const az = position.getZ(i + 1) - position.getZ(i);
    const bx = position.getX(i + 2) - position.getX(i);
    const by = position.getY(i + 2) - position.getY(i);
    const bz = position.getZ(i + 2) - position.getZ(i);
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const side =
      Math.abs(nx) >= Math.max(Math.abs(ny), Math.abs(nz))
        ? 0
        : Math.abs(ny) >= Math.abs(nz)
          ? 1
          : 2;
    for (let vertex = i; vertex < i + 3; vertex++) {
      const x = position.getX(vertex),
        y = position.getY(vertex),
        z = position.getZ(vertex);
      const u =
        side === 0
          ? nx < 0
            ? z
            : -z
          : side === 1 && ny < 0
            ? -x
            : side === 2 && nz < 0
              ? -x
              : x;
      const v = side === 1 ? -z : y;
      uv[2 * vertex] = u / repeatMeters;
      uv[2 * vertex + 1] = v / repeatMeters;
    }
  }
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.setAttribute(
    "formationColor",
    new BufferAttribute(colors.slice(), 3),
  );
  geometry.deleteAttribute(GENERATED_SURFACE_ATTRIBUTE);
  return geometry;
}
