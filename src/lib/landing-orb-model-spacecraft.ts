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
  ring,
  withOrbFinishes,
  type Piece,
} from "./landing-orb-model-parts";

const lunar = {
  ceramic: "#f3e8d1",
  alloy: "#b4bfcb",
  frame: "#566476",
  seal: "#303b50",
  gold: "#efb34c",
  foil: "#ffe297",
  bronze: "#905b31",
  copper: "#d48149",
  glass: "#255777",
  reflection: "#80c4d4",
  solar: "#233b69",
  cell: "#466c9f",
  greenhouse: "#528986",
};

const neon = {
  recess: "#212344",
  chassis: "#44466e",
  alloy: "#7d8bb8",
  rim: "#abb8de",
  glass: "#2977a8",
  aqua: "#81f9e5",
  teal: "#39b9ca",
  coral: "#fc80c4",
  violet: "#a56edf",
};

const horizontal: OrbVector = [Math.PI / 2, 0, 0];
const alongX: OrbVector = [0, 0, -Math.PI / 2];

function radial(
  angle: number,
  radius: number,
  y: number,
  offset = 0,
): OrbVector {
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  return [sin * radius + cos * offset, y, cos * radius - sin * offset];
}

// Plates are clipped in profile and shallowly beveled. Their face points along +Z.
function panel(
  position: OrbVector,
  [width, height, depth]: OrbVector,
  corner: number,
  color: string,
  rotation?: OrbVector,
  pitch = 0,
): Piece {
  const x = width / 2;
  const y = height / 2;
  const outline = new THREE.Shape()
    .moveTo(-x + corner, -y)
    .lineTo(x - corner, -y)
    .lineTo(x, -y + corner)
    .lineTo(x, y - corner)
    .lineTo(x - corner, y)
    .lineTo(-x + corner, y)
    .lineTo(-x, y - corner)
    .lineTo(-x, -y + corner)
    .closePath();
  const bevel = Math.min(depth * 0.2, corner * 0.35);
  const geometry = new THREE.ExtrudeGeometry(outline, {
    depth: depth - bevel * 2,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
  });
  geometry.translate(0, 0, bevel - depth / 2);
  if (pitch) geometry.rotateX(pitch);
  return { geometry, position, rotation, color };
}

function solarArray(
  [x, y, z]: OrbVector,
  width: number,
  depth: number,
  tilt: number,
  columns: number,
): Piece[] {
  const rotation: OrbVector = [-Math.PI / 2 + tilt, 0, 0];
  const pieces = [
    panel([x, y, z], [width, depth, 0.061], 0.038, lunar.alloy, rotation),
  ];
  const pitch = (width - 0.048) / columns;
  for (let column = 0; column < columns; column++) {
    for (const row of [-1, 1]) {
      const v = (row * (depth - 0.045)) / 4;
      pieces.push(
        plate(
          [
            x + (column - (columns - 1) / 2) * pitch,
            y + Math.sin(tilt) * v + Math.cos(tilt) * 0.036,
            z - Math.cos(tilt) * v + Math.sin(tilt) * 0.036,
          ],
          [pitch - 0.015, (depth - 0.07) / 2, 0.016],
          (column + row + 1) % 3 === 0 ? lunar.cell : lunar.solar,
          rotation,
        ),
      );
    }
  }
  return pieces;
}

