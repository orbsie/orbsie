import * as THREE from "three";
import type { OrbMiniatureShape, OrbVector } from "./landing-orb-art-types";
import {
  bands,
  branch,
  facet,
  lathe,
  oval,
  pipe,
  ring,
  type Piece,
} from "./landing-orb-model-parts";

const tau = Math.PI * 2;
const cacao = "#633139";
const milkChocolate = "#94523e";
const biscuit = "#da9655";
const waferCream = "#ffcf8d";
const vanilla = "#ffe5bd";
const raspberry = "#cc426b";
const mint = "#59ae9f";

function surface(
  across: number,
  along: number,
  sample: (u: number, v: number) => OrbVector,
  closed = false,
) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const stride = across + 1;
  for (let row = 0; row <= along; row++) {
    for (let column = 0; column <= across; column++) {
      const u = column / across;
      const v = row / along;
      positions.push(...sample(u, v));
      uvs.push(u, v);
      if (column === across || row === along) continue;
      const a = row * stride + column;
      indices.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  // Keep texture coordinates split while smoothing a closed surface's normals.
  if (closed) {
    const normals = geometry.getAttribute("normal");
    const seam = new THREE.Vector3();
    const other = new THREE.Vector3();
    for (let i = 0; i <= along; i++) {
      const first = i * stride;
      const last = first + across;
      seam.fromBufferAttribute(normals, first);
      other.fromBufferAttribute(normals, last);
      seam.add(other).normalize();
      normals.setXYZ(first, seam.x, seam.y, seam.z);
      normals.setXYZ(last, seam.x, seam.y, seam.z);
    }
  }
  return geometry;
}

function around(radius: number, y: number, angle: number): OrbVector {
  return [radius * Math.cos(angle), y, -radius * Math.sin(angle)];
}

function beveledPanel(
  outline: readonly (readonly [number, number])[],
  depth: number,
  bevel: number,
  color: string,
  position: OrbVector,
  rotation?: OrbVector,
): Piece {
  const shape = new THREE.Shape(
    outline.map(([x, y]) => new THREE.Vector2(x, y)),
  );
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    steps: 1,
  });
  geometry.translate(0, 0, -depth / 2);
  return { geometry, color, position, rotation };
}

function slab(
  position: OrbVector,
  [width, height, length]: OrbVector,
  color: string,
  bevel = 0.012,
): Piece {
  const x = width / 2 - bevel;
  const z = length / 2 - bevel;
  const corner = 0.26 * Math.min(x, z);
  return beveledPanel(
    [
      [-x + corner, -z],
      [x - corner, -z],
      [x, -z + corner],
      [x, z - corner],
      [x - corner, z],
      [-x + corner, z],
      [-x, z - corner],
      [-x, -z + corner],
    ],
    height - 2 * bevel,
    bevel,
    color,
    position,
    [-Math.PI / 2, 0, 0],
  );
}

function pastryDoor(
  center: OrbVector,
  radius: number,
  legs: number,
  turn = 0,
): Piece[] {
  const [x, y, z] = center;
  const position = (u: number, v: number, depth: number): OrbVector => [
    x + Math.cos(turn) * u + Math.sin(turn) * depth,
    y + v,
    z - Math.sin(turn) * u + Math.cos(turn) * depth,
  ];
  const arch = Array.from({ length: 7 }, (_, index): [number, number] => {
    const angle = (index * Math.PI) / 6;
    return [radius * Math.cos(angle), legs + radius * Math.sin(angle)];
  });
  const pieces = [
    beveledPanel(
      [[-radius, 0], [radius, 0], ...arch],
      0.034,
      0.008,
      cacao,
      center,
      [0, turn, 0],
    ),
  ];
  for (const side of [-1, 1]) {
    pieces.push(
      branch(
        position(side * radius, 0, 0.025),
        position(side * radius, legs, 0.025),
        0.027,
        0.021,
        waferCream,
      ),
      facet(
        position(side * radius, legs, 0.025),
        [0.029, 0.022, 0.022],
        vanilla,
      ),
    );
  }
  for (let index = 0; index < 7; index++) {
    const a = (index * Math.PI) / 7 + 0.025;
    const b = ((index + 1) * Math.PI) / 7 - 0.025;
    const outer = radius + (index === 3 ? 0.048 : 0.036);
    const voussoir = (r: number, angle: number): [number, number] => [
      r * Math.cos(angle),
      legs + r * Math.sin(angle),
    ];
    pieces.push(
      beveledPanel(
        [
          voussoir(radius - 0.009, a),
          voussoir(outer, a),
          voussoir(outer, b),
          voussoir(radius - 0.009, b),
        ],
        0.033,
        0.006,
        index % 2 === 0 ? vanilla : waferCream,
        position(0, 0, 0.027),
        [0, turn, 0],
      ),
    );
  }
  return pieces;
}

