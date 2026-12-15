import type { GameProgram } from "./game-program";
import type { Entity } from "./protocol";

/**
 * Renderer-only emphasis for what a player is meant to find. A collectible is
 * an entity with a legacy collect behaviour or a game rule's collect trigger;
 * a goal is a portal, or an entity whose collision or click wins the game.
 * Styling reads this map; it never changes an entity or its behaviour.
 */
export type WorldEmphasis = "collectible" | "goal";

export function worldEmphasis(
  entities: readonly Pick<Entity, "id" | "behavior">[],
  game: GameProgram | undefined,
): ReadonlyMap<string, WorldEmphasis> {
  const emphasis = new Map<string, WorldEmphasis>();
  for (const { id, behavior } of entities) {
    if (behavior?.type === "collect") emphasis.set(id, "collectible");
    else if (behavior?.type === "portal") emphasis.set(id, "goal");
  }
  for (const rule of game?.rules ?? []) {
    const trigger = rule.trigger;
    if (trigger.type === "collect")
      emphasis.set(trigger.entityId, "collectible");
    else if (
      (trigger.type === "collision" || trigger.type === "click") &&
      rule.actions.some((action) => action.type === "win") &&
      !emphasis.has(trigger.entityId)
    )
      emphasis.set(trigger.entityId, "goal");
  }
  // Only entities that exist; a rule may still name one that is streaming in.
  const ids = new Set(entities.map(({ id }) => id));
  for (const id of emphasis.keys()) if (!ids.has(id)) emphasis.delete(id);
  return emphasis;
}

type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb | undefined {
  const match = /^#?([\da-f]{6})$/i.exec(hex.trim());
  if (!match) return undefined;
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map(
    (channel) => channel / 255,
  ) as Rgb;
}

function rgbToHex(rgb: Rgb): string {
  return `#${rgb
    .map((channel) =>
      Math.round(Math.min(1, Math.max(0, channel)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Warm gold for colours with no hue to speak of (white, grey, black). */
export const EMPHASIS_NEUTRAL_GLOW = "#ffc63d";

/**
 * The colour's hue at a raised saturation and a lightness clamped into
 * [lightnessMin, lightnessMax]; undefined for colours too grey to carry one.
 */
function vividHue(
  rgb: Rgb,
  saturationMin: number,
  lightnessMin: number,
  lightnessMax: number,
): Rgb | undefined {
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  const chroma = max - min;
  const lightness = (max + min) / 2;
  const saturation =
    chroma === 0 ? 0 : chroma / (1 - Math.abs(2 * lightness - 1));
  if (saturation < 0.12 || chroma < 0.04) return undefined;
  let hue: number;
  if (max === rgb[0]) hue = ((rgb[1] - rgb[2]) / chroma + 6) % 6;
  else if (max === rgb[1]) hue = (rgb[2] - rgb[0]) / chroma + 2;
  else hue = (rgb[0] - rgb[1]) / chroma + 4;
  const s = Math.max(saturation, saturationMin);
  const l = Math.min(lightnessMax, Math.max(lightnessMin, lightness));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((hue % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    hue < 1
      ? [c, x, 0]
      : hue < 2
        ? [x, c, 0]
        : hue < 3
          ? [0, c, x]
          : hue < 4
            ? [0, x, c]
            : hue < 5
              ? [x, 0, c]
              : [c, 0, x];
  return [r + m, g + m, b + m];
}

/**
 * A vivid version of a colour's own hue, for a collectible's glint and its
 * glow ring: a pale mint crystal glows strong mint, a cream portal amber.
 * Colours too grey to carry a hue glow warm gold.
 */
export function emphasisGlowColor(hex: string): string {
  const rgb = hexToRgb(hex);
  const vivid = rgb && vividHue(rgb, 0.82, 0.5, 0.6);
  return vivid ? rgbToHex(vivid) : EMPHASIS_NEUTRAL_GLOW;
}

const toLinear = (channel: number) =>
  channel <= 0.04045
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4);

/**
 * Linear per-channel multiplier that turns a collectible's own colour into a
 * richer version of its hue (saturated, no lighter than mid-tone), so a pale
 * mint crystal reads as a mint gem on pale-green grass. Greys and invalid
 * colours keep their colour: [1, 1, 1].
 */
export function emphasisBodyTint(hex: string): Rgb {
  const rgb = hexToRgb(hex);
  const vivid = rgb && vividHue(rgb, 0.86, 0, 0.46);
  if (!rgb || !vivid) return [1, 1, 1];
  return rgb.map((channel, index) => {
    const base = toLinear(channel);
    return base > 1e-4
      ? Math.min(1, Math.max(0, toLinear(vivid[index]) / base))
      : 1;
  }) as Rgb;
}

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** Ready shapes' contact shadow at its centre. */
export const CONTACT_SHADE_READY = 0.36;
/** Seeds' and forming shapes' deeper pool. */
export const CONTACT_SHADE_SEED = 0.46;

/**
 * Darkness at the centre of a shape's soft contact shadow on the ground, in
 * output colour (0 leaves the ground as is, 1 is black).
 *
 * - Ready shapes get ambient occlusion by how upright they are: a tree or a
 *   rock darkens the grass under it, a pond or a flat path does not. A shape
 *   hovering above the ground casts a lighter one.
 * - Seeds and forming shapes (glow 1) get a deeper pool, so a pale seed
 *   reads against pale planets; it fades as the shape solidifies.
 */
export function contactShadeStrength(
  /** World height of the shape. */
  height: number,
  /** World width of the shape's footprint (its larger side). */
  width: number,
  /** World height of the shape's base above the ground. */
  gap: number,
  /** Seed and forming glow, 1 while forming and 0 once solid. */
  glow: number,
): number {
  const upright =
    width > 0 && Number.isFinite(height / width)
      ? smoothstep(0.12, 0.55, height / width)
      : 0;
  const lift = 1 - 0.55 * smoothstep(0, 1.6, Math.max(0, gap));
  const occlusion = CONTACT_SHADE_READY * upright * lift;
  const seed = CONTACT_SHADE_SEED * Math.min(1, Math.max(0, glow));
  return Math.max(occlusion, seed);
}

/** A seed's pool radius as a multiple of its footprint's. */
const CONTACT_SHADE_SEED_REACH = 3;

/**
 * Radius of the ground mark quad as a multiple of the footprint's: seeds
 * spread a wide pool, a glow ring needs room outside the footprint, and a
 * solid shape's contact shadow stays tight.
 */
export function contactShadeReach(glow: number, emphasized: boolean): number {
  const t = Math.min(1, Math.max(0, glow));
  const base = emphasized ? 2.1 : 1.35;
  return base + (CONTACT_SHADE_SEED_REACH - base) * t;
}
