declare const ORBSIE_STANDALONE_PLAYER: boolean | undefined;

import { LANDING_ORB_THEMES } from "./landing-orb-themes";

const detailedThemes = new Set<string>(LANDING_ORB_THEMES.map(({ id }) => id));

export const LANDING_ORB_VISUAL_DIRECTORY = "/landing-art/v3";
export const LANDING_ORB_PORTRAIT_DIRECTORY = "/landing-art/v6";
export const ORB_MAP_WIDTH = 2048;
export const ORB_MAP_HEIGHT = 1024;
export const ORB_PORTRAIT_PREVIEW_SIZE = 1024;
export const ORB_PORTRAIT_FULL_SIZE = 2048;

export const ORB_PORTRAIT_HALF_EXTENT = 3.65;

export function landingOrbVisualBase(themeId: string) {
  if (
    typeof ORBSIE_STANDALONE_PLAYER !== "undefined" &&
    ORBSIE_STANDALONE_PLAYER
  )
    return undefined;
  return detailedThemes.has(themeId)
    ? `${LANDING_ORB_VISUAL_DIRECTORY}/${themeId}`
    : undefined;
}

export function landingOrbPortraitBase(themeId: string) {
  return landingOrbVisualBase(themeId)
    ? `${LANDING_ORB_PORTRAIT_DIRECTORY}/${themeId}`
    : undefined;
}
