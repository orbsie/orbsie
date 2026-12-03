import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { OrbMiniatureShape } from "./landing-orb-art-types";
import {
  bands,
  branch,
  facet,
  lathe,
  oval,
  pipe,
  plate,
  point,
  ring,
  ORB_MODEL_FINISHES,
  type Geometry,
  type Piece,
} from "./landing-orb-model-parts";
import { modelConfectionModels } from "./landing-orb-model-confection";
import { modelReefModels } from "./landing-orb-model-reef";
import { modelSpacecraftModels } from "./landing-orb-model-spacecraft";
import { modelTerrainModels } from "./landing-orb-model-terrain";
import { orbCompactModels } from "./landing-orb-model-props";

const showcaseModels: Partial<Record<OrbMiniatureShape, () => Piece[]>> = {
  ...modelConfectionModels,
  ...modelReefModels,
  ...modelSpacecraftModels,
  ...modelTerrainModels,
};

function miniature(pieces: Piece[], shadeBase = false) {
  const ordered = pieces
    .map((piece) => ({
      ...piece,
      materialIndex: ORB_MODEL_FINISHES.indexOf(piece.finish ?? "matte"),
    }))
    .sort((a, b) => a.materialIndex - b.materialIndex);
  const parts = ordered.map(
    ({ geometry, color, position, rotation, scale, materialIndex }) => {
      if (scale) geometry.scale(...scale);
      if (rotation)
        geometry.applyQuaternion(
          new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
        );
      if (position) geometry.translate(...position);
      if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
      const rgb = new THREE.Color(color);
      const vertices = geometry.getAttribute("position");
      const normals = geometry.getAttribute("normal");
      const count = vertices.count;
      const colors = new Float32Array(count * 3);
      for (let index = 0; index < count; index += 1) {
        const vx = vertices.getX(index);
        const vy = vertices.getY(index);
        const vz = vertices.getZ(index);
        const ny = normals ? normals.getY(index) : 0.5;
        const heightAO =
          shadeBase && materialIndex === 0
            ? 0.74 + 0.26 * THREE.MathUtils.smoothstep(vy, -0.05, 0.58)
            : 0.88 + 0.12 * THREE.MathUtils.smoothstep(vy, -0.05, 0.45);
        const hemiShade = 0.86 + 0.17 * THREE.MathUtils.clamp((ny + 1) * 0.5, 0, 1);
        const grainWave = Math.sin(vx * 19.3 + vy * 31.7 + vz * 23.1);
        const microGrain =
          materialIndex === 0 ? 1 + grainWave * 0.032 : 1 + grainWave * 0.012;
        const shade = heightAO * hemiShade * microGrain;
        const crownWarm = materialIndex === 0 && ny > 0.35 ? (ny - 0.35) * 0.045 : 0;
        colors[index * 3] = Math.min(1, rgb.r * (shade + crownWarm));
        colors[index * 3 + 1] = Math.min(1, rgb.g * (shade + crownWarm * 0.65));
        colors[index * 3 + 2] = Math.min(1, rgb.b * shade);
      }
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      if (!geometry.index) {
        const IndexArray = count <= 65_536 ? Uint16Array : Uint32Array;
        const indices = new IndexArray(count);
        for (let index = 0; index < count; index++) indices[index] = index;
        geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      }
      return geometry;
    },
  );
  const result = mergeGeometries(parts);
  if (result && ordered.some(({ materialIndex }) => materialIndex !== 0)) {
    let offset = 0;
    for (const [index, { materialIndex }] of ordered.entries()) {
      const count = parts[index].index!.count;
      const group = result.groups.at(-1);
      if (group?.materialIndex === materialIndex) group.count += count;
      else result.addGroup(offset, count, materialIndex);
      offset += count;
    }
  }
  for (const part of parts) part.dispose();
  if (!result) throw Error("Invalid landing miniature geometry.");
  return result;
}

function cedar(snow: boolean): Piece[] {
  return [
    branch([0, -0.09, 0], [0.025, 0.92, -0.01], 0.115, 0.032, "#6c4b37"),
    ...[0.24, 0.43, 0.61, 0.77].map((y, index) =>
      lathe(
        [
          [0, -0.05],
          [0.39 - index * 0.068, 0],
          [0.27 - index * 0.048, 0.14],
          [0, 0.34 - index * 0.02],
        ],
        snow
          ? ["#5a868e", "#8abcc0", "#bce0e0", "#eefbf8"][index]
          : ["#27664e", "#3d8660", "#68ad72", "#a8cb78"][index],
        [
          index % 2 ? 0.035 : -0.018,
          y,
          index % 2 ? -0.015 : 0.022,
        ],
        8,
      ),
    ),
  ];
}

