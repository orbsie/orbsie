import * as THREE from "three";
import type { OrbMiniatureShape, OrbVector } from "./landing-orb-art-types";
import { bands, plate, type Piece } from "./landing-orb-model-parts";

type RingSpec = {
  y: number;
  r: number;
  rx?: number;
  rz?: number;
  ox?: number;
  oz?: number;
  twist?: number;
  jitter?: readonly number[];
  tiltX?: number;
  tiltZ?: number;
};

function solid(
  vertices: readonly OrbVector[],
  triangles: readonly (readonly [number, number, number])[],
  color: string,
  position?: OrbVector,
  rotation?: OrbVector,
  scale?: OrbVector,
  smooth = false,
): Piece {
  const indexed = new THREE.BufferGeometry();
  indexed.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices.flat(), 3),
  );
  indexed.setIndex(triangles.flat());
  const geometry = smooth ? indexed : indexed.toNonIndexed();
  if (geometry !== indexed) indexed.dispose();
  const uvCount = geometry.getAttribute("position").count * 2;
  geometry.setAttribute(
    "uv",
    new THREE.BufferAttribute(new Float32Array(uvCount), 2),
  );
  geometry.computeVertexNormals();
  return { geometry, color, position, rotation, scale };
}

// Multi-ring closed polygonal solid without degenerate zero-radius cap triangles.
function stack(
  sides: number,
  rings: readonly RingSpec[],
  color: string,
  options?: {
    position?: OrbVector;
    rotation?: OrbVector;
    scale?: OrbVector;
    smooth?: boolean;
  },
): Piece {
  const vertices: OrbVector[] = [];
  const triangles: [number, number, number][] = [];
  const levels: { indices: number[]; apex: boolean }[] = [];

  for (const ring of rings) {
    const ox = ring.ox ?? 0;
    const oz = ring.oz ?? 0;
    if (ring.r <= 0) {
      const index = vertices.length;
      vertices.push([ox, ring.y, oz]);
      levels.push({ indices: [index], apex: true });
      continue;
    }
    const rx = ring.rx ?? ring.r;
    const rz = ring.rz ?? ring.r;
    const twist = ring.twist ?? 0;
    const tiltX = ring.tiltX ?? 0;
    const tiltZ = ring.tiltZ ?? 0;
    const indices: number[] = [];
    for (let i = 0; i < sides; i++) {
      const angle = (i / sides) * Math.PI * 2 + twist;
      const scale = ring.jitter ? ring.jitter[i % ring.jitter.length] : 1;
      const lx = Math.cos(angle) * rx * scale;
      const lz = -Math.sin(angle) * rz * scale;
      const dy = lx * tiltX + lz * tiltZ;
      indices.push(vertices.length);
      vertices.push([ox + lx, ring.y + dy, oz + lz]);
    }
    levels.push({ indices, apex: false });
  }

  const first = levels[0];
  if (!first.apex) {
    for (let i = 1; i < sides - 1; i++) {
      triangles.push([
        first.indices[0],
        first.indices[i + 1],
        first.indices[i],
      ]);
    }
  }

  for (let l = 0; l < levels.length - 1; l++) {
    const lower = levels[l];
    const upper = levels[l + 1];
    if (lower.apex && !upper.apex) {
      const bot = lower.indices[0];
      for (let i = 0; i < sides; i++) {
        const next = (i + 1) % sides;
        triangles.push([upper.indices[next], upper.indices[i], bot]);
      }
    } else if (!lower.apex && upper.apex) {
      const tip = upper.indices[0];
      for (let i = 0; i < sides; i++) {
        const next = (i + 1) % sides;
        triangles.push([lower.indices[i], lower.indices[next], tip]);
      }
    } else if (!lower.apex && !upper.apex) {
      for (let i = 0; i < sides; i++) {
        const next = (i + 1) % sides;
        const a = lower.indices[i];
        const b = lower.indices[next];
        const c = upper.indices[i];
        const d = upper.indices[next];
        triangles.push([a, b, d], [a, d, c]);
      }
    }
  }

  const last = levels[levels.length - 1];
  if (!last.apex) {
    for (let i = 1; i < sides - 1; i++) {
      triangles.push([last.indices[0], last.indices[i], last.indices[i + 1]]);
    }
  }

  return solid(
    vertices,
    triangles,
    color,
    options?.position,
    options?.rotation,
    options?.scale,
    options?.smooth,
  );
}