function waferLodge(): Piece[] {
  const x = -0.77;
  const z = 0.035;
  const roof: readonly (readonly [number, number])[] = [
    [-0.263, 0.65],
    [-0.055, 0.935],
    [0.025, 0.958],
    [0.257, 0.665],
    [0.215, 0.628],
    [-0.011, 0.876],
    [-0.222, 0.622],
  ];
  const pieces = [
    slab([x, 0.068, z], [0.51, 0.096, 0.51], milkChocolate),
    slab([x, 0.37, z], [0.414, 0.57, 0.405], biscuit),
    beveledPanel(
      [
        [-0.206, 0.57],
        [0.201, 0.57],
        [-0.012, 0.887],
      ],
      0.386,
      0.013,
      waferCream,
      [x, 0, z],
    ),
    beveledPanel(roof, 0.5, 0.014, cacao, [x, 0, z]),
    slab([x, 0.15, z], [0.443, 0.045, 0.434], waferCream),
    slab([x, 0.417, z], [0.435, 0.051, 0.427], milkChocolate),
    slab([x, 0.62, z], [0.456, 0.065, 0.438], vanilla),
    ...pastryDoor([x + 0.005, 0.17, z + 0.198], 0.102, 0.119),
    ...pastryDoor([x - 0.007, 0.445, z + 0.2], 0.064, 0.065),
    ...pastryDoor([x, 0.187, z - 0.196], 0.105, 0.134, Math.PI),
    pipe(
      [
        [x - 0.022, 0.935, z - 0.283],
        [x - 0.007, 0.964, z],
        [x - 0.012, 0.942, z + 0.288],
      ],
      0.026,
      vanilla,
      12,
    ),
  ];
  for (const side of [-1, 1]) {
    for (let row = 1; row < 4; row++) {
      const u = row / 4;
      const edge = x + side * (0.018 + 0.208 * u);
      const y = 0.93 - 0.26 * u;
      pieces.push(
        branch(
          [edge, y, z - 0.249],
          [edge, y, z + 0.251],
          0.015,
          0.015,
          milkChocolate,
        ),
      );
    }
  }
  return pieces;
}

function sugarTurret(): Piece[] {
  const center: OrbVector = [0.704, 0, -0.095];
  const pieces = [
    lathe(
      [
        [0, 0.047],
        [0.206, 0.047],
        [0.234, 0.091],
        [0.206, 0.134],
        [0.167, 0.16],
        [0.155, 0.439],
        [0.192, 0.502],
        [0.23, 0.522],
        [0.232, 0.562],
        [0.18, 0.584],
        [0, 0.584],
      ],
      biscuit,
      center,
      12,
    ),
    lathe(
      [
        [0.193, 0.125],
        [0.217, 0.142],
        [0.205, 0.187],
        [0.164, 0.194],
      ],
      milkChocolate,
      center,
      12,
    ),
    lathe(
      [
        [0.172, 0.497],
        [0.233, 0.52],
        [0.243, 0.55],
        [0.214, 0.584],
        [0.167, 0.586],
      ],
      cacao,
      center,
      12,
    ),
    ...pastryDoor([center[0], 0.19, center[2] + 0.146], 0.081, 0.133),
    {
      geometry: surface(
        42,
        7,
        (u, v) => {
          const angle = u * tau;
          const radius = 0.213 * (1 - v) ** 1.28 + 0.004;
          const curl = angle + v * 1.75;
          return [
            center[0] +
              radius * (1 + 0.13 * Math.cos(angle * 7)) * Math.cos(curl) +
              0.083 * v ** 3,
            0.563 + 0.39 * v + 0.035 * Math.cos(angle * 7) * (1 - v) ** 3,
            center[2] -
              radius * (1 + 0.13 * Math.cos(angle * 7)) * Math.sin(curl),
          ];
        },
        true,
      ),
      color: mint,
    },
    oval([0.785, 0.958, -0.095], [0.035, 0.033, 0.033], raspberry, 10),
    slab([0.501, 0.333, -0.14], [0.36, 0.074, 0.264], cacao),
    slab([0.503, 0.381, -0.14], [0.371, 0.05, 0.275], waferCream),
  ];
  for (const z of [-0.258, -0.022]) {
    pieces.push(
      branch([0.398, 0.451, z], [0.627, 0.451, z], 0.023, 0.023, milkChocolate),
      branch([0.477, 0.38, z], [0.477, 0.451, z], 0.017, 0.017, cacao),
      branch([0.59, 0.38, z], [0.59, 0.451, z], 0.017, 0.017, cacao),
    );
  }
  return pieces;
}