function sprig(short: boolean): Piece[] {
  return bands(5).map((angle, i) => ({
    geometry: new THREE.SphereGeometry(1, 6, 4),
    scale: [0.13, short ? 0.31 : 0.5, 0.055],
    rotation: [0.63, angle, 0],
    position: [
      Math.cos(angle) * 0.15,
      short ? 0.19 : 0.34,
      Math.sin(angle) * 0.15,
    ],
    color: (short
      ? ["#609a59", "#91ba58", "#c3cf69"]
      : ["#216a61", "#3ca98f", "#92d7a0"])[i % 3],
  }));
}

function shards(colors: readonly string[]): Piece[] {
  return bands(4).map((angle, i) => {
    const height = [0.96, 0.63, 0.76, 0.45][i];
    return lathe(
      [
        [0, 0],
        [0.17, 0],
        [0.16, height * 0.72],
        [0, height],
      ],
      colors[i % colors.length],
      [Math.cos(angle) * 0.23, 0, Math.sin(angle) * 0.23],
      5,
      [Math.sin(angle) * 0.32, angle, Math.cos(angle) * 0.29],
    );
  });
}

function researchDome(colors: readonly string[]): Piece[] {
  return [
    lathe(
      [
        [0, -0.04],
        [0.71, -0.04],
        [0.77, 0.05],
        [0.64, 0.21],
        [0, 0.21],
      ],
      colors[0],
    ),
    oval([0, 0.22, 0], [0.59, 0.45, 0.59], colors[1], 16),
    ring([0, 0.28, 0], 0.58, 0.043, colors[2]),
    ring([0, 0.16, 0], 0.7, 0.045, colors[2]),
    ...bands(8).map((angle) =>
      oval(
        [Math.sin(angle) * 0.55, 0.27, Math.cos(angle) * 0.55],
        [0.085, 0.09, 0.085],
        colors[3],
        7,
      ),
    ),
    branch([0, 0.55, 0], [0, 0.96, 0], 0.054, 0.026, colors[2]),
    oval([0, 0.96, 0], [0.085, 0.073, 0.085], colors[3], 8),
  ];
}

function satellite(): Piece[] {
  const solar: Piece[] = [];
  for (const side of [-1, 1]) {
    solar.push(
      branch(
        [side * 0.25, 0.5, 0],
        [side * 1.18, 0.5, 0],
        0.041,
        0.041,
        "#d7c29c",
      ),
    );
    solar.push(plate([side * 0.86, 0.47, 0], [0.63, 0.087, 0.58], "#a6bddb"));
    for (const section of [0, 1, 2])
      for (const lane of [-1, 1])
        solar.push(
          plate(
            [side * (0.65 + 0.2 * section), 0.523, lane * 0.145],
            [0.18, 0.026, 0.249],
            section % 2 ? "#556ec3" : "#394f9f",
          ),
        );
  }
  return [
    oval([0, 0.5, 0], [0.36, 0.32, 0.47], "#efcea3", 14),
    ring([0, 0.51, 0.31], 0.245, 0.04, "#fff6d0", [0, 0, 0]),
    oval([0, 0.52, 0.42], [0.14, 0.14, 0.08], "#a8dde6"),
    branch([0, 0.73, 0.025], [0, 1.05, 0.22], 0.05, 0.028, "#e3d6ba"),
    lathe(
      [
        [0, 0.04],
        [0.12, 0],
        [0.23, 0.07],
        [0.28, 0.19],
        [0.19, 0.115],
        [0, 0.075],
      ],
      "#e5ecf2",
      [0, 1.02, 0.24],
      12,
      [0.65, 0, 0],
    ),
    ...solar,
  ];
}

