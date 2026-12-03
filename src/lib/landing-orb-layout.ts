import {
  orbLandmark,
  orbVariation,
  type OrbLandmark,
  type OrbMiniatureShape,
} from "./landing-orb-art-types";

type MainModel = readonly [
  x: number,
  y: number,
  shape: OrbMiniatureShape,
  size: number,
  height: number,
  yaw: number,
  tilt?: number,
  lift?: number,
];
type District = readonly [
  x: number,
  y: number,
  radiusX: number,
  radiusY: number,
  size: number,
  shapes: readonly OrbMiniatureShape[],
  lift?: number,
];
type Layout = {
  count: number;
  main: readonly MainModel[];
  districts: readonly District[];
};

const forest = ["cedar", "fern-spray", "cedar", "fern-spray"] as const;
const reefs = ["coral-fan", "kelp", "kelp", "coral-fan"] as const;
const frozen = ["frost-spires", "snow-conifer", "frost-spires"] as const;
const desert = ["dune-ruin", "moon-rock", "moon-rock", "palm"] as const;
const volcanic = ["basalt-cluster", "moon-rock", "ember-vent"] as const;
const regolith = ["moon-rock", "moon-rock", "moon-rock", "dish"] as const;
const electronic = [
  "circuit-chip",
  "node-beacon",
  "circuit-chip",
  "relay",
  "circuit-chip",
] as const;
const confection = ["berry", "bonbon", "peppermint", "bonbon"] as const;
const aerostat = ["cloud-buoy", "balloon", "cloud-buoy"] as const;
const minerals = ["crystal-cluster", "ore-flowers", "crystal-cluster"] as const;

