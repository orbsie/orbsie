import * as THREE from "three";
import type { OrbMiniatureShape, OrbVector } from "./landing-orb-art-types";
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
  withOrbFinishes,
  type Piece,
} from "./landing-orb-model-parts";

type Profile = readonly (readonly [number, number])[];

function molding(
  outline: Profile,
  depth: number,
  color: string,
  position?: OrbVector,
  bevel = 0,
  rotation?: OrbVector,
): Piece {
  const shape = new THREE.Shape(
    outline.map(([x, y]) => new THREE.Vector2(x, y)),
  );
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
  }).translate(0, 0, -depth / 2);
  return { geometry, color, position, rotation };
}

function trimBetween(
  start: OrbVector,
  end: OrbVector,
  width: number,
  depth: number,
  color: string,
): Piece {
  const a = point(start);
  const b = point(end);
  const line = b.clone().sub(a);
  return {
    geometry: new THREE.BoxGeometry(
      width,
      line.length(),
      depth,
    ).applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        line.normalize(),
      ),
    ),
    color,
    position: a.lerp(b, 0.5).toArray(),
  };
}

function knotwood(
  points: OrbVector[],
  radius: readonly [number, number, number],
  color: string,
  segments: number,
): Piece {
  const path = new THREE.CatmullRomCurve3(points.map(point));
  const sides = 7;
  const geometry = new THREE.TubeGeometry(path, segments, 1, sides);
  const positions = geometry.getAttribute("position");
  const vertex = new THREE.Vector3();

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const center = path.getPointAt(t);
    const endRadius = THREE.MathUtils.lerp(radius[0], radius[2], t);
    const bulge = Math.sin(Math.PI * t);
    const taper = THREE.MathUtils.lerp(endRadius, radius[1], bulge);
    for (let j = 0; j <= sides; j++) {
      const theta = ((j % sides) / sides) * Math.PI * 2;
      const grain =
        1 +
        0.12 * Math.cos(3 * theta + 5 * t) +
        0.07 * Math.sin(5 * theta - 8 * t);
      const index = i * (sides + 1) + j;
      vertex.fromBufferAttribute(positions, index).sub(center);
      vertex.multiplyScalar(taper * grain).add(center);
      positions.setXYZ(index, vertex.x, vertex.y, vertex.z);
    }
  }
  geometry.computeVertexNormals();
  const normals = geometry.getAttribute("normal");
  const other = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const start = i * (sides + 1);
    const end = start + sides;
    vertex.fromBufferAttribute(normals, start);
    other.fromBufferAttribute(normals, end);
    vertex.add(other).normalize();
    normals.setXYZ(start, vertex.x, vertex.y, vertex.z);
    normals.setXYZ(end, vertex.x, vertex.y, vertex.z);
  }
  return { geometry, color };
}

const bark = "#67432f";
const darkWood = "#503126";
const woodGrain = "#a47347";
const moss = ["#426238", "#6e8545", "#9a9e53"];

function pathLantern(x: number, y: number, z: number): Piece[] {
  const copper = "#9d6739";
  return [
    lathe(
      [
        [0, 0],
        [0.045, 0],
        [0.046, 0.027],
        [0, 0.036],
      ],
      darkWood,
      [x, y, z],
      6,
    ),
    lathe(
      [
        [0.033, 0.02],
        [0.04, 0.049],
        [0.029, 0.092],
      ],
      "#ffd88c",
      [x, y, z],
      6,
    ),
    lathe(
      [
        [0.047, 0.089],
        [0.048, 0.1],
        [0.022, 0.125],
        [0, 0.127],
      ],
      copper,
      [x, y, z],
      6,
    ),
    ...bands(3).map((a) =>
      branch(
        [x + Math.cos(a) * 0.037, y + 0.023, z + Math.sin(a) * 0.037],
        [x + Math.cos(a) * 0.034, y + 0.098, z + Math.sin(a) * 0.034],
        0.006,
        0.006,
        darkWood,
      ),
    ),
  ];
}

function leafSpray(origin: OrbVector, reach: number, yaw: number): Piece[] {
  const [x, y, z] = origin;
  const at = (u: number, v: number): OrbVector => [
    x + Math.cos(yaw) * u,
    y + v,
    z - Math.sin(yaw) * u,
  ];
  // A folded leaf has two ridges so both faces remain visible edge-on.
  const leaf = new THREE.BufferGeometry();
  const outline: OrbVector[] = [
    [0, 0, 0],
    [0.38, -0.23, 0],
    [1, 0, 0],
    [0.59, 0.24, 0],
    [0.22, 0.19, 0],
  ];
  const vertices: OrbVector[] = [
    ...outline,
    [0.48, 0, 0.087],
    [0.48, 0, -0.04],
  ];
  leaf.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices.flat(), 3),
  );
  leaf.setAttribute(
    "uv",
    new THREE.Float32BufferAttribute(
      vertices.flatMap(([u, v]) => [u, v + 0.5]),
      2,
    ),
  );
  leaf.setIndex(
    outline.flatMap((_, i) => {
      const next = (i + 1) % outline.length;
      return [5, i, next, 6, next, i];
    }),
  );
  leaf.computeVertexNormals();

  const pieces = [
    pipe(
      [origin, at(reach * 0.48, reach * 0.35), at(reach, reach * 0.22)],
      0.012,
      moss[0],
      5,
    ),
  ];

  for (const [i, along] of [0.18, 0.39, 0.59, 0.75].entries()) {
    const length = reach * (0.57 - i * 0.075);
    for (const side of [-1, 1]) {
      pieces.push({
        geometry: leaf.clone(),
        scale: [length, length, length],
        color: moss[(i + (side + 1) / 2) % moss.length],
        position: at(
          reach * along,
          reach * (0.2 + 0.12 * Math.sin(along * Math.PI)),
        ),
        rotation: [side * 0.63, yaw + side * 0.87, 0.3 + side * 0.19],
      });
    }
  }
  leaf.dispose();
  return pieces;
}

