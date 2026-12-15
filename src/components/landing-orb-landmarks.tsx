import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  landingOrbLandmarkBatches,
  orbLandmarkMaterial,
  orbLandmarkMatrix,
} from "@/lib/landing-orb-geometry";
import {
  landingLandmarkGeometry,
  retainLandingGeometry,
} from "@/lib/landing-orb-resource-cache";
import type { OrbArt, OrbLandmark } from "@/lib/landing-orb-art-types";
import type { LandingOrbTheme } from "@/lib/landing-orb-themes";
import { landingOrbMotion } from "@/lib/landing-orb-presentation";
import type { LandingOrbTier } from "@/lib/render-budget";

function LandmarkBatch({
  landmarks,
  theme,
  art,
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
  opacity: React.RefObject<number>;
  envMap?: THREE.Texture;
  envIntensity: number;
}) {
  const batch = useRef<THREE.InstancedMesh>(null);
  const first = landmarks[0];
  const showcase = first.showcase;
  // Shared per shape and detail, so returning to the planet reuses it.
  const geometry = useMemo(
    () => landingLandmarkGeometry(first.shape, compact, showcase),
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
  // Landmarks sit in the art's own frame; the globe group applies the roll.
  const transforms = useMemo(
    () =>
      landmarks.map((landmark) => ({
        matrix: orbLandmarkMatrix(landmark, theme, art),
        color: new THREE.Color(landmark.color),
      })),
    [art, landmarks, theme],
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
  // Batches can share one cached mesh; the last one to unmount frees its GPU
  // buffers, and the cached CPU mesh uploads again on reuse.
  useLayoutEffect(() => retainLandingGeometry(geometry), [geometry]);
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
  opacity,
  tier,
  envMap,
  envIntensity,
}: {
  art: OrbArt;
  theme: LandingOrbTheme;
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
      opacity={opacity}
      compact={compact}
      castShadow={castShadow}
      envMap={envMap}
      envIntensity={envIntensity}
      landmarks={landmarks}
    />
  ));
}
