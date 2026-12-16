import { describe, expect, it } from "vitest";
import * as THREE from "three";
import type { GameProgram } from "../src/lib/game-program";
import { proceduralGeometrySource } from "../src/lib/procedural-geometry-cache";
import type { Entity } from "../src/lib/protocol";
import {
  CONTACT_SHADE_READY,
  CONTACT_SHADE_SEED,
  CONTACT_SHADE_SEED_PALE,
  CONTACT_SHADE_SEED_SPREAD,
  contactShadeStrength,
  EMPHASIS_NEUTRAL_GLOW,
  emphasisBodyColor,
  emphasisBodyTint,
  emphasisGlowColor,
  groundMarkHeightFade,
  groundMarkRadius,
  groundPaleness,
  SEED_GLOW_PALE_GAIN,
  seedGlowGain,
  seedPoolDepth,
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

  describe("which bodies the tint may enrich", () => {
    const procedural = (recipe: Entity["geometry"], color = "#f4c2c2") => ({
      color,
      slots: proceduralGeometrySource(recipe).slots,
      mapped: false,
    });

    it("enriches a single-colour procedural body in the entity's colour", () => {
      expect(
        emphasisBodyColor(
          procedural({ kind: "crystal", detail: "refined" }, "#a1f0d7"),
        ),
      ).toBe("#a1f0d7");
      // A custom shape whose parts all follow the entity colour.
      expect(
        emphasisBodyColor(
          procedural({
            kind: "custom",
            detail: "refined",
            parts: [
              { shape: "box", position: [0, 0, 0], scale: [1, 1, 1] },
              { shape: "sphere", position: [0, 1, 0], scale: [0.5, 0.5, 0.5] },
            ],
          } as Entity["geometry"]),
        ),
      ).toBe("#f4c2c2");
    });

    it("leaves a flower's stem, leaves and centre their own colours", () => {
      expect(
        emphasisBodyColor(procedural({ kind: "flower", detail: "refined" })),
      ).toBeUndefined();
      for (const kind of ["mushroom", "tree", "arch"] as const)
        expect(
          emphasisBodyColor(procedural({ kind, detail: "refined" })),
        ).toBeUndefined();
    });

    it("leaves a multi-part custom shape with its own part colours alone", () => {
      expect(
        emphasisBodyColor(
          procedural({
            kind: "custom",
            detail: "refined",
            parts: [
              { shape: "box", position: [0, 0, 0], scale: [1, 1, 1] },
              {
                shape: "sphere",
                position: [0, 1, 0],
                scale: [0.5, 0.5, 0.5],
                color: "#3b6e2f",
              },
            ],
          } as Entity["geometry"]),
        ),
      ).toBeUndefined();
    });

    it("enriches the tint when one recolours every part", () => {
      expect(
        emphasisBodyColor({
          ...procedural({ kind: "flower", detail: "refined" }),
          tint: "#8fd3ff",
        }),
      ).toBe("#8fd3ff");
      // An untextured model tinted whole.
      expect(
        emphasisBodyColor({ color: "#ffffff", tint: "#8fd3ff", mapped: false }),
      ).toBe("#8fd3ff");
    });

    it("leaves textured, surfaced and untinted models alone", () => {
      // A catalog or generated model's own vertex colours.
      expect(
        emphasisBodyColor({ color: "#a1f0d7", mapped: false }),
      ).toBeUndefined();
      // A texture, surface maps or slot materials over any body.
      expect(
        emphasisBodyColor({ color: "#a1f0d7", mapped: true }),
      ).toBeUndefined();
      expect(
        emphasisBodyColor({
          ...procedural({ kind: "crystal", detail: "refined" }),
          mapped: true,
        }),
      ).toBeUndefined();
      expect(
        emphasisBodyColor({ color: "#a1f0d7", tint: "#8fd3ff", mapped: true }),
      ).toBeUndefined();
    });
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
    expect(contactShadeStrength(3, 2, 0, 0)).toBeCloseTo(
      CONTACT_SHADE_READY,
      5,
    );
    expect(contactShadeStrength(0.1, 4, 0, 0)).toBe(0);
  });

  it("lightens the contact shadow of a hovering shape", () => {
    const grounded = contactShadeStrength(1, 1, 0, 0);
    const hovering = contactShadeStrength(1, 1, 0.8, 0);
    const higher = contactShadeStrength(1, 1, 2, 0);
    expect(hovering).toBeLessThan(grounded);
    expect(higher).toBeLessThan(hovering);
    expect(higher).toBeGreaterThan(0);
  });

  it("leaves no shadow or pool under a shape high above the ground", () => {
    // A cloud, a sun or a lamp on a tower: nothing floats in the air.
    for (const glow of [0, 0.5, 1]) {
      expect(contactShadeStrength(4, 2, 3, glow)).toBe(0);
      expect(contactShadeStrength(4, 2, 10, glow)).toBe(0);
    }
    expect(groundMarkHeightFade(0)).toBe(1);
    expect(groundMarkHeightFade(-0.5)).toBe(1);
    expect(groundMarkHeightFade(1.6)).toBe(1);
    expect(groundMarkHeightFade(3)).toBe(0);
    expect(groundMarkHeightFade(Number.NaN)).toBe(0);
    // Continuous, so a vertical mover's mark never jumps.
    let previous = 1;
    for (let gap = 0; gap <= 3.2; gap += 0.05) {
      const fade = groundMarkHeightFade(gap);
      expect(fade).toBeLessThanOrEqual(previous);
      expect(previous - fade).toBeLessThan(0.06);
      previous = fade;
    }
  });

  it("drops the plain contact shadow but keeps the seed pool when occlusion is off", () => {
    expect(contactShadeStrength(3, 2, 0, 0, false)).toBe(0);
    expect(contactShadeStrength(3, 2, 0, 1, false)).toBe(CONTACT_SHADE_SEED);
    expect(contactShadeStrength(3, 2, 0, 0.5, false)).toBeCloseTo(
      CONTACT_SHADE_SEED / 2,
      5,
    );
  });

  it("gives seeds a deeper pool that fades as the shape solidifies", () => {
    // A flat footprint, so only the seed pool counts.
    expect(contactShadeStrength(0.1, 4, 0, 1)).toBe(CONTACT_SHADE_SEED);
    expect(contactShadeStrength(0.1, 4, 0, 0.5)).toBeCloseTo(
      CONTACT_SHADE_SEED / 2,
      5,
    );
    expect(CONTACT_SHADE_SEED).toBeGreaterThan(CONTACT_SHADE_READY);
  });

  it("deepens a seed's pool and brightens its glow on pale ground only", () => {
    // sRGB luma of the terrain colour under the landing parcel: the dark
    // planets stay as they were; the pale planets and the default meadow
    // (#91b977) get the full pale treatment.
    const ground = (hex: string) => {
      const { r, g, b } = new THREE.Color(hex).getRGB(
        { r: 0, g: 0, b: 0 },
        THREE.SRGBColorSpace,
      );
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const dark of ["#0b1f3d", "#11455f", "#3d5d5e", "#945230"]) {
      expect(groundPaleness(ground(dark)), dark).toBe(0);
      expect(seedPoolDepth(groundPaleness(ground(dark)))).toBe(
        CONTACT_SHADE_SEED,
      );
      expect(seedGlowGain(groundPaleness(ground(dark)))).toBe(1);
    }
    for (const pale of ["#9fc7da", "#c7beae", "#e09baf", "#d39ba1", "#91b977"])
      expect(groundPaleness(ground(pale)), pale).toBeGreaterThan(0.9);
    expect(seedPoolDepth(1)).toBe(CONTACT_SHADE_SEED_PALE);
    expect(seedGlowGain(1)).toBe(SEED_GLOW_PALE_GAIN);
    expect(CONTACT_SHADE_SEED_PALE).toBeGreaterThan(CONTACT_SHADE_SEED);
    expect(CONTACT_SHADE_SEED_PALE).toBeLessThan(0.7);
    // No terrain (or a broken value) keeps the base pool and glow.
    for (const unknown of [undefined, Number.NaN]) {
      expect(groundPaleness(unknown)).toBe(0);
      expect(seedPoolDepth(groundPaleness(unknown))).toBe(CONTACT_SHADE_SEED);
    }
    // Continuous, so a parcel settling from a dark planet into a pale meadow
    // never steps.
    let previous = seedPoolDepth(groundPaleness(0));
    for (let lightness = 0; lightness <= 1; lightness += 0.01) {
      const depth = seedPoolDepth(groundPaleness(lightness));
      expect(depth).toBeGreaterThanOrEqual(previous);
      expect(depth - previous).toBeLessThan(0.02);
      previous = depth;
    }
    // A flat seed on pale ground takes the pale pool.
    expect(
      contactShadeStrength(0.1, 4, 0, 1, true, seedPoolDepth(1)),
    ).toBeCloseTo(CONTACT_SHADE_SEED_PALE, 6);
  });

  it("survives degenerate footprints", () => {
    for (const width of [0, -1, Number.NaN])
      expect(contactShadeStrength(1, width, 0, 0)).toBe(0);
  });

  it("spreads seeds and emphasized shapes wider than a plain contact shadow", () => {
    expect(groundMarkRadius(0.5, 0, false)).toBeLessThan(
      groundMarkRadius(0.5, 0, true),
    );
    expect(groundMarkRadius(0.5, 1, false)).toBe(
      groundMarkRadius(0.5, 1, true),
    );
    expect(groundMarkRadius(0.5, 0.5, false)).toBeGreaterThan(
      groundMarkRadius(0.5, 0, false),
    );
    // A small seed's pool is three times its footprint.
    expect(groundMarkRadius(0.6, 1, false)).toBeCloseTo(1.8, 5);
  });

  it("keeps a broad seed's pool within a few metres of its footprint", () => {
    // A 40 m island base or lake: no 120 m dark disc while it forms.
    for (const half of [5, 20.12, 200]) {
      const pool = groundMarkRadius(half, 1, false);
      expect(pool).toBeLessThanOrEqual(half + CONTACT_SHADE_SEED_SPREAD);
      expect(pool).toBeGreaterThan(half);
      for (const glow of [0, 0.25, 0.5, 0.75, 1])
        expect(groundMarkRadius(half, glow, false)).toBeLessThanOrEqual(
          Math.max(half * 1.35, half + CONTACT_SHADE_SEED_SPREAD) + 1e-9,
        );
    }
    // Everyday seeds up to 2 m across keep their full pool.
    expect(groundMarkRadius(1, 1, false)).toBeCloseTo(3, 5);
  });

  it("survives degenerate mark sizes", () => {
    for (const half of [0, -1, Number.NaN])
      expect(groundMarkRadius(half, 1, true)).toBe(0);
  });
});