function rootBridge(): Piece[] {
  const deckY = (x: number) => 0.69 - 0.57 * x * x;
  const postXs = [-0.85, -0.56, -0.19, 0.19, 0.56, 0.85];
  const plank: Profile = [
    [-0.055, -0.022],
    [0.055, -0.022],
    [0.055, 0.022],
    [-0.055, 0.022],
  ];
  const pieces: Piece[] = [];

  for (const side of [-1, 1]) {
    const z = side * 0.267;
    pieces.push(
      knotwood(
        [
          [-0.954, 0.015, z * 1.22],
          [-0.7, 0.27, z * 1.06],
          [-0.43, 0.475, z],
          [0.025, 0.55, z * 0.93],
          [0.48, 0.435, z],
          [0.73, 0.22, z * 1.13],
          [0.955, 0.012, z * 1.43],
        ],
        [0.065, 0.128, 0.055],
        bark,
        18,
      ),
      knotwood(
        [
          [-0.948, 0.075, z * 1.53],
          [-0.71, 0.36, z * 1.38],
          [-0.39, 0.528, z * 1.48],
          [0.01, 0.503, z * 1.24],
          [0.44, 0.476, z * 1.38],
          [0.73, 0.27, z * 1.47],
          [0.94, 0.052, z * 1.9],
        ],
        [0.031, 0.052, 0.019],
        woodGrain,
        15,
      ),
      knotwood(
        [
          [-0.96, 0.06, z * 0.65],
          [-0.62, 0.26, z * 0.84],
          [-0.34, 0.407, z * 1.09],
          [0.04, 0.439, z * 1.11],
          [0.45, 0.333, z * 1.06],
          [0.73, 0.15, z * 1.42],
          [0.93, 0.018, z * 1.32],
        ],
        [0.035, 0.066, 0.027],
        darkWood,
        13,
      ),
    );

    // The lower roots alternate across the stringers, leaving open space below the span.
    for (const x of [-0.56, -0.04, 0.48]) {
      pieces.push(
        knotwood(
          [
            [x - 0.13, deckY(x - 0.13) - 0.09, side * 0.29],
            [
              x + side * 0.055,
              deckY(x) - (side > 0 ? 0.29 : 0.23),
              side * 0.087,
            ],
            [x + 0.24, deckY(x + 0.24) - 0.11, -side * 0.305],
          ],
          [0.025, 0.061, 0.03],
          side > 0 ? "#875c3c" : darkWood,
          8,
        ),
      );
    }

    const railZ = side * 0.31;
    for (const [i, x] of postXs.entries()) {
      const bottom = deckY(x) - 0.087;
      const top = deckY(x) + 0.22;
      pieces.push(
        branch(
          [x, bottom, railZ * 0.96],
          [x, top, railZ],
          0.031,
          0.022,
          darkWood,
        ),
        facet([x, top, railZ], [0.033, 0.024, 0.034], "#bc925b"),
        plate([x, bottom + 0.043, railZ], [0.084, 0.08, 0.084], "#855636"),
        branch(
          [x, bottom + 0.046, railZ],
          [x, bottom + 0.046, railZ + side * 0.057],
          0.019,
          0.015,
          "#d9ad73",
        ),
      );

      const next = postXs[i + 1];
      if (next === undefined) continue;
      const middle = (x + next) / 2;
      for (const [height, dip, color] of [
        [0.078, 0.041, "#b98e54"],
        [0.172, 0.047, "#e0b673"],
      ] as const) {
        pieces.push(
          pipe(
            [
              [x, deckY(x) + height, railZ],
              [
                middle,
                (deckY(x) + deckY(next)) / 2 + height - dip,
                railZ * 1.035,
              ],
              [next, deckY(next) + height, railZ],
            ],
            0.014,
            color,
            4,
          ),
        );
      }
    }

    for (const end of [-1, 1]) {
      const x = end * 0.75;
      const knotX = end * (side === end ? 0.52 : 0.63);
      pieces.push(
        facet(
          [end * 0.79, 0.011, side * 0.35],
          [0.205, 0.103, 0.249],
          "#696749",
          [0, end * 0.35, 0],
        ),
        facet(
          [end * 0.84, 0.077, side * 0.203],
          [0.155, 0.136, 0.207],
          "#7d7355",
          [0, side * 0.31, 0.18],
        ),
        knotwood(
          [
            [knotX, 0.43, side * 0.27],
            [x, 0.325, side * 0.34],
            [end * 0.735, 0.135, side * 0.49],
            [end * 0.94, 0.035, side * 0.63],
          ],
          [0.048, 0.104, 0.028],
          "#805335",
          9,
        ),
        knotwood(
          [
            [x, 0.28, side * 0.36],
            [end * 0.83, 0.171, side * 0.53],
            [end * 0.77, 0.071, side * 0.696],
            [end * 0.64, 0.015, side * 0.77],
          ],
          [0.052, 0.058, 0.011],
          darkWood,
          8,
        ),
        knotwood(
          [
            [x, 0.26, side * 0.37],
            [end * 0.67, 0.126, side * 0.41],
            [end * 0.57, 0.041, side * 0.5],
          ],
          [0.045, 0.057, 0.016],
          "#99653f",
          6,
        ),
        oval([knotX, 0.425, side * 0.377], [0.122, 0.091, 0.072], "#986340", 9),
        pipe(
          [
            [knotX - 0.096, 0.408, side * 0.427],
            [knotX - 0.047, 0.472, side * 0.438],
            [knotX + 0.052, 0.468, side * 0.438],
            [knotX + 0.068, 0.404, side * 0.435],
            [knotX - 0.01, 0.391, side * 0.452],
            [knotX - 0.036, 0.433, side * 0.454],
            [knotX + 0.02, 0.433, side * 0.454],
          ],
          0.013,
          darkWood,
          12,
        ),
        ...pathLantern(end * 0.85, deckY(0.85) + 0.215, railZ),
      );

      for (let i = 0; i < 4; i++) {
        const clumpX = end * (0.62 + i * 0.078);
        const clumpZ = side * (0.52 - (i % 2) * 0.11);
        const y = 0.12 + (i % 3) * 0.024;
        pieces.push(
          facet([clumpX, y, clumpZ], [0.096, 0.046, 0.082], moss[i % 3]),
          facet(
            [clumpX + 0.015, y + 0.05, clumpZ + side * 0.038],
            [0.044, 0.069, 0.022],
            moss[(i + 1) % 3],
            [side * 0.37, 0, end * 0.48],
          ),
        );
      }
    }
  }

  for (const end of [-1, 1]) {
    const onBank = (x: number, y: number, z: number): OrbVector => [
      end * x,
      y,
      end * z,
    ];
    pieces.push(
      knotwood(
        [
          onBank(1.12, 0.01, 0.57),
          onBank(0.91, 0.2, 0.49),
          onBank(1.01, 0.55, 0.53),
          onBank(0.87, 0.76, 0.52),
          onBank(0.55, 0.94, 0.43),
          onBank(0.27, 1.06, 0.36),
        ],
        [0.132, 0.103, 0.016],
        bark,
        16,
      ),
      knotwood(
        [
          onBank(0.96, 0.27, 0.51),
          onBank(0.92, 0.58, 0.59),
          onBank(0.99, 0.69, 0.59),
          onBank(1.14, 0.8, 0.51),
        ],
        [0.069, 0.063, 0.014],
        woodGrain,
        10,
      ),
      knotwood(
        [
          onBank(0.83, 0.79, 0.51),
          onBank(0.68, 0.78, 0.68),
          onBank(0.47, 0.84, 0.73),
        ],
        [0.048, 0.034, 0.011],
        "#89613d",
        7,
      ),
      ...leafSpray(onBank(0.63, 0.91, 0.44), 0.42, end > 0 ? 2.7 : -0.44),
      ...leafSpray(onBank(0.48, 0.98, 0.39), 0.33, end > 0 ? 1.94 : -1.2),
      ...leafSpray(onBank(1.035, 0.76, 0.54), 0.26, end > 0 ? 0.34 : -2.8),
      ...leafSpray(onBank(0.66, 0.16, -0.47), 0.35, end > 0 ? 3.42 : 0.28),
      ...pathLantern(...onBank(0.59, 0.75, 0.66)),
      branch(
        onBank(0.59, 0.89, 0.66),
        onBank(0.59, 0.872, 0.66),
        0.01,
        0.01,
        darkWood,
      ),
    );

    for (const [i, y] of [0.174, 0.116, 0.052].entries()) {
      pieces.push(
        plate(
          onBank(0.968 + i * 0.12, y - 0.033, 0),
          [0.143, 0.079 + i * 0.018, 0.665 - i * 0.027],
          darkWood,
        ),
        plate(
          onBank(0.968 + i * 0.12, y + 0.014, 0),
          [0.146, 0.028, 0.718 - i * 0.027],
          i % 2 ? "#bc8957" : "#dfb27b",
        ),
      );
    }
    const perchZ = -0.46;
    pieces.push(
      plate(onBank(0.89, 0.255, perchZ), [0.4, 0.07, 0.38], "#d2a16d"),
      trimBetween(
        onBank(0.69, 0.233, perchZ - 0.13),
        onBank(1.067, 0.019, perchZ - 0.13),
        0.058,
        0.058,
        darkWood,
      ),
      trimBetween(
        onBank(0.69, 0.233, perchZ + 0.13),
        onBank(1.067, 0.019, perchZ + 0.13),
        0.058,
        0.058,
        darkWood,
      ),
    );
    // The lookout sits on one bank and leaves the other approach clear.
    if (end > 0) {
      for (const x of [0.73, 1.052]) {
        for (const offset of [-0.144, 0.144]) {
          pieces.push(
            plate(
              onBank(x, 0.505, perchZ + offset),
              [0.063, 0.46, 0.063],
              bark,
            ),
          );
        }
      }
      pieces.push(
        plate(
          onBank(0.89, 0.43, perchZ - 0.16),
          [0.386, 0.074, 0.05],
          "#c59356",
        ),
        plate(
          onBank(0.89, 0.75, perchZ - 0.107),
          [0.48, 0.065, 0.265],
          "#315d49",
          [-0.47, 0, 0],
        ),
        plate(
          onBank(0.89, 0.75, perchZ + 0.107),
          [0.48, 0.065, 0.265],
          "#4f794f",
          [0.47, 0, 0],
        ),
        plate(onBank(0.89, 0.825, perchZ), [0.503, 0.047, 0.059], "#284a3c"),
        plate(
          onBank(0.89, 0.48, perchZ - 0.135),
          [0.091, 0.123, 0.082],
          "#ffb961",
        ),
      );
    }
  }

  const decking = ["#d0a678", "#bf8756", "#ae744a", "#d9ae7a", "#c99b69"];
  for (let i = 0; i < 15; i++) {
    const x = (i - 7) * 0.126;
    const tilt = Math.atan(-1.14 * x);
    const y = deckY(x);
    pieces.push(
      molding(
        plank,
        i % 4 === 0 ? 0.626 : 0.597,
        decking[i % decking.length],
        [x, y, 0],
        0.005,
        [0, 0, tilt],
      ),
    );
    if (i % 3 === 1) {
      pieces.push(
        plate([x, y - 0.057, 0], [0.068, 0.052, 0.723], darkWood, [0, 0, tilt]),
      );
    }
  }
  return pieces;
}

const cottageTimber = "#67432e";
const roofTiles = ["#355e50", "#3c6c59", "#517b60", "#4b786b", "#68906c"];
const roundedWindow: Profile = [
  [-0.1, -0.103],
  [0.1, -0.103],
  [0.1, 0.033],
  [0.069, 0.087],
  [0, 0.108],
  [-0.069, 0.087],
  [-0.1, 0.033],
];
const cottageDoor: Profile = [
  [-0.101, 0],
  [0.101, 0],
  [0.101, 0.205],
  [0.07, 0.256],
  [0, 0.28],
  [-0.07, 0.256],
  [-0.101, 0.205],
];

function cottageWindow(x: number, y: number, z: number, face: number): Piece[] {
  return [
    molding(roundedWindow, 0.044, "#573c2b", [x, y, z], 0.012),
    molding(
      roundedWindow.map(([u, v]) => [u * 0.76, v * 0.76]),
      0.012,
      "#ffc982",
      [x, y, z + face * 0.032],
      0.004,
    ),
    plate([x, y, z + face * 0.044], [0.017, 0.163, 0.015], cottageTimber),
    plate(
      [x, y + 0.009, z + face * 0.044],
      [0.151, 0.017, 0.015],
      cottageTimber,
    ),
    plate([x, y - 0.095, z + face * 0.029], [0.253, 0.032, 0.127], "#af7849"),
  ];
}

function cottageWing(
  origin: OrbVector,
  halfWidth: number,
  halfDepth: number,
  wall: number,
  rise: number,
  color: string,
): Piece[] {
  const [x, y, z] = origin;
  const eave = halfWidth + 0.069;
  const roof = wall + rise;
  const pieces = [
    molding(
      [
        [-halfWidth, 0],
        [halfWidth, 0],
        [halfWidth, wall],
        [0, roof],
        [-halfWidth, wall],
      ],
      halfDepth * 2,
      color,
      origin,
      0.014,
    ),
    molding(
      [
        [-eave, wall - 0.036],
        [0, roof + 0.064],
        [eave, wall - 0.036],
        [eave - 0.032, wall - 0.075],
        [0, roof - 0.012],
        [-eave + 0.032, wall - 0.075],
      ],
      2 * halfDepth + 0.145,
      roofTiles[0],
      origin,
      0.008,
    ),
    plate(
      [x, y + roof + 0.059, z],
      [0.071, 0.045, 2 * halfDepth + 0.169],
      "#839469",
    ),
    plate(
      [x, y + 0.015, z],
      [2 * halfWidth + 0.08, 0.06, 2 * halfDepth + 0.09],
      cottageTimber,
    ),
  ];
  for (const side of [-1, 1]) {
    for (const [i, t] of [0.28, 0.54, 0.81].entries()) {
      pieces.push(
        plate(
          [x + eave * t * side, y + roof + 0.081 - t * (rise + 0.1), z],
          [0.064, 0.031, 2 * halfDepth + 0.154],
          roofTiles[i + 1],
          [0, 0, -side * Math.atan2(rise + 0.1, eave)],
        ),
      );
    }
    for (const face of [-1, 1]) {
      const front = z + face * (halfDepth + 0.03);
      pieces.push(
        trimBetween(
          [x + side * eave, y + wall - 0.046, front + face * 0.044],
          [x, y + roof + 0.043, front + face * 0.044],
          0.055,
          0.04,
          "#ba865a",
        ),
        plate(
          [x + side * (halfWidth - 0.023), y + wall / 2, front],
          [0.048, wall, 0.044],
          cottageTimber,
        ),
        trimBetween(
          [x + side * (halfWidth - 0.045), y + wall - 0.016, front],
          [x + side * 0.069, y + wall - 0.091, front],
          0.029,
          0.025,
          "#996441",
        ),
      );
    }
  }
  pieces.push(
    ...cottageWindow(x - halfWidth * 0.48, y + 0.15, z + halfDepth + 0.019, 1),
    ...cottageWindow(x, y + wall * 0.54, z - halfDepth - 0.019, -1),
    molding(
      cottageDoor,
      0.046,
      cottageTimber,
      [x + halfWidth * 0.45, y + 0.029, z + halfDepth + 0.021],
      0.009,
    ),
    molding(
      cottageDoor.map(([u, v]) => [u * 0.78, v * 0.86]),
      0.013,
      "#477363",
      [x + halfWidth * 0.45, y + 0.03, z + halfDepth + 0.052],
      0.005,
    ),
    plate(
      [x + halfWidth * 0.45, y + 0.166, z + halfDepth + 0.066],
      [0.016, 0.19, 0.016],
      "#94a17a",
    ),
    ...pathLantern(
      x + halfWidth * 0.85,
      y + wall * 0.69,
      z + halfDepth + 0.062,
    ),
  );
  return pieces;
}

