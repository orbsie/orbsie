import {
  orbDomainWarp,
  orbFbm,
  orbNoise,
  orbRidged,
  orbSurfaceGrain,
} from "./landing-orb-noise";
import { sampleLandingOrbSurface } from "./landing-orb-themes";
import { mixOrbColor, orbRamp, type OrbTerrain } from "./landing-orb-art-types";

import {
  fernBoard,
  geodeBoard,
  neonBoard,
  orbBoardWeight,
  orbEllipseDistance,
  orbStroke,
} from "./landing-orb-composition";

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
    const front = orbBoardWeight(z);
    let distance = 3;
    if (front > 0)
      for (const island of fernBoard.islands)
        distance = Math.min(distance, orbEllipseDistance(x, y, island));

    const shore = (orbNoise(x, y, z, 22, theme.seed + 30) - 0.5) * 0.13;
    const cut = front * orbStroke(x, y, fernBoard.cut, 0.061, 0.107);
    const authoredLand = 1 - distance + shore;
    const land =
      Math.max((authoredLand + 1) * front - 1, old.elevation - 0.57) -
      0.62 * cut;

    const [wx, wy, wz] = orbDomainWarp(x, y, z, 6.5, 0.11, theme.seed + 11);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const vegetation = orbFbm(wx, wy, wz, 14, theme.seed + 90, 3);
    const ridge = orbRidged(wx, wy, wz, 10, theme.seed + 131, 3);
    const waterRipples = orbFbm(x, y, z, 36, theme.seed + 173, 2);

    const shallows = orbRamp(land + (vegetation - 0.5) * 0.17, -0.58, -0.06);
    const deepSea = mixOrbColor([16, 66, 114], [32, 118, 158], waterRipples);
    const sea = mixOrbColor(
      mixOrbColor(deepSea, [82, 201, 179], shallows),
      [15, 62, 83],
      0.9 * cut,
    );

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
    const ledge = orbRamp(land, 0.068, 0.12) * (1 - orbRamp(land, 0.15, 0.2));
    const path =
      front * orbStroke(x, y, fernBoard.path, 0.01, 0.023) * greenery;
    const falls = front * orbStroke(x, y, fernBoard.falls, 0.01, 0.024);
    const pool =
      front *
      (1 - orbRamp(orbEllipseDistance(x, y, fernBoard.pool), 0.45, 1.1));
    const highland = mixOrbColor(
      mixOrbColor(lushTurf, cliffRock, rockyExposure),
      [206, 192, 150],
      ledge * 0.84 + path * 0.79,
    );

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

    // Broad, level shelves support the two exposed ends and the cottage.
    const bankDistance = Math.min(
      orbEllipseDistance(x, y, fernBoard.bridgeBanks[0]),
      orbEllipseDistance(x, y, fernBoard.bridgeBanks[1]),
    );
    const bank = front * (1 - orbRamp(bankDistance, 0.68, 1.14));
    const cottageShelf =
      front *
      (1 -
        orbRamp(
          Math.hypot(x - fernBoard.cottage[0], y - fernBoard.cottage[1]),
          0.102,
          0.166,
        ));
    const terraced =
      1 +
      0.046 * orbRamp(land, -0.048, 0.13) +
      0.027 * orbRamp(land, 0.19, 0.4) -
      falls * 0.007;
    const supportedBank = terraced + (1.058 - terraced) * bank;

    return {
      radius: supportedBank + (1.073 - supportedBank) * cottageShelf,
      color: mixOrbColor(
        mixOrbColor(coast, highland, greenery),
        [186, 239, 229],
        falls * (0.65 + waterRipples * 0.26) + pool * 0.64,
      ),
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
    const [wx, wy, wz] = orbDomainWarp(x, y, z, 5.5, 0.06, theme.seed + 19);
    const ceramic = orbFbm(wx, wy, wz, 10.5, theme.seed + 42, 3);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const engraving = orbRidged(wx, wy, wz, 28, theme.seed + 127, 2);
    const front = orbBoardWeight(z);

    let trace = 0;
    let copper = 0;
    if (front > 0) {
      for (const path of neonBoard.traces) {
        const metal = orbStroke(x, y, path, 0.01, 0.04);
        // The trace and copper shoulders are the same route at two widths.
        trace = Math.max(trace, orbRamp(metal, 0.63, 0.96) * front);
        copper = Math.max(copper, orbRamp(metal, 0, 0.58) * front);
      }
    }
    let socket = 0;
    for (const [sx, sy] of neonBoard.sockets) {
      const distance = Math.hypot(x - sx, y - sy);
      socket = Math.max(
        socket,
        1 - orbRamp(Math.abs(distance - 0.049), 0.004, 0.017),
      );
    }
    const [rx, ry] = neonBoard.reactor;
    const baseRadius = Math.hypot(x - rx, y - ry);
    const reactor = front * (1 - orbRamp(baseRadius, 0.129, 0.177));
    const outerRim =
      front * (1 - orbRamp(Math.abs(baseRadius - 0.148), 0.006, 0.019));
    const panels = orbRamp(engraving, 0.67, 0.89) * 0.34;
    const substrate = mixOrbColor([14, 23, 46], [45, 75, 88], ceramic);
    const board = mixOrbColor(substrate, [24, 38, 62], panels);
    const brushed = mixOrbColor(board, [129, 114, 151], outerRim * 0.9);
    const foil = mixOrbColor(
      brushed,
      [185, 118, 71],
      copper * 0.92 + socket * front * 0.84,
    );
    const light = trace * (0.65 + grain * 0.21);
    return {
      radius:
        1 +
        0.014 * (ceramic - 0.5) +
        reactor * 0.021 +
        copper * 0.006 +
        socket * front * 0.006,
      color: mixOrbColor(foil, [75, 233, 208], light),
      bump:
        0.32 +
        grain * 0.1 +
        copper * 0.12 +
        socket * 0.17 +
        outerRim * 0.16 -
        panels * 0.16,
      roughness: 0.47 + grain * 0.12 - copper * 0.21 - outerRim * 0.12,
      metalness: 0.29 + copper * 0.29 + outerRim * 0.23,
      ao: 0.85 + ceramic * 0.12 - panels * 0.18,
      emissive: [light * 38, light * 168, light * 153],
    };
  },
};

