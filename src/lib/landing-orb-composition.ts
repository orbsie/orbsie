import { orbRamp } from "./landing-orb-art-types";

export type OrbArtPoint = readonly [x: number, y: number];
type OrbArtEllipse = readonly [
  x: number,
  y: number,
  width: number,
  height: number,
];

// These coordinates are in the opening view. Layout and texture baking read
// from the same board, so a route continues to meet its landmark after resizes.
export const fernBoard = {
  bridge: [-0.04, 0.31],
  bridgeBanks: [
    [-0.22, 0.215, 0.08, 0.084],
    [0.14, 0.395, 0.081, 0.086],
  ],
  cottage: [-0.35, 0.46],
  lookout: [0.34, 0.54],
  islands: [
    [0.32, 0.46, 0.29, 0.28],
    [-0.34, 0.34, 0.28, 0.25],
    [0.12, -0.43, 0.48, 0.16],
    [0.71, 0.04, 0.12, 0.2],
    [-0.1, 0.77, 0.17, 0.11],
    [-0.59, -0.53, 0.16, 0.13],
  ],
  cut: [
    [-0.22, 0.71],
    [-0.11, 0.5],
    [-0.04, 0.31],
    [0.04, 0.08],
    [0.01, -0.14],
  ],
  path: [
    [-0.22, 0.215],
    [-0.28, 0.28],
    [-0.31, 0.35],
    [-0.35, 0.46],
  ],
  falls: [
    [0.33, 0.33],
    [0.35, 0.26],
    [0.37, 0.14],
  ],
  pool: [0.37, 0.15, 0.055, 0.043],
} as const;

export const reefBoard = {
  manta: [0.27, 0.66],
  station: [-0.3, 0.43],
  shelves: [
    [-0.36, 0.42, 0.26, 0.23],
    [0.47, 0.26, 0.24, 0.21],
  ],
  trench: [
    [-0.3, -0.54],
    [-0.15, -0.31],
    [-0.02, -0.08],
    [0.1, 0.17],
    [0.13, 0.41],
    [0.25, 0.78],
  ],
} as const;

export const iceBoard = {
  observatory: [-0.28, 0.47],
  ridge: [0.4, 0.56],
  shelf: [-0.31, 0.47, 0.34, 0.21],
  crest: [
    [0.24, 0.41],
    [0.34, 0.54],
    [0.46, 0.6],
    [0.58, 0.65],
  ],
  fracture: [
    [0.39, -0.64],
    [0.26, -0.38],
    [0.08, -0.14],
    [0.15, 0.1],
    [0.02, 0.34],
    [0.02, 0.61],
    [0.08, 0.83],
  ],
  branches: [
    [
      [0.15, 0.1],
      [0.37, 0.05],
      [0.62, 0.19],
    ],
    [
      [0.08, -0.14],
      [-0.2, -0.21],
      [-0.46, -0.34],
      [-0.64, -0.29],
    ],
  ],
} as const;

export const desertBoard = {
  arch: [0.23, 0.48],
  temple: [-0.33, 0.55],
  mesa: [0.38, 0.39, 0.29, 0.24],
  pool: [-0.46, -0.12, 0.15, 0.1],
  canyon: [
    [-0.61, -0.43],
    [-0.29, -0.24],
    [-0.11, -0.02],
    [0.03, 0.14],
    [0.02, 0.31],
    [0.13, 0.6],
    [0.29, 0.73],
  ],
  steps: [
    [-0.33, 0.55],
    [-0.29, 0.33],
    [-0.38, 0.27],
    [-0.32, 0.14],
    [-0.46, 0.05],
    [-0.46, -0.12],
  ],
} as const;

