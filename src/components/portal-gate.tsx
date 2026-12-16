import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { renderedProject } from "@/lib/campaign-world";
import {
  portalGateHint,
  portalGateOpen,
  portalGates,
  portalHintStore,
  type PortalGate,
} from "@/lib/game-progress";
import type { GameSession } from "@/lib/game-session";
import {
  movingEntityPosition,
  touchesEntity,
  type PlayerState,
} from "@/lib/gameplay";
import { gameplayObservationRequested } from "@/lib/gameplay-observation";
import type { Entity } from "@/lib/protocol";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
  usesRuntimeSceneMatrices,
} from "@/lib/scene-runtime";
import { useOrb } from "@/lib/store";
import {
  PORTAL_DISC_CENTER_Y,
  PORTAL_DISC_RADIUS,
  setPortalSwirlOpenness,
} from "./portal-swirl";

/**
 * A locked or open state for each portal that wins the game.
 *
 * The portal's own swirl is drawn by its Formation (portal-swirl.tsx); this
 * adds a ring in the same plane: dim with a lock while the win conditions
 * fail, then bright, slowly turning and lit by a few motes once they pass,
 * over a 400 ms ease, and it reports that ease to the swirl, which dims
 * with the ring. Walking into a locked portal publishes a short hint for the
 * HUD, naming what that portal's own rule still needs.
 * Display only: nothing here changes what the game does. The software
 * renderer (no WebGL) draws neither the ring nor the hint.
 */

/** Local frame of the portal disc that Formation draws (world.tsx). */
const DISC_CENTER_Y = PORTAL_DISC_CENTER_Y;
const DISC_RADIUS = PORTAL_DISC_RADIUS;
const TRANSITION_SECONDS = 0.4;
const MOTES = 18;
const LOCKED = {
  ring: new THREE.Color("#6d8279"),
  arc: new THREE.Color("#8b9d94"),
};
const OPEN = {
  ring: new THREE.Color("#fff3b0"),
  arc: new THREE.Color("#ffd970"),
};
const ignoreRaycast = () => undefined;
let motionPreference: MediaQueryList | undefined;
const reducedMotion = () => {
  if (typeof window === "undefined") return false;
  motionPreference ??= window.matchMedia("(prefers-reduced-motion: reduce)");
  return motionPreference.matches;
};
const ease = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

type GateObservation = {
  id: string;
  open: boolean;
  mix: number;
  screen: { x: number; y: number; width: number; height: number };
};
type ObservationGlobal = typeof globalThis & {
  __ORBSIE_PORTAL_GATES__?: Record<string, GateObservation>;
};

function lockTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d");
  if (context) {
    context.lineJoin = "round";
    context.lineCap = "round";
    // Shackle.
    context.strokeStyle = "#f7f4e4";
    context.lineWidth = 13;
    context.beginPath();
    context.arc(64, 54, 22, Math.PI, 0);
    context.lineTo(86, 66);
    context.moveTo(42, 54);
    context.lineTo(42, 66);
    context.stroke();
    // Body.
    context.fillStyle = "#f7f4e4";
    context.beginPath();
    if (typeof context.roundRect === "function")
      context.roundRect(30, 62, 68, 50, 12);
    else context.rect(30, 62, 68, 50);
    context.fill();
    context.fillStyle = "#38574d";
    context.beginPath();
    context.arc(64, 82, 7, 0, Math.PI * 2);
    context.fill();
    context.fillRect(61, 84, 6, 14);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function moteTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const context = canvas.getContext("2d");
  if (context) {
    const glow = context.createRadialGradient(16, 16, 0, 16, 16, 16);
    glow.addColorStop(0, "rgba(255,250,220,1)");
    glow.addColorStop(0.4, "rgba(255,236,160,0.55)");
    glow.addColorStop(1, "rgba(255,236,160,0)");
    context.fillStyle = glow;
    context.fillRect(0, 0, 32, 32);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * The gate's materials. The shader warm-up (src/lib/shader-warmup.ts) links
 * their programs on the landing with this factory, as Play mounts the gate
 * on its first frame.
 */
export function createPortalGateMaterials(maps: {
  lock: THREE.Texture;
  mote: THREE.Texture;
}) {
  const ring = new THREE.MeshBasicMaterial({
    color: LOCKED.ring.clone(),
    transparent: true,
    opacity: 0.8,
    toneMapped: false,
  });
  const arc = new THREE.MeshBasicMaterial({
    color: LOCKED.arc.clone(),
    transparent: true,
    opacity: 0.55,
    toneMapped: false,
  });
  const lock = new THREE.MeshBasicMaterial({
    map: maps.lock,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const motes = new THREE.PointsMaterial({
    map: maps.mote,
    color: OPEN.arc.clone(),
    size: 0.16,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    // Over the gold ring or the swirl, additive motes summed to near-white
    // sparkles that read as the win's glint; blended, they stay gold.
    toneMapped: false,
  });
  return { ring, arc, lock, motes };
}

function GateRing({
  gate,
  entity,
  session,
  player,
}: {
  gate: PortalGate;
  entity: Entity;
  session: GameSession;
  player: { current: PlayerState };
}) {
  const group = useRef<THREE.Group>(null);
  const spin = useRef<THREE.Group>(null);
  const corner = useMemo(() => new THREE.Vector3(), []);
  const resources = useMemo(() => {
    const lockMap = lockTexture();
    const moteMap = moteTexture();
    const { ring, arc, lock, motes } = createPortalGateMaterials({
      lock: lockMap,
      mote: moteMap,
    });
    const positions = new Float32Array(MOTES * 3);
    for (let index = 0; index < MOTES; index++) {
      const angle = (index / MOTES) * Math.PI * 2;
      const radius = DISC_RADIUS * (1.12 + 0.16 * Math.sin(index * 2.7));
      positions[index * 3] = Math.cos(angle) * radius;
      positions[index * 3 + 1] = Math.sin(angle) * radius;
      positions[index * 3 + 2] = 0.06 * Math.cos(index * 1.9);
    }
    const moteGeometry = new THREE.BufferGeometry();
    moteGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(positions, 3),
    );
    return {
      ring,
      arc,
      lock,
      lockMap,
      motes,
      moteMap,
      moteGeometry,
      ringGeometry: new THREE.TorusGeometry(DISC_RADIUS * 1.08, 0.045, 10, 72),
      arcGeometry: new THREE.TorusGeometry(
        DISC_RADIUS * 1.24,
        0.03,
        8,
        72,
        Math.PI * 1.35,
      ),
      lockGeometry: new THREE.PlaneGeometry(0.46, 0.46),
    };
  }, []);
  useEffect(
    () => () => {
      for (const resource of Object.values(resources)) resource.dispose();
    },
    [resources],
  );
  // Out of Play, or no longer a gate: the portal's swirl shines again.
  useEffect(
    () => () => setPortalSwirlOpenness(gate.entityId),
    [gate.entityId],
  );
  const transition = useRef<number | undefined>(undefined);
  const touching = useRef(false);
  useFrame(({ clock, camera, size }, delta) => {
    const root = group.current;
    if (!root) return;
    const state = useOrb.getState();
    const project = renderedProject(state);
    const sessionState = session.state;
    const snapshot = {
      variables: sessionState?.variables,
      score: sessionState?.score,
      modules: sessionState?.modules,
      collected: state.score,
    };
    const open = portalGateOpen(gate, project, snapshot);
    // The first frame shows the current state without animating into it.
    transition.current ??= open ? 1 : 0;
    const step = Math.min(delta, 0.1) / TRANSITION_SECONDS;
    transition.current = open
      ? Math.min(1, transition.current + step)
      : Math.max(0, transition.current - step);
    const mix = ease(transition.current);

    const effective = session.effectiveEntity(entity);
    root.visible = effective !== null;
    if (!effective) return;
    const time = clock.elapsedTime;
    let matrix: THREE.Matrix4 | undefined;
    if (usesRuntimeSceneMatrices(project)) {
      matrix = runtimeEntityMatrix(
        resolveRuntimeScene(project),
        entity,
        time,
        session.entityOverride(entity.id),
        session.entityOverride,
        session.catalogAttachmentPose,
      );
      root.matrixAutoUpdate = false;
      root.matrix.copy(matrix);
      root.matrixWorldNeedsUpdate = true;
    } else {
      root.matrixAutoUpdate = true;
      root.position.set(...movingEntityPosition(effective, time));
      root.scale.set(...entity.scale);
    }

    const { ring, arc, lock, motes } = resources;
    ring.color.lerpColors(LOCKED.ring, OPEN.ring, mix);
    ring.opacity = 0.8 + 0.2 * mix;
    arc.color.lerpColors(LOCKED.arc, OPEN.arc, mix);
    arc.opacity = 0.55 + 0.4 * mix;
    setPortalSwirlOpenness(gate.entityId, mix);
    lock.opacity = 1 - mix;
    motes.opacity = 0.95 * mix;
    if (spin.current && !reducedMotion())
      spin.current.rotation.z += Math.min(delta, 0.1) * (0.15 + 0.6 * mix);

    // Walking into a locked portal says what still opens it.
    const inside = touchesEntity(
      effective,
      player.current.position,
      time,
      matrix,
    );
    if (inside && !touching.current && !open && state.playing)
      portalHintStore.setState({
        hint: {
          message: portalGateHint(gate, project, snapshot),
          id: (portalHintStore.getState().hint?.id ?? 0) + 1,
        },
      });
    touching.current = inside;

    if (gameplayObservationRequested()) {
      root.updateWorldMatrix(true, false);
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      const extent = DISC_RADIUS * 1.3;
      for (const [x, y] of [
        [-extent, -extent],
        [extent, -extent],
        [-extent, extent],
        [extent, extent],
      ]) {
        corner
          .set(x, DISC_CENTER_Y + y, 0)
          .applyMatrix4(root.matrixWorld)
          .project(camera);
        const px = ((corner.x + 1) / 2) * size.width;
        const py = ((1 - corner.y) / 2) * size.height;
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minY = Math.min(minY, py);
        maxY = Math.max(maxY, py);
      }
      const target = globalThis as ObservationGlobal;
      target.__ORBSIE_PORTAL_GATES__ ??= {};
      target.__ORBSIE_PORTAL_GATES__[gate.entityId] = {
        id: gate.entityId,
        open,
        mix,
        screen: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
      };
    }
  });
  return (
    <group ref={group} position={entity.position} scale={entity.scale}>
      <group position={[0, DISC_CENTER_Y, 0]}>
        <mesh
          geometry={resources.ringGeometry}
          material={resources.ring}
          raycast={ignoreRaycast}
        />
        <group ref={spin}>
          <mesh
            geometry={resources.arcGeometry}
            material={resources.arc}
            raycast={ignoreRaycast}
          />
          <points
            geometry={resources.moteGeometry}
            material={resources.motes}
            raycast={ignoreRaycast}
            renderOrder={4}
          />
        </group>
        <mesh
          geometry={resources.lockGeometry}
          material={resources.lock}
          position={[0, 0, 0.03]}
          raycast={ignoreRaycast}
          renderOrder={4}
        />
      </group>
    </group>
  );
}

/** Mounted once beside the player inside the world's Scene. */
export function PortalGates({
  session,
  player,
}: {
  session: GameSession;
  player: { current: PlayerState };
}) {
  const playing = useOrb((state) => state.playing);
  const project = useOrb(renderedProject);
  const gates = useMemo(() => portalGates(project), [project]);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    if (playing && gates.length) invalidate();
  }, [gates, invalidate, playing]);
  if (!playing) return null;
  return gates.map((gate) => {
    const entity = project.entities.find(({ id }) => id === gate.entityId);
    return entity ? (
      <GateRing
        key={gate.entityId}
        gate={gate}
        entity={entity}
        session={session}
        player={player}
      />
    ) : null;
  });
}
