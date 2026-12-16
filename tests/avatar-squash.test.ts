import { describe, expect, it } from "vitest";
import {
  AVATAR_SQUASH_DEPTH,
  advanceAvatarSquash,
  avatarSquashBaseOffset,
  avatarSquashHeight,
  avatarSquashWidth,
  createAvatarSquash,
  kickAvatarSquash,
  resetAvatarSquash,
  type AvatarSquash,
} from "../src/lib/avatar-squash";
import { PLAYER_GROUND_CENTER_Y } from "../src/lib/game-program";
import {
  INTERACTIVE_GAMEPLAY_OPTIONS,
  stepGameplay,
  type PlayerState,
} from "../src/lib/gameplay";

function trace(squash: AvatarSquash, seconds: number, dt = 1 / 60) {
  const amounts: number[] = [];
  for (let time = 0; time < seconds; time += dt) {
    advanceAvatarSquash(squash, dt);
    amounts.push(squash.amount);
  }
  return amounts;
}

/** One interactive gameplay step. */
const STEP = 1 / 60;

const flatLanding = (speed: number) =>
  [{ velocityY: -speed }, { velocityY: 0 }] as const;

describe("avatar squash and stretch", () => {
  it("rests without any gameplay event", () => {
    const squash = createAvatarSquash();
    kickAvatarSquash(squash, { velocityY: 0 }, { velocityY: 0 }, STEP);
    expect(trace(squash, 0.5).every((amount) => amount === 0)).toBe(true);
    expect(avatarSquashHeight(squash)).toBe(1);
    expect(avatarSquashWidth(squash)).toBe(1);
  });

  it("squashes a hard landing fully, then settles within half a second", () => {
    const squash = createAvatarSquash();
    kickAvatarSquash(squash, ...flatLanding(9), STEP);
    const amounts = trace(squash, 0.5);
    const peak = Math.max(...amounts);
    expect(peak).toBeGreaterThan(0.95);
    expect(peak).toBeLessThan(1.05);
    expect(Math.min(...amounts)).toBeGreaterThan(-0.25);
    expect(Math.abs(amounts.at(-1)!)).toBeLessThan(0.02);
    expect(trace(squash, 0.5).at(-1)).toBe(0);
  });

  it("squashes softer landings less and ignores walking steps", () => {
    const soft = createAvatarSquash();
    kickAvatarSquash(soft, ...flatLanding(3), STEP);
    const softPeak = Math.max(...trace(soft, 0.3));
    expect(softPeak).toBeGreaterThan(0.3);
    expect(softPeak).toBeLessThan(0.6);

    const step = createAvatarSquash();
    kickAvatarSquash(step, ...flatLanding(1), STEP);
    expect(step).toEqual({ amount: 0, velocity: 0 });
  });

  it("squashes on a spring contact and on a planet landing", () => {
    const spring = createAvatarSquash();
    kickAvatarSquash(
      spring,
      { velocityY: -6 },
      { velocityY: 7.08, bounceContactId: "spring" },
      STEP,
    );
    expect(spring.velocity).toBeGreaterThan(0);

    const planet = createAvatarSquash();
    const frame = {
      up: [0, 1, 0] as [number, number, number],
      forward: [0, 0, -1] as [number, number, number],
      facing: [0, 0, -1] as [number, number, number],
    };
    kickAvatarSquash(
      planet,
      {
        velocityY: 0,
        planet: { ...frame, radialVelocity: -5, grounded: false },
      },
      { velocityY: 0, planet: { ...frame, radialVelocity: 0, grounded: true } },
      STEP,
    );
    expect(planet.velocity).toBeGreaterThan(0);
  });

  it("stretches on a jump and keeps the avatar's volume", () => {
    const squash = createAvatarSquash();
    kickAvatarSquash(
      squash,
      { velocityY: 0 },
      { velocityY: 5.75, jumped: true },
      STEP,
    );
    const amounts = trace(squash, 0.4);
    const stretch = Math.min(...amounts);
    expect(stretch).toBeLessThan(-0.55);
    expect(stretch).toBeGreaterThan(-0.65);
    squash.amount = stretch;
    expect(avatarSquashHeight(squash)).toBeCloseTo(
      1 - AVATAR_SQUASH_DEPTH * stretch,
    );
    expect(
      avatarSquashHeight(squash) * avatarSquashWidth(squash) ** 2,
    ).toBeCloseTo(1, 12);
  });

  it("keeps its designed shape when an event repeats on every frame", () => {
    for (const dt of [1 / 60, 1 / 144]) {
      const stretched = createAvatarSquash();
      const squashed = createAvatarSquash();
      let tallest = 1;
      let narrowest = 1;
      let shortest = 1;
      for (let frame = 0; frame < 120; frame += 1) {
        kickAvatarSquash(
          stretched,
          { velocityY: 0 },
          { velocityY: 5.75, jumped: true },
          dt,
        );
        kickAvatarSquash(squashed, ...flatLanding(9), dt);
        advanceAvatarSquash(stretched, dt);
        advanceAvatarSquash(squashed, dt);
        tallest = Math.max(tallest, avatarSquashHeight(stretched));
        narrowest = Math.min(narrowest, avatarSquashWidth(stretched));
        shortest = Math.min(shortest, avatarSquashHeight(squashed));
      }
      // One jump stretches to about 1.12 and one hard landing squashes to
      // about 0.8; repeating the event must not push past that.
      expect(tallest).toBeLessThanOrEqual(1.125);
      expect(narrowest).toBeGreaterThan(0.94);
      expect(shortest).toBeGreaterThanOrEqual(0.79);
    }
  });

  it("ignores a step that did not advance time, as in a won or lost game", () => {
    const squash = createAvatarSquash();
    for (let frame = 0; frame < 120; frame += 1) {
      kickAvatarSquash(
        squash,
        { velocityY: 0 },
        { velocityY: 0, jumped: true },
        0,
      );
      kickAvatarSquash(squash, ...flatLanding(9), 0);
      advanceAvatarSquash(squash, 1 / 60);
    }
    expect(squash).toEqual({ amount: 0, velocity: 0 });
  });

  it("stays at rest while jump is held on the ground of a finished game", () => {
    // After a win or loss the play loop steps gameplay with a zero delta.
    const squash = createAvatarSquash();
    let state: PlayerState = {
      position: [0, PLAYER_GROUND_CENTER_Y, 0],
      velocityY: 0,
    };
    for (let frame = 0; frame < 120; frame += 1) {
      const next = stepGameplay(
        state,
        { x: 0, z: 0, jump: true },
        [],
        [],
        frame / 60,
        0,
        undefined,
        undefined,
        undefined,
        INTERACTIVE_GAMEPLAY_OPTIONS,
      );
      kickAvatarSquash(squash, state, next, 0);
      advanceAvatarSquash(squash, 1 / 60);
      state = next;
    }
    expect(avatarSquashHeight(squash)).toBe(1);
  });

  it("never leaves its designed range for any sequence of events and frames", () => {
    let seed = 0x5eed;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const squash = createAvatarSquash();
    for (let frame = 0; frame < 5000; frame += 1) {
      const dt = random() < 0.1 ? random() * 0.5 : random() * 0.04;
      const event = random();
      if (event < 0.3)
        kickAvatarSquash(
          squash,
          { velocityY: 0 },
          { velocityY: 5.75, jumped: true },
          dt,
        );
      else if (event < 0.6)
        kickAvatarSquash(squash, ...flatLanding(random() * 40), dt);
      else if (event < 0.7)
        kickAvatarSquash(
          squash,
          { velocityY: -random() * 20 },
          { velocityY: 7, bounceContactId: "spring" },
          dt,
        );
      advanceAvatarSquash(squash, random() < 0.5 ? dt : random() * 0.04);
      expect(Number.isFinite(squash.velocity)).toBe(true);
      expect(avatarSquashHeight(squash)).toBeGreaterThanOrEqual(0.75);
      expect(avatarSquashHeight(squash)).toBeLessThanOrEqual(1.15);
    }
  });

  it("clamps a spring pushed past its limits and lets it settle back", () => {
    for (const velocity of [-500, 500]) {
      const squash: AvatarSquash = { amount: 0, velocity };
      const heights: number[] = [];
      for (let frame = 0; frame < 60; frame += 1) {
        advanceAvatarSquash(squash, 1 / 60);
        heights.push(avatarSquashHeight(squash));
      }
      expect(Math.max(...heights)).toBeLessThanOrEqual(1.15);
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(0.75);
      expect(heights.at(-1)).toBe(1);
    }
  });

  it("stays bounded and stable across long or slow frames", () => {
    const squash = createAvatarSquash();
    kickAvatarSquash(squash, ...flatLanding(40), STEP);
    advanceAvatarSquash(squash, 5);
    expect(Number.isFinite(squash.amount)).toBe(true);
    for (const amount of trace(squash, 2, 0.04))
      expect(Math.abs(amount)).toBeLessThanOrEqual(1.2);
    resetAvatarSquash(squash);
    expect(squash).toEqual({ amount: 0, velocity: 0 });
  });
});

