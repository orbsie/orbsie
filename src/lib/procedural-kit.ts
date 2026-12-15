import * as THREE from "three";
import { roundedBox } from "./rounded-primitives";

/**
 * Revert switch for the designed built-in kit. When false, refined built-in
 * kinds draw their original primitive recipes again (coarse ones always do).
 */
export const PROCEDURAL_KIT_ENABLED = true;

type Vec3 = [number, number, number];
type Surface = readonly [roughness: number, metalness: number];
type Bounds = readonly [min: Vec3, max: Vec3];

/** One colour slot of a kit build: a run of triangles with one shade. */
export interface ProceduralKitPiece {
  /** Stable primitive key: identical for every build of the same kind. */
  readonly key: string;
  /** A fixed part colour, or undefined when the piece follows the entity. */
  readonly color: string | undefined;
  /** Linear multiplier on the slot colour (1 keeps it). */
  readonly shade: number;
  readonly surface: Surface | undefined;
  /** A fresh, owned, non-indexed geometry with positions and normals. */
  create(): THREE.BufferGeometry;
}

interface Slot {
  readonly color: string | undefined;
  readonly shade: number;
  readonly surface: Surface | undefined;
  /** Smooth slots keep their normals; faceted ones get one per face. */
  readonly smooth: boolean;
  readonly positions: number[];
  readonly normals: number[];
}

/** Opens a colour slot in the build under way. */
type SlotMaker = (
  shade?: number,
  color?: string,
  smooth?: boolean,
  surface?: Surface,
) => Slot;

const GEM: Surface = [0.16, 0.14];
const STONE: Surface = [0.72, 0.04];
const WATER: Surface = [0.1, 0.08];
const GOLD: Surface = [0.3, 0.4];
const TAU = Math.PI * 2;

/** Seeded mulberry32: the same sequence on every build and runtime. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const matrix = (p: Vec3, r: Vec3 = [0, 0, 0], s: Vec3 = [1, 1, 1]) =>
  new THREE.Matrix4().compose(
    v3(...p),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)),
    v3(...s),
  );

const edge = v3();
const across = v3();
/**
 * Appends triangle a, b, c, wound so its face normal points along `toward`
 * when one is given.
 */
function tri(
  out: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  toward?: THREE.Vector3,
) {
  const flip =
    toward &&
    edge.subVectors(b, a).cross(across.subVectors(c, a)).dot(toward) < 0;
  out.push(a.x, a.y, a.z);
  for (const p of flip ? [c, b] : [b, c]) out.push(p.x, p.y, p.z);
}

/** Positions of `values` moved by `m`. */
function moved(values: number[], m: THREE.Matrix4) {
  const vertex = v3();
  for (let i = 0; i < values.length; i += 3)
    vertex.fromArray(values, i).applyMatrix4(m).toArray(values, i);
  return values;
}

/**
 * Adds a mesh, transformed, to a slot (keeping normals on smooth slots).
 * Given one slot per band of a lathe profile, each band's faces go to its
 * slot (a lathe emits two triangles per band, bands in profile order).
 */
function put(
  target: Slot | readonly Slot[],
  source: THREE.BufferGeometry,
  m?: THREE.Matrix4,
) {
  const slots = Array.isArray(target) ? target : [target];
  const geometry = source.index ? source.toNonIndexed() : source;
  if (m) geometry.applyMatrix4(m);
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  const position = geometry.getAttribute("position").array;
  const normal = geometry.getAttribute("normal").array;
  for (let i = 0; i < position.length; i++) {
    const slot = slots[Math.floor(i / 18) % slots.length];
    slot.positions.push(position[i]);
    if (slot.smooth) slot.normals.push(normal[i]);
  }
  source.dispose();
  geometry.dispose();
}

/**
 * Sorts faceted triangles into light, mid and dark slots by how far each
 * face looks up, so tops catch light and undersides read as shade. `mottle`
 * moves that share of faces one tone darker for a broken, natural surface.
 */
