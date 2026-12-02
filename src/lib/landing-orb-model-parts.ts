import * as THREE from "three";
import type { OrbVector } from "./landing-orb-art-types";

export type Geometry = THREE.BufferGeometry;
export type Piece = {
  geometry: Geometry;
  color: string;
  position?: OrbVector;
  scale?: OrbVector;
  rotation?: OrbVector;
};
const up = new THREE.Vector3(0, 1, 0);
export const point = (position: OrbVector) => new THREE.Vector3(...position);
export const bands = (count: number) =>
  Array.from({ length: count }, (_, index) => (index / count) * Math.PI * 2);
export const oval = (
  position: OrbVector,
  scale: OrbVector,
  color: string,
  detail = 10,
): Piece => ({
  geometry: new THREE.SphereGeometry(1, detail, 5),
  position,
  scale,
  color,
});
export const facet = (
  position: OrbVector,
  scale: OrbVector,
  color: string,
  rotation?: OrbVector,
): Piece => ({
  geometry: new THREE.IcosahedronGeometry(1),
  position,
  scale,
  rotation,
  color,
});
export const plate = (
  position: OrbVector,
  scale: OrbVector,
  color: string,
  rotation?: OrbVector,
): Piece => ({
  geometry: new THREE.BoxGeometry(1, 1, 1),
  position,
  scale,
  rotation,
  color,
});
export const lathe = (
  points: readonly (readonly [number, number])[],
  color: string,
  position?: OrbVector,
  segments = 14,
  rotation?: OrbVector,
): Piece => ({
  geometry: new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  ),
  position,
  rotation,
  color,
});
export const ring = (
  position: OrbVector,
  radius: number,
  tube: number,
  color: string,
  rotation: OrbVector = [-Math.PI / 2, 0, 0],
): Piece => ({
  geometry: new THREE.TorusGeometry(radius, tube, 5, 20),
  position,
  rotation,
  color,
});
export const pipe = (
  coords: OrbVector[],
  radius: number,
  color: string,
  count = 10,
): Piece => ({
  geometry: new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(coords.map(point)),
    count,
    radius,
    5,
    false,
  ),
  color,
});
export function branch(
  start: OrbVector,
  end: OrbVector,
  base: number,
  tip: number,
  color: string,
): Piece {
  const a = point(start);
  const b = point(end);
  const direction = b.clone().sub(a);
  const geometry = new THREE.CylinderGeometry(tip, base, direction.length(), 6);
  geometry.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(up, direction.normalize()),
  );
  return { geometry, color, position: a.add(b).multiplyScalar(0.5).toArray() };
}
