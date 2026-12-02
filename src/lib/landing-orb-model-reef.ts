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
  return faceAlong({ geometry, position, color }, direction);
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
    ring([0, 0.8, 0], 0.486, 0.019, "#f4ce86"),
    ring([0, 0.61, 0], 0.484, 0.017, "#75e2cf"),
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
    ...[-2.32, -0.92, 0.92, 2.32].flatMap((angle, index) => {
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
        lens(at(0.475), direction, 0.154, 0.154, 0.052, deep),
        lens(
          at(0.526),
          direction,
          0.113,
          0.113,
          0.052,
          index % 2 ? "#88eac7" : "#9de4a3",
        ),
        bezel(at(0.527), direction, 0.125, 0.019, enamel),
        lens(at(0.569, 0.043), direction, 0.056, 0.018, 0.009, "#ddffe1"),
        faceAlong(
          plate(at(0.573, -0.028), [0.142, 0.02, 0.014], "#53a996"),
          direction,
        ),
      ];
    }),
    lens(hatch, front, 0.133, 0.151, 0.048, "#122f53"),
    lens([0, 0.64, -0.551], front, 0.095, 0.111, 0.033, "#377e95"),
    bezel([0, 0.639, -0.559], front, 0.107, 0.019, enamel),
    lens([0, 0.669, -0.58], front, 0.056, 0.032, 0.012, "#b8f5d2"),
    plate([0, 0.598, -0.588], [0.091, 0.026, 0.022], "#f6cc8a"),
    plate([0, 0.5, -0.532], [0.296, 0.045, 0.18], "#6c99a4"),
    ...[-0.108, 0.108].map((x) =>
      branch([x, 0.045, -0.782], [x, 0.51, -0.617], 0.022, 0.023, enamel),
    ),
    ...[0.098, 0.193, 0.288, 0.383, 0.478].map((y) => {
      const z = -0.782 + (y - 0.045) * 0.355;
      return branch([-0.108, y, z], [0.108, y, z], 0.014, 0.014, "#e2ac69");
    }),
    branch([0, 1.166, 0], [0, 1.229, 0], 0.079, 0.06, deep),
    oval([0, 1.223, 0], [0.055, 0.027, 0.055], "#ffd798", 10),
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
  [0, -0.48, 0.45, 0, 0.143],
  [0.12, -0.494, 0.434, 0.002, 0.128],
  [0.24, -0.458, 0.396, 0.004, 0.104],
  [0.37, -0.375, 0.327, 0.012, 0.074],
  [0.51, -0.259, 0.28, 0.019, 0.05],
  [0.65, -0.115, 0.268, 0.018, 0.035],
  [0.78, 0.01, 0.298, 0.027, 0.023],
  [0.89, 0.142, 0.342, 0.059, 0.014],
  [0.95, 0.234, 0.365, 0.107, 0.007],
  [0.996, 0.382, 0.382, 0.161, 0],
];
const chordSteps = 18;