function cupcake(): Piece[] {
  const wrapper = [
    [0.416, 0.074, 0.015],
    [0.423, 0.095, 0.022],
    [0.433, 0.147, 0.026],
    [0.446, 0.235, 0.031],
    [0.467, 0.36, 0.036],
    [0.477, 0.398, 0.026],
  ] as const;
  const flutes = 12;
  const wrapPoint = (angle: number, row: number, offset = 0) => {
    const [radius, y, fold] = wrapper[row];
    return around(radius + fold * Math.cos(angle * flutes) + offset, y, angle);
  };
  const crumb = [
    [0.447, 0.354, 0.019],
    [0.501, 0.385, 0.025],
    [0.526, 0.43, 0.022],
    [0.512, 0.475, 0.018],
    [0.462, 0.514, 0.015],
    [0.353, 0.543, 0.01],
  ] as const;
  const icingPoint = (progress: number, section: number, offset = 0) => {
    const angle = -0.86 + progress * tau * 2.63;
    const radius = 0.383 * (1 - progress) ** 0.83 + 0.016;
    const start = 0.56 + 0.44 * Math.min(1, progress / 0.11);
    const tip = Math.min(1, (1 - progress) / 0.105);
    const breadth = (0.112 - 0.057 * progress) * start * tip + 0.006;
    const height = (0.114 - 0.055 * progress) * start * tip + 0.004;
    // The subtle lobes give the icing the cross section of a piping nozzle.
    const fluting = 1 + 0.105 * Math.cos(section * 5);
    return around(
      radius + (breadth * fluting + offset) * Math.cos(section),
      0.576 +
        0.562 * progress +
        (height * fluting + offset) * Math.sin(section),
      angle,
    );
  };
  const ribbonHalfWidth = (progress: number) =>
    0.014 + 0.62 * Math.sin(Math.PI * progress) ** 0.74 * (1 - 0.52 * progress);
  const pieces: Piece[] = [
    lathe(
      [
        [0, 0.012],
        [0.492, 0.012],
        [0.538, 0.026],
        [0.557, 0.064],
        [0.515, 0.105],
        [0.452, 0.118],
        [0, 0.118],
      ],
      cacao,
      undefined,
      32,
    ),
    lathe(
      [
        [0.5, 0.045],
        [0.557, 0.046],
        [0.56, 0.065],
        [0.534, 0.081],
        [0.5, 0.083],
      ],
      waferCream,
      undefined,
      32,
    ),
    ...waferLodge(),
    ...sugarTurret(),
    {
      geometry: surface(
        48,
        5,
        (u, v) => wrapPoint(u * tau, Math.round(v * 5)),
        true,
      ),
      color: "#d78d51",
    },
    {
      geometry: surface(
        48,
        1,
        (u, v) => {
          const t = u * tau;
          return around(
            0.445 + 0.009 * v + 0.029 * Math.cos(t * flutes),
            0.155 + 0.056 * v,
            t,
          );
        },
        true,
      ),
      color: cacao,
    },
    {
      geometry: surface(
        48,
        1,
        (u, v) => {
          const t = u * tau;
          const r = 0.471 + 0.034 * Math.cos(t * flutes) + v * 0.008;
          return around(r, 0.309 + 0.043 * v, t);
        },
        true,
      ),
      color: "#713744",
    },
    ...bands(flutes).map((angle): Piece => ({
      geometry: surface(2, 4, (u, v) =>
        wrapPoint(
          angle + ((0.5 + (u - 0.5) * 0.24) * tau) / flutes,
          Math.round(v * 4) + 1,
          0.007,
        ),
      ),
      color: "#a55e45",
    })),
    {
      geometry: surface(
        36,
        5,
        (u, v) => {
          const [radius, y, ridge] = crumb[Math.round(v * 5)];
          const angle = u * tau;
          return around(
            radius + ridge * Math.cos(angle * 12),
            y + ridge * 0.35 * Math.sin(angle * 12),
            angle,
          );
        },
        true,
      ),
      color: "#be7645",
    },
    {
      geometry: surface(
        48,
        4,
        (u, v) => {
          const angle = u * tau;
          const drape = (0.5 + 0.5 * Math.cos(angle * 9 + 0.31)) ** 2;
          return around(
            0.547 - 0.084 * v ** 3 + 0.019 * Math.sin(v * Math.PI),
            0.462 - 0.095 * drape * (1 - v) ** 3 + 0.08 * v,
            angle,
          );
        },
        true,
      ),
      color: cacao,
    },
    ...pastryDoor([0, 0.145, 0.443], 0.119, 0.151),
    ...pastryDoor([-0.024, 0.132, -0.443], 0.104, 0.147, Math.PI),
    slab([0, 0.044, 0.619], [0.435, 0.068, 0.287], milkChocolate),
    slab([0, 0.088, 0.586], [0.366, 0.043, 0.241], biscuit),
    slab([0, 0.132, 0.535], [0.304, 0.045, 0.205], waferCream),
    lathe(
      [
        [0.35, 0.477],
        [0.455, 0.543],
        [0.485, 0.576],
        [0.451, 0.624],
        [0.343, 0.667],
        [0.267, 0.785],
        [0.176, 0.92],
        [0.074, 1.032],
        [0.02, 1.121],
        [0, 1.138],
      ],
      "#f4a5ba",
      undefined,
      24,
    ),
    {
      geometry: surface(54, 10, (u, v) => {
        const halfWidth = ribbonHalfWidth(u);
        return icingPoint(u, -0.47 + halfWidth + v * (tau - 2 * halfWidth));
      }),
      color: "#ffe3bf",
    },
    {
      geometry: surface(54, 3, (u, v) =>
        icingPoint(u, -0.47 + (2 * v - 1) * ribbonHalfWidth(u)),
      ),
      color: "#ef83a6",
    },
    oval([0.007, 1.136, 0.012], [0.033, 0.023, 0.03], vanilla),
    beveledPanel(
      [
        [-0.071, -0.142],
        [0.09, -0.128],
        [0.098, 0.196],
        [0.045, 0.225],
        [-0.081, 0.204],
      ],
      0.044,
      0.014,
      cacao,
      [0.216, 1.035, -0.028],
      [0.14, -0.32, -0.29],
    ),
    beveledPanel(
      [
        [-0.086, -0.16],
        [0.085, -0.16],
        [0.096, 0.138],
        [0.073, 0.177],
        [-0.055, 0.18],
        [-0.093, 0.145],
      ],
      0.038,
      0.012,
      "#d68c49",
      [0.295, 0.98, 0.096],
      [0.16, -0.15, -0.42],
    ),
    oval([-0.105, 1.155, -0.064], [0.116, 0.109, 0.1], "#b92455", 14),
    oval([-0.143, 1.193, 0.015], [0.032, 0.027, 0.019], "#f46f87"),
    pipe(
      [
        [-0.104, 1.226, -0.072],
        [-0.134, 1.317, -0.065],
        [-0.204, 1.379, -0.049],
        [-0.251, 1.368, -0.033],
      ],
      0.017,
      "#773442",
    ),
    facet(
      [-0.218, 1.313, -0.038],
      [0.095, 0.026, 0.044],
      "#7fa349",
      [0, 0.46, -0.45],
    ),
  ];

  const waferTurn = new THREE.Euler(0.16, -0.15, -0.42);
  const waferCenter = new THREE.Vector3(0.295, 0.98, 0.096);
  for (const face of [-1, 1]) {
    for (const y of [-0.08, 0.009, 0.098]) {
      const onWafer = (x: number, row: number): OrbVector =>
        new THREE.Vector3(x, row, 0.024 * face)
          .applyEuler(waferTurn)
          .add(waferCenter)
          .toArray();
      pieces.push(
        branch(
          onWafer(-0.079, y - 0.022),
          onWafer(0.081, y + 0.024),
          0.012,
          0.012,
          "#f4bd76",
        ),
      );
    }
  }

  const sugar = ["#149497", "#ae3b87", "#ecae3c", "#7862bd"];
  const sprinkles = [
    [0.065, 0.54],
    [0.126, 0.25],
    [0.177, 0.66],
    [0.233, 0.37],
    [0.296, 0.91],
    [0.353, 0.39],
    [0.412, 0.75],
    [0.482, 0.33],
    [0.54, 0.69],
    [0.602, 0.42],
    [0.663, 0.59],
    [0.715, 0.31],
    [0.775, 0.76],
    [0.833, 0.43],
    [0.891, 0.31],
  ];
  sprinkles.forEach(([progress, section], index) => {
    pieces.push(
      facet(
        icingPoint(progress, section, 0.01),
        [0.039 - progress * 0.011, 0.026, 0.021],
        sugar[index % sugar.length],
        [section, progress * tau * 2.63, index % 2 ? -0.65 : 0.49],
      ),
    );
  });
  return pieces;
}

