import {
  orbDomainWarp,
  orbFbm,
  orbNoise,
  orbRidged,
  orbSurfaceGrain,
} from "./landing-orb-noise";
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
  hasEmissive: true,
  clouds: {
    color: "#d4fff9",
    opacity: 0.24,
    speed: 0.015,
    scale: 1.03,
    style: "mist",
  },
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const [wx, wy, wz] = orbDomainWarp(x, y, z, 5.2, 0.16, theme.seed + 13);
    const colonies = orbFbm(wx, wy, wz, 16, theme.seed + 5, 3);
    const currents = orbRidged(wx, wy, wz, 9, theme.seed + 77, 3);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const reef = Math.max(
      glow(x, y, 0.34, 0.44, 0.29, 0.23),
      glow(x, y, -0.48, 0.27, 0.22, 0.17) * 0.76,
      glow(x, y, 0.62, -0.15, 0.19, 0.19) * 0.68,
    );
    const depth = mixOrbColor(
      [6, 26, 68],
      [22, 134, 162],
      orbRamp(sample.pattern * 0.65 + currents * 0.35 + (colonies - 0.5) * 0.25, 0.14, 0.94),
    );
    const coral = mixOrbColor(
      [26, 138, 144],
      [204, 214, 158],
      orbRamp(colonies * 0.72 + grain * 0.34, 0.24, 0.94),
    );
    const warmPolyps = mixOrbColor(coral, [218, 134, 118], orbRamp(grain, 0.62, 0.88) * 0.45);
    const shelf = orbRamp(reef + (colonies - 0.5) * 0.23, 0.13, 0.72);
    const bioGlow =
      orbRamp(currents * 0.6 + grain * 0.4, 0.72, 0.92) * (0.45 + shelf * 0.55);

    return {
      radius: 0.985 + reef * 0.052 + sample.elevation * 0.031,
      color: mixOrbColor(
        mixOrbColor(depth, warmPolyps, shelf * 0.92),
        [152, 252, 232],
        bioGlow * 0.55,
      ),
      bump: 0.2 + grain * 0.22 + (colonies * 0.24 + currents * 0.14) * shelf,
      roughness: 0.16 + shelf * 0.44 + grain * 0.08 * shelf,
      metalness: 0.04,
      ao: 0.68 + 0.32 * orbRamp(reef * 0.7 + currents * 0.3, 0.04, 0.78),
      emissive: [bioGlow * 28, bioGlow * 176, bioGlow * 168],
    };
  },
};

const iceFractures: OrbTerrain = {
  sky: ["#9ce0f3", "#d1f5fa", "#fff8e8"],
  fill: "#bdeaf1",
  roughness: 0.36,
  clouds: {
    color: "#eefbff",
    opacity: 0.24,
    speed: 0.011,
    scale: 1.03,
    style: "mist",
  },
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const [wx, wy, wz] = orbDomainWarp(x, y, z, 6.4, 0.1, theme.seed + 17);
    const iceMass = orbFbm(wx, wy, wz, 10, theme.seed + 23, 3);
    const fracture = orbRidged(wx, wy, wz, 12, theme.seed + 61, 3);
    const snow = orbFbm(x, y, z, 24, theme.seed + 43, 3);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const crevasse = orbRamp(fracture, 0.74, 0.94);
    const deposits =
      orbRamp(iceMass * 0.54 + snow * 0.34 + sample.pattern * 0.28, 0.26, 0.84) *
      (1 - crevasse * 0.85);
    const deepGlacier = mixOrbColor([34, 96, 148], [86, 168, 206], iceMass);
    const glaze = mixOrbColor(
      deepGlacier,
      [182, 232, 242],
      orbRamp(iceMass * 0.58 + sample.pattern * 0.48, 0.2, 0.92),
    );
    const frost = mixOrbColor(
      [208, 236, 246],
      [250, 255, 255],
      orbRamp(grain * 0.65 + snow * 0.4, 0.16, 0.88),
    );
    const baseColor = mixOrbColor(glaze, frost, deposits);

    return {
      radius:
        1 +
        (iceMass - 0.5) * 0.068 +
        sample.elevation * 0.045 -
        crevasse * 0.016,
      color: mixOrbColor(baseColor, [36, 104, 152], crevasse * 0.65),
      bump:
        0.22 +
        grain * (0.12 + deposits * 0.16) +
        snow * deposits * 0.18 -
        crevasse * 0.2,
      roughness: 0.14 + deposits * 0.74 + grain * 0.06 * deposits,
      metalness: 0.04 * (1 - deposits),
      ao: 0.64 + 0.36 * (1 - crevasse * 0.72),
    };
  },
};

