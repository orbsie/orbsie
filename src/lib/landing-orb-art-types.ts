import type { LandingOrbColor, LandingOrbTheme } from "./landing-orb-themes";

export type OrbVector = readonly [number, number, number];
export type OrbMiniatureShape =
  | "cedar"
  | "fern-spray"
  | "root-bridge"
  | "wood-cottage"
  | "pressure-dome"
  | "coral-fan"
  | "kelp"
  | "reef-fish"
  | "manta"
  | "snow-conifer"
  | "ice-observatory"
  | "frost-spires"
  | "sand-monument"
  | "palm"
  | "dune-ruin"
  | "lava-forge"
  | "basalt-cluster"
  | "ember-vent"
  | "lunar-lander"
  | "dish"
  | "moon-rock"
  | "habitat"
  | "neon-core"
  | "node-beacon"
  | "relay"
  | "circuit-chip"
  | "cupcake"
  | "bonbon"
  | "peppermint"
  | "berry"
  | "ring-satellite"
  | "cloud-buoy"
  | "balloon"
  | "crystal-grotto"
  | "crystal-cluster"
  | "ore-flowers";

export interface OrbLandmark {
  shape: OrbMiniatureShape;
  direction: OrbVector;
  scale: OrbVector;
  color: string;
  lift: number;
  turn: number;
  tilt?: number;
  showcase?: true;
  castsShadow?: true;
  light?: true;
  drift?: true;
}

export interface OrbCloudLayer {
  readonly color: string;
  readonly opacity: number;
  readonly speed: number;
  readonly scale: number;
  readonly style: "wisps" | "bands" | "mist" | "embers";
}

export interface OrbSurfaceSample {
  radius: number;
  color: LandingOrbColor;
  bump?: number;
  roughness?: number;
  metalness?: number;
  ao?: number;
  emissive?: LandingOrbColor;
}

export interface OrbTerrain {
  sky: readonly [string, string, string];
  fill: string;
  roughness: number;
  metalness?: number;
  hasEmissive?: boolean;
  clouds?: OrbCloudLayer;
  surface(
    x: number,
    y: number,
    z: number,
    theme: LandingOrbTheme,
  ): OrbSurfaceSample;
}

export interface OrbArt extends OrbTerrain {
  landmarks: readonly OrbLandmark[];
}
export function mixOrbColor(
  a: LandingOrbColor,
  b: LandingOrbColor,
  blend: number,
): LandingOrbColor {
  const t = Math.max(0, Math.min(1, blend));
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

export function orbRamp(value: number, from: number, to: number) {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** An art-board coordinate on the face visible on the first landing frame. */
export function orbLandmark(
  x: number,
  y: number,
  shape: OrbMiniatureShape,
  scale: OrbVector,
  color: string,
  options: {
    lift?: number;
    turn?: number;
    tilt?: number;
    showcase?: true;
    castsShadow?: true;
    light?: true;
    drift?: true;
  } = {},
): OrbLandmark {
  return {
    shape,
    direction: [x, y, Math.sqrt(Math.max(0.015, 1 - x * x - y * y))],
    scale,
    color,
    lift: options.lift ?? 0,
    turn: options.turn ?? 0,
    ...(options.tilt ? { tilt: options.tilt } : {}),
    ...(options.showcase ? { showcase: true } : {}),
    ...(options.castsShadow ? { castsShadow: true } : {}),
    ...(options.light ? { light: options.light } : {}),
    ...(options.drift ? { drift: options.drift } : {}),
  };
}

/** Finite seeded variation is shared by both renderers and screenshot fixtures. */
export function orbVariation(index: number, salt: number) {
  const value = Math.sin(index * 127.1 + salt * 43.77) * 43758.5453;
  return value - Math.floor(value);
}
