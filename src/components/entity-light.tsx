"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Entity } from "@/lib/protocol";
import type { GameSession } from "@/lib/game-session";
import {
  assignEntityLights,
  resolvedEntityLightIntensity,
} from "@/lib/entity-light";
import { useOrb } from "@/lib/store";

type EntityLightAnchor = {
  object: THREE.Object3D;
  entity: Entity;
  session: GameSession;
  primary: boolean;
};

/** Anchors per Canvas scene, shared by every lit entity and the pool. */
const anchorsByScene = new WeakMap<THREE.Scene, Set<EntityLightAnchor>>();
function sceneAnchors(scene: THREE.Scene) {
  let anchors = anchorsByScene.get(scene);
  if (!anchors) {
    anchors = new Set();
    anchorsByScene.set(scene, anchors);
  }
  return anchors;
}

/**
 * Marks where an entity's light sits. It renders no light itself: a point
 * light mounting, unmounting or hiding with its object would change the
 * scene's point-light count and recompile every lit material. The
 * scene-level EntityLightPool lights the nearest anchors instead, including
 * anchors in culled groups, so a lamp off screen still lights the ground.
 */
export function EntityLight({
  entity,
  session,
  offset,
  proxy = false,
}: {
  entity: Entity;
  session: GameSession;
  /** Local position of the entity origin inside a proxy's scaled bounds. */
  offset?: readonly [number, number, number];
  proxy?: boolean;
}) {
  const scene = useThree((state) => state.scene);
  const object = useRef<THREE.Group>(null);
  const anchor = useRef<EntityLightAnchor | undefined>(undefined);
  useLayoutEffect(() => {
    if (!object.current) return;
    const anchors = sceneAnchors(scene);
    const current: EntityLightAnchor = {
      object: object.current,
      entity,
      session,
      primary: !proxy,
    };
    anchor.current = current;
    anchors.add(current);
    return () => {
      anchors.delete(current);
      if (anchor.current === current) anchor.current = undefined;
    };
    // Entity and session are refreshed below without re-registering.
  }, [proxy, scene]);
  useLayoutEffect(() => {
    if (!anchor.current) return;
    anchor.current.entity = entity;
    anchor.current.session = session;
  });
  return <group ref={object} position={offset} />;
}

type PoolCandidate = {
  id: string;
  distanceSquared: number;
  primary: boolean;
  position: THREE.Vector3;
  entity: Entity;
  intensity: number;
};

/**
 * A fixed set of always-visible point lights, so the light count in every
 * program key never changes. Mount it inside the parent of the lit
 * entities (the render-local workspace frame); unused lights stay at zero.
 */
export function EntityLightPool({ size }: { size: number }) {
  const scene = useThree((state) => state.scene);
  const frame = useRef<THREE.Group>(null);
  const lights = useRef<(THREE.PointLight | null)[]>([]);
  const scratch = useMemo(
    () => ({
      viewer: new THREE.Vector3(),
      candidates: [] as PoolCandidate[],
      positions: [] as THREE.Vector3[],
    }),
    [],
  );
  // Placed in scene.onBeforeRender, which three runs after every useFrame
  // (lamps already moved this frame) and its world-matrix update, and before
  // it gathers the frame's lights.
  useLayoutEffect(() => {
    let active = true;
    const place = (viewCamera: THREE.Camera) => {
      const parent = frame.current;
      if (!active || !parent) return;
      const fresh = scene.matrixWorldAutoUpdate;
      const playing = useOrb.getState().playing;
      viewCamera.getWorldPosition(scratch.viewer);
      scratch.candidates.length = 0;
      let index = 0;
      for (const anchor of sceneAnchors(scene)) {
        const { entity, session } = anchor;
        if (!entity.light || entity.stage !== "ready") continue;
        const intensity = resolvedEntityLightIntensity(
          entity,
          playing ? session.entityOverride(entity.id) : undefined,
        );
        if (!(intensity > 0)) continue;
        const position = (scratch.positions[index] ??= new THREE.Vector3());
        index += 1;
        if (!fresh) anchor.object.updateWorldMatrix(true, false);
        position.setFromMatrixPosition(anchor.object.matrixWorld);
        scratch.candidates.push({
          id: entity.id,
          distanceSquared: position.distanceToSquared(scratch.viewer),
          primary: anchor.primary,
          position,
          entity,
          intensity,
        });
      }
      const assigned = assignEntityLights(scratch.candidates, size);
      if (!fresh) parent.updateWorldMatrix(true, false);
      for (let slot = 0; slot < lights.current.length; slot++) {
        const light = lights.current[slot];
        if (!light) continue;
        const candidate = assigned[slot];
        if (!candidate?.entity.light) {
          light.intensity = 0;
          continue;
        }
        light.position.copy(candidate.position);
        parent.worldToLocal(light.position);
        // The scene's matrices were already updated for this render.
        light.updateMatrixWorld();
        light.color.set(candidate.entity.light.color);
        light.distance = candidate.entity.light.distance;
        light.intensity = candidate.intensity;
      }
    };
    const previous = scene.onBeforeRender;
    const chained: THREE.Scene["onBeforeRender"] = (
      renderer,
      target,
      viewCamera,
      ...rest
    ) => {
      previous.call(scene, renderer, target, viewCamera, ...rest);
      place(viewCamera);
    };
    scene.onBeforeRender = chained;
    return () => {
      active = false;
      if (scene.onBeforeRender === chained) scene.onBeforeRender = previous;
    };
  }, [scene, scratch, size]);
  return (
    <group ref={frame}>
      {Array.from({ length: size }, (_, slot) => (
        <pointLight
          key={slot}
          ref={(light) => {
            lights.current[slot] = light;
          }}
          intensity={0}
          decay={2}
          castShadow={false}
        />
      ))}
    </group>
  );
}