const models = {
  cedar: () => cedar(false),
  "snow-conifer": () => cedar(true),
  "fern-spray": () => sprig(true),
  kelp: () => sprig(false),
  "root-bridge": (): Piece[] => [
    ...[-0.29, 0.29].flatMap((z) => [
      pipe(
        [
          [-1.05, 0.08, z],
          [-0.64, 0.45, z],
          [0, 0.63, z],
          [0.64, 0.43, z],
          [1.05, 0.05, z],
        ],
        0.115,
        "#775440",
        18,
      ),
      pipe(
        [
          [-0.98, 0.21, z],
          [-0.55, 0.69, z],
          [0, 0.83, z],
          [0.55, 0.67, z],
          [0.98, 0.18, z],
        ],
        0.046,
        "#b69562",
        18,
      ),
    ]),
    ...Array.from({ length: 9 }, (_, index) => {
      const x = (index - 4) * 0.215;
      const y = 0.59 - x * x * 0.43;
      return plate(
        [x, y, 0],
        [0.18, 0.11, 0.68],
        index % 2 ? "#c4a675" : "#ad8864",
        [0, 0, -x * 0.62],
      );
    }),
    ...[-1, 1].flatMap((side) => [
      facet([side * 0.92, 0.085, 0.05], [0.35, 0.24, 0.48], "#7a9670"),
      oval([side * 0.98, 0.28, 0.23], [0.26, 0.17, 0.19], "#80a862", 7),
      oval([side * 0.81, 0.24, -0.21], [0.22, 0.18, 0.25], "#5a8460", 7),
    ]),
  ],
  "wood-cottage": (): Piece[] => [
    lathe(
      [
        [0, 0],
        [0.34, 0],
        [0.34, 0.39],
        [0, 0.39],
      ],
      "#cb8a52",
      [0, 0, 0],
      7,
    ),
    lathe(
      [
        [0, 0.31],
        [0.46, 0.35],
        [0.39, 0.49],
        [0, 0.8],
      ],
      "#496f58",
      [0, 0, 0],
      7,
    ),
    oval([0, 0.19, 0.32], [0.11, 0.16, 0.035], "#f5d69a", 8),
  ],
  "pressure-dome": () =>
    researchDome(["#244b70", "#59cbd4", "#b9dfda", "#fff0b5"]),
  "ice-observatory": (): Piece[] => [
    lathe(
      [
        [0, -0.02],
        [0.73, -0.02],
        [0.7, 0.13],
        [0.5, 0.21],
        [0, 0.21],
      ],
      "#718fa5",
      undefined,
      8,
    ),
    lathe(
      [
        [0, 0.14],
        [0.52, 0.14],
        [0.48, 0.39],
        [0.34, 0.59],
        [0, 0.68],
      ],
      "#b6e9ec",
      undefined,
      8,
    ),
    ...bands(6).map((angle) =>
      branch(
        [Math.sin(angle) * 0.48, 0.17, Math.cos(angle) * 0.48],
        [Math.sin(angle) * 0.3, 0.58, Math.cos(angle) * 0.3],
        0.026,
        0.026,
        "#f4f6ec",
      ),
    ),
    branch([-0.19, 0.39, -0.28], [0.22, 0.94, 0.32], 0.13, 0.16, "#729ac1"),
    oval([0.22, 0.96, 0.34], [0.16, 0.12, 0.14], "#42748a", 11),
    oval([0.26, 1, 0.39], [0.101, 0.077, 0.071], "#d1f5ed", 9),
  ],
  habitat: () => researchDome(["#687385", "#e9e5dc", "#a7b8c8", "#7bb4d5"]),
  "coral-fan": (): Piece[] => [
    branch([0, 0, 0], [0.03, 0.48, 0], 0.092, 0.052, "#ee7f78"),
    ...bands(5).flatMap((angle, i) => {
      const mid = [
        Math.cos(angle) * 0.24,
        0.39 + (i % 2) * 0.07,
        Math.sin(angle) * 0.23,
      ] as const;
      const end = [
        Math.cos(angle) * 0.34,
        0.77 + (i % 3) * 0.06,
        Math.sin(angle) * 0.35,
      ] as const;
      return [
        branch([0, 0.17, 0], mid, 0.064, 0.042, "#f49388"),
        branch(mid, end, 0.042, 0.025, "#ffc998"),
        oval(end, [0.07, 0.075, 0.07], "#ffe2b5", 6),
      ];
    }),
  ],
  "reef-fish": (): Piece[] => [
    oval([0, 0.05, 0], [0.43, 0.19, 0.15], "#8cf0d9", 8),
    facet([-0.42, 0.08, 0], [0.27, 0.2, 0.06], "#ffc97d", [0, 0, 0.25]),
    oval([0.28, 0.09, 0.124], [0.047, 0.046, 0.025], "#25485d", 6),
  ],
  manta: (): Piece[] => [
    oval([0, 0.13, 0.02], [0.47, 0.12, 0.58], "#327da7", 14),
    ...[-1, 1].map((side) =>
      oval([side * 0.56, 0.15, 0.08], [0.63, 0.081, 0.36], "#70ccc7", 14),
    ),
    pipe(
      [
        [0, 0.11, -0.43],
        [0.12, 0.13, -0.85],
        [0.31, 0.21, -1.3],
      ],
      0.039,
      "#3f89b6",
    ),
    ...[-1, 1].map((side) =>
      oval([side * 0.23, 0.16, 0.43], [0.067, 0.05, 0.082], "#e9fcf1", 7),
    ),
  ],
  "frost-spires": () => shards(["#b5ebee", "#e5fbf5", "#7dadd7"]),
  "crystal-cluster": () => shards(["#b57de4", "#f0c9ef", "#8da8ee", "#c3e0f9"]),
  "ore-flowers": (): Piece[] => [
    facet([0, 0.15, 0], [0.36, 0.24, 0.3], "#69627f"),
    ...bands(5).map((angle, i) =>
      facet(
        [Math.sin(angle) * 0.21, 0.31, Math.cos(angle) * 0.2],
        [0.11, 0.17, 0.1],
        i % 2 ? "#87d0d3" : "#d0a9e6",
      ),
    ),
  ],
  "crystal-grotto": (): Piece[] => [
    pipe(
      [
        [-0.82, 0.08, -0.01],
        [-0.62, 0.58, 0],
        [-0.14, 0.91, 0.02],
        [0.37, 0.78, 0.01],
        [0.78, 0.09, 0],
      ],
      0.17,
      "#726883",
      16,
    ),
    pipe(
      [
        [-0.78, 0.19, 0.16],
        [-0.52, 0.61, 0.15],
        [-0.11, 0.79, 0.18],
        [0.34, 0.65, 0.14],
        [0.72, 0.15, 0.16],
      ],
      0.095,
      "#b283db",
      14,
    ),
    ...bands(9).map((angle, i) => {
      const x = Math.cos(angle) * 0.79;
      const z = Math.sin(angle) * 0.42 + 0.16;
      return lathe(
        [
          [0, 0],
          [0.15, 0],
          [0.15, 0.28 + (i % 3) * 0.11],
          [0, 0.5 + (i % 3) * 0.12],
        ],
        ["#af79ee", "#d8a7ea", "#8fd8e9"][i % 3],
        [x, 0.04, z],
        5,
        [Math.sin(angle) * 0.32, angle, -Math.cos(angle) * 0.3],
      );
    }),
  ],
  "sand-monument": (): Piece[] => [
    pipe(
      [
        [-0.83, 0.04, 0.2],
        [-0.63, 0.5, 0.07],
        [-0.27, 0.76, 0.02],
        [0.21, 0.75, -0.07],
        [0.55, 0.49, 0],
        [0.79, 0.05, 0.16],
      ],
      0.17,
      "#d69a61",
      18,
    ),
    pipe(
      [
        [-0.86, 0.14, 0.21],
        [-0.57, 0.59, 0.16],
        [-0.11, 0.83, 0.12],
        [0.34, 0.68, 0.11],
        [0.76, 0.2, 0.2],
      ],
      0.094,
      "#f7c083",
      14,
    ),
    ...[-1, 1].flatMap((side) => [
      facet([side * 0.77, 0.095, 0], [0.38, 0.23, 0.41], "#bf8155"),
      facet([side * 0.68, 0.2, 0.07], [0.27, 0.21, 0.34], "#edaf76", [
        0,
        0,
        side * 0.33,
      ]),
    ]),
  ],
  palm: (): Piece[] => [
    pipe(
      [
        [0, 0, 0],
        [0.07, 0.33, 0],
        [0.18, 0.73, 0.08],
      ],
      0.065,
      "#99744f",
    ),
    ...bands(6).map((angle, i) =>
      pipe(
        [
          [0.18, 0.73, 0.08],
          [0.18 + Math.sin(angle) * 0.27, 0.82, Math.cos(angle) * 0.26],
          [0.18 + Math.sin(angle) * 0.5, 0.6, Math.cos(angle) * 0.49],
        ],
        0.068,
        i % 2 ? "#76b277" : "#5a9067",
        6,
      ),
    ),
  ],
  "dune-ruin": (): Piece[] => [
    lathe(
      [
        [0, 0],
        [0.37, 0],
        [0.32, 0.14],
        [0.24, 0.19],
        [0.21, 0.51],
        [0.26, 0.54],
        [0.28, 0.62],
        [0, 0.62],
      ],
      "#e4ab76",
      undefined,
      8,
    ),
    ring([0, 0.18, 0], 0.27, 0.035, "#b17b51"),
    ring([0, 0.56, 0], 0.255, 0.034, "#f5c88c"),
  ],
  "lava-forge": (): Piece[] => [
    lathe(
      [
        [0, 0],
        [0.97, 0],
        [0.77, 0.26],
        [0.55, 0.48],
        [0.39, 0.69],
        [0.27, 0.64],
        [0.22, 0.36],
        [0, 0.34],
      ],
      "#884b3a",
      undefined,
      13,
    ),
    oval([0, 0.56, 0], [0.29, 0.059, 0.27], "#ff9846", 14),
    oval([0.02, 0.61, 0.01], [0.17, 0.08, 0.16], "#ffe3a0", 11),
    ...bands(7).map((angle, i) =>
      facet(
        [Math.sin(angle) * 0.47, 0.49, Math.cos(angle) * 0.47],
        [0.18, 0.22 + (i % 3) * 0.06, 0.15],
        i % 2 ? "#b9744d" : "#5d3d3e",
        [0, angle, 0.21],
      ),
    ),
    ...bands(7).map((angle, i) =>
      oval(
        [Math.sin(angle) * 0.27, 0.61 + 0.12 * i, Math.cos(angle) * 0.23],
        [0.044 + (i % 2) * 0.022, 0.067, 0.044],
        i % 2 ? "#ffd990" : "#f9b371",
        7,
      ),
    ),
  ],
  "basalt-cluster": () => shards(["#75483d", "#a3654c", "#5c4242"]),
  "ember-vent": (): Piece[] => [
    lathe(
      [
        [0, 0],
        [0.36, 0],
        [0.27, 0.32],
        [0.2, 0.42],
        [0.14, 0.35],
        [0, 0.24],
      ],
      "#85513f",
      undefined,
      8,
    ),
    oval([0, 0.37, 0], [0.12, 0.08, 0.12], "#ffad67", 8),
    oval([0.12, 0.56, 0], [0.064, 0.1, 0.065], "#ffd492", 7),
  ],
  "lunar-lander": (): Piece[] => [
    lathe(
      [
        [0, 0.26],
        [0.39, 0.26],
        [0.43, 0.53],
        [0.34, 0.77],
        [0.18, 0.91],
        [0, 0.92],
      ],
      "#eae4d5",
      undefined,
      12,
    ),
    ring([0, 0.48, 0], 0.403, 0.035, "#bca06c"),
    oval([0, 0.68, 0.32], [0.19, 0.107, 0.065], "#5a92bc", 9),
    ...bands(4).flatMap((angle) => {
      const x = Math.sin(angle);
      const z = Math.cos(angle);
      return [
        branch(
          [x * 0.35, 0.4, z * 0.35],
          [x * 0.66, 0.05, z * 0.66],
          0.043,
          0.031,
          "#b8a992",
        ),
        oval([x * 0.66, 0.055, z * 0.66], [0.15, 0.045, 0.15], "#d2c6af", 8),
      ];
    }),
    branch([0, 0.83, 0], [0, 1.16, 0], 0.035, 0.02, "#d5ba85"),
  ],
  dish: (): Piece[] => [
    branch([0, 0, 0], [0, 0.56, 0], 0.11, 0.065, "#888b9b"),
    lathe(
      [
        [0, 0],
        [0.13, -0.02],
        [0.36, 0.11],
        [0.48, 0.24],
        [0.35, 0.15],
        [0, 0.042],
      ],
      "#ece1c6",
      [0, 0.56, 0.02],
      15,
      [0.68, 0, -0.24],
    ),
    branch([0, 0.58, 0.08], [0.08, 0.76, 0.32], 0.036, 0.027, "#9ebecb"),
    oval([0.08, 0.76, 0.32], [0.064, 0.062, 0.064], "#438bb3", 8),
  ],
  "moon-rock": (): Piece[] => [
    facet([0, 0.16, 0], [0.46, 0.31, 0.38], "#92959c", [0.2, 1.1, 0]),
    facet([0.31, 0.12, 0.23], [0.24, 0.16, 0.2], "#c1b7a8", [0.1, 0.2, 0.2]),
    facet([-0.24, 0.09, 0.25], [0.15, 0.22, 0.1], "#747d8e"),
  ],
  "neon-core": (): Piece[] => [
    lathe(
      [
        [0, 0],
        [0.74, 0],
        [0.7, 0.18],
        [0.53, 0.24],
        [0.48, 0.55],
        [0.31, 0.69],
        [0, 0.69],
      ],
      "#405d80",
    ),
    oval([0, 0.79, 0], [0.28, 0.43, 0.28], "#6af5eb", 13),
    ring([0, 0.15, 0], 0.68, 0.042, "#b2e8e3"),
    ring([0, 0.82, 0], 0.42, 0.042, "#f7b8ec", [0.35, 0.2, 0.7]),
    ring([0, 0.82, 0], 0.49, 0.036, "#a9e6f1", [-0.46, 0.43, -0.37]),
    ...bands(5).map((angle) =>
      branch(
        [Math.sin(angle) * 0.48, 0.15, Math.cos(angle) * 0.48],
        [Math.sin(angle) * 0.37, 0.76, Math.cos(angle) * 0.37],
        0.035,
        0.07,
        "#889bd2",
      ),
    ),
  ],
  "node-beacon": (): Piece[] => [
    lathe(
      [
        [0, 0],
        [0.31, 0],
        [0.36, 0.14],
        [0.25, 0.29],
        [0.16, 0.33],
        [0, 0.33],
      ],
      "#44607f",
      undefined,
      8,
    ),
    ring([0, 0.15, 0], 0.31, 0.052, "#6bd5db"),
    oval([0, 0.35, 0], [0.15, 0.16, 0.15], "#edacd8", 8),
  ],
  relay: (): Piece[] => [
    branch([0, 0, 0], [0, 0.57, 0], 0.14, 0.072, "#5c78a1"),
    ring([0, 0.57, 0], 0.26, 0.055, "#76ddd8", [0.2, 0, 0.18]),
    oval([0, 0.58, 0.03], [0.097, 0.097, 0.097], "#f0b6e5", 7),
  ],
  "circuit-chip": (): Piece[] => [
    facet([0, 0.11, 0], [0.41, 0.17, 0.31], "#5c75a1"),
    facet([0.02, 0.23, 0], [0.24, 0.16, 0.21], "#8be6dc"),
  ],
  cupcake: (): Piece[] => [
    lathe(
      [
        [0, 0],
        [0.39, 0],
        [0.5, 0.38],
        [0, 0.43],
      ],
      "#bf6073",
    ),
    ring([0, 0.37, 0], 0.49, 0.072, "#f4c58d"),
    ...[0.46, 0.63, 0.78].map((y, i) =>
      oval(
        [0, y, 0],
        [0.52 - i * 0.115, 0.165, 0.49 - i * 0.106],
        i % 2 ? "#ff9bb7" : "#fff1d2",
        12,
      ),
    ),
    oval([0, 0.99, 0], [0.12, 0.135, 0.12], "#cb4f7b", 9),
    ...bands(6).map((angle, i) =>
      oval(
        [
          Math.cos(angle) * 0.43,
          0.53 + (i % 2) * 0.075,
          Math.sin(angle) * 0.41,
        ],
        [0.041, 0.037, 0.045],
        i % 2 ? "#75bbc2" : "#dd6186",
        6,
      ),
    ),
  ],
  bonbon: (): Piece[] => [
    oval([0, 0.19, 0], [0.31, 0.24, 0.29], "#f0a1bb", 8),
    oval([0, 0.34, 0.04], [0.22, 0.1, 0.23], "#fae6c9", 8),
    facet([0.09, 0.42, 0.08], [0.064, 0.062, 0.054], "#70c4c6"),
  ],
  peppermint: (): Piece[] => [
    branch([0, 0, 0], [0, 0.52, 0], 0.045, 0.048, "#eed4aa"),
    oval([0, 0.58, 0], [0.33, 0.32, 0.092], "#fff2df", 13),
    ...bands(5).map((angle) =>
      oval(
        [Math.sin(angle) * 0.15, 0.58 + Math.cos(angle) * 0.15, 0.085],
        [0.064, 0.105, 0.047],
        "#e76f9d",
        7,
      ),
    ),
    oval([0, 0.58, 0.11], [0.074, 0.066, 0.029], "#ed89a7", 7),
  ],
  berry: (): Piece[] => [
    lathe(
      [
        [0, 0],
        [0.17, 0.07],
        [0.29, 0.33],
        [0.27, 0.49],
        [0.12, 0.55],
        [0, 0.55],
      ],
      "#d9678d",
      undefined,
      9,
    ),
    ...bands(5).map((angle) =>
      oval(
        [Math.sin(angle) * 0.16, 0.52, Math.cos(angle) * 0.16],
        [0.12, 0.07, 0.12],
        "#9bb779",
        6,
      ),
    ),
    oval([0.07, 0.37, 0.24], [0.039, 0.045, 0.02], "#ffe0b7", 6),
  ],
  "ring-satellite": satellite,
  "cloud-buoy": (): Piece[] => [
    oval([0, 0.27, 0], [0.51, 0.22, 0.38], "#e5c8e8", 10),
    oval([-0.22, 0.41, 0.06], [0.34, 0.25, 0.28], "#f3d6ec", 10),
    oval([0.25, 0.39, 0], [0.3, 0.2, 0.29], "#ecbdda", 10),
    ring([0, 0.18, 0], 0.47, 0.044, "#f2c28d"),
  ],
  balloon: (): Piece[] => [
    oval([0, 0.56, 0], [0.28, 0.38, 0.28], "#f0b8c0", 10),
    ring([0, 0.46, 0], 0.267, 0.043, "#fce0aa"),
    branch([0, 0.09, 0], [0, 0.23, 0], 0.075, 0.049, "#d2b0a8"),
    oval([0, 0.065, 0], [0.1, 0.082, 0.095], "#e6d6d8", 7),
  ],
} satisfies Record<OrbMiniatureShape, () => Piece[]>;

