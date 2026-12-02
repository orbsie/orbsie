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

const tau = Math.PI * 2;
const front: OrbVector = [0, 0, -1];

function faceAlong(piece: Piece, direction: OrbVector): Piece {
  piece.geometry.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      point(direction).normalize(),
    ),
  );
  return piece;
}

function bezel(
  position: OrbVector,
  direction: OrbVector,
  radius: number,
  thickness: number,
  color: string,
): Piece {
  return faceAlong(
    ring(position, radius, thickness, color, [0, 0, 0]),
    direction,
  );
}

function lens(
  position: OrbVector,
  direction: OrbVector,
  width: number,
  height: number,
  depth: number,
  color: string,
): Piece {
  const geometry = new THREE.SphereGeometry(1, 16, 5).scale(
    width,
    height,
    depth,
  );
  return faceAlong({ geometry, position, color, finish: "glaze" }, direction);
}

function housing(
  position: OrbVector,
  [width, height, depth]: OrbVector,
  bevel: number,
  color: string,
  rotation?: OrbVector,
): Piece {
  const x = width / 2 - bevel;
  const y = height / 2 - bevel;
  const outline = new THREE.Shape()
    .moveTo(-x, -y)
    .lineTo(x, -y)
    .lineTo(x, y)
    .lineTo(-x, y)
    .closePath();
  const geometry = new THREE.ExtrudeGeometry(outline, {
    depth: depth - 2 * bevel,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
  }).translate(0, 0, bevel - depth / 2);
  return { geometry, position, rotation, color };
}

function axialLathe(
  profile: readonly (readonly [number, number])[],
  origin: OrbVector,
  axis: OrbVector,
  color: string,
  segments = 18,
): Piece {
  const piece = lathe(profile, color, origin, segments);
  piece.geometry.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      point(axis).normalize(),
    ),
  );
  return piece;
}

function spherePoint(
  center: OrbVector,
  radius: number,
  phi: number,
  theta: number,
): OrbVector {
  return [
    center[0] - radius * Math.cos(phi) * Math.sin(theta),
    center[1] + radius * Math.cos(theta),
    center[2] + radius * Math.sin(phi) * Math.sin(theta),
  ];
}

function shellPanel(
  center: OrbVector,
  radius: number,
  phi: number,
  width: number,
  theta: number,
  height: number,
  color: string,
): Piece {
  return {
    geometry: new THREE.SphereGeometry(radius, 7, 5, phi, width, theta, height),
    position: center,
    color,
    finish: "glaze",
  };
}

function reefCoral(x: number, z: number, scale: number, lean: number): Piece[] {
  const at = (dx: number, y: number, dz: number): OrbVector => [
    x + dx * scale * lean,
    y * scale,
    z + dz * scale,
  ];
  const branches = [
    [at(0.045, 0.13, 0), at(-0.1, 0.22, 0.01), at(-0.15, 0.33, 0.015)],
    [at(0.07, 0.22, 0), at(0.17, 0.27, 0.02), at(0.22, 0.39, 0.05)],
    [at(0.095, 0.31, 0), at(0.04, 0.38, -0.035), at(0.03, 0.5, -0.035)],
    [at(0.14, 0.42, 0), at(0.22, 0.46, -0.02), at(0.29, 0.53, -0.025)],
  ] as const;
  return [
    branch(
      at(0, 0.005, 0),
      at(0.11, 0.36, 0),
      0.055 * scale,
      0.033 * scale,
      "#dc5974",
    ),
    branch(
      at(0.11, 0.36, 0),
      at(0.15, 0.54, 0),
      0.033 * scale,
      0.024 * scale,
      "#f48387",
    ),
    oval(
      at(0.15, 0.55, 0),
      [0.029 * scale, 0.043 * scale, 0.029 * scale],
      "#ffc596",
      6,
    ),
    ...branches.flatMap(([start, elbow, end], index) => [
      branch(
        start,
        elbow,
        0.034 * scale,
        0.024 * scale,
        index % 2 ? "#f48387" : "#e36c81",
      ),
      branch(elbow, end, 0.024 * scale, 0.014 * scale, "#ffab98"),
      oval(end, [0.021 * scale, 0.028 * scale, 0.021 * scale], "#ffcb9d", 6),
    ]),
  ];
}

function dockingAssembly(): Piece[] {
  const steel = "#24566d";
  const rubber = "#152e49";
  const enamel = "#ffd38d";
  const dockAxis: OrbVector = [1, 0, 0];
  const dock: OrbVector = [0.394, 0.494, 0.06];
  return [
    axialLathe(
      [
        [0.183, 0],
        [0.165, 0.065],
        [0.114, 0.094],
        [0.114, 0.287],
        [0.171, 0.307],
        [0.171, 0.346],
        [0.116, 0.365],
      ],
      dock,
      dockAxis,
      steel,
    ),
    ...[0.502, 0.547, 0.592, 0.637].map((x) =>
      bezel([x, dock[1], dock[2]], dockAxis, 0.115, 0.014, "#69a4a4"),
    ),
    bezel([0.715, dock[1], dock[2]], dockAxis, 0.154, 0.024, enamel),
    housing([0.981, 0.49, 0.057], [0.515, 0.291, 0.39], 0.053, "#e5a65f"),
    housing([0.957, 0.64, 0.035], [0.307, 0.151, 0.307], 0.041, "#f8d795"),
    housing([0.962, 0.619, -0.125], [0.237, 0.144, 0.07], 0.024, rubber),
    lens([0.949, 0.625, -0.154], front, 0.089, 0.049, 0.026, "#66c5c6"),
    lens([0.926, 0.642, -0.176], front, 0.046, 0.011, 0.006, "#d4f9d7"),
    ...[-0.14, 0.26].flatMap((z) => [
      housing([0.974, 0.43, z], [0.468, 0.13, 0.14], 0.026, steel),
      bezel([1.196, 0.43, z], dockAxis, 0.056, 0.02, "#a1ded1"),
      lens([1.223, 0.43, z], dockAxis, 0.039, 0.039, 0.009, rubber),
      branch([0.79, 0.422, z], [0.79, 0.322, z], 0.024, 0.019, rubber),
      branch([1.12, 0.422, z], [1.12, 0.322, z], 0.024, 0.019, rubber),
      pipe(
        [
          [0.734, 0.35, z],
          [0.789, 0.322, z],
          [1.15, 0.322, z],
          [1.22, 0.36, z],
        ],
        0.02,
        "#92c6bb",
      ),
    ]),
    ...[0.785, 1.136].map((x) =>
      lens([x, 0.536, -0.138], front, 0.038, 0.03, 0.022, "#fff2ab"),
    ),
  ];
}

