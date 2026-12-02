import {
  GameRigidBodySession,
  type GameRigidBodyFrame,
} from "../../src/lib/game-rigid-body";
import type {
  GameRigidBodyScene,
  GameRigidBodyStep,
} from "../../src/lib/game-rigid-body-schema";

export const hingedDoorScene: GameRigidBodyScene = {
  version: 1,
  bodies: [
    {
      type: "fixed",
      id: "ground",
      position: [0, -0.2, 0],
      collider: { shape: "box", halfExtents: [7, 0.2, 8], friction: 0 },
    },
    { type: "fixed", id: "hinge-post", position: [-1.1, 0.65, 0] },
    {
      type: "dynamic",
      id: "door",
      position: [-0.1, 0.65, 0],
      collider: { shape: "box", halfExtents: [1, 0.55, 0.1], friction: 0 },
      mass: 0.8,
    },
    {
      type: "dynamic",
      id: "ball",
      position: [0.55, 0.35, -1.4],
      collider: { shape: "sphere", radius: 0.35, friction: 0 },
    },
    {
      type: "fixed",
      id: "exit-sensor",
      position: [0.65, 0.35, 1.9],
      collider: { shape: "box", halfExtents: [0.5, 0.5, 0.2] },
      sensor: true,
    },
  ],
  hinge: {
    type: "revolute",
    fixedBodyId: "hinge-post",
    dynamicBodyId: "door",
    fixedAnchor: [0, 0, 0],
    dynamicAnchor: [-1, 0, 0],
    axis: "y",
    limits: [-1.5, 0],
  },
};

export const DOOR_RUN_TICKS = 72;

export function doorInput(tick: number): GameRigidBodyStep {
  return {
    impulses: tick <= 25 ? [{ bodyId: "ball", impulse: [0, 0, 0.45] }] : [],
  };
}

export function recordDoorFrames(
  session: GameRigidBodySession,
  endTick: number,
): GameRigidBodyFrame[] {
  const frames: GameRigidBodyFrame[] = [];
  for (let tick = session.frame().tick + 1; tick <= endTick; tick += 1) {
    frames.push(session.step(doorInput(tick)));
  }
  return frames;
}

export async function runDoorFixture() {
  const session = await GameRigidBodySession.create(hingedDoorScene);
  try {
    const initial = session.frame();
    const opening = recordDoorFrames(session, 32);
    const checkpoint = session.checkpoint();
    const continuation = recordDoorFrames(session, DOOR_RUN_TICKS);
    const restored = session.restore(checkpoint);
    const replayed = recordDoorFrames(session, DOOR_RUN_TICKS);
    return {
      original: [initial, ...opening, ...continuation],
      restored: [restored, ...replayed],
    };
  } finally {
    session.dispose();
  }
}