// 3D solid arching frond blade (8 triangles, visible from all angles).
function archedFrond(
  length: number,
  archHeight: number,
  tipHeight: number,
  width: number,
  color: string,
  yaw: number,
  origin: OrbVector = [0, 0.03, 0],
): Piece {
  const midX = length * 0.48;
  const thickness = width * 0.24;
  const vertices: OrbVector[] = [
    [0, 0, 0], // 0: base
    [midX, archHeight + thickness, 0], // 1: upper midrib ridge
    [midX, archHeight - thickness * 0.35, -width], // 2: right edge
    [midX, archHeight - thickness, 0], // 3: lower keel
    [midX, archHeight - thickness * 0.35, width], // 4: left edge
    [length, tipHeight, 0], // 5: drooping tip
  ];
  const triangles: [number, number, number][] = [
    [0, 1, 2],
    [0, 2, 3],
    [0, 3, 4],
    [0, 4, 1],
    [5, 2, 1],
    [5, 3, 2],
    [5, 4, 3],
    [5, 1, 4],
  ];
  return solid(vertices, triangles, color, origin, [0, yaw, 0]);
}

// Sinuous 2-bend 3D ribbon for tall swaying kelp blades (12 triangles).
function kelpBlade(
  height: number,
  width: number,
  sway: number,
  color: string,
  yaw: number,
  origin: OrbVector,
): Piece {
  const t = width * 0.32;
  const vertices: OrbVector[] = [
    [0, 0, 0], // 0: holdfast anchor
    // Mid-lower bend (3-point triangular cross-section)
    [sway * 0.45, height * 0.36, -width], // 1
    [sway * 0.45 + t, height * 0.36, 0], // 2
    [sway * 0.45 - t * 0.5, height * 0.36, width], // 3
    // Mid-upper counter-bend
    [-sway * 0.35, height * 0.72, -width * 0.78], // 4
    [-sway * 0.35 + t * 0.8, height * 0.72, 0.01], // 5
    [-sway * 0.35 - t * 0.4, height * 0.72, width * 0.78], // 6
    // Tip
    [sway * 0.55, height, 0], // 7
  ];
  const triangles: [number, number, number][] = [
    [0, 2, 1],
    [0, 3, 2],
    [0, 1, 3],
    [1, 2, 5],
    [1, 5, 4],
    [2, 3, 6],
    [2, 6, 5],
    [3, 1, 4],
    [3, 4, 6],
    [4, 5, 7],
    [5, 6, 7],
    [6, 4, 7],
  ];
  return solid(vertices, triangles, color, origin, [0, yaw, 0]);
}

function strut(
  start: OrbVector,
  end: OrbVector,
  baseR: number,
  tipR: number,
  color: string,
  sides = 4,
): Piece {
  const a = new THREE.Vector3(...start);
  const b = new THREE.Vector3(...end);
  const dir = b.clone().sub(a);
  const length = dir.length();
  const piece = stack(
    sides,
    [
      { y: 0, r: baseR },
      { y: length, r: tipR },
    ],
    color,
  );
  piece.geometry.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.normalize(),
    ),
  );
  piece.position = start;
  return piece;
}