function maintenanceCrane(): Piece[] {
  const steel = "#28586e";
  const enamel = "#edbb72";
  const shoulder: OrbVector = [-0.469, 0.608, -0.19];
  const elbow: OrbVector = [-0.748, 0.914, -0.318];
  const wrist: OrbVector = [-1.066, 0.741, -0.443];
  return [
    housing([-0.44, 0.546, -0.173], [0.237, 0.192, 0.23], 0.03, steel),
    ...[-0.045, 0.045].flatMap((dz) => {
      const offset = ([x, y, z]: OrbVector): OrbVector => [x, y, z + dz];
      return [
        branch(offset(shoulder), offset(elbow), 0.056, 0.048, enamel),
        branch(offset(elbow), offset(wrist), 0.045, 0.033, enamel),
      ];
    }),
    ...[shoulder, elbow, wrist].map(([x, y, z]) =>
      branch([x, y, z - 0.085], [x, y, z + 0.085], 0.062, 0.062, steel),
    ),
    branch([-0.52, 0.577, -0.281], [-0.664, 0.776, -0.325], 0.032, 0.03, steel),
    branch(
      [-0.664, 0.776, -0.325],
      [-0.748, 0.914, -0.359],
      0.02,
      0.02,
      "#a6d9ce",
    ),
    pipe(
      [
        [-0.441, 0.663, -0.198],
        [-0.732, 0.99, -0.29],
        [-0.9, 0.927, -0.377],
        wrist,
      ],
      0.017,
      steel,
    ),
    housing([-1.068, 0.692, -0.443], [0.175, 0.092, 0.134], 0.019, steel),
    ...[-1, 1].map((side) =>
      pipe(
        [
          [-1.068 + side * 0.061, 0.68, -0.444],
          [-1.068 + side * 0.098, 0.586, -0.454],
          [-1.068 + side * 0.044, 0.532, -0.469],
        ],
        0.024,
        "#bce1cd",
        6,
      ),
    ),
  ];
}

function pressureDome(): Piece[] {
  const center: OrbVector = [0, 0.71, 0];
  const radius = 0.485;
  const panels = ["#8de5cb", "#47bfc4", "#56d3c9", "#9be5c6"];
  const deep = "#21627d";
  const brace = "#417b89";
  const enamel = "#e5d6a0";
  const hatch: OrbVector = [0, 0.64, -0.503];
  return [
    {
      geometry: new THREE.SphereGeometry(radius, 26, 16),
      position: center,
      color: "#174e69",
    },
    ...bands(8).flatMap((phi, index) => [
      shellPanel(
        center,
        0.495,
        phi + 0.022,
        tau / 8 - 0.044,
        0.27,
        1.1,
        panels[index % panels.length],
      ),
      shellPanel(
        center,
        0.492,
        phi + 0.024,
        tau / 8 - 0.048,
        1.77,
        1.02,
        index % 2 ? "#248499" : "#2f9fa5",
      ),
    ]),
    shellPanel(center, 0.498, 0, tau, 0, 0.242, "#d5ecce"),
    ring([0, 0.817, 0], 0.48, 0.022, "#f4ce86"),
    ring([0, 0.59, 0], 0.476, 0.023, "#75e2cf"),
    ring([0, 0.46, 0], 0.418, 0.016, "#37828f"),
    ...bands(4).flatMap((angle) => {
      const at = (distance: number, y: number): OrbVector => [
        Math.cos(angle + 0.67) * distance,
        y,
        Math.sin(angle + 0.67) * distance,
      ];
      return [
        lathe(
          [
            [0, -0.025],
            [0.137, -0.025],
            [0.144, 0.014],
            [0.105, 0.058],
            [0, 0.058],
          ],
          deep,
          at(0.66, 0),
          10,
        ),
        branch(at(0.65, 0.042), at(0.43, 0.36), 0.067, 0.069, brace),
        branch(at(0.43, 0.36), at(0.35, 0.53), 0.069, 0.087, deep),
        branch(at(0.545, 0.19), at(0.295, 0.295), 0.028, 0.038, enamel),
        oval(at(0.43, 0.36), [0.084, 0.074, 0.084], enamel, 9),
      ];
    }),
    ...[-2.52, -1.49, -0.58, 0.58, 1.49, 2.52].flatMap((angle, index) => {
      const direction: OrbVector = [
        Math.sin(angle),
        index % 2 ? 0.11 : 0.18,
        -Math.cos(angle),
      ];
      const at = (depth: number, y = 0): OrbVector => [
        direction[0] * depth,
        center[1] + direction[1] * depth + y,
        direction[2] * depth,
      ];
      return [
        lens(at(0.475), direction, 0.131, 0.131, 0.064, deep),
        lens(
          at(0.526),
          direction,
          0.096,
          0.096,
          0.033,
          index % 2 ? "#6bc4b9" : "#e7c788",
        ),
        bezel(at(0.532), direction, 0.107, 0.017, enamel),
        lens(at(0.553, 0.039), direction, 0.063, 0.016, 0.009, "#defff1"),
        faceAlong(
          plate(at(0.555, -0.029), [0.153, 0.032, 0.019], deep),
          direction,
        ),
        faceAlong(plate(at(0.558), [0.018, 0.183, 0.026], deep), direction),
      ];
    }),
    lens(hatch, front, 0.133, 0.151, 0.048, "#122f53"),
    lens([0, 0.64, -0.551], front, 0.095, 0.111, 0.033, "#377e95"),
    bezel([0, 0.639, -0.559], front, 0.107, 0.019, enamel),
    lens([0, 0.669, -0.58], front, 0.056, 0.032, 0.012, "#b8f5d2"),
    plate([0, 0.598, -0.588], [0.091, 0.026, 0.022], "#f6cc8a"),
    housing([0, 0.5, -0.536], [0.35, 0.055, 0.203], 0.018, "#6c99a4"),
    ...[-0.144, 0.144].flatMap((x) => [
      branch([x, 0.51, -0.613], [x, 0.662, -0.613], 0.016, 0.016, deep),
      branch([x, 0.663, -0.612], [x, 0.675, -0.468], 0.016, 0.016, enamel),
    ]),
    ...[-0.108, 0.108].map((x) =>
      branch([x, 0.045, -0.782], [x, 0.51, -0.617], 0.022, 0.023, enamel),
    ),
    ...[0.098, 0.193, 0.288, 0.383, 0.478].map((y) => {
      const z = -0.782 + (y - 0.045) * 0.355;
      return branch([-0.108, y, z], [0.108, y, z], 0.014, 0.014, "#e2ac69");
    }),
    housing([0, 1.15, 0.018], [0.343, 0.109, 0.276], 0.032, deep),
    branch([0, 1.198, 0.02], [-0.04, 1.44, 0.08], 0.043, 0.024, brace),
    branch([-0.18, 1.343, 0.075], [0.112, 1.343, 0.075], 0.019, 0.019, enamel),
    oval([-0.041, 1.439, 0.08], [0.041, 0.05, 0.041], "#ffcb85", 9),
    ...dockingAssembly(),
    ...maintenanceCrane(),
    ...reefCoral(-0.68, -0.23, 0.92, -1),
    ...reefCoral(0.66, 0.27, 0.78, 1),
    facet([-0.51, 0.041, -0.46], [0.22, 0.092, 0.146], "#376c7a"),
    facet([0.56, 0.038, 0.46], [0.19, 0.08, 0.13], "#48898b"),
  ];
}

type WingSection = readonly [
  span: number,
  leading: number,
  trailing: number,
  rise: number,
  thickness: number,
];

const wing: readonly WingSection[] = [
  [0, -0.493, 0.465, 0, 0.198],
  [0.12, -0.504, 0.454, 0.003, 0.174],
  [0.24, -0.47, 0.432, 0.012, 0.124],
  [0.37, -0.409, 0.351, 0.028, 0.088],
  [0.51, -0.319, 0.275, 0.03, 0.061],
  [0.65, -0.225, 0.241, 0.018, 0.045],
  [0.78, -0.102, 0.242, 0.013, 0.032],
  [0.89, 0.015, 0.271, 0.03, 0.021],
  [0.99, 0.132, 0.342, 0.068, 0.013],
  [1.08, 0.245, 0.406, 0.132, 0.008],
  [1.15, 0.433, 0.433, 0.187, 0],
];
const chordSteps = 18;

