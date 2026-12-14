"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { PointLight } from "three";
import type { Entity } from "@/lib/protocol";
import type { GameSession } from "@/lib/game-session";
import { resolvedEntityLightIntensity } from "@/lib/entity-light";
import { useOrb } from "@/lib/store";

/** Mounted inside the object's transformed group; no shadows or extra pass. */
export function EntityLight({
  entity,
  session,
}: {
  entity: Entity;
  session: GameSession;
}) {
  const light = useRef<PointLight>(null);
  useFrame(() => {
    if (!light.current) return;
    const override = useOrb.getState().playing
      ? session.entityOverride(entity.id)
      : undefined;
    light.current.intensity = resolvedEntityLightIntensity(entity, override);
  });
  if (!entity.light || entity.stage !== "ready") return null;
  return (
    <pointLight
      ref={light}
      color={entity.light.color}
      intensity={entity.light.intensity}
      distance={entity.light.distance}
      decay={2}
      castShadow={false}
    />
  );
}
