import {
  orbLandmark,
  orbVariation,
  type OrbLandmark,
  type OrbMiniatureShape,
  type OrbVector,
} from "./landing-orb-art-types";
import {
  candyBoard,
  desertBoard,
  fernBoard,
  gasBoard,
  geodeBoard,
  iceBoard,
  lunarBoard,
  moltenBoard,
  neonBoard,
  reefBoard,
  type OrbArtPoint,
} from "./landing-orb-composition";
import type { LandingOrbThemeId } from "./landing-orb-themes";

type PropGroup = readonly [
  center: OrbArtPoint,
  radiusX: number,
  radiusY: number,
  count: number,
  size: number,
  shapes: readonly OrbMiniatureShape[],
];

type Layout = {
  landmarks: readonly OrbLandmark[];
  groups: readonly PropGroup[];
};

function major(
  site: OrbArtPoint,
  shape: OrbMiniatureShape,
  scale: OrbVector,
  turn: number,
  options: Parameters<typeof orbLandmark>[5] = {},
) {
  return orbLandmark(...site, shape, scale, "#ffffff", {
    lift: -0.013,
    turn,
    castsShadow: true,
    ...options,
  });
}

const layouts: Record<LandingOrbThemeId, Layout> = {
  "fern-archipelago": {
    landmarks: [
      major(fernBoard.bridge, "root-bridge", [0.218, 0.216, 0.139], 0.46, {
        showcase: true,
        lift: 0.035,
      }),
      major(fernBoard.cottage, "wood-cottage", [0.111, 0.151, 0.111], 0.24, {
        showcase: true,
      }),
      major(fernBoard.lookout, "wood-cottage", [0.074, 0.117, 0.074], -0.24),
      major([0.24, 0.39], "cedar", [0.059, 0.124, 0.058], 0.53),
    ],
    groups: [
      [
        [-0.47, 0.42],
        0.084,
        0.067,
        11,
        0.042,
        ["cedar", "cedar", "fern-spray"],
      ],
      [[-0.34, 0.22], 0.115, 0.044, 9, 0.047, ["fern-spray"]],
      [[0.39, 0.63], 0.125, 0.064, 12, 0.046, ["cedar", "fern-spray"]],
      [[0.49, 0.35], 0.067, 0.084, 7, 0.038, ["fern-spray"]],
      [[0.19, -0.42], 0.2, 0.055, 8, 0.039, ["cedar", "fern-spray"]],
    ],
  },
  "deep-sea-currents": {
    landmarks: [
      major(reefBoard.manta, "manta", [0.245, 0.162, 0.201], -0.57, {
        showcase: true,
        tilt: -0.34,
        lift: 0.116,
        drift: true,
      }),
      major(
        reefBoard.station,
        "pressure-dome",
        [0.148, 0.166, 0.148],
        Math.PI + 0.2,
        { showcase: true },
      ),
      major([0.45, 0.34], "coral-fan", [0.107, 0.164, 0.091], -0.48),
      major([0.58, 0.24], "kelp", [0.067, 0.129, 0.064], 0.46),
    ],
    groups: [
      [[-0.47, 0.33], 0.103, 0.067, 10, 0.045, ["kelp", "coral-fan"]],
      [[-0.41, 0.53], 0.088, 0.049, 7, 0.049, ["coral-fan", "kelp"]],
      [[0.55, 0.33], 0.108, 0.096, 12, 0.048, ["coral-fan", "kelp"]],
    ],
  },
  "ice-fractures": {
    landmarks: [
      major(
        iceBoard.observatory,
        "ice-observatory",
        [0.171, 0.226, 0.169],
        0.18,
        { showcase: true },
      ),
      major(iceBoard.ridge, "frost-spires", [0.159, 0.217, 0.128], -0.37, {
        showcase: true,
      }),
      major([-0.49, 0.52], "dish", [0.067, 0.106, 0.074], -0.5),
      major([0.51, 0.62], "frost-spires", [0.093, 0.125, 0.069], 0.3),
    ],
    groups: [
      [[0.46, 0.5], 0.128, 0.08, 9, 0.047, ["frost-spires"]],
      [[-0.49, 0.36], 0.09, 0.055, 7, 0.034, ["snow-conifer", "frost-spires"]],
      [[-0.43, -0.33], 0.13, 0.093, 6, 0.036, ["frost-spires"]],
    ],
  },
  "desert-canyons": {
    landmarks: [
      major(desertBoard.arch, "sand-monument", [0.19, 0.212, 0.143], 0.41, {
        showcase: true,
        tilt: -0.14,
      }),
      major(desertBoard.temple, "dune-ruin", [0.113, 0.156, 0.108], 0.21, {
        showcase: true,
      }),
      major([-0.5, -0.045], "palm", [0.067, 0.126, 0.069], 0.23),
      major([0.49, 0.36], "moon-rock", [0.129, 0.083, 0.081], 0.68, {
        lift: -0.026,
      }),
    ],
    groups: [
      [[-0.52, -0.1], 0.096, 0.075, 7, 0.04, ["palm", "palm", "moon-rock"]],
      [[-0.46, 0.45], 0.09, 0.074, 6, 0.043, ["dune-ruin", "moon-rock"]],
      [[0.51, 0.28], 0.098, 0.073, 8, 0.049, ["moon-rock"]],
    ],
  },
  "molten-cracks": {
    landmarks: [
      major(moltenBoard.forge, "lava-forge", [0.195, 0.22, 0.157], -0.37, {
        showcase: true,
      }),
      major(moltenBoard.lip, "basalt-cluster", [0.135, 0.155, 0.117], -0.32, {
        showcase: true,
      }),
      major([-0.16, 0.25], "ember-vent", [0.076, 0.117, 0.072], -0.23),
      major([0.35, 0.36], "basalt-cluster", [0.093, 0.115, 0.085], 0.51, {
        lift: -0.022,
      }),
    ],
    groups: [
      [[0.22, 0.55], 0.133, 0.085, 9, 0.046, ["basalt-cluster"]],
      [[-0.39, 0.34], 0.085, 0.083, 7, 0.04, ["basalt-cluster", "moon-rock"]],
      [[0.26, -0.23], 0.102, 0.082, 7, 0.044, ["moon-rock", "basalt-cluster"]],
    ],
  },
  "lunar-impact": {
    landmarks: [
      major(lunarBoard.lander, "lunar-lander", [0.195, 0.221, 0.161], -0.34, {
        showcase: true,
      }),
      major(lunarBoard.habitat, "habitat", [0.131, 0.156, 0.12], 0.25, {
        showcase: true,
      }),
      major(lunarBoard.dish, "dish", [0.095, 0.144, 0.086], 0.25),
      major([-0.2, 0.36], "moon-rock", [0.092, 0.072, 0.091], 0.36),
    ],
    groups: [
      [[0.52, 0.44], 0.1, 0.08, 9, 0.047, ["moon-rock"]],
      [[-0.49, 0.35], 0.11, 0.076, 7, 0.04, ["moon-rock"]],
      [[-0.29, -0.23], 0.134, 0.087, 6, 0.043, ["moon-rock"]],
    ],
  },
  "neon-circuitry": {
    landmarks: [
      major(neonBoard.reactor, "neon-core", [0.184, 0.229, 0.161], 0.13, {
        showcase: true,
      }),
      major(neonBoard.relay, "relay", [0.129, 0.158, 0.108], 0.23, {
        showcase: true,
      }),
      ...neonBoard.sockets.map((site, index) =>
        major(site, "node-beacon", [0.088, 0.074, 0.088], index * 0.45, {
          lift: -0.004,
        }),
      ),
    ],
    groups: [
      [[-0.24, 0.25], 0.095, 0.031, 7, 0.041, ["circuit-chip"]],
      [[0.46, 0.31], 0.031, 0.094, 7, 0.041, ["circuit-chip"]],
      [[0.14, -0.21], 0.023, 0.073, 6, 0.037, ["circuit-chip"]],
    ],
  },
  "candy-strata": {
    landmarks: [
      major(candyBoard.bakery, "cupcake", [0.197, 0.221, 0.174], 0.12, {
        showcase: true,
      }),
      major(candyBoard.arch, "peppermint", [0.148, 0.172, 0.12], 0.72, {
        showcase: true,
        lift: 0.042,
      }),
      major([0.49, 0.49], "bonbon", [0.124, 0.163, 0.111], 0.18),
      major([-0.4, 0.18], "berry", [0.079, 0.084, 0.077], 0.25),
    ],
    groups: [
      [[-0.43, 0.32], 0.067, 0.066, 8, 0.055, ["berry", "bonbon"]],
      [[-0.21, 0.16], 0.07, 0.097, 7, 0.047, ["berry"]],
      [[0.3, -0.36], 0.107, 0.072, 8, 0.052, ["berry", "bonbon"]],
    ],
  },
  "ringed-gas-giant": {
    landmarks: [
      major(gasBoard.sail, "ring-satellite", [0.244, 0.169, 0.175], 0.04, {
        showcase: true,
        lift: 0.087,
        tilt: -0.22,
        drift: true,
      }),
      major(gasBoard.balloon, "balloon", [0.132, 0.161, 0.124], -0.15, {
        showcase: true,
        lift: 0.057,
        tilt: -0.12,
      }),
    ],
    groups: [],
  },
  "crystal-geode": {
    landmarks: [
      major(
        geodeBoard.grotto,
        "crystal-grotto",
        [0.192, 0.228, 0.155],
        Math.PI - 0.34,
        { showcase: true, tilt: 0.33, lift: -0.017 },
      ),
      major(geodeBoard.ridge, "crystal-cluster", [0.105, 0.152, 0.087], 0.42, {
        showcase: true,
      }),
      orbLandmark(
        ...geodeBoard.turquoise,
        "ore-flowers",
        [0.129, 0.106, 0.113],
        "#8eeeee",
        { castsShadow: true, lift: -0.018, turn: 0.51 },
      ),
      major([0.49, 0.28], "crystal-cluster", [0.082, 0.134, 0.07], -0.29),
    ],
    groups: [
      [[-0.5, 0.51], 0.113, 0.074, 8, 0.04, ["crystal-cluster", "ore-flowers"]],
      [[0.5, 0.3], 0.092, 0.088, 8, 0.046, ["crystal-cluster"]],
      [[0.31, 0.69], 0.102, 0.063, 5, 0.043, ["ore-flowers"]],
    ],
  },
};