function facets(
  tones: readonly Slot[],
  positions: readonly number[],
  up: number,
  down: number,
  mottle = 0,
  rand?: () => number,
) {
  const a = v3();
  const b = v3();
  const c = v3();
  for (let index = 0; index < positions.length; index += 9) {
    a.fromArray(positions, index);
    b.fromArray(positions, index + 3).sub(a);
    c.fromArray(positions, index + 6).sub(a);
    const y = b.cross(c).normalize().y;
    let tone = y > up ? 0 : y < down ? 2 : 1;
    if (rand && rand() < mottle) tone++;
    const out = tones[Math.min(tone, tones.length - 1)].positions;
    for (let k = index; k < index + 9; k++) out.push(positions[k]);
  }
}

/**
 * A faceted lump: an icosphere whose vertices move only along their radius
 * (so it never folds through itself), then cut flat by planes
 * [nx, ny, nz, distance] in unit space, then placed by `m`.
 */
function lump(
  detail: number,
  rand: () => number,
  jitter: number,
  m: THREE.Matrix4,
  cuts: readonly (readonly number[])[] = [],
): number[] {
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const position = geometry.getAttribute("position");
  const radial = new Map<number, number>();
  const vertex = v3();
  // Copies of one vertex on neighbouring faces share their jitter; unit
  // coordinates rounded to 1e-4 pack exactly into one number key.
  const grid = (value: number) => Math.round(value * 1e4) + 1e4;
  for (let index = 0; index < position.count; index++) {
    vertex.fromBufferAttribute(position, index);
    const key =
      (grid(vertex.x) * 20001 + grid(vertex.y)) * 20001 + grid(vertex.z);
    let scale = radial.get(key);
    if (scale === undefined)
      radial.set(key, (scale = 1 + jitter * (rand() * 2 - 1)));
    vertex.multiplyScalar(scale);
    for (const [x, y, z, distance] of cuts) {
      const along =
        (vertex.x * x + vertex.y * y + vertex.z * z) / Math.hypot(x, y, z);
      if (along > distance) vertex.multiplyScalar(distance / along);
    }
    position.setXYZ(index, vertex.x, vertex.y, vertex.z);
  }
  const values = moved(Array.from(position.array), m);
  geometry.dispose();
  return values;
}

/**
 * A smooth tube through `path` with one ring per point. `flare` widens ring
 * i into five root buttresses by that fraction of its radius.
 */