function conifer(snow: boolean): Piece[] {
  const bark = snow ? "#6d4e3d" : "#6c4832";
  const tiers = snow
    ? (["#427079", "#6fa0a8", "#badfe3", "#eef7f3"] as const)
    : (["#2b6143", "#49824c", "#74a353", "#a2bf63"] as const);
  const boughs = tiers.map((color, index) => {
    const y = 0.19 + index * 0.165;
    const radius = 0.36 - index * 0.068;
    const height = 0.25 - index * 0.015;
    const jitter =
      index % 2 === 0
        ? [1.08, 0.86, 1.05, 0.9, 1.02]
        : [0.92, 1.07, 0.88, 1.06, 0.96];
    return stack(
      5,
      [
        {
          y,
          r: radius,
          twist: index * 0.54,
          jitter,
          tiltX: index % 2 === 0 ? 0.06 : -0.05,
        },
        {
          y: y + height,
          r: 0,
          ox: index % 2 === 0 ? 0.015 : -0.012,
          oz: index === 3 ? 0.01 : 0,
        },
      ],
      color,
    );
  });
  return [
    // Root-flared warm cedar trunk (16 tris) + 4 scalloped evergreen boughs (4 x 16 = 64 tris) = 80 tris
    stack(
      5,
      [
        { y: -0.03, r: 0.105, jitter: [1.1, 0.92, 1.06, 0.94, 1.02] },
        { y: 0.42, r: 0.048 },
      ],
      bark,
    ),
    ...boughs,
  ];
}

function boulder(
  sides: number,
  radius: number,
  height: number,
  color: string,
  position: OrbVector,
  jitter: readonly number[],
  tiltX: number,
  tiltZ: number,
  twist = 0,
): Piece {
  return stack(
    sides,
    [
      { y: -0.03, r: radius, twist, jitter },
      {
        y: height,
        r: radius * 0.62,
        twist: twist + 0.24,
        jitter: jitter.map((v, i) => v * (i % 2 === 0 ? 0.95 : 1.08)),
        tiltX,
        tiltZ,
      },
    ],
    color,
    { position },
  );
}

function spire(
  sides: number,
  baseR: number,
  shoulderR: number,
  shoulderY: number,
  tipY: number,
  color: string,
  position: OrbVector,
  rotation: OrbVector,
): Piece {
  return stack(
    sides,
    [
      { y: -0.03, r: baseR },
      { y: shoulderY, r: shoulderR, twist: 0.12 },
      { y: tipY, r: 0, ox: baseR * 0.12 },
    ],
    color,
    { position, rotation },
  );
}

// These are hand-modelled silhouettes for the repeating foreground props.
// Each stays low-poly enough to instance across the whole opening diorama.
export const orbCompactModels: Partial<
  Record<OrbMiniatureShape, () => Piece[]>
