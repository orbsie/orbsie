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
  /** scene.environmentIntensity for the workspace image-based fill. */
  environmentIntensity: number;
  keyColor: string;
  keyIntensity: number;
  catalogReflectionIntensity: number;
  shadowRadius: number;
  softwareExposure: number;
  /**
   * How much the WebGL meadow beyond the content's footprint darkens, so
   * the content stands in a sunlit pool (0 leaves it as is).
   */
  terrainStage: number;
  softwareKeyTint?: Rgb;
  fogColor?: string;
  softwareFogColor?: Rgb;
};

const DEFAULT_SKY = "#dceee9";
const DEFAULT_GROUND = "#91b977";
const NIGHT_LUMINANCE_THRESHOLD = 0.046;
/**
 * The meadow beyond the content darkens this much in daylight on a
 * mid-tone or lighter ground. A night sky or a dark ground (lava, basalt)
 * takes less, so the outskirts never crush to black.
 */
const TERRAIN_STAGE_STRENGTH = 0.6;
/**
 * Unauthored worlds get a warm sun over a modest fill so lit and shadowed
 * faces read apart. Worlds whose art direction sets light intensities were
 * tuned against the earlier, fill-heavy balance (`BALANCE.authored`); see
 * AUTHORED_LIGHTING_MODEL for how that balance is rendered now.
 */
// ACES tone mapping in three.js scales scene light by 1/0.6 before its
// curve, so a modest fill plus the key renders the ground close to its
// authored colour (#91b977 stays a meadow green rather than #c8dbad).
const BALANCE = {
  sunlit: {
    dayKey: "#ffe1b5",
    ambient: [0.15, 0.17],
    hemisphere: [0.24, 0.26],
    key: [1.3, 1.75],
    environment: [0.36, 0.4],
    shadowRadius: [2.2, 1.6],
  },
  authored: {
    dayKey: "#ffe1b5",
    ambient: [0.88, 1.18],
    hemisphere: [0.95, 1.24],
    key: [1.65, 2.14],
    environment: [0.72, 0.72],
    shadowRadius: [2.2, 3.4],
  },
} as const;

/**
 * How worlds with authored light intensities are lit (owner sign-off; set
 * to 1 to revert).
 *
 * 1: the earlier fill-heavy balance. Ambient, hemisphere and image-based
 *    fill swamp the key, so a wall facing the key is only about 1.3x as
 *    bright as one facing away and forms read flat.
 * 2: key-dominant at the same exposure. The authored ambient (schema range
 *    0.45-1.7) maps linearly onto a modest fill (AUTHORED_FILL), dimmed
 *    further where a weak key would still read flat
 *    (AUTHORED_MIN_KEY_CONTRAST). Every light then scales by one exposure
 *    gain so a key-lit top (the ground) stays as bright as under model 1:
 *    lit faces keep their brightness and only shaded faces darken. The
 *    authored key keeps its share of the light and every hue stays as
 *    written. Unauthored (sunlit) worlds are unaffected.
 */
export const AUTHORED_LIGHTING_MODEL: 1 | 2 = 2;

/** Model 2's fill, from the lowest to the highest authored ambient. */
export const AUTHORED_FILL = {
  authoredAmbient: [0.45, 1.7],
  ambient: [0.18, 0.4],
  hemisphere: [0.3, 0.6],
  environment: 0.42,
} as const;

/**
 * Model 2 keeps a wall facing the key at least this many times as bright as
 * a wall facing away from it (estimated as below), so forms always model.
 */
export const AUTHORED_MIN_KEY_CONTRAST = 1.8;

/**
 * Model 2 scales every light by at most this much to keep model 1's
 * exposure. Where a very weak key under a bright fill would need more, the
 * fill dims less instead: exposure wins over contrast.
 */
export const AUTHORED_MAX_EXPOSURE_GAIN = 4;

/**
 * N·L on a wall facing the key: the horizontal share of the workspace key
 * direction, ORB_DAYLIGHT.keyPosition [-8, 14, 7].
 */
export const KEY_WALL_COSINE = Math.hypot(8, 7) / Math.hypot(8, 14, 7);

/** N·L on a top (the ground) under the workspace key: its vertical share. */
export const KEY_TOP_COSINE = 14 / Math.hypot(8, 14, 7);

/** Formations take this share of the image-based fill (their envMapIntensity). */
const FORMATION_ENVIRONMENT_RESPONSE = 0.9;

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

