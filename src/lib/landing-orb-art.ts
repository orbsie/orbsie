import {
  landingOrbSurfaceColor,
  sampleLandingOrbSurface,
  type LandingOrbTheme,
} from "./landing-orb-themes";
import { ORB_PROTOTYPES } from "./landing-orb-prototypes";
import { ORB_EXTRA_ART } from "./landing-orb-extra-art";
import type { OrbArt } from "./landing-orb-art-types";

const artProfiles: Readonly<Record<string, OrbArt>> = {
  ...ORB_PROTOTYPES,
  ...ORB_EXTRA_ART,
};

export function landingOrbArt(theme: LandingOrbTheme) {
  return artProfiles[theme.id];
}

export function sculptedOrbSurface(
  theme: LandingOrbTheme,
  art: OrbArt | undefined,
  x: number,
  y: number,
  z: number,
) {
  if (art) return art.surface(x, y, z, theme);
  const sample = sampleLandingOrbSurface(theme, x, y, z);
  return {
    radius:
      1 +
      sample.elevation * 0.035 +
      sample.pattern * theme.patternStrength * 0.007,
    color: landingOrbSurfaceColor(theme, sample.elevation, sample.pattern),
  };
}