describe("avatar squash on the detailed avatar", () => {
  it("keeps the avatar's feet planted and its head inside its bounds through a hard landing and a jump", async () => {
    const { buildAvatarGeometry, AVATAR_HALF_HEIGHT } = await import(
      "../src/lib/avatar-model"
    );
    const { geometry } = buildAvatarGeometry();
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const sphere = geometry.boundingSphere!;
    // The old capsule's half height: world.tsx squashes the avatar and its
    // anchor capsule about the same base.
    expect(AVATAR_HALF_HEIGHT).toBe(0.4);
    for (const event of ["landing", "jump"] as const) {
      const squash = createAvatarSquash();
      if (event === "landing") kickAvatarSquash(squash, ...flatLanding(9), STEP);
      else
        kickAvatarSquash(
          squash,
          { velocityY: 0 },
          { velocityY: 5.75, jumped: true },
          STEP,
        );
      for (let frame = 0; frame < 60; frame++) {
        advanceAvatarSquash(squash, STEP);
        const height = avatarSquashHeight(squash);
        const width = avatarSquashWidth(squash);
        const offset = avatarSquashBaseOffset(height, AVATAR_HALF_HEIGHT);
        // The feet stay on the ground the capsule stood on.
        expect(box.min.y * height + offset).toBeCloseTo(-AVATAR_HALF_HEIGHT, 6);
        // The scaled culling sphere still holds the squashed model.
        const top = box.max.y * height + offset;
        expect(Math.abs(top)).toBeLessThanOrEqual(
          sphere.radius * Math.max(height, width) + Math.abs(offset),
        );
        expect(width * Math.max(-box.min.x, box.max.x)).toBeLessThan(0.3);
      }
    }
  });
});
