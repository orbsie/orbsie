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
  rotation: OrbVector,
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

function cupcake(): Piece[] {
  const wrapper = [
    [0.349, 0.016, 0.015],
    [0.37, 0.039, 0.022],
    [0.389, 0.12, 0.026],
    [0.426, 0.235, 0.031],
    [0.467, 0.36, 0.036],
    [0.477, 0.398, 0.026],
  ] as const;
  const flutes = 16;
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
      0.526 +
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
        [0.33, 0.012],
        [0.354, 0.023],
        [0.373, 0.052],
        [0, 0.056],
      ],
      "#823850",
      undefined,
      32,
    ),
    {
      geometry: surface(
        128,
        5,
        (u, v) => wrapPoint(u * tau, Math.round(v * 5)),
        true,
      ),
      color: "#db6e8b",
    },
    ...bands(flutes).map((angle): Piece => ({
      geometry: surface(4, 4, (u, v) =>
        wrapPoint(
          angle + ((0.5 + (u - 0.5) * 0.24) * tau) / flutes,
          Math.round(v * 4) + 1,
          0.007,
        ),
      ),
      color: "#a24461",
    })),
    {
      geometry: surface(
        72,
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
    ...bands(12).map((angle) =>
      oval(around(0.528, 0.417, angle), [0.044, 0.038, 0.041], "#8e452e", 8),
    ),
    lathe(
      [
        [0.35, 0.477],
        [0.455, 0.493],
        [0.485, 0.526],
        [0.451, 0.574],
        [0.343, 0.617],
        [0.267, 0.735],
        [0.176, 0.87],
        [0.074, 0.982],
        [0.02, 1.071],
        [0, 1.088],
      ],
      "#f4a5ba",
      undefined,
      32,
    ),
    {
      geometry: surface(96, 22, (u, v) => {
        const halfWidth = ribbonHalfWidth(u);
        return icingPoint(u, -0.47 + halfWidth + v * (tau - 2 * halfWidth));
      }),
      color: "#ffe3bf",
    },
    {
      geometry: surface(96, 4, (u, v) =>
        icingPoint(u, -0.47 + (2 * v - 1) * ribbonHalfWidth(u)),
      ),
      color: "#ef83a6",
    },
    oval([0.007, 1.086, 0.012], [0.033, 0.023, 0.03], "#ffe3bf"),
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
      [0.295, 0.883, 0.096],
      [0.16, -0.15, -0.42],
    ),
    oval([-0.097, 1.055, -0.064], [0.101, 0.093, 0.09], "#b92455", 14),
    oval([-0.129, 1.085, -0.132], [0.029, 0.026, 0.017], "#f46f87"),
    pipe(
      [
        [-0.099, 1.122, -0.072],
        [-0.129, 1.177, -0.065],
        [-0.184, 1.209, -0.049],
        [-0.211, 1.198, -0.033],
      ],
      0.012,
      "#773442",
    ),
    facet(
      [-0.188, 1.161, -0.038],
      [0.078, 0.025, 0.039],
      "#7fa349",
      [0, 0.46, -0.45],
    ),
  ];

  const waferTurn = new THREE.Euler(0.16, -0.15, -0.42);
  const waferCenter = new THREE.Vector3(0.295, 0.883, 0.096);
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