function tube(
  slot: Slot,
  path: readonly Vec3[],
  radii: readonly number[],
  sides: number,
  flare: readonly number[] = [],
) {
  const positions: number[] = [];
  const indices: number[] = [];
  const tangent = v3();
  const side = v3();
  const normal = v3();
  path.forEach((point, ring) => {
    tangent
      .fromArray(path[Math.min(ring + 1, path.length - 1)])
      .sub(v3(...path[Math.max(ring - 1, 0)]))
      .normalize();
    side.crossVectors(v3(0, 0, 1), tangent).normalize();
    normal.crossVectors(tangent, side);
    for (let i = 0; i < sides; i++) {
      const angle = (i / sides) * TAU;
      const bump = Math.max(0, Math.cos(angle * 5 + 0.4)) ** 3;
      const radius = radii[ring] * (1 + (flare[ring] ?? 0) * bump);
      positions.push(
        ...v3(...point)
          .addScaledVector(side, Math.cos(angle) * radius)
          .addScaledVector(normal, Math.sin(angle) * radius)
          .toArray(),
      );
      if (ring) {
        const a = (ring - 1) * sides + i;
        const b = (ring - 1) * sides + ((i + 1) % sides);
        indices.push(a, b, b + sides, a, b + sides, a + sides);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  put(slot, geometry);
}

/** A lathe from a bottom-to-top profile, so its faces look outward. */
const lathe = (
  profile: readonly (readonly number[])[],
  segments: number,
  phase = 0,
) =>
  new THREE.LatheGeometry(
    profile.map(([radius, y]) => new THREE.Vector2(radius, y)),
    segments,
    phase,
  );

/**
 * A folded blade (petal or leaf) of unit length: an outline in the x-z
 * plane, tip along +x, closed by a ridge above and one below so both sides
 * show. `cup` lifts the edges and `curl` the tip. Upper faces go to `top`,
 * lower ones to `under`, both placed by `m`.
 */
function blade(
  top: Slot,
  under: Slot,
  outline: readonly (readonly number[])[],
  m: THREE.Matrix4,
  cup: number,
  curl: number,
) {
  const at = ([u, v]: readonly number[]) =>
    v3(u, curl * u * u + cup * Math.abs(v), v);
  const above = v3(0.42, curl * 0.18 + 0.05, 0);
  const below = v3(0.42, curl * 0.18 - 0.03, 0);
  const upper: number[] = [];
  const lower: number[] = [];
  outline.forEach((point, index) => {
    const a = at(point);
    const b = at(outline[(index + 1) % outline.length]);
    tri(upper, a, b, above, v3(0, 1, 0));
    tri(lower, a, b, below, v3(0, -1, 0));
  });
  top.positions.push(...moved(upper, m));
  under.positions.push(...moved(lower, m));
}

/**
 * A box of half sizes `half` with every edge cut by a 45-degree chamfer
 * (44 faceted triangles), each point then placed by `place`.
 */
function chamferBox(
  half: Vec3,
  chamfer: number,
  place: (point: THREE.Vector3) => THREE.Vector3,
): number[] {
  const out: number[] = [];
  // Corner `s` (signs per axis) splits into one point on each face it joins.
  const corner = (s: Vec3, axis: number) =>
    place(
      v3(...s.map((sign, a) => sign * (half[a] - (a === axis ? 0 : chamfer)))),
    );
  const signs: Vec3[] = [];
  for (const x of [-1, 1])
    for (const y of [-1, 1]) for (const z of [-1, 1]) signs.push([x, y, z]);
  const center = place(v3());
  const polygon = (points: THREE.Vector3[]) => {
    const outward = points
      .reduce((sum, p) => sum.add(p), v3())
      .divideScalar(points.length)
      .sub(center);
    for (let i = 1; i + 1 < points.length; i++)
      tri(out, points[0], points[i], points[i + 1], outward);
  };
  for (let a = 0; a < 3; a++)
    for (const sign of [-1, 1]) {
      const face = signs.filter((s) => s[a] === sign);
      polygon([0, 1, 3, 2].map((i) => corner(face[i], a)));
      for (let b = a + 1; b < 3; b++)
        for (const other of [-1, 1]) {
          const [low, high] = signs.filter(
            (s) => s[a] === sign && s[b] === other,
          );
          polygon([
            corner(low, a),
            corner(high, a),
            corner(high, b),
            corner(low, b),
          ]);
        }
    }
  for (const s of signs) polygon([0, 1, 2].map((axis) => corner(s, axis)));
  return out;
}

/** Gem cluster: seven pointed hexagonal prisms rooted in a dark base stone. */
function crystal(slot: SlotMaker) {
  const crown = slot(1, undefined, false, GEM);
  const body = slot(0.8, undefined, false, GEM);
  const pavilion = slot(0.58, undefined, false, GEM);
  const stone = slot(0.36, undefined, false, STONE);
  const rand = random(7);
  stone.positions.push(
    ...lump(
      0,
      rand,
      0.16,
      matrix([0, -0.15, 0], [0, 0.4, 0], [0.44, 0.18, 0.42]),
      [[0, -1, 0, 0.9]],
    ),
  );
  // A tall centre prism and six thinner ones fanned out around it.
  for (const [x, z, rx, rz, radius, length, tip, twist] of [
    [0, 0, 0.04, -0.04, 0.19, 1.08, 0.36, 0],
    [0.09, 0.04, 0.14, -0.57, 0.13, 0.56, 0.19, 0.3],
    [-0.1, 0.05, 0.2, 0.58, 0.12, 0.5, 0.17, 0.5],
    [0.03, -0.11, -0.58, -0.1, 0.11, 0.44, 0.15, 0.2],
    [-0.04, 0.11, 0.62, 0.18, 0.095, 0.34, 0.12, 0.7],
    [0.08, 0.09, 0.5, -0.45, 0.075, 0.28, 0.1, 0.9],
    [-0.08, -0.08, -0.5, 0.5, 0.08, 0.3, 0.1, 0.4],
  ]) {
    put(
      [pavilion, pavilion, body, crown],
      lathe(
        [
          [0, -radius],
          [radius * 0.86, 0],
          [radius, length * 0.42],
          [radius, length],
          [0, length + tip],
        ],
        6,
        Math.PI / 2,
      ),
      matrix([x, -0.1, z], [rx, twist, rz]),
    );
  }
}

/**
 * A cut, radially jittered boulder with a lobe leaning on each side and two
 * chips at its foot, in three facet tones.
 */
function rock(slot: SlotMaker) {
  const tones = [slot(), slot(0.8), slot(0.62)];
  const rand = random(3);
  for (const [detail, jitter, p, r, s, cuts] of [
    [
      1,
      0.16,
      [0, 0.34, 0],
      [0, 0.5, 0],
      [0.62, 0.55, 0.56],
      [
        [0.3, 1, 0.2, 0.78],
        [-1, 0.3, 0.4, 0.82],
        [0.2, -1, 0, 0.95],
      ],
    ],
    [
      1,
      0.15,
      [0.56, 0.16, 0.12],
      [0.3, 1.7, 0],
      [0.36, 0.3, 0.38],
      [
        [0, 1, -0.3, 0.8],
        [0, -1, 0, 0.5],
      ],
    ],
    [0, 0.18, [-0.52, 0.12, -0.14], [0.4, 0.9, 0.3], [0.3, 0.27, 0.3], []],
    [0, 0.2, [-0.44, 0.02, 0.38], [0.5, 0.2, 0], [0.18, 0.13, 0.16], []],
    [0, 0.2, [0.82, 0.02, -0.2], [0.2, 0.7, 0.4], [0.14, 0.1, 0.12], []],
  ] as const)
    facets(
      tones,
      lump(detail, rand, jitter, matrix(p as Vec3, r as Vec3, s as Vec3), cuts),
      0.5,
      -0.3,
      0.22,
      rand,
    );
}

/** A root-flared forked trunk under six faceted canopy clumps. */
function tree(slot: SlotMaker) {
  const bark = slot(1, "#98775a", true);
  const leaves = [slot(), slot(0.76), slot(0.52)];
  tube(
    bark,
    [
      [0, 0, 0],
      [0.01, 0.3, 0],
      [0.03, 0.75, 0.01],
      [0.02, 1.25, 0],
    ],
    [0.28, 0.17, 0.145, 0.12],
    10,
    [0.5, 0.12],
  );
  for (const [end, middle] of [
    [
      [-0.5, 1.85, 0.1],
      [-0.2, 1.5, 0.05],
    ],
    [
      [0.45, 2, 0.08],
      [0.22, 1.6, 0.04],
    ],
    [
      [0, 2.3, -0.06],
      [0, 1.75, -0.04],
    ],
  ] as Vec3[][])
    tube(bark, [[0.02, 1.12, 0], middle, end], [0.1, 0.072, 0.045], 6);
  const rand = random(5);
  for (const [x, y, z, r] of [
    [0, 2.48, -0.02, 0.62],
    [-0.62, 1.8, 0.12, 0.52],
    [0.62, 1.98, 0.1, 0.48],
    [0.08, 2.05, -0.44, 0.5],
    [-0.16, 1.96, 0.42, 0.5],
    [-0.3, 2.5, 0.22, 0.44],
  ])
    facets(
      leaves,
      lump(
        1,
        rand,
        0.12,
        matrix([x, y, z], [0, rand() * TAU, 0], [r, r * 0.88, r]),
        [[0, -1, 0, 0.62]],
      ),
      0.4,
      -0.3,
    );
}

const PETAL = [
  [0, 0],
  [0.1, -0.12],
  [0.3, -0.27],
  [0.55, -0.32],
  [0.78, -0.27],
  [0.94, -0.15],
  [1, 0],
  [0.94, 0.15],
  [0.78, 0.27],
  [0.55, 0.32],
  [0.3, 0.27],
  [0.1, 0.12],
];
const LEAF = [
  [0, 0],
  [0.25, -0.2],
  [0.6, -0.22],
  [1, 0],
  [0.6, 0.22],
  [0.25, 0.2],
];

/** A curved stem, two leaves, two petal fans and a domed centre. */
function flower(slot: SlotMaker) {
  const stem = slot(1, "#779963", true);
  const leafTop = slot(1, "#91b878");
  const leafUnder = slot(0.66, "#91b878");
  const petalTop = slot();
  const innerTop = slot(0.84);
  const petalUnder = slot(0.6);
  const disc = slot(1, "#ffdf92");
  const discRim = slot(0.66, "#ffdf92");
  tube(
    stem,
    [
      [0, 0, 0],
      [0.025, 0.35, 0.01],
      [-0.005, 0.7, 0],
      [0, 1.1, 0],
    ],
    [0.045, 0.04, 0.034, 0.03],
    6,
  );
  blade(
    leafTop,
    leafUnder,
    LEAF,
    matrix([0.02, 0.3, 0.01], [0, 0.3, 0.5], [0.42, 0.42, 0.5]),
    0.18,
    -0.12,
  );
  blade(
    leafTop,
    leafUnder,
    LEAF,
    matrix([0, 0.52, 0], [0, 2.6, 0.6], [0.34, 0.34, 0.42]),
    0.18,
    -0.12,
  );
  // An outer fan of seven petals and an inner, more upright one of five.
  for (const [count, offset, radius, y, tilt, scale, cup, curl, top] of [
    [7, 0, 0.08, 1.1, 0.24, [0.5, 0.5, 0.6], 0.1, 0.1, petalTop],
    [5, 0.5, 0.06, 1.12, 0.5, [0.32, 0.36, 0.46], 0.12, 0.08, innerTop],
  ] as const)
    for (let i = 0; i < count; i++) {
      const yaw = ((i + offset) * TAU) / count;
      blade(
        top,
        petalUnder,
        PETAL,
        matrix(
          [Math.cos(yaw) * radius, y, -Math.sin(yaw) * radius],
          [0, yaw, tilt],
          scale as unknown as Vec3,
        ),
        cup,
        curl,
      );
    }
  const dome = lathe(
    [
      [0, -0.02],
      [0.16, -0.01],
      [0.19, 0.03],
      [0.17, 0.075],
      [0.1, 0.11],
      [0, 0.122],
    ],
    14,
  );
  // Underside and rim bands darker, the domed top light.
  put([discRim, discRim, discRim, disc, disc], dome, matrix([0, 1.12, 0]));
}

/** A stem with a skirt ring, a domed cap over pleated gills, raised spots. */
function mushroom(slot: SlotMaker) {
  const stem = slot(1, "#f6ebd3", true);
  const skirt = slot(0.9, "#f6ebd3");
  const gills = slot(0.72, "#f6ebd3");
  const cap = slot(1, undefined, true);
  const spots = slot(1, "#fff1de");
  put(
    stem,
    lathe(
      [
        [0, 0],
        [0.3, 0],
        [0.32, 0.05],
        [0.26, 0.2],
        [0.22, 0.5],
        [0.2, 0.9],
        [0.2, 1.25],
        [0.23, 1.5],
        [0, 1.56],
      ],
      14,
    ),
  );
  put(
    skirt,
    lathe(
      [
        [0.2, 1.12],
        [0.34, 1.04],
        [0.35, 1.08],
        [0.21, 1.2],
        [0.2, 1.12],
      ],
      14,
    ),
  );
  const profile = [
    [1.1, 1.44],
    [1.16, 1.47],
    [1.15, 1.56],
    [1.08, 1.7],
    [0.94, 1.86],
    [0.74, 1.99],
    [0.48, 2.09],
    [0.22, 2.14],
    [0, 2.15],
  ];
  put(cap, lathe(profile, 20));
  // Gills: a down-facing ring from the stem to the rim, every other
  // spoke lifted into a pleat.
  const gill = lathe(
    [
      [0.21, 1.56],
      [0.66, 1.5],
      [1.1, 1.44],
    ],
    36,
  );
  const pleat = gill.getAttribute("position");
  for (let i = 0; i < pleat.count; i++)
    if (Math.floor(i / 3) % 2)
      pleat.setY(i, pleat.getY(i) + [0, 0.05, 0.035][i % 3]);
  put(gills, gill);
  // Spots sit on the cap profile at (profile position, angle, radius).
  for (const [at, angle, radius] of [
    [7.4, 0.4, 0.13],
    [6.3, 1.3, 0.16],
    [6.1, 3.2, 0.15],
    [5.2, 0.2, 0.17],
    [5.4, 2.3, 0.14],
    [5.1, 4.4, 0.18],
    [6.5, 5.3, 0.13],
    [4.3, 1.2, 0.14],
    [4.2, 3.4, 0.15],
    [4.4, 5.6, 0.16],
    [3.4, 0.7, 0.12],
    [3.5, 4.9, 0.12],
  ]) {
    const k = Math.floor(at);
    const [r0, y0] = profile[k];
    const [r1, y1] = profile[k + 1];
    const f = at - k;
    const radial = v3(Math.sin(angle), 0, Math.cos(angle));
    const normal = radial
      .clone()
      .multiplyScalar(y1 - y0)
      .add(v3(0, r0 - r1, 0))
      .normalize();
    put(
      spots,
      lathe(
        [
          [radius * 1.06, -0.02],
          [radius, 0.028],
          [0, 0.028],
        ],
        7,
      ),
      new THREE.Matrix4().compose(
        radial.multiplyScalar(r0 + (r1 - r0) * f).setY(y0 + (y1 - y0) * f),
        new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), normal),
        v3(1, 1, 1),
      ),
    );
  }
}

/**
 * A bevelled slab: an inset cream cap (top exactly at 0.52) on a rounded
 * upper course, a dark groove, and a lower course that tapers underneath.
 */
function platform(slot: SlotMaker) {
  const cap = slot(1, "#fff2cf", true);
  const upper = slot(1, undefined, true);
  const groove = slot(0.66);
  const lower = slot(0.84, undefined, true);
  put(cap, roundedBox(0.9, 0.07, 0.9, 0.03), matrix([0, 0.485, 0]));
  put(upper, roundedBox(1, 0.21, 1, 0.045), matrix([0, 0.365, 0]));
  groove.positions.push(
    ...chamferBox([0.488, 0.03, 0.488], 0.012, (p) => p.setY(p.y + 0.25)),
  );
  const slab = roundedBox(0.985, 0.255, 0.985, 0.04);
  const position = slab.getAttribute("position");
  // The lower course narrows about 6% toward its base.
  for (let i = 0; i < position.count; i++) {
    const taper = 0.97 + 0.03 * (position.getY(i) / 0.1275);
    position.setX(i, position.getX(i) * taper);
    position.setZ(i, position.getZ(i) * taper);
  }
  put(lower, slab, matrix([0, 0.1025, 0]));
}

/** Nine voussoir stones and a gilded keystone on drum columns and plinths. */
function arch(slot: SlotMaker) {
  const plinth = slot(0.78, undefined, true);
  const shaft = slot();
  const impost = slot(0.78);
  const stones = [slot(), slot(0.86)];
  const keystone = slot(1, "#f8d88d", false, GOLD);
  for (const x of [-0.8, 0.8]) {
    put(plinth, roundedBox(0.65, 0.2, 0.65, 0.035), matrix([x, 0.1, 0]));
    for (const [y0, y1, r0, r1] of [
      [0.2, 0.99, 0.22, 0.205],
      [0.99, 1.76, 0.205, 0.19],
    ]) {
      const drum = lathe(
        [
          [0, y0],
          [r0 - 0.025, y0],
          [r0, y0 + 0.025],
          [r1, y1 - 0.025],
          [r1 - 0.025, y1],
          [0, y1],
        ],
        8,
        Math.PI / 8,
      );
      drum.translate(x, 0, 0);
      put(shaft, drum);
    }
    impost.positions.push(
      ...chamferBox([0.28, 0.07, 0.25], 0.025, (p) => p.add(v3(x, 1.83, 0))),
    );
  }
  const count = 9;
  for (let i = 0; i < count; i++) {
    const key = i === (count - 1) / 2;
    const span = Math.PI / count;
    const middle = Math.PI - (i + 0.5) * span;
    const inner = key ? 0.56 : 0.6;
    const outer = key ? 1.02 : 0.98;
    const radius = (inner + outer) / 2;
    const half = (span / 2 - 0.012) * radius;
    (key ? keystone : stones[i % 2]).positions.push(
      ...chamferBox(
        [half, (outer - inner) / 2, key ? 0.27 : 0.24],
        0.025,
        (p) => {
          const angle = middle - p.x / radius;
          const r = radius + p.y;
          return p.set(Math.cos(angle) * r, 1.9 + Math.sin(angle) * r, p.z);
        },
      ),
    );
  }
}

/** A stone-rimmed bank around a two-tone water inset. */
function pond(slot: SlotMaker) {
  const bank = slot(1, "#d3d7a8", true);
  const deep = slot(0.72, undefined, false, WATER);
  const shallow = slot(0.88, undefined, false, WATER);
  const rimTones = [
    slot(1, "#bdb8a6"),
    slot(0.76, "#bdb8a6"),
    slot(0.6, "#bdb8a6"),
  ];
  const oval = matrix([0, 0, 0], [0, 0, 0], [1.3, 1, 1]);
  put(
    bank,
    lathe(
      [
        [1, -0.0075],
        [1, 0.02],
        [0.95, 0.045],
        [0.86, 0.048],
        [0.8, 0.035],
      ],
      28,
    ),
    oval,
  );
  put(
    [shallow, deep],
    lathe(
      [
        [0.86, 0.04],
        [0.5, 0.04],
        [0, 0.04],
      ],
      28,
    ),
    oval,
  );
  const rand = random(13);
  const count = 13;
  for (let i = 0; i < count; i++) {
    const angle = ((i + rand() * 0.5) / count) * TAU;
    const size = 0.1 + rand() * 0.05;
    facets(
      rimTones,
      lump(
        0,
        rand,
        0.2,
        matrix(
          [Math.cos(angle) * 1.17, 0.042, Math.sin(angle) * 0.9],
          [0, rand() * TAU, 0],
          [size, 0.045 + rand() * 0.008, size * 0.85],
        ),
      ),
      0.5,
      -0.3,
    );
  }
}

/** Old (pre-kit) refined bounds, which every kit build fills exactly. */
const BUILDERS = new Map<
  string,
  [build: (slot: SlotMaker) => void, bounds: Bounds]
>(
  Object.entries({
    crystal: [
      crystal,
      [
        [-0.4225, -0.3125, -0.4225],
        [0.4225, 1.3125, 0.4225],
      ],
    ],
    rock: [
      rock,
      [
        [-0.7, -0.2, -0.6],
        [0.9, 0.9, 0.6],
      ],
    ],
    tree: [
      tree,
      [
        [-1.15, 0, -0.9],
        [1.1, 3.05, 0.9],
      ],
    ],
    flower: [
      flower,
      [
        [-0.53029066, 0, -0.55247837],
        [0.56, 1.25, 0.55247837],
      ],
    ],
    mushroom: [
      mushroom,
      [
        [-1.15, 0, -1.15],
        [1.15, 2.15, 1.15],
      ],
    ],
    platform: [
      platform,
      [
        [-0.5, -0.025, -0.5],
        [0.5, 0.52, 0.5],
      ],
    ],
    arch: [
      arch,
      [
        [-1.125, 0, -0.325],
        [1.125, 2.91, 0.325],
      ],
    ],
    pond: [
      pond,
      [
        [-1.3, -0.0075, -1],
        [1.3, 0.0925, 1],
      ],
    ],
  }),
);

/** Design-space bounds of a build before it is fitted (for tests). */
export function proceduralKitDesignBounds(kind: string): Bounds | undefined {
  return designs.get(kind);
}
const designs = new Map<string, Bounds>();

/**
 * Builds a kind once: runs its builder, then fits the result exactly into
 * the kind's old bounds (so navigation and collision never change) and
 * gives faceted slots one normal per face.
 */
function build(kind: string): readonly ProceduralKitPiece[] | undefined {
  const entry = BUILDERS.get(kind);
  if (!entry) return undefined;
  const [builder, [targetMin, targetMax]] = entry;
  const slots: Slot[] = [];
  builder((shade = 1, color, smooth = false, surface) => {
    const slot = { color, shade, surface, smooth, positions: [], normals: [] };
    slots.push(slot);
    return slot;
  });
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const { positions } of slots)
    for (let i = 0; i < positions.length; i++) {
      const axis = i % 3;
      min[axis] = Math.min(min[axis], positions[i]);
      max[axis] = Math.max(max[axis], positions[i]);
    }
  designs.set(kind, [min, max]);
  const factor = min.map(
    (low, axis) => (targetMax[axis] - targetMin[axis]) / (max[axis] - low),
  );
  const fit = (value: number, axis: number) =>
    value === max[axis]
      ? targetMax[axis]
      : targetMin[axis] + (value - min[axis]) * factor[axis];
  const a = v3();
  const b = v3();
  const c = v3();
  const face = (values: ArrayLike<number>, i: number) => {
    a.fromArray(values, i);
    b.fromArray(values, i + 3).sub(a);
    return b.cross(c.fromArray(values, i + 6).sub(a));
  };
  return slots.map(({ positions, normals, smooth, ...slot }, index) => {
    // Lathe poles leave zero-area triangles; they draw nothing.
    const kept: number[] = [];
    for (let i = 0; i < positions.length; i += 9)
      if (face(positions, i).lengthSq() > 1e-18) kept.push(i);
    const position = new Float32Array(kept.length * 9);
    const normal = new Float32Array(position.length);
    kept.forEach((from, triangle) => {
      const to = triangle * 9;
      for (let k = 0; k < 9; k++)
        position[to + k] = fit(positions[from + k], k % 3);
      for (let k = 0; k < 9; k += 3)
        (smooth
          ? // Normals of a scaled surface scale by the inverse factors.
            a.set(
              normals[from + k] / factor[0],
              normals[from + k + 1] / factor[1],
              normals[from + k + 2] / factor[2],
            )
          : face(position, to)
        )
          .normalize()
          .toArray(normal, to + k);
    });
    return {
      key: `kit1:${kind}:${index}`,
      color: slot.color,
      shade: slot.shade,
      surface: slot.surface,
      create() {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute(
          "position",
          new THREE.BufferAttribute(position.slice(), 3),
        );
        geometry.setAttribute(
          "normal",
          new THREE.BufferAttribute(normal.slice(), 3),
        );
        return geometry;
      },
    };
  });
}

const built = new Map<string, readonly ProceduralKitPiece[] | undefined>();

/**
 * The designed pieces of a refined built-in kind, built once per kind and
 * shared, or undefined for kinds the kit does not draw (or when disabled).
 */
export function proceduralKitPieces(
  kind: string | undefined,
): readonly ProceduralKitPiece[] | undefined {
  if (!PROCEDURAL_KIT_ENABLED || !kind || !BUILDERS.has(kind)) return undefined;
  if (!built.has(kind)) built.set(kind, build(kind));
  return built.get(kind);
}
