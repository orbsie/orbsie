import {
  orbDomainWarp,
  orbFbm,
  orbRidged,
  orbSurfaceGrain,
} from "./landing-orb-noise";
import { sampleLandingOrbSurface } from "./landing-orb-themes";
import { mixOrbColor, orbRamp, type OrbTerrain } from "./landing-orb-art-types";

import {
  candyBoard,
  desertBoard,
  gasBoard,
  iceBoard,
  lunarBoard,
  moltenBoard,
  orbBoardWeight,
  orbEllipseDistance,
  orbStroke,
  reefBoard,
} from "./landing-orb-composition";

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
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const colonies = orbFbm(x, y, z, 16, theme.seed + 5, 3);
    const front = orbBoardWeight(z);
    const shelfDist = Math.min(
      orbEllipseDistance(x, y, reefBoard.shelves[0]),
      orbEllipseDistance(x, y, reefBoard.shelves[1]),
    );
    const shelf = front * (1 - orbRamp(shelfDist, 0.53, 1.12));
    const shelfFace =
      front *
      orbRamp(shelfDist, 0.39, 0.62) *
      (1 - orbRamp(shelfDist, 0.91, 1.15));
    const trench = front * orbStroke(x, y, reefBoard.trench, 0.032, 0.157);
    const current = Math.sin(
      (x - y * 0.46) * 20 + Math.sin(y * 6 + z * 2) * 0.88,
    );
    const shafts = orbRamp(current, 0.37, 0.94) * (1 - trench * 0.78);
    const water = mixOrbColor(
      [12, 39, 76],
      [43, 105, 135],
      sample.pattern * 0.76 + shafts * 0.38,
    );
    const coral = mixOrbColor(
      [32, 79, 83],
      [138, 132, 109],
      colonies * 0.77 + grain * 0.28,
    );
    const edgeCoral = mixOrbColor(
      coral,
      [206, 127, 115],
      orbRamp(colonies, 0.48, 0.76) * shelfFace,
    );
    const glow =
      shelf *
      orbRamp(grain * 0.58 + colonies * 0.42, 0.68, 0.89) *
      (1 - trench);
    return {
      radius: 0.997 + shelf * 0.061 + sample.elevation * 0.019 - trench * 0.052,
      color: mixOrbColor(
        mixOrbColor(water, edgeCoral, shelf * 0.91 + shelfFace * 0.19),
        [9, 24, 52],
        trench * 0.81,
      ),
      bump: 0.2 + grain * 0.12 + shelf * colonies * 0.3 + shelfFace * 0.09,
      roughness: 0.2 + shelf * 0.42 + shelfFace * 0.1,
      metalness: 0.04,
      ao: 0.9 + shafts * 0.08 - trench * 0.3,
      emissive: [glow * 26, glow * 101, glow * 98],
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
    const ice = orbFbm(wx, wy, wz, 10, theme.seed + 23, 3);
    const snow = orbFbm(x, y, z, 24, theme.seed + 43, 2);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const front = orbBoardWeight(z);
    const crevasse = front * orbStroke(x, y, iceBoard.fracture, 0.016, 0.073);
    const tributary =
      front *
      Math.max(
        orbStroke(x, y, iceBoard.branches[0], 0.008, 0.049),
        orbStroke(x, y, iceBoard.branches[1], 0.008, 0.044),
      );
    const shoulder =
      front * orbStroke(x, y, iceBoard.fracture, 0.054, 0.105) * (1 - crevasse);
    const shelf =
      front *
      (1 - orbRamp(orbEllipseDistance(x, y, iceBoard.shelf), 0.61, 1.12));
    const ridge = front * orbStroke(x, y, iceBoard.crest, 0.022, 0.114);
    const facets = orbRidged(wx, wy, wz, 19, theme.seed + 61, 2);
    const powder = orbRamp(
      snow * 0.48 + ice * 0.42 + sample.pattern * 0.2,
      0.23,
      0.75,
    );
    const snowColor = mixOrbColor(
      [126, 178, 207],
      [236, 249, 252],
      powder * 0.9 + shoulder * 0.31,
    );
    const shelfColor = mixOrbColor([49, 98, 137], [113, 182, 209], facets);
    const ridgeColor = mixOrbColor(
      [76, 150, 193],
      [232, 247, 249],
      orbRamp(facets, 0.58, 0.83),
    );
    const fracture = Math.max(crevasse, tributary * 0.88);
    return {
      radius:
        1 +
        (ice - 0.5) * 0.046 +
        shelf * 0.046 +
        ridge * (0.037 + facets * 0.015) +
        shoulder * 0.016 -
        crevasse * 0.064 -
        tributary * 0.03,
      color: mixOrbColor(
        mixOrbColor(
          mixOrbColor(snowColor, shelfColor, shelf * 0.8),
          ridgeColor,
          ridge * 0.78,
        ),
        [15, 55, 103],
        fracture * 0.92,
      ),
      bump:
        0.19 +
        grain * 0.16 +
        snow * 0.12 +
        ridge * facets * 0.33 -
        fracture * 0.11,
      roughness: 0.57 + powder * 0.27 - fracture * 0.31 - ridge * 0.17,
      metalness: 0.025,
      ao: 0.84 + powder * 0.13 - fracture * 0.29,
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
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const sand = orbFbm(x, y, z, 30, theme.seed + 9, 2);
    const front = orbBoardWeight(z);
    const mesaDist =
      orbEllipseDistance(x, y, desertBoard.mesa) + (sandstone - 0.5) * 0.22;
    const mesa = front * (1 - orbRamp(mesaDist, 0.48, 1.16));
    const canyon = front * orbStroke(x, y, desertBoard.canyon, 0.023, 0.132);
    const canyonBank =
      front * orbStroke(x, y, desertBoard.canyon, 0.104, 0.171);
    const templeSite =
      front *
      (1 -
        orbRamp(
          Math.hypot(x - desertBoard.temple[0], y - desertBoard.temple[1]),
          0.078,
          0.172,
        ));
    const strata = orbRamp(Math.sin((mesa - canyon) * 16), 0.06, 0.69);
    const ledge = Math.max(
      mesa * (1 - mesa) * 3.5,
      canyonBank * (1 - canyon) * 0.92,
    );
    const path = front * orbStroke(x, y, desertBoard.steps, 0.009, 0.025);
    const pool =
      orbEllipseDistance(x, y, desertBoard.pool) + (sandstone - 0.5) * 0.2;
    const water = front * (1 - orbRamp(pool, 0.57, 0.77));
    const oasisBank =
      front * orbRamp(pool, 0.6, 0.8) * (1 - orbRamp(pool, 0.87, 1.17));
    const dune = mixOrbColor(
      [180, 105, 67],
      [244, 199, 132],
      0.24 + sand * 0.48 + sample.pattern * 0.18,
    );
    const band = mixOrbColor([136, 65, 50], [221, 154, 96], strata);
    const rock = mixOrbColor(dune, band, ledge * 0.91);
    const gorge = mixOrbColor(rock, [81, 57, 67], canyon * 0.94);
    const coast = mixOrbColor(gorge, [108, 124, 66], oasisBank * 0.82);
    return {
      radius:
        1 +
        sample.elevation * 0.026 +
        mesa * 0.071 +
        templeSite * 0.026 -
        canyon * 0.064 -
        water * 0.016,
      color: mixOrbColor(
        mixOrbColor(coast, [228, 184, 124], path * 0.57),
        [41, 141, 134],
        water * 0.98,
      ),
      bump:
        0.19 +
        (grain * 0.22 + sand * 0.13 + ledge * strata * 0.22 + path * 0.12) *
          (1 - water * 0.85),
      roughness: 0.14 * water + (0.82 + grain * 0.12) * (1 - water),
      metalness: 0.02,
      ao: 0.91 - canyon * 0.26 + mesa * 0.06,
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
    const front = orbBoardWeight(z);
    const basinDistance =
      orbEllipseDistance(x, y, moltenBoard.caldera) + (slag - 0.5) * 0.2;
    const basin = front * (1 - orbRamp(basinDistance, 0.54, 0.92));
    const lip =
      front *
      (1 - orbRamp(Math.abs(basinDistance - 1), 0.05, 0.23)) *
      (0.51 + 0.49 * orbRamp(x + y, 0.41, 0.76));
    const river = front * orbStroke(x, y, moltenBoard.river, 0.024, 0.081);
    const tributary =
      front *
      Math.max(
        orbStroke(x, y, moltenBoard.forks[0], 0.01, 0.049),
        orbStroke(x, y, moltenBoard.forks[1], 0.01, 0.044),
      );
    const seams = orbRamp(fissures, 0.86, 0.97) * (0.37 - front * 0.29);
    const lava = Math.max(river, tributary * 0.84, basin * 0.74, seams);
    const hotCore = orbRamp(lava * (0.86 + slag * 0.19), 0.48, 0.98);
    const crust = mixOrbColor(
      [30, 24, 33],
      [104, 70, 67],
      slag * 0.72 + grain * 0.24,
    );
    const basalt = mixOrbColor(crust, [29, 27, 37], lip * 0.82);
    const lavaColor = mixOrbColor([184, 45, 21], [255, 187, 60], hotCore);
    return {
      radius:
        1 +
        sample.elevation * 0.026 +
        (slag - 0.5) * 0.025 +
        lip * 0.058 -
        basin * 0.046 -
        river * 0.047 -
        tributary * 0.021,
      color: mixOrbColor(basalt, lavaColor, lava * 0.98),
      bump: 0.19 + grain * 0.23 + slag * 0.15 + lip * 0.16 - lava * 0.13,
      roughness: 0.9 - lava * 0.65 - lip * 0.13,
      metalness: 0.03 + lip * 0.06,
      ao: 0.78 + slag * 0.19 - basin * 0.23,
      emissive: [
        lava * 206,
        lava * (44 + hotCore * 113),
        lava * (10 + hotCore * 26),
      ],
    };
  },
};

const lunarImpact: OrbTerrain = {
  sky: ["#b7c9e8", "#e5e4ee", "#fff1d9"],
  fill: "#b8bac0",
  roughness: 0.88,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const rock = orbFbm(x, y, z, 16, theme.seed + 63, 3);
    const microPits = orbRidged(x, y, z, 32, theme.seed + 109, 2);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const front = orbBoardWeight(z);
    const crater =
      orbEllipseDistance(x, y, lunarBoard.crater) + (rock - 0.5) * 0.07;
    const bowl = front * (1 - orbRamp(crater, 0.43, 0.87));
    const rim = front * (1 - orbRamp(Math.abs(crater - 1), 0.08, 0.35));
    let minor = 0;
    let minorRim = 0;
    if (front > 0) {
      for (const site of lunarBoard.craters) {
        const distance = orbEllipseDistance(x, y, site) + (rock - 0.5) * 0.12;
        minor = Math.max(minor, 1 - orbRamp(distance, 0.42, 0.91));
        minorRim = Math.max(
          minorRim,
          1 - orbRamp(Math.abs(distance - 1), 0.04, 0.23),
        );
      }
    }
    const tracks =
      front *
      Math.max(
        orbStroke(x, y, lunarBoard.tracks[0], 0.004, 0.012),
        orbStroke(x, y, lunarBoard.tracks[1], 0.004, 0.012),
      );
    const ray =
      front *
      (1 - orbRamp(Math.abs(x - 0.28 - (y - 0.18) * 0.61), 0.06, 0.26)) *
      orbRamp(crater, 0.89, 1.36) *
      (1 - orbRamp(crater, 1.57, 2.78)) *
      orbRamp(0.18 - y, -0.08, 0.33);
    const mare = orbRamp(sample.elevation, -0.52, 0.22);
    const dust = mixOrbColor(
      [91, 98, 114],
      [194, 185, 169],
      mare * 0.45 + rock * 0.43 + grain * 0.17,
    );
    const ejecta = mixOrbColor(
      dust,
      [226, 213, 190],
      rim * 0.66 + ray * 0.73 + minorRim * front * 0.34,
    );
    const craterShadow =
      bowl * (0.61 + 0.37 * orbRamp(y, 0.05, 0.3)) + minor * front * 0.35;
    return {
      radius:
        1 +
        sample.elevation * 0.012 -
        bowl * 0.091 +
        rim * 0.047 -
        minor * front * 0.032 +
        minorRim * front * 0.012,
      color: mixOrbColor(
        mixOrbColor(ejecta, [53, 58, 78], craterShadow),
        [106, 105, 114],
        tracks * 0.63,
      ),
      bump:
        0.2 +
        rock * 0.12 +
        grain * 0.23 +
        microPits * 0.1 +
        rim * 0.11 -
        bowl * 0.07,
      roughness: 0.84 + grain * 0.12 - tracks * 0.06,
      metalness: 0.025,
      ao: 0.83 + rim * 0.12 - bowl * 0.35,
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
    const frosting = orbFbm(x, y, z, 18, theme.seed + 14, 2);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const front = orbBoardWeight(z);
    const distance =
      orbEllipseDistance(x, y, candyBoard.ridge) + (swirls - 0.5) * 0.18;
    const ridge = front * (1 - orbRamp(distance, 0.5, 1.06));
    const face =
      front *
      orbRamp(distance, 0.55, 0.72) *
      (1 - orbRamp(distance, 0.95, 1.13));
    const curlingFrosting =
      front * orbStroke(x, y, candyBoard.curl, 0.021, 0.097);
    const jam = front * orbStroke(x, y, candyBoard.jam, 0.012, 0.07);
    const bank =
      front * orbStroke(x, y, candyBoard.jam, 0.056, 0.104) * (1 - jam);
    const seams = orbRamp(Math.sin(distance * 37 + swirls * 3.4), 0.16, 0.79);
    const sponge = mixOrbColor(
      [171, 102, 72],
      [238, 189, 122],
      grain * 0.7 + frosting * 0.28,
    );
    const ganache = mixOrbColor(sponge, [100, 51, 58], seams * 0.91);
    const icing = mixOrbColor(
      [192, 100, 141],
      [249, 198, 202],
      swirls * 0.64 + frosting * 0.36,
    );
    const crest = mixOrbColor(
      [231, 140, 169],
      [255, 229, 207],
      orbRamp(frosting, 0.25, 0.73),
    );
    const strawberry = mixOrbColor(
      [104, 24, 77],
      [185, 53, 100],
      frosting * 0.75 + grain * 0.14,
    );
    return {
      radius:
        1 +
        (swirls - 0.5) * 0.035 +
        sample.elevation * 0.017 +
        ridge * 0.064 +
        curlingFrosting * 0.048 -
        jam * 0.053,
      color: mixOrbColor(
        mixOrbColor(
          mixOrbColor(icing, ganache, face * 0.94),
          crest,
          curlingFrosting * 0.92,
        ),
        strawberry,
        jam * 0.97,
      ),
      bump:
        0.2 +
        grain * 0.14 +
        face * grain * 0.23 +
        frosting * curlingFrosting * 0.19 +
        bank * 0.12,
      roughness: 0.58 + face * 0.26 - jam * 0.36 - curlingFrosting * 0.14,
      metalness: 0.02,
      ao: 0.83 + ridge * 0.15 - jam * 0.25,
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
      0.13,
      theme.seed + 27,
    );
    const clouds = orbFbm(wx * 0.7, wy * 1.25, wz * 0.8, 5.4, theme.seed, 3);
    const fine = orbFbm(wx, wy * 1.4, wz, 18, theme.seed + 8, 2);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const front = orbBoardWeight(z);
    const [cx, cy, width, height] = gasBoard.storm;
    const dx = (x - cx) / width;
    const dy = (y - cy) / height;
    const storm = Math.hypot(dx, dy + dx * 0.27);
    const curl = Math.atan2(dy, dx);
    const eye = front * (1 - orbRamp(storm, 0.23, 0.57));
    const streamline =
      front *
      Math.max(
        1 -
          orbRamp(
            Math.abs(storm - 0.62 - 0.09 * Math.sin(curl * 2)),
            0.038,
            0.119,
          ),
        1 -
          orbRamp(
            Math.abs(storm - 1.03 + 0.12 * Math.cos(curl + 0.5)),
            0.045,
            0.137,
          ),
      );
    const shear = front * (1 - orbRamp(storm, 0.68, 1.64));
    const bands =
      Math.sin(wy * 12.3 + clouds * 1.27 + shear * dx * 1.62) * 0.5 + 0.5;
    const vapor = orbRamp(
      bands * 0.66 + clouds * 0.3 + fine * 0.13,
      0.22,
      0.87,
    );
    const pigment = mixOrbColor([106, 62, 134], [210, 112, 142], clouds);
    const belts = mixOrbColor(
      pigment,
      [253, 211, 180],
      vapor * 0.73 + streamline * 0.31,
    );
    return {
      radius: 1 + (clouds - 0.5) * 0.018 + streamline * 0.007,
      color: mixOrbColor(belts, [147, 65, 118], eye * 0.82),
      bump: 0.3 + fine * 0.09 + bands * 0.1 + grain * 0.06 + streamline * 0.09,
      roughness: 0.51 + (1 - vapor) * 0.18,
      metalness: 0.02,
      ao: 0.84 + 0.16 * orbRamp(bands * 0.6 + clouds * 0.4, 0.1, 0.9),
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