function woodCottage(): Piece[] {
  const gable: Profile = [
    [-0.45, 0.08],
    [0.45, 0.08],
    [0.45, 0.526],
    [0.29, 0.814],
    [0, 1.146],
    [-0.29, 0.814],
    [-0.45, 0.526],
  ];
  const pieces: Piece[] = [
    molding(gable, 0.824, "#edba75", undefined, 0.014),
    plate([0, 0.037, 0], [0.965, 0.13, 0.91], "#777362"),
    plate([0, 0.112, 0], [0.943, 0.054, 0.889], cottageTimber),
    plate([0, 0.572, 0], [1.078, 0.08, 0.885], cottageTimber),
    molding(
      [
        [-0.557, 0.544],
        [-0.365, 0.854],
        [0, 1.191],
        [0.365, 0.854],
        [0.557, 0.544],
        [0.475, 0.557],
        [0.3, 0.815],
        [0, 1.132],
        [-0.3, 0.815],
        [-0.475, 0.557],
      ],
      1.046,
      "#2d4e42",
      undefined,
      0.008,
    ),
    trimBetween([0, 1.194, -0.584], [0, 1.194, 0.584], 0.063, 0.061, "#829063"),
  ];

  for (const side of [-1, 1]) {
    const profile = [
      [0.527, 0.584],
      [0.44, 0.728],
      [0.348, 0.867],
      [0.236, 0.974],
      [0.112, 1.091],
      [0.006, 1.19],
    ];
    for (let row = 0; row < profile.length - 1; row++) {
      const [outerX, outerY] = profile[row];
      const [innerX, innerY] = profile[row + 1];
      const angle = side * Math.atan2(outerY - innerY, outerX - innerX);
      const width = Math.hypot(outerX - innerX, outerY - innerY);
      const shingle: Profile = [
        [-side * width * 0.58, -0.023],
        [side * width * 0.59, -0.016],
        [side * width * 0.59, 0.025],
        [-side * width * 0.53, 0.012],
      ];
      const rowOffset = row % 2 === 0 ? 0 : 0.037;
      for (let tile = 0; tile < 7; tile++) {
        const edge = rowOffset > 0 && tile === 6;
        const z = (tile - 3) * 0.155 + (edge ? 0.014 : rowOffset);
        pieces.push(
          molding(
            shingle,
            edge ? 0.097 : 0.142,
            roofTiles[(row * 3 + tile * 2 + (side + 1)) % roofTiles.length],
            [(side * (outerX + innerX)) / 2, (outerY + innerY) / 2 + 0.007, z],
            tile === 0 || tile === 6 ? 0.005 : 0,
            [0, 0, angle],
          ),
        );
      }
    }

    for (const y of [0.177, 0.249, 0.321, 0.393, 0.465, 0.527]) {
      pieces.push(
        plate(
          [side * 0.453, y, 0],
          [0.024, 0.061, 0.819],
          y % 0.2 < 0.1 ? "#d69456" : "#bb7947",
        ),
      );
    }
    for (const z of [-0.38, 0.38]) {
      pieces.push(
        plate([side * 0.458, 0.343, z], [0.067, 0.438, 0.067], cottageTimber),
      );
    }
    pieces.push(
      plate([side * 0.47, 0.353, 0], [0.031, 0.254, 0.285], cottageTimber),
      plate([side * 0.489, 0.353, 0], [0.016, 0.188, 0.205], "#f6c27d"),
      plate([side * 0.504, 0.353, 0], [0.02, 0.191, 0.028], cottageTimber),
      plate([side * 0.504, 0.353, 0], [0.02, 0.023, 0.205], cottageTimber),
      plate([side * 0.482, 0.246, 0], [0.122, 0.036, 0.316], "#a47148"),
    );
  }

  for (const face of [-1, 1]) {
    const z = face * 0.436;
    pieces.push(
      plate([0, 0.37, z], [0.846, 0.052, 0.04], cottageTimber),
      plate([0, 0.559, z], [0.952, 0.064, 0.051], cottageTimber),
      plate([0, 0.805, z], [0.053, 0.501, 0.035], cottageTimber),
    );
    for (const side of [-1, 1]) {
      pieces.push(
        trimBetween(
          [side * 0.519, 0.55, z * 1.22],
          [side * 0.35, 0.847, z * 1.22],
          0.067,
          0.043,
          "#95663e",
        ),
        trimBetween(
          [side * 0.35, 0.829, z * 1.22],
          [0, 1.174, z * 1.22],
          0.058,
          0.043,
          "#ac7848",
        ),
        trimBetween(
          [side * 0.06, 0.594, z],
          [side * 0.253, 0.825, z],
          0.036,
          0.037,
          cottageTimber,
        ),
        plate([side * 0.423, 0.294, z], [0.078, 0.479, 0.055], cottageTimber),
        ...cottageWindow(side * 0.247, 0.321, z, face),
      );
    }
    pieces.push(
      facet([0, 0.845, z + face * 0.02], [0.075, 0.094, 0.035], "#6a4a33"),
      facet([0, 0.845, z + face * 0.045], [0.047, 0.065, 0.016], "#ecc37c"),
      molding(cottageDoor, 0.045, cottageTimber, [0, 0.102, z], 0.012),
      molding(
        cottageDoor.map(([x, y]) => [x * 0.78, y * 0.89]),
        0.019,
        "#56755b",
        [0, 0.108, z + face * 0.04],
        0.004,
      ),
      plate([0, 0.205, z + face * 0.053], [0.014, 0.173, 0.015], "#435941"),
      facet(
        [-0.046 * face, 0.213, z + face * 0.066],
        [0.019, 0.018, 0.015],
        "#f3bc70",
      ),
      plate([0, 0.079, z + face * 0.072], [0.268, 0.063, 0.188], "#a68b71"),
      plate([0, 0.034, z + face * 0.125], [0.315, 0.051, 0.19], "#8b7964"),
    );

    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        pieces.push(
          facet(
            [side * (0.2 + i * 0.102), 0.063, z * 1.04],
            [0.063, 0.055, 0.058],
            ["#a79576", "#8c8272", "#b1a07d"][i],
          ),
        );
      }
      const x = side * 0.277;
      pieces.push(
        plate([x, 0.188, z + face * 0.051], [0.222, 0.055, 0.112], "#865338"),
        ...[-1, 0, 1].map((i) =>
          facet(
            [x + i * 0.062, 0.224, z + face * 0.071],
            [0.044, 0.041, 0.049],
            moss[(i + 2) % 3],
          ),
        ),
      );
    }
  }

  pieces.push(
    plate([0.289, 0.944, 0.237], [0.165, 0.39, 0.173], "#986c58"),
    plate([0.289, 1.143, 0.237], [0.196, 0.056, 0.203], "#bd8e6b"),
    lathe(
      [
        [0.078, 0],
        [0.081, 0.056],
        [0.05, 0.056],
        [0.045, 0.008],
        [0, 0.008],
      ],
      "#624c42",
      [0.289, 1.168, 0.237],
      6,
    ),
    ...[0.938, 1.01, 1.073].map((y, i) =>
      plate(
        [0.289 + ((i % 2) - 0.5) * 0.034, y, 0.237],
        [0.157, 0.017, 0.183],
        "#ba8e72",
      ),
    ),
  );

  for (const piece of pieces) {
    const [x, y, z] = piece.position ?? [0, 0, 0];
    piece.position = [x, y + 0.15, z];
  }

  pieces.push(
    molding(
      [
        [-0.6, -0.046],
        [0.57, -0.046],
        [0.655, 0.028],
        [0.49, 0.14],
        [-0.51, 0.14],
        [-0.65, 0.056],
      ],
      0.955,
      "#7e7865",
      [0, 0, 0],
      0.019,
    ),
    plate([0, 0.156, 0], [1.051, 0.061, 0.944], "#ab9474"),
    ...cottageWing(
      [-0.765, 0.147, 0.161],
      0.306,
      0.318,
      0.333,
      0.235,
      "#e8ac6b",
    ),
    ...cottageWing(
      [0.784, 0.346, -0.183],
      0.273,
      0.282,
      0.358,
      0.315,
      "#e7bc7d",
    ),
    plate(
      [-0.756, 0.074, 0.221],
      [0.75, 0.144, 0.837],
      "#77765f",
      [0, -0.055, 0],
    ),
    plate([-0.762, 0.142, 0.317], [0.78, 0.068, 0.805], "#b79b73"),
    plate([0.79, 0.122, -0.12], [0.711, 0.215, 0.77], "#817a62", [0, 0.09, 0]),
    plate([0.828, 0.333, 0.003], [0.755, 0.072, 0.833], "#ac7b51"),
    plate([0.84, 0.284, 0.362], [0.769, 0.09, 0.101], cottageTimber),
    ...leafSpray([-1.045, 0.15, 0.547], 0.219, -0.71),
    ...leafSpray([0.355, 0.157, -0.54], 0.259, 0.51),
  );

  for (const face of [-1, 1]) {
    const z = face * 0.5;
    pieces.push(
      molding(
        cottageDoor,
        0.044,
        cottageTimber,
        [0, 0.741, z - face * 0.055],
        0.011,
      ),
      molding(
        cottageDoor.map(([u, v]) => [u * 0.77, v * 0.85]),
        0.017,
        "#456654",
        [0, 0.743, z - face * 0.021],
        0.004,
      ),
      plate([0, 0.886, z - face * 0.006], [0.119, 0.087, 0.012], "#f6c887"),
      plate([0, 0.887, z + face * 0.003], [0.014, 0.101, 0.015], cottageTimber),
      plate([0, 0.713, z + face * 0.116], [0.269, 0.057, 0.267], "#ae7d4e"),
      plate([0, 0.842, z + face * 0.239], [0.27, 0.047, 0.048], cottageTimber),
      ...[-0.073, 0, 0.073].map((x) =>
        plate([x, 0.784, z + face * 0.239], [0.029, 0.142, 0.031], "#95623d"),
      ),
    );
    for (const [i, y] of [0.142, 0.093, 0.044].entries()) {
      pieces.push(
        plate(
          [0, y - 0.018, z + face * (0.108 + i * 0.078)],
          [0.359 + i * 0.028, 0.077, 0.158],
          i % 2 ? "#a4876a" : "#b39d7d",
        ),
      );
    }
    for (const side of [-1, 1]) {
      pieces.push(
        plate([side * 0.48, 0.716, z], [0.11, 0.09, 0.117], "#a8794e"),
        plate(
          [side * 0.306, 0.712, z + face * 0.116],
          [0.376, 0.057, 0.267],
          "#ae7d4e",
        ),
        plate(
          [side * 0.307, 0.842, z + face * 0.239],
          [0.372, 0.047, 0.048],
          cottageTimber,
        ),
        trimBetween(
          [side * 0.405, 0.576, z],
          [side * 0.405, 0.698, z + face * 0.22],
          0.053,
          0.04,
          cottageTimber,
        ),
        ...[0.158, 0.255, 0.352, 0.452].map((x) =>
          plate(
            [side * x, 0.784, z + face * 0.239],
            [0.029, 0.142, 0.031],
            "#95623d",
          ),
        ),
      );
    }
  }

  for (const x of [0.535, 1.144]) {
    pieces.push(
      plate([x, 0.169, 0.367], [0.078, 0.275, 0.083], cottageTimber),
      trimBetween(
        [x, 0.082, 0.105],
        [x, 0.305, 0.379],
        0.055,
        0.054,
        "#916044",
      ),
      plate([x, 0.437, 0.36], [0.043, 0.183, 0.047], cottageTimber),
    );
  }
  for (let i = 0; i < 4; i++) {
    const z = 0.418 + i * 0.099;
    pieces.push(
      plate(
        [0.904, 0.31 - i * 0.078, z],
        [0.319, 0.047, 0.126],
        i % 2 ? "#a87a51" : "#cc9a64",
      ),
    );
  }
  for (const x of [0.772, 1.033]) {
    pieces.push(
      trimBetween(
        [x, 0.29, 0.409],
        [x, 0.055, 0.768],
        0.044,
        0.042,
        cottageTimber,
      ),
      trimBetween([x, 0.513, 0.37], [x, 0.235, 0.752], 0.038, 0.037, "#b78654"),
      plate([x, 0.129, 0.752], [0.045, 0.224, 0.05], cottageTimber),
    );
  }
  pieces.push(
    plate([0.633, 0.512, 0.359], [0.238, 0.042, 0.042], cottageTimber),
    plate([0.596, 0.422, 0.341], [0.139, 0.085, 0.153], "#a56943"),
    ...leafSpray([0.586, 0.472, 0.342], 0.165, 1.02),
    knotwood(
      [
        [-1.01, 0.012, -0.423],
        [-0.947, 0.39, -0.416],
        [-0.992, 0.731, -0.49],
        [-0.881, 1.035, -0.438],
      ],
      [0.092, 0.068, 0.014],
      bark,
      15,
    ),
    ...leafSpray([-0.991, 0.767, -0.489], 0.332, -1.26),
    ...leafSpray([-0.919, 0.914, -0.458], 0.33, 0.85),
    ...leafSpray([-0.891, 1.014, -0.448], 0.27, -2.89),
  );
  return pieces;
}

