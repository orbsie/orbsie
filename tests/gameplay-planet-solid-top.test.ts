import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import type { PlanetPlayerController } from "../src/lib/game-program";
import {
  INTERACTIVE_GAMEPLAY_OPTIONS,
  PLAYER_HALF_HEIGHT,
  playerSpawnForProject,
  stepGameplay,
  type GameplayStep,
  type GameplayStepOptions,
  type PlayerInput,
  type PlayerState,
  type Vec3,
} from "../src/lib/gameplay";
import type { Entity } from "../src/lib/protocol";

// A small planet with one flat-topped solid box on the walking route. The box
// is 0.5 m tall: higher than any step, lower than a jump.
const controller: PlanetPlayerController = {
  type: "planet",
  center: [1, -2, 3],
  radius: 8,
};
const center = new Vector3(...controller.center);
const surfaceRadius = controller.radius + PLAYER_HALF_HEIGHT;
const BOX_ANGLE = 0.3;
const BOX_SIZE: Vec3 = [1.4, 0.5, 1.4];
const BOX_HALF_DEPTH = BOX_SIZE[2] / 2;
const BOX_TOP = controller.radius + BOX_SIZE[1];
const idle: PlayerInput = { x: 0, z: 0, jump: false };
const forward: PlayerInput = { ...idle, z: -1 };
const back: PlayerInput = { ...idle, z: 1 };

function surfacePoint(angle: number, height: number): Vec3 {
  return center
    .clone()
    .addScaledVector(
      new Vector3(0, Math.cos(angle), -Math.sin(angle)),
      controller.radius + height,
    )
    .toArray();
}

const box: Entity = {
  id: "crate",
  label: "Crate",
  position: surfacePoint(BOX_ANGLE, BOX_SIZE[1] / 2),
  rotation: [-BOX_ANGLE, 0, 0],
  scale: [1, 1, 1],
  stage: "ready",
  color: "#8a6a44",
  behavior: { type: "solid" },
  geometry: {
    kind: "custom",
    detail: "refined",
    parts: [
      { shape: "box", scale: BOX_SIZE, position: [0, 0, 0], color: "#8a6a44" },
    ],
  },
};

/** The box's local frame: its axis is the planet radial at BOX_ANGLE. */
const boxUp = new Vector3(0, Math.cos(BOX_ANGLE), -Math.sin(BOX_ANGLE));
const boxForward = new Vector3(0, -Math.sin(BOX_ANGLE), -Math.cos(BOX_ANGLE));

/** Player center in box coordinates: [along the route, above the top]. */
function inBox(state: PlayerState) {
  const offset = new Vector3(...state.position).sub(center);
  return {
    along: offset.dot(boxForward),
    aboveTop: offset.dot(boxUp) - BOX_TOP,
  };
}

function angleOf(state: PlayerState) {
  const offset = new Vector3(...state.position).sub(center);
  return Math.atan2(-offset.z, offset.y);
}

const radiusOf = (state: PlayerState) =>
  new Vector3(...state.position).distanceTo(center);

function step(
  state: PlayerState,
  input: PlayerInput,
  dt: number,
  options?: GameplayStepOptions,
): GameplayStep {
  return stepGameplay(
    state,
    input,
    [box],
    [],
    0,
    dt,
    undefined,
    undefined,
    controller,
    options,
  );
}

function spawn(): PlayerState {
  return {
    position: playerSpawnForProject({
      entities: [],
      game: { controller, variables: [], rules: [] },
    }),
    velocityY: 0,
  };
}

/**
 * Gameplay treats the avatar as a radial segment of half-length 0.2 with
 * 0.22 m of reach, so it rests on a box top 0.22 + 0.2 cos(tilt) above it.
 */
function restingHeight(state: PlayerState) {
  const up = new Vector3(...state.position).sub(center).normalize();
  return 0.22 + (PLAYER_HALF_HEIGHT - 0.22) * up.dot(boxUp);
}

/** The capsule never enters the box: above its top or outside its sides. */
function expectOutsideBox(state: PlayerState) {
  const { along, aboveTop } = inBox(state);
  const overTop = Math.abs(along) < BOX_HALF_DEPTH;
  if (overTop && aboveTop > -BOX_SIZE[1])
    expect(aboveTop).toBeGreaterThan(restingHeight(state) - 1e-6);
}