> = {
  cedar: () => conifer(false),
  "snow-conifer": () => conifer(true),

  // Grounded woodland fern rosette: mossy root crown + 5 arching V-ribbed fronds (48 tris).
  "fern-spray": () => {
    const outerAngles = [0.1, 2.2, 4.35];
    const innerAngles = [1.15, 3.35];
    return [
      stack(
        4,
        [
          { y: -0.02, r: 0.15, jitter: [1.08, 0.9, 1.05, 0.94] },
          { y: 0.11, r: 0.08, tiltX: 0.08 },
        ],
        "#4d6336",
      ),
      ...outerAngles.map((angle, i) =>
        archedFrond(
          0.42 + (i % 2) * 0.04,
          0.27 + (i % 2) * 0.03,
          0.14,
          0.115,
          i === 1 ? "#5c9144" : "#3f7640",
          angle,
          [0, 0.03, 0],
        ),
      ),
      ...innerAngles.map((angle, i) =>
        archedFrond(
          0.32,
          0.37 + i * 0.04,
          0.31,
          0.092,
          i === 0 ? "#85b24f" : "#b2c860",
          angle,
          [0, 0.06, 0],
        ),
      ),
    ];
  },

  // Grounded marine kelp tuft: seabed holdfast rock + 3 sinuous S-curved blades (48 tris).
  kelp: () => [
    boulder(
      4,
      0.16,
      0.11,
      "#4d665c",
      [0, 0, 0],
      [1.1, 0.9, 1.05, 0.95],
      0.08,
      -0.06,
      0.3,
    ),
    kelpBlade(0.76, 0.085, 0.11, "#2a715c", 0.25, [0.02, 0.04, 0]),
    kelpBlade(0.62, 0.075, -0.095, "#52a279", 2.35, [-0.04, 0.04, 0.03]),
    kelpBlade(0.51, 0.068, 0.085, "#a6cf7c", 4.4, [0.02, 0.04, -0.04]),
  ],

  // Grounded staghorn/sea-fan coral with warm terracotta-peach forks (44 tris).
  "coral-fan": () => [
    boulder(
      4,
      0.18,
      0.1,
      "#8b7467",
      [0, 0, 0],
      [1.08, 0.92, 1.04, 0.95],
      0.05,
      -0.05,
    ),
    strut([0, 0.04, 0], [0.02, 0.3, 0], 0.075, 0.055, "#cf645c", 4),
    strut([0.01, 0.22, 0], [-0.21, 0.48, 0.04], 0.052, 0.034, "#e88470", 4),
    strut([0.01, 0.24, 0], [0.22, 0.51, -0.03], 0.05, 0.032, "#ec8e74", 4),
    strut([-0.19, 0.44, 0.04], [-0.28, 0.72, 0.07], 0.034, 0.018, "#ffbf8f", 3),
    strut([0.2, 0.47, -0.03], [0.28, 0.75, -0.06], 0.032, 0.018, "#ffd49e", 3),
  ],

  // Streamlined reef fish with dorsal/anal silhouette, forked amber tail & eye (34 tris).
  "reef-fish": () => [
    // Diamond-keeled fish body (12 tris)
    solid(
      [
        [0.44, 0.06, 0], // 0: nose
        [0.04, 0.28, 0], // 1: dorsal crest
        [0.06, 0.06, 0.13], // 2: left flank
        [0.02, -0.15, 0], // 3: ventral keel
        [0.06, 0.06, -0.13], // 4: right flank
        [-0.27, 0.06, 0], // 5: tail peduncle
      ],
      [
        [0, 1, 2],
        [0, 2, 3],
        [0, 3, 4],
        [0, 4, 1],
        [5, 2, 1],
        [5, 3, 2],
        [5, 4, 3],
        [5, 1, 4],
      ],
      "#62d1c4",
    ),
    // Warm coral dorsal/mid accent fin (8 tris)
    solid(
      [
        [0.18, 0.18, 0],
        [-0.08, 0.32, 0],
        [-0.16, 0.14, 0.045],
        [-0.16, 0.14, -0.045],
      ],
      [
        [0, 1, 2],
        [0, 3, 1],
        [0, 2, 3],
        [1, 3, 2],
      ],
      "#f08e64",
    ),
    // Connected forked amber tail (10 tris: upper & lower lobes)
    solid(
      [
        [-0.22, 0.06, 0],
        [-0.51, 0.24, 0],
        [-0.36, 0.06, 0.04],
        [-0.36, 0.06, -0.04],
        [-0.5, -0.11, 0],
      ],
      [
        [0, 1, 2],
        [0, 3, 1],
        [1, 3, 2],
        [0, 2, 4],
        [0, 4, 3],
        [4, 2, 3],
      ],
      "#ffc56e",
    ),
    // Eyes on both flanks (2 x 4 = 8 tris)
    ...[-1, 1].map((side) =>
      stack(
        3,
        [
          { y: -0.03, r: 0.04 },
          { y: 0.03, r: 0 },
        ],
        "#1f455c",
        { position: [0.24, 0.09, side * 0.08], rotation: [side * 1.4, 0, 0] },
      ),
    ),
  ],

  // Grounded geode amethyst & quartz crystal cluster (42 tris).
  "crystal-cluster": () => [
    spire(5, 0.17, 0.14, 0.58, 0.84, "#a67cd4", [0, 0, 0], [0.1, 0.2, -0.12]),
    spire(
      4,
      0.13,
      0.105,
      0.38,
      0.56,
      "#e2a8d8",
      [-0.19, 0, 0.05],
      [-0.16, 0.3, 0.34],
    ),
    spire(
      3,
      0.12,
      0.095,
      0.3,
      0.46,
      "#9ce0e6",
      [0.16, 0, 0.13],
      [0.2, -0.4, -0.32],
    ),
  ],

  // Grounded glacial frost spires rising from a snowdrift mound (46 tris).
  "frost-spires": () => [
    boulder(
      4,
      0.26,
      0.11,
      "#ebf6f5",
      [0, 0, 0],
      [1.1, 0.9, 1.05, 0.92],
      0.08,
      -0.06,
      0.2,
    ),
    spire(
      4,
      0.15,
      0.11,
      0.56,
      0.86,
      "#88bed6",
      [0, 0.02, 0],
      [0.08, 0.4, -0.1],
    ),
    spire(
      3,
      0.115,
      0.085,
      0.39,
      0.62,
      "#bfe7ee",
      [-0.17, 0.02, 0.05],
      [-0.14, 0.2, 0.3],
    ),
    spire(
      3,
      0.105,
      0.075,
      0.32,
      0.5,
      "#f2fbfb",
      [0.15, 0.02, 0.11],
      [0.18, -0.3, -0.28],
    ),
  ],

  // Grounded columnar volcanic basalt outcrop with flat stepped tops (44 tris).
  "basalt-cluster": () => [
    stack(
      5,
      [
        { y: -0.03, r: 0.19, jitter: [1.06, 0.94, 1.04, 0.95, 1.0] },
        { y: 0.66, r: 0.165, tiltX: 0.12, tiltZ: -0.08 },
      ],
      "#553f42",
      { position: [0, 0, 0], rotation: [0.06, 0.2, -0.08] },
    ),
    stack(
      5,
      [
        { y: -0.03, r: 0.155, twist: 0.4 },
        { y: 0.44, r: 0.14, twist: 0.4, tiltX: -0.1, tiltZ: 0.09 },
      ],
      "#8d5644",
      { position: [-0.21, 0, 0.06], rotation: [-0.08, 0.1, 0.14] },
    ),
    stack(
      4,
      [
        { y: -0.03, r: 0.15, twist: 0.2 },
        { y: 0.28, r: 0.13, twist: 0.2, tiltX: 0.08, tiltZ: 0.1 },
      ],
      "#b56e4d",
      { position: [0.18, 0, 0.13], rotation: [0.09, -0.3, -0.12] },
    ),
  ],

  // Grounded stratified boulder cluster in warm weathered stone tones (36 tris).
  "moon-rock": () => [
    boulder(
      5,
      0.42,
      0.31,
      "#9d938b",
      [0, 0, 0],
      [1.12, 0.88, 1.06, 0.91, 1.02],
      0.18,
      -0.12,
      0.35,
    ),
    boulder(
      4,
      0.24,
      0.19,
      "#c9ba9f",
      [0.29, 0, 0.18],
      [1.08, 0.9, 1.05, 0.93],
      -0.14,
      0.11,
      0.9,
    ),
    boulder(
      3,
      0.21,
      0.17,
      "#797273",
      [-0.25, 0, 0.14],
      [1.06, 0.94, 1.0],
      0.12,
      0.08,
      0.15,
    ),
  ],

  // Beveled ceramic circuit package with glowing aqua die & warm brass/coral lead rails (52 tris).
  "circuit-chip": () => [
    stack(
      4,
      [
        { y: 0, rx: 0.36, rz: 0.28, r: 1, twist: Math.PI / 4 },
        { y: 0.14, rx: 0.32, rz: 0.24, r: 1, twist: Math.PI / 4 },
      ],
      "#3a517c",
    ),
    plate([0, 0.165, 0], [0.4, 0.08, 0.33], "#74ede0"),
    ...[-1, 1].map((side) =>
      plate(
        [side * 0.36, 0.06, 0],
        [0.18, 0.04, 0.38],
        side < 0 ? "#dfb982" : "#f0a9a8",
      ),
    ),
  ],

  // Fluted truffle bonbon on biscuit base with swirled buttercream peak & mint pearl (48 tris).
  bonbon: () => [
    stack(
      6,
      [
        { y: 0, r: 0.21 },
        { y: 0.07, r: 0.25 },
      ],
      "#d4935a",
    ),
    stack(
      6,
      [
        { y: 0.06, r: 0.24 },
        { y: 0.25, r: 0.3, twist: 0.2 },
        { y: 0.34, r: 0.19, twist: 0.4 },
      ],
      "#df7496",
    ),
    stack(
      5,
      [
        { y: 0.32, r: 0.21 },
        { y: 0.43, r: 0, ox: 0.02, oz: 0.02 },
      ],
      "#fff1cc",
    ),
    stack(
      4,
      [
        { y: 0.39, r: 0.055 },
        { y: 0.46, r: 0 },
      ],
      "#6fcac0",
      { position: [0.09, 0, 0.08] },
    ),
  ],

  // Billowy warm rose-cream cloud puffs cradled in a gilded amber gondola ring (56 tris).
  "cloud-buoy": () => [
    stack(
      6,
      [
        { y: 0.07, r: 0.23 },
        { y: 0.16, r: 0.31 },
      ],
      "#e7ae71",
    ),
    stack(
      6,
      [
        { y: 0.15, rx: 0.4, rz: 0.32, r: 1 },
        { y: 0.34, rx: 0.43, rz: 0.35, r: 1 },
        { y: 0.49, rx: 0.24, rz: 0.2, r: 1 },
      ],
      "#f2d5ea",
      { smooth: true },
    ),
    stack(
      5,
      [
        { y: 0.2, r: 0.25 },
        { y: 0.37, r: 0.27 },
        { y: 0.47, r: 0.13 },
      ],
      "#e5b3d4",
      { position: [-0.24, 0, 0.04], smooth: true },
    ),
    stack(
      5,
      [
        { y: 0.22, r: 0.22 },
        { y: 0.39, r: 0.24 },
        { y: 0.48, r: 0.12 },
      ],
      "#fae4d4",
      { position: [0.23, 0, -0.02], smooth: true },
    ),
  ],

  // Compact timber cottage with overhanging mossy roof, glowing window & brick chimney (44 tris).
  "wood-cottage": () => [
    stack(
      4,
      [
        { y: -0.02, r: 0.36, twist: Math.PI / 4 },
        { y: 0.37, r: 0.33, twist: Math.PI / 4 },
      ],
      "#c8874e",
    ),
    stack(
      4,
      [
        { y: 0.33, r: 0.48, twist: Math.PI / 4 },
        { y: 0.78, r: 0 },
      ],
      "#496e4f",
    ),
    plate([0, 0.18, 0.245], [0.13, 0.17, 0.04], "#f9dca0"),
    plate([0.16, 0.56, -0.08], [0.09, 0.24, 0.09], "#8f543d"),
  ],

  // Desert oasis palm: curved tapered trunk, warm date crown & 5 arching fronds (62 tris).
  palm: () => {
    const crown: OrbVector = [0.16, 0.72, 0.06];
    return [
      strut([0, -0.02, 0], [0.06, 0.36, 0.02], 0.075, 0.056, "#8c6543", 4),
      strut([0.06, 0.34, 0.02], crown, 0.056, 0.04, "#a67b52", 4),
      stack(
        4,
        [
          { y: 0.65, r: 0.075 },
          { y: 0.75, r: 0.055 },
        ],
        "#c28046",
        { position: [0.16, 0, 0.06] },
      ),
      ...bands(5).map((angle, i) =>
        archedFrond(
          0.46 + (i % 2) * 0.05,
          0.16 + (i % 2) * 0.03,
          -0.12 - (i % 2) * 0.04,
          0.095,
          ["#4e8554", "#6ba259", "#8eb760"][i % 3],
          angle + 0.25,
          crown,
        ),
      ),
    ];
  },

  // Eroded desert sandstone pillar on stepped plinth with warm capital (40 tris).
  "dune-ruin": () => [
    stack(
      4,
      [
        { y: -0.02, r: 0.36, twist: Math.PI / 4 },
        { y: 0.14, r: 0.3, twist: Math.PI / 4 },
      ],
      "#bd7e50",
    ),
    stack(
      5,
      [
        { y: 0.13, r: 0.22 },
        { y: 0.52, r: 0.19, tiltX: 0.08 },
      ],
      "#e4aa72",
    ),
    stack(
      4,
      [
        { y: 0.5, r: 0.27, twist: Math.PI / 4, tiltX: 0.06 },
        { y: 0.63, r: 0.24, twist: Math.PI / 4, tiltX: 0.1 },
      ],
      "#f6cb8e",
    ),
  ],

  // Scorched volcanic cinder cone with molten throat and rising ember spark (38 tris).
  "ember-vent": () => [
    stack(
      5,
      [
        { y: -0.02, r: 0.36, jitter: [1.08, 0.92, 1.06, 0.94, 1.0] },
        {
          y: 0.32,
          r: 0.23,
          jitter: [0.96, 1.05, 0.94, 1.06, 0.98],
          tiltX: 0.07,
        },
        { y: 0.4, r: 0.17, tiltX: 0.05 },
      ],
      "#7a483a",
    ),
    stack(
      5,
      [
        { y: 0.36, r: 0.145 },
        { y: 0.44, r: 0 },
      ],
      "#ff9d4c",
    ),
    stack(
      3,
      [
        { y: 0.49, r: 0.065 },
        { y: 0.65, r: 0, ox: 0.03 },
      ],
      "#ffdb8e",
      { position: [0.06, 0, 0] },
    ),
  ],

  // Grounded communications dish: tapered mast, tilted parabolic dish & copper feed (38 tris).
  dish: () => [
    strut([0, -0.02, 0], [0, 0.54, 0], 0.1, 0.06, "#838898", 4),
    stack(
      6,
      [
        { y: 0, r: 0.12 },
        { y: 0.19, r: 0.45 },
        { y: 0.1, r: 0.22 },
      ],
      "#eee2c7",
      { position: [0, 0.52, 0.03], rotation: [0.68, 0, -0.22] },
    ),
    strut([0, 0.55, 0.07], [0.07, 0.74, 0.3], 0.038, 0.028, "#d49757", 3),
  ],

  // Grounded lunar lander: gold-foil descent stage, ceramic cabin & splayed legs (48 tris).
  "lunar-lander": () => [
    stack(
      4,
      [
        { y: 0.24, r: 0.42, twist: Math.PI / 4 },
        { y: 0.5, r: 0.4, twist: Math.PI / 4 },
      ],
      "#dea550",
    ),
    stack(
      4,
      [
        { y: 0.49, r: 0.34, twist: Math.PI / 4 },
        { y: 0.84, r: 0.22, twist: Math.PI / 4 },
      ],
      "#f0e6d2",
    ),
    plate([0, 0.67, 0.22], [0.22, 0.12, 0.06], "#5086b0"),
    ...bands(4).map((angle) => {
      const s = Math.sin(angle + Math.PI / 4);
      const c = Math.cos(angle + Math.PI / 4);
      return strut(
        [s * 0.3, 0.34, c * 0.3],
        [s * 0.62, -0.01, c * 0.62],
        0.045,
        0.035,
        "#bdb19a",
        3,
      );
    }),
  ],

  // Anodized circuitry beacon: tapered plinth, aqua collar & warm coral dome (38 tris).
  "node-beacon": () => [
    stack(
      5,
      [
        { y: -0.02, r: 0.32 },
        { y: 0.24, r: 0.21 },
      ],
      "#425c7c",
    ),
    stack(
      5,
      [
        { y: 0.14, r: 0.33 },
        { y: 0.22, r: 0.3 },
      ],
      "#6edbd9",
    ),
    stack(
      5,
      [
        { y: 0.23, r: 0.16 },
        { y: 0.43, r: 0 },
      ],
      "#f3a4d6",
    ),
  ],

  // Circuitry relay tower: tapered pylon, tilted aqua halo & coral core (38 tris).
  relay: () => [
    strut([0, -0.02, 0], [0, 0.52, 0], 0.13, 0.065, "#547199", 4),
    stack(
      6,
      [
        { y: -0.04, r: 0.27 },
        { y: 0.04, r: 0.27 },
      ],
      "#74e5dc",
      { position: [0, 0.56, 0], rotation: [0.25, 0, 0.2] },
    ),
    stack(
      4,
      [
        { y: 0.51, r: 0.11 },
        { y: 0.68, r: 0 },
      ],
      "#f4ace0",
    ),
  ],

  // Plump confection berry with leafy green calyx crown & cream highlight (40 tris).
  berry: () => [
    stack(
      6,
      [
        { y: 0, r: 0.16 },
        { y: 0.28, r: 0.3 },
        { y: 0.5, r: 0.18 },
        { y: 0.56, r: 0 },
      ],
      "#d95d82",
      { smooth: true },
    ),
    ...bands(3).map((angle) =>
      archedFrond(0.24, 0.06, 0.02, 0.065, "#83ae60", angle, [0, 0.49, 0]),
    ),
  ],

  // Peppermint confection lollipop: wafer stick, cream disc & raspberry swirl wedges (44 tris).
  peppermint: () => [
    strut([0, -0.02, 0], [0, 0.46, 0], 0.048, 0.045, "#ebd0a4", 4),
    stack(
      6,
      [
        { y: -0.075, r: 0.33 },
        { y: 0.075, r: 0.33 },
      ],
      "#fff2dc",
      { position: [0, 0.58, 0], rotation: [Math.PI / 2, 0, 0] },
    ),
    ...[-1, 1].map((side) =>
      stack(
        3,
        [
          { y: -0.095, r: 0.23, twist: side > 0 ? 0.35 : 1.4 },
          { y: 0.095, r: 0.23, twist: side > 0 ? 0.35 : 1.4 },
        ],
        "#e46894",
        { position: [0, 0.58, 0], rotation: [Math.PI / 2, 0, 0] },
      ),
    ),
  ],

  // Gas-giant aerostat balloon: teardrop rose envelope, golden belt & wicker basket (46 tris).
  balloon: () => [
    stack(
      6,
      [
        { y: 0.25, r: 0.12 },
        { y: 0.55, r: 0.3 },
        { y: 0.82, r: 0.21 },
        { y: 0.94, r: 0 },
      ],
      "#f2aeb9",
      { smooth: true },
    ),
    stack(
      6,
      [
        { y: 0.45, r: 0.315 },
        { y: 0.53, r: 0.315 },
      ],
      "#fbe09e",
    ),
    stack(
      4,
      [
        { y: 0.03, r: 0.1, twist: Math.PI / 4 },
        { y: 0.18, r: 0.115, twist: Math.PI / 4 },
      ],
      "#c9977a",
    ),
  ],

  // Mineral ore-flower: warm stone matrix rock + 5 radiating crystal petals (42 tris).
  "ore-flowers": () => [
    boulder(
      4,
      0.34,
      0.2,
      "#786a7d",
      [0, 0, 0],
      [1.1, 0.9, 1.05, 0.92],
      0.1,
      -0.08,
      0.25,
    ),
    ...bands(5).map((angle, i) =>
      stack(
        3,
        [
          { y: 0, r: 0.08 },
          { y: 0.26 + (i % 2) * 0.06, r: 0 },
        ],
        i % 2 ? "#8bd8dc" : "#dca8e6",
        {
          position: [Math.sin(angle) * 0.12, 0.16, Math.cos(angle) * 0.12],
          rotation: [Math.cos(angle) * 0.62, angle, -Math.sin(angle) * 0.62],
        },
      ),
    ),
  ],
};