function mintColumn(
  x: number,
  z: number,
  height: number,
  color: string,
): Piece[] {
  const position: OrbVector = [x, 0, z];
  const pieces: Piece[] = [
    lathe(
      [
        [0, 0.05],
        [0.164, 0.05],
        [0.176, 0.083],
        [0.146, 0.139],
        [0.109, 0.148],
        [0, 0.148],
      ],
      milkChocolate,
      position,
      16,
    ),
    lathe(
      [
        [0.105, height - 0.135],
        [0.147, height - 0.119],
        [0.166, height - 0.078],
        [0.15, height - 0.028],
        [0.1, height + 0.006],
        [0.044, height + 0.068],
        [0, height + 0.07],
      ],
      color,
      position,
      24,
    ),
    ring([x, height - 0.102, z], 0.143, 0.021, waferCream),
    oval([x, height + 0.072, z], [0.053, 0.044, 0.053], color, 12),
  ];
  for (const angle of bands(6)) {
    [vanilla, color].forEach((stripe, index) => {
      const span = tau / 6;
      pieces.push({
        color: stripe,
        geometry: surface(3, 10, (u, v) => {
          const r = 0.108 + 0.035 * (2 * v - 1) ** 4;
          const a = angle + (span * (index + u)) / 2 + 4.7 * v;
          return [
            x + r * Math.cos(a),
            0.126 + (height - 0.236) * v,
            z - r * Math.sin(a),
          ];
        }),
      });
    });
  }
  return pieces;
}

