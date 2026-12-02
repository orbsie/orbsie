import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  compactOrbLandmark,
  orbLandmarkGeometry,
  orbLandmarkMatrix,
  orbLandmarkRoughness,
} from "@/lib/landing-orb-geometry";
import type { OrbArt, OrbLandmark } from "@/lib/landing-orb-art-types";
import type { LandingOrbTheme } from "@/lib/landing-orb-themes";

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
  const compact = compactOrbLandmark(first);
  const showcase = first.showcase;
  const geometry = useMemo(
    () => orbLandmarkGeometry(first.shape, compact, showcase),
    [first.shape, compact, showcase],
  );
  const transforms = useMemo(
    () =>
      landmarks.map((landmark) => ({
        matrix: orbLandmarkMatrix(landmark, theme, art, inverse),
        color: new THREE.Color(landmark.color),
      })),
    [art, inverse, landmarks, theme],
  );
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
    <instancedMesh
      ref={batch}
      args={[geometry, undefined, transforms.length]}
      castShadow={Boolean(first.castsShadow)}
      receiveShadow={Boolean(first.castsShadow)}
    >
      {first.light ? (
        <meshBasicMaterial
          ref={material as React.RefObject<THREE.MeshBasicMaterial>}
          transparent={Boolean(first.drift)}
          vertexColors
        />
      ) : (
        <meshStandardMaterial
          ref={material as React.RefObject<THREE.MeshStandardMaterial>}
          roughness={orbLandmarkRoughness(first.shape)}
          vertexColors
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
  const [fineDetailReady, setFineDetailReady] = useState(false);
  useEffect(() => {
    // Let the globe and the main models paint before uploading tiny instances.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setFineDetailReady(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const batches = useMemo(() => {
    const result = new Map<string, OrbLandmark[]>();
    for (const landmark of art.landmarks) {
      const compact = compactOrbLandmark(landmark);
      if (compact && !fineDetailReady) continue;
      const key = `${landmark.shape}-${compact}-${Boolean(landmark.showcase)}-${Boolean(landmark.light)}-${Boolean(landmark.drift)}-${Boolean(landmark.castsShadow)}`;
      const group = result.get(key);
      if (group) group.push(landmark);
      else result.set(key, [landmark]);
    }
    return result;
  }, [art, fineDetailReady]);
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
