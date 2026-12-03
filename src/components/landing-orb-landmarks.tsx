import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  compactOrbLandmark,
  orbLandmarkGeometry,
  orbLandmarkMaterial,
  orbLandmarkMatrix,
} from "@/lib/landing-orb-geometry";
import type { OrbArt, OrbLandmark } from "@/lib/landing-orb-art-types";
import type { LandingOrbTheme } from "@/lib/landing-orb-themes";

function LandmarkBatch({
  landmarks,
  theme,
  art,
  inverse,
  opacity,
  envMap,
}: {
  landmarks: OrbLandmark[];
  theme: LandingOrbTheme;
  art: OrbArt;
  inverse: THREE.Quaternion;
  opacity: React.RefObject<number>;
  envMap?: THREE.Texture;
}) {
  const batch = useRef<THREE.InstancedMesh>(null);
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
  const material = useMemo(
    () => orbLandmarkMaterial(geometry, first),
    [geometry, first],
  );
  const materials = useMemo(
    () => (Array.isArray(material) ? material : [material]),
    [material],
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
  useLayoutEffect(() => {
    for (const entry of materials) {
      if (entry instanceof THREE.MeshStandardMaterial) {
        entry.envMap = envMap ?? null;
        entry.envMapIntensity = 0.85;
        entry.needsUpdate = true;
      }
    }
  }, [envMap, materials]);
  useLayoutEffect(() => () => geometry.dispose(), [geometry]);
  useLayoutEffect(
    () => () => {
      for (const entry of materials) entry.dispose();
    },
    [materials],
  );
  useFrame(({ clock }) => {
    if (!batch.current) return;
    const fade = opacity.current;
    batch.current.visible = fade > 0;
    if (!batch.current.visible) return;
    // A fading landmark should not leave a solid silhouette in the shadow map.
    batch.current.castShadow = Boolean(first.castsShadow) && fade === 1;

    const time = preference?.matches ? 0 : clock.elapsedTime;
    const driftingLight = Boolean(first.drift && first.light);
    if (first.drift && !driftingLight)
      batch.current.rotation.y = Math.sin(time * 0.42) * 0.045;
    const transparent = fade < 1 || driftingLight;
    const alpha =
      fade * (driftingLight ? 0.82 + Math.sin(time * 1.6) * 0.13 : 1);
    for (const entry of materials) {
      if (entry.transparent !== transparent) {
        entry.transparent = transparent;
        entry.needsUpdate = true;
      }
      entry.depthWrite = fade === 1;
      entry.opacity = alpha;
    }
  });
  return (
    <instancedMesh
      ref={batch}
      args={[geometry, material, transforms.length]}
      castShadow={Boolean(first.castsShadow)}
      receiveShadow={Boolean(first.castsShadow)}
    />
  );
}

export function LandingOrbLandmarks({
  art,
  theme,
  inverse,
  opacity,
  envMap,
}: {
  art: OrbArt;
  theme: LandingOrbTheme;
  inverse: THREE.Quaternion;
  opacity: React.RefObject<number>;
  envMap?: THREE.Texture;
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
      opacity={opacity}
      envMap={envMap}
      landmarks={landmarks}
    />
  ));
}