const desertCanyons: OrbTerrain = {
  sky: ["#ffd19a", "#ffdfa9", "#fff0ca"],
  fill: "#e2ae78",
  roughness: 0.87,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const [wx, wy, wz] = orbDomainWarp(x, y, z, 5.8, 0.12, theme.seed + 31);
    const sandstone = orbFbm(wx, wy, wz, 11, theme.seed + 22, 3);
    const canyonRidge = orbRidged(wx, wy, wz, 10, theme.seed + 55, 3);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const scree = orbFbm(x, y, z, 30, theme.seed + 9, 2);
    const altitude = sample.elevation + (sandstone - 0.5) * 0.34;
    // Sedimentary horizontal banding along elevation strata
    const strata = Math.sin(altitude * 22 + sandstone * 4.5) * 0.5 + 0.5;
    const mesas = orbRamp(altitude, -0.29, 0.53);
    const rock = mixOrbColor(
      [136, 58, 44],
      [242, 182, 112],
      orbRamp(mesas * 0.75 + strata * 0.25, 0.08, 0.94),
    );
    const dust = mixOrbColor([188, 106, 64], [255, 224, 166], grain);
    const deposits = orbRamp(scree * 0.55 + sandstone * 0.45, 0.27, 0.86);
    const pool = z > 0 ? glow(x, y, -0.36, 0.06, 0.16, 0.12) : 0;
    const water = orbRamp(pool + (sandstone - 0.5) * 0.16, 0.59, 0.91);
    const oasisBank =
      orbRamp(pool + (sandstone - 0.5) * 0.14, 0.44, 0.62) * (1 - water);
    const terrainColor = mixOrbColor(
      mixOrbColor(rock, dust, deposits * 0.58),
      [96, 134, 72],
      oasisBank * 0.55,
    );

    return {
      radius: 1 + altitude * 0.053 + mesas * 0.022 - water * 0.01,
      color: mixOrbColor(terrainColor, [62, 166, 156], water * 0.9),
      bump:
        0.18 +
        (grain * 0.26 + scree * 0.16 + canyonRidge * 0.22 + strata * 0.08) *
          (1 - water * 0.85),
      roughness: 0.14 * water + (0.86 + grain * 0.09) * (1 - water),
      metalness: 0.02,
      ao:
        0.68 +
        0.32 *
          orbRamp(mesas * 0.65 + canyonRidge * 0.35, 0.05, 0.88),
    };
  },
};

const moltenCracks: OrbTerrain = {
  sky: ["#ffc2a0", "#ffd4ac", "#fff0d4"],
  fill: "#e5733d",
  roughness: 0.94,
  hasEmissive: true,
  clouds: {
    color: "#ff9a52",
    opacity: 0.26,
    speed: 0.018,
    scale: 1.034,
    style: "embers",
  },
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const [wx, wy, wz] = orbDomainWarp(x, y, z, 6.2, 0.14, theme.seed + 23);
    const slag = orbFbm(wx, wy, wz, 14, theme.seed + 7, 3);
    const fissures = orbRidged(wx, wy, wz, 11, theme.seed + 91, 3);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const warmth = glow(x, y, 0.2, 0.28, 0.42, 0.33);
    const crust = mixOrbColor(
      [36, 24, 32],
      [138, 68, 48],
      orbRamp(slag * 0.78 + sample.elevation * 0.3 + grain * 0.25, 0.22, 0.9),
    );
    const magmaVeins = orbRamp(
      fissures * 0.72 + warmth * 0.26 + grain * 0.18,
      0.66,
      0.92,
    );
    const hotCore = orbRamp(magmaVeins, 0.55, 0.98);
    const cinders = mixOrbColor(crust, [186, 82, 46], warmth * 0.38);
    const lavaColor = mixOrbColor([240, 82, 18], [255, 214, 96], hotCore);
    const obsidian = orbRamp(slag, 0.62, 0.86) * (1 - magmaVeins);

    return {
      radius:
        1 +
        sample.elevation * 0.051 +
        (slag - 0.5) * 0.038 +
        warmth * 0.024 -
        magmaVeins * 0.012,
      color: mixOrbColor(cinders, lavaColor, magmaVeins * 0.92),
      bump: 0.18 + grain * 0.32 + slag * 0.16 - magmaVeins * 0.16,
      roughness:
        (0.92 - obsidian * 0.52) * (1 - magmaVeins) + 0.24 * magmaVeins,
      metalness: 0.06 * obsidian,
      ao: 0.66 + 0.34 * (1 - magmaVeins * 0.45) * (0.4 + slag * 0.6),
      emissive: [
        magmaVeins * 255,
        magmaVeins * (68 + hotCore * 116),
        magmaVeins * (10 + hotCore * 42),
      ],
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
  roughness: 0.88,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const rock = orbFbm(x, y, z, 16, theme.seed + 63, 3);
    const microPits = orbRidged(x, y, z, 32, theme.seed + 109, 2);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    let bowl = 0;
    let rim = 0;
    if (z > 0) {
      for (const [cx, cy, rx, ry] of moonCraterSites) {
        const distance =
          Math.hypot((x - cx) / rx, (y - cy) / ry) + (rock - 0.5) * 0.12;
        bowl = Math.max(bowl, 1 - orbRamp(distance, 0.43, 0.98));
        rim = Math.max(rim, 1 - orbRamp(Math.abs(distance - 1), 0.038, 0.26));
      }
    }
    const mare = orbRamp(sample.elevation, -0.6, 0.15);
    const dust = mixOrbColor(
      [76, 82, 100],
      [218, 212, 194],
      orbRamp(mare * 0.52 + rock * 0.48 + grain * 0.32, 0.14, 0.86),
    );
    const ejecta = mixOrbColor(
      dust,
      [234, 226, 208],
      rim * (0.18 + rock * 0.32),
    );
    return {
      radius: 1 + sample.elevation * 0.029 - bowl * 0.067 + rim * 0.03,
      color: mixOrbColor(ejecta, [64, 70, 88], bowl * 0.68),
      bump:
        0.2 + rock * 0.14 + grain * 0.3 + microPits * 0.14 + rim * 0.1 - bowl * 0.06,
      roughness: 0.86 + grain * 0.1 - (1 - mare) * 0.08,
      metalness: 0.03,
      ao: 0.64 + 0.36 * (1 - bowl * 0.65) * (0.7 + rim * 0.3),
    };
  },
};