const layouts: Record<string, Layout> = {
  "fern-archipelago": {
    count: 705,
    main: [
      // The arch spans the channel, so its ends rest above the waterline.
      [-0.04, 0.28, "root-bridge", 0.225, 0.28, 0.3, 0, 0.025],
      [-0.18, 0.75, "wood-cottage", 0.151, 0.184, 0.38],
      [-0.49, 0.28, "wood-cottage", 0.099, 0.15, -0.25],
      [0.62, 0.13, "root-bridge", 0.108, 0.15, 0.56],
      [0.35, -0.51, "wood-cottage", 0.088, 0.14, 0.14],
    ],
    districts: [
      [0.32, 0.48, 0.24, 0.22, 0.035, forest],
      [-0.46, 0.22, 0.26, 0.13, 0.042, forest],
      [0.12, -0.4, 0.44, 0.13, 0.032, forest],
      [0.7, 0.1, 0.108, 0.2, 0.026, forest],
      [-0.1, 0.75, 0.23, 0.102, 0.029, forest],
      [-0.59, -0.55, 0.13, 0.08, 0.025, forest],
      [
        0.17,
        -0.43,
        0.34,
        0.083,
        0.025,
        ["fern-spray", "fern-spray", "wood-cottage"],
      ],
    ],
  },
  "deep-sea-currents": {
    count: 195,
    main: [
      [-0.29, 0.53, "pressure-dome", 0.229, 0.24, Math.PI + 0.22, 0.08],
      [0.29, 0.59, "manta", 0.238, 0.19, -0.55, -0.29, 0.103],
      [0.53, 0.31, "coral-fan", 0.165, 0.23, -0.55],
      [0.6, -0.15, "pressure-dome", 0.12, 0.16, Math.PI - 0.18, 0.32],
    ],
    districts: [
      [0.34, 0.38, 0.24, 0.19, 0.05, reefs],
      [-0.44, 0.27, 0.22, 0.14, 0.046, reefs],
      [0.61, -0.16, 0.15, 0.18, 0.044, reefs],
      [-0.12, -0.49, 0.36, 0.1, 0.026, ["reef-fish", "kelp"], 0.055],
      [-0.42, 0.64, 0.19, 0.11, 0.044, ["reef-fish"], 0.095],
      [0.43, 0.48, 0.2, 0.13, 0.037, ["reef-fish"], 0.098],
      [0.36, -0.54, 0.2, 0.13, 0.047, reefs],
    ],
  },
  "ice-fractures": {
    count: 240,
    main: [
      [-0.17, 0.49, "ice-observatory", 0.239, 0.27, 0.2],
      [0.34, 0.43, "frost-spires", 0.21, 0.34, 0.32],
      [0.48, -0.15, "ice-observatory", 0.134, 0.16, 0.45],
      [-0.48, 0.35, "dish", 0.12, 0.2, -0.44],
      [-0.25, -0.51, "frost-spires", 0.13, 0.23, 0.2],
    ],
    districts: [
      [-0.53, 0.42, 0.21, 0.25, 0.043, frozen],
      [0.34, 0.63, 0.25, 0.13, 0.056, frozen],
      [0.58, -0.26, 0.22, 0.19, 0.054, frozen],
      [-0.5, -0.21, 0.23, 0.23, 0.05, frozen],
      [0.27, -0.57, 0.32, 0.18, 0.05, frozen],
      [0.12, 0.16, 0.32, 0.15, 0.045, ["frost-spires", "dish", "snow-conifer"]],
    ],
  },
  "desert-canyons": {
    count: 175,
    main: [
      [0.23, 0.52, "sand-monument", 0.245, 0.29, 0.49, -0.28],
      [-0.29, 0.56, "dune-ruin", 0.148, 0.21, 0.18],
      [-0.42, 0.12, "palm", 0.132, 0.22, 0.25],
      [0.53, 0.22, "sand-monument", 0.087, 0.15, 0.47],
      [-0.22, -0.55, "dune-ruin", 0.14, 0.19, 0.19],
    ],
    districts: [
      [-0.37, 0.06, 0.18, 0.12, 0.046, ["palm", "palm", "moon-rock"]],
      [-0.47, 0.45, 0.22, 0.19, 0.052, desert],
      [0.54, 0.42, 0.21, 0.21, 0.062, desert],
      [0.42, -0.28, 0.37, 0.19, 0.052, desert],
      [-0.3, -0.55, 0.24, 0.15, 0.058, desert],
      [0.02, 0.76, 0.23, 0.12, 0.046, desert],
    ],
  },
  "molten-cracks": {
    count: 195,
    main: [
      [-0.2, 0.54, "lava-forge", 0.27, 0.285, -0.38],
      [0.305, 0.54, "basalt-cluster", 0.185, 0.255, -0.38],
      [0.48, -0.24, "lava-forge", 0.124, 0.18, 0.4],
      [-0.43, -0.25, "ember-vent", 0.156, 0.21, -0.23],
    ],
    districts: [
      [-0.61, 0.27, 0.18, 0.23, 0.06, volcanic],
      [0.27, 0.64, 0.29, 0.15, 0.056, volcanic],
      [0.53, 0.14, 0.22, 0.27, 0.054, volcanic],
      [0.35, -0.51, 0.36, 0.19, 0.047, volcanic],
      [-0.47, -0.35, 0.22, 0.2, 0.052, volcanic],
      [-0.05, -0.33, 0.25, 0.14, 0.042, ["ember-vent", "moon-rock"]],
    ],
  },
  "lunar-impact": {
    count: 320,
    main: [
      [0.18, 0.54, "lunar-lander", 0.255, 0.31, -0.42],
      [-0.35, 0.55, "habitat", 0.198, 0.227, 0.2],
      [0.51, 0.35, "dish", 0.142, 0.21, 0.15],
      [-0.38, -0.36, "lunar-lander", 0.124, 0.16, -0.25],
      [0.45, -0.41, "habitat", 0.126, 0.16, -0.25],
    ],
    districts: [
      [-0.49, 0.51, 0.22, 0.21, 0.045, regolith],
      [0.31, 0.69, 0.25, 0.14, 0.045, regolith],
      [0.65, -0.07, 0.15, 0.26, 0.054, regolith],
      [-0.57, -0.15, 0.24, 0.26, 0.05, regolith],
      [0.19, -0.54, 0.32, 0.21, 0.042, regolith],
      [
        -0.16,
        0.16,
        0.3,
        0.24,
        0.044,
        ["moon-rock", "dish", "lunar-lander", "moon-rock"],
      ],
    ],
  },
  "neon-circuitry": {
    count: 595,
    main: [
      [0.22, 0.52, "neon-core", 0.26, 0.28, 0.15],
      [-0.37, 0.36, "neon-core", 0.147, 0.19, -0.2],
      [-0.31, 0.67, "relay", 0.156, 0.21, 0.22],
      [-0.5, -0.21, "neon-core", 0.122, 0.17, 0.35],
      [0.37, -0.51, "neon-core", 0.13, 0.19, 0.08],
      [0.5, 0.25, "relay", 0.106, 0.15, 0.08],
    ],
    districts: [
      [-0.57, 0.4, 0.25, 0.22, 0.053, electronic],
      [0.19, 0.7, 0.33, 0.15, 0.04, electronic],
      [0.64, -0.02, 0.19, 0.27, 0.043, electronic],
      [-0.39, -0.29, 0.25, 0.28, 0.047, electronic],
      [0.34, -0.48, 0.32, 0.25, 0.04, electronic],
      [0.01, 0.2, 0.36, 0.19, 0.033, electronic],
      [-0.18, -0.65, 0.29, 0.14, 0.039, electronic],
    ],
  },
  "candy-strata": {
    count: 355,
    main: [
      [0.04, 0.54, "cupcake", 0.3, 0.313, 0.09],
      [-0.39, 0.57, "peppermint", 0.203, 0.275, -0.23],
      [0.47, 0.51, "cupcake", 0.147, 0.213, 0.35],
      [0.43, 0.21, "peppermint", 0.143, 0.208, 0.08],
      [-0.38, -0.5, "cupcake", 0.15, 0.21, -0.15],
    ],
    districts: [
      [-0.54, 0.38, 0.2, 0.22, 0.059, confection],
      [0.16, 0.7, 0.32, 0.14, 0.052, confection],
      [0.53, -0.04, 0.24, 0.25, 0.069, confection],
      [-0.52, -0.21, 0.25, 0.23, 0.064, confection],
      [0.24, -0.5, 0.33, 0.19, 0.072, confection],
      [-0.09, -0.27, 0.32, 0.15, 0.044, ["berry", "berry", "peppermint"]],
    ],
  },
  "ringed-gas-giant": {
    count: 90,
    main: [
      [-0.18, 0.75, "ring-satellite", 0.25, 0.25, 0.22, -0.25, 0.085],
      [0.35, 0.54, "balloon", 0.183, 0.229, -0.12, -0.19, 0.075],
      [-0.47, 0.48, "cloud-buoy", 0.178, 0.2, 0.14, -0.14, 0.09],
      [0.45, -0.3, "ring-satellite", 0.125, 0.17, -0.42, -0.14, 0.065],
    ],
    districts: [
      [-0.55, 0.39, 0.19, 0.24, 0.083, aerostat, 0.05],
      [0.36, 0.66, 0.22, 0.13, 0.084, aerostat, 0.085],
      [0.58, -0.11, 0.19, 0.29, 0.083, aerostat, 0.07],
      [-0.48, -0.29, 0.24, 0.2, 0.072, aerostat, 0.065],
      [0.08, -0.62, 0.3, 0.16, 0.081, aerostat, 0.068],
    ],
  },
  "crystal-geode": {
    count: 420,
    main: [
      [0.23, 0.51, "crystal-grotto", 0.27, 0.33, Math.PI - 0.36, 0.34],
      [-0.37, 0.56, "crystal-cluster", 0.191, 0.28, 0.26],
      [0.59, 0.28, "crystal-cluster", 0.139, 0.21, -0.28],
      [-0.36, -0.3, "crystal-grotto", 0.119, 0.19, Math.PI + 0.2, 0.56],
      [0.32, -0.47, "crystal-cluster", 0.15, 0.22, 0.2],
    ],
    districts: [
      [0.27, 0.42, 0.22, 0.23, 0.05, minerals],
      [-0.49, 0.39, 0.24, 0.2, 0.055, minerals],
      [0.24, 0.71, 0.27, 0.14, 0.041, minerals],
      [0.6, -0.04, 0.2, 0.25, 0.06, minerals],
      [-0.51, -0.3, 0.26, 0.21, 0.061, minerals],
      [0.18, -0.52, 0.34, 0.21, 0.057, minerals],
      [-0.13, 0.06, 0.28, 0.18, 0.043, minerals],
    ],
  },
};

