import * as THREE from "three";
import type { OrbMiniatureShape, OrbVector } from "./landing-orb-art-types";
import { bands, lathe, plate, type Piece } from "./landing-orb-model-parts";

function leaf(
  position: OrbVector,
  scale: OrbVector,
  color: string,
  rotation?: OrbVector,
): Piece {
  return {
    geometry: new THREE.OctahedronGeometry(1),
    position,
    scale,
    color,
    rotation,
  };
}

function conifer(snow: boolean): Piece[] {
  const colors = snow
    ? ["#56848d", "#a0cdcc", "#e8f8f0"]
    : ["#266954", "#559565", "#79b575"];
  return [
    plate([0, 0.21, 0], [0.098, 0.48, 0.098], "#70513f"),
    ...colors.map((color, index) => {
      const y = 0.24 + index * 0.19;
      const width = 0.34 - index * 0.064;
      return lathe(
        [
          [0, y],
          [width, y],
          [width * 0.63, y + 0.128],
          [0, y + 0.39],
        ],
        color,
        undefined,
        5,
        [0, index * 0.31, 0],
      );
    }),
  ];
}

function foliage(seaweed: boolean): Piece[] {
  const colors = seaweed
    ? ["#307f69", "#69c492", "#b4de91"]
    : ["#639b49", "#8abe5d", "#b5cd6e"];
  return bands(6).map((angle, index) =>
    leaf(
      [
        Math.cos(angle) * 0.15,
        0.23 + (index % 2) * 0.085,
        Math.sin(angle) * 0.15,
      ],
      [0.07, seaweed ? 0.46 : 0.32, 0.043],
      colors[index % 3],
      [Math.sin(angle) * 0.49, -angle, -Math.cos(angle) * 0.49],
    ),
  );
}

function ore(colors: readonly [string, string, string]): Piece[] {
  return [
    leaf([0, 0.32, 0], [0.18, 0.55, 0.17], colors[0], [0.16, 0.21, -0.18]),
    leaf([-0.23, 0.21, 0.03], [0.13, 0.34, 0.12], colors[1], [-0.21, 0, 0.37]),
    leaf([0.18, 0.16, 0.16], [0.14, 0.28, 0.1], colors[2], [0.21, -0.3, -0.38]),
  ];
}

// These are hand-modelled silhouettes for the repeating foreground props.
// Each stays low-poly enough to instance across the whole opening diorama.
export const orbCompactModels: Partial<
  Record<OrbMiniatureShape, () => Piece[]>
> = {
  cedar: () => conifer(false),
  "snow-conifer": () => conifer(true),
  "fern-spray": () => foliage(false),
  kelp: () => foliage(true),
  "coral-fan": () => [
    leaf([0.035, 0.24, 0], [0.107, 0.47, 0.098], "#e68175"),
    ...[-1, 1].flatMap((side) => [
      leaf([side * 0.2, 0.38, side * 0.04], [0.074, 0.36, 0.069], "#f59886", [
        0,
        0,
        -side * 0.48,
      ]),
      leaf([side * 0.24, 0.55, side * 0.06], [0.065, 0.24, 0.063], "#ffd0a1", [
        0.31,
        0,
        -side * 0.12,
      ]),
    ]),
  ],
  "reef-fish": () => [
    leaf([0.06, 0.055, 0], [0.43, 0.21, 0.13], "#86decb"),
    leaf([-0.34, 0.12, 0], [0.19, 0.097, 0.07], "#ffc775", [0, 0, -0.56]),
    leaf([-0.33, -0.045, 0], [0.17, 0.088, 0.063], "#ec956d", [0, 0, 0.56]),
    leaf([0.25, 0.067, 0.064], [0.054, 0.053, 0.033], "#225369"),
  ],
  "crystal-cluster": () => ore(["#a183ce", "#dba8d4", "#b2e3e7"]),
  "frost-spires": () => ore(["#91c5d9", "#c8eced", "#f5ffff"]),
  "basalt-cluster": () => ore(["#584649", "#96604d", "#744e45"]),
  "moon-rock": () => [
    leaf([0, 0.18, 0], [0.45, 0.29, 0.39], "#95919b", [0.21, 0.97, -0.31]),
    leaf([0.31, 0.09, 0.23], [0.25, 0.16, 0.2], "#bfb8ae", [0.1, 0.18, 0.2]),
    leaf([-0.27, 0.08, 0.15], [0.19, 0.19, 0.16], "#777e91"),
  ],
  "circuit-chip": () => [
    plate([0, 0.081, 0], [0.71, 0.15, 0.54], "#36527e"),
    plate([0, 0.172, 0], [0.45, 0.095, 0.39], "#70e5d8"),
    ...[-1, 1].flatMap((side) => [
      plate([side * 0.37, 0.072, -0.137], [0.23, 0.037, 0.055], "#d2c9b3"),
      plate([side * 0.37, 0.072, 0.137], [0.23, 0.037, 0.055], "#f1b5b6"),
    ]),
  ],
  bonbon: () => [
    lathe(
      [
        [0, 0],
        [0.19, 0],
        [0.31, 0.14],
        [0.27, 0.29],
        [0.16, 0.35],
        [0, 0.35],
      ],
      "#df7e9c",
      undefined,
      7,
    ),
    leaf([0, 0.34, 0.035], [0.21, 0.115, 0.198], "#fff0ca", [0, 0.65, 0]),
    leaf([0.09, 0.408, 0.092], [0.057, 0.065, 0.049], "#84c9c2"),
  ],
  "cloud-buoy": () => [
    leaf([0, 0.33, 0], [0.42, 0.3, 0.33], "#e2bddf"),
    leaf(
      [-0.24, 0.31, 0.06],
      [0.31, 0.24, 0.28],
      "#f0d4eb",
      [0.1, -0.21, 0.24],
    ),
    leaf([0.22, 0.36, -0.01], [0.29, 0.21, 0.22], "#e9b4cf"),
    lathe(
      [
        [0, 0.065],
        [0.21, 0.065],
        [0.27, 0.16],
        [0, 0.16],
      ],
      "#e8b27e",
      undefined,
      6,
    ),
  ],
};