const sandstone = ["#ce9463", "#dea876", "#edbb8a", "#e7ad77", "#c88a60"];
const stoneShadow = "#aa6e4d";
const carvedStone = "#ffd1a0";
const glazedTeal = "#3c9d97";
const paleTeal = "#86d6bf";

function stoneLayer(
  origin: OrbVector,
  size: OrbVector,
  color: string,
  yaw: number,
  seed: number,
): Piece {
  const [width, height, depth] = size;
  const shear = Math.sin(seed * 2.8) * 0.12;
  return molding(
    [
      [-0.47 * width, -0.23 * height],
      [(-0.36 + shear) * width, -0.5 * height],
      [0.34 * width, -0.48 * height],
      [0.5 * width, -0.13 * height],
      [0.43 * width, 0.27 * height],
      [(0.22 + shear) * width, 0.46 * height],
      [-0.11 * width, 0.38 * height],
      [-0.34 * width, 0.5 * height],
      [-0.5 * width, 0.08 * height],
    ],
    depth,
    color,
    origin,
    Math.min(0.024, height * 0.13),
    [0, yaw, Math.sin(seed * 3.2) * 0.045],
  );
}

function rockGate(
  origin: OrbVector,
  opening: readonly [halfWidth: number, spring: number, rise: number],
  wall: number,
  depth: number,
  color: string,
): Piece[] {
  const [x, y, z] = origin;
  const [width, spring, rise] = opening;
  const outer = width + wall;
  const top = spring + rise;
  const throat: Profile = [
    [-width, 0],
    [-width, spring],
    [-width * 0.79, spring + rise * 0.66],
    [-width * 0.41, spring + rise * 0.92],
    [0, top],
    [width * 0.44, spring + rise * 0.89],
    [width * 0.81, spring + rise * 0.59],
    [width, spring],
    [width, 0],
  ];
  const pieces = [
    molding(
      [
        ...throat,
        [outer, 0],
        [outer * 0.94, top * 0.82],
        [outer * 0.77, top + wall * 0.63],
        [outer * 0.13, top + wall],
        [-outer * 0.54, top + wall * 0.82],
        [-outer * 0.89, top + wall * 0.46],
        [-outer, top * 0.38],
        [-outer, 0],
      ],
      depth,
      color,
      origin,
      0.011,
    ),
  ];

  for (const face of [-1, 1]) {
    const front = z + face * (depth / 2 + 0.018);
    for (const side of [-1, 1]) {
      pieces.push(
        molding(
          [
            [0, 0],
            [0.05, 0],
            [0.056, spring + 0.021],
            [0.018, spring + 0.027],
            [0, spring],
          ],
          0.055,
          carvedStone,
          [x + side * width, y, front],
          0.005,
          [0, side < 0 ? Math.PI : 0, 0],
        ),
        plate(
          [x + side * (width + 0.029), y + 0.025, front],
          [0.095, 0.05, 0.096],
          stoneShadow,
        ),
      );
    }
    for (let i = 0; i < 5; i++) {
      const trim = archWedge(
        (i * Math.PI) / 5 + 0.02,
        ((i + 1) * Math.PI) / 5 - 0.02,
        spring,
        [width * 0.98, rise * 0.96],
        [width + 0.045, rise + 0.047],
        0.046,
        i === 2 ? carvedStone : sandstone[(i + 1) % sandstone.length],
        front,
        0.004,
      );
      trim.position = [x, y, front];
      pieces.push(trim);
    }
  }
  return pieces;
}

function archWedge(
  from: number,
  to: number,
  spring: number,
  inner: readonly [number, number],
  outer: readonly [number, number],
  depth: number,
  color: string,
  z = 0,
  bevel = 0.003,
  chipped = false,
): Piece {
  const angles = [from, (from + to) / 2, to];
  const edge = (angle: number, rx: number, ry: number): [number, number] => [
    Math.cos(angle) * rx,
    spring + Math.sin(angle) * ry,
  ];
  const exterior = angles.map((angle) => edge(angle, ...outer));
  if (chipped) {
    const [x, y] = exterior[2];
    exterior[2] = [x - 0.018, y - 0.047];
  }
  return molding(
    [...exterior, ...angles.reverse().map((angle) => edge(angle, ...inner))],
    depth,
    color,
    [0, 0, z],
    bevel,
  );
}

function flutedColumn(
  x: number,
  z: number,
  height: number,
  radius: number,
): Piece[] {
  const y = 0.151;
  const shaft = new THREE.LatheGeometry(
    [
      new THREE.Vector2(radius, 0),
      new THREE.Vector2(radius * 0.89, height * 0.42),
      new THREE.Vector2(radius * 0.7, height),
    ],
    28,
  );
  const positions = shaft.getAttribute("position");
  for (let i = 0; i < positions.count; i++) {
    const azimuth = Math.atan2(positions.getX(i), positions.getZ(i));
    const groove = 0.88 + 0.12 * Math.cos(7 * azimuth);
    positions.setX(i, positions.getX(i) * groove);
    positions.setZ(i, positions.getZ(i) * groove);
  }
  shaft.computeVertexNormals();
  const normals = shaft.getAttribute("normal");
  for (let i = 0; i < 3; i++) {
    const start = new THREE.Vector3().fromBufferAttribute(normals, i);
    const end = new THREE.Vector3().fromBufferAttribute(
      normals,
      positions.count - 3 + i,
    );
    start.add(end).normalize();
    normals.setXYZ(i, start.x, start.y, start.z);
    normals.setXYZ(positions.count - 3 + i, start.x, start.y, start.z);
  }
  return [
    plate([x, 0.119, z], [radius * 2.55, 0.068, radius * 2.39], stoneShadow),
    lathe(
      [
        [radius * 1.12, 0],
        [radius * 1.11, 0.027],
        [radius * 0.88, 0.051],
      ],
      carvedStone,
      [x, y - 0.018, z],
      12,
    ),
    { geometry: shaft, position: [x, y + 0.014, z], color: "#edb77e" },
    lathe(
      [
        [radius * 0.71, 0],
        [radius * 0.99, 0.055],
        [radius * 1.08, 0.065],
      ],
      carvedStone,
      [x, y + height, z],
      10,
    ),
    plate(
      [x, y + height + 0.075, z],
      [radius * 2.6, 0.038, radius * 2.36],
      "#d19a72",
    ),
  ];
}

