import { describe, expect, it } from "vitest";
import {
  AVATAR_SQUASH_DEPTH,
  advanceAvatarSquash,
  avatarSquashHeight,
  avatarSquashWidth,
  createAvatarSquash,
  kickAvatarSquash,
  resetAvatarSquash,
  type AvatarSquash,
} from "../src/lib/avatar-squash";

function trace(squash: AvatarSquash, seconds: number, dt = 1 / 60) {
  const amounts: number[] = [];
  for (let time = 0; time < seconds; time += dt) {
    advanceAvatarSquash(squash, dt);
    amounts.push(squash.amount);
  }
  return amounts;
}

const flatLanding = (speed: number) =>
  [{ velocityY: -speed }, { velocityY: 0 }] as const;

describe("avatar squash and stretch", () => {
  it("rests without any gameplay event", () => {
    const squash = createAvatarSquash();
    kickAvatarSquash(squash, { velocityY: 0 }, { velocityY: 0 });
    expect(trace(squash, 0.5).every((amount) => amount === 0)).toBe(true);
    expect(avatarSquashHeight(squash)).toBe(1);
    expect(avatarSquashWidth(squash)).toBe(1);
  });

  it("squashes a hard landing fully, then settles within half a second", () => {
    const squash = createAvatarSquash();
    kickAvatarSquash(squash, ...flatLanding(9));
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
    kickAvatarSquash(soft, ...flatLanding(3));
    const softPeak = Math.max(...trace(soft, 0.3));
    expect(softPeak).toBeGreaterThan(0.3);
    expect(softPeak).toBeLessThan(0.6);

    const step = createAvatarSquash();
    kickAvatarSquash(step, ...flatLanding(1));
    expect(step).toEqual({ amount: 0, velocity: 0 });
  });

  it("squashes on a spring contact and on a planet landing", () => {
    const spring = createAvatarSquash();
    kickAvatarSquash(
      spring,
      { velocityY: -6 },
      { velocityY: 7.08, bounceContactId: "spring" },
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
    );
    expect(planet.velocity).toBeGreaterThan(0);
  });

  it("stretches on a jump and keeps the avatar's volume", () => {
    const squash = createAvatarSquash();
    kickAvatarSquash(
      squash,
      { velocityY: 0 },
      { velocityY: 5.75, jumped: true },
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

  it("stays bounded and stable across long or slow frames", () => {
    const squash = createAvatarSquash();
    kickAvatarSquash(squash, ...flatLanding(40));
    advanceAvatarSquash(squash, 5);
    expect(Number.isFinite(squash.amount)).toBe(true);
    for (const amount of trace(squash, 2, 0.04))
      expect(Math.abs(amount)).toBeLessThanOrEqual(1.2);
    resetAvatarSquash(squash);
    expect(squash).toEqual({ amount: 0, velocity: 0 });
  });
});