function peppermint(): Piece[] {
  const center = 1.082;
  const radius = 0.371;
  const sectors = 6;
  const mouth = tau / sectors;
  const colors = ["#fff0d8", "#d63a60"];
  const pieces: Piece[] = [
    ...mintColumn(-0.618, -0.075, 0.96, mint),
    ...mintColumn(0.592, -0.075, 0.96, raspberry),
    ring([0, center, -0.021], radius + 0.014, 0.031, milkChocolate, [0, 0, 0]),
  ];
  // The striped span and biscuit footings leave an opening above the channel.
  const spring = 0.345;
  for (const side of [-1, 1]) {
    pieces.push(
      slab([side * 0.534, 0.045, 0.055], [0.43, 0.086, 0.62], cacao),
      slab([side * 0.534, 0.099, 0.055], [0.398, 0.045, 0.55], waferCream),
      slab([side * 0.534, 0.201, 0.055], [0.267, 0.192, 0.367], colors[0]),
      slab([side * 0.534, 0.305, 0.055], [0.264, 0.089, 0.366], colors[1]),
    );
  }
  const archSweep = Math.PI / 11;
  for (let i = 0; i < 11; i++) {
    const from = i * archSweep + 0.006;
    const to = (i + 1) * archSweep - 0.006;
    const archPoint = (angle: number, radius: number): [number, number] => [
      radius * Math.cos(angle),
      spring + radius * 0.88 * Math.sin(angle),
    ];
    pieces.push(
      beveledPanel(
        [
          archPoint(from, 0.407),
          archPoint(from, 0.66),
          archPoint(to, 0.66),
          archPoint(to, 0.407),
        ],
        0.245,
        0.005,
        colors[i % 2],
        [0, 0, 0.087],
      ),
    );
  }
  const candyRim = [
    [radius, -0.064],
    [radius + 0.015, -0.046],
    [radius + 0.019, 0],
    [radius + 0.015, 0.046],
    [radius, 0.064],
  ] as const;

  for (const baseAngle of bands(sectors)) {
    colors.forEach((color, index) => {
      const angleAt = (u: number, r: number) => {
        const width = (0.25 + 0.25 * r ** 0.7) * mouth;
        const start = index === 0 ? width * 0.5 : -width * 0.5;
        const sweep = index === 0 ? mouth - width : width;
        return baseAngle + start + sweep * u + 1.53 * (r ** 1.24 - 1);
      };
      for (const face of [-1, 1]) {
        pieces.push({
          geometry: surface(4, 7, (u, v) => {
            const r = 0.025 + 0.975 * v;
            const angle = angleAt(u, r);
            return [
              -face * radius * r * Math.cos(angle),
              center + radius * r * Math.sin(angle),
              face * (0.104 - 0.04 * r ** 3),
            ];
          }),
          color,
        });
      }
      pieces.push({
        geometry: surface(5, 4, (u, v) => {
          const [r, z] = candyRim[Math.round(v * 4)];
          const angle = angleAt(u, 1);
          return [r * Math.cos(angle), center + r * Math.sin(angle), z];
        }),
        color,
      });
    });
  }
  pieces.push(
    oval([0, center, -0.102], [0.019, 0.019, 0.0045], colors[0]),
    oval([0, center, 0.102], [0.019, 0.019, 0.0045], colors[0]),
  );
  for (const angle of bands(12)) {
    pieces.push(
      facet(
        [0.459 * Math.cos(angle), center + 0.459 * Math.sin(angle), -0.058],
        [0.028, 0.028, 0.025],
        waferCream,
      ),
    );
  }
  return pieces;
}

function solarSail(side: number): Piece[] {
  const anchor: OrbVector = [side * 0.397, 0.64, 0.042];
  const rotation: OrbVector = [-0.82, -0.31, 0.35];
  const span = side > 0 ? 1.1 : 0.74;
  const turn = new THREE.Euler(...rotation);
  const origin = new THREE.Vector3(...anchor);
  const onSail = (x: number, y: number, z = 0): OrbVector =>
    new THREE.Vector3(side * x, y, z).applyEuler(turn).add(origin).toArray();
  const corners = [
    [0, 0],
    [0.32, -0.485],
    [span, -0.21],
    [span * 0.82, 0.406],
  ] as const;
  const outline = corners.map(([x, y]): [number, number] => [side * x, y]);
  const outlineColor = "#9b775e";
  const silk = side > 0 ? ["#ffe0a1", "#d89767"] : ["#87c9d0", "#416599"];
  const pieces: Piece[] = [
    branch([side * 0.221, 0.607, 0.01], anchor, 0.058, 0.047, outlineColor),
    beveledPanel(outline, 0.022, 0.006, outlineColor, anchor, rotation),
  ];
  const split = [side * span * 0.48, 0.003] as const;
  for (const face of [-1, 1]) {
    const center = onSail(0, 0, face * 0.018);
    outline.forEach((corner, index) => {
      const next = outline[(index + 1) % outline.length];
      pieces.push(
        beveledPanel(
          [corner, next, split],
          0.006,
          0.002,
          silk[index % 2],
          center,
          rotation,
        ),
      );
    });
  }
  for (const [x, y] of corners.slice(1)) {
    pieces.push(
      branch(anchor, onSail(x, y, 0.025), 0.02, 0.014, "#e5bd8b"),
      facet(onSail(x, y), [0.034, 0.034, 0.034], "#d9ab80"),
    );
  }
  return pieces;
}