function sandMonument(): Piece[] {
  const spring = 0.536;
  const inner = [0.374, 0.399] as const;
  const outer = [0.592, 0.607] as const;
  const count = 11;
  const pieces: Piece[] = [
    plate([0, 0.024, 0], [1.644, 0.095, 1.137], stoneShadow),
    plate([0, 0.082, 0], [1.536, 0.077, 1.078], "#e4aa75"),
    plate([0, 0.111, 0], [0.68, 0.028, 1.37], "#bd845c"),
    plate([0, 0.061, 0], [0.82, 0.06, 1.544], "#d39a6a"),
  ];

  for (let i = 0; i < count; i++) {
    const step = Math.PI / count;
    const from = i * step;
    const to = from + step;
    pieces.push(
      archWedge(
        from + 0.005,
        to - 0.005,
        spring,
        inner,
        outer,
        0.743,
        sandstone[(i * 3 + 1) % sandstone.length],
      ),
    );
    for (const face of [-1, 1]) {
      pieces.push(
        archWedge(
          from + 0.01,
          to - 0.01,
          spring,
          [0.372, 0.398],
          [0.421, 0.457],
          0.027,
          carvedStone,
          face * 0.392,
        ),
        archWedge(
          from + 0.027,
          to - 0.027,
          spring,
          [0.512, 0.527],
          [0.561, 0.575],
          0.018,
          i === 5 ? paleTeal : "#b87953",
          face * 0.386,
        ),
      );
    }
  }

  for (const side of [-1, 1]) {
    for (let course = 0; course < 4; course++) {
      pieces.push(
        molding(
          [
            [0.371, -0.052],
            [0.77 - 0.016 * course, -0.052],
            [0.759 - 0.014 * course, 0.052],
            [0.37, 0.052],
          ].map(([x, y]): [number, number] => [x * side, y]),
          0.767 - 0.02 * course,
          sandstone[(course + (side + 1)) % sandstone.length],
          [0, 0.174 + course * 0.105, 0],
          0.005,
        ),
      );
    }
    for (const face of [-1, 1]) {
      const x = side * 0.62;
      const z = face * 0.411;
      pieces.push(
        ...flutedColumn(x, z, 0.35, 0.105),
        plate(
          [side * 0.415, 0.331, face * 0.37],
          [0.053, 0.382, 0.06],
          "#f3bb85",
        ),
        plate([x, 0.559, z], [0.279, 0.049, 0.192], "#bb7d55"),
        molding(
          [
            [-0.113, -0.062],
            [0.113, -0.062],
            [0.105, 0.054],
            [0.005, 0.084],
            [-0.108, 0.051],
          ],
          0.036,
          carvedStone,
          [x, 0.619, z],
          0.008,
        ),
        molding(
          [
            [0, -0.058],
            [0.106, 0.004],
            [0, 0.063],
            [-0.106, 0.004],
          ],
          0.02,
          glazedTeal,
          [x, 0.616, face * 0.448],
          0.003,
        ),
        facet([x, 0.621, face * 0.467], [0.032, 0.032, 0.011], paleTeal),
        facet(
          [side * 0.778, 0.116, face * 0.427],
          [0.136, 0.109, 0.128],
          sandstone[side > 0 ? 0 : 2],
          [0.22, side * 0.4, -side * 0.18],
        ),
      );
    }
  }

  for (const face of [-1, 1]) {
    const z = face * 0.4;
    for (let i = -2; i <= 2; i++) {
      const tile = 0.12;
      pieces.push(
        plate(
          [i * 0.137, 0.131, face * 0.506],
          [tile, 0.012, 0.275],
          i % 2 ? "#e7b07f" : "#f1c293",
        ),
        plate(
          [i * 0.137, 0.139, face * 0.637],
          [tile * 0.85, 0.008, 0.023],
          i % 2 ? "#407d78" : glazedTeal,
        ),
      );
    }
    pieces.push(
      molding(
        [
          [-0.085, -0.049],
          [0.085, -0.049],
          [0.119, 0.089],
          [0, 0.147],
          [-0.119, 0.089],
        ],
        0.042,
        carvedStone,
        [0, 1.049, z],
        0.009,
      ),
      molding(
        [
          [0, -0.044],
          [0.071, 0.039],
          [0, 0.103],
          [-0.071, 0.039],
        ],
        0.022,
        glazedTeal,
        [0, 1.049, face * 0.43],
        0.004,
      ),
      facet([0, 1.086, face * 0.452], [0.034, 0.047, 0.017], "#a0debc"),
      ...[-1, 1].map((side) =>
        trimBetween(
          [side * 0.098, 1.136, z],
          [side * 0.255, 1.084, z],
          0.033,
          0.035,
          "#f4be90",
        ),
      ),
    );
  }

  for (const side of [-1, 1]) {
    const x = side * 0.947;
    pieces.push(
      stoneLayer(
        [side * 0.949, 0.043, -0.012],
        [0.63, 0.149, 1.142],
        "#bd8a62",
        side * 0.07,
        2,
      ),
      stoneLayer(
        [side * 0.98, 0.115, -0.028],
        [0.568, 0.078, 0.954],
        "#e5b483",
        side * -0.052,
        3,
      ),
      ...rockGate(
        [x, 0.134, -0.016],
        [0.139, 0.225 + (side + 1) * 0.053, 0.139],
        0.14,
        0.646,
        "#b77f58",
      ),
      stoneLayer(
        [side * 0.978, side > 0 ? 0.724 : 0.603, -0.056],
        [0.527, 0.145, 0.739],
        "#dfaa77",
        side * -0.085,
        4,
      ),
      stoneLayer(
        [side * 0.951, side > 0 ? 0.833 : 0.714, -0.076],
        [0.436, 0.174, 0.625],
        "#c7875e",
        side * 0.09,
        5,
      ),
      stoneLayer(
        [side * 0.915, side > 0 ? 0.94 : 0.826, -0.108],
        [0.356, 0.102, 0.542],
        "#f1c28d",
        side * -0.13,
        8,
      ),
    );
    for (const face of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const y = 0.2 + i * 0.128;
        pieces.push(
          stoneLayer(
            [side * (1.171 - i * 0.018), y, face * (0.126 + i * 0.037)],
            [0.221 - i * 0.026, 0.149, 0.486 - i * 0.025],
            sandstone[(i + 1) % sandstone.length],
            side * face * 0.126,
            i + 6,
          ),
        );
      }
      pieces.push(
        plate([x, 0.105, face * 0.485], [0.354, 0.047, 0.199], "#e9b988"),
        plate([x, 0.061, face * 0.579], [0.395, 0.052, 0.17], sandstone[0]),
      );
    }
  }

  // Ribs and the raised central walk give the main arch a continuous interior.
  for (const z of [-0.221, 0.221]) {
    for (let i = 0; i < 7; i++) {
      pieces.push(
        archWedge(
          (i * Math.PI) / 7 + 0.011,
          ((i + 1) * Math.PI) / 7 - 0.011,
          spring,
          [0.35, 0.379],
          [0.386, 0.414],
          0.047,
          "#c58e68",
          z,
          0.006,
        ),
      );
    }
    for (const side of [-1, 1]) {
      pieces.push(
        plate([side * 0.36, 0.337, z], [0.045, 0.398, 0.051], "#c58e68"),
      );
    }
  }
  pieces.push(
    molding(
      [
        [-0.46, 0],
        [0.46, 0],
        [0.341, 0.137],
        [-0.339, 0.137],
      ],
      0.557,
      "#d3956d",
      [0, 1.075, 0],
      0.014,
    ),
    plate([0, 1.219, 0], [0.74, 0.045, 0.598], carvedStone),
    ...rockGate([0, 1.237, 0], [0.106, 0.087, 0.075], 0.08, 0.351, "#cb9168"),
    plate([0, 1.432, 0], [0.596, 0.067, 0.515], "#ddac7e"),
    molding(
      [
        [-0.389, 0],
        [-0.165, 0.176],
        [0.165, 0.176],
        [0.389, 0],
      ],
      0.661,
      "#213a86",
      [0, 1.435, 0],
      0.017,
    ),
    plate([0, 1.621, 0], [0.356, 0.048, 0.662], "#508dd2"),
    ...[-1, 1].flatMap((side) => [
      plate([side * 0.289, 1.517, 0], [0.311, 0.039, 0.647], "#315eb6", [
        0,
        0,
        -side * 0.632,
      ]),
      plate([side * 0.393, 1.451, 0], [0.075, 0.045, 0.697], "#4c80cd"),
    ]),
  );
  for (const face of [-1, 1]) {
    for (const [i, y] of [0.102, 0.054].entries()) {
      pieces.push(
        plate(
          [0, y, face * (0.651 + i * 0.091)],
          [0.766 + i * 0.084, 0.049, 0.165],
          i === 0 ? carvedStone : sandstone[1],
        ),
      );
    }
    for (const side of [-1, 1]) {
      pieces.push(
        plate(
          [side * 0.326, 0.196, face * 0.619],
          [0.085, 0.093, 0.25],
          "#b47c58",
        ),
        plate(
          [side * 0.326, 0.248, face * 0.619],
          [0.106, 0.032, 0.267],
          carvedStone,
        ),
        plate(
          [side * 0.284, 1.247, face * 0.279],
          [0.104, 0.074, 0.056],
          glazedTeal,
        ),
      );
    }
  }
  return pieces;
}