function lunarLander(): Piece[] {
  const hullTurn: OrbVector = [0, Math.PI / 8, 0];
  const pieces: Piece[] = [
    lathe(
      [
        [0, 0.29],
        [0.43, 0.29],
        [0.54, 0.37],
        [0.55, 0.58],
        [0.49, 0.65],
        [0, 0.65],
      ],
      lunar.frame,
      undefined,
      8,
      hullTurn,
    ),
    lathe(
      [
        [0, 0.33],
        [0.51, 0.33],
        [0.56, 0.38],
        [0.56, 0.42],
        [0.52, 0.44],
      ],
      lunar.seal,
      undefined,
      8,
      hullTurn,
    ),
    lathe(
      [
        [0.45, 0.57],
        [0.56, 0.59],
        [0.55, 0.644],
        [0.48, 0.67],
        [0, 0.67],
      ],
      lunar.alloy,
      undefined,
      8,
      hullTurn,
    ),
    lathe(
      [
        [0, 0.63],
        [0.39, 0.63],
        [0.43, 0.7],
        [0.36, 0.9],
        [0.27, 0.998],
        [0, 1.015],
      ],
      lunar.ceramic,
      undefined,
      8,
      hullTurn,
    ),
    lathe(
      [
        [0, 0.974],
        [0.24, 0.974],
        [0.21, 1.047],
        [0, 1.068],
      ],
      lunar.alloy,
      undefined,
      8,
      hullTurn,
    ),
    lathe(
      [
        [0.256, -0.045],
        [0.28, -0.025],
        [0.254, 0.057],
        [0.192, 0.16],
        [0.125, 0.237],
        [0.125, 0.308],
      ],
      lunar.seal,
      undefined,
      20,
    ),
    lathe(
      [
        [0, 0.21],
        [0.095, 0.21],
        [0.14, 0.121],
        [0.193, 0.028],
        [0.232, -0.045],
        [0.256, -0.045],
      ],
      lunar.bronze,
      undefined,
      20,
    ),
    ring([0, -0.034, 0], 0.266, 0.018, lunar.copper),
    ring([0, 0.074, 0], 0.239, 0.014, lunar.alloy),
    ring([0, 0.176, 0], 0.181, 0.016, lunar.copper),
  ];

  for (const angle of bands(4)) {
    const rotation: OrbVector = [0, angle, 0];
    const legAngle = angle + Math.PI / 4;
    const hip = radial(legAngle, 0.48, 0.43);
    const ankle = radial(legAngle, 0.84, 0.067);
    const pistonTop = radial(legAngle, 0.64, 0.27);
    const pad = radial(legAngle, 0.84, 0);
    pieces.push(
      panel(
        radial(legAngle, 0.446, 0.565),
        [0.17, 0.194, 0.11],
        0.033,
        lunar.alloy,
        [0, legAngle, 0],
      ),
      branch(
        radial(legAngle, 0.44, 0.681),
        radial(legAngle, 0.62, 0.298),
        0.031,
        0.028,
        lunar.frame,
      ),
      branch(hip, ankle, 0.054, 0.029, lunar.alloy),
      branch(hip, pistonTop, 0.064, 0.061, lunar.frame),
      branch(
        radial(legAngle, 0.36, 0.315, -0.16),
        ankle,
        0.029,
        0.024,
        lunar.bronze,
      ),
      branch(
        radial(legAngle, 0.36, 0.315, 0.16),
        ankle,
        0.029,
        0.024,
        lunar.alloy,
      ),
      oval(hip, [0.081, 0.069, 0.081], lunar.copper, 8),
      lathe(
        [
          [0, -0.023],
          [0.122, -0.023],
          [0.15, -0.004],
          [0.147, 0.026],
          [0.111, 0.057],
          [0.071, 0.057],
          [0.054, 0.086],
          [0, 0.086],
        ],
        lunar.ceramic,
        pad,
        12,
      ),
      lathe(
        [
          [0.149, -0.006],
          [0.153, 0.004],
          [0.15, 0.026],
          [0.14, 0.039],
        ],
        lunar.bronze,
        pad,
        12,
      ),
    );

    for (const side of [-1, 1]) {
      const center = side * 0.24;
      pieces.push(
        panel(
          radial(angle, 0.517, 0.49, center),
          [0.235, 0.19, 0.036],
          0.023,
          lunar.bronze,
          rotation,
        ),
        panel(
          radial(angle, 0.54, 0.495, center),
          [0.206, 0.157, 0.033],
          0.025,
          side < 0 ? lunar.gold : "#d89537",
          rotation,
        ),
        panel(
          radial(angle, 0.56, 0.546, center),
          [0.165, 0.032, 0.013],
          0.012,
          lunar.foil,
          rotation,
        ),
      );
      for (const offset of [-0.067, 0.067]) {
        pieces.push(
          branch(
            radial(angle, 0.553, 0.435, center + offset),
            radial(angle, 0.57, 0.435, center + offset),
            0.018,
            0.014,
            lunar.foil,
          ),
        );
      }
    }
  }

  for (const angle of bands(8)) {
    pieces.push(
      branch(
        radial(angle, 0.15, 0.21),
        radial(angle, 0.263, 0.018),
        0.013,
        0.018,
        lunar.copper,
      ),
    );
  }

  for (const face of [-1, 1]) {
    const angle = face < 0 ? Math.PI : 0;
    const rotation: OrbVector = [0, angle, 0];
    pieces.push(
      panel(
        [0, 0.817, face * 0.36],
        [0.49, 0.184, 0.048],
        0.051,
        lunar.seal,
        rotation,
        -0.31,
      ),
      panel(
        [0, 0.827, face * 0.389],
        [0.425, 0.128, 0.026],
        0.032,
        lunar.glass,
        rotation,
        -0.31,
      ),
      panel(
        [0, 0.864, face * 0.394],
        [0.367, 0.035, 0.01],
        0.013,
        lunar.reflection,
        rotation,
        -0.31,
      ),
      panel(
        [0, 0.826, face * 0.406],
        [0.041, 0.16, 0.023],
        0.01,
        lunar.alloy,
        rotation,
        -0.31,
      ),
      panel(
        [0, 0.512, face * 0.528],
        [0.171, 0.137, 0.051],
        0.024,
        lunar.seal,
        rotation,
      ),
    );
    for (const y of [0.479, 0.511, 0.543]) {
      pieces.push(
        plate([0, y, face * 0.558], [0.118, 0.012, 0.011], lunar.alloy),
      );
    }
  }

  for (const x of [-0.58, 0.58]) {
    pieces.push(
      panel([x, 0.647, 0], [0.16, 0.132, 0.31], 0.034, lunar.frame),
      panel([x, 0.68, -0.15], [0.125, 0.08, 0.043], 0.021, lunar.ceramic),
      panel([x, 0.68, 0.15], [0.125, 0.08, 0.043], 0.021, lunar.ceramic),
    );
    for (const z of [-0.086, 0.086]) {
      pieces.push(
        lathe(
          [
            [0, -0.058],
            [0.025, -0.102],
            [0.045, -0.102],
            [0.056, -0.087],
            [0.034, -0.026],
            [0.033, 0.025],
          ],
          lunar.seal,
          [x, 0.604, z],
          10,
        ),
        ring([x, 0.509, z], 0.044, 0.009, lunar.copper),
      );
    }
  }

  // The power wing and sampling arm deploy from separate hardpoints.
  pieces.push(
    branch([0.39, 0.69, 0.08], [0.87, 0.8, 0.08], 0.05, 0.036, lunar.alloy),
    branch(
      [0.49, 0.564, -0.12],
      [0.92, 0.775, -0.105],
      0.027,
      0.021,
      lunar.frame,
    ),
    branch(
      [0.65, 0.833, 0.08],
      [0.765, 0.833, 0.08],
      0.049,
      0.049,
      lunar.copper,
    ),
    ...solarArray([0.95, 0.837, 0.08], 0.69, 0.46, 0.31, 4),
    panel([-0.49, 0.621, 0.32], [0.24, 0.18, 0.15], 0.04, lunar.ceramic),
    branch(
      [-0.53, 0.615, 0.37],
      [-0.845, 0.46, 0.453],
      0.053,
      0.036,
      lunar.gold,
    ),
    branch(
      [-0.845, 0.46, 0.453],
      [-1.093, 0.289, 0.527],
      0.038,
      0.031,
      lunar.alloy,
    ),
    branch(
      [-0.672, 0.535, 0.358],
      [-1.079, 0.349, 0.475],
      0.022,
      0.022,
      lunar.frame,
    ),
    oval([-0.845, 0.46, 0.453], [0.065, 0.065, 0.065], lunar.copper, 10),
    panel([-1.123, 0.27, 0.527], [0.183, 0.133, 0.17], 0.027, lunar.ceramic),
    panel([-1.123, 0.268, 0.619], [0.108, 0.076, 0.028], 0.019, lunar.glass),
    branch(
      [-1.123, 0.23, 0.527],
      [-1.123, 0.117, 0.527],
      0.053,
      0.036,
      lunar.frame,
    ),
    branch(
      [-1.123, 0.117, 0.527],
      [-1.123, 0.049, 0.527],
      0.031,
      0.015,
      lunar.copper,
    ),
  );

  for (const x of [-0.095, 0.095]) {
    pieces.push(
      branch([x, 0.09, -0.77], [x, 0.601, -0.56], 0.019, 0.023, lunar.alloy),
    );
  }
  for (const y of [0.15, 0.25, 0.35, 0.45, 0.55]) {
    const z = -0.77 + ((y - 0.09) / 0.511) * 0.21;
    pieces.push(plate([0, y, z], [0.191, 0.025, 0.033], lunar.ceramic));
  }
  pieces.push(
    panel(
      [0, 0.608, -0.565],
      [0.239, 0.15, 0.038],
      0.036,
      lunar.frame,
      horizontal,
    ),
    branch(
      [0.19, 0.963, 0.04],
      [0.27, 1.147, -0.02],
      0.038,
      0.019,
      lunar.frame,
    ),
    lathe(
      [
        [0, -0.042],
        [0.065, -0.025],
        [0.122, 0.033],
        [0.12, 0.045],
        [0.068, 0.003],
        [0, -0.016],
      ],
      lunar.ceramic,
      [0.27, 1.14, -0.031],
      12,
      [-0.62, 0, -0.28],
    ),
    branch(
      [0.27, 1.132, -0.057],
      [0.29, 1.209, -0.106],
      0.015,
      0.01,
      lunar.bronze,
    ),
    oval([0.29, 1.209, -0.106], [0.024, 0.023, 0.024], lunar.foil, 7),
    branch(
      [-0.223, 0.943, 0.08],
      [-0.29, 1.184, 0.125],
      0.022,
      0.013,
      lunar.alloy,
    ),
  );
  return pieces;
}

