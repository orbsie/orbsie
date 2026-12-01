export type LandingOrbPattern =
  | "archipelago"
  | "currents"
  | "fractures"
  | "canyons"
  | "molten"
  | "craters"
  | "circuitry"
  | "strata"
  | "gas-bands"
  | "crystal";

export type LandingOrbColor = readonly [number, number, number];
type LandingOrbPaletteStop = readonly [number, LandingOrbColor];

export type LandingOrbTheme = {
  readonly id: string;
  readonly name: string;
  readonly pattern: LandingOrbPattern;
  readonly seed: number;
  readonly patternStrength: number;
  readonly palette: readonly LandingOrbPaletteStop[];
  readonly accent: LandingOrbColor;
  readonly atmosphere: string;
  readonly atmosphereRgb: LandingOrbColor;
  readonly skyTop: string;
  readonly skyMiddle: string;
  readonly skyBottom: string;
  readonly nebula: string;
  readonly star: string;
  readonly hasRings?: boolean;
};

/** The landing gallery intentionally has exactly ten distinct surface recipes. */
export const LANDING_ORB_THEMES = [
  {
    id: "fern-archipelago",
    name: "Fern archipelago",
    pattern: "archipelago",
    seed: 117,
    patternStrength: 0.42,
    palette: [
      [-1, [10, 39, 75]],
      [-0.42, [13, 96, 126]],
      [-0.08, [27, 163, 164]],
      [0.12, [211, 204, 154]],
      [0.42, [88, 148, 87]],
      [0.82, [201, 223, 143]],
    ],
    accent: [156, 226, 115],
    atmosphere: "#76e6c5",
    atmosphereRgb: [118, 230, 197],
    skyTop: "#071522",
    skyMiddle: "#102d42",
    skyBottom: "#173b42",
    nebula: "rgba(52, 184, 157, .2)",
    star: "#d9fff0",
  },
  {
    id: "deep-sea-currents",
    name: "Deep-sea currents",
    pattern: "currents",
    seed: 263,
    patternStrength: 0.7,
    palette: [
      [-1, [2, 8, 38]],
      [-0.48, [4, 28, 91]],
      [-0.08, [5, 93, 148]],
      [0.22, [7, 192, 205]],
      [0.56, [113, 244, 230]],
      [0.9, [220, 255, 249]],
    ],
    accent: [67, 238, 231],
    atmosphere: "#38aaff",
    atmosphereRgb: [56, 170, 255],
    skyTop: "#03091d",
    skyMiddle: "#071d45",
    skyBottom: "#0c3560",
    nebula: "rgba(25, 97, 226, .22)",
    star: "#c9efff",
  },
  {
    id: "ice-fractures",
    name: "Ice fractures",
    pattern: "fractures",
    seed: 419,
    patternStrength: 0.86,
    palette: [
      [-1, [35, 75, 112]],
      [-0.42, [68, 129, 169]],
      [-0.08, [149, 198, 215]],
      [0.2, [222, 246, 250]],
      [0.55, [139, 207, 226]],
      [0.9, [249, 255, 255]],
    ],
    accent: [255, 255, 255],
    atmosphere: "#c3f6ff",
    atmosphereRgb: [195, 246, 255],
    skyTop: "#071321",
    skyMiddle: "#18334d",
    skyBottom: "#3a526a",
    nebula: "rgba(132, 208, 255, .19)",
    star: "#effbff",
  },
  {
    id: "desert-canyons",
    name: "Desert canyons",
    pattern: "canyons",
    seed: 571,
    patternStrength: 0.74,
    palette: [
      [-1, [67, 35, 39]],
      [-0.42, [133, 60, 47]],
      [-0.08, [191, 101, 60]],
      [0.2, [233, 170, 103]],
      [0.5, [255, 221, 158]],
      [0.9, [255, 244, 195]],
    ],
    accent: [255, 224, 148],
    atmosphere: "#ffad68",
    atmosphereRgb: [255, 173, 104],
    skyTop: "#160b18",
    skyMiddle: "#3f1b31",
    skyBottom: "#63334a",
    nebula: "rgba(255, 113, 69, .19)",
    star: "#fff0d2",
  },
  {
    id: "molten-cracks",
    name: "Molten cracks",
    pattern: "molten",
    seed: 733,
    patternStrength: 0.92,
    palette: [
      [-1, [20, 9, 19]],
      [-0.42, [62, 14, 20]],
      [-0.08, [123, 24, 15]],
      [0.18, [213, 55, 15]],
      [0.48, [255, 128, 18]],
      [0.88, [255, 224, 83]],
    ],
    accent: [255, 214, 69],
    atmosphere: "#ff5b22",
    atmosphereRgb: [255, 91, 34],
    skyTop: "#100810",
    skyMiddle: "#2d101d",
    skyBottom: "#451b25",
    nebula: "rgba(255, 62, 20, .22)",
    star: "#ffe0aa",
  },
  {
    id: "lunar-impact",
    name: "Lunar impact terrain",
    pattern: "craters",
    seed: 887,
    patternStrength: 0.52,
    palette: [
      [-1, [35, 39, 52]],
      [-0.42, [82, 91, 107]],
      [-0.08, [136, 145, 155]],
      [0.2, [186, 190, 192]],
      [0.52, [226, 221, 207]],
      [0.9, [255, 247, 226]],
    ],
    accent: [255, 232, 184],
    atmosphere: "#c2d3f2",
    atmosphereRgb: [194, 211, 242],
    skyTop: "#080b17",
    skyMiddle: "#1c2235",
    skyBottom: "#343449",
    nebula: "rgba(142, 157, 216, .18)",
    star: "#f4f3ee",
  },
  {
    id: "neon-circuitry",
    name: "Neon circuitry",
    pattern: "circuitry",
    seed: 1049,
    patternStrength: 0.94,
    palette: [
      [-1, [7, 12, 36]],
      [-0.42, [15, 28, 78]],
      [-0.08, [26, 42, 111]],
      [0.2, [38, 83, 148]],
      [0.5, [49, 172, 190]],
      [0.9, [113, 255, 228]],
    ],
    accent: [80, 255, 205],
    atmosphere: "#38f5e0",
    atmosphereRgb: [56, 245, 224],
    skyTop: "#05091e",
    skyMiddle: "#111740",
    skyBottom: "#1c2150",
    nebula: "rgba(75, 65, 255, .21)",
    star: "#c9fff4",
  },
  {
    id: "candy-strata",
    name: "Candy strata",
    pattern: "strata",
    seed: 1201,
    patternStrength: 0.58,
    palette: [
      [-1, [76, 20, 79]],
      [-0.42, [169, 42, 124]],
      [-0.08, [242, 98, 151]],
      [0.2, [255, 181, 172]],
      [0.52, [255, 218, 137]],
      [0.9, [255, 249, 199]],
    ],
    accent: [255, 245, 207],
    atmosphere: "#ff8fd1",
    atmosphereRgb: [255, 143, 209],
    skyTop: "#160a25",
    skyMiddle: "#3b1643",
    skyBottom: "#5a2853",
    nebula: "rgba(248, 92, 183, .22)",
    star: "#ffe3f3",
  },
  {
    id: "ringed-gas-giant",
    name: "Ringed gas giant",
    pattern: "gas-bands",
    seed: 1367,
    patternStrength: 0.64,
    palette: [
      [-1, [44, 24, 79]],
      [-0.42, [91, 46, 129]],
      [-0.08, [174, 81, 139]],
      [0.2, [244, 143, 143]],
      [0.52, [255, 203, 142]],
      [0.9, [255, 244, 205]],
    ],
    accent: [255, 224, 167],
    atmosphere: "#e599ff",
    atmosphereRgb: [229, 153, 255],
    skyTop: "#10091f",
    skyMiddle: "#271536",
    skyBottom: "#422447",
    nebula: "rgba(175, 91, 255, .22)",
    star: "#f5e7ff",
    hasRings: true,
  },
  {
    id: "crystal-geode",
    name: "Crystal geode",
    pattern: "crystal",
    seed: 1523,
    patternStrength: 0.78,
    palette: [
      [-1, [18, 24, 62]],
      [-0.42, [46, 48, 131]],
      [-0.08, [94, 76, 180]],
      [0.2, [139, 119, 219]],
      [0.52, [126, 222, 236]],
      [0.9, [222, 255, 252]],
    ],
    accent: [166, 255, 247],
    atmosphere: "#a9a0ff",
    atmosphereRgb: [169, 160, 255],
    skyTop: "#09091f",
    skyMiddle: "#211945",
    skyBottom: "#293d65",
    nebula: "rgba(116, 104, 255, .22)",
    star: "#e4fbff",
  },
] as const satisfies readonly LandingOrbTheme[];

