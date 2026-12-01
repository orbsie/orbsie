import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { landingOrbArt, sculptedOrbSurface } from "../src/lib/landing-orb-art";
import { LANDING_ORB_THEMES } from "../src/lib/landing-orb-themes";
import { landingOrbVisualBase } from "../src/lib/landing-orb-visuals";

describe("landing Orb art", () => {
  it("provides a distinct bounded diorama profile for every random landing theme", () => {
    const keys = new Set();
    for (const theme of LANDING_ORB_THEMES) {
      const art = landingOrbArt(theme);
      expect(art.landmarks.length).toBeGreaterThan(0);
      expect(art.landmarks.length).toBeLessThanOrEqual(160);
      expect(art.sky).toMatchObject(
        art.sky.map(() => expect.stringMatching(/^#[0-9a-f]{6}$/i)),
      );
      keys.add([art.sky[0], art.sky[1], art.landmarks.length].join(":"));
      for (const landmark of art.landmarks) {
        expect(landmark.direction.every(Number.isFinite)).toBe(true);
        expect(
          landmark.scale.every((component) => component > 0 && component < 1),
        ).toBe(true);
      }
    }
    expect(keys.size).toBe(10);
  });

  it.each(LANDING_ORB_THEMES)(
    "ships the full-resolution $name maps and compatibility portraits",
    async ({ id }) => {
      const base = landingOrbVisualBase(id);
      expect(base).toBeDefined();
      const dimensions = await Promise.all(
        ["surface", "normal", "portrait-1024", "portrait-2048"].map(
          async (suffix) => {
            const { width, height } = await sharp(
              `public${base}-${suffix}.webp`,
            ).metadata();
            return [width, height];
          },
        ),
      );
      expect(dimensions).toEqual([
        [2048, 1024],
        [2048, 1024],
        [1024, 1024],
        [2048, 2048],
      ]);
    },
  );

  it.each(LANDING_ORB_THEMES)(
    "bounds $name surface samples around the sphere",
    (theme) => {
      const art = landingOrbArt(theme);
      const surface = new Set();
      for (let i = 0; i < 64; i++) {
        const y = 1 - (2 * (i + 0.5)) / 64;
        const r = Math.sqrt(1 - y * y);
        const sample = sculptedOrbSurface(
          theme,
          art,
          Math.cos(i * 2.4) * r,
          y,
          Math.sin(i * 2.4) * r,
        );
        expect(sample.radius).toBeGreaterThan(0.84);
        expect(sample.radius).toBeLessThan(1.16);
        expect(
          sample.color.every(
            (channel) =>
              Number.isFinite(channel) && channel >= 0 && channel <= 255,
          ),
        ).toBe(true);
        surface.add(sample.color.map(Math.round).join(","));
      }
      expect(surface.size).toBeGreaterThan(12);
    },
  );
});