function antennaDish(): Piece[] {
  const anchor: OrbVector = [-0.364, 1.139, 0.035];
  const rotation: OrbVector = [0.96, 0.25, 0.57];
  const turn = new THREE.Euler(...rotation);
  const origin = new THREE.Vector3(...anchor);
  const at = (position: OrbVector): OrbVector =>
    new THREE.Vector3(...position).applyEuler(turn).add(origin).toArray();
  const feed = at([0, 0.227, 0]);
  return [
    branch([-0.133, 0.866, 0.014], at([0, 0.01, 0]), 0.05, 0.036, "#4a5664"),
    branch([-0.242, 0.94, 0.053], at([0, 0.026, 0]), 0.025, 0.023, "#c08555"),
    lathe(
      [
        [0, 0.005],
        [0.076, 0.009],
        [0.118, 0.031],
        [0.17, 0.06],
        [0.218, 0.115],
        [0.24, 0.157],
        [0.224, 0.163],
        [0.209, 0.129],
        [0.163, 0.081],
        [0.114, 0.053],
        [0.06, 0.041],
        [0, 0.039],
      ],
      "#f1dbad",
      anchor,
      32,
      rotation,
    ),
    lathe(
      [
        [0.217, 0.131],
        [0.242, 0.153],
        [0.239, 0.171],
        [0.222, 0.169],
      ],
      "#c78e52",
      anchor,
      32,
      rotation,
    ),
    ...bands(3).map((angle) =>
      branch(at(around(0.217, 0.142, angle)), feed, 0.012, 0.009, "#526573"),
    ),
    oval(feed, [0.034, 0.038, 0.035], "#eb9e5c", 12),
  ];
}

function ringSatellite(): Piece[] {
  const enamel = "#f6e9d2";
  const brass = "#c78e52";
  const navy = "#304f64";
  const pieces: Piece[] = [
    lathe(
      [
        [0, 0.194],
        [0.112, 0.201],
        [0.195, 0.249],
        [0.247, 0.326],
        [0.281, 0.428],
        [0.292, 0.554],
        [0.28, 0.704],
        [0.237, 0.83],
        [0.172, 0.926],
        [0.089, 0.987],
        [0, 1.008],
      ],
      enamel,
      undefined,
      32,
    ),
    lathe(
      [
        [0.172, 0.233],
        [0.114, 0.223],
        [0.104, 0.16],
        [0.139, 0.149],
        [0.176, 0.182],
        [0.204, 0.246],
        [0.206, 0.262],
        [0.172, 0.233],
      ],
      brass,
      undefined,
      24,
    ),
    lathe(
      [
        [0, 0.169],
        [0.089, 0.165],
        [0.112, 0.181],
        [0.091, 0.218],
        [0, 0.221],
      ],
      navy,
      undefined,
      20,
    ),
    ring([0, 0.369, 0], 0.263, 0.019, "#d4a979"),
    ring([0, 0.835, 0], 0.233, 0.014, "#e2ad76"),
    oval([0.022, 0.993, 0], [0.077, 0.043, 0.069], "#c7ced0", 12),
    branch([0.022, 1.002, 0], [0.092, 1.134, -0.028], 0.025, 0.011, navy),
    facet([0.093, 1.144, -0.028], [0.035, 0.036, 0.035], "#ed9560"),
    ...antennaDish(),
    ...solarSail(-1),
    ...solarSail(1),
  ];

  for (const face of [-1, 1]) {
    const port = (
      y: number,
      z: number,
      radius: number,
      tube: number,
      color: string,
    ) => ring([0, y, face * z], radius, tube, color, [0, 0, 0]);
    pieces.push(
      oval([0, 0.596, face * 0.244], [0.183, 0.168, 0.103], navy, 18),
      port(0.595, 0.318, 0.139, 0.028, brass),
      oval([0, 0.597, face * 0.328], [0.123, 0.123, 0.053], "#4aa2af", 18),
      oval([-0.036, 0.633, face * 0.371], [0.05, 0.03, 0.013], "#aee4d6", 10),
      oval([0.088, 0.791, face * 0.222], [0.047, 0.049, 0.032], navy, 10),
      oval([0.088, 0.791, face * 0.248], [0.025, 0.028, 0.013], "#faab69", 8),
      oval([-0.097, 0.8, face * 0.213], [0.025, 0.025, 0.022], "#8bb2b9", 8),
    );
    for (const angle of bands(8)) {
      pieces.push(
        facet(
          [
            0.148 * Math.cos(angle),
            0.595 + 0.148 * Math.sin(angle),
            face * 0.34,
          ],
          [0.016, 0.016, 0.019],
          "#f4dba6",
        ),
      );
    }
  }

  for (const side of [-1, 1]) {
    const tank: OrbVector = [side * 0.228, 0, -0.024];
    pieces.push(
      lathe(
        [
          [0.042, 0.089],
          [0.084, 0.108],
          [0.102, 0.155],
          [0.103, 0.315],
          [0.084, 0.391],
          [0.042, 0.421],
          [0, 0.421],
        ],
        "#9daeb2",
        tank,
        16,
      ),
      ring([tank[0], 0.185, tank[2]], 0.1, 0.013, navy),
      ring([tank[0], 0.315, tank[2]], 0.1, 0.013, navy),
      lathe(
        [
          [0.053, 0.021],
          [0.078, 0.021],
          [0.082, 0.05],
          [0.051, 0.103],
          [0.029, 0.103],
          [0.026, 0.05],
          [0.053, 0.021],
        ],
        brass,
        tank,
        16,
      ),
      pipe(
        [
          [tank[0], 0.38, 0.039],
          [tank[0] * 1.43, 0.434, 0.041],
          [tank[0] * 1.41, 0.53, 0.048],
          [tank[0], 0.606, 0.048],
        ],
        0.016,
        "#be7255",
        8,
      ),
    );
  }
  return pieces;
}

