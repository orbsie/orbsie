import * as THREE from "three";
import { sculptedOrbSurface } from "./landing-orb-art";
import type { OrbArt, OrbLandmark, OrbShape } from "./landing-orb-art-types";
import type { LandingOrbTheme } from "./landing-orb-themes";

const up = new THREE.Vector3(0, 1, 0);
const right = new THREE.Vector3(1, 0, 0);

export function landingOrbGeometry(
  theme: LandingOrbTheme,
  art: OrbArt | undefined,
  mapped: boolean,
  portrait?: THREE.Quaternion,
) {
  const geometry = new THREE.SphereGeometry(
    3,
    mapped ? 96 : 128,
    mapped ? 72 : 96,
  );
  const position = geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  const colorValue = new THREE.Color();
  const direction = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    direction.fromBufferAttribute(position, i).multiplyScalar(1 / 3);
    // Textured orbs share the sphere's native UVs. Rotate the completed mesh
    // so the opening camera still sees the authored art-board orientation.
    if (!mapped && portrait && art) direction.applyQuaternion(portrait);
    const { radius, color } = sculptedOrbSurface(
      theme,
      art,
      direction.x,
      direction.y,
      direction.z,
    );
    colorValue.setRGB(
      color[0] / 255,
      color[1] / 255,
      color[2] / 255,
      THREE.SRGBColorSpace,
    );
    colorValue.toArray(colors, i * 3);
    position.setXYZ(
      i,
      position.getX(i) * radius,
      position.getY(i) * radius,
      position.getZ(i) * radius,
    );
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  if (mapped && portrait) geometry.applyQuaternion(portrait.clone().invert());
  return geometry;
}

export function orbLandmarkGeometry(shape: OrbShape): THREE.BufferGeometry {
  switch (shape) {
    case "mesa":
      return new THREE.CylinderGeometry(0.84, 1, 1, 8);
    case "cone":
      return new THREE.ConeGeometry(1, 1, 6);
    case "pebble":
      return new THREE.DodecahedronGeometry(1);
    case "tile":
      return new THREE.BoxGeometry(2, 1, 2);
    case "sphere":
      return new THREE.SphereGeometry(1, 10, 6);
    case "bar":
      return new THREE.BoxGeometry(1, 1, 1);
    case "crystal":
      return new THREE.LatheGeometry(
        [
          [0, -0.5],
          [0.78, -0.5],
          [1, 0.13],
          [0, 0.66],
        ].map(([radius, height]) => new THREE.Vector2(radius, height)),
        5,
      );
    case "arch": {
      const outline = new THREE.Shape();
      outline.moveTo(-1, -0.48);
      outline.bezierCurveTo(-1, 0.05, -0.67, 0.48, 0, 0.48);
      outline.bezierCurveTo(0.67, 0.48, 1, 0.05, 1, -0.48);
      outline.lineTo(0.65, -0.48);
      outline.bezierCurveTo(0.66, -0.02, 0.4, 0.21, 0, 0.21);
      outline.bezierCurveTo(-0.4, 0.21, -0.66, -0.02, -0.65, -0.48);
      outline.closePath();
      const geometry = new THREE.ExtrudeGeometry(outline, {
        depth: 0.34,
        bevelSize: 0.04,
        bevelThickness: 0.06,
        bevelSegments: 2,
        curveSegments: 8,
      });
      geometry.translate(0, 0, -0.17);
      geometry.computeVertexNormals();
      return geometry;
    }
  }
}

export function orbLandmarkMatrix(
  landmark: OrbLandmark,
  theme: LandingOrbTheme,
  art: OrbArt,
  inverse?: THREE.Quaternion,
) {
  const { direction, lift, scale, turn, tilt = 0 } = landmark;
  const normal = new THREE.Vector3(...direction).normalize();
  const position = normal
    .clone()
    .multiplyScalar(
      3 * (sculptedOrbSurface(theme, art, ...direction).radius + lift),
    );
  const worldScale = new THREE.Vector3(...scale).multiplyScalar(3);
  const hero = art.hero;
  if (hero) {
    const start = hero.start ?? 0;
    const index = art.landmarks.indexOf(landmark);
    if (index >= start && index < start + hero.count) {
      const pivot = new THREE.Vector3(...hero.anchor).normalize();
      const surface = sculptedOrbSurface(theme, art, pivot.x, pivot.y, pivot.z);
      pivot.multiplyScalar(3 * (surface.radius + (hero.lift ?? 0)));
      position.sub(pivot).multiplyScalar(hero.scale).add(pivot);
      worldScale.multiplyScalar(hero.scale);
    }
  }
  if (inverse) {
    normal.applyQuaternion(inverse);
    position.applyQuaternion(inverse);
  }
  const rotation = new THREE.Quaternion()
    .setFromUnitVectors(up, normal)
    .multiply(new THREE.Quaternion().setFromAxisAngle(up, turn));
  if (tilt)
    rotation.multiply(new THREE.Quaternion().setFromAxisAngle(right, tilt));
  return new THREE.Matrix4().compose(position, rotation, worldScale);
}