function wingPoint(
  section: WingSection,
  x: number,
  chord: number,
  back: boolean,
): OrbVector {
  const [, leading, trailing, rise, thickness] = section;
  const arch =
    Math.pow(Math.sin(Math.PI * chord), 0.78) * (1.15 - chord * 0.43);
  const flex = x * x * x;
  return [
    x,
    0.38 +
      rise +
      0.11 * flex +
      (back ? thickness : -0.58 * thickness) * arch +
      0.13 * (0.5 - chord) * (1 - Math.abs(x) / 1.15),
    THREE.MathUtils.lerp(leading, trailing, chord),
  ];
}

function mantaWing(back: boolean): Piece {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const sections = [...wing.slice(1).reverse(), ...wing];
  const rows = sections.map((section, row) => {
    const x = row < wing.length - 1 ? -section[0] : section[0];
    const tip = row === 0 || row === sections.length - 1;
    const start = positions.length / 3;
    for (let step = 0; step <= (tip ? 0 : chordSteps); step++) {
      const chord = tip ? 0.5 : step / chordSteps;
      positions.push(...wingPoint(section, x, chord, back));
      uvs.push((x / 1.15 + 1) / 2, chord);
    }
    return start;
  });
  for (let row = 1; row < rows.length; row++) {
    for (let step = 0; step < chordSteps; step++) {
      const a = rows[row - 1] + (row === 1 ? 0 : step);
      const b = rows[row] + (row === rows.length - 1 ? 0 : step);
      // All triangles in the first strip meet at the same wingtip.
      const c = row === 1 ? a : a + 1;
      const d = b + 1;
      if (row > 1) indices.push(...(back ? [a, c, b] : [a, b, c]));
      if (row < rows.length - 1)
        indices.push(...(back ? [b, c, d] : [b, d, c]));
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
  return { geometry, color: back ? "#246888" : "#b1e6dc" };
}

function mantaSkin(x: number, z: number, back: boolean): OrbVector {
  const span = Math.abs(x);
  const upperIndex = wing.findIndex(([sectionSpan]) => sectionSpan > span);
  const lower = wing[upperIndex - 1];
  const upper = wing[upperIndex];
  const fraction = (span - lower[0]) / (upper[0] - lower[0]);
  const { lerp } = THREE.MathUtils;
  const leading = lerp(lower[1], upper[1], fraction);
  const trailing = lerp(lower[2], upper[2], fraction);
  const chord = (z - leading) / (trailing - leading);
  const [, y] = wingPoint(
    [
      span,
      leading,
      trailing,
      lerp(lower[3], upper[3], fraction),
      lerp(lower[4], upper[4], fraction),
    ],
    x,
    chord,
    back,
  );
  return [x, y + (back ? 0.006 : -0.006), z];
}

function mantaMark(
  x: number,
  z: number,
  width: number,
  length: number,
  slant: number,
  color: string,
  back = true,
): Piece {
  const onWing = (u: number, v: number) =>
    mantaSkin(x + u * width, z + v * length + u * slant, back);
  const positions = [...onWing(0, 0)];
  const uvs = [0.5, 0.5];
  const indices: number[] = [];
  const steps = 12;
  for (const radius of [0.52, 1]) {
    for (const angle of bands(steps)) {
      const u = Math.cos(angle) * radius;
      const v = (back ? -1 : 1) * Math.sin(angle) * radius;
      positions.push(...onWing(u, v));
      uvs.push(0.5 + u * 0.5, 0.5 + v * 0.5);
    }
  }
  for (let index = 0; index < steps; index++) {
    const a = 1 + index;
    const b = 1 + ((index + 1) % steps);
    indices.push(0, a, b, a, a + steps, b + steps, a, b + steps, b);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return { geometry, color };
}

function taperedFin(
  control: OrbVector[],
  scales: OrbVector,
  radiusAt: (fraction: number) => number,
  color: string,
): Piece {
  const spine = new THREE.CatmullRomCurve3(control.map(point));
  const segments = 14;
  const sides = 8;
  const geometry = new THREE.TubeGeometry(spine, segments, 1, sides);
  const positions = geometry.getAttribute("position");
  const vertex = new THREE.Vector3();
  const stretch = point(scales);
  for (let segment = 0; segment <= segments; segment++) {
    const t = segment / segments;
    const center = spine.getPointAt(t);
    const radius = radiusAt(t);
    for (let side = 0; side <= sides; side++) {
      const index = segment * (sides + 1) + side;
      vertex
        .fromBufferAttribute(positions, index)
        .sub(center)
        .multiply(stretch)
        .multiplyScalar(radius)
        .add(center);
      positions.setXYZ(index, vertex.x, vertex.y, vertex.z);
    }
  }
  geometry.computeVertexNormals();
  return { geometry, color };
}

function mantaShoulder(side: number): Piece[] {
  const bands = [
    [0.15, -0.374, -0.362],
    [0.23, -0.37, -0.303],
    [0.32, -0.331, -0.24],
    [0.43, -0.261, -0.169],
    [0.55, -0.174, -0.087],
    [0.66, -0.091, -0.025],
    [0.77, 0.008, 0.046],
    [0.87, 0.104, 0.11],
  ];
  return facetedPieces((face) => {
    for (const [[ax, af, ab], [bx, bf, bb]] of bands
      .slice(1)
      .map((band, index) => [bands[index], band])) {
      const a = mantaSkin(side * ax, af, true);
      const b = mantaSkin(side * bx, bf, true);
      const c = mantaSkin(side * bx, bb, true);
      const d = mantaSkin(side * ax, ab, true);
      if (side > 0) face("#76c5c9", a, d, c, b);
      else face("#76c5c9", a, b, c, d);
    }
  });
}

function manta(): Piece[] {
  return [
    mantaWing(true),
    mantaWing(false),
    taperedFin(
      [
        [0, 0.406, 0.402],
        [0.08, 0.388, 0.544],
        [0.253, 0.411, 0.654],
        [0.439, 0.479, 0.742],
        [0.54, 0.518, 0.839],
      ],
      [1, 0.81, 1],
      (t) => 0.004 + 0.06 * (1 - t) ** 2,
      "#256584",
    ),
    taperedFin(
      [
        [0, 0.474, 0.281],
        [0.009, 0.564, 0.339],
        [0.023, 0.629, 0.398],
        [0.03, 0.654, 0.439],
      ],
      [0.46, 0.84, 1.4],
      (t) => 0.004 + 0.103 * (1 - t),
      "#347fa0",
    ),
    lens([0, 0.433, -0.488], front, 0.198, 0.047, 0.041, "#9acfd1"),
    lens([0, 0.444, -0.515], front, 0.165, 0.028, 0.028, "#183c58"),
    ...[-1, 1].flatMap((side) => {
      const at = (x: number, y: number, z: number): OrbVector => [
        side * x,
        y,
        z,
      ];
      return [
        taperedFin(
          [
            at(0.172, 0.453, -0.451),
            at(0.214, 0.408, -0.55),
            at(0.211, 0.454, -0.666),
            at(0.135, 0.537, -0.765),
          ],
          [1.18, 0.56, 1],
          (t) => 0.004 + 0.067 * (1 - t * t),
          "#539caf",
        ),
        pipe(
          [
            at(0.135, 0.469, -0.502),
            at(0.151, 0.448, -0.568),
            at(0.158, 0.475, -0.653),
            at(0.142, 0.511, -0.722),
          ],
          0.019,
          "#b6e4d5",
        ),
        taperedFin(
          [
            at(0.16, 0.417, 0.315),
            at(0.176, 0.385, 0.428),
            at(0.146, 0.402, 0.532),
            at(0.108, 0.453, 0.581),
          ],
          [1.27, 0.47, 1],
          (t) => 0.004 + 0.097 * Math.sin(Math.PI * (0.3 + t * 0.7)),
          "#367f9c",
        ),
        oval(at(0.246, 0.453, -0.426), [0.064, 0.051, 0.06], "#286582", 12),
        oval(at(0.285, 0.463, -0.458), [0.03, 0.031, 0.026], "#142c49", 10),
        oval(at(0.299, 0.478, -0.471), [0.01, 0.011, 0.009], "#edfbcc", 6),
        oval(at(0.29, 0.482, -0.316), [0.044, 0.017, 0.029], "#215571", 8),
        ...mantaShoulder(side),
        mantaMark(side * 0.42, 0.037, 0.053, 0.024, side * 0.034, "#569db1"),
        mantaMark(side * 0.54, 0.093, 0.046, 0.023, side * 0.031, "#569db1"),
        mantaMark(side * 0.66, 0.143, 0.04, 0.019, side * 0.024, "#65b0bc"),
        mantaMark(side * 0.77, 0.173, 0.035, 0.015, side * 0.022, "#84cbd0"),
        ...[-0.306, -0.249, -0.192, -0.135, -0.078].map((z, index) =>
          mantaMark(
            side * 0.148,
            z,
            0.087 - index * 0.011,
            0.012,
            side * 0.025,
            "#448c9a",
            false,
          ),
        ),
      ];
    }),
  ];
}

type Face = (
  color: string,
  a: OrbVector,
  b: OrbVector,
  c: OrbVector,
  d?: OrbVector,
) => void;

function facetedPieces(build: (face: Face) => void): Piece[] {
  const surfaces = new Map<string, { positions: number[]; uvs: number[] }>();
  build((color, a, b, c, d) => {
    let surface = surfaces.get(color);
    if (!surface) {
      surface = { positions: [], uvs: [] };
      surfaces.set(color, surface);
    }
    surface.positions.push(...a, ...b, ...c);
    surface.uvs.push(0, 0, 1, 0, 1, 1);
    if (d) {
      surface.positions.push(...a, ...c, ...d);
      surface.uvs.push(0, 0, 1, 1, 0, 1);
    }
  });
  return Array.from(surfaces, ([color, { positions, uvs }]) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.computeVertexNormals();
    return { geometry, color };
  });
}

function rockShelf(
  center: OrbVector,
  dimensions: OrbVector,
  phase: number,
  colors: readonly [base: string, bevel: string, top: string],
): Piece[] {
  const [x, y, z] = center;
  const [width, height, depth] = dimensions;
  const angles = bands(10);
  const levels = [
    [0.82, 0],
    [1, 0.27],
    [0.89, 0.73],
    [0.61, 1],
  ];
  const loops = levels.map(([radius, lift], level) =>
    angles.map((angle, index): OrbVector => {
      const r = radius * (1 + 0.115 * Math.sin(index * 4.29 + phase));
      const h = lift * (1 + 0.13 * Math.cos(index * 2.91 + phase));
      const azimuth = angle + (level - 1) * 0.065;
      return [
        x + Math.cos(azimuth) * width * r,
        y + height * h,
        z - Math.sin(azimuth) * depth * r,
      ];
    }),
  );
  return facetedPieces((face) => {
    for (const [i] of angles.entries()) {
      const j = (i + 1) % angles.length;
      face(colors[0], [x, y, z], loops[0][j], loops[0][i]);
      for (let level = 0; level < loops.length - 1; level++) {
        const lower = loops[level];
        const upper = loops[level + 1];
        const color =
          colors[
            level === 0
              ? 0
              : level === 1 && i % 3 === 1
                ? 0
                : level === 2 && i % 4 === 2
                  ? 2
                  : 1
          ];
        face(color, lower[i], lower[j], upper[j], upper[i]);
      }
      const top = loops[loops.length - 1];
      face(colors[2], [x, y + height * 0.97, z], top[i], top[j]);
    }
  });
}

function glacialSlab(
  rim: readonly (readonly [x: number, z: number, height: number])[],
  bottom: number,
): Piece[] {
  const mean = new THREE.Vector3();
  rim.forEach(([x, z, y]) => mean.add(new THREE.Vector3(x, y, z)));
  const [cx, cy, cz] = mean.multiplyScalar(1 / rim.length).toArray();
  const levels = [
    [0.91, 0],
    [1, 0.28],
    [0.98, 0.46],
    [1.02, 0.7],
    [0.97, 0.76],
    [0.87, 1],
  ].map(([spread, rise], level) =>
    rim.map(([x, z, height], i): OrbVector => [
      cx + (x - cx) * spread,
      THREE.MathUtils.lerp(bottom, height, rise) +
        Math.sin(i * 3.8) * 0.019 * Math.sin(Math.PI * rise),
      cz + (z - cz) * spread + (level === 0 ? 0.052 : 0),
    ]),
  );
  const stratum = [
    ["#315580", "#4f81ad", "#42719a"],
    ["#43739f", "#6aa3c9", "#5998bb"],
    ["#5483af", "#92c8de", "#76b8d3"],
    ["#7ab2cf", "#c3e2e7", "#a4d6e1"],
    ["#8bbad7", "#cadfe7", "#b3dbe5"],
  ];
  return facetedPieces((face) => {
    const top = levels[levels.length - 1];
    for (let i = 0; i < rim.length; i++) {
      const j = (i + 1) % rim.length;
      face("#315580", [cx, bottom, cz], levels[0][j], levels[0][i]);
      for (const [level, palette] of stratum.entries()) {
        const lower = levels[level];
        const upper = levels[level + 1];
        face(
          palette[i % palette.length],
          lower[i],
          lower[j],
          upper[j],
          upper[i],
        );
      }
      face(
        i % 3 === 0 ? "#b5d9e7" : "#e3f4f1",
        [cx, cy - 0.054, cz],
        top[i],
        top[j],
      );
    }
  });
}

function observatoryAnnex(): Piece[] {
  const blue = "#315c7b";
  const frame = "#bddee5";
  const ivory = "#ebecd9";
  return [
    housing([-0.631, 0.297, -0.036], [0.478, 0.218, 0.262], 0.022, blue),
    housing([-0.824, 0.332, -0.077], [0.425, 0.309, 0.43], 0.031, "#5e8ca9"),
    housing([-0.843, 0.399, -0.286], [0.32, 0.139, 0.055], 0.019, blue),
    ...[-0.945, -0.841, -0.737].map((x) =>
      housing([x, 0.397, -0.315], [0.079, 0.075, 0.029], 0.009, "#f5cb91"),
    ),
    ...[-1, 1].map((side) =>
      housing(
        [-0.825 + side * 0.109, 0.52, -0.083],
        [0.254, 0.067, 0.519],
        0.014,
        ivory,
        [0, 0, -side * 0.4],
      ),
    ),
    ...[-0.965, -0.69].map((x) =>
      branch([x, 0.19, -0.211], [x, 0.03, -0.271], 0.031, 0.04, blue),
    ),
    housing([0.615, 0.446, -0.11], [0.402, 0.056, 0.255], 0.017, "#557c9c"),
    ...[-0.226, 0.011].flatMap((z) => [
      branch([0.796, 0.464, z], [0.796, 0.623, z], 0.017, 0.015, frame),
      branch([0.45, 0.632, z], [0.798, 0.623, z], 0.016, 0.016, ivory),
      branch([0.79, 0.419, z], [0.53, 0.164, z], 0.026, 0.028, blue),
      branch([0.551, 0.421, z], [0.86, 0.14, z - 0.105], 0.02, 0.02, frame),
    ]),
    branch([0.797, 0.623, -0.226], [0.797, 0.623, 0.011], 0.016, 0.016, ivory),
    ...[0.6, 0.681, 0.762, 0.843].map((x, i) =>
      plate(
        [x, 0.383 - i * 0.069, -0.124 - i * 0.026],
        [0.096, 0.029, 0.209],
        blue,
        [0, 0.17, 0],
      ),
    ),
  ];
}

function telescope(origin: OrbVector, aim: OrbVector): Piece[] {
  const blue = "#315c7b";
  const ivory = "#f3f4df";
  const axis = point(aim).normalize();
  const pivot = point(origin);
  const at = (distance: number): OrbVector =>
    pivot.clone().addScaledVector(axis, distance).toArray();
  const barrel: readonly (readonly [number, number])[] = [
    [0, -0.235],
    [0.077, -0.235],
    [0.105, -0.16],
    [0.108, 0.232],
    [0.144, 0.322],
    [0.15, 0.577],
  ];
  return [
    axialLathe(barrel, origin, aim, "#8daebf"),
    axialLathe(
      [
        [0.148, 0.455],
        [0.173, 0.498],
        [0.181, 0.693],
        [0.17, 0.73],
        [0.143, 0.73],
        [0.126, 0.626],
        [0.129, 0.548],
      ],
      origin,
      aim,
      blue,
    ),
    lens(at(0.631), aim, 0.132, 0.132, 0.028, "#4ea1c3"),
    lens([0.168, 0.984, -0.465], aim, 0.065, 0.021, 0.016, "#b6f4ec"),
    bezel(at(0.719), aim, 0.165, 0.013, ivory),
    bezel(at(0.321), aim, 0.14, 0.022, ivory),
    bezel(at(0.109), aim, 0.107, 0.021, blue),
    bezel(at(-0.134), aim, 0.098, 0.018, ivory),
    housing(
      [origin[0], 0.59, origin[2] + 0.028],
      [0.292, 0.101, 0.204],
      0.023,
      blue,
    ),
    ...[-1, 1].flatMap((side) => {
      const arm: OrbVector = [
        origin[0] + side * 0.132,
        origin[1] + 0.018,
        origin[2] - 0.015,
      ];
      const mount: OrbVector = [
        origin[0] + side * 0.14,
        0.595,
        origin[2] + 0.073,
      ];
      return [
        branch(mount, arm, 0.043, 0.04, "#e1ba87"),
        branch(
          [arm[0] - 0.034, arm[1], arm[2]],
          [arm[0] + 0.034, arm[1], arm[2]],
          0.046,
          0.046,
          blue,
        ),
      ];
    }),
  ];
}

function iceObservatory(): Piece[] {
  const dome: OrbVector = [0, 0.56, 0];
  const slit = 4.43;
  const opening = 0.44;
  const panelCount = 8;
  const panelWidth = (tau - 2 * opening) / panelCount;
  const frame = "#c8edeb";
  const blue = "#315c7b";
  const ivory = "#f3f4df";
  const scopeAim: OrbVector = [0.28, 0.48, -0.83];
  const glass = ["#4c8cb4", "#71c4d5", "#9bdbe1", "#599fbf"];
  const door: OrbVector = [0.016, 0.276, -0.485];

  return [
    ...rockShelf([0, -0.037, 0], [0.76, 0.19, 0.68], 1.3, [
      "#4b7595",
      "#8ab8ce",
      "#d4eced",
    ]),
    ...rockShelf([-0.07, 0.07, -0.056], [0.664, 0.111, 0.606], 3.4, [
      "#93c2d0",
      "#cfeaf0",
      "#eff7ed",
    ]),
    ...glacialSlab(
      [
        [-0.4, -0.685, 0.16],
        [-0.947, -0.551, 0.223],
        [-1.144, -0.263, 0.248],
        [-1.04, 0.212, 0.245],
        [-0.526, 0.376, 0.233],
        [-0.327, -0.185, 0.151],
      ],
      -0.035,
    ),
    ...observatoryAnnex(),
    lathe(
      [
        [0, 0.12],
        [0.525, 0.12],
        [0.525, 0.18],
        [0.485, 0.205],
        [0, 0.205],
      ],
      blue,
      undefined,
      14,
    ),
    lathe(
      [
        [0, 0.16],
        [0.472, 0.16],
        [0.464, 0.4],
        [0.49, 0.473],
        [0, 0.473],
      ],
      "#78a9c2",
      undefined,
      16,
    ),
    lathe(
      [
        [0.452, 0.443],
        [0.52, 0.443],
        [0.543, 0.492],
        [0.513, 0.549],
        [0.42, 0.564],
        [0, 0.554],
      ],
      ivory,
      undefined,
      20,
    ),
    ring([0, 0.482, 0], 0.514, 0.019, "#5383a2"),
    ring([0, 0.554, 0], 0.409, 0.025, blue),
    lathe(
      [
        [0, 0.537],
        [0.42, 0.537],
        [0.427, 0.563],
        [0, 0.563],
      ],
      "#2a506c",
      undefined,
      20,
    ),
    ...Array.from({ length: panelCount }, (_, index) =>
      shellPanel(
        dome,
        0.425,
        slit + opening + panelWidth * index,
        panelWidth - 0.029,
        0.126,
        1.449,
        glass[index % glass.length],
      ),
    ),
    ...Array.from({ length: panelCount + 1 }, (_, index) => {
      const phi = slit + opening + panelWidth * index - 0.014;
      return pipe(
        [0.13, 0.37, 0.65, 0.94, 1.23, 1.57].map((theta) =>
          spherePoint(dome, 0.429, phi, theta),
        ),
        index === 0 || index === panelCount ? 0.025 : 0.011,
        frame,
        10,
      );
    }),
    oval([0, 0.981, 0], [0.071, 0.022, 0.071], ivory, 12),
    ...telescope([0.015, 0.687, 0.085], scopeAim),
    lens(door, front, 0.107, 0.132, 0.036, blue),
    lens([0.016, 0.28, -0.515], front, 0.075, 0.108, 0.026, "#598ea9"),
    lens([0.016, 0.32, -0.539], front, 0.044, 0.022, 0.008, "#cbeddf"),
    plate([0.016, 0.157, -0.55], [0.242, 0.064, 0.178], "#a4bbc9"),
    plate([0.016, 0.108, -0.635], [0.292, 0.04, 0.126], "#d0e2e8"),
    ...[-2.62, -1.63, -0.74, 0.79, 1.76, 2.72].flatMap((angle) => {
      const azimuth: OrbVector = [Math.sin(angle), 0, -Math.cos(angle)];
      const at = (r: number, y: number): OrbVector => [
        azimuth[0] * r,
        y,
        azimuth[2] * r,
      ];
      return [
        branch(at(0.494, 0.158), at(0.467, 0.407), 0.038, 0.032, "#b6d5e2"),
        lens(at(0.472, 0.331), azimuth, 0.078, 0.04, 0.02, blue),
        lens(at(0.492, 0.339), azimuth, 0.045, 0.016, 0.007, "#f3dbab"),
      ];
    }),
    ...rockShelf([-0.53, 0.023, -0.25], [0.212, 0.15, 0.251], 0.5, [
      "#88b7cc",
      "#b0d7df",
      "#edf9f5",
    ]),
    ...rockShelf([0.54, 0.038, 0.262], [0.196, 0.13, 0.233], 4.1, [
      "#82b1cb",
      "#c0dce7",
      "#e7f4ef",
    ]),
    branch([-0.399, 0.49, 0.158], [-0.602, 0.8, 0.16], 0.078, 0.047, blue),
    branch(
      [-0.602, 0.765, 0.16],
      [-0.631, 1.36, 0.12],
      0.032,
      0.018,
      "#81a7bd",
    ),
    branch([-0.748, 0.972, 0.141], [-0.512, 1.059, 0.116], 0.015, 0.015, ivory),
    branch([-0.695, 1.073, 0.133], [-0.549, 1.128, 0.109], 0.014, 0.014, frame),
    branch([-0.695, 0.506, 0.144], [-0.631, 1.145, 0.12], 0.018, 0.013, frame),
    oval([-0.633, 1.36, 0.12], [0.032, 0.044, 0.032], "#e2a980", 8),
  ];
}

type MineralColors = readonly [
  shadow: string,
  body: string,
  light: string,
  crown: string,
];

function mineralSpire(
  start: OrbVector,
  tip: OrbVector,
  width: number,
  phase: number,
  colors: MineralColors,
  ice = false,
): Piece[] {
  const axis = point(tip).sub(point(start));
  const length = axis.length();
  const rotation = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    axis.normalize(),
  );
  const origin = point(start);
  const angles = bands(6);
  const levels = ice
    ? [
        [0, 0.98],
        [0.25, 0.93],
        [0.57, 0.64],
        [0.88, 0.39],
      ]
    : [
        [0, 0.77],
        [0.17, 0.99],
        [0.44, 0.96],
        [0.49, 0.953],
        [0.73, 0.91],
        [0.84, 0.76],
      ];
  const corners = levels.map(([height, radius], level) =>
    angles.map((angle, index): OrbVector => {
      const azimuth = angle + phase + (ice ? level * 0.064 : 0);
      const r = radius * width * (1 + 0.125 * Math.cos(index * 4.1 + phase));
      const step = level === 0 ? 0 : 0.027 * Math.sin(index * 3.2 + phase);
      return new THREE.Vector3(
        Math.cos(azimuth) * r,
        length * (height + step),
        -Math.sin(azimuth) * r,
      )
        .applyQuaternion(rotation)
        .add(origin)
        .toArray();
    }),
  );
  const contours = ice
    ? corners
    : corners.map((loop) =>
        loop.flatMap((corner, i) => {
          const next = loop[(i + 1) % loop.length];
          const previous = loop[(i - 1 + loop.length) % loop.length];
          return [
            point(corner).lerp(point(previous), 0.09).toArray(),
            point(corner).lerp(point(next), 0.09).toArray(),
          ];
        }),
      );
  const sideColors = [
    colors[1],
    colors[2],
    colors[0],
    colors[1],
    colors[0],
    colors[2],
  ];
  return facetedPieces((face) => {
    const sides = contours[0].length;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const side = ice ? i : Math.floor(i / 2);
      face(colors[0], start, contours[0][j], contours[0][i]);
      for (let level = 0; level < contours.length - 1; level++) {
        const lower = contours[level];
        const upper = contours[level + 1];
        const thinFace = !ice && i % 2 === 0;
        const tintedBand = level === 2 && side % 3 === 1;
        const color =
          thinFace || tintedBand
            ? colors[tintedBand && ice ? 3 : 2]
            : sideColors[side];
        face(color, lower[i], lower[j], upper[j], upper[i]);
      }
      const crown = contours[contours.length - 1];
      face(side % 3 === 2 ? colors[2] : colors[3], crown[i], crown[j], tip);
    }
  });
}

