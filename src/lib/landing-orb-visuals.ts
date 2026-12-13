declare const ORBSIE_STANDALONE_PLAYER: boolean | undefined;

import { LANDING_ORB_THEMES } from "./landing-orb-themes";

const detailedThemes = new Set<string>(LANDING_ORB_THEMES.map(({ id }) => id));

export const LANDING_ORB_VISUAL_DIRECTORY = "/landing-art/v11";
export const LANDING_ORB_PORTRAIT_DIRECTORY = "/landing-art/v11";
export const ORB_MAP_WIDTH = 2048;
export const ORB_MAP_HEIGHT = 1024;
export const ORB_MAP_TIERS = {
  compact: { width: 1024, height: 512, maxBytes: 600_000 },
  high: { width: ORB_MAP_WIDTH, height: ORB_MAP_HEIGHT, maxBytes: 1_300_000 },
} as const;
export type LandingOrbMapTier = keyof typeof ORB_MAP_TIERS;
export const ORB_INITIAL_ASSET_BYTES = 250_000;
export const ORB_PORTRAIT_PREVIEW_SIZE = 1024;
export const ORB_PORTRAIT_FULL_SIZE = 2048;

export const ORB_PORTRAIT_HALF_EXTENT = 3.65;

export const ORB_DAYLIGHT = {
  ambient: 0.35,
  hemisphere: 0.75,
  sky: "#fff7e5",
  key: 2.95,
  keyColor: "#fff4de",
  keyPosition: [-8, 14, 7],
  shadowExtent: 4.5,
  shadowBias: -0.00012,
  shadowNormalBias: 0.004,
  shadowRadius: 1.5,
} as const;

export function landingOrbVisualBase(
  themeId: string,
  tier: LandingOrbMapTier = "high",
) {
  if (
    typeof ORBSIE_STANDALONE_PLAYER !== "undefined" &&
    ORBSIE_STANDALONE_PLAYER
  )
    return undefined;
  return detailedThemes.has(themeId)
    ? `${LANDING_ORB_VISUAL_DIRECTORY}/${themeId}${tier === "compact" ? "-compact" : ""}`
    : undefined;
}

export function landingOrbPortraitBase(themeId: string) {
  return landingOrbVisualBase(themeId)
    ? `${LANDING_ORB_PORTRAIT_DIRECTORY}/${themeId}`
    : undefined;
}