function between(
  [from, to]: readonly [number, number],
  amount: number,
): number {
  return lerp(from, to, amount);
}

/**
 * AUTHORED_LIGHTING_MODEL 2's fill for an authored ambient: a linear map of
 * the schema's ambient range onto AUTHORED_FILL, clamped at its ends.
 */
export function authoredFill(authoredAmbient: number): {
  ambient: number;
  hemisphere: number;
  environment: number;
} {
  const [low, high] = AUTHORED_FILL.authoredAmbient;
  const amount = Number.isFinite(authoredAmbient)
    ? Math.max(0, Math.min(1, (authoredAmbient - low) / (high - low)))
    : 0;
  return {
    ambient: between(AUTHORED_FILL.ambient, amount),
    hemisphere: between(AUTHORED_FILL.hemisphere, amount),
    environment: AUTHORED_FILL.environment,
  };
}

type FillIntensities = {
  ambient: number;
  hemisphere: number;
  environment: number;
};

/**
 * Irradiance a fill gives a surface that sees radiance of this luminance:
 * the ambient, the hemisphere light, and the image-based fill of the sky and
 * ground gradient the hemisphere colours build (three.js does not divide
 * image-based diffuse by pi).
 */
function fillIrradiance(fill: FillIntensities, luminance: number): number {
  return (
    fill.ambient +
    Math.max(0, luminance) *
      (fill.hemisphere +
        Math.PI * FORMATION_ENVIRONMENT_RESPONSE * fill.environment)
  );
}

/**
 * AUTHORED_LIGHTING_MODEL 2 for one authored set: the mapped fill
 * (authoredFill), dimmed until a wall facing the key stands
 * AUTHORED_MIN_KEY_CONTRAST times as bright as a wall facing away, then
 * every light (fill and key) scaled by one exposure gain so a key-lit top
 * receives what it did under `reference`, model 1's fill with the same key.
 * Lit faces therefore keep their brightness; shaded faces darken.
 *
 * `keyLuminance` is the key colour's relative luminance times its
 * intensity; `skyLuminance` the hemisphere sky colour's, which a top sees;
 * `horizonLuminance` the mean of the hemisphere colours', which a wall sees.
 * `keyGain` multiplies the authored key intensity.
 */
export function keyDominantLighting(
  authoredAmbient: number,
  keyLuminance: number,
  skyLuminance: number,
  horizonLuminance: number,
  reference: FillIntensities,
): FillIntensities & { keyGain: number } {
  const fill = authoredFill(authoredAmbient);
  const key = Number.isFinite(keyLuminance) ? Math.max(0, keyLuminance) : 0;
  const sky = Number.isFinite(skyLuminance) ? skyLuminance : 0;
  const horizon = Number.isFinite(horizonLuminance) ? horizonLuminance : 0;
  const shadedWall = fillIrradiance(fill, horizon);
  const top = fillIrradiance(fill, sky);
  const keyOnTop = key * KEY_TOP_COSINE;
  const referenceTop = fillIrradiance(reference, sky) + keyOnTop;
  // The fill share that reaches the contrast, and the least share that
  // still reaches the reference exposure within the gain limit.
  const forContrast =
    (key * KEY_WALL_COSINE) / ((AUTHORED_MIN_KEY_CONTRAST - 1) * shadedWall);
  const forExposure =
    (referenceTop / AUTHORED_MAX_EXPOSURE_GAIN - keyOnTop) / top;
  const scale = Math.min(
    1,
    Math.max(
      Number.isFinite(forContrast) ? forContrast : 1,
      Number.isFinite(forExposure) ? forExposure : 0,
    ),
  );
  const exposure = referenceTop / (scale * top + keyOnTop);
  const gain = Number.isFinite(exposure)
    ? Math.max(1, Math.min(AUTHORED_MAX_EXPOSURE_GAIN, exposure))
    : 1;
  return {
    ambient: fill.ambient * scale * gain,
    hemisphere: fill.hemisphere * scale * gain,
    environment: fill.environment * scale * gain,
    keyGain: gain,
  };
}

/**
 * Resolve stable WebGL and software-renderer lighting from authored colors.
 * `model` picks how authored light intensities render (tests compare both).
 */