function duneRuin(): Piece[] {
  const pieces: Piece[] = [
    molding(
      [
        [-0.76, 0.014],
        [-0.611, -0.045],
        [0.469, -0.045],
        [0.778, 0.007],
        [0.585, 0.079],
        [-0.56, 0.096],
      ],
      0.573,
      "#c5976c",
      undefined,
      0.014,
    ),
    plate(
      [-0.431, 0.112, 0],
      [0.462, 0.109, 0.535],
      stoneShadow,
      [0, 0.08, -0.04],
    ),
    plate(
      [0.461, 0.097, 0.04],
      [0.333, 0.094, 0.461],
      "#b47c54",
      [0, -0.13, 0.04],
    ),
  ];
  for (let i = 0; i < 4; i++) {
    const y = 0.213 + i * 0.117;
    pieces.push(
      molding(
        [
          [-0.15, -0.055],
          [0.127, -0.057],
          [0.155, 0.02],
          [0.123, 0.055],
          [-0.14, 0.048],
        ],
        0.452 - i * 0.015,
        sandstone[(i + 1) % sandstone.length],
        [-0.439 + i * 0.006, y, 0],
        0.012,
        [0, 0.035 * (i - 1), -0.027 + i * 0.015],
      ),
    );
  }
  for (let i = 0; i < 3; i++) {
    pieces.push(
      molding(
        [
          [-0.13, -0.047],
          [0.132, -0.047],
          [0.121, 0.04],
          [0.027, 0.061],
          [-0.068, 0.025],
          [-0.142, 0.045],
        ],
        0.356 - i * 0.023,
        sandstone[i + 1],
        [0.49 - i * 0.009, 0.181 + 0.09 * i, 0.01],
        0.009,
        [0, -0.12, i * 0.03],
      ),
    );
  }
  for (let i = 0; i < 5; i++) {
    const from = Math.PI - (i + 1) * 0.267;
    const to = Math.PI - i * 0.267;
    pieces.push(
      archWedge(
        from + 0.013,
        to - 0.007,
        0.583,
        [0.315, 0.365],
        [0.594, 0.517],
        0.414 - 0.023 * i,
        sandstone[i],
        0,
        0.008,
        i === 4,
      ),
    );
    for (const face of [-1, 1]) {
      if (i === 4) continue;
      pieces.push(
        archWedge(
          from + 0.022,
          to - 0.019,
          0.583,
          [0.321, 0.375],
          [0.398, 0.431],
          0.039,
          i === 2 ? "#d69c6b" : carvedStone,
          face * (0.204 - i * 0.011),
          0.006,
        ),
      );
    }
  }
  for (const face of [-1, 1]) {
    pieces.push(
      ...flutedColumn(-0.537, face * 0.228, 0.343, 0.081),
      molding(
        [
          [-0.074, -0.031],
          [0.064, -0.044],
          [0.089, 0.017],
          [0, 0.068],
          [-0.076, 0.031],
        ],
        0.046,
        "#bd8155",
        [-0.4, 0.606, face * 0.222],
        0.008,
      ),
      molding(
        [
          [0, -0.036],
          [0.056, 0.01],
          [0, 0.041],
          [-0.036, 0.017],
        ],
        0.014,
        "#539889",
        [-0.4, 0.61, face * 0.254],
        0.005,
      ),
      facet([0.271, 0.098, face * 0.381], [0.194, 0.104, 0.101], "#d6a476", [
        0.35,
        face * 0.37,
        -0.34,
      ]),
      facet([-0.178, 0.074, face * 0.42], [0.114, 0.077, 0.119], "#b17d59", [
        0.21,
        face * 0.53,
        0.31,
      ]),
      facet([0.067, 0.081, face * 0.335], [0.11, 0.077, 0.085], "#efbb88"),
    );
  }
  pieces.push(
    molding(
      [
        [-0.122, -0.044],
        [0.133, -0.034],
        [0.089, 0.048],
        [0.025, 0.081],
        [-0.11, 0.055],
      ],
      0.264,
      "#e4ac7b",
      [0.27, 0.164, -0.322],
      0.01,
      [0.27, -0.59, -0.53],
    ),
    stoneLayer(
      [-0.716, 0.035, -0.074],
      [1.069, 0.152, 1.313],
      "#b28769",
      -0.12,
      11,
    ),
    stoneLayer(
      [0.691, 0.043, 0.123],
      [1.133, 0.136, 1.082],
      "#d6a377",
      0.11,
      12,
    ),
    ...rockGate(
      [0.873, 0.143, 0.049],
      [0.163, 0.306, 0.173],
      0.172,
      0.712,
      "#bf8865",
    ),
    stoneLayer(
      [0.856, 0.773, 0.015],
      [0.676, 0.138, 0.765],
      "#edb982",
      -0.055,
      8,
    ),
    stoneLayer(
      [1.002, 0.873, -0.054],
      [0.44, 0.158, 0.632],
      "#bc805a",
      0.13,
      3,
    ),
    stoneLayer(
      [1.015, 0.983, -0.116],
      [0.337, 0.131, 0.477],
      "#dda26f",
      -0.137,
      10,
    ),
    stoneLayer([0.949, 1.074, -0.178], [0.196, 0.1, 0.328], "#f2c194", 0.05, 4),
  );

  // The original broken arch opens into the court between the remaining walls.
  for (const [i, y] of [
    0.135, 0.244, 0.369, 0.483, 0.598, 0.709, 0.804,
  ].entries()) {
    pieces.push(
      stoneLayer(
        [-0.94 + i * 0.029, y, -0.159 - i * 0.029],
        [0.651 - i * 0.036, 0.147, 0.92 - i * 0.081],
        ["#ae7959", "#d29b70", "#e0af80", "#cb8d62"][i % 4],
        -0.11 + i * 0.031,
        i + 2,
      ),
    );
  }
  pieces.push(
    stoneLayer(
      [-0.817, 0.905, -0.302],
      [0.457, 0.142, 0.49],
      "#edb984",
      -0.16,
      14,
    ),
    stoneLayer(
      [-0.777, 1.015, -0.347],
      [0.368, 0.125, 0.416],
      "#c48a66",
      -0.09,
      15,
    ),
    stoneLayer(
      [-0.77, 1.123, -0.411],
      [0.269, 0.112, 0.279],
      "#e5ad7d",
      0.1,
      16,
    ),
    stoneLayer(
      [-0.666, 1.197, -0.421],
      [0.187, 0.085, 0.262],
      "#ebbd8d",
      0.18,
      14,
    ),
    stoneLayer(
      [0.052, 0.072, -0.469],
      [0.648, 0.145, 0.372],
      "#ba8664",
      0.04,
      17,
    ),
    stoneLayer(
      [0.095, 0.168, -0.474],
      [0.534, 0.103, 0.305],
      "#d29e73",
      -0.034,
      19,
    ),
    plate(
      [0.159, 0.108, 0.166],
      [0.495, 0.048, 0.532],
      "#e9bb89",
      [0, -0.11, 0],
    ),
    plate([0.16, 0.141, 0.175], [0.371, 0.025, 0.112], stoneShadow),
  );

  for (const face of [-1, 1]) {
    for (let step = 0; step < 3; step++) {
      pieces.push(
        stoneLayer(
          [0.874, 0.127 - step * 0.042, 0.05 + face * (0.392 + step * 0.092)],
          [0.397 + step * 0.066, 0.061, 0.193],
          sandstone[(step + 2) % sandstone.length],
          face * step * 0.022,
          step * 4 + face,
        ),
      );
    }
    for (const [i, x] of [-0.447, -0.238, 0.014, 0.293].entries()) {
      pieces.push(
        plate(
          [x, 0.092 - i * 0.006, face * (0.499 + Math.sin(i) * 0.056)],
          [0.214 - i * 0.015, 0.053, 0.154],
          sandstone[i],
          [0, face * (i - 1) * 0.104, i * 0.043],
        ),
      );
    }
  }
  for (const x of [-0.29, -0.015, 0.257, 0.494]) {
    const height = x < 0 ? 0.141 : 0.227;
    pieces.push(
      stoneLayer(
        [x, height, -0.503],
        [0.195, 0.18, 0.196],
        "#c2855d",
        x * 0.49,
        x * 13,
      ),
      stoneLayer(
        [x, height + 0.085, -0.496],
        [0.196, 0.069, 0.198],
        "#e5b181",
        x * 0.34,
        x * 9,
      ),
    );
  }
  return pieces;
}

type RockColors = readonly [string, string, string, string];

const basalt: RockColors = ["#503c40", "#765557", "#9c6d62", "#6d5256"];
const cooledBasalt: RockColors = ["#453840", "#604b54", "#895e59", "#765e62"];
const scorchedBasalt: RockColors = ["#514148", "#694a4c", "#aa6a54", "#765356"];

function basaltPillar(
  origin: OrbVector,
  radius: number,
  height: number,
  lean: readonly [number, number],
  seed: number,
  colors: RockColors,
): Piece[] {
  const sides = 6;
  const angles = bands(sides).map(
    (angle, i) => angle + seed * 1.18 + Math.sin(i * 3.8 + seed) * 0.12,
  );
  // All strata use the same rings at their boundaries, including the fault band.
  const rings = [
    [0, 0.97],
    [0.115, 1.06],
    [0.345, 1],
    [0.386, 0.98],
    [0.711, 0.938],
    [0.879, 0.91],
    [1, 0.77 + 0.095 * Math.sin(seed * 1.7)],
  ].map(([level, width], row): OrbVector[] => {
    return angles.map((angle, side) => {
      const wave = Math.sin(side * 2.41 + seed * 4.2);
      const shear = Math.sin(side * 1.7 + row * 2.43 + seed);
      const r = radius * width * (1 + 0.086 * wave + 0.044 * shear);
      return [
        lean[0] * level + r * Math.cos(angle + row * 0.018),
        height * (level + (row === 0 ? 0 : 0.036 * wave + 0.019 * shear)),
        lean[1] * level + r * Math.sin(angle + row * 0.018),
      ];
    });
  });

  const strata = [0, 1, 2, 1, 0, 3];
  const buffers = colors.map(() => ({
    positions: [] as number[],
    uv: [] as number[],
  }));
  for (const [row, color] of strata.entries()) {
    const { positions, uv } = buffers[color];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const low = rings[row][i];
      const lowNext = rings[row][j];
      const high = rings[row + 1][i];
      const highNext = rings[row + 1][j];
      positions.push(
        ...low,
        ...high,
        ...highNext,
        ...low,
        ...highNext,
        ...lowNext,
      );
      const u = i / sides;
      const nextU = (i + 1) / sides;
      const v = row / strata.length;
      const nextV = (row + 1) / strata.length;
      uv.push(u, v, u, nextV, nextU, nextV, u, v, nextU, nextV, nextU, v);
    }
  }

  const last = rings[rings.length - 1];
  const top: OrbVector = [
    lean[0] + radius * 0.16,
    height * 0.975,
    lean[1] - radius * 0.14,
  ];
  const capUvs = (angle: number): [number, number] => [
    0.5 + Math.cos(angle) * 0.5,
    0.5 + Math.sin(angle) * 0.5,
  ];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    buffers[0].positions.push(0, 0, 0, ...rings[0][i], ...rings[0][j]);
    buffers[3].positions.push(...top, ...last[j], ...last[i]);
    buffers[0].uv.push(0.5, 0.5, ...capUvs(angles[i]), ...capUvs(angles[j]));
    buffers[3].uv.push(0.57, 0.435, ...capUvs(angles[j]), ...capUvs(angles[i]));
  }

  return buffers.map(({ positions, uv }, i) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geometry.computeVertexNormals();
    return { geometry, color: colors[i], position: origin };
  });
}

const furnaceIron = "#553a36";
const fireCopper = "#bd7857";
const gildedEdge = "#f0ac6e";
const castIron = "#473940";

function exhaustStack(
  origin: OrbVector,
  height: number,
  radius: number,
): Piece[] {
  const [x, y, z] = origin;
  const top = y + height;
  return [
    lathe(
      [
        [radius * 1.42, 0],
        [radius * 1.52, 0.103],
        [radius * 1.15, 0.172],
        [radius * 0.72, height - 0.16],
        [radius * 0.87, height - 0.075],
      ],
      castIron,
      origin,
      10,
    ),
    lathe(
      [
        [radius * 0.76, height - 0.13],
        [radius * 1.24, height - 0.08],
        [radius * 1.26, height - 0.021],
        [radius * 1.13, height],
        [radius * 0.74, height],
        [radius * 0.57, height - 0.066],
        [0, height - 0.083],
      ],
      fireCopper,
      origin,
      10,
    ),
    lathe(
      [
        [radius * 0.56, 0],
        [0, -0.014],
      ],
      "#2e242b",
      [x, top - 0.072, z],
      10,
    ),
    ...[0.2, 0.56].map((t) => {
      const r = radius * (1.25 - 0.48 * t);
      return lathe(
        [
          [r, 0],
          [r * 1.063, 0.019],
          [r * 1.063, 0.046],
          [r * 0.97, 0.062],
        ],
        fireCopper,
        [x, y + height * t, z],
        10,
      );
    }),
  ];
}

