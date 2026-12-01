import { orbNoise, orbSurfaceGrain } from "./landing-orb-noise";
import { sampleLandingOrbSurface } from "./landing-orb-themes";
import { mixOrbColor, orbRamp, type OrbTerrain } from "./landing-orb-art-types";

function glow(
  x: number,
  y: number,
  cx: number,
  cy: number,
  sx: number,
  sy: number,
) {
  const dx = (x - cx) / sx;
  const dy = (y - cy) / sy;
  return Math.exp(-(dx * dx + dy * dy));
}

const deepSea: OrbTerrain = {
  sky: ["#94d7ed", "#b8f1e6", "#fff0c9"],
  fill: "#79d9cf",
  roughness: 0.58,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const colonies = orbNoise(x, y, z, 23, theme.seed + 5);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const reef = Math.max(
      glow(x, y, 0.34, 0.44, 0.29, 0.23),
      glow(x, y, -0.48, 0.27, 0.22, 0.17) * 0.76,
      glow(x, y, 0.62, -0.15, 0.19, 0.19) * 0.68,
    );
    const depth = mixOrbColor(
      [9, 32, 75],
      [25, 132, 153],
      orbRamp(sample.pattern + (colonies - 0.5) * 0.32, 0.12, 0.96),
    );
    const coral = mixOrbColor(
      [32, 144, 145],
      [191, 212, 163],
      orbRamp(colonies * 0.81 + grain * 0.37, 0.29, 0.97),
    );
    const shelf = orbRamp(reef + (colonies - 0.5) * 0.23, 0.13, 0.72);
    const glowSpots = orbRamp(grain + colonies * 0.18, 0.76, 0.88);
    return {
      radius: 0.985 + reef * 0.052 + sample.elevation * 0.031,
      color: mixOrbColor(
        mixOrbColor(depth, coral, shelf * 0.93),
        [174, 245, 221],
        glowSpots * 0.35,
      ),
      bump: 0.21 + grain * 0.27 + colonies * shelf * 0.22,
    };
  },
};

const iceFractures: OrbTerrain = {
  sky: ["#9ce0f3", "#d1f5fa", "#fff8e8"],
  fill: "#bdeaf1",
  roughness: 0.36,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const iceMass = orbNoise(x, y, z, 12, theme.seed + 23);
    const snow = orbNoise(x, y, z, 31, theme.seed + 43);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const deposits = orbRamp(
      iceMass * 0.56 + snow * 0.34 + sample.pattern * 0.3,
      0.22,
      0.89,
    );
    const glaze = mixOrbColor(
      [68, 137, 177],
      [177, 226, 236],
      orbRamp(iceMass * 0.64 + sample.pattern * 0.56, 0.22, 0.94),
    );
    const frost = mixOrbColor(
      [202, 232, 241],
      [247, 255, 253],
      orbRamp(grain + snow * 0.23, 0.15, 0.9),
    );
    return {
      radius: 1 + (iceMass - 0.5) * 0.068 + sample.elevation * 0.045,
      color: mixOrbColor(glaze, frost, deposits),
      bump: 0.22 + grain * (0.13 + deposits * 0.15) + snow * deposits * 0.17,
    };
  },
};

const desertCanyons: OrbTerrain = {
  sky: ["#ffd19a", "#ffdfa9", "#fff0ca"],
  fill: "#e2ae78",
  roughness: 0.87,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const sandstone = orbNoise(x, y, z, 14, theme.seed + 22);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const scree = orbNoise(x, y, z, 34, theme.seed + 9);
    const altitude = sample.elevation + (sandstone - 0.5) * 0.33;
    const mesas = orbRamp(altitude, -0.29, 0.53);
    const rock = mixOrbColor([149, 72, 54], [245, 190, 120], mesas);
    const dust = mixOrbColor([185, 104, 65], [255, 220, 160], grain);
    const deposits = orbRamp(scree * 0.59 + sandstone * 0.41, 0.27, 0.86);
    const pool = z > 0 ? glow(x, y, -0.36, 0.06, 0.16, 0.12) : 0;
    const water = orbRamp(pool + (sandstone - 0.5) * 0.16, 0.59, 0.91);
    return {
      radius: 1 + altitude * 0.053 + mesas * 0.022 - water * 0.01,
      color: mixOrbColor(
        mixOrbColor(rock, dust, deposits * 0.63),
        [81, 174, 160],
        water * 0.88,
      ),
      bump: 0.18 + (grain * 0.29 + scree * 0.18) * (1 - water * 0.8),
    };
  },
};

const moltenCracks: OrbTerrain = {
  sky: ["#ffc2a0", "#ffd4ac", "#fff0d4"],
  fill: "#e5733d",
  roughness: 0.94,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const slag = orbNoise(x, y, z, 16, theme.seed + 7);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const warmth = glow(x, y, 0.2, 0.28, 0.42, 0.33);
    const crust = mixOrbColor(
      [54, 35, 43],
      [154, 79, 56],
      orbRamp(slag * 0.85 + sample.elevation * 0.29 + grain * 0.27, 0.22, 0.92),
    );
    const ember = orbRamp(
      grain * 0.71 + slag * 0.32 + warmth * 0.19,
      0.72,
      0.95,
    );
    const cinders = mixOrbColor(crust, [192, 90, 52], warmth * 0.36);
    return {
      radius:
        1 + sample.elevation * 0.051 + (slag - 0.5) * 0.038 + warmth * 0.024,
      color: mixOrbColor(cinders, [255, 172, 73], ember * 0.85),
      bump: 0.15 + grain * 0.33 + slag * 0.14 - ember * 0.09,
    };
  },
};