const seaIce: MineralColors = ["#467ba8", "#74b8d5", "#b3eaec", "#e2f8f0"];
const blueIce: MineralColors = ["#3f629a", "#6da2c7", "#a1daea", "#c7eef1"];
const whiteIce: MineralColors = ["#6a9bb9", "#9cc8d8", "#d4ebef", "#eefaf3"];

function frostSpires(): Piece[] {
  return [
    ...rockShelf([0.02, -0.118, 0.105], [0.9, 0.179, 0.65], 5.2, [
      "#3b6a98",
      "#699dc5",
      "#2f5a88",
    ]),
    // Opposing shelves leave an open crevasse above the dark bed.
    ...glacialSlab(
      [
        [-0.22, -0.726, 0.422],
        [-0.688, -0.679, 0.483],
        [-1.075, -0.36, 0.602],
        [-0.975, 0.166, 0.749],
        [-0.646, 0.587, 0.824],
        [-0.09, 0.567, 0.573],
        [-0.061, 0.068, 0.616],
        [-0.264, -0.316, 0.274],
      ],
      -0.053,
    ),
    ...glacialSlab(
      [
        [0.948, -0.224, 0.51],
        [0.64, -0.563, 0.374],
        [0.103, -0.694, 0.335],
        [-0.102, -0.326, 0.47],
        [0.149, 0.069, 0.553],
        [0.112, 0.508, 0.53],
        [0.679, 0.658, 0.725],
        [1.029, 0.353, 0.576],
      ],
      -0.046,
    ),
    ...glacialSlab(
      [
        [-0.987, -0.465, 0.235],
        [-1.231, -0.421, 0.24],
        [-1.209, -0.012, 0.357],
        [-0.923, 0.411, 0.405],
        [-0.73, 0.14, 0.359],
        [-0.803, -0.318, 0.304],
      ],
      -0.038,
    ),
    ...mineralSpire(
      [-0.464, 0.544, 0.206],
      [-0.625, 1.383, 0.119],
      0.275,
      0.18,
      seaIce,
      true,
    ),
    ...mineralSpire(
      [-0.234, 0.39, 0.295],
      [-0.231, 1.093, 0.404],
      0.237,
      0.82,
      blueIce,
      true,
    ),
    ...mineralSpire(
      [0.457, 0.4, 0.157],
      [0.644, 1.16, 0.276],
      0.265,
      0.32,
      whiteIce,
      true,
    ),
    ...mineralSpire(
      [0.19, 0.26, -0.269],
      [0.144, 0.823, -0.366],
      0.144,
      0.91,
      seaIce,
      true,
    ),
    ...mineralSpire(
      [-0.747, 0.36, -0.309],
      [-0.954, 0.895, -0.373],
      0.194,
      0.29,
      blueIce,
      true,
    ),
    ...mineralSpire(
      [0.51, 0.21, -0.352],
      [0.705, 0.62, -0.434],
      0.122,
      1.04,
      blueIce,
      true,
    ),
    ...mineralSpire(
      [0.742, 0.334, 0.043],
      [0.913, 0.704, 0.122],
      0.108,
      0.75,
      seaIce,
      true,
    ),
    ...rockShelf([-0.553, 0.055, -0.619], [0.398, 0.159, 0.194], 2, [
      "#8ab5cf",
      "#b7dce7",
      "#edf7f3",
    ]),
    ...rockShelf([0.81, 0.053, -0.342], [0.293, 0.151, 0.208], 3.4, [
      "#8db6d2",
      "#bbdee3",
      "#e9f1ed",
    ]),
    facet(
      [-0.7, 0.09, 0.245],
      [0.177, 0.127, 0.139],
      "#91c8dc",
      [0.4, 0.1, -0.2],
    ),
    facet(
      [0.5, 0.1, -0.453],
      [0.159, 0.096, 0.127],
      "#b0d9e7",
      [0.2, 0.8, 0.4],
    ),
  ];
}

