import {
  landingOrbSurfaceColor,
  sampleLandingOrbSurface,
  type LandingOrbTheme,
} from "./landing-orb-themes";
import { ORB_PROTOTYPES } from "./landing-orb-prototypes";
import { ORB_EXTRA_ART } from "./landing-orb-extra-art";
import type { OrbArt, OrbTerrain } from "./landing-orb-art-types";
import { layoutOrbMiniatures } from "./landing-orb-layout";

const terrainProfiles: Readonly<Record<string, OrbTerrain>> = {
  ...ORB_PROTOTYPES,
  ...ORB_EXTRA_ART,
};

const artProfiles = new WeakMap<LandingOrbTheme, OrbArt>();

export function landingOrbArt(theme: LandingOrbTheme) {
  const cached = artProfiles.get(theme);
  if (cached) return cached;
  if (!Object.hasOwn(terrainProfiles, theme.id)) return undefined;
  const art = {
    ...terrainProfiles[theme.id],
    landmarks: layoutOrbMiniatures(theme.id, theme.seed),
  };
  artProfiles.set(theme, art);
  return art;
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
