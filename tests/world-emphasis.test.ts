import { describe, expect, it } from "vitest";
import * as THREE from "three";
import type { GameProgram } from "../src/lib/game-program";
import {
  CONTACT_SHADE_READY,
  CONTACT_SHADE_SEED,
  contactShadeReach,
  contactShadeStrength,
  EMPHASIS_NEUTRAL_GLOW,
  emphasisBodyTint,
  emphasisGlowColor,
  worldEmphasis,
} from "../src/lib/world-emphasis";

const hsl = (hex: string) => {
  const target = { h: 0, s: 0, l: 0 };
  return new THREE.Color(hex).getHSL(target, THREE.SRGBColorSpace);
};

const program = (rules: GameProgram["rules"]): GameProgram =>
  ({ variables: [], rules }) as unknown as GameProgram;

describe("world emphasis", () => {
  it("marks legacy collectibles and portals", () => {
    const emphasis = worldEmphasis(
      [
        { id: "gem", behavior: { type: "collect" } },
        { id: "gate", behavior: { type: "portal" } },
        { id: "flower", behavior: { type: "bloom" } },
        { id: "tree" },
      ],
      undefined,
    );
    expect([...emphasis]).toEqual([
      ["gem", "collectible"],
      ["gate", "goal"],
    ]);
  });

  it("reads collect triggers and winning collisions or clicks from game rules", () => {
    const emphasis = worldEmphasis(
      [
        { id: "coin" },
        { id: "flag" },
        { id: "button" },
        { id: "door" },
        { id: "lamp" },
      ],
      program([
        {
          id: "coins",
          trigger: { type: "collect", entityId: "coin" },
          conditions: [],
          actions: [{ type: "add_score", amount: 1 }],
        },
        {
          id: "finish",
          trigger: { type: "collision", entityId: "flag" },
          conditions: [],
          actions: [{ type: "win" }],
        },
        {
          id: "press",
          trigger: { type: "click", entityId: "button" },
          conditions: [],
          actions: [{ type: "win" }],
        },
        {
          id: "bump",
          trigger: { type: "collision", entityId: "door" },
          conditions: [],
          actions: [{ type: "add_score", amount: 1 }],
        },
      ] as unknown as GameProgram["rules"]),
    );
    expect(emphasis.get("coin")).toBe("collectible");
    expect(emphasis.get("flag")).toBe("goal");
    expect(emphasis.get("button")).toBe("goal");
    // A collision that does not win is not a goal, and decorations stay plain.
    expect(emphasis.has("door")).toBe(false);
    expect(emphasis.has("lamp")).toBe(false);
  });

  it("keeps a collectible a collectible when it also wins, and drops unknown ids", () => {
    const emphasis = worldEmphasis(
      [{ id: "star", behavior: { type: "collect" } }],
      program([
        {
          id: "last",
          trigger: { type: "collision", entityId: "star" },
          conditions: [],
          actions: [{ type: "win" }],
        },
        {
          id: "ghost",
          trigger: { type: "collect", entityId: "streaming-in" },
          conditions: [],
          actions: [],
        },
      ] as unknown as GameProgram["rules"]),
    );
    expect([...emphasis]).toEqual([["star", "collectible"]]);
  });
});

describe("emphasis colours", () => {
  it("glows in a vivid version of the shape's own hue", () => {
    const mint = hsl("#a1f0d7");
    const glow = hsl(emphasisGlowColor("#a1f0d7"));
    expect(glow.h).toBeCloseTo(mint.h, 1);
    expect(glow.s).toBeGreaterThan(0.8);
    expect(glow.l).toBeGreaterThanOrEqual(0.49);
    expect(glow.l).toBeLessThanOrEqual(0.61);
  });

  it("glows warm gold for colours with no hue and for malformed colours", () => {
    for (const grey of ["#ffffff", "#808080", "#000000", "#7f8080", "navy", ""])
      expect(emphasisGlowColor(grey)).toBe(EMPHASIS_NEUTRAL_GLOW);
  });

  it("tints a pale collectible's body toward a rich version of its hue", () => {
    const tint = emphasisBodyTint("#a1f0d7");
    const base = new THREE.Color("#a1f0d7");
    const body = base.clone().multiply(new THREE.Color(...tint));
    const before = base.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
    const after = body.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
    expect(after.h).toBeCloseTo(before.h, 1);
    expect(after.s).toBeGreaterThan(0.85);
    expect(after.l).toBeLessThan(before.l);
    for (const channel of tint) {
      expect(channel).toBeGreaterThanOrEqual(0);
      expect(channel).toBeLessThanOrEqual(1);
    }
  });

  it("leaves greys, invalid colours and already rich colours as they are", () => {
    expect(emphasisBodyTint("#808080")).toEqual([1, 1, 1]);
    expect(emphasisBodyTint("not a colour")).toEqual([1, 1, 1]);
    const rich = emphasisBodyTint("#0b8a3c");
    for (const channel of rich) expect(channel).toBeGreaterThan(0.9);
  });
});

describe("contact shade", () => {
  it("darkens the ground under upright shapes, not under flat ones", () => {
    expect(
      contactShadeStrength({ height: 3, width: 2, gap: 0, glow: 0 }),
    ).toBeCloseTo(CONTACT_SHADE_READY, 5);
    expect(
      contactShadeStrength({ height: 0.1, width: 4, gap: 0, glow: 0 }),
    ).toBe(0);
  });

  it("lightens the contact shadow of a hovering shape", () => {
    const grounded = contactShadeStrength({
      height: 1,
      width: 1,
      gap: 0,
      glow: 0,
    });
    const hovering = contactShadeStrength({
      height: 1,
      width: 1,
      gap: 0.8,
      glow: 0,
    });
    const high = contactShadeStrength({
      height: 1,
      width: 1,
      gap: 5,
      glow: 0,
    });
    expect(hovering).toBeLessThan(grounded);
    expect(high).toBeLessThan(hovering);
    expect(high).toBeGreaterThan(0);
  });

  it("gives seeds a deeper pool that fades as the shape solidifies", () => {
    const seed = { height: 0.1, width: 4, gap: 0 };
    expect(contactShadeStrength({ ...seed, glow: 1 })).toBe(CONTACT_SHADE_SEED);
    expect(contactShadeStrength({ ...seed, glow: 0.5 })).toBeCloseTo(
      CONTACT_SHADE_SEED / 2,
      5,
    );
    expect(CONTACT_SHADE_SEED).toBeGreaterThan(CONTACT_SHADE_READY);
  });

  it("survives degenerate footprints", () => {
    for (const width of [0, -1, Number.NaN])
      expect(contactShadeStrength({ height: 1, width, gap: 0, glow: 0 })).toBe(
        0,
      );
  });

  it("spreads seeds and emphasized shapes wider than a plain contact shadow", () => {
    expect(contactShadeReach(0, false)).toBeLessThan(
      contactShadeReach(0, true),
    );
    expect(contactShadeReach(1, false)).toBe(contactShadeReach(1, true));
    expect(contactShadeReach(0.5, false)).toBeGreaterThan(
      contactShadeReach(0, false),
    );
  });
});