const amethyst: MineralColors = ["#633b98", "#a36ad5", "#d0a0ed", "#f2cefa"];
const quartz: MineralColors = ["#8871b5", "#b398d9", "#e0bce9", "#f7e1f3"];
const celestite: MineralColors = ["#426ba7", "#6d9fdb", "#99d5f0", "#d3edf9"];
const fluorite: MineralColors = ["#377e99", "#55b5b8", "#8ddcca", "#ceefe0"];
const rose: MineralColors = ["#944e9e", "#d780ca", "#eca2d0", "#ffdfec"];

function crystalSpray(
  root: OrbVector,
  crystals: readonly (readonly [OrbVector, number, number, MineralColors])[],
): Piece[] {
  const origin = point(root);
  return crystals.flatMap(([offset, width, phase, colors]) =>
    mineralSpire(
      root,
      origin.clone().add(point(offset)).toArray(),
      width,
      phase,
      colors,
    ),
  );
}

function fluoriteSteps(root: OrbVector, size: number): Piece[] {
  const [x, y, z] = root;
  return [
    housing(
      [x, y, z],
      [size, size * 0.92, size * 0.89],
      size * 0.075,
      "#428c99",
      [0.34, 0.53, -0.22],
    ),
    housing(
      [x + size * 0.4, y + size * 0.29, z - size * 0.2],
      [size * 0.69, size * 0.64, size * 0.68],
      size * 0.045,
      "#6fc9bd",
      [0.34, 0.53, -0.22],
    ),
    housing(
      [x - size * 0.19, y + size * 0.47, z - size * 0.23],
      [size * 0.55, size * 0.51, size * 0.51],
      size * 0.045,
      "#a5e2cd",
      [0.34, 0.53, -0.22],
    ),
  ];
}