function gondola(): Piece[] {
  const wicker = "#b67546";
  const darkOak = "#794837";
  const cane = "#efb978";
  const bronze = "#bd8651";
  const leather = "#853e49";
  const basketPoint = (angle: number, y: number, scale = 1): OrbVector => {
    const x = Math.cos(angle);
    const z = -Math.sin(angle);
    const radius = (value: number) =>
      Math.sign(value) * Math.abs(value) ** 0.48;
    return [0.242 * scale * radius(x), y, 0.176 * scale * radius(z)];
  };
  const basketWall = (
    profile: readonly (readonly [number, number])[],
    color: string,
  ): Piece => ({
    geometry: surface(
      40,
      profile.length - 1,
      (u, v) => {
        const [scale, y] = profile[Math.round(v * (profile.length - 1))];
        return basketPoint(u * tau, y, scale);
      },
      true,
    ),
    color,
  });
  const pieces = [
    basketWall(
      [
        [0.73, 0.057],
        [0.82, 0.066],
        [0.98, 0.172],
        [1, 0.242],
        [0.88, 0.242],
        [0.86, 0.169],
        [0.72, 0.09],
      ],
      wicker,
    ),
    basketWall(
      [
        [0.77, 0.055],
        [0.85, 0.063],
        [0.872, 0.113],
        [0.82, 0.125],
        [0.77, 0.055],
      ],
      darkOak,
    ),
    basketWall(
      [
        [0.972, 0.214],
        [1.058, 0.218],
        [1.069, 0.244],
        [1.013, 0.266],
        [0.89, 0.264],
        [0.858, 0.246],
        [0.882, 0.219],
        [0.972, 0.214],
      ],
      cane,
    ),
    slab([0, 0.078, 0], [0.379, 0.052, 0.277], darkOak),
    slab([0, 0.171, -0.093], [0.387, 0.047, 0.119], bronze),
    slab([0, 0.202, -0.096], [0.334, 0.052, 0.107], leather),
    slab([0, 0.097, 0.204], [0.226, 0.049, 0.151], darkOak),
  ];
  // Raised courses and curved splints give the basket a woven edge.
  for (let course = 0; course < 6; course++) {
    const scale = 0.87 + 0.027 * course;
    pieces.push(
      basketWall(
        [
          [scale, 0.105 + course * 0.02],
          [scale + 0.019, 0.11 + course * 0.02],
          [scale, 0.118 + course * 0.02],
        ],
        course % 2 ? "#d99a5d" : "#f0b878",
      ),
    );
  }
  for (const angle of bands(24)) {
    pieces.push(
      pipe(
        [
          basketPoint(angle, 0.077, 0.858),
          basketPoint(angle + 0.018, 0.135, 0.947),
          basketPoint(angle - 0.014, 0.191, 1.007),
          basketPoint(angle, 0.233, 1.05),
        ],
        0.011,
        wicker,
        6,
      ),
    );
  }
  for (const side of [-1, 1]) {
    const x = side * 0.128;
    pieces.push(
      pipe(
        [
          [x, 0.044, -0.217],
          [x, 0.015, -0.151],
          [x, 0.014, 0.144],
          [x, 0.061, 0.245],
        ],
        0.022,
        darkOak,
        10,
      ),
      branch([x, 0.028, -0.129], [x, 0.091, -0.103], 0.022, 0.018, bronze),
      branch([x, 0.028, 0.134], [x, 0.09, 0.13], 0.022, 0.018, bronze),
      oval(
        [side * 0.255, 0.149, 0.032],
        [0.062, 0.077, 0.07],
        side === -1 ? "#c88c52" : "#b76b54",
        12,
      ),
      pipe(
        [
          [side * 0.224, 0.247, 0.025],
          [side * 0.278, 0.21, 0.036],
          [side * 0.289, 0.186, 0.05],
          [side * 0.282, 0.173, 0.082],
        ],
        0.011,
        darkOak,
        7,
      ),
    );
  }

  const rigging = "#765547";
  for (const angle of bands(4).map((phase) => phase + Math.PI / 4)) {
    const lower = basketPoint(angle, 0.227);
    const upper = around(0.165, 0.418, angle);
    const skirt = around(0.097, 0.585, angle);
    pieces.push(
      pipe(
        [lower, basketPoint(angle, 0.281, 0.93), upper, skirt],
        0.012,
        rigging,
        10,
      ),
      branch(
        lower,
        around(0.165, 0.418, angle + Math.PI / 2),
        0.008,
        0.008,
        "#b78355",
      ),
      branch(skirt, around(0.213, 0.716, angle), 0.013, 0.009, "#daad71"),
      oval(lower, [0.028, 0.036, 0.028], bronze, 8),
      oval(upper, [0.027, 0.025, 0.024], cane, 8),
      branch(
        upper,
        around(0.165, 0.418, angle + Math.PI / 2),
        0.014,
        0.014,
        bronze,
      ),
    );
  }
  pieces.push(
    slab([0, 0.422, 0], [0.267, 0.044, 0.116], darkOak, 0.009),
    lathe(
      [
        [0, 0.136],
        [0.048, 0.14],
        [0.059, 0.174],
        [0.059, 0.301],
        [0.043, 0.327],
        [0.023, 0.336],
        [0, 0.336],
      ],
      "#a47768",
      [0.095, 0, 0.058],
      14,
    ),
    ring([0.095, 0.277, 0.058], 0.058, 0.009, darkOak),
    pipe(
      [
        [0.1, 0.327, 0.058],
        [0.157, 0.362, 0.063],
        [0.119, 0.408, 0.043],
        [0.078, 0.442, 0],
      ],
      0.008,
      rigging,
      9,
    ),
  );
  for (const x of [-0.057, 0.057]) {
    pieces.push(
      lathe(
        [
          [0.025, 0.428],
          [0.039, 0.442],
          [0.044, 0.472],
          [0.039, 0.492],
          [0.028, 0.49],
          [0.027, 0.462],
          [0.025, 0.428],
        ],
        bronze,
        [x, 0, 0],
        14,
      ),
      oval([x, 0.472, 0], [0.026, 0.013, 0.026], "#f7c568", 8),
    );
  }
  return pieces;
}

