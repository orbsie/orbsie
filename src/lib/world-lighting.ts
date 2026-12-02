import type { ArtDirection } from "./art-direction";

type Rgb = readonly [number, number, number];

export type WorldLightingProfile = {
  night: boolean;
  skyTop: string;
  horizon: string;
  ambient: number;
  hemisphereSky: string;
  hemisphereGround: string;
  hemisphereIntensity: number;
  keyColor: string;
  keyIntensity: number;
  catalogReflectionIntensity: number;
  shadowRadius: number;
  softwareExposure: number;
  softwareKeyTint?: Rgb;
  fogColor?: string;
  softwareFogColor?: Rgb;
};

const DEFAULT_SKY = "#dceee9";
const DEFAULT_GROUND = "#91b977";
const NIGHT_LUMINANCE_THRESHOLD = 0.046;

function parseHexColor(value: string, fallback: string): Rgb {
  const hex =
    typeof value === "string" && /^#[\da-f]{6}$/i.test(value)
      ? value.slice(1)
      : fallback.slice(1);

  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

function toHexColor([red, green, blue]: Rgb): string {
  return `#${[red, green, blue]
    .map((channel) => Math.round(channel).toString(16).padStart(2, "0"))
    .join("")}`;
}

function mixColor(from: Rgb, to: Rgb, amount: number): Rgb {
  return [
    from[0] + (to[0] - from[0]) * amount,
    from[1] + (to[1] - from[1]) * amount,
    from[2] + (to[2] - from[2]) * amount,
  ];
}

function smoothStep(edge0: number, edge1: number, value: number): number {
  const amount = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return amount * amount * (3 - 2 * amount);
}

function linearChannel(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function toLinearRgb([red, green, blue]: Rgb): Rgb {
  return [linearChannel(red), linearChannel(green), linearChannel(blue)];
}

function relativeLuminance([red, green, blue]: Rgb): number {
  return (
    0.2126 * linearChannel(red) +
    0.7152 * linearChannel(green) +
    0.0722 * linearChannel(blue)
  );
}

function lerp(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

/** Resolve stable WebGL and software-renderer lighting from authored colors. */
export function getWorldLighting(
  sky: string,
  ground: string,
  authored?: ArtDirection["lighting"],
): WorldLightingProfile {
  const skyColor = parseHexColor(sky, DEFAULT_SKY);
  const groundColor = parseHexColor(ground, DEFAULT_GROUND);
  const luminance = relativeLuminance(skyColor);
  const daylight = smoothStep(0.012, 0.2, luminance);
  const nightKey = parseHexColor("#bccbf1", DEFAULT_SKY);
  const dayKey = parseHexColor("#ffe1b5", DEFAULT_SKY);
  const nightSkyFill = parseHexColor("#7186b5", DEFAULT_SKY);
  const daySkyFill = parseHexColor("#a9d8e8", DEFAULT_SKY);
  const nightGroundFill = parseHexColor("#4c5d7a", DEFAULT_SKY);
  const dayGroundFill = parseHexColor("#b19372", DEFAULT_SKY);
  const keyColor = mixColor(nightKey, dayKey, daylight);
  const hemisphereSky = mixColor(
    skyColor,
    mixColor(nightSkyFill, daySkyFill, daylight),
    lerp(0.52, 0.17, daylight),
  );
  const hemisphereGround = mixColor(
    groundColor,
    mixColor(nightGroundFill, dayGroundFill, daylight),
    0.13,
  );
  const horizonTarget = mixColor(groundColor, keyColor, 0.22);

  const ambient = lerp(0.88, 1.18, daylight);
  const keyIntensity = lerp(1.65, 2.14, daylight);
  const aggregateExposure =
    (authored?.ambient ?? ambient) * 0.65 +
    (authored?.keyIntensity ?? keyIntensity) * 0.35;
  const defaultExposure = ambient * 0.65 + keyIntensity * 0.35;
  const softwareKeyTint =
    authored?.keyColor &&
    toLinearRgb(
      mixColor(
        [255, 255, 255],
        parseHexColor(authored.keyColor, DEFAULT_SKY),
        0.27,
      ),
    );

  return {
    night: luminance < NIGHT_LUMINANCE_THRESHOLD,
    skyTop: toHexColor(skyColor),
    horizon:
      authored?.horizon ??
      toHexColor(mixColor(skyColor, horizonTarget, lerp(0.08, 0.25, daylight))),
    ambient: authored?.ambient ?? ambient,
    hemisphereSky: toHexColor(hemisphereSky),
    hemisphereGround: toHexColor(hemisphereGround),
    hemisphereIntensity: lerp(0.95, 1.24, daylight),
    keyColor: authored?.keyColor ?? toHexColor(keyColor),
    keyIntensity: authored?.keyIntensity ?? keyIntensity,
    catalogReflectionIntensity: lerp(0.15, 1.04, daylight),
    shadowRadius: lerp(2.2, 3.4, daylight),
    softwareExposure:
      lerp(0.78, 0.94, daylight) *
      Math.max(0.54, Math.min(1.3, aggregateExposure / defaultExposure)),
    ...(softwareKeyTint && { softwareKeyTint }),
    ...(authored?.horizon && {
      fogColor: authored.horizon,
      softwareFogColor: toLinearRgb(
        parseHexColor(authored.horizon, DEFAULT_SKY),
      ),
    }),
  };
}

/** Fog follows the camera scale and keeps the immediate play space clear. */
export function worldFogRange(distance: number): [near: number, far: number] {
  return [distance * 1.3, distance * 3.5];
}

export function worldFogAmount(
  depth: number,
  [near, far]: readonly [number, number],
): number {
  return smoothStep(near, far, depth);
}