function geodeShell(): Piece[] {
  const angles = bands(24);
  const rock = ["#393249", "#514258", "#685366", "#735c72", "#4a3b51"];
  const crust = ["#645066", "#8a697f", "#a17b85", "#705369"];
  const chalcedony = ["#8376aa", "#a992b9", "#c2a4c2", "#a58daf"];
  const agate = ["#9a68b4", "#814aa0", "#af78c1", "#a66fba"];
  const lip = ["#d1a5d5", "#e9c9d9", "#ac83c8", "#c499cd"];
  const roughQuartz = ["#9570b3", "#6c498b", "#8b64af", "#b187c2"];
  const interior = ["#39224e", "#452b62", "#54316b", "#70478a", "#4a3262"];
  // Rings run from the closed back to the cut edge, then down into the cavity.
  const layers = [
    [0.43, 0.61, 0.633, 0.11, 0.53, rock],
    [0.83, 0.93, 0.389, 0.032, 0.56, rock],
    [1, 1.015, -0.204, 0.003, 0.55, crust],
    [0.985, 0.985, -0.406, 0.02, 0.561, rock],
    [0.952, 0.934, -0.493, 0.04, 0.565, chalcedony],
    [0.914, 0.879, -0.52, 0.066, 0.565, agate],
    [0.863, 0.845, -0.545, 0.092, 0.561, lip],
    [0.809, 0.785, -0.529, 0.117, 0.56, agate],
    [0.775, 0.734, -0.491, 0.133, 0.557, roughQuartz],
    [0.672, 0.665, -0.221, 0.143, 0.55, interior],
    [0.492, 0.535, 0.161, 0.179, 0.538, interior],
    [0.214, 0.273, 0.438, 0.23, 0.528, interior],
  ] as const;
  const rings = layers.map(([width, height, depth, floor, center], level) =>
    angles.map((angle, index): OrbVector => {
      const wobble =
        1 +
        0.064 * Math.sin(index * 2.52 + 0.43) +
        0.035 * Math.cos(index * 1.42) +
        0.063 * Math.sin(angle * 3 + 0.8);
      const azimuth = angle + (level < 3 ? (3 - level) * 0.087 : 0);
      const x = -0.045 + 0.955 * width * wobble * Math.cos(azimuth);
      const y =
        center + 0.776 * height * wobble * Math.sin(azimuth) - 0.086 * x;
      const z =
        depth +
        0.058 * Math.cos(index * 2.1 + level * 0.24) * width +
        0.055 * Math.cos(angle * 2.0 - 0.3) +
        0.095 * x;
      return [x, Math.max(floor + 0.021 * Math.cos(index * 2.19), y), z];
    }),
  );
  return facetedPieces((face) => {
    for (const [i] of angles.entries()) {
      const j = (i + 1) % angles.length;
      face(
        rock[i % rock.length],
        [-0.05, 0.51, 0.688],
        rings[0][i],
        rings[0][j],
      );
      for (let level = 0; level < rings.length - 1; level++) {
        const palette = layers[level][5];
        const color =
          palette[(i * 3 + level + Math.floor(i / 3)) % palette.length];
        const a = rings[level][i];
        const b = rings[level + 1][i];
        const c = rings[level + 1][j];
        const d = rings[level][j];
        face(color, a, b, c, d);
      }
      const back = rings[rings.length - 1];
      face(
        interior[i % interior.length],
        [-0.05, 0.53, 0.48],
        back[j],
        back[i],
      );
    }
  });
}