const tints = ["#ffffff", "#eef7f0", "#f4eadc", "#d8e7f6", "#f1e9f7"];

export function layoutOrbMiniatures(themeId: string, seed: number) {
  const layout = layouts[themeId as LandingOrbThemeId];
  if (!Object.hasOwn(layouts, themeId)) return [];
  const landmarks = [...layout.landmarks];
  for (const [
    group,
    [[cx, cy], width, height, count, size, shapes],
  ] of layout.groups.entries()) {
    for (let n = 0; n < count; n++) {
      const index = group * 29 + n;
      const angle = n * 2.399963 + group + orbVariation(index, seed + 1) * 0.42;
      const distance = Math.sqrt((n + 0.5) / count);
      const x = cx + Math.cos(angle) * width * distance;
      const y = cy + Math.sin(angle) * height * distance;
      const scale = size * (0.76 + orbVariation(index, seed + 2) * 0.51);
      const shape =
        shapes[Math.floor(orbVariation(index, seed + 3) * shapes.length)];
      landmarks.push(
        orbLandmark(
          x,
          y,
          shape,
          [scale, scale * (0.84 + orbVariation(index, seed + 4) * 0.47), scale],
          tints[Math.floor(orbVariation(index, seed + 5) * tints.length)],
          {
            lift: -0.004,
            turn: orbVariation(index, seed + 6) * Math.PI * 2,
            tilt: (orbVariation(index, seed + 7) - 0.5) * 0.19,
          },
        ),
      );
    }
  }
  return landmarks;
}