function moonHabitat(): Piece[] {
  const bodyY = 0.389;
  const pieces: Piece[] = [
    panel(
      [-0.31, 0.064, 0],
      [1.16, 0.72, 0.125],
      0.11,
      lunar.frame,
      horizontal,
    ),
    panel([0.616, 0.05, 0], [0.65, 0.59, 0.107], 0.09, lunar.frame, horizontal),
    lathe(
      [
        [0, -0.634],
        [0.142, -0.634],
        [0.261, -0.561],
        [0.329, -0.472],
        [0.348, -0.39],
        [0.348, 0.383],
        [0.314, 0.47],
        [0.228, 0.535],
        [0.133, 0.556],
        [0, 0.556],
      ],
      lunar.ceramic,
      [-0.307, bodyY, 0],
      20,
      alongX,
    ),
    lathe(
      [
        [0, -0.34],
        [0.142, -0.34],
        [0.226, -0.272],
        [0.27, -0.17],
        [0.27, 0.15],
        [0.215, 0.234],
        [0.135, 0.272],
        [0, 0.272],
      ],
      "#d4dce2",
      [0.683, 0.335, 0],
      16,
      alongX,
    ),
    lathe(
      [
        [0, -0.206],
        [0.145, -0.206],
        [0.145, -0.13],
        [0.125, -0.1],
        [0.125, 0.12],
        [0.168, 0.159],
        [0.168, 0.227],
        [0, 0.227],
      ],
      lunar.seal,
      [0.267, 0.326, 0],
      14,
      alongX,
    ),
    panel(
      [-0.125, 0.752, 0],
      [0.255, 0.15, 0.051],
      0.035,
      lunar.frame,
      horizontal,
    ),
    panel(
      [-0.125, 0.781, 0],
      [0.187, 0.104, 0.027],
      0.023,
      lunar.alloy,
      horizontal,
    ),
  ];

  for (const x of [-0.687, -0.419, -0.126, 0.13]) {
    pieces.push(
      lathe(
        [
          [0.339, -0.041],
          [0.378, -0.026],
          [0.378, 0.026],
          [0.342, 0.041],
        ],
        lunar.alloy,
        [x, bodyY, 0],
        20,
        alongX,
      ),
      lathe(
        [
          [0.377, -0.015],
          [0.383, -0.01],
          [0.383, 0.012],
          [0.377, 0.017],
        ],
        lunar.ceramic,
        [x, bodyY, 0],
        20,
        alongX,
      ),
    );
  }

  for (const [x, radius] of [
    [0.178, 0.307],
    [0.349, 0.151],
    [0.489, 0.26],
    [0.818, 0.274],
  ]) {
    pieces.push(
      lathe(
        [
          [radius - 0.019, -0.041],
          [radius, -0.027],
          [radius, 0.022],
          [radius - 0.017, 0.04],
        ],
        lunar.copper,
        [x, x > 0.178 ? 0.335 : bodyY, 0],
        16,
        alongX,
      ),
    );
  }

  // Glazing follows the pressure shell across the upper half of each side.
  for (const x of [-0.55, -0.273, 0.001]) {
    for (const theta of [3.61, 5.815]) {
      const window = (
        radius: number,
        width: number,
        angle: number,
        arc: number,
        color: string,
      ): Piece => ({
        color,
        position: [x, bodyY, 0],
        rotation: alongX,
        geometry: new THREE.CylinderGeometry(
          radius,
          radius,
          width,
          6,
          1,
          true,
          angle - arc / 2,
          arc,
        ),
      });
      pieces.push(
        window(0.361, 0.211, theta, 0.82, lunar.frame),
        window(0.371, 0.163, theta, 0.65, lunar.glass),
        window(
          0.375,
          0.151,
          theta + (theta < Math.PI * 1.5 ? 0.211 : -0.211),
          0.128,
          lunar.reflection,
        ),
      );
    }
  }

  for (const side of [-1, 1]) {
    const rotation: OrbVector = [(side * Math.PI) / 2, 0, 0];
    pieces.push(
      lathe(
        [
          [0, -0.015],
          [0.162, -0.015],
          [0.171, 0.034],
          [0.143, 0.066],
          [0, 0.066],
        ],
        lunar.seal,
        [0.673, 0.337, side * 0.246],
        12,
        rotation,
      ),
      lathe(
        [
          [0, 0.039],
          [0.126, 0.039],
          [0.135, 0.065],
          [0.121, 0.089],
          [0, 0.089],
        ],
        lunar.copper,
        [0.673, 0.337, side * 0.246],
        12,
        rotation,
      ),
      oval(
        [0.674, 0.375, side * 0.335],
        [0.075, 0.055, 0.022],
        lunar.glass,
        10,
      ),
      plate(
        [0.674, 0.391, side * 0.352],
        [0.087, 0.022, 0.009],
        lunar.reflection,
      ),
      branch(
        [0.581, 0.216, side * 0.33],
        [0.581, 0.04, side * 0.594],
        0.02,
        0.025,
        lunar.frame,
      ),
      branch(
        [0.765, 0.216, side * 0.33],
        [0.765, 0.04, side * 0.594],
        0.02,
        0.025,
        lunar.frame,
      ),
      ...[0.078, 0.13, 0.182].map((y) =>
        plate(
          [0.673, y, side * (0.594 - (y - 0.04) * 1.5)],
          [0.183, 0.032, 0.057],
          lunar.alloy,
        ),
      ),
    );
    for (const x of [-0.692, -0.052]) {
      pieces.push(
        branch(
          [x, 0.055, side * 0.293],
          [x, 0.213, side * 0.25],
          0.059,
          0.038,
          lunar.frame,
        ),
        panel(
          [x, 0.033, side * 0.305],
          [0.19, 0.19, 0.043],
          0.036,
          lunar.alloy,
          horizontal,
        ),
      );
    }
  }

  pieces.push(
    // An expansion lock leads into the grow module on its own saddle.
    panel(
      [-0.49, 0.068, 0.512],
      [0.55, 0.6, 0.112],
      0.086,
      lunar.frame,
      horizontal,
    ),
    branch(
      [-0.49, 0.33, 0.236],
      [-0.49, 0.297, 0.439],
      0.128,
      0.173,
      lunar.copper,
    ),
    lathe(
      [
        [0, -0.123],
        [0.154, -0.123],
        [0.204, -0.069],
        [0.218, 0.01],
        [0.218, 0.195],
        [0.168, 0.253],
        [0, 0.253],
      ],
      lunar.greenhouse,
      [-0.49, 0.285, 0.536],
      16,
      horizontal,
    ),
    panel([-0.49, 0.189, 0.57], [0.399, 0.115, 0.419], 0.034, lunar.ceramic),
    panel([-0.49, 0.303, 0.789], [0.202, 0.109, 0.031], 0.025, lunar.glass),
    panel(
      [-0.49, 0.334, 0.808],
      [0.142, 0.025, 0.014],
      0.011,
      lunar.reflection,
    ),
  );
  for (const z of [0.488, 0.602, 0.719]) {
    pieces.push(ring([-0.49, 0.285, z], 0.216, 0.015, lunar.alloy, [0, 0, 0]));
  }
  for (const x of [-0.625, -0.355]) {
    pieces.push(
      branch([x, 0.448, 0.451], [x, 0.448, 0.744], 0.016, 0.016, lunar.ceramic),
      branch([x, 0.065, 0.701], [x, 0.17, 0.701], 0.052, 0.043, lunar.bronze),
    );
  }

  // A raised solar rack keeps the pressure hull and ground access clear.
  for (const x of [-0.775, -0.14]) {
    pieces.push(
      branch([x, 0.57, -0.257], [x, 0.877, -0.48], 0.04, 0.032, lunar.frame),
      branch([x, 0.684, -0.165], [x, 0.931, -0.299], 0.032, 0.025, lunar.alloy),
      branch([x, 0.877, -0.48], [x, 0.931, -0.299], 0.025, 0.025, lunar.copper),
    );
  }
  pieces.push(
    ...solarArray([-0.458, 0.925, -0.419], 0.98, 0.667, 0.33, 5),
    panel(
      [0.715, 0.589, -0.104],
      [0.307, 0.238, 0.086],
      0.043,
      lunar.frame,
      horizontal,
    ),
    branch(
      [0.715, 0.582, -0.104],
      [0.715, 1.194, -0.104],
      0.076,
      0.036,
      lunar.alloy,
    ),
    branch(
      [0.568, 0.59, -0.104],
      [0.714, 0.942, -0.103],
      0.025,
      0.027,
      lunar.copper,
    ),
    branch(
      [0.864, 0.59, -0.104],
      [0.714, 0.942, -0.103],
      0.025,
      0.027,
      lunar.copper,
    ),
    panel(
      [0.715, 0.961, -0.104],
      [0.214, 0.249, 0.054],
      0.043,
      lunar.frame,
      horizontal,
    ),
    oval([0.715, 1.16, -0.104], [0.139, 0.152, 0.136], lunar.ceramic, 12),
    ring([0.715, 1.128, -0.104], 0.134, 0.015, lunar.copper),
    branch(
      [0.715, 1.239, -0.104],
      [0.715, 1.376, -0.104],
      0.022,
      0.013,
      lunar.frame,
    ),
  );

  // External consumables and the transfer manifold sit on a service pallet.
  pieces.push(
    panel(
      [-1.044, 0.061, 0.15],
      [0.452, 0.514, 0.097],
      0.064,
      lunar.frame,
      horizontal,
    ),
    pipe(
      [
        [-0.844, 0.295, 0.212],
        [-0.951, 0.459, 0.15],
        [-1.077, 0.432, 0.15],
      ],
      0.027,
      lunar.copper,
      6,
    ),
  );
  for (const z of [0.017, 0.279]) {
    pieces.push(
      lathe(
        [
          [0, 0.101],
          [0.089, 0.101],
          [0.108, 0.156],
          [0.108, 0.363],
          [0.079, 0.418],
          [0, 0.429],
        ],
        lunar.gold,
        [-1.077, 0, z],
        12,
      ),
      ring([-1.077, 0.213, z], 0.107, 0.013, lunar.alloy),
      ring([-1.077, 0.325, z], 0.107, 0.013, lunar.frame),
      branch([-1.077, 0.409, z], [-1.077, 0.439, z], 0.037, 0.031, lunar.alloy),
    );
  }
  pieces.push(
    branch(
      [-1.077, 0.437, 0.017],
      [-1.077, 0.437, 0.279],
      0.025,
      0.025,
      lunar.copper,
    ),
  );
  return pieces;
}

