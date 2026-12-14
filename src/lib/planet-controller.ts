import { Matrix4, Quaternion, Vector3 } from "three";
import {
  PLAYER_GROUND_CENTER_Y,
  type PlanetPlayerController,
} from "./game-program";
import type { PlayerState, Vec3 } from "./gameplay";

type PlanetPlayerFrame = {
  up: Vec3;
  forward: Vec3;
  facing: Vec3;
};

export type PlanetPlayerState = PlanetPlayerFrame & {
  radialVelocity: number;
  grounded: boolean;
};

const NORTH = new Vector3(0, 1, 0);
const INITIAL_FORWARD = new Vector3(0, 0, -1);
const MIN_DIRECTION_LENGTH_SQUARED = 1e-12;

function radialUp(position: Vec3, controller: PlanetPlayerController): Vector3 {
  const up = new Vector3(...position).sub(new Vector3(...controller.center));
  return up.lengthSq() > MIN_DIRECTION_LENGTH_SQUARED
    ? up.normalize()
    : NORTH.clone();
}

function tangent(up: Vector3, direction: Vec3): Vector3 {
  const forward = new Vector3(...direction);
  forward.addScaledVector(up, -forward.dot(up));
  if (forward.lengthSq() > MIN_DIRECTION_LENGTH_SQUARED)
    return forward.normalize();
  const fallback = Math.abs(up.z) < 0.99 ? INITIAL_FORWARD : NORTH;
  return forward
    .copy(fallback)
    .addScaledVector(up, -fallback.dot(up))
    .normalize();
}

/** An authored spawn determines the surface angle. The center defaults north. */
export function planetSurfaceSpawn(
  controller: PlanetPlayerController,
  spawn = controller.center,
): Vec3 {
  return new Vector3(...controller.center)
    .addScaledVector(
      radialUp(spawn, controller),
      controller.radius + PLAYER_GROUND_CENTER_Y,
    )
    .toArray();
}

/** Stable radial up, input forward, and visible avatar facing. */
export function planetPlayerFrame(
  state: Pick<PlayerState, "position" | "planet">,
  controller: PlanetPlayerController,
): PlanetPlayerFrame {
  const up = radialUp(state.position, controller);
  const forward = tangent(
    up,
    state.planet?.forward ?? INITIAL_FORWARD.toArray(),
  );
  return {
    up: up.toArray(),
    forward: forward.toArray(),
    facing: state.planet
      ? tangent(up, state.planet.facing).toArray()
      : forward.toArray(),
  };
}

export function planetPlayerQuaternion(
  state: Pick<PlayerState, "position" | "planet">,
  controller: PlanetPlayerController,
): [number, number, number, number] {
  const { up, facing } = planetPlayerFrame(state, controller);
  const upVector = new Vector3(...up);
  const facingVector = new Vector3(...facing);
  const right = new Vector3().crossVectors(upVector, facingVector);
  return new Quaternion()
    .setFromRotationMatrix(
      new Matrix4().makeBasis(right, upVector, facingVector),
    )
    .toArray();
}

/** A trailing view in the same tangent frame as the movement controls. */
export function planetFollowCamera(
  state: Pick<PlayerState, "position" | "planet">,
  controller: PlanetPlayerController,
  distance = 6,
  elevation = 0.58,
): { position: Vec3; target: Vec3; up: Vec3 } {
  const { up, forward } = planetPlayerFrame(state, controller);
  const radial = new Vector3(...up);
  const heading = new Vector3(...forward);
  const player = new Vector3(...state.position);
  return {
    position: player
      .clone()
      .addScaledVector(radial, Math.sin(elevation) * distance)
      .addScaledVector(heading, -Math.cos(elevation) * distance)
      .toArray(),
    target: player
      .addScaledVector(radial, 0.2)
      .addScaledVector(heading, 0.45)
      .toArray(),
    up,
  };
}

export type PlanetMotionFrame = {
  up: Vector3;
  forward: Vector3;
  facing: Vector3;
};

/** Parallel-transport the movement basis through the arc, including at poles. */
export function traversePlanetArc(
  frame: PlanetMotionFrame,
  x: number,
  z: number,
  angle: number,
): PlanetMotionFrame {
  if (angle === 0 || (x === 0 && z === 0)) return frame;
  const right = new Vector3().crossVectors(frame.forward, frame.up);
  const direction = right
    .multiplyScalar(x)
    .addScaledVector(frame.forward, -z)
    .normalize();
  const axis = new Vector3().crossVectors(frame.up, direction).normalize();
  return {
    up: frame.up.clone().applyAxisAngle(axis, angle).normalize(),
    forward: frame.forward.clone().applyAxisAngle(axis, angle).normalize(),
    facing: direction.applyAxisAngle(axis, angle).normalize(),
  };
}