export const moltenBoard = {
  forge: [-0.25, 0.48],
  lip: [0.21, 0.63],
  caldera: [0.03, 0.4, 0.29, 0.22],
  river: [
    [0.0, 0.45],
    [-0.14, 0.26],
    [-0.09, 0.08],
    [0.1, -0.16],
    [0.11, -0.38],
    [0.24, -0.64],
  ],
  forks: [
    [
      [-0.09, 0.08],
      [-0.31, -0.08],
      [-0.49, -0.02],
      [-0.63, -0.23],
    ],
    [
      [0.11, -0.38],
      [0.29, -0.42],
      [0.49, -0.28],
      [0.62, -0.34],
    ],
  ],
} as const;

export const lunarBoard = {
  lander: [0.19, 0.58],
  habitat: [-0.39, 0.48],
  dish: [0.44, 0.53],
  crater: [0.24, 0.22, 0.36, 0.29],
  craters: [
    [-0.46, -0.08, 0.15, 0.12],
    [0.65, -0.23, 0.12, 0.1],
    [-0.15, -0.57, 0.21, 0.15],
  ],
  tracks: [
    [
      [-0.39, 0.48],
      [-0.23, 0.49],
      [-0.1, 0.54],
      [0.19, 0.58],
    ],
    [
      [-0.39, 0.46],
      [-0.23, 0.46],
      [-0.1, 0.51],
      [0.19, 0.55],
    ],
  ],
} as const;

const reactor = [0.27, 0.54] as const;
const sockets = [
  [-0.53, 0.19],
  [-0.12, -0.41],
  [0.59, 0.09],
] as const;
export const neonBoard = {
  reactor,
  relay: [-0.42, 0.58],
  sockets,
  traces: [
    [reactor, [0.13, 0.38], [-0.33, 0.38], sockets[0]],
    [reactor, [0.25, 0.23], [0.03, 0.02], [0.03, -0.26], sockets[1]],
    [reactor, [0.49, 0.54], [0.59, 0.44], sockets[2]],
  ],
} as const;

export const candyBoard = {
  bakery: [0.21, 0.55],
  arch: [-0.3, 0.39],
  ridge: [0.3, 0.5, 0.35, 0.32],
  curl: [
    [0.49, 0.34],
    [0.57, 0.48],
    [0.5, 0.65],
    [0.35, 0.72],
    [0.23, 0.65],
  ],
  jam: [
    [-0.53, 0.57],
    [-0.3, 0.39],
    [-0.37, 0.17],
    [-0.23, -0.08],
    [-0.09, -0.23],
    [0.19, -0.31],
    [0.38, -0.55],
  ],
} as const;

export const gasBoard = {
  sail: [-0.29, 0.84],
  balloon: [0.39, 0.58],
  storm: [0.33, 0.14, 0.35, 0.2],
} as const;

export const geodeBoard = {
  grotto: [0.19, 0.34],
  turquoise: [-0.12, 0.19],
  ridge: [-0.52, 0.54],
  cavity: [0.17, 0.35, 0.49, 0.39],
  seam: [
    [-0.18, 0.4],
    [-0.34, 0.45],
    [-0.42, 0.57],
    [-0.57, 0.6],
    [-0.67, 0.68],
  ],
} as const;

// Fade authored features toward the limb so they join the back hemisphere smoothly.
export function orbBoardWeight(z: number) {
  return orbRamp(z, 0.06, 0.44);
}

export function orbEllipseDistance(
  x: number,
  y: number,
  ellipse: OrbArtEllipse,
) {
  const [cx, cy, width, height] = ellipse;
  return Math.hypot((x - cx) / width, (y - cy) / height);
}

export function orbStroke(
  x: number,
  y: number,
  path: readonly [OrbArtPoint, OrbArtPoint, ...OrbArtPoint[]],
  inner: number,
  outer: number,
) {
  let closest = outer * outer;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1];
    const [bx, by] = path[i];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(
      0,
      Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)),
    );
    closest = Math.min(
      closest,
      (x - ax - dx * t) ** 2 + (y - ay - dy * t) ** 2,
    );
  }
  return 1 - orbRamp(Math.sqrt(closest), inner, outer);
}