const geode: OrbTerrain = {
  sky: ["#a4b0dc", "#dedff2", "#f9e9db"],
  fill: "#d8bcfa",
  roughness: 0.73,
  hasEmissive: true,
  surface(x, y, z, theme) {
    const j = sampleLandingOrbSurface(theme, x, y, z);
    const [wx, wy, wz] = orbDomainWarp(x, y, z, 7.5, 0.08, theme.seed + 29);
    const shelf = orbFbm(wx, wy, wz, 13, theme.seed + 49, 3);
    const front = orbBoardWeight(z);
    const [cx, cy, width, height] = geodeBoard.cavity;
    const angle = Math.atan2((y - cy) / height, (x - cx) / width);
    // Angular sectors make the agate wall fold in and out around the opening.
    const facetsOfRim =
      1 + 0.068 * Math.cos(angle * 5) + 0.038 * Math.sin(angle * 8);
    const dist = orbEllipseDistance(x, y, geodeBoard.cavity) / facetsOfRim;
    const opening = front * (1 - orbRamp(dist, 0.58, 0.96));
    const wall =
      front * orbRamp(dist, 0.46, 0.74) * (1 - orbRamp(dist, 0.95, 1.04));
    const rim = front * (1 - orbRamp(Math.abs(dist - 1.01), 0.018, 0.15));
    const agateBand = orbRamp(Math.sin(dist * 51 + shelf * 3.6), 0.18, 0.81);
    const seam = front * orbStroke(x, y, geodeBoard.seam, 0.013, 0.043);
    const grain = orbSurfaceGrain(x, y, z, theme.seed);
    const facets = orbRidged(wx, wy, wz, 22, theme.seed + 41, 3);
    const crags = orbRidged(x, y, z, 11, theme.seed + 87, 3);

    const stone = mixOrbColor(
      [52, 52, 70],
      [149, 131, 135],
      orbRamp(
        j.elevation * 0.23 + shelf * 0.46 + crags * 0.28 + grain * 0.19,
        0.12,
        0.86,
      ),
    );
    const rimColor = mixOrbColor([62, 53, 76], [208, 175, 189], agateBand);
    const luster = orbRamp(facets * 0.72 + grain * 0.28, 0.54, 0.84);
    const crystal = mixOrbColor([37, 18, 62], [126, 70, 157], luster * 0.78);
    const turquoise =
      front *
      (1 -
        orbRamp(
          Math.hypot(x - geodeBoard.turquoise[0], y - geodeBoard.turquoise[1]),
          0.045,
          0.17,
        ));
    const mineral = mixOrbColor(crystal, [56, 140, 148], turquoise * 0.82);
    const coreGlow = opening * luster * 0.26 + turquoise * 0.18;
    return {
      radius:
        1 -
        opening * 0.122 -
        wall * 0.02 +
        rim * 0.034 +
        seam * 0.022 +
        j.elevation * 0.023,
      color: mixOrbColor(
        mixOrbColor(stone, rimColor, Math.max(rim, wall * 0.81)),
        mixOrbColor(mineral, [147, 95, 172], seam * 0.76),
        Math.max(opening, seam * 0.86),
      ),
      bump:
        0.2 +
        (grain * 0.18 + crags * 0.2) * (1 - opening) +
        (facets * 0.32 + luster * 0.16) * opening +
        rim * agateBand * 0.16 +
        seam * 0.14,
      roughness:
        (0.82 + grain * 0.08) * (1 - opening) * (1 - rim * 0.26) +
        (0.23 + (1 - luster) * 0.17) * opening,
      metalness: 0.02 + (opening + seam * 0.28) * (0.11 + luster * 0.12),
      ao: (0.77 + 0.21 * crags) * (1 - opening) + 0.48 * opening,
      emissive: [
        coreGlow * 66,
        coreGlow * (45 + 70 * turquoise),
        coreGlow * 136,
      ],
    };
  },
};

export const ORB_PROTOTYPES = {
  "fern-archipelago": fern,
  "neon-circuitry": circuitry,
  "crystal-geode": geode,
} as const;
