import { describe, expect, it } from "vitest";
import {
  LANDING_ORB_THEMES,
  landingOrbSurfaceColor,
  sampleLandingOrbSurface,
  selectRandomLandingOrbTheme,
} from "../src/lib/landing-orb-themes";

describe("landing orb themes", () => {
  it("keeps the gallery at ten distinct surface recipes", () => {
    expect(LANDING_ORB_THEMES).toHaveLength(10);
    expect(new Set(LANDING_ORB_THEMES.map((theme) => theme.id)).size).toBe(10);
    expect(new Set(LANDING_ORB_THEMES.map((theme) => theme.pattern)).size).toBe(
      10,
    );
  });

  it("selects the requested random slot and skips the previous theme", () => {
    expect(selectRandomLandingOrbTheme(() => 0).id).toBe(
      LANDING_ORB_THEMES[0].id,
    );
    expect(selectRandomLandingOrbTheme(() => 0.999).id).toBe(
      LANDING_ORB_THEMES[9].id,
    );

    for (const previous of LANDING_ORB_THEMES) {
      for (const random of [0, 0.2, 0.5, 0.8, 0.999]) {
        expect(
          selectRandomLandingOrbTheme(() => random, previous.id).id,
        ).not.toBe(previous.id);
      }
    }
  });

  it("samples deterministic bounded terrain and palette colors for every theme", () => {
    const points: readonly (readonly [number, number, number])[] = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [-0.5, 0.25, Math.sqrt(0.6875)],
    ];
    for (const theme of LANDING_ORB_THEMES) {
      for (const [x, y, z] of points) {
        const first = sampleLandingOrbSurface(theme, x, y, z);
        expect(sampleLandingOrbSurface(theme, x, y, z)).toEqual(first);
        expect(first.elevation).toBeGreaterThanOrEqual(-1);
        expect(first.elevation).toBeLessThanOrEqual(1);
        expect(first.pattern).toBeGreaterThanOrEqual(0);
        expect(first.pattern).toBeLessThanOrEqual(1);
        expect(
          landingOrbSurfaceColor(theme, first.elevation, first.pattern),
        ).toEqual(
          expect.arrayContaining([
            expect.any(Number),
            expect.any(Number),
            expect.any(Number),
          ]),
        );
      }
    }
  });
});