function neonCore(): Piece[] {
  const chassisTurn: OrbVector = [0, Math.PI / 8, 0];
  const pieces: Piece[] = [
    lathe(
      [
        [0, -0.036],
        [0.725, -0.036],
        [0.855, 0.041],
        [0.855, 0.138],
        [0.761, 0.204],
        [0, 0.204],
      ],
      neon.chassis,
      undefined,
      8,
      chassisTurn,
    ),
    lathe(
      [
        [0.84, 0.061],
        [0.868, 0.072],
        [0.868, 0.105],
        [0.853, 0.117],
      ],
      neon.alloy,
      undefined,
      8,
      chassisTurn,
    ),
    lathe(
      [
        [0, 0.19],
        [0.48, 0.19],
        [0.51, 0.256],
        [0.425, 0.336],
        [0, 0.336],
      ],
      neon.recess,
      undefined,
      12,
    ),
    lathe(
      [
        [0.397, 0.32],
        [0.423, 0.351],
        [0.426, 0.414],
        [0.4, 0.444],
      ],
      neon.chassis,
      undefined,
      12,
    ),
    lathe(
      [
        [0.365, 0.385],
        [0.475, 0.428],
        [0.475, 0.487],
        [0.425, 0.543],
        [0.328, 0.55],
        [0.286, 0.508],
      ],
      neon.rim,
      undefined,
      12,
    ),
    lathe(
      [
        [0.28, 0.501],
        [0.328, 0.541],
        [0.329, 0.565],
        [0.307, 0.582],
        [0.251, 0.565],
      ],
      neon.recess,
      undefined,
      12,
    ),
  ];

  // Each face of the solid prism has its own color. The etched contacts sit
  // just above two opposing faces where they meet the emitter socket.
  const crystalColors = [
    "#40adc5",
    "#5dd9df",
    "#28a7bc",
    "#4bc6cd",
    "#7de8e2",
    "#468ec0",
  ];
  const crystalProfile = [
    new THREE.Vector2(0, 0.512),
    new THREE.Vector2(0.241, 0.512),
    new THREE.Vector2(0.357, 0.673),
    new THREE.Vector2(0.326, 0.991),
    new THREE.Vector2(0.197, 1.133),
    new THREE.Vector2(0, 1.212),
  ];
  const faceArc = Math.PI / 3;
  for (const [index, color] of crystalColors.entries()) {
    const angle = index * faceArc;
    const geometry = new THREE.LatheGeometry(
      crystalProfile,
      1,
      angle - faceArc / 2,
      faceArc,
    );
    // Recalculate on each section so the prism retains its edges.
    geometry.computeVertexNormals();
    pieces.push({ geometry, color });
  }

  for (const side of [-1, 1]) {
    const angle = side < 0 ? Math.PI : 0;
    const rotation: OrbVector = [0, angle, 0];
    pieces.push(
      panel(
        [0, 0.812, side * 0.3],
        [0.122, 0.264, 0.018],
        0.032,
        neon.glass,
        rotation,
        -0.084,
      ),
      panel(
        [0, 0.81, side * 0.314],
        [0.057, 0.197, 0.014],
        0.018,
        neon.aqua,
        rotation,
        -0.084,
      ),
      panel(
        [0, 0.525, side * 0.437],
        [0.21, 0.108, 0.075],
        0.024,
        neon.chassis,
        rotation,
      ),
      panel(
        [0, 0.536, side * 0.482],
        [0.123, 0.039, 0.014],
        0.015,
        neon.coral,
        rotation,
      ),
      panel(
        [0, 0.248, side * 0.662],
        [0.521, 0.214, 0.205],
        0.045,
        neon.alloy,
        rotation,
      ),
      panel(
        [0, 0.248, side * 0.762],
        [0.419, 0.145, 0.029],
        0.029,
        neon.recess,
        rotation,
      ),
      panel(
        [0, 0.257, side * 0.779],
        [0.07, 0.054, 0.013],
        0.019,
        neon.coral,
        rotation,
      ),
    );

    for (const x of [-0.161, 0.161]) {
      pieces.push(
        panel(
          [x, 0.264, side * 0.78],
          [0.051, 0.104, 0.026],
          0.013,
          neon.rim,
          rotation,
        ),
        plate([x, 0.259, side * 0.798], [0.035, 0.028, 0.012], neon.chassis),
      );
    }
  }

  for (const side of [-1, 1]) {
    const x = side * 0.581;
    pieces.push(
      panel(
        [x, 0.203, 0],
        [0.475, 0.95, 0.175],
        0.085,
        neon.recess,
        horizontal,
      ),
      panel([x, 0.363, 0], [0.27, 0.784, 0.34], 0.06, neon.chassis, horizontal),
    );
    for (const [index, y] of [0.277, 0.353, 0.429].entries()) {
      pieces.push(
        panel(
          [x + side * 0.014, y, 0],
          [0.417 - index * 0.058, 0.863 - index * 0.065, 0.032],
          0.061,
          neon.alloy,
          horizontal,
        ),
      );
    }
    pieces.push(
      panel(
        [x - side * 0.008, 0.526, 0],
        [0.167, 0.563, 0.039],
        0.042,
        neon.rim,
        horizontal,
      ),
    );

    for (const face of [-1, 1]) {
      pieces.push(
        pipe(
          [
            [side * 0.61, 0.297, face * 0.423],
            [side * 0.603, 0.301, face * 0.514],
            [side * 0.534, 0.389, face * 0.606],
            [side * 0.413, 0.397, face * 0.623],
            [side * 0.292, 0.298, face * 0.631],
          ],
          0.029,
          neon.recess,
          7,
        ),
        branch(
          [side * 0.256, 0.278, face * 0.633],
          [side * 0.334, 0.331, face * 0.633],
          0.042,
          0.041,
          neon.chassis,
        ),
        panel(
          [side * 0.36, 0.078, face * 0.735],
          [0.17, 0.082, 0.115],
          0.023,
          neon.chassis,
        ),
        plate(
          [side * 0.36, 0.082, face * 0.798],
          [0.105, 0.035, 0.012],
          neon.teal,
        ),
      );
    }
  }

  // The emitter cradle rises clear of the crystal faces on two open trusses.
  for (const side of [-1, 1]) {
    const upright = (x: number, y: number, z: number): OrbVector => [
      x * side,
      y,
      z,
    ];
    const elbow = upright(0.513, 0.964, -0.086);
    const jaw = upright(0.367, 1.224, -0.086);
    const cap = upright(0.214, 1.327, -0.086);
    pieces.push(
      panel(
        upright(0.64, 0.544, -0.088),
        [0.25, 0.22, 0.3],
        0.048,
        neon.recess,
      ),
      branch(upright(0.66, 0.501, -0.088), elbow, 0.099, 0.072, neon.chassis),
      branch(upright(0.48, 0.52, -0.248), elbow, 0.049, 0.039, neon.alloy),
      branch(upright(0.605, 0.61, 0.13), elbow, 0.032, 0.031, neon.rim),
      branch(elbow, jaw, 0.073, 0.055, neon.alloy),
      branch(jaw, cap, 0.057, 0.037, neon.rim),
      oval(elbow, [0.097, 0.091, 0.099], neon.chassis, 10),
      branch(elbow, upright(0.513, 0.964, 0.022), 0.064, 0.047, neon.violet),
      branch(jaw, upright(0.3, 1.211, -0.072), 0.043, 0.031, neon.recess),
      facet(cap, [0.055, 0.06, 0.05], neon.aqua),
    );

    // Raised power cartridges have visible gaps, end caps and cable couplers.
    const x = side * 0.879;
    const z = side * 0.264;
    pieces.push(
      panel(
        [x, 0.111, z],
        [0.465, 0.354, 0.167],
        0.066,
        neon.chassis,
        horizontal,
      ),
      panel([x, 0.258, z], [0.354, 0.427, 0.192], 0.043, neon.alloy),
      panel([x, 0.48, z], [0.336, 0.239, 0.116], 0.039, neon.rim, horizontal),
      panel([x, 0.328, z + 0.102], [0.27, 0.238, 0.021], 0.033, neon.recess),
      pipe(
        [
          upright(0.615, 0.29, z),
          upright(0.651, 0.441, z),
          upright(0.752, 0.43, z),
        ],
        0.044,
        neon.chassis,
        6,
      ),
    );
    for (const dx of [-0.071, 0, 0.071]) {
      pieces.push(
        branch(
          [x + dx, 0.247, z + 0.119],
          [x + dx, 0.422, z + 0.119],
          0.024,
          0.024,
          neon.glass,
        ),
        branch(
          [x + dx, 0.387, z + 0.12],
          [x + dx, 0.428, z + 0.12],
          0.03,
          0.029,
          neon.aqua,
        ),
      );
    }
  }

  for (const side of [-1, 1]) {
    const x = side * 0.38;
    pieces.push(
      panel(
        [x, 0.448, 0.54],
        [0.182, 0.236, 0.138],
        0.033,
        neon.chassis,
        undefined,
        -0.24,
      ),
      panel(
        [x, 0.474, 0.615],
        [0.119, 0.132, 0.03],
        0.022,
        neon.recess,
        undefined,
        -0.24,
      ),
      panel(
        [x, 0.517, 0.627],
        [0.071, 0.036, 0.016],
        0.013,
        neon.coral,
        undefined,
        -0.24,
      ),
    );
    for (const y of [0.44, 0.47]) {
      pieces.push(plate([x, y, 0.635], [0.08, 0.012, 0.015], neon.alloy));
    }
  }
  return pieces;
}