function wingPoint(
  section: WingSection,
  x: number,
  chord: number,
  back: boolean,
): OrbVector {
  const [, leading, trailing, rise, thickness] = section;
  const arch = Math.pow(Math.sin(Math.PI * chord), 0.74);
  const flex = x * x * x;
  return [
    x,
    0.38 +
      rise +
      0.127 * flex +
      (back ? thickness : -0.58 * thickness) * arch +
      0.13 * (0.5 - chord) * (1 - Math.abs(x)),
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
      uvs.push((x + 1) / 2, chord);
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
  return { geometry, color: back ? "#287da2" : "#b1e6dc" };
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
  const onWing = (u: number, v: number): OrbVector => {
    const px = x + u * width;
    const pz = z + v * length + u * slant;
    const upperIndex = wing.findIndex(([span]) => span > Math.abs(px));
    const lower = wing[upperIndex - 1];
    const upper = wing[upperIndex];
    const fraction = (Math.abs(px) - lower[0]) / (upper[0] - lower[0]);
    const { lerp } = THREE.MathUtils;
    const leading = lerp(lower[1], upper[1], fraction);
    const trailing = lerp(lower[2], upper[2], fraction);
    const chord = (pz - leading) / (trailing - leading);
    const [, y] = wingPoint(
      [
        Math.abs(px),
        leading,
        trailing,
        lerp(lower[3], upper[3], fraction),
        lerp(lower[4], upper[4], fraction),
      ],
      px,
      chord,
      back,
    );
    return [px, y + (back ? 0.006 : -0.006), pz];
  };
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

function mantaTail(): Piece {
  const spine = new THREE.CatmullRomCurve3(
    (
      [
        [0, 0.386, 0.41],
        [0.06, 0.376, 0.53],
        [0.2, 0.393, 0.68],
        [0.39, 0.469, 0.82],
        [0.46, 0.505, 0.932],
      ] as OrbVector[]
    ).map(point),
  );
  const segments = 16;
  const sides = 6;
  const radius = 0.043;
  const geometry = new THREE.TubeGeometry(spine, segments, radius, sides);
  const positions = geometry.getAttribute("position");
  const vertex = new THREE.Vector3();
  for (let segment = 0; segment <= segments; segment++) {
    const t = segment / segments;
    const center = spine.getPointAt(t);
    for (let side = 0; side <= sides; side++) {
      const index = segment * (sides + 1) + side;
      vertex
        .fromBufferAttribute(positions, index)
        .sub(center)
        .multiplyScalar(1 - 0.94 * t)
        .add(center);
      positions.setXYZ(index, vertex.x, vertex.y, vertex.z);
    }
  }
  return { geometry, color: "#256584" };
}

function manta(): Piece[] {
  return [
    mantaWing(true),
    mantaWing(false),
    mantaTail(),
    oval([0.025, 0.423, 0.326], [0.075, 0.063, 0.147], "#215e88", 10),
    oval([0, 0.424, -0.473], [0.18, 0.022, 0.035], "#183c58", 14),
    ...[-1, 1].flatMap((side) => [
      oval([side * 0.199, 0.444, -0.428], [0.047, 0.04, 0.049], "#215c7c", 10),
      oval([side * 0.223, 0.453, -0.445], [0.024, 0.025, 0.025], "#142c49", 8),
      oval([side * 0.231, 0.466, -0.461], [0.009, 0.009, 0.009], "#edfbcc", 6),
      pipe(
        [
          [side * 0.147, 0.435, -0.435],
          [side * 0.161, 0.422, -0.522],
          [side * 0.149, 0.437, -0.612],
          [side * 0.106, 0.47, -0.656],
        ],
        0.032,
        "#4cb7bd",
        10,
      ),
      oval([side * 0.106, 0.47, -0.656], [0.035, 0.03, 0.034], "#84d9cb", 7),
      mantaMark(side * 0.291, -0.23, 0.087, 0.069, side * 0.086, "#75d3cb"),
      mantaMark(side * 0.422, -0.132, 0.05, 0.054, side * 0.051, "#8ad8cf"),
      mantaMark(side * 0.529, -0.059, 0.033, 0.038, side * 0.042, "#b2e7d2"),
      mantaMark(side * 0.611, 0.014, 0.024, 0.028, side * 0.028, "#a4dfd6"),
      mantaMark(side * 0.687, 0.085, 0.02, 0.022, side * 0.022, "#7accca"),
      mantaMark(
        side * 0.372,
        0.058 + side * 0.022,
        0.035,
        0.028,
        side * 0.016,
        "#62bfc7",
      ),
      mantaMark(
        side * 0.495,
        0.119 + side * 0.021,
        0.028,
        0.021,
        side * 0.012,
        "#63bec8",
      ),
      ...[-0.247, -0.177, -0.107].map((z, index) =>
        mantaMark(
          side * 0.15,
          z,
          0.076 - index * 0.009,
          0.015,
          side * 0.027,
          "#448c9a",
          false,
        ),
      ),
    ]),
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
  const scope = (length: number): OrbVector => [
    0.015 + scopeAim[0] * length,
    0.661 + scopeAim[1] * length,
    0.085 + scopeAim[2] * length,
  ];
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
    branch([0, 0.56, 0.101], [0.042, 0.728, 0.052], 0.12, 0.076, blue),
    branch(scope(-0.09), scope(0.117), 0.099, 0.101, "#e9e6ce"),
    branch(scope(0.117), scope(0.445), 0.101, 0.123, "#6f97bb"),
    branch(scope(0.29), scope(0.337), 0.123, 0.128, ivory),
    branch(scope(0.445), scope(0.535), 0.129, 0.147, blue),
    bezel(scope(0.529), scopeAim, 0.122, 0.022, "#d0e6db"),
    lens(scope(0.541), scopeAim, 0.106, 0.106, 0.024, "#3b7fa7"),
    lens([0.113, 0.955, -0.368], scopeAim, 0.045, 0.019, 0.013, "#acddec"),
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
      [-0.631, 1.167, 0.12],
      0.032,
      0.018,
      "#81a7bd",
    ),
    branch([-0.748, 0.972, 0.141], [-0.512, 1.059, 0.116], 0.015, 0.015, ivory),
    branch([-0.695, 1.073, 0.133], [-0.549, 1.128, 0.109], 0.014, 0.014, frame),
    oval([-0.633, 1.177, 0.12], [0.032, 0.044, 0.032], "#e2a980", 8),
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
        [0.71, 0.89],
        [0.83, 0.72],
      ];
  const contours = levels.map(([height, radius], level) =>
    angles.map((angle, index): OrbVector => {
      const azimuth = angle + phase + (ice ? level * 0.064 : 0);
      const r = radius * width * (1 + 0.125 * Math.cos(index * 4.1 + phase));
      const step =
        level === 0 ? 0 : 0.027 * Math.sin(index * 3.2 + phase + level);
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
  const sideColors = [
    colors[1],
    colors[2],
    colors[0],
    colors[1],
    colors[0],
    colors[2],
  ];
  return facetedPieces((face) => {
    for (const [i] of angles.entries()) {
      const j = (i + 1) % angles.length;
      face(colors[0], start, contours[0][j], contours[0][i]);
      for (let level = 0; level < contours.length - 1; level++) {
        const lower = contours[level];
        const upper = contours[level + 1];
        const color = level === 2 && i % 3 === 1 ? colors[3] : sideColors[i];
        face(color, lower[i], lower[j], upper[j], upper[i]);
      }
      const crown = contours[contours.length - 1];
      face(i % 3 === 2 ? colors[2] : colors[3], crown[i], crown[j], tip);
    }
  });
}

const seaIce: MineralColors = ["#467ba8", "#74b8d5", "#b3eaec", "#e2f8f0"];
const blueIce: MineralColors = ["#3f629a", "#6da2c7", "#a1daea", "#c7eef1"];
const whiteIce: MineralColors = ["#6a9bb9", "#9cc8d8", "#d4ebef", "#eefaf3"];

function frostSpires(): Piece[] {
  return [
    ...rockShelf([0.02, -0.043, 0.06], [0.83, 0.172, 0.613], 5.2, [
      "#3b6a98",
      "#699dc5",
      "#abd3e4",
    ]),
    ...rockShelf([-0.19, 0.044, -0.15], [0.6, 0.153, 0.404], 0.9, [
      "#739cbe",
      "#b2d8e6",
      "#dbf1ed",
    ]),
    ...mineralSpire(
      [-0.32, 0.086, 0.13],
      [-0.447, 1.228, 0.035],
      0.237,
      0.18,
      seaIce,
      true,
    ),
    ...mineralSpire(
      [-0.065, 0.094, 0.259],
      [-0.112, 0.948, 0.307],
      0.186,
      0.82,
      blueIce,
      true,
    ),
    ...mineralSpire(
      [0.308, 0.086, 0.13],
      [0.498, 1.076, 0.19],
      0.222,
      0.32,
      whiteIce,
      true,
    ),
    ...mineralSpire(
      [0.021, 0.085, -0.215],
      [0.137, 0.746, -0.304],
      0.16,
      0.91,
      seaIce,
      true,
    ),
    ...mineralSpire(
      [-0.559, 0.082, -0.13],
      [-0.739, 0.596, -0.18],
      0.155,
      0.29,
      blueIce,
      true,
    ),
    ...mineralSpire(
      [0.393, 0.07, -0.303],
      [0.589, 0.494, -0.374],
      0.122,
      1.04,
      blueIce,
      true,
    ),
    ...mineralSpire(
      [0.663, 0.058, 0.04],
      [0.784, 0.365, 0.072],
      0.108,
      0.75,
      seaIce,
      true,
    ),
    ...rockShelf([-0.23, 0.055, -0.419], [0.379, 0.106, 0.199], 2, [
      "#8ab5cf",
      "#b7dce7",
      "#edf7f3",
    ]),
    ...rockShelf([0.547, 0.053, 0.211], [0.229, 0.117, 0.222], 3.4, [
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

function geodeShell(): Piece[] {
  const angles = bands(16);
  const rock = ["#40384e", "#59465f", "#705774", "#7c6178", "#514459"];
  const crust = ["#645066", "#8a697f", "#a17b85", "#705369"];
  const agate = ["#a776bd", "#8b56ac", "#b680cb", "#a66fba"];
  const lip = ["#c692ce", "#deb2d4", "#9460b2", "#b381c3"];
  const interior = ["#472859", "#4a3066", "#5a3272", "#73468b", "#513466"];
  // Rings run from the closed back to the cut edge, then down into the cavity.
  const layers = [
    [0.43, 0.64, 0.53, 0.11, 0.48],
    [0.83, 0.93, 0.305, 0.035, 0.53],
    [1, 1, -0.257, 0.015, 0.518],
    [0.971, 0.952, -0.443, 0.025, 0.52],
    [0.891, 0.865, -0.517, 0.062, 0.521],
    [0.805, 0.785, -0.525, 0.091, 0.522],
    [0.749, 0.722, -0.495, 0.12, 0.52],
    [0.666, 0.644, -0.184, 0.135, 0.513],
    [0.401, 0.505, 0.239, 0.166, 0.499],
    [0.19, 0.244, 0.412, 0.286, 0.504],
  ];
  const rings = layers.map(([width, height, depth, floor, center], level) =>
    angles.map((angle, index): OrbVector => {
      const wobble =
        1 +
        0.089 * Math.sin(index * 3.56 + 0.43) +
        0.047 * Math.cos(index * 1.42);
      const azimuth = angle + (level < 2 ? (2 - level) * 0.146 : 0);
      const x = -0.045 + 0.868 * width * wobble * Math.cos(azimuth);
      const y =
        center + 0.638 * height * wobble * Math.sin(azimuth) + 0.075 * x;
      const z =
        depth +
        0.046 * Math.cos(index * 2.1 + level * 0.35) * width +
        0.085 * x;
      return [x, Math.max(floor + 0.021 * Math.cos(index * 2.19), y), z];
    }),
  );
  return facetedPieces((face) => {
    for (const [i] of angles.entries()) {
      const j = (i + 1) % angles.length;
      face(
        rock[i % rock.length],
        [-0.05, 0.47, 0.588],
        rings[0][i],
        rings[0][j],
      );
      for (let level = 0; level < rings.length - 1; level++) {
        const palette = [
          rock,
          rock,
          crust,
          crust,
          agate,
          lip,
          interior,
          interior,
          interior,
        ][level];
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
        [-0.05, 0.49, 0.444],
        back[j],
        back[i],
      );
    }
  });
}

function crystalGrotto(): Piece[] {
  return [
    ...rockShelf([-0.04, -0.05, -0.058], [0.86, 0.145, 0.754], 1.2, [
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
    ...mineralSpire(
      [-0.235, 0.913, -0.309],
      [-0.209, 0.656, -0.378],
      0.075,
      0.37,
      quartz,
    ),
    ...mineralSpire(
      [-0.36, 0.842, -0.263],
      [-0.32, 0.687, -0.32],
      0.053,
      0.93,
      amethyst,
    ),
    ...mineralSpire(
      [0.142, 0.895, -0.279],
      [0.097, 0.711, -0.364],
      0.049,
      1.35,
      celestite,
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
    ...rockShelf([0.005, -0.042, 0.02], [0.838, 0.19, 0.629], 1.3, [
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
    ...mineralSpire(
      [-0.15, 0.117, 0.055],
      [-0.254, 1.196, 0.152],
      0.251,
      0.385,
      amethyst,
    ),
    ...mineralSpire(
      [0.137, 0.116, 0.156],
      [0.407, 0.997, 0.212],
      0.218,
      0.98,
      celestite,
    ),
    ...mineralSpire(
      [-0.418, 0.116, 0.083],
      [-0.684, 0.775, 0.082],
      0.166,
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

export const modelReefModels = {
  "pressure-dome": pressureDome,
  manta,
  "ice-observatory": iceObservatory,
  "frost-spires": frostSpires,
  "crystal-grotto": crystalGrotto,
  "crystal-cluster": crystalCluster,
} satisfies Partial<Record<OrbMiniatureShape, () => Piece[]>>;