export function orbMiniatureGeometry(
  shape: OrbMiniatureShape,
  compact = false,
  showcase = false,
): Geometry {
  const detailedModel =
    showcase && !compact ? showcaseModels[shape] : undefined;
  if (detailedModel) {
    const floats =
      shape === "manta" || shape === "ring-satellite" || shape === "balloon";
    return miniature(detailedModel(), !floats);
  }
  const compactModel = compact ? orbCompactModels[shape] : undefined;
  if (compactModel) return miniature(compactModel());
  const pieces = models[shape]();
  if (!compact) return miniature(pieces);

  // The smallest surface props occupy only a few screen pixels. Keep their
  // main volumes and contrasting colors with fewer triangles in live WebGL.
  const ranked = pieces
    .map((piece) => {
      const { geometry, position, scale, rotation } = piece;
      geometry.computeBoundingBox();
      const transform = new THREE.Matrix4().compose(
        point(position ?? [0, 0, 0]),
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(...(rotation ?? [0, 0, 0])),
        ),
        point(scale ?? [1, 1, 1]),
      );
      const bounds = geometry.boundingBox!.applyMatrix4(transform);
      const size = bounds.getSize(new THREE.Vector3());
      return {
        bounds,
        size,
        color: piece.color,
        volume: size.x * size.y * size.z,
      };
    })
    .sort((a, b) => b.volume - a.volume);
  for (const { geometry } of pieces) geometry.dispose();
  const first = ranked[0];
  const accent = ranked.find((piece) => piece.color !== first.color)!;
  return miniature(
    [first, accent].map(({ bounds, size, color }, index) => ({
      geometry:
        index === 0
          ? new THREE.OctahedronGeometry(1)
          : new THREE.TetrahedronGeometry(1),
      position: bounds.getCenter(new THREE.Vector3()).toArray(),
      scale: size.multiplyScalar(0.58).toArray(),
      color,
    })),
  );
}