function crystalGrotto(): Piece[] {
  return [
    ...rockShelf([-0.04, -0.063, -0.038], [0.996, 0.16, 0.74], 1.2, [
      "#3c354a",
      "#665775",
      "#877589",
    ]),
    ...geodeShell(),
    ...rockShelf([-0.318, 0.099, -0.366], [0.387, 0.148, 0.336], 1.8, [
      "#5c3c72",
      "#885695",
      "#a574b9",
    ]),
    ...rockShelf([0.298, 0.097, -0.159], [0.384, 0.169, 0.332], 3.1, [
      "#4f3568",
      "#754581",
      "#9259a2",
    ]),
    ...rockShelf([-0.352, 0.23, -0.087], [0.265, 0.116, 0.292], 5.2, [
      "#53316b",
      "#7b4a8e",
      "#8560a1",
    ]),
    ...rockShelf([-0.075, 0.066, -0.575], [0.455, 0.063, 0.252], 4.41, [
      "#554061",
      "#745883",
      "#9d7ca6",
    ]),
    ...rockShelf([-0.11, 0.191, 0.234], [0.396, 0.131, 0.266], 2.6, [
      "#4a2e62",
      "#795197",
      "#a173b9",
    ]),
    // The rear spray rises from a separate shelf, with the throat still visible beside it.
    ...crystalSpray(
      [-0.16, 0.294, 0.258],
      [
        [[-0.076, 0.576, -0.248], 0.115, 0.34, celestite],
        [[0.137, 0.439, -0.163], 0.102, 0.87, amethyst],
        [[-0.23, 0.353, -0.264], 0.091, 1.13, quartz],
        [[0.031, 0.271, -0.346], 0.085, 0.25, rose],
      ],
    ),
    ...crystalSpray(
      [0.613, 0.663, -0.145],
      [
        [[-0.366, 0.216, -0.139], 0.076, 0.48, amethyst],
        [[-0.381, 0.047, -0.159], 0.064, 0.99, celestite],
        [[-0.293, 0.286, -0.049], 0.067, 0.25, rose],
      ],
    ),
    ...crystalSpray(
      [-0.45, 0.957, -0.203],
      [
        [[0.092, -0.334, -0.126], 0.095, 0.51, quartz],
        [[0.213, -0.22, -0.044], 0.081, 0.74, amethyst],
        [[0.038, -0.179, -0.226], 0.062, 0.3, rose],
      ],
    ),
    ...fluoriteSteps([-0.315, 0.193, -0.607], 0.185),
    ...mineralSpire(
      [0.28, 0.189, -0.223],
      [0.382, 0.795, -0.301],
      0.164,
      0.21,
      amethyst,
    ),
    ...mineralSpire(
      [0.411, 0.2, -0.31],
      [0.585, 0.595, -0.401],
      0.108,
      0.91,
      quartz,
    ),
    ...mineralSpire(
      [0.13, 0.171, -0.327],
      [0.101, 0.547, -0.414],
      0.113,
      0.63,
      celestite,
    ),
    ...mineralSpire(
      [0.36, 0.145, -0.451],
      [0.431, 0.381, -0.542],
      0.08,
      1.22,
      fluorite,
    ),
    ...mineralSpire(
      [-0.342, 0.3, -0.079],
      [-0.452, 0.611, -0.19],
      0.107,
      0.51,
      celestite,
    ),
    ...mineralSpire(
      [-0.473, 0.197, -0.441],
      [-0.59, 0.504, -0.519],
      0.092,
      1.18,
      fluorite,
    ),
    ...mineralSpire(
      [-0.286, 0.19, -0.397],
      [-0.239, 0.444, -0.469],
      0.082,
      0.2,
      rose,
    ),
    ...mineralSpire(
      [-0.505, 0.109, -0.587],
      [-0.559, 0.267, -0.648],
      0.065,
      0.71,
      quartz,
    ),
    ...mineralSpire(
      [-0.129, 0.104, -0.617],
      [-0.177, 0.285, -0.695],
      0.067,
      0.5,
      celestite,
    ),
    ...crystalSpray(
      [0.073, 1.12, -0.33],
      [
        [[0.037, -0.235, -0.125], 0.089, 0.91, quartz],
        [[0.147, -0.182, -0.086], 0.067, 0.41, celestite],
      ],
    ),
    ...mineralSpire(
      [0.679, 0.077, -0.22],
      [0.788, 0.353, -0.272],
      0.094,
      0.49,
      rose,
    ),
    ...mineralSpire(
      [0.737, 0.056, -0.173],
      [0.903, 0.256, -0.206],
      0.071,
      0.97,
      quartz,
    ),
    ...crystalSpray(
      [-0.846, 0.145, -0.191],
      [
        [[-0.291, 0.268, -0.096], 0.097, 0.76, celestite],
        [[-0.198, 0.358, 0.024], 0.089, 1.01, quartz],
        [[-0.224, 0.093, -0.226], 0.069, 0.42, rose],
      ],
    ),
    facet(
      [-0.659, 0.118, -0.571],
      [0.126, 0.089, 0.103],
      "#8d6a99",
      [0.2, 0.48, 0.4],
    ),
    facet(
      [0.616, 0.114, -0.487],
      [0.113, 0.087, 0.167],
      "#b78496",
      [-0.31, 0.3, 0.44],
    ),
  ];
}