export function getWorldLighting(
  sky: string,
  ground: string,
  authored?: ArtDirection["lighting"],
  model: 1 | 2 = AUTHORED_LIGHTING_MODEL,
): WorldLightingProfile {
  const skyColor = parseHexColor(sky, DEFAULT_SKY);
  const groundColor = parseHexColor(ground, DEFAULT_GROUND);
  const luminance = relativeLuminance(skyColor);
  const daylight = smoothStep(0.012, 0.2, luminance);
  const nightKey = parseHexColor("#bccbf1", DEFAULT_SKY);
  const balance =
    authored?.ambient !== undefined || authored?.keyIntensity !== undefined
      ? BALANCE.authored
      : BALANCE.sunlit;
  const dayKey = parseHexColor(balance.dayKey, DEFAULT_SKY);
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

  // Brighter skies earn more fill, so profiles stay ordered and smooth.
  const ambient = between(balance.ambient, daylight);
  const keyIntensity = between(balance.key, daylight);
  const fill =
    balance === BALANCE.authored && model === 2
      ? keyDominantLighting(
          authored?.ambient ?? ambient,
          relativeLuminance(
            authored?.keyColor
              ? parseHexColor(authored.keyColor, DEFAULT_SKY)
              : keyColor,
          ) * (authored?.keyIntensity ?? keyIntensity),
          relativeLuminance(hemisphereSky),
          (relativeLuminance(hemisphereSky) +
            relativeLuminance(hemisphereGround)) /
            2,
          {
            ambient: authored?.ambient ?? ambient,
            hemisphere: between(balance.hemisphere, daylight),
            environment: between(balance.environment, daylight),
          },
        )
      : undefined;
  // The software renderer has its own light model: keep its exposure
  // relative to the reference balance so the WebGL rebalance leaves it alone.
  const referenceAmbient = between(BALANCE.authored.ambient, daylight);
  const referenceKey = between(BALANCE.authored.key, daylight);
  const aggregateExposure =
    (authored?.ambient ?? referenceAmbient) * 0.65 +
    (authored?.keyIntensity ?? referenceKey) * 0.35;
  const defaultExposure = referenceAmbient * 0.65 + referenceKey * 0.35;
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
    ambient: fill?.ambient ?? authored?.ambient ?? ambient,
    hemisphereSky: toHexColor(hemisphereSky),
    hemisphereGround: toHexColor(hemisphereGround),
    hemisphereIntensity:
      fill?.hemisphere ?? between(balance.hemisphere, daylight),
    environmentIntensity:
      fill?.environment ?? between(balance.environment, daylight),
    keyColor: authored?.keyColor ?? toHexColor(keyColor),
    keyIntensity: fill
      ? (authored?.keyIntensity ?? keyIntensity) * fill.keyGain
      : (authored?.keyIntensity ?? keyIntensity),
    catalogReflectionIntensity: lerp(0.15, 1.04, daylight),
    shadowRadius: between(balance.shadowRadius, daylight),
    softwareExposure:
      lerp(0.78, 0.94, daylight) *
      Math.max(0.54, Math.min(1.3, aggregateExposure / defaultExposure)),
    terrainStage:
      TERRAIN_STAGE_STRENGTH *
      daylight *
      smoothStep(0.02, 0.12, relativeLuminance(groundColor)),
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

/**
 * Camera distances over which unfogged ground fades toward the horizon
 * colour: clear through the framed content around the focus, then a bright
 * band of haze toward the top of the view.
 *
 * Only the ground takes this haze, so it must also stay clear under every
 * object: `contentReach` (the camera's distance to the far edge of the
 * world's content) pushes the band, at its usual width, past the content.
 */
export function terrainHazeRange(
  focusDistance: number,
  contentReach = 0,
): [near: number, far: number] {
  const focus =
    Number.isFinite(focusDistance) && focusDistance > 0 ? focusDistance : 40;
  // A close play camera still sees a play area's worth of clear ground.
  const near = Math.max(focus * 1.1, 36);
  const far = Math.max(focus * 1.6, 60);
  const push =
    Number.isFinite(contentReach) && contentReach > near
      ? contentReach - near
      : 0;
  return [near + push, far + push];
}

/**
 * Ground distances outside the content's footprint rectangle over which the
 * meadow beyond the content darkens: clear under every object and a step
 * past the footprint, fully darkened most of a content's width further out.
 */
export function terrainStageRange(
  contentRadius: number,
): [inner: number, outer: number] {
  const radius =
    Number.isFinite(contentRadius) && contentRadius > 0 ? contentRadius : 0;
  const inner = 0.5;
  return [inner, inner + Math.max(radius * 0.6, 6)];
}

/**
 * Farthest distance from the camera to any ground point inside a footprint
 * circle (centre on the ground plane), plus `margin`.
 */
export function contentGroundReach(
  camera: readonly [number, number, number],
  center: readonly [number, number, number],
  radius: number,
  margin = 0,
): number {
  const across =
    Math.hypot(camera[0] - center[0], camera[2] - center[2]) +
    Math.max(0, radius);
  const reach = Math.hypot(across, camera[1] - center[1]) + margin;
  return Number.isFinite(reach) ? reach : 0;
}

/** Horizontal circle around the world content, in world coordinates. */
export type ContentFootprint = Readonly<{
  center: readonly [number, number, number];
  radius: number;
  /** Half the footprint's width along x and z. */
  halfExtent: readonly [number, number];
}>;

/**
 * The smallest axis-aligned footprint's circumscribed circle around every
 * finite bound, or undefined for an empty world.
 */
export function contentFootprint(
  bounds: Iterable<
    | { readonly min: readonly number[]; readonly max: readonly number[] }
    | undefined
  >,
): ContentFootprint | undefined {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const bound of bounds) {
    if (!bound) continue;
    const [x0, , z0] = bound.min;
    const [x1, , z1] = bound.max;
    if (![x0, z0, x1, z1].every(Number.isFinite)) continue;
    minX = Math.min(minX, x0, x1);
    maxX = Math.max(maxX, x0, x1);
    minZ = Math.min(minZ, z0, z1);
    maxZ = Math.max(maxZ, z0, z1);
  }
  if (!(minX <= maxX && minZ <= maxZ)) return undefined;
  return {
    center: [(minX + maxX) / 2, 0, (minZ + maxZ) / 2],
    radius: Math.hypot(maxX - minX, maxZ - minZ) / 2,
    halfExtent: [(maxX - minX) / 2, (maxZ - minZ) / 2],
  };
}

