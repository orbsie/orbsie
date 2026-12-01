declare const ORBSIE_STANDALONE_PLAYER: boolean | undefined;

import { LANDING_ORB_THEMES } from "./landing-orb-themes";

const detailedThemes = new Set<string>(LANDING_ORB_THEMES.map(({ id }) => id));

export const ORB_PORTRAIT_HALF_EXTENT = 3.65;

export function landingOrbVisualBase(themeId: string) {
  if (
    typeof ORBSIE_STANDALONE_PLAYER !== "undefined" &&
    ORBSIE_STANDALONE_PLAYER
  )
    return undefined;
  return detailedThemes.has(themeId) ? `/landing-art/v2/${themeId}` : undefined;
}