const moonCraterSites = [
  [0.34, 0.45, 0.23, 0.19],
  [-0.36, 0.3, 0.15, 0.12],
  [0.67, -0.18, 0.12, 0.1],
  [-0.13, -0.59, 0.19, 0.15],
  [0.04, 0.78, 0.1, 0.09],
] as const;
const lunarImpact: OrbTerrain = {
  sky: ["#b7c9e8", "#e5e4ee", "#fff1d9"],
  fill: "#b8bac0",
  roughness: 0.82,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const rock = orbNoise(x, y, z, 20, theme.seed + 63);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    let bowl = 0;
    let rim = 0;
    if (z > 0) {
      for (const [cx, cy, rx, ry] of moonCraterSites) {
        const distance =
          Math.hypot((x - cx) / rx, (y - cy) / ry) + (rock - 0.5) * 0.11;
        bowl = Math.max(bowl, 1 - orbRamp(distance, 0.43, 0.98));
        rim = Math.max(rim, 1 - orbRamp(Math.abs(distance - 1), 0.038, 0.26));
      }
    }
    const dust = mixOrbColor(
      [87, 94, 111],
      [218, 210, 190],
      orbRamp(sample.elevation * 0.58 + rock * 0.57 + grain * 0.4, 0.12, 0.85),
    );
    const ejecta = mixOrbColor(
      dust,
      [223, 215, 194],
      rim * (0.14 + rock * 0.28),
    );
    return {
      radius: 1 + sample.elevation * 0.029 - bowl * 0.067 + rim * 0.03,
      color: mixOrbColor(ejecta, [74, 80, 98], bowl * 0.65),
      bump: 0.2 + rock * 0.13 + grain * 0.32 + rim * 0.07,
    };
  },
};

const candyStrata: OrbTerrain = {
  sky: ["#ffc4e2", "#ffe0db", "#fff3ce"],
  fill: "#f3bed7",
  roughness: 0.48,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const swirls = orbNoise(x, y, z, 6.2, theme.seed + 3);
    const frosting = orbNoise(x, y, z, 18, theme.seed + 14);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const candy = mixOrbColor(
      [190, 66, 131],
      [251, 160, 157],
      orbRamp(swirls + sample.elevation * 0.37, 0.14, 0.91),
    );
    const icing = mixOrbColor([238, 158, 192], [255, 233, 199], frosting);
    const toppings = orbRamp(swirls * 0.49 + frosting * 0.51, 0.42, 0.81);
    const sugar = orbRamp(grain, 0.59, 0.79);
    return {
      radius:
        1 +
        (swirls - 0.5) * 0.095 +
        sample.elevation * 0.025 +
        toppings * 0.014,
      color: mixOrbColor(
        mixOrbColor(candy, icing, toppings * 0.86),
        [255, 250, 224],
        sugar * 0.36,
      ),
      bump: 0.19 + grain * 0.28 + frosting * 0.13,
    };
  },
};

const ringedGasGiant: OrbTerrain = {
  sky: ["#e4b8f4", "#f4d9ee", "#fff1d7"],
  fill: "#d998c8",
  roughness: 0.42,
  surface(x, y, z, theme) {
    const clouds = orbNoise(x * 0.73, y * 1.19, z * 0.83, 5.1, theme.seed);
    const cloudsFine = orbNoise(x, y, z, 20, theme.seed + 8);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const storm = z > 0 ? glow(x, y, 0.39, 0.1, 0.28, 0.19) : 0;
    const depth = mixOrbColor(
      [112, 74, 146],
      [234, 149, 148],
      orbRamp(clouds + (cloudsFine - 0.5) * 0.22, 0.21, 0.85),
    );
    const peach = mixOrbColor([189, 141, 188], [255, 227, 187], cloudsFine);
    const vapor = orbRamp(cloudsFine * 0.66 + clouds * 0.34, 0.39, 0.91);
    return {
      radius: 1 + (clouds - 0.5) * 0.027 + storm * 0.012,
      color: mixOrbColor(
        depth,
        peach,
        vapor * (0.46 + storm * 0.33) + grain * 0.075,
      ),
      bump: 0.37 + cloudsFine * 0.1 + grain * 0.095,
    };
  },
};

export const ORB_EXTRA_ART = {
  "deep-sea-currents": deepSea,
  "ice-fractures": iceFractures,
  "desert-canyons": desertCanyons,
  "molten-cracks": moltenCracks,
  "lunar-impact": lunarImpact,
  "candy-strata": candyStrata,
  "ringed-gas-giant": ringedGasGiant,
} satisfies Record<
  | "deep-sea-currents"
  | "ice-fractures"
  | "desert-canyons"
  | "molten-cracks"
  | "lunar-impact"
  | "candy-strata"
  | "ringed-gas-giant",
  OrbTerrain
>;
