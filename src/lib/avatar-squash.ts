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
/** When a kick from rest reaches its first peak. */
const PEAK_TIME = Math.atan2(DAMPED_FREQUENCY, DECAY) / DAMPED_FREQUENCY;
/** First peak of a unit-velocity kick on this underdamped spring. */
const PEAK_PER_VELOCITY =
  (Math.exp(-DECAY * PEAK_TIME) * Math.sin(DAMPED_FREQUENCY * PEAK_TIME)) /
  DAMPED_FREQUENCY;
/** How much of a displacement released at rest is left at PEAK_TIME. */
const RELEASE_AT_PEAK =
  Math.exp(-DECAY * PEAK_TIME) *
  (Math.cos(DAMPED_FREQUENCY * PEAK_TIME) +
    (DECAY / DAMPED_FREQUENCY) * Math.sin(DAMPED_FREQUENCY * PEAK_TIME));

/** Vertical scale change at amount 1. */
export const AVATAR_SQUASH_DEPTH = 0.2;
/** Landings slower than this (m/s) are ordinary walking steps. */
export const AVATAR_LANDING_MIN_SPEED = 1.5;
/** Landings at this speed (m/s) or faster squash fully. */
const LANDING_FULL_SPEED = 9;
const JUMP_STRETCH = 0.6;
/**
 * Hard limits on the amount (height 1.15 to 0.75). Kicks stay inside them by
 * design; the clamp only guards against an event sequence nobody foresaw.
 */
const MIN_AMOUNT = -0.75;
const MAX_AMOUNT = 1.25;

export function createAvatarSquash(): AvatarSquash {
  return { amount: 0, velocity: 0 };
}

export function resetAvatarSquash(squash: AvatarSquash): void {
  squash.amount = 0;
  squash.velocity = 0;
}

/** Keep the amount inside its limits, dropping any push past them. */
function limit(squash: AvatarSquash) {
  if (squash.amount < MIN_AMOUNT) {
    squash.amount = MIN_AMOUNT;
    squash.velocity = Math.max(squash.velocity, 0);
  } else if (squash.amount > MAX_AMOUNT) {
    squash.amount = MAX_AMOUNT;
    squash.velocity = Math.min(squash.velocity, 0);
  }
}

/**
 * Kick the spring so its next peak reaches `peak` (signed), counting the
 * displacement it already has: an event repeated while the avatar is still
 * deformed tops the motion up to the peak instead of adding to it.
 */
function kick(squash: AvatarSquash, peak: number) {
  const amount = squash.amount;
  if (amount * peak > 0) {
    // Already deformed this way at least as far: let the motion play out.
    if (Math.abs(amount) >= Math.abs(peak)) return;
    squash.velocity = (peak - amount) / PEAK_PER_VELOCITY;
  } else {
    // At rest or deformed the other way: net out what the displacement it
    // already has will still contribute when the new motion peaks.
    squash.velocity = (peak - amount * RELEASE_AT_PEAK) / PEAK_PER_VELOCITY;
  }
  limit(squash);
}

/**
 * React to one gameplay step of `stepSeconds`: a jump stretches, and a landing
 * or spring contact squashes by the speed the avatar was falling at. A step
 * that did not advance time (a won or lost game steps with zero) launches and
 * lands nothing, even when it reports a jump.
 */
export function kickAvatarSquash(
  squash: AvatarSquash,
  previous: Pick<PlayerState, "velocityY" | "planet">,
  next: Pick<
    GameplayStep,
    "jumped" | "velocityY" | "bounceContactId" | "planet"
  >,
  stepSeconds: number,
): void {
  if (!(stepSeconds > 0)) return;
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
  limit(squash);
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

/**
 * The vertical shift that keeps the feet planted when a model centred
 * `halfHeight` above its feet is scaled to `height` about its centre.
 */
export function avatarSquashBaseOffset(
  height: number,
  halfHeight: number,
): number {
  return (height - 1) * halfHeight;
}