function forgeFlywheel(x: number, y: number, z: number): Piece[] {
  return [
    ring([x, y, z], 0.283, 0.049, fireCopper, [0, 0, 0]),
    ring([x, y, z - 0.036], 0.288, 0.024, gildedEdge, [0, 0, 0]),
    branch([x, y, z - 0.084], [x, y, z + 0.215], 0.075, 0.056, castIron),
    branch([x, y, z - 0.091], [x, y, z - 0.035], 0.052, 0.088, gildedEdge),
    ...bands(8).flatMap((angle) => {
      const rim: OrbVector = [
        x + Math.cos(angle) * 0.268,
        y + Math.sin(angle) * 0.268,
        z + 0.009,
      ];
      const pin: OrbVector = [
        x + Math.cos(angle) * 0.316,
        y + Math.sin(angle) * 0.316,
        z - 0.002,
      ];
      return [
        trimBetween(
          [
            x + Math.cos(angle - 0.35) * 0.054,
            y + Math.sin(angle - 0.35) * 0.054,
            z,
          ],
          rim,
          0.043,
          0.053,
          "#8b5952",
        ),
        plate(pin, [0.067, 0.056, 0.086], castIron, [0, 0, angle]),
      ];
    }),
  ];
}

function forgePort(yaw: number, size: number, distance: number): Piece[] {
  const y = 0.517;
  const at = (x: number, height: number, r: number): OrbVector => [
    Math.cos(yaw) * x - Math.sin(yaw) * r,
    height,
    -Math.sin(yaw) * x - Math.cos(yaw) * r,
  ];
  const flange: Profile = [
    [-0.17, -0.151],
    [0.17, -0.151],
    [0.222, -0.067],
    [0.198, 0.084],
    [0.101, 0.158],
    [-0.101, 0.158],
    [-0.198, 0.084],
    [-0.222, -0.067],
  ];
  const rotation: OrbVector = [0, yaw, 0];
  const tiers = [
    [1, distance, 0.094, "#402b2d", 0.012],
    [0.86, distance + 0.057, 0.028, fireCopper, 0.009],
    [0.69, distance + 0.08, 0.019, "#613c39", 0.007],
    [0.57, distance + 0.096, 0.012, "#d76536", 0.011],
    [0.47, distance + 0.112, 0.012, "#ffb957", 0.007],
  ] as const;
  return [
    ...tiers.map(([scale, r, depth, color, bevel]) =>
      molding(
        flange.map(([x, v]) => [x * scale * size, v * scale * size]),
        depth,
        color,
        at(0, y, r),
        bevel,
        rotation,
      ),
    ),
    molding(
      [
        [-0.071 * size, -0.01],
        [-0.028 * size, 0.043],
        [0.059 * size, 0.038],
        [0.027 * size, 0.009],
      ],
      0.008,
      "#ffe0a2",
      at(0, y, distance + 0.124),
      0.003,
      rotation,
    ),
    ...[-1, 1].map((side) =>
      facet(
        at(side * size * 0.171, y - size * 0.063, distance + 0.078),
        [0.023, 0.023, 0.023],
        gildedEdge,
      ),
    ),
  ];
}

function lavaForge(): Piece[] {
  const pieces: Piece[] = [
    lathe(
      [
        [0.005, -0.055],
        [0.742, -0.055],
        [0.822, 0.013],
        [0.788, 0.113],
        [0.658, 0.241],
        [0.568, 0.275],
        [0.458, 0.174],
        [0.005, 0.153],
      ],
      "#302b37",
      undefined,
      12,
    ),
    lathe(
      [
        [0.706, 0.075],
        [0.713, 0.104],
        [0.587, 0.216],
        [0.542, 0.226],
      ],
      "#53434a",
      undefined,
      12,
    ),
    lathe(
      [
        [0.008, 0.164],
        [0.5, 0.164],
        [0.538, 0.216],
        [0.489, 0.303],
        [0.38, 0.452],
      ],
      "#563f3d",
      undefined,
      12,
    ),
    lathe(
      [
        [0.478, 0.223],
        [0.485, 0.251],
        [0.328, 0.594],
        [0.291, 0.619],
      ],
      "#c87347",
      undefined,
      12,
    ),
    lathe(
      [
        [0.344, 0.264],
        [0.438, 0.344],
        [0.467, 0.467],
        [0.435, 0.645],
        [0.363, 0.712],
        [0.181, 0.808],
        [0.148, 0.784],
      ],
      furnaceIron,
      undefined,
      12,
    ),
    lathe(
      [
        [0.437, 0.365],
        [0.472, 0.381],
        [0.478, 0.422],
        [0.466, 0.446],
      ],
      fireCopper,
      undefined,
      12,
    ),
    lathe(
      [
        [0.433, 0.629],
        [0.454, 0.648],
        [0.419, 0.695],
        [0.364, 0.717],
      ],
      fireCopper,
      undefined,
      12,
    ),
    lathe(
      [
        [0.368, 0.715],
        [0.245, 0.791],
        [0.205, 0.815],
        [0.122, 0.815],
      ],
      "#a9674d",
      undefined,
      12,
    ),
    ...forgePort(0, 1, 0.412),
    ...forgePort(Math.PI, 0.87, 0.412),
  ];

  for (const [i, angle] of bands(8).entries()) {
    const a = angle + 0.41;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    const toe: OrbVector = [dx * 0.706, 0.025, dz * 0.706];
    const foot: OrbVector = [dx * 0.674, 0.201, dz * 0.674];
    const knee: OrbVector = [dx * 0.58, 0.335 + (i % 3) * 0.026, dz * 0.58];
    const collar: OrbVector = [dx * 0.395, 0.682, dz * 0.395];
    pieces.push(
      ...basaltPillar(
        toe,
        0.14 + (i % 3) * 0.012,
        0.25 + (i % 3) * 0.049,
        [-0.107 * dx, -0.107 * dz],
        i + 4,
        i % 2 ? basalt : scorchedBasalt,
      ),
      branch(foot, knee, 0.056, 0.056, furnaceIron),
      branch(knee, collar, 0.048, 0.034, "#865844"),
      branch(
        [dx * 0.598, knee[1] - 0.026, dz * 0.598],
        [dx * 0.555, knee[1] + 0.038, dz * 0.555],
        0.059,
        0.053,
        fireCopper,
      ),
      facet(collar, [0.058, 0.041, 0.058], gildedEdge),
      facet([dx * 0.747, 0.035, dz * 0.747], [0.14, 0.072, 0.11], "#76504d", [
        0,
        a,
        0.13,
      ]),
      facet(
        [dx * 0.534, 0.237, dz * 0.534],
        [0.069, 0.026, 0.051],
        i % 2 ? "#e28a50" : "#fdb46b",
      ),
    );
  }

  pieces.push(
    lathe(
      [
        [0.167, 0],
        [0.158, 0.056],
        [0.133, 0.08],
        [0.112, 0.207],
        [0.129, 0.239],
      ],
      "#725047",
      [0.07, 0.755, 0.116],
      9,
    ),
    lathe(
      [
        [0.137, 0],
        [0.144, 0.019],
        [0.135, 0.043],
      ],
      fireCopper,
      [0.07, 0.86, 0.116],
      9,
    ),
    lathe(
      [
        [0.135, 0],
        [0.162, 0.03],
        [0.164, 0.084],
        [0.12, 0.106],
        [0.087, 0.091],
      ],
      fireCopper,
      [0.07, 0.987, 0.116],
      9,
    ),
    lathe(
      [
        [0.087, 0],
        [0.064, -0.043],
        [0.001, -0.055],
      ],
      "#3b2628",
      [0.07, 1.078, 0.116],
      9,
    ),
    lathe(
      [
        [0.002, 0],
        [0.088, 0],
        [0.109, 0.038],
        [0.103, 0.059],
      ],
      "#4a3839",
      [0.07, 1.133, 0.116],
      9,
    ),
    ...bands(3).map((a) =>
      branch(
        [0.07 + Math.cos(a) * 0.111, 1.062, 0.116 + Math.sin(a) * 0.111],
        [0.07 + Math.cos(a) * 0.088, 1.169, 0.116 + Math.sin(a) * 0.088],
        0.013,
        0.016,
        "#724b3d",
      ),
    ),
    pipe(
      [
        [-0.23, 0.619, 0.236],
        [-0.23, 0.809, 0.251],
        [-0.181, 0.878, 0.262],
        [-0.067, 0.878, 0.262],
        [0.017, 0.879, 0.211],
      ],
      0.034,
      fireCopper,
      12,
    ),
    pipe(
      [
        [0.285, 0.36, -0.246],
        [0.33, 0.46, -0.268],
        [0.291, 0.725, -0.255],
        [0.193, 0.785, -0.222],
      ],
      0.026,
      fireCopper,
      10,
    ),
    ...exhaustStack([-0.579, 0.197, 0.331], 1.359, 0.144),
    plate(
      [-0.495, 0.593, 0.393],
      [0.373, 0.073, 0.213],
      castIron,
      [0, -0.53, 0],
    ),
    plate(
      [-0.493, 0.985, 0.41],
      [0.384, 0.057, 0.178],
      fireCopper,
      [0, -0.6, 0],
    ),
    pipe(
      [
        [-0.417, 0.389, 0.099],
        [-0.585, 0.445, 0.093],
        [-0.653, 0.61, 0.16],
        [-0.642, 0.741, 0.268],
        [-0.579, 0.769, 0.324],
      ],
      0.049,
      fireCopper,
      13,
    ),
    pipe(
      [
        [-0.234, 0.642, 0.254],
        [-0.297, 0.723, 0.359],
        [-0.333, 0.744, 0.517],
      ],
      0.038,
      "#97624f",
      10,
    ),
    stoneLayer(
      [0.787, 0.073, 0.145],
      [0.858, 0.178, 0.846],
      "#735153",
      -0.09,
      3,
    ),
    plate([0.78, 0.177, 0.077], [0.767, 0.073, 0.759], castIron),
    plate([0.792, 0.223, 0.075], [0.735, 0.03, 0.724], "#88635c"),
    ...forgeFlywheel(0.786, 0.754, -0.225),
    lathe(
      [
        [0, 0.224],
        [0.163, 0.224],
        [0.176, 0.275],
        [0.145, 0.336],
        [0.141, 0.673],
        [0.154, 0.733],
        [0.126, 0.806],
        [0.068, 0.875],
        [0.005, 0.878],
      ],
      "#89605a",
      [0.829, 0, 0.342],
      12,
    ),
    lathe(
      [
        [0.144, 0],
        [0.167, 0.008],
        [0.164, 0.06],
        [0.143, 0.072],
      ],
      fireCopper,
      [0.829, 0.633, 0.342],
      12,
    ),
    branch(
      [0.829, 0.827, 0.341],
      [0.829, 0.969, 0.341],
      0.068,
      0.044,
      castIron,
    ),
    ring([0.829, 0.965, 0.341], 0.101, 0.018, gildedEdge),
    trimBetween(
      [0.732, 0.963, 0.341],
      [0.926, 0.963, 0.341],
      0.025,
      0.029,
      gildedEdge,
    ),
    pipe(
      [
        [0.811, 0.754, -0.015],
        [0.818, 0.752, 0.135],
        [0.829, 0.749, 0.227],
      ],
      0.056,
      fireCopper,
      5,
    ),
    pipe(
      [
        [0.821, 0.419, 0.311],
        [0.693, 0.413, 0.385],
        [0.536, 0.501, 0.415],
        [0.386, 0.53, 0.366],
      ],
      0.044,
      "#bd7857",
      9,
    ),
  );

  for (const z of [-0.32, -0.062]) {
    pieces.push(
      trimBetween([0.535, 0.239, z], [0.753, 0.746, z], 0.065, 0.067, castIron),
      trimBetween([1.052, 0.239, z], [0.802, 0.746, z], 0.065, 0.067, castIron),
      plate([0.79, 0.414, z], [0.386, 0.071, 0.071], "#8c5c52"),
      plate([0.779, 0.748, z], [0.165, 0.106, 0.067], "#6c4e4d"),
      ...[0.561, 1.023].map((x) =>
        plate([x, 0.248, z], [0.143, 0.042, 0.12], fireCopper),
      ),
    );
  }

  const gantry = "#222332";
  const gantryEdge = "#75636d";
  for (const x of [-0.473, 0.648]) {
    pieces.push(
      plate([x, 0.179, -0.625], [0.218, 0.203, 0.344], "#35303b"),
      trimBetween([x, 0.235, -0.539], [x, 1.094, -0.634], 0.125, 0.13, gantry),
      trimBetween([x, 0.254, -0.801], [x, 0.916, -0.648], 0.078, 0.084, gantry),
      plate([x, 1.009, -0.638], [0.195, 0.045, 0.265], fireCopper),
    );
  }
  pieces.push(
    plate([0.087, 1.087, -0.641], [1.366, 0.179, 0.229], gantry),
    plate([0.087, 1.18, -0.649], [1.402, 0.048, 0.265], gantryEdge),
    plate([0.087, 1.008, -0.649], [1.391, 0.047, 0.26], gantryEdge),
    plate([0.272, 0.957, -0.67], [0.261, 0.162, 0.18], gantry),
    branch([0.272, 0.92, -0.67], [0.272, 0.678, -0.67], 0.028, 0.024, gantry),
    facet([0.272, 0.663, -0.67], [0.074, 0.089, 0.071], gildedEdge),
    ...[0.0, 0.123, 0.248].map((lift, i) =>
      facet(
        [0.42 + lift * 0.53, 0.36 + lift, -0.687],
        [0.03 - i * 0.006, 0.046 - i * 0.008, 0.03 - i * 0.005],
        i ? "#e88f5c" : "#ffc579",
      ),
    ),
  );

  // The front tap drips into a sloped refractory trough and a casting bed.
  const taps: OrbVector[] = [
    [0, 0.431, -0.491],
    [0.026, 0.354, -0.59],
    [0.173, 0.286, -0.65],
    [0.358, 0.23, -0.662],
  ];
  for (let i = 0; i < taps.length - 1; i++) {
    const a = taps[i];
    const b = taps[i + 1];
    pieces.push(
      trimBetween(a, b, 0.145, 0.112, castIron),
      trimBetween(
        [a[0], a[1] + 0.018, a[2] - 0.033],
        [b[0], b[1] + 0.018, b[2] - 0.033],
        0.078,
        0.052,
        "#f77b39",
      ),
    );
    for (const side of [-1, 1]) {
      pieces.push(
        trimBetween(
          [a[0], a[1] + 0.038, a[2] + side * 0.069],
          [b[0], b[1] + 0.038, b[2] + side * 0.069],
          0.049,
          0.035,
          fireCopper,
        ),
      );
    }
  }
  pieces.push(
    plate([0.467, 0.128, -0.654], [0.454, 0.16, 0.349], "#524046"),
    molding(
      [
        [-0.173, -0.042],
        [0.164, -0.042],
        [0.203, -0.014],
        [0.178, 0.043],
        [-0.166, 0.043],
        [-0.206, 0.006],
      ],
      0.32,
      "#9f6553",
      [0.461, 0.208, -0.653],
      0.01,
    ),
    plate([0.466, 0.251, -0.658], [0.293, 0.015, 0.206], "#d34e30"),
    plate([0.473, 0.261, -0.666], [0.223, 0.01, 0.138], "#ffad56"),
    ...[0.334, 0.588].flatMap((x) =>
      [-0.755, -0.555].map((z) =>
        facet([x, 0.248, z], [0.029, 0.027, 0.032], gildedEdge),
      ),
    ),
  );
  return pieces;
}

