import type { LandingOrbColor, LandingOrbTheme } from "./landing-orb-themes";

export type OrbVector = readonly [number, number, number];
export type OrbShape =
  "mesa" | "cone" | "pebble" | "crystal" | "tile" | "sphere" | "bar" | "arch";

export interface OrbLandmark {
  shape: OrbShape;
  direction: OrbVector;
  scale: OrbVector;
  color: string;
  lift: number;
  turn: number;
  tilt?: number;
  light?: true;
  drift?: true;
}

export interface OrbArt {
  sky: readonly [string, string, string];
  fill: string;
  roughness: number;
  metalness?: number;
  surface(
    x: number,
    y: number,
    z: number,
    theme: LandingOrbTheme,
  ): {
    radius: number;
    color: LandingOrbColor;
    bump?: number;
  };
  landmarks: readonly OrbLandmark[];
  hero?: {
    anchor: OrbVector;
    start?: number;
    count: number;
    scale: number;
    lift?: number;
  };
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
  shape: OrbShape,
  scale: OrbVector,
  color: string,
  options: {
    lift?: number;
    turn?: number;
    tilt?: number;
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
    ...(options.light ? { light: options.light } : {}),
    ...(options.drift ? { drift: options.drift } : {}),
  };
}

/** Finite seeded variation is shared by both renderers and screenshot fixtures. */
export function orbVariation(index: number, salt: number) {
  const value = Math.sin(index * 127.1 + salt * 43.77) * 43758.5453;
  return value - Math.floor(value);
}
