import type { BufferGeometry, Matrix4, PerspectiveCamera } from "three";

export type GeneratedRenderLOD = {
  readonly geometry: BufferGeometry;
  readonly maxDisplacement: number;
  readonly silhouetteDifference: number;
  readonly boundsDrift: number;
};

/** Compare near-side projected error in CSS pixels, including parent transforms. */
export function shouldUseGeneratedRenderLOD(
  geometry: BufferGeometry,
  detail: GeneratedRenderLOD,
  world: Matrix4,
  camera: PerspectiveCamera,
  viewportHeight: number,
  alreadyReduced = false,
): boolean {
  const sphere = geometry.boundingSphere;
  if (!sphere || !camera.isPerspectiveCamera || viewportHeight <= 0)
    return false;
  const m = world.elements;
  const v = camera.matrixWorldInverse.elements;
  const { x, y, z } = sphere.center;
  const worldX = m[0] * x + m[4] * y + m[8] * z + m[12];
  const worldY = m[1] * x + m[5] * y + m[9] * z + m[13];
  const worldZ = m[2] * x + m[6] * y + m[10] * z + m[14];
  const depth = -(v[2] * worldX + v[6] * worldY + v[10] * worldZ + v[14]);
  // Bound the largest singular value even for sheared parent transforms.
  const a = m[0] ** 2 + m[1] ** 2 + m[2] ** 2;
  const b = m[4] ** 2 + m[5] ** 2 + m[6] ** 2;
  const c = m[8] ** 2 + m[9] ** 2 + m[10] ** 2;
  const ab = Math.abs(m[0] * m[4] + m[1] * m[5] + m[2] * m[6]);
  const ac = Math.abs(m[0] * m[8] + m[1] * m[9] + m[2] * m[10]);
  const bc = Math.abs(m[4] * m[8] + m[5] * m[9] + m[6] * m[10]);
  const worldScale = Math.sqrt(Math.max(a + ab + ac, b + ab + bc, c + ac + bc));
  const radius = sphere.radius * worldScale;
  const nearest = depth - radius;
  if (!(nearest > camera.near) || !(radius > 0)) return false;
  const pixelsPerMeter =
    (viewportHeight * camera.projectionMatrix.elements[5]) / (2 * nearest);
  return (
    pixelsPerMeter > 0 &&
    2 * radius * pixelsPerMeter <= (alreadyReduced ? 152 : 132) &&
    detail.maxDisplacement * worldScale * pixelsPerMeter <=
      (alreadyReduced ? 2.15 : 1.8)
  );
}