const candyStrata: OrbTerrain = {
  sky: ["#ffc4e2", "#ffe0db", "#fff3ce"],
  fill: "#f3bed7",
  roughness: 0.48,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const [wx, wy, wz] = orbDomainWarp(x, y, z, 4.6, 0.18, theme.seed + 41);
    const swirls = orbFbm(wx, wy, wz, 6.2, theme.seed + 3, 3);
    const frosting = orbFbm(x, y, z, 18, theme.seed + 14, 3);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const ribbon = Math.sin(swirls * 14 + sample.elevation * 6) * 0.5 + 0.5;
    const candy = mixOrbColor(
      [188, 58, 128],
      [252, 164, 158],
      orbRamp(swirls * 0.72 + ribbon * 0.28 + sample.elevation * 0.3, 0.14, 0.91),
    );
    const icing = mixOrbColor([242, 162, 198], [255, 236, 202], frosting);
    const toppings = orbRamp(swirls * 0.49 + frosting * 0.51, 0.42, 0.81);
    const sugar = orbRamp(grain, 0.62, 0.84);
    return {
      radius:
        1 +
        (swirls - 0.5) * 0.095 +
        sample.elevation * 0.025 +
        toppings * 0.014,
      color: mixOrbColor(
        mixOrbColor(candy, icing, toppings * 0.86),
        [255, 252, 232],
        sugar * 0.42,
      ),
      bump: 0.19 + grain * 0.26 + frosting * 0.16 + ribbon * 0.08,
      roughness: 0.22 * (1 - toppings) + 0.74 * toppings - sugar * 0.12,
      metalness: 0.03 + sugar * 0.06,
      ao: 0.78 + 0.22 * orbRamp(swirls + toppings * 0.35, 0.15, 0.85),
    };
  },
};

const ringedGasGiant: OrbTerrain = {
  sky: ["#e4b8f4", "#f4d9ee", "#fff1d7"],
  fill: "#d998c8",
  roughness: 0.52,
  clouds: {
    color: "#ffeedb",
    opacity: 0.26,
    speed: 0.022,
    scale: 1.028,
    style: "bands",
  },
  surface(x, y, z, theme) {
    const [wx, wy, wz] = orbDomainWarp(
      x * 0.8,
      y * 1.4,
      z * 0.8,
      4.5,
      0.16,
      theme.seed + 27,
    );
    const latBand = Math.sin(wy * 11.5 + orbNoise(wx, wy, wz, 6, theme.seed) * 2.4) * 0.5 + 0.5;
    const clouds = orbFbm(wx * 0.7, wy * 1.25, wz * 0.8, 5.4, theme.seed, 3);
    const cloudsFine = orbFbm(wx, wy * 1.4, wz, 18, theme.seed + 8, 3);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const storm = z > 0 ? glow(x, y, 0.39, 0.1, 0.26, 0.18) : 0;
    const depth = mixOrbColor(
      [98, 62, 138],
      [234, 146, 144],
      orbRamp(clouds * 0.62 + latBand * 0.38 + (cloudsFine - 0.5) * 0.2, 0.18, 0.86),
    );
    const peach = mixOrbColor([194, 142, 190], [255, 229, 190], cloudsFine);
    const stormCore = mixOrbColor(peach, [255, 178, 128], storm * 0.65);
    const vapor = orbRamp(cloudsFine * 0.62 + latBand * 0.38, 0.34, 0.9);
    return {
      radius: 1 + (clouds - 0.5) * 0.027 + storm * 0.012,
      color: mixOrbColor(
        depth,
        stormCore,
        vapor * (0.48 + storm * 0.36) + grain * 0.06,
      ),
      bump: 0.36 + cloudsFine * 0.12 + latBand * 0.06 + grain * 0.08,
      roughness: 0.52 + (1 - vapor) * 0.18,
      metalness: 0.02,
      ao: 0.82 + 0.18 * orbRamp(latBand * 0.6 + clouds * 0.4, 0.1, 0.9),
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