export function worldFogAmount(
  depth: number,
  [near, far]: readonly [number, number],
): number {
  return smoothStep(near, far, depth);
}

/** Seconds a rendered environment change (ground, lights, sky) takes to settle. */
export const ENVIRONMENT_TWEEN_SECONDS = 0.7;

/** Eased share of a rendered environment change; reduced motion snaps. */
export function environmentTweenAmount(
  elapsedSeconds: number,
  reducedMotion = false,
): number {
  if (reducedMotion || !Number.isFinite(elapsedSeconds)) return 1;
  return smoothStep(0, ENVIRONMENT_TWEEN_SECONDS, elapsedSeconds);
}

/**
 * Share of the project's own ground colour in the rendered terrain during the
 * descent. The parcel first appears in the landing planet's colour and
 * settles into the project's palette as the camera arrives. It keeps the
 * planet's colour until it has faded in (the terrain is about 97% opaque at
 * p = 0.9): settling from 0.88 already moved a dark or pale planet's parcel
 * 7-18% toward the project ground before it was fully shown. Renderer only:
 * the project's environment is never rewritten.
 */
export function landingGroundBlend(progress: number): number {
  return smoothStep(0.9, 1, Number.isFinite(progress) ? progress : 1);
}

type Vec3 = readonly [number, number, number];

/** The key light sits at least this far from the focus along its direction. */
export const KEY_LIGHT_FOLLOW_DISTANCE = 30;

/** Shadow-camera near plane while the key light follows the focus. */
export const KEY_LIGHT_SHADOW_NEAR = 0.5;

/**
 * Height above and below the focus (casters, raised players, lower ground)
 * the followed shadow box keeps between its near and far planes.
 */
const KEY_LIGHT_SHADOW_HEADROOM = 20;

/** Half-size of the key light's shadow box for a camera at this distance. */
export function keyShadowExtent(viewDistance: number): number {
  const distance = Number.isFinite(viewDistance) ? viewDistance : 0;
  return Math.min(48, Math.max(10, distance * 0.75));
}

/** The fewest shadow-map texels the key's receivers are pushed out. */
export const KEY_SHADOW_NORMAL_BIAS_TEXELS = 1.5;