function peppermint(): Piece[] {
  const center = 0.701;
  const radius = 0.417;
  const sectors = 6;
  const mouth = tau / sectors;
  const colors = ["#fff0d8", "#d63a60"];
  const pieces: Piece[] = [
    lathe(
      [
        [0, 0.01],
        [0.157, 0.01],
        [0.197, 0.034],
        [0.185, 0.067],
        [0.144, 0.089],
        [0.112, 0.102],
        [0, 0.102],
      ],
      "#b96b46",
      undefined,
      24,
    ),
    lathe(
      [
        [0, 0.063],
        [0.144, 0.063],
        [0.143, 0.087],
        [0.112, 0.105],
        [0.075, 0.126],
        [0.057, 0.168],
        [0.064, 0.23],
        [0.093, 0.256],
        [0, 0.258],
      ],
      "#ffdbab",
      undefined,
      24,
    ),
    lathe(
      [
        [0.051, 0.244],
        [0.102, 0.24],
        [0.119, 0.261],
        [0.106, 0.288],
        [0.067, 0.305],
        [0.062, 0.35],
        [0, 0.354],
      ],
      "#d88d69",
      undefined,
      24,
    ),
  ];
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
          geometry: surface(6, 14, (u, v) => {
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
        geometry: surface(6, 4, (u, v) => {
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
  return pieces;
}

function solarSail(side: number): Piece[] {
  const anchor: OrbVector = [side * 0.713, 0.622, 0.012];
  const rotation: OrbVector = [-0.16, side * -0.28, side * 0.21];
  const outline = [
    [-0.245, -0.072],
    [-0.215, -0.111],
    [0.21, -0.165],
    [0.235, -0.135],
    [0.235, 0.158],
    [0.203, 0.183],
    [-0.209, 0.125],
    [-0.245, 0.092],
  ] as const;
  const pieces = [
    beveledPanel(
      outline.map(([x, y]) => [side * x, y]),
      0.043,
      0.008,
      "#857a81",
      anchor,
      rotation,
    ),
  ];
  const sapphire = ["#45649c", "#576db0", "#3e518b"];
  const cyan = ["#5eaaa9", "#4c89a7", "#6bbec7"];
  for (const face of [-1, 1]) {
    const tileCenter = new THREE.Vector3(0, 0, face * 0.028)
      .applyEuler(new THREE.Euler(...rotation))
      .add(new THREE.Vector3(...anchor))
      .toArray();
    for (let column = 0; column < 3; column++) {
      const x0 = -0.211 + column * 0.142;
      const x1 = x0 + 0.127;
      const point = (x: number, v: number): [number, number] => {
        const slope = (x + 0.211) * 0.118;
        return [side * x, -0.091 - slope + v * (0.198 + 2 * slope)];
      };
      for (const lane of [0, 1]) {
        const lower = lane * 0.53;
        const upper = lower + 0.47;
        pieces.push(
          beveledPanel(
            [
              point(x0, lower),
              point(x1, lower),
              point(x1, upper),
              point(x0, upper),
            ],
            0.009,
            0.003,
            (lane ? sapphire : cyan)[column],
            tileCenter,
            rotation,
          ),
        );
      }
    }
  }
  pieces.push(
    branch(
      [side * 0.248, 0.577, 0.006],
      [side * 0.521, 0.579, 0.035],
      0.042,
      0.027,
      "#bc9665",
    ),
    oval([side * 0.482, 0.581, 0.013], [0.063, 0.051, 0.052], "#f7c075", 10),
  );
  return pieces;
}

function ringSatellite(): Piece[] {
  const enamel = "#f6e9d2";
  const brass = "#c78e52";
  const navy = "#304f64";
  const rimRadius = 0.713;
  const rimCenter = new THREE.Vector3(0, 0.619, 0);
  const rimU = new THREE.Vector3(Math.cos(0.27), Math.sin(0.27), 0);
  const rimV = new THREE.Vector3(
    -rimU.y * 0.48,
    rimU.x * 0.48,
    Math.sqrt(1 - 0.48 ** 2),
  );
  const rimBasis = new THREE.Matrix4().makeBasis(
    rimU,
    rimV,
    rimU.clone().cross(rimV),
  );
  const rimPoint = (angle: number): OrbVector =>
    rimCenter
      .clone()
      .addScaledVector(rimU, rimRadius * Math.cos(angle))
      .addScaledVector(rimV, rimRadius * Math.sin(angle))
      .toArray();
  const rimArc = (
    from: number,
    sweep: number,
    tube: number,
    segments: number,
    color: string,
  ): Piece => {
    const geometry = new THREE.TorusGeometry(
      rimRadius,
      tube,
      7,
      segments,
      sweep,
    );
    geometry.rotateZ(from);
    geometry.applyMatrix4(rimBasis);
    return { geometry, color, position: rimCenter.toArray() };
  };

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
    rimArc(0, tau, 0.018, 64, "#825946"),
    ...bands(8).map((angle, index) =>
      rimArc(
        angle + 0.034,
        tau / 8 - 0.068,
        0.037,
        9,
        index % 2 ? "#e8b279" : "#f5d5a6",
      ),
    ),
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
  }

  for (const side of [-1, 1]) {
    for (const face of [-1, 1]) {
      const angle = side > 0 ? face * 0.64 : Math.PI - face * 0.64;
      const joint = rimPoint(angle);
      pieces.push(
        branch(
          [side * 0.172, face < 0 ? 0.792 : 0.356, face * 0.164],
          joint,
          0.035,
          0.022,
          brass,
        ),
        facet(joint, [0.063, 0.048, 0.049], "#b26d56", [
          0.25,
          side * 0.3,
          0.27,
        ]),
      );
    }
  }
  return pieces;
}

function balloon(): Piece[] {
  const envelope = [
    [0.064, 0.355],
    [0.104, 0.401],
    [0.169, 0.46],
    [0.252, 0.539],
    [0.326, 0.647],
    [0.369, 0.766],
    [0.38, 0.864],
    [0.352, 0.982],
    [0.283, 1.077],
    [0.193, 1.149],
    [0.092, 1.192],
    [0.027, 1.203],
  ] as const;
  const cloth = [
    "#de755f",
    "#ffd199",
    "#f7a16a",
    "#f3b0a6",
    "#d16c75",
    "#ffe0ba",
    "#f19f78",
    "#ecb7a7",
  ];
  const gores = cloth.length;
  const goreAngle = tau / gores;
  const pieces: Piece[] = [
    lathe(
      [
        [0, 0.02],
        [0.118, 0.02],
        [0.143, 0.046],
        [0.166, 0.135],
        [0.157, 0.162],
        [0.132, 0.163],
        [0.123, 0.079],
        [0, 0.071],
      ],
      "#9a573a",
      undefined,
      8,
    ),
    lathe(
      [
        [0.142, 0.123],
        [0.172, 0.125],
        [0.177, 0.149],
        [0.166, 0.174],
        [0.135, 0.174],
        [0.128, 0.15],
        [0.142, 0.123],
      ],
      "#e6a66b",
      undefined,
      8,
    ),
    lathe(
      [
        [0.132, 0.052],
        [0.15, 0.053],
        [0.154, 0.075],
        [0.149, 0.09],
        [0.138, 0.089],
        [0.132, 0.052],
      ],
      "#c7814e",
      undefined,
      8,
    ),
    lathe(
      [
        [0.034, 0.289],
        [0.067, 0.291],
        [0.076, 0.342],
        [0.088, 0.382],
        [0.071, 0.404],
        [0.045, 0.372],
        [0.034, 0.289],
      ],
      "#bd8057",
      undefined,
      14,
    ),
    ring([0, 0.346, 0], 0.073, 0.012, "#f1c385"),
    oval([0, 1.198, 0], [0.046, 0.023, 0.046], "#eab582", 12),
  ];
  const seamColor = "#ac655e";
  for (let gore = 0; gore < gores; gore++) {
    const theta = gore * goreAngle;
    pieces.push(
      {
        geometry: surface(7, envelope.length - 1, (u, v) => {
          const [radius, y] = envelope[Math.round(v * (envelope.length - 1))];
          return around(
            radius * (1 + 0.065 * Math.sin(Math.PI * u)),
            y,
            theta + u * goreAngle,
          );
        }),
        color: cloth[gore],
      },
      pipe(
        envelope.map(([radius, y]) => around(radius + 0.002, y, theta)),
        0.009,
        seamColor,
        16,
      ),
    );
  }

  for (const angle of bands(4).map((phase) => phase + Math.PI / 4)) {
    pieces.push(
      branch(
        around(0.136, 0.154, angle),
        around(0.057, 0.359, angle),
        0.011,
        0.008,
        "#80594c",
      ),
      oval(around(0.146, 0.15, angle), [0.024, 0.022, 0.024], "#f3be78", 8),
    );
  }
  for (const angle of bands(8)) {
    pieces.push(
      branch(
        around(0.139, 0.047, angle),
        around(0.164, 0.133, angle),
        0.011,
        0.013,
        "#d99860",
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
