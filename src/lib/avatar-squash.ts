import type { GameplayStep, PlayerState } from "./gameplay";

/**
 * A small squash-and-stretch spring for the play avatar: it squashes on a
 * landing in proportion to the impact and stretches on a jump. It is purely
 * visual: it reads gameplay results and never feeds back into the step. Every
 * function mutates the one state object, so a frame allocates nothing.
 */
export type AvatarSquash = {
  /** Positive squashes (shorter, wider); negative stretches. */
  amount: number;
  velocity: number;
};

const STIFFNESS = 420;
const DAMPING_RATIO = 0.55;
const ANGULAR_FREQUENCY = Math.sqrt(STIFFNESS);
const DECAY = DAMPING_RATIO * ANGULAR_FREQUENCY;
const DAMPED_FREQUENCY = ANGULAR_FREQUENCY * Math.sqrt(1 - DAMPING_RATIO ** 2);
/** First peak of a unit-velocity kick on this underdamped spring. */
const PEAK_PER_VELOCITY = (() => {
  const peakTime = Math.atan2(DAMPED_FREQUENCY, DECAY) / DAMPED_FREQUENCY;
  return (
    (Math.exp(-DECAY * peakTime) * Math.sin(DAMPED_FREQUENCY * peakTime)) /
    DAMPED_FREQUENCY
  );
})();

/** Vertical scale change at amount 1. */
export const AVATAR_SQUASH_DEPTH = 0.2;
/** Landings slower than this (m/s) are ordinary walking steps. */
export const AVATAR_LANDING_MIN_SPEED = 1.5;
/** Landings at this speed (m/s) or faster squash fully. */
const LANDING_FULL_SPEED = 9;
const JUMP_STRETCH = 0.6;

export function createAvatarSquash(): AvatarSquash {
  return { amount: 0, velocity: 0 };
}

export function resetAvatarSquash(squash: AvatarSquash): void {
  squash.amount = 0;
  squash.velocity = 0;
}

/** Kick the spring so its next peak reaches `peak` (signed). */
function kick(squash: AvatarSquash, peak: number) {
  squash.velocity = peak / PEAK_PER_VELOCITY;
}

/**
 * React to one gameplay step: a jump stretches, and a landing or spring
 * contact squashes by the speed the avatar was falling at.
 */
export function kickAvatarSquash(
  squash: AvatarSquash,
  previous: Pick<PlayerState, "velocityY" | "planet">,
  next: Pick<
    GameplayStep,
    "jumped" | "velocityY" | "bounceContactId" | "planet"
  >,
): void {
  if (next.jumped) {
    kick(squash, -JUMP_STRETCH);
    return;
  }
  const falling = previous.planet
    ? -previous.planet.radialVelocity
    : -previous.velocityY;
  const landed = next.planet
    ? next.planet.grounded && next.planet.radialVelocity === 0
    : next.velocityY === 0 || next.bounceContactId !== undefined;
  if (!landed || !(falling > AVATAR_LANDING_MIN_SPEED)) return;
  kick(
    squash,
    0.35 +
      0.65 *
        Math.min(
          1,
          (falling - AVATAR_LANDING_MIN_SPEED) /
            (LANDING_FULL_SPEED - AVATAR_LANDING_MIN_SPEED),
        ),
  );
}

/** Advance by the spring's exact solution, so any frame time is stable. */
export function advanceAvatarSquash(squash: AvatarSquash, delta: number) {
  const time = Math.max(delta, 0);
  if (!(time > 0) || (squash.amount === 0 && squash.velocity === 0)) return;
  const envelope = Math.exp(-DECAY * time);
  const cos = Math.cos(DAMPED_FREQUENCY * time);
  const sin = Math.sin(DAMPED_FREQUENCY * time);
  const amount = squash.amount;
  const velocity = squash.velocity;
  squash.amount =
    envelope *
    (amount * cos + ((velocity + DECAY * amount) / DAMPED_FREQUENCY) * sin);
  squash.velocity =
    envelope *
    (velocity * cos -
      ((STIFFNESS * amount + DECAY * velocity) / DAMPED_FREQUENCY) * sin);
  if (Math.abs(squash.amount) < 1e-4 && Math.abs(squash.velocity) < 1e-3)
    resetAvatarSquash(squash);
}

/** Height scale; the width scale keeps the avatar's volume. */
export function avatarSquashHeight(squash: AvatarSquash): number {
  return 1 - AVATAR_SQUASH_DEPTH * squash.amount;
}

export function avatarSquashWidth(squash: AvatarSquash): number {
  return 1 / Math.sqrt(avatarSquashHeight(squash));
}
