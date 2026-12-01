import { orbNoise, orbSurfaceGrain } from "./landing-orb-noise";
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
  surface(x, y, z, theme) {
    const old = sampleLandingOrbSurface(theme, x, y, z);
    let distance = 3;
    if (z > 0)
      for (const [cx, cy, w, h] of fernIslands)
        distance = Math.min(distance, Math.hypot((x - cx) / w, (y - cy) / h));
    const shore = (orbNoise(x, y, z, 22, theme.seed + 30) - 0.5) * 0.2;
    const land = Math.max(1 - distance + shore, old.elevation - 0.5);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const vegetation = orbNoise(x, y, z, 28, theme.seed + 90);
    const shallows = orbRamp(land + (vegetation - 0.5) * 0.17, -0.56, -0.075);
    const sea = mixOrbColor([30, 102, 151], [102, 206, 176], shallows);
    const sand = mixOrbColor([197, 186, 123], [249, 229, 164], grain);
    const coast = mixOrbColor(sea, sand, orbRamp(land, -0.08, 0.028));
    const turf = mixOrbColor(
      [45, 107, 64],
      [179, 210, 105],
      orbRamp(vegetation * 0.64 + land * 0.42 + grain * 0.29, 0.13, 0.89),
    );
    const greenery = orbRamp(land, 0.012, 0.105);
    return {
      radius:
        1 +
        0.043 * orbRamp(land, -0.075, 0.16) +
        0.032 * orbRamp(land, 0.28, 0.86),
      color: mixOrbColor(coast, turf, greenery),
      bump:
        0.29 + grain * (0.055 + greenery * 0.27) + vegetation * greenery * 0.14,
    };
  },
};

const circuitry: OrbTerrain = {
  sky: ["#9db5d5", "#d2e4ed", "#fff2d8"],
  fill: "#b5fbf8",
  roughness: 0.52,
  metalness: 0.12,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const ceramic = orbNoise(x, y, z, 10.5, theme.seed + 42);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const exposed = orbRamp(orbNoise(x, y, z, 30, theme.seed + 67), 0.64, 0.85);
    const anodized = mixOrbColor(
      [33, 72, 104],
      [101, 178, 166],
      orbRamp(ceramic + sample.elevation * 0.55, 0.1, 0.97),
    );
    const glaze = mixOrbColor(anodized, [185, 209, 188], exposed * 0.21);
    return {
      radius: 1 + 0.023 * (ceramic - 0.5) + 0.033 * sample.elevation,
      color: mixOrbColor(glaze, [28, 53, 84], orbRamp(grain, 0.28, 0.7) * 0.23),
      bump: 0.4 + grain * 0.14 + exposed * 0.035,
    };
  },
};

const geodeCenter = [0.29, 0.4] as const;
const geode: OrbTerrain = {
  sky: ["#a4b0dc", "#dedff2", "#f9e9db"],
  fill: "#d8bcfa",
  roughness: 0.73,
  surface(x, y, z, theme) {
    const j = sampleLandingOrbSurface(theme, x, y, z);
    const shelf = orbNoise(x, y, z, 13, theme.seed + 49);
    const dist =
      Math.hypot((x - geodeCenter[0]) / 0.46, (y - geodeCenter[1]) / 0.37) /
      (0.89 + 0.22 * shelf);
    const opening = z > 0 ? 1 - orbRamp(dist, 0.76, 1.06) : 0;
    const rim = z > 0 ? 1 - orbRamp(Math.abs(dist - 1), 0.035, 0.16) : 0;
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const chips = orbNoise(x, y, z, 32, theme.seed + 41);
    const stone = mixOrbColor(
      [119, 111, 142],
      [224, 200, 184],
      orbRamp(j.elevation * 0.42 + shelf * 0.53 + grain * 0.43, 0.14, 0.88),
    );
    const luster = orbRamp(grain * 0.58 + chips * 0.42, 0.57, 0.81);
    const crystal = mixOrbColor(
      [79, 53, 135],
      [185, 137, 216],
      orbRamp(chips + shelf * 0.36, 0.23, 1.05),
    );
    const mineral = mixOrbColor(crystal, [204, 230, 248], luster * 0.52);
    return {
      radius: 1 - opening * 0.101 + rim * 0.035 + j.elevation * 0.028,
      color: mixOrbColor(
        mixOrbColor(stone, [232, 205, 230], rim * 0.37),
        mineral,
        opening,
      ),
      bump: 0.25 + grain * 0.25 + chips * 0.08 + luster * opening * 0.18,
    };
  },
};

export const ORB_PROTOTYPES = {
  "fern-archipelago": fern,
  "neon-circuitry": circuitry,
  "crystal-geode": geode,
} as const;