const tints = [
  "#ffffff",
  "#eef7f0",
  "#e4f1e6",
  "#f4eadc",
  "#e8d9ce",
  "#d8e7f6",
  "#fcf2df",
  "#f1e9f7",
  "#ddeae2",
];

export function layoutOrbMiniatures(themeId: string, seed: number) {
  const layout = layouts[themeId];
  if (!layout) return [];
  const showcaseShapes = new Set(
    [...new Set(layout.main.map(([, , shape]) => shape))].slice(0, 2),
  );
  const landmarks: OrbLandmark[] = layout.main.map(
    ([x, y, shape, size, height, turn, tilt = -0.09, lift = -0.014], index) => {
      const showcase = showcaseShapes.delete(shape);
      const width = size * (showcase ? 0.59 : 0.65);
      const modelHeight = height * (showcase ? 0.71 : 0.69);
      // Preserve the bridge's bank-to-bank length while slimming its deck.
      const length =
        index === 0 && shape === "root-bridge" ? size * 0.78 : width;
      return orbLandmark(x, y, shape, [length, modelHeight, width], "#ffffff", {
        lift,
        turn,
        tilt,
        castsShadow: true,
        // Keep the complete models on the two main sites. Their repeats
        // read as the same type of object at a smaller scale.
        ...(showcase ? { showcase: true } : {}),
        ...(shape === "manta" || shape === "ring-satellite"
          ? { drift: true }
          : {}),
      });
    },
  );

  const remaining = layout.count - landmarks.length;
  for (let index = 0; index < remaining; index++) {
    const district = index % layout.districts.length;
    const [cx, cy, width, height, baseSize, shapes, lift] =
      layout.districts[district];
    const n = Math.floor(index / layout.districts.length);
    const fraction = (index + 0.5) / remaining;
    const angle =
      n * 2.399963 + district + (orbVariation(index, seed + 1) - 0.5) * 0.48;
    const distance =
      Math.sqrt(fraction) * (0.84 + orbVariation(index, seed + 2) * 0.16);
    let x = cx + Math.cos(angle) * width * distance;
    let y = cy + Math.sin(angle) * height * distance;
    let radius = Math.hypot(x, y);
    if (radius > 0.93) {
      radius = (1.86 - radius) / radius;
      x *= radius;
      y *= radius;
    }
    const nearestMain = Math.min(
      ...layout.main.map(([mx, my]) => Math.hypot(mx - x, my - y)),
    );
    // Protect the silhouettes. Shrubs, fragments, and instruments around
    // landmarks stay lower than those along the outer edges of the cluster.
    const spread = 0.39 + orbVariation(index, seed + 3) * 0.83;
    const medium = (n === 5 || n === 12 || n === 21) && nearestMain > 0.15;
    const size =
      baseSize * spread * (nearestMain < 0.12 ? 0.7 : medium ? 1.74 : 1);
    const heightScale = 0.79 + orbVariation(index, seed + 4) * 0.76;
    const shape =
      shapes[Math.floor(orbVariation(index, seed + 5) * shapes.length)];
    const aspectX = 0.91 + orbVariation(index, seed + 9) * 0.18;
    const aspectZ = 0.91 + orbVariation(index, seed + 10) * 0.18;
    const naturalTilt = -0.19 + (orbVariation(index, seed + 11) - 0.5) * 0.14;
    landmarks.push(
      orbLandmark(
        x,
        y,
        shape,
        [size * aspectX, size * heightScale, size * aspectZ],
        tints[Math.floor(orbVariation(index, seed + 6) * tints.length)],
        {
          lift: (lift ?? 0) * (0.75 + 0.5 * orbVariation(index, seed + 7)),
          turn: orbVariation(index, seed + 8) * Math.PI * 2,
          tilt: naturalTilt,
          ...(shape === "circuit-chip" && index % 13 === 0
            ? { light: true }
            : {}),
        },
      ),
    );
  }
  return landmarks;
}