function basaltCluster(): Piece[] {
  // The two banks expose hexagonal columns and a winding cut down to the melt.
  const pieces: Piece[] = [
    stoneLayer(
      [-0.663, 0.006, 0.029],
      [1.12, 0.184, 1.311],
      "#634d58",
      0.08,
      7,
    ),
    stoneLayer(
      [-0.721, 0.072, -0.107],
      [1.002, 0.147, 0.998],
      "#866258",
      -0.073,
      3,
    ),
    stoneLayer(
      [0.68, 0.011, -0.036],
      [1.111, 0.173, 1.357],
      "#644b52",
      -0.08,
      12,
    ),
    stoneLayer(
      [0.723, 0.118, -0.076],
      [0.936, 0.165, 1.121],
      "#795650",
      0.055,
      9,
    ),
    molding(
      [
        [-0.23, -0.73],
        [0.186, -0.73],
        [0.255, -0.37],
        [0.111, -0.022],
        [0.191, 0.261],
        [0.06, 0.468],
        [0.144, 0.739],
        [-0.137, 0.739],
        [-0.221, 0.489],
        [-0.126, 0.23],
        [-0.235, -0.042],
        [-0.094, -0.372],
      ],
      0.033,
      "#372b37",
      [0, -0.044, 0],
      0.007,
      [-Math.PI / 2, 0, 0],
    ),
    molding(
      [
        [-0.102, -0.73],
        [0.05, -0.73],
        [0.191, -0.379],
        [0.021, -0.031],
        [0.103, 0.239],
        [-0.045, 0.483],
        [0.028, 0.73],
        [-0.088, 0.73],
        [-0.174, 0.478],
        [-0.052, 0.218],
        [-0.165, -0.037],
        [-0.005, -0.377],
      ],
      0.014,
      "#ef633b",
      [0, -0.02, 0],
      0.004,
      [-Math.PI / 2, 0, 0],
    ),
    molding(
      [
        [-0.024, -0.681],
        [0.073, -0.438],
        [0.126, -0.384],
        [0.057, -0.227],
        [-0.071, -0.019],
        [0.001, 0.126],
        [-0.014, 0.223],
        [-0.051, 0.102],
        [-0.119, -0.031],
        [-0.029, -0.224],
        [0.069, -0.394],
        [-0.018, -0.563],
      ],
      0.009,
      "#ffb861",
      [0, -0.007, 0],
      0.003,
      [-Math.PI / 2, 0, 0],
    ),
  ];
  const pillars = [
    [[-0.48, -0.043, -0.158], 0.247, 1.46, [-0.133, 0.012], 7, basalt],
    [[-0.553, -0.048, 0.197], 0.22, 1.083, [-0.153, 0.069], 3, cooledBasalt],
    [[-0.852, 0.013, 0.043], 0.181, 0.823, [-0.085, -0.04], 5, scorchedBasalt],
    [[-0.41, -0.044, -0.512], 0.18, 0.947, [-0.04, -0.067], 4, cooledBasalt],
    [[-0.852, 0.004, -0.317], 0.17, 0.597, [-0.16, -0.037], 11, basalt],
    [[-0.363, -0.023, 0.446], 0.2, 0.687, [-0.09, 0.104], 10, scorchedBasalt],
    [[-0.669, -0.034, 0.49], 0.147, 0.422, [-0.121, 0.064], 9, cooledBasalt],
    [[-0.321, -0.022, 0.638], 0.138, 0.302, [-0.073, 0.001], 15, basalt],
    [[-0.979, 0.015, 0.383], 0.195, 0.274, [-0.095, 0.097], 17, basalt],
    [[0.486, -0.025, -0.327], 0.232, 1.118, [0.082, 0.011], 2, basalt],
    [[0.701, -0.024, -0.075], 0.216, 1.33, [0.193, -0.08], 14, cooledBasalt],
    [[0.837, 0.012, 0.237], 0.205, 0.802, [0.134, 0.046], 6, scorchedBasalt],
    [[0.402, -0.039, 0.232], 0.191, 0.731, [-0.036, 0.139], 8, basalt],
    [[0.839, -0.021, -0.442], 0.193, 0.67, [0.142, -0.056], 12, cooledBasalt],
    [[0.673, -0.02, 0.51], 0.191, 0.537, [0.097, 0.064], 13, cooledBasalt],
    [
      [0.285, -0.031, -0.543],
      0.153,
      0.494,
      [0.034, -0.056],
      16,
      scorchedBasalt,
    ],
    [[0.232, -0.016, 0.64], 0.124, 0.246, [0.094, 0.01], 18, basalt],
    [[1.007, 0.015, 0.23], 0.158, 0.337, [0.161, 0.07], 19, basalt],
  ] as const;
  for (const [origin, radius, height, lean, seed, colors] of pillars) {
    pieces.push(...basaltPillar(origin, radius, height, lean, seed, colors));
  }
  const fallenColumn = basaltPillar(
    [-0.463, 0.697, -0.256],
    0.147,
    0.853,
    [0.081, 0.061],
    5,
    scorchedBasalt,
  );
  for (const piece of fallenColumn) {
    piece.rotation = [0.06, -0.12, -1.39];
  }
  pieces.push(...fallenColumn);
  for (const [i, angle] of bands(10).entries()) {
    const x = Math.cos(angle) * (0.88 + (i % 3) * 0.063);
    const z = Math.sin(angle) * (0.59 + (i % 3) * 0.04);
    pieces.push(
      facet(
        [x, 0.047 + (i % 3) * 0.013, z],
        [
          0.134 + (i % 2) * 0.046,
          0.089 + (i % 3) * 0.031,
          0.092 + (i % 4) * 0.014,
        ],
        [basalt[0], basalt[2], cooledBasalt[3]][i % 3],
        [0.14 * Math.cos(i), -angle, 0.34 * Math.sin(i)],
      ),
    );
  }
  return pieces;
}

export const modelTerrainModels = {
  "root-bridge": rootBridge,
  "wood-cottage": woodCottage,
  "sand-monument": sandMonument,
  "dune-ruin": duneRuin,
  "lava-forge": withOrbFinishes(lavaForge, {
    metal: [fireCopper, furnaceIron],
  }),
  "basalt-cluster": basaltCluster,
} satisfies Partial<Record<OrbMiniatureShape, () => Piece[]>>;