describe.each([
  ["60 Hz", 1 / 60],
  ["144 Hz", 1 / 144],
  ["30 Hz", 1 / 30],
  ["the 40 ms frame cap", 0.04],
])("planet solid box top at %s", (_label, dt) => {
  const frames = (seconds: number) => Math.round(seconds / dt);

  it("blocks walking into the side, then crosses the top and leaves it", () => {
    let state: GameplayStep = step(spawn(), idle, dt);
    for (let frame = 0; frame < frames(1.5); frame++) {
      state = step(state, forward, dt);
      expectOutsideBox(state);
    }
    // The side still blocks a walk: stopped at the near face, on the ground.
    const blockedAt = angleOf(state);
    expect(state.contacts).toContain(box.id);
    expect(inBox(state).along).toBeLessThan(-BOX_HALF_DEPTH);
    expect(state.planet?.grounded).toBe(true);
    expect(radiusOf(state)).toBeCloseTo(surfaceRadius, 9);
    for (let frame = 0; frame < frames(0.5); frame++)
      state = step(state, forward, dt);
    expect(angleOf(state)).toBeCloseTo(blockedAt, 6);

    // Back up for a run-up, then one jump tap while walking forward.
    for (let frame = 0; frame < frames(0.25); frame++)
      state = step(state, back, dt);
    state = step(state, { ...forward, jump: true }, dt);
    expect(state.jumped).toBe(true);

    let landedOnTop = false;
    let crossedCenter = false;
    let leftFarSide = false;
    let previousAlong = inBox(state).along;
    for (let frame = 0; frame < frames(3); frame++) {
      state = step(state, forward, dt);
      expectOutsideBox(state);
      const { along, aboveTop } = inBox(state);
      // Holding forward never stalls on the top: progress every frame.
      if (state.groundedOn === box.id) {
        landedOnTop = true;
        expect(state.planet?.grounded).toBe(true);
        expect(aboveTop).toBeLessThan(restingHeight(state) + 0.01);
        expect(along - previousAlong).toBeGreaterThan(3.5 * dt * 0.5);
        if (along > 0.1) crossedCenter = true;
      }
      if (landedOnTop && along > BOX_HALF_DEPTH + 0.3) leftFarSide = true;
      previousAlong = along;
      if (leftFarSide && state.planet?.grounded) break;
    }
    expect(landedOnTop).toBe(true);
    expect(crossedCenter).toBe(true);
    expect(leftFarSide).toBe(true);
    // Off the far side and back down on the planet surface.
    expect(state.planet?.grounded).toBe(true);
    expect(state.groundedOn).toBeUndefined();
    expect(radiusOf(state)).toBeCloseTo(surfaceRadius, 9);
    expect(angleOf(state)).toBeGreaterThan(BOX_ANGLE);
  });

  it("stands still on the top, turns around on it and jumps from it", () => {
    // Drop onto the middle of the top from just above it.
    const above = surfacePoint(
      BOX_ANGLE,
      BOX_SIZE[1] + PLAYER_HALF_HEIGHT + 0.3,
    );
    let state: GameplayStep = step({ position: above, velocityY: 0 }, idle, dt);
    for (let frame = 0; frame < frames(0.6); frame++)
      state = step(state, idle, dt);
    expect(state.groundedOn).toBe(box.id);
    const rest = inBox(state);
    expect(rest.aboveTop).toBeGreaterThan(restingHeight(state) - 1e-6);
    expect(rest.aboveTop).toBeLessThan(restingHeight(state) + 0.01);

    // Walking back and forth across the top keeps the player supported.
    for (const input of [forward, back, back, forward])
      for (let frame = 0; frame < frames(0.12); frame++) {
        state = step(state, input, dt);
        expect(state.groundedOn).toBe(box.id);
        expect(state.planet?.grounded).toBe(true);
        expectOutsideBox(state);
      }

    // A strict jump launches from the box top and lands back on it.
    state = step(state, { ...idle, jump: true }, dt);
    expect(state.jumped).toBe(true);
    expect(state.groundedOn).toBeUndefined();
    let peak = inBox(state).aboveTop;
    for (let frame = 0; frame < frames(1.2); frame++) {
      state = step(state, idle, dt);
      peak = Math.max(peak, inBox(state).aboveTop);
    }
    expect(peak).toBeGreaterThan(PLAYER_HALF_HEIGHT + 1);
    expect(state.groundedOn).toBe(box.id);
  });

  it("keeps interactive play on the top supported for coyote and buffer timers", () => {
    const above = surfacePoint(
      BOX_ANGLE,
      BOX_SIZE[1] + PLAYER_HALF_HEIGHT + 0.05,
    );
    let state: GameplayStep = step(
      { position: above, velocityY: 0 },
      idle,
      dt,
      INTERACTIVE_GAMEPLAY_OPTIONS,
    );
    for (let frame = 0; frame < frames(0.3); frame++)
      state = step(state, idle, dt, INTERACTIVE_GAMEPLAY_OPTIONS);
    expect(state.groundedOn).toBe(box.id);
    // From the near half to the far half: the walk first rises off the
    // top, then dips into it. Every frame stays supported.
    for (let frame = 0; frame < frames(0.12); frame++)
      state = step(state, back, dt, INTERACTIVE_GAMEPLAY_OPTIONS);
    const startAlong = inBox(state).along;
    for (let frame = 0; frame < frames(0.24); frame++) {
      state = step(state, forward, dt, INTERACTIVE_GAMEPLAY_OPTIONS);
      expect(state.groundedOn).toBe(box.id);
      expect(state.jumpForgiveness?.coyote).toBeCloseTo(
        INTERACTIVE_GAMEPLAY_OPTIONS.jumpForgiveness!.coyoteTime,
        12,
      );
    }
    expect(inBox(state).along - startAlong).toBeGreaterThan(0.24 * 4 * 0.95);
  });
});
