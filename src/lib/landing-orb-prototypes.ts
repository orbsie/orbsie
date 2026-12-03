import {
  orbDomainWarp,
  orbFbm,
  orbNoise,
  orbRidged,
  orbSurfaceGrain,
} from "./landing-orb-noise";
import { sampleLandingOrbSurface } from "./landing-orb-themes";
import { mixOrbColor, orbRamp, type OrbTerrain } from "./landing-orb-art-types";

const fernIslands = [
  [0.32, 0.47, 0.29, 0.27],
  [-0.45, 0.21, 0.31, 0.16],
  [0.12, -0.41, 0.52, 0.17],
  [0.7, 0.1, 0.13, 0.23],
  [-0.07, 0.76, 0.26, 0.13],
  [-0.57, -0.53, 0.19, 0.12],
] as const;

const fern: OrbTerrain = {
  sky: ["#91b9ce", "#c4e5df", "#fbefcf"],
  fill: "#d3fee4",
  roughness: 0.76,
  clouds: {
    color: "#ffffff",
    opacity: 0.32,
    speed: 0.012,
    scale: 1.032,
    style: "wisps",
  },
  surface(x, y, z, theme) {
    const old = sampleLandingOrbSurface(theme, x, y, z);
    let distance = 3;
    if (z > 0)
      for (const [cx, cy, w, h] of fernIslands)
        distance = Math.min(distance, Math.hypot((x - cx) / w, (y - cy) / h));
    const shore = (orbNoise(x, y, z, 22, theme.seed + 30) - 0.5) * 0.2;
    const land = Math.max(1 - distance + shore, old.elevation - 0.5);

    const [wx, wy, wz] = orbDomainWarp(x, y, z, 6.5, 0.11, theme.seed + 11);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const vegetation = orbFbm(wx, wy, wz, 14, theme.seed + 90, 3);
    const ridge = orbRidged(wx, wy, wz, 10, theme.seed + 131, 3);
    const waterRipples = orbFbm(x, y, z, 36, theme.seed + 173, 2);

    const shallows = orbRamp(land + (vegetation - 0.5) * 0.17, -0.58, -0.06);
    const deepSea = mixOrbColor([16, 66, 114], [32, 118, 158], waterRipples);
    const sea = mixOrbColor(deepSea, [92, 206, 184], shallows);

    const foamMask =
      orbRamp(land, -0.105, -0.055) *
      (1 - orbRamp(land, -0.02, 0.03)) *
      orbRamp(waterRipples * 0.65 + grain * 0.35, 0.42, 0.74);
    const seaWithFoam = mixOrbColor(sea, [236, 250, 246], foamMask * 0.68);

    const wetSand = mixOrbColor([164, 150, 104], [218, 202, 142], grain);
    const drySand = mixOrbColor([212, 198, 138], [248, 232, 174], grain);
    const sand = mixOrbColor(wetSand, drySand, orbRamp(land, -0.04, 0.045));
    const coast = mixOrbColor(seaWithFoam, sand, orbRamp(land, -0.078, 0.028));

    const greenery = orbRamp(land, 0.012, 0.11);
    const lushTurf = mixOrbColor(
      [34, 92, 56],
      [168, 206, 98],
      orbRamp(vegetation * 0.6 + land * 0.36 + grain * 0.28, 0.16, 0.88),
    );
    const cliffRock = mixOrbColor([112, 108, 98], [164, 154, 136], grain);
    const rockyExposure =
      orbRamp(ridge, 0.62, 0.88) * orbRamp(land, 0.16, 0.56) * 0.58;
    const highland = mixOrbColor(lushTurf, cliffRock, rockyExposure);

    const wetness = 1 - orbRamp(land, -0.05, 0.06);
    const roughness =
      0.16 * wetness +
      (0.84 + grain * 0.1 - rockyExposure * 0.06) * (1 - wetness);
    const ao =
      0.74 +
      0.26 *
        Math.min(
          1,
          orbRamp(land, -0.65, 0.18) * 0.65 +
            (0.42 + ridge * 0.38 + vegetation * 0.2) * 0.35,
        );

    return {
      // Preserve authored island radius profile for bridge & cottage footings.
      radius:
        1 +
        0.043 * orbRamp(land, -0.075, 0.16) +
        0.032 * orbRamp(land, 0.28, 0.86),
      color: mixOrbColor(coast, highland, greenery),
      bump:
        0.24 +
        waterRipples * 0.045 * wetness +
        (grain * 0.26 + ridge * 0.24 + vegetation * 0.13) * greenery,
      roughness,
      metalness: 0.02,
      ao,
    };
  },
};