function crystalCluster(): Piece[] {
  return [
    ...rockShelf([0.005, -0.062, 0.02], [0.956, 0.21, 0.699], 1.3, [
      "#494257",
      "#716082",
      "#9c8199",
    ]),
    ...rockShelf([-0.141, 0.061, 0.081], [0.637, 0.138, 0.479], 4, [
      "#675473",
      "#987797",
      "#b094ae",
    ]),
    ...rockShelf([0.45, 0.005, 0.113], [0.362, 0.137, 0.421], 1.93, [
      "#534864",
      "#836d91",
      "#b29fb7",
    ]),
    ...rockShelf([-0.55, 0.086, 0.135], [0.445, 0.174, 0.386], 2.4, [
      "#655171",
      "#826b8f",
      "#bb98ad",
    ]),
    ...rockShelf([0.539, 0.034, -0.257], [0.405, 0.137, 0.319], 4.22, [
      "#5a4d70",
      "#8d7298",
      "#cda9be",
    ]),
    ...crystalSpray(
      [-0.129, 0.141, 0.153],
      [
        [[-0.218, 1.25, 0.078], 0.229, 0.385, amethyst],
        [[-0.045, 0.96, 0.271], 0.156, 0.21, rose],
        [[0.269, 0.839, 0.323], 0.159, 0.47, quartz],
        [[-0.418, 0.597, 0.233], 0.114, 0.9, celestite],
      ],
    ),
    ...crystalSpray(
      [0.245, 0.143, 0.035],
      [
        [[0.421, 1.044, 0.177], 0.211, 0.98, celestite],
        [[0.575, 0.703, 0.096], 0.169, 0.52, amethyst],
        [[0.549, 0.414, -0.157], 0.108, 0.22, quartz],
      ],
    ),
    ...mineralSpire(
      [-0.512, 0.219, 0.083],
      [-0.967, 0.841, 0.033],
      0.178,
      0.67,
      quartz,
    ),
    ...mineralSpire(
      [-0.043, 0.114, -0.229],
      [0.074, 0.782, -0.386],
      0.17,
      0.48,
      rose,
    ),
    ...mineralSpire(
      [0.32, 0.089, -0.19],
      [0.576, 0.566, -0.32],
      0.142,
      0.61,
      fluorite,
    ),
    ...mineralSpire(
      [-0.365, 0.092, -0.247],
      [-0.512, 0.548, -0.379],
      0.135,
      1.01,
      celestite,
    ),
    ...mineralSpire(
      [0.447, 0.075, 0.302],
      [0.654, 0.429, 0.436],
      0.105,
      0.26,
      rose,
    ),
    ...mineralSpire(
      [-0.024, 0.131, 0.32],
      [-0.1, 0.529, 0.467],
      0.113,
      0.52,
      fluorite,
    ),
    ...mineralSpire(
      [0.17, 0.073, -0.407],
      [0.27, 0.357, -0.544],
      0.081,
      0.76,
      quartz,
    ),
    ...mineralSpire(
      [-0.52, 0.049, -0.273],
      [-0.694, 0.314, -0.345],
      0.08,
      0.29,
      amethyst,
    ),
    ...crystalSpray(
      [-0.624, 0.183, -0.108],
      [
        [[-0.472, 0.338, -0.066], 0.126, 0.34, amethyst],
        [[-0.344, 0.212, -0.251], 0.098, 0.87, rose],
        [[-0.154, 0.301, -0.375], 0.091, 1.12, quartz],
      ],
    ),
    ...fluoriteSteps([0.514, 0.225, -0.4], 0.262),
    ...fluoriteSteps([0.135, 0.222, -0.503], 0.148),
    facet(
      [-0.271, 0.107, -0.456],
      [0.262, 0.098, 0.127],
      "#b293a6",
      [0.15, -0.3, 0.24],
    ),
    facet(
      [0.565, 0.09, 0.025],
      [0.225, 0.105, 0.132],
      "#8c7297",
      [0.17, 0.52, 0.08],
    ),
  ];
}

const crystalFinishes = {
  glaze: [...amethyst, ...quartz, ...celestite, ...rose],
};

export const modelReefModels = {
  "pressure-dome": pressureDome,
  manta,
  "ice-observatory": iceObservatory,
  "frost-spires": frostSpires,
  "crystal-grotto": withOrbFinishes(crystalGrotto, crystalFinishes),
  "crystal-cluster": withOrbFinishes(crystalCluster, crystalFinishes),
} satisfies Partial<Record<OrbMiniatureShape, () => Piece[]>>;