export type LandingOrbThemeId = (typeof LANDING_ORB_THEMES)[number]["id"];

export const DEFAULT_LANDING_ORB_THEME = LANDING_ORB_THEMES[0];

/** Select once per document; an optional prior id can be excluded. */
export function selectRandomLandingOrbTheme(
  random: () => number = Math.random,
  previousThemeId?: string | null,
): LandingOrbTheme {
  const count = LANDING_ORB_THEMES.length;
  const randomValue = random();
  const unit = Number.isFinite(randomValue)
    ? Math.max(0, Math.min(0.999999999999, randomValue))
    : 0;
  const previousIndex = LANDING_ORB_THEMES.findIndex(
    (theme) => theme.id === previousThemeId,
  );
  if (previousIndex < 0) return LANDING_ORB_THEMES[Math.floor(unit * count)];

  const slot = Math.floor(unit * (count - 1));
  return LANDING_ORB_THEMES[slot >= previousIndex ? slot + 1 : slot];
}

export type LandingOrbSurfaceSample = Readonly<{
  elevation: number;
  pattern: number;
}>;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

function baseNoise(theme: LandingOrbTheme, x: number, y: number, z: number) {
  const phase = theme.seed * 0.017;
  const broad =
    Math.sin(x * 5.1 + y * 2.8 + phase) *
      Math.cos(z * 4.4 - y * 2.1 + phase * 0.7) *
      0.52 +
    Math.sin(y * 8.2 + z * 3.1 - phase * 0.4) * 0.28 +
    Math.cos(x * 10.6 - z * 7.3 + phase * 1.3) * 0.2;
  return Math.max(-1, Math.min(1, broad));
}