function balloon(): Piece[] {
  const envelope = new THREE.SplineCurve(
    [
      [0.088, 0.571],
      [0.12, 0.626],
      [0.202, 0.699],
      [0.316, 0.791],
      [0.407, 0.913],
      [0.45, 1.042],
      [0.458, 1.16],
      [0.415, 1.3],
      [0.326, 1.409],
      [0.219, 1.489],
      [0.107, 1.533],
      [0.029, 1.55],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
  );
  const cloth = [
    ["#b75450", "#ffd17f", "#d77d65", "#995352"],
    ["#4d8390", "#fbe0a9", "#75a7a8", "#396875"],
    ["#b75450", "#ffdc8b", "#ea9573", "#995352"],
    ["#c77a52", "#ffe7b8", "#f5b27b", "#a75e49"],
    ["#4d8390", "#fbe0a9", "#75a7a8", "#396875"],
  ];
  const goreAngle = tau / 10;
  const pieces: Piece[] = [
    ...gondola(),
    lathe(
      [
        [0.084, 0.538],
        [0.106, 0.552],
        [0.112, 0.587],
        [0.115, 0.622],
        [0.108, 0.65],
        [0.093, 0.627],
        [0.083, 0.579],
        [0.084, 0.538],
      ],
      "#a17055",
      undefined,
      24,
    ),
    ring([0, 0.578, 0], 0.105, 0.012, "#efbe79"),
    lathe(
      [
        [0.023, 1.536],
        [0.078, 1.531],
        [0.089, 1.546],
        [0.065, 1.567],
        [0.031, 1.581],
        [0, 1.582],
      ],
      "#dda568",
      undefined,
      24,
    ),
    pipe(
      [
        [-0.034, 1.563, 0],
        [-0.024, 1.596, 0],
        [0.02, 1.602, 0],
        [0.035, 1.569, 0],
      ],
      0.009,
      "#8c6657",
      7,
    ),
  ];
  const fabricPoint = (
    theta: number,
    u: number,
    v: number,
    offset = 0,
  ): OrbVector => {
    const { x: radius, y } = envelope.getPoint(v);
    return around(
      radius * (1 + 0.087 * Math.sin(Math.PI * u)) + offset,
      y,
      theta + u * goreAngle,
    );
  };
  for (let gore = 0; gore < 10; gore++) {
    const theta = gore * goreAngle;
    const [skirt, accent, crown, seam] = cloth[gore % cloth.length];
    const stripeStart = (u: number) =>
      0.37 + 0.145 * Math.sin(Math.PI * u) ** 0.95;
    const stripeEnd = (u: number) => stripeStart(u) + 0.089;
    const boundaries = [() => 0, stripeStart, stripeEnd, () => 1];
    [skirt, accent, crown].forEach((color, index) => {
      pieces.push({
        geometry: surface(8, index === 1 ? 4 : 11, (u, v) => {
          const lower = boundaries[index](u);
          const upper = boundaries[index + 1](u);
          return fabricPoint(theta, u, THREE.MathUtils.lerp(lower, upper, v));
        }),
        color,
      });
    });
    pieces.push(
      pipe(
        Array.from({ length: 16 }, (_, index) =>
          fabricPoint(theta, 0, index / 15, 0.003),
        ),
        0.008,
        seam,
        20,
      ),
    );
  }
  return pieces;
}

export const modelConfectionModels = {
  cupcake,
  peppermint,
  "ring-satellite": ringSatellite,
  balloon,
} satisfies Partial<Record<OrbMiniatureShape, () => Piece[]>>;