const circuitry: OrbTerrain = {
  sky: ["#9db5d5", "#d2e4ed", "#fff2d8"],
  fill: "#b5fbf8",
  roughness: 0.44,
  metalness: 0.42,
  hasEmissive: true,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const [wx, wy, wz] = orbDomainWarp(x, y, z, 5.5, 0.06, theme.seed + 19);
    const ceramic = orbFbm(wx, wy, wz, 10.5, theme.seed + 42, 3);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const busLines = orbRidged(x, y, z, 14, theme.seed + 83, 3);
    const microTrace = orbRidged(wx, wy, wz, 28, theme.seed + 127, 2);
    const exposed = orbRamp(orbNoise(x, y, z, 30, theme.seed + 67), 0.64, 0.85);
    const glowingTrace =
      orbRamp(busLines, 0.78, 0.94) * orbRamp(ceramic + sample.elevation * 0.3, 0.32, 0.75);
    const copperPad =
      orbRamp(microTrace, 0.72, 0.9) * (1 - glowingTrace) * 0.48;

    const anodized = mixOrbColor(
      [24, 58, 92],
      [88, 168, 162],
      orbRamp(ceramic + sample.elevation * 0.52, 0.12, 0.95),
    );
    const brushed = mixOrbColor(anodized, [188, 212, 198], exposed * 0.26);
    const metallic = mixOrbColor(brushed, [196, 152, 96], copperPad);
    const grooved = mixOrbColor(
      metallic,
      [18, 40, 68],
      orbRamp(grain, 0.28, 0.72) * 0.22 + (1 - busLines) * 0.14,
    );
    const finalColor = mixOrbColor(grooved, [120, 255, 232], glowingTrace * 0.72);

    return {
      radius: 1 + 0.023 * (ceramic - 0.5) + 0.033 * sample.elevation,
      color: finalColor,
      bump:
        0.36 +
        grain * 0.14 +
        exposed * 0.06 +
        busLines * 0.18 +
        microTrace * 0.08,
      roughness:
        0.24 +
        (1 - exposed) * 0.18 +
        grain * 0.1 -
        copperPad * 0.08 -
        glowingTrace * 0.1,
      metalness: 0.36 + exposed * 0.28 + copperPad * 0.22 - glowingTrace * 0.2,
      ao: 0.72 + 0.28 * orbRamp(busLines * 0.6 + ceramic * 0.4, 0.15, 0.82),
      emissive: [
        glowingTrace * 44,
        glowingTrace * 228,
        glowingTrace * 212,
      ],
    };
  },
};

const geodeCenter = [0.29, 0.4] as const;
const geode: OrbTerrain = {
  sky: ["#a4b0dc", "#dedff2", "#f9e9db"],
  fill: "#d8bcfa",
  roughness: 0.73,
  hasEmissive: true,
  surface(x, y, z, theme) {
    const j = sampleLandingOrbSurface(theme, x, y, z);
    const [wx, wy, wz] = orbDomainWarp(x, y, z, 7.5, 0.08, theme.seed + 29);
    const shelf = orbFbm(wx, wy, wz, 13, theme.seed + 49, 3);
    const dist =
      Math.hypot((x - geodeCenter[0]) / 0.46, (y - geodeCenter[1]) / 0.37) /
      (0.89 + 0.22 * shelf);
    const opening = z > 0 ? 1 - orbRamp(dist, 0.76, 1.06) : 0;
    const rim = z > 0 ? 1 - orbRamp(Math.abs(dist - 1), 0.035, 0.17) : 0;
    const agateBand =
      z > 0
        ? Math.sin(dist * 34 + shelf * 5.2) * 0.5 + 0.5
        : 0;
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const facets = orbRidged(wx, wy, wz, 22, theme.seed + 41, 3);
    const crags = orbRidged(x, y, z, 11, theme.seed + 87, 3);

    const stone = mixOrbColor(
      [104, 96, 128],
      [218, 194, 178],
      orbRamp(j.elevation * 0.38 + shelf * 0.46 + crags * 0.32 + grain * 0.25, 0.15, 0.88),
    );
    const rimColor = mixOrbColor([236, 218, 240], [180, 152, 206], agateBand);
    const luster = orbRamp(facets * 0.64 + grain * 0.36, 0.54, 0.84);
    const crystal = mixOrbColor(
      [68, 40, 126],
      [194, 140, 232],
      orbRamp(facets * 0.72 + shelf * 0.34, 0.2, 0.96),
    );
    const mineral = mixOrbColor(crystal, [224, 240, 255], luster * 0.58);
    const coreGlow = opening * orbRamp(1 - dist, 0.2, 0.85) * (0.45 + luster * 0.55);

    return {
      radius: 1 - opening * 0.101 + rim * 0.035 + j.elevation * 0.028,
      color: mixOrbColor(
        mixOrbColor(stone, rimColor, rim * 0.54),
        mineral,
        opening,
      ),
      bump:
        0.22 +
        (grain * 0.24 + crags * 0.22) * (1 - opening) +
        (facets * 0.34 + luster * 0.16) * opening +
        rim * agateBand * 0.12,
      roughness:
        (0.86 + grain * 0.08) * (1 - opening) * (1 - rim * 0.45) +
        (0.14 + (1 - luster) * 0.18) * opening +
        0.42 * rim * (1 - opening),
      metalness: 0.02 + opening * (0.12 + luster * 0.14),
      ao:
        (0.76 + 0.24 * crags) * (1 - opening) +
        (0.55 + 0.45 * orbRamp(dist, 0.18, 0.86)) * opening,
      emissive: [
        coreGlow * 76,
        coreGlow * 42,
        coreGlow * 138,
      ],
    };
  },
};

export const ORB_PROTOTYPES = {
  "fern-archipelago": fern,
  "neon-circuitry": circuitry,
  "crystal-geode": geode,
} as const;
