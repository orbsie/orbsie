import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  landingOrbLandmarkBatches,
  orbLandmarkGeometry,
  orbLandmarkMaterial,
  orbLandmarkMatrix,
} from "@/lib/landing-orb-geometry";
import type { OrbArt, OrbLandmark } from "@/lib/landing-orb-art-types";
import type { LandingOrbTheme } from "@/lib/landing-orb-themes";
import { landingOrbMotion } from "@/lib/landing-orb-presentation";
import type { LandingOrbTier } from "@/lib/render-budget";

function LandmarkBatch({
  landmarks,
  theme,
  art,
  inverse,
  opacity,
  compact,
  castShadow,
  envMap,
  envIntensity,
}: {
  compact: boolean;
  castShadow: boolean;
  landmarks: OrbLandmark[];
  theme: LandingOrbTheme;
  art: OrbArt;
  inverse: THREE.Quaternion;
  opacity: React.RefObject<number>;
  envMap?: THREE.Texture;
  envIntensity: number;
}) {
  const batch = useRef<THREE.InstancedMesh>(null);
  const first = landmarks[0];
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
        entry.envMapIntensity = envIntensity;
        entry.needsUpdate = true;
      }
    }
  }, [envMap, envIntensity, materials]);
  useLayoutEffect(() => () => geometry.dispose(), [geometry]);
  useLayoutEffect(
    () => () => {
      for (const entry of materials) entry.dispose();
    },
    [materials],
  );
  useFrame(() => {
    if (!batch.current) return;
    const fade = opacity.current;
    batch.current.visible = fade > 0;
    if (!batch.current.visible) return;
    // A fading landmark should not leave a solid silhouette in the shadow map.
    batch.current.castShadow = castShadow && fade === 1;

    const { time } = landingOrbMotion;
    const driftingLight = Boolean(first.drift && first.light);
    if (first.drift && !driftingLight)
      batch.current.rotation.y = Math.sin(time * 0.42) * 0.045;
    const transparent = fade < 1 || driftingLight;
    const alpha =
      fade * (driftingLight ? 0.91 + Math.sin(time * 0.58) * 0.055 : 1);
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
      castShadow={castShadow}
      receiveShadow={castShadow}
    />
  );
}

export function LandingOrbLandmarks({
  art,
  theme,
  inverse,
  opacity,
  tier,
  envMap,
  envIntensity,
}: {
  art: OrbArt;
  theme: LandingOrbTheme;
  inverse: THREE.Quaternion;
  opacity: React.RefObject<number>;
  tier: LandingOrbTier;
  envMap?: THREE.Texture;
  envIntensity: number;
}) {
  const [fineDetailReady, setFineDetailReady] = useState(false);
  useEffect(() => {
    // Let the globe and the main models paint before uploading tiny instances.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setFineDetailReady(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const batches = useMemo(
    () => landingOrbLandmarkBatches(art.landmarks, tier, fineDetailReady),
    [art, fineDetailReady, tier],
  );
  return batches.map(({ key, landmarks, compact, castShadow }) => (
    <LandmarkBatch
      key={key}
      art={art}
      theme={theme}
      inverse={inverse}
      opacity={opacity}
      compact={compact}
      castShadow={castShadow}
      envMap={envMap}
      envIntensity={envIntensity}
      landmarks={landmarks}
    />
  ));
}
