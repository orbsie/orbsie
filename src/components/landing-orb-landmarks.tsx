import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { sculptedOrbSurface } from "@/lib/landing-orb-art";
import type {
  OrbArt,
  OrbLandmark,
  OrbShape,
} from "@/lib/landing-orb-art-types";
import type { LandingOrbTheme } from "@/lib/landing-orb-themes";

const yAxis = new THREE.Vector3(0, 1, 0);

function geometryFor(shape: OrbShape): THREE.BufferGeometry {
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
          new THREE.Vector2(0, -0.5),
          new THREE.Vector2(0.78, -0.5),
          new THREE.Vector2(1, 0.13),
          new THREE.Vector2(0, 0.66),
        ],
        5,
      );
  }
}

function LandmarkBatch({
  landmarks,
  theme,
  art,
  inverse,
}: {
  landmarks: OrbLandmark[];
  theme: LandingOrbTheme;
  art: OrbArt;
  inverse: THREE.Quaternion;
}) {
  const batch = useRef<THREE.InstancedMesh>(null);
  const material = useRef<THREE.MeshStandardMaterial | THREE.MeshBasicMaterial>(
    null,
  );
  const preference = useMemo(
    () =>
      typeof window === "undefined"
        ? undefined
        : window.matchMedia("(prefers-reduced-motion: reduce)"),
    [],
  );
  const first = landmarks[0];
  const geometry = useMemo(() => geometryFor(first.shape), [first.shape]);
  const transforms = useMemo(() => {
    const normal = new THREE.Vector3();
    const dummy = new THREE.Object3D();
    const turn = new THREE.Quaternion();
    return landmarks.map((landmark) => {
      const point = landmark.direction;
      const radius = sculptedOrbSurface(theme, art, ...point).radius;
      normal
        .set(...point)
        .normalize()
        .applyQuaternion(inverse);
      dummy.position.copy(normal).multiplyScalar(3 * (radius + landmark.lift));
      dummy.quaternion
        .setFromUnitVectors(yAxis, normal)
        .multiply(turn.setFromAxisAngle(yAxis, landmark.turn));
      dummy.scale.set(...landmark.scale).multiplyScalar(3);
      dummy.updateMatrix();
      return {
        matrix: dummy.matrix.clone(),
        color: new THREE.Color(landmark.color),
      };
    });
  }, [art, inverse, landmarks, theme]);
  useLayoutEffect(() => {
    const mesh = batch.current;
    if (!mesh) return;
    for (const [index, entry] of transforms.entries()) {
      mesh.setMatrixAt(index, entry.matrix);
      mesh.setColorAt(index, entry.color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [transforms]);
  useLayoutEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(({ clock }) => {
    if (!first.drift || !batch.current || !material.current) return;
    const time = preference?.matches ? 0 : clock.elapsedTime;
    if (first.light) {
      material.current.opacity = 0.82 + Math.sin(time * 1.6) * 0.13;
    } else {
      batch.current.rotation.y = Math.sin(time * 0.42) * 0.045;
    }
  });
  return (
    <instancedMesh ref={batch} args={[geometry, undefined, transforms.length]}>
      {first.light ? (
        <meshBasicMaterial
          ref={material as React.RefObject<THREE.MeshBasicMaterial>}
          transparent={Boolean(first.drift)}
        />
      ) : (
        <meshStandardMaterial
          ref={material as React.RefObject<THREE.MeshStandardMaterial>}
          roughness={first.shape === "crystal" ? 0.31 : 0.75}
          flatShading={first.shape === "crystal" || first.shape === "pebble"}
        />
      )}
    </instancedMesh>
  );
}

export function LandingOrbLandmarks({
  art,
  theme,
  inverse,
}: {
  art: OrbArt;
  theme: LandingOrbTheme;
  inverse: THREE.Quaternion;
}) {
  const batches = useMemo(() => {
    const result = new Map<string, OrbLandmark[]>();
    for (const landmark of art.landmarks) {
      const key = `${landmark.shape}-${Boolean(landmark.light)}-${Boolean(landmark.drift)}`;
      const group = result.get(key);
      if (group) group.push(landmark);
      else result.set(key, [landmark]);
    }
    return result;
  }, [art]);
  return [...batches].map(([key, landmarks]) => (
    <LandmarkBatch
      key={key}
      art={art}
      theme={theme}
      inverse={inverse}
      landmarks={landmarks}
    />
  ));
}