const CRATER_SITES = Array.from({ length: 13 }, (_, index) => {
  const a = index * 2.399963229728653;
  const y = 1 - (2 * (index + 0.5)) / 13;
  const spread = Math.sqrt(1 - y * y);
  return [Math.cos(a) * spread, y, Math.sin(a) * spread] as const;
});

/** Shared seeded height and motif sampler used by WebGL and Canvas2D. */
export function sampleLandingOrbSurface(
  theme: LandingOrbTheme,
  x: number,
  y: number,
  z: number,
): LandingOrbSurfaceSample {
  const phase = theme.seed * 0.017;
  const noise = baseNoise(theme, x, y, z);
  const warpedX = x + Math.sin(z * 4.7 + phase) * 0.12;
  const warpedY = y + Math.cos(x * 4.3 - phase) * 0.1;
  let elevation = noise * 0.68;
  let pattern = 0;

  switch (theme.pattern) {
    case "archipelago":
      elevation = noise * 0.92 - 0.08;
      pattern = smoothstep(0.05, 0.62, elevation);
      break;
    case "currents": {
      const current = Math.sin(
        (warpedX * 0.82 + warpedY * 0.26 + Math.sin(z * 2.8 + phase) * 0.18) *
          26 +
          phase,
      );
      elevation = noise * 0.26 - 0.32 + current * 0.1;
      pattern = 1 - smoothstep(0.02, 0.18, Math.abs(current));
      break;
    }
    case "fractures": {
      const crackA = Math.sin(
        (warpedX + Math.sin(z * 2.2) * 0.08) * 31 + phase,
      );
      const crackB = Math.sin(
        (warpedY + Math.cos(x * 2.7) * 0.07) * 27 - phase,
      );
      const crack = Math.min(Math.abs(crackA), Math.abs(crackB));
      pattern = 1 - smoothstep(0.025, 0.16, crack);
      elevation = noise * 0.54 + (1 - pattern) * 0.13;
      break;
    }
    case "canyons": {
      const northSouth = Math.abs(
        Math.sin((warpedX + warpedY * 0.17) * 17 + phase),
      );
      const eastWest = Math.abs(
        Math.sin((warpedY - warpedX * 0.23) * 13 - phase * 0.7),
      );
      const canyon = Math.min(northSouth, eastWest * 0.9);
      pattern = 1 - smoothstep(0.035, 0.21, canyon);
      elevation = noise * 0.48 + (1 - pattern) * 0.32 - pattern * 0.13;
      break;
    }
    case "molten": {
      const veinA = Math.sin((warpedX + Math.sin(z * 5) * 0.1) * 22 + phase);
      const veinB = Math.sin((warpedY + Math.cos(x * 4) * 0.09) * 19 - phase);
      const vein = Math.min(Math.abs(veinA), Math.abs(veinB));
      pattern = 1 - smoothstep(0.015, 0.11, vein);
      elevation = noise * 0.4 + (1 - pattern) * 0.14;
      break;
    }
    case "craters": {
      let craterDepth = 0;
      let rim = 0;
      for (const [cx, cy, cz] of CRATER_SITES) {
        const distance = Math.hypot(x - cx, y - cy, z - cz);
        const radius = 0.19 + ((theme.seed + Math.round(cx * 100)) % 5) * 0.018;
        const bowl = 1 - smoothstep(radius * 0.45, radius, distance);
        const rimDistance = Math.abs(distance - radius * 1.04);
        const rimShape =
          1 - smoothstep(radius * 0.08, radius * 0.24, rimDistance);
        craterDepth = Math.max(craterDepth, bowl);
        rim = Math.max(rim, rimShape);
      }
      pattern = Math.max(craterDepth * 0.58, rim);
      elevation = noise * 0.42 - craterDepth * 0.39 + rim * 0.12;
      break;
    }
    case "circuitry": {
      const gx = Math.abs(Math.sin((warpedX + 0.15) * 18 + phase));
      const gy = Math.abs(Math.sin((warpedY - 0.12) * 18 - phase));
      const grid = Math.min(gx, gy);
      const junction = gx * gy;
      const segmentGate = Math.sin(warpedX * 7 + warpedY * 11 + phase) > -0.34;
      pattern =
        (1 - smoothstep(0.025, 0.11, grid)) *
        (segmentGate || junction < 0.12 ? 1 : 0.16);
      elevation = noise * 0.3 + pattern * 0.12 - 0.1;
      break;
    }
    case "strata": {
      const bands = Math.sin(
        (y + Math.sin(x * 3.6 + z * 2.5 + phase) * 0.06) * 37 + phase,
      );
      pattern = 0.5 + bands * 0.5;
      elevation = noise * 0.28 + bands * 0.42;
      break;
    }
    case "gas-bands": {
      const bands = Math.sin(
        (y + Math.sin(x * 2.9 + phase) * 0.055) * 29 + phase,
      );
      const greatStorm = Math.exp(
        -((x - 0.28) ** 2 * 18 + (y + 0.12) ** 2 * 75 + (z - 0.25) ** 2 * 22),
      );
      pattern = 0.5 + bands * 0.5;
      elevation = bands * 0.46 + noise * 0.12 + greatStorm * 0.25;
      break;
    }
    case "crystal": {
      const facets =
        Math.sin((x + y) * 16 + phase) *
        Math.sin((y + z) * 17 - phase * 0.8) *
        Math.sin((z - x) * 15 + phase * 0.5);
      pattern = 0.5 + facets * 0.5;
      elevation = noise * 0.55 + Math.abs(facets) * 0.22;
      break;
    }
  }

  return {
    elevation: Math.max(-1, Math.min(1, elevation)),
    pattern: clamp01(pattern),
  };
}

/** Palette lookup in sRGB bytes, shared by both renderers. */
export function landingOrbSurfaceColor(
  theme: LandingOrbTheme,
  elevation: number,
  pattern: number,
): LandingOrbColor {
  const stops = theme.palette;
  let lower = stops[0];
  let upper = stops[1];
  for (let index = 1; index < stops.length; index++) {
    if (elevation <= stops[index][0]) {
      lower = stops[index - 1];
      upper = stops[index];
      break;
    }
    lower = stops[index - 1];
    upper = stops[index];
  }
  const blend = clamp01((elevation - lower[0]) / (upper[0] - lower[0]));
  const motifMix = clamp01(pattern * theme.patternStrength);
  return [0, 1, 2].map((channel) => {
    const base =
      lower[1][channel] + (upper[1][channel] - lower[1][channel]) * blend;
    return Math.round(base + (theme.accent[channel] - base) * motifMix);
  }) as unknown as LandingOrbColor;
}