/**
 * Shadow-map texels of normal offset per texel of PCF radius. three's PCF
 * (r185) takes 5 Vogel-disk taps out to sqrt(4.5 / 5) = 0.95 of
 * `shadow.radius` texels, each a 2x2 hardware-filtered lookup reaching about
 * half a texel further. A receiver at angle t to the light stays clear of its
 * own outermost tap only when pushed out (0.95 radius + 0.5) sin t texels. A
 * wall facing the workspace key is the steepest lit face that matters: sin t
 * is KEY_TOP_COSINE, 0.8, so it needs 0.76 radius + 0.4. Floors need 0.6 of
 * that. These factors round that up.
 */
export const KEY_SHADOW_NORMAL_BIAS_PER_RADIUS = 0.8;
const KEY_SHADOW_NORMAL_BIAS_FILTER_TEXELS = 0.4;

/**
 * The key shadow's normal bias in metres, measured in shadow-map texels so
 * it follows both the texel size and the PCF radius. A close play camera
 * (small box, fine texels) keeps the contact shadows of small parts, a wide
 * view (coarse texels) stays clear of acne, and a softer shadow (larger
 * `radius`, in texels as three's `shadow.radius`) pushes out far enough for
 * its outer taps. `extent` is the shadow box half-size.
 */
export function keyShadowNormalBias(
  extent: number,
  mapSize: number,
  radius: number,
): number {
  const half = Number.isFinite(extent) && extent > 0 ? extent : 12;
  const size = Number.isFinite(mapSize) && mapSize >= 1 ? mapSize : 1024;
  const soft = Number.isFinite(radius) && radius > 0 ? radius : 0;
  const texels = Math.max(
    KEY_SHADOW_NORMAL_BIAS_TEXELS,
    KEY_SHADOW_NORMAL_BIAS_PER_RADIUS * soft +
      KEY_SHADOW_NORMAL_BIAS_FILTER_TEXELS,
  );
  return (texels * 2 * half) / size;
}

/**
 * Keep the key light and its shadow box over the render-local focus (the
 * navigation target, or the player while playing) without changing the
 * light's direction. The focus is snapped to whole shadow-map texels in the
 * light's view plane so shadows do not shimmer while the camera pans.
 */
export function keyLightFollow(
  focus: Vec3,
  lightDirection: Vec3,
  viewDistance: number,
  mapSize: number,
): { position: Vec3; target: Vec3; extent: number; near: number; far: number } {
  const length = Math.hypot(...lightDirection) || 1;
  const direction = lightDirection.map((value) => value / length) as [
    number,
    number,
    number,
  ];
  // Shadow camera axes: x = up × direction, y = direction × x.
  const xLength = Math.hypot(direction[2], direction[0]) || 1;
  const xAxis: Vec3 = [direction[2] / xLength, 0, -direction[0] / xLength];
  const yAxis: Vec3 = [
    direction[1] * xAxis[2] - direction[2] * xAxis[1],
    direction[2] * xAxis[0] - direction[0] * xAxis[2],
    direction[0] * xAxis[1] - direction[1] * xAxis[0],
  ];
  const extent = keyShadowExtent(viewDistance);
  const texel = (2 * extent) / Math.max(1, mapSize);
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const x = Math.round(dot(focus, xAxis) / texel) * texel;
  const y = Math.round(dot(focus, yAxis) / texel) * texel;
  const z = dot(focus, direction);
  const target = [0, 1, 2].map(
    (axis) => xAxis[axis] * x + yAxis[axis] * y + direction[axis] * z,
  ) as unknown as Vec3;
  // Across the box, flat ground at the focus height spans
  // ±extent·|yAxis.y|/direction.y of depth along the light; casters rise and
  // lower ground falls by height/direction.y. Keep all of it between the near
  // and far planes, so zoomed-out views keep their contact shadows on the
  // side toward the light too.
  const elevation = Math.max(Math.abs(direction[1]), 0.2);
  const reach =
    (extent * Math.abs(yAxis[1]) + KEY_LIGHT_SHADOW_HEADROOM) / elevation;
  const distance = Math.max(
    KEY_LIGHT_FOLLOW_DISTANCE,
    reach + KEY_LIGHT_SHADOW_NEAR,
  );
  const position = [0, 1, 2].map(
    (axis) => target[axis] + direction[axis] * distance,
  ) as unknown as Vec3;
  return {
    position,
    target,
    extent,
    near: KEY_LIGHT_SHADOW_NEAR,
    far: distance + reach,
  };
}
