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
const forward: OrbVector = [-Math.PI / 2, 0, 0];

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
        [0.12, 0.28],
        [0.17, 0.24],
        [0.23, 0.106],
        [0.219, 0.084],
        [0.18, 0.084],
        [0.155, 0.177],
        [0, 0.22],
      ],
      lunar.seal,
      undefined,
      12,
    ),
    lathe(
      [
        [0.221, 0.098],
        [0.24, 0.102],
        [0.227, 0.135],
        [0.212, 0.14],
      ],
      lunar.copper,
      undefined,
      12,
    ),
  ];

  for (const angle of bands(4)) {
    const rotation: OrbVector = [0, angle, 0];
    const legAngle = angle + Math.PI / 4;
    const hip = radial(legAngle, 0.48, 0.43);
    const ankle = radial(legAngle, 0.84, 0.067);
    const pistonTop = radial(legAngle, 0.64, 0.27);
    const pad = radial(legAngle, 0.84, 0);
    pieces.push(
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
      branch([x, 0.63, 0], [x, 0.532, 0], 0.05, 0.076, lunar.seal),
    );
  }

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
    branch([-0.19, 0.775, 0], [-0.29, 0.942, 0], 0.028, 0.015, lunar.frame),
    branch([-0.394, 0.933, 0], [-0.205, 0.951, 0], 0.014, 0.021, lunar.copper),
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
      neon.teal,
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
        [0.223, 0.054, 0.013],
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
      panel(
        [x - side * 0.008, 0.552, 0],
        [0.071, 0.3, 0.015],
        0.024,
        neon.teal,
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
          face === side ? neon.violet : neon.teal,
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
  return pieces;
}

function signalRelay(): Piece[] {
  const dishTilt = 0.18;
  const dishRotation: OrbVector = [-Math.PI / 2 + dishTilt, 0, 0];
  const faceRotation: OrbVector = [dishTilt, 0, 0];
  const pieces: Piece[] = [
    panel([0, 0.064, 0], [0.86, 0.65, 0.167], 0.12, neon.chassis, horizontal),
    panel([0, 0.151, 0], [0.725, 0.519, 0.065], 0.075, neon.alloy, horizontal),
    panel([0, 0.221, -0.008], [0.415, 0.185, 0.389], 0.044, neon.recess),
    lathe(
      [
        [0, 0.29],
        [0.185, 0.29],
        [0.153, 0.377],
        [0.104, 0.55],
        [0.138, 0.668],
        [0, 0.668],
      ],
      neon.chassis,
      [0, 0, 0.065],
      8,
    ),
    panel([0, 0.405, -0.071], [0.173, 0.221, 0.047], 0.027, neon.alloy),
    panel([0, 0.411, -0.1], [0.069, 0.158, 0.017], 0.018, neon.coral),
    lathe(
      [
        [0, -0.146],
        [0.124, -0.129],
        [0.183, -0.082],
        [0.268, 0.015],
        [0.31, 0.108],
        [0.294, 0.142],
        [0.27, 0.135],
        [0.217, 0.065],
        [0.113, 0.012],
        [0, 0.004],
      ],
      neon.alloy,
      [0, 0.687, -0.066],
      16,
      dishRotation,
    ),
    lathe(
      [
        [0.113, 0.019],
        [0.215, 0.072],
        [0.267, 0.142],
      ],
      neon.recess,
      [0, 0.688, -0.073],
      16,
      dishRotation,
    ),
    ring([0, 0.712, -0.209], 0.274, 0.022, neon.teal, faceRotation),
    lathe(
      [
        [0, 0.017],
        [0.116, 0.017],
        [0.133, 0.04],
        [0.127, 0.085],
        [0.1, 0.108],
        [0, 0.108],
      ],
      neon.chassis,
      [0, 0.693, -0.087],
      12,
      dishRotation,
    ),
    facet(
      [0, 0.715, -0.191],
      [0.128, 0.119, 0.091],
      neon.coral,
      [0.18, -0.23, 0.14],
    ),
    oval([0, 0.734, -0.263], [0.066, 0.049, 0.025], "#ffd6ee", 8),
    panel([0, 0.697, 0.118], [0.31, 0.3, 0.12], 0.06, neon.chassis),
    panel([0, 0.707, 0.187], [0.2, 0.153, 0.026], 0.037, neon.violet),
  ];

  for (const side of [-1, 1]) {
    pieces.push(
      panel(
        [side * 0.337, 0.152, -0.072],
        [0.404, 0.155, 0.122],
        0.036,
        neon.recess,
        [0, Math.PI / 2, 0],
      ),
      panel(
        [side * 0.385, 0.173, -0.143],
        [0.124, 0.039, 0.092],
        0.018,
        neon.coral,
        horizontal,
      ),
      pipe(
        [
          [side * 0.135, 0.285, 0.15],
          [side * 0.242, 0.41, 0.146],
          [side * 0.322, 0.565, 0.101],
          [side * 0.329, 0.682, 0.02],
        ],
        0.045,
        neon.chassis,
        6,
      ),
      branch(
        [side * 0.218, 0.68, 0.017],
        [side * 0.363, 0.68, 0.017],
        0.062,
        0.065,
        neon.rim,
      ),
      branch(
        [side * 0.361, 0.68, 0.017],
        [side * 0.382, 0.68, 0.017],
        0.047,
        0.039,
        neon.violet,
      ),
      branch(
        [side * 0.121, 0.803, 0.11],
        [side * 0.229, 0.951, 0.12],
        0.031,
        0.021,
        neon.alloy,
      ),
      branch(
        [side * 0.229, 0.951, 0.12],
        [side * 0.238, 1.13, 0.131],
        0.023,
        0.015,
        neon.rim,
      ),
      branch(
        [side * 0.238, 1.109, 0.131],
        [side * 0.266, 1.154, 0.134],
        0.024,
        0.019,
        neon.aqua,
      ),
    );
  }

  return pieces;
}

export const modelSpacecraftModels = {
  "lunar-lander": lunarLander,
  habitat: moonHabitat,
  "neon-core": neonCore,
  relay: signalRelay,
} satisfies Partial<Record<OrbMiniatureShape, () => Piece[]>>;