function signalRelay(): Piece[] {
  const tilt = 1.19;
  const dishRotation: OrbVector = [tilt, 0, 0];
  const dishOrigin: OrbVector = [0, 0.83, 0.023];
  // The feed supports use the reflector's tilted coordinate system.
  const reflectorPoint = (
    angle: number,
    radius: number,
    height: number,
  ): OrbVector => {
    const z = Math.cos(angle) * radius;
    return [
      Math.sin(angle) * radius,
      dishOrigin[1] + height * Math.cos(tilt) - z * Math.sin(tilt),
      dishOrigin[2] + height * Math.sin(tilt) + z * Math.cos(tilt),
    ];
  };
  const feed = reflectorPoint(0, 0, 0.302);
  const pieces: Piece[] = [
    panel([0, 0.064, 0], [0.93, 0.77, 0.167], 0.12, neon.chassis, horizontal),
    panel([0, 0.151, 0], [0.765, 0.604, 0.065], 0.075, neon.alloy, horizontal),
    panel([0, 0.235, -0.008], [0.479, 0.185, 0.408], 0.044, neon.recess),
    lathe(
      [
        [0, 0.277],
        [0.23, 0.277],
        [0.23, 0.355],
        [0.178, 0.395],
        [0.109, 0.561],
        [0.13, 0.718],
        [0, 0.718],
      ],
      neon.chassis,
      [0, 0, -0.05],
      10,
    ),
    ring([0, 0.356, -0.05], 0.221, 0.024, neon.alloy),
    panel([0, 0.378, 0.193], [0.233, 0.145, 0.13], 0.031, neon.alloy),
    panel([0, 0.393, 0.262], [0.166, 0.077, 0.023], 0.02, neon.recess),
    panel([0, 0.399, 0.278], [0.078, 0.038, 0.014], 0.014, neon.coral),
    lathe(
      [
        [0, -0.164],
        [0.126, -0.148],
        [0.22, -0.078],
        [0.331, 0.041],
        [0.425, 0.147],
        [0.434, 0.176],
        [0.417, 0.198],
        [0.39, 0.192],
      ],
      neon.alloy,
      dishOrigin,
      24,
      dishRotation,
    ),
    lathe(
      [
        [0.397, 0.195],
        [0.35, 0.151],
        [0.269, 0.093],
        [0.181, 0.047],
        [0.088, 0.023],
        [0, 0.019],
      ],
      neon.glass,
      dishOrigin,
      24,
      dishRotation,
    ),
    lathe(
      [
        [0, 0.017],
        [0.113, 0.017],
        [0.125, 0.052],
        [0.091, 0.096],
        [0.058, 0.113],
        [0, 0.113],
      ],
      neon.chassis,
      dishOrigin,
      12,
      dishRotation,
    ),
    branch(reflectorPoint(0, 0, 0.084), feed, 0.051, 0.035, neon.rim),
    facet(feed, [0.079, 0.074, 0.092], neon.coral, dishRotation),
    oval(reflectorPoint(0, 0, 0.367), [0.044, 0.04, 0.025], "#ffd6ee", 8),
    panel([0, 0.82, -0.15], [0.34, 0.34, 0.143], 0.065, neon.chassis),
    branch([0, 0.82, -0.202], [0, 1.251, -0.202], 0.07, 0.042, neon.alloy),
    branch([0, 1.183, -0.202], [0, 1.473, -0.202], 0.041, 0.021, neon.rim),
    panel([0, 1.218, -0.202], [0.379, 0.091, 0.105], 0.032, neon.chassis),
    facet([0, 1.465, -0.202], [0.049, 0.054, 0.047], neon.aqua),
  ];

  for (const base of bands(3)) {
    const angle = base + Math.PI / 6;
    const hinge = reflectorPoint(angle, 0.391, 0.194);
    const bent = reflectorPoint(angle, 0.275, 0.251);
    pieces.push(
      oval(hinge, [0.04, 0.041, 0.043], neon.chassis, 8),
      branch(hinge, bent, 0.029, 0.021, neon.rim),
      branch(bent, feed, 0.022, 0.014, neon.alloy),
      facet(
        reflectorPoint(angle, 0.411, 0.216),
        [0.026, 0.025, 0.025],
        neon.aqua,
      ),
    );
  }

  for (const side of [-1, 1]) {
    const x = side * 0.746;
    const rotation: OrbVector = [0, -side * 0.19, 0];
    pieces.push(
      panel(
        [side * 0.551, 0.057, 0],
        [0.604, 0.589, 0.147],
        0.094,
        neon.chassis,
        horizontal,
      ),
      panel(
        [side * 0.575, 0.182, -0.027],
        [0.478, 0.531, 0.163],
        0.062,
        neon.alloy,
        horizontal,
      ),
      branch(
        [side * 0.227, 0.291, 0.122],
        [side * 0.414, 0.662, -0.041],
        0.056,
        0.051,
        neon.chassis,
      ),
      branch(
        [side * 0.515, 0.169, -0.235],
        [side * 0.414, 0.662, -0.041],
        0.048,
        0.053,
        neon.alloy,
      ),
      branch(
        [side * 0.299, 0.662, -0.041],
        [side * 0.469, 0.662, -0.041],
        0.057,
        0.076,
        neon.rim,
      ),
      branch(
        [side * 0.467, 0.662, -0.041],
        [side * 0.49, 0.662, -0.041],
        0.039,
        0.033,
        neon.violet,
      ),
      branch(
        [side * 0.615, 0.266, -0.158],
        [x, 0.565, -0.122],
        0.047,
        0.035,
        neon.chassis,
      ),
      branch(
        [side * 0.461, 0.213, 0.158],
        [x, 0.542, -0.032],
        0.036,
        0.031,
        neon.rim,
      ),
      panel(
        [x, 0.596, -0.062],
        [0.384, 0.463, 0.103],
        0.067,
        neon.alloy,
        rotation,
      ),
      panel(
        [x, 0.597, -0.001],
        [0.296, 0.368, 0.037],
        0.041,
        neon.recess,
        rotation,
      ),
      panel(
        [x, 0.873, -0.073],
        [0.252, 0.139, 0.113],
        0.036,
        neon.rim,
        rotation,
      ),
      branch(
        [x, 0.825, -0.071],
        [x, 0.904, -0.076],
        0.054,
        0.044,
        neon.chassis,
      ),
      branch(
        [x, 0.908, -0.08],
        [x + side * 0.053, 1.077, -0.118],
        0.025,
        0.015,
        neon.alloy,
      ),
      oval(
        [x + side * 0.053, 1.077, -0.118],
        [0.029, 0.032, 0.03],
        neon.teal,
        8,
      ),
      panel(
        [side * 0.544, 0.153, 0.258],
        [0.236, 0.135, 0.097],
        0.036,
        neon.recess,
      ),
      panel(
        [side * 0.544, 0.18, 0.316],
        [0.09, 0.052, 0.015],
        0.017,
        neon.coral,
      ),
      oval(
        [side * 0.169, 1.217, -0.201],
        [0.051, 0.058, 0.059],
        neon.violet,
        8,
      ),
    );

    for (const dx of [-0.061, 0.061]) {
      for (const [row, y] of [0.502, 0.593, 0.684].entries()) {
        pieces.push(
          panel(
            [x + dx, y, 0.026 + side * dx * 0.19],
            [0.097, 0.073, 0.025],
            0.019,
            row === 2 ? neon.teal : neon.glass,
            rotation,
          ),
        );
      }
    }
  }

  return pieces;
}

const lunarFinishes = {
  glaze: [lunar.glass, lunar.solar, lunar.cell],
  metal: [lunar.alloy, lunar.gold, lunar.foil],
};
const neonFinishes = {
  glaze: [neon.glass, neon.aqua],
  metal: [neon.alloy, neon.rim],
};

export const modelSpacecraftModels = {
  "lunar-lander": withOrbFinishes(lunarLander, lunarFinishes),
  habitat: withOrbFinishes(moonHabitat, lunarFinishes),
  "neon-core": withOrbFinishes(neonCore, neonFinishes),
  relay: withOrbFinishes(signalRelay, neonFinishes),
} satisfies Partial<Record<OrbMiniatureShape, () => Piece[]>>;
