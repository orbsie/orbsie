import {
  BROWSER_MESH_EPSILON,
  formatMeshCount,
  invalidBrowserMesh,
  MAX_BROWSER_MESH_TRIANGLES,
  MAX_BROWSER_MESH_VERTICES,
  validateBrowserMesh,
} from "./browser-mesh-validation";
import {
  polygonProfileIssue,
  triangulatePolygonProfile,
} from "./browser-polygon-profile";

export const MAX_BROWSER_SWEEP_PATH_POINTS = 63;
export const MAX_BROWSER_SWEEP_POLYGON_POINTS = 24;
export const MAX_BROWSER_SWEEP_ROLL_DEGREES = 360;

type Vec3 = readonly [number, number, number];
type MutableVec3 = [number, number, number];
type Triangle = [number, number, number];
type Profile = readonly [number, number];

export interface BrowserSweepOptions {
  /** Positive width axis before projection onto the plane of the initial ring. */
  readonly widthDirection?: Vec3;
  /** Right-handed roll from the transported axes, one angle per path knot. */
  readonly rollDegrees?: readonly number[];
  readonly interpolation?: {
    readonly kind: "catmull-rom";
    readonly samplesPerSpan: number;
  };
  readonly section?:
    | { readonly kind: "ellipse"; readonly segments: number }
    | {
        readonly kind: "rounded-rectangle";
        readonly cornerFraction: number;
        readonly segmentsPerCorner: number;
      }
    | { readonly kind: "polygon"; readonly points: readonly Profile[] };
}

export interface BrowserSweepMesh {
  readonly vertices: Float32Array;
  readonly triangles: Uint32Array;
}

const invalid: (reason: string, detail: string) => never =
  invalidBrowserMesh;

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function subtract(a: Vec3, b: Vec3): MutableVec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): MutableVec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function length(value: Vec3): number {
  return Math.sqrt(dot(value, value));
}

function normalize(value: Vec3): MutableVec3 {
  const magnitude = length(value);
  if (!Number.isFinite(magnitude) || magnitude <= BROWSER_MESH_EPSILON)
    invalid("degenerate-direction", "a sweep direction has zero length");
  return [value[0] / magnitude, value[1] / magnitude, value[2] / magnitude];
}

function addScaled(a: Vec3, b: Vec3, scale: number): MutableVec3 {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
}

function interpolatePoint(a: Vec3, b: Vec3, fraction: number): MutableVec3 {
  return addScaled(a, subtract(b, a), fraction);
}

function sampleSweep(
  knots: readonly Vec3[],
  knotProfiles: readonly Profile[],
  samplesPerSpan: number,
  knotRolls: readonly number[] | undefined,
) {
  const path: Vec3[] = [];
  const profiles: Profile[] = [];
  const rolls: number[] | undefined = knotRolls && [];
  for (let span = 0; span < knots.length - 1; span += 1) {
    const p1 = knots[span];
    const p2 = knots[span + 1];
    const p0 = knots[span - 1] ?? interpolatePoint(p1, p2, -1);
    const p3 = knots[span + 2] ?? interpolatePoint(p2, p1, -1);
    // Centripetal knot intervals are the square roots of the chord lengths.
    const t0 = -Math.sqrt(length(subtract(p1, p0)));
    const t2 = Math.sqrt(length(subtract(p2, p1)));
    const t3 = t2 + Math.sqrt(length(subtract(p3, p2)));
    path.push(p1);
    const [width, depth] = knotProfiles[span];
    const [nextWidth, nextDepth] = knotProfiles[span + 1];
    const roll = knotRolls?.[span] ?? 0;
    const nextRoll = knotRolls?.[span + 1] ?? 0;
    profiles.push(knotProfiles[span]);
    rolls?.push(roll);
    for (let sample = 1; sample < samplesPerSpan; sample += 1) {
      const fraction = sample / samplesPerSpan;
      const t = fraction * t2;
      const a1 = interpolatePoint(p0, p1, (t - t0) / -t0);
      const a2 = interpolatePoint(p1, p2, fraction);
      const a3 = interpolatePoint(p2, p3, (t - t2) / (t3 - t2));
      const b1 = interpolatePoint(a1, a2, (t - t0) / (t2 - t0));
      const b2 = interpolatePoint(a2, a3, t / t3);
      const [x, y, z] = interpolatePoint(b1, b2, fraction);
      path.push([Math.fround(x), Math.fround(y), Math.fround(z)]);
      profiles.push([
        width + fraction * (nextWidth - width),
        depth + fraction * (nextDepth - depth),
      ]);
      rolls?.push(roll + fraction * (nextRoll - roll));
    }
  }
  path.push(knots[knots.length - 1]);
  profiles.push(knotProfiles[knotProfiles.length - 1]);
  rolls?.push(knotRolls?.at(-1) ?? 0);
  return { path, profiles, rolls };
}

function validatePathPoints(path: readonly Vec3[]): void {
  const pointKeys = new Set<string>();
  for (const [index, point] of path.entries()) {
    if (point.some((value) => !Number.isFinite(value) || Math.abs(value) > 100))
      invalid("coordinate-range", `path point ${index} lies outside ±100 m`);
    const key = point.join(",");
    if (pointKeys.has(key))
      invalid("duplicate-point", `path point ${index} repeats an earlier point`);
    pointKeys.add(key);
  }
}

function getSegmentTangents(path: readonly Vec3[]): MutableVec3[] {
  const segmentTangents: MutableVec3[] = [];
  for (let index = 0; index < path.length - 1; index += 1)
    segmentTangents.push(normalize(subtract(path[index + 1], path[index])));
  for (let index = 0; index < segmentTangents.length - 1; index += 1)
    if (dot(segmentTangents[index], segmentTangents[index + 1]) <= -1 + 1e-5)
      invalid("path-reversal", `path reverses at point ${index + 1}`);
  return segmentTangents;
}

function rotateAroundAxis(
  value: Vec3,
  axis: Vec3,
  sin: number,
  cos: number,
): MutableVec3 {
  const axisCross = cross(axis, value);
  const axisDot = dot(axis, value);
  return [
    value[0] * cos + axisCross[0] * sin + axis[0] * axisDot * (1 - cos),
    value[1] * cos + axisCross[1] * sin + axis[1] * axisDot * (1 - cos),
    value[2] * cos + axisCross[2] * sin + axis[2] * axisDot * (1 - cos),
  ];
}

function chooseInitialNormal(
  tangent: Vec3,
  widthDirection?: Vec3,
): MutableVec3 {
  if (widthDirection)
    return normalize(
      addScaled(widthDirection, tangent, -dot(widthDirection, tangent)),
    );
  const axes: Vec3[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  axes.sort(
    (first, second) =>
      Math.abs(dot(first, tangent)) - Math.abs(dot(second, tangent)),
  );
  const projection = tangent.map(
    (value) => value * dot(axes[0], tangent),
  ) as MutableVec3;
  return normalize(subtract(axes[0], projection));
}

function signedVolume(
  vertices: Float32Array,
  triangles: readonly Triangle[],
): number {
  let result = 0;
  for (const [aIndex, bIndex, cIndex] of triangles) {
    const a: Vec3 = [
      vertices[aIndex * 3],
      vertices[aIndex * 3 + 1],
      vertices[aIndex * 3 + 2],
    ];
    const b: Vec3 = [
      vertices[bIndex * 3],
      vertices[bIndex * 3 + 1],
      vertices[bIndex * 3 + 2],
    ];
    const c: Vec3 = [
      vertices[cIndex * 3],
      vertices[cIndex * 3 + 1],
      vertices[cIndex * 3 + 2],
    ];
    result += dot(a, cross(b, c)) / 6;
  }
  return result;
}

function reverseWinding(triangles: Triangle[]): void {
  for (const triangle of triangles)
    [triangle[1], triangle[2]] = [triangle[2], triangle[1]];
}

type SweepSection = BrowserSweepOptions["section"];

const RECTANGLE_CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const;

const SECTION_AXES = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;

function sectionArcPoint(
  quadrant: number,
  step: number,
  steps: number,
): Profile {
  const start = SECTION_AXES[quadrant];
  const end = SECTION_AXES[(quadrant + 1) % SECTION_AXES.length];
  if (step === 0) return start;
  if (step === steps) return end;
  const angle = (Math.PI * step) / (2 * steps);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [start[0] * cos + end[0] * sin, start[1] * cos + end[1] * sin];
}

function sectionPerimeter(section: SweepSection): readonly Profile[] {
  if (!section) return RECTANGLE_CORNERS;
  if (section.kind === "polygon") return section.points;
  if (section.kind === "ellipse") {
    const steps = section.segments / 4;
    return Array.from({ length: section.segments }, (_, index) =>
      sectionArcPoint(Math.floor(index / steps), index % steps, steps),
    );
  }
  const { cornerFraction, segmentsPerCorner } = section;
  const centerScale = 1 - cornerFraction;
  const perimeter: Profile[] = [];
  RECTANGLE_CORNERS.forEach(([x, y], corner) => {
    for (let step = 0; step <= segmentsPerCorner; step += 1) {
      const [dx, dy] = sectionArcPoint(
        (corner + 2) % 4,
        step,
        segmentsPerCorner,
      );
      perimeter.push([
        x * centerScale + dx * cornerFraction,
        y * centerScale + dy * cornerFraction,
      ]);
    }
  });
  return perimeter;
}

export function browserSweepPolygonIssue(points: unknown): string | undefined {
  if (
    !Array.isArray(points) ||
    points.length < 3 ||
    points.length > MAX_BROWSER_SWEEP_POLYGON_POINTS
  )
    return `Sweep polygon must contain 3–${MAX_BROWSER_SWEEP_POLYGON_POINTS} points.`;
  for (const point of points) {
    if (
      !Array.isArray(point) ||
      point.length !== 2 ||
      !Number.isFinite(point[0]) ||
      !Number.isFinite(point[1]) ||
      Math.abs(point[0]) > 1 ||
      Math.abs(point[1]) > 1
    )
      return "Sweep polygon points must be finite [width, depth] pairs within [-1, 1].";
  }
  return polygonProfileIssue(points, "Sweep polygon");
}

function validateOptions(
  options: BrowserSweepOptions,
  knotCount: number,
): void {
  if (!options || typeof options !== "object" || Array.isArray(options))
    invalid("sweep-options", "sweep options must be an object");
  const { interpolation, rollDegrees, section } = options;
  if (rollDegrees !== undefined) {
    if (!Array.isArray(rollDegrees) || rollDegrees.length !== knotCount)
      invalid("sweep-roll", `rollDegrees needs ${knotCount} angles`);
    for (const roll of rollDegrees)
      if (
        !Number.isFinite(roll) ||
        Math.abs(roll) > MAX_BROWSER_SWEEP_ROLL_DEGREES
      )
        invalid(
          "sweep-roll",
          `roll angles must be within ±${MAX_BROWSER_SWEEP_ROLL_DEGREES} degrees`,
        );
  }
  if (
    interpolation !== undefined &&
    (interpolation?.kind !== "catmull-rom" ||
      !Number.isInteger(interpolation.samplesPerSpan) ||
      interpolation.samplesPerSpan < 2 ||
      interpolation.samplesPerSpan > 8)
  )
    invalid("sweep-interpolation", "use catmull-rom with 2–8 samplesPerSpan");
  if (section === undefined) return;
  switch (section?.kind) {
    case "ellipse":
      if (
        !Number.isInteger(section.segments) ||
        section.segments < 8 ||
        section.segments > 32 ||
        section.segments % 4 !== 0
      )
        invalid("sweep-section", "ellipse segments must be 8–32 in steps of 4");
      break;
    case "rounded-rectangle":
      if (
        !Number.isInteger(section.segmentsPerCorner) ||
        section.segmentsPerCorner < 1 ||
        section.segmentsPerCorner > 6 ||
        !Number.isFinite(section.cornerFraction) ||
        section.cornerFraction < 0.05 ||
        section.cornerFraction > 0.95
      )
        invalid(
          "sweep-section",
          "rounded-rectangle needs cornerFraction 0.05–0.95 and 1–6 segmentsPerCorner",
        );
      break;
    case "polygon": {
      const issue = browserSweepPolygonIssue(section.points);
      if (issue) invalid("sweep-section", issue);
      break;
    }
    default:
      invalid("sweep-section", "unknown section kind");
  }
}

function normalizeWidthDirection(
  direction: Vec3 | undefined,
): Vec3 | undefined {
  if (direction === undefined) return;
  if (
    !Array.isArray(direction) ||
    direction.length !== 3 ||
    direction.some((value) => !Number.isFinite(value) || Math.abs(value) > 100)
  )
    invalid("sweep-width-direction", "widthDirection must be a finite [x,y,z]");
  return normalize(direction);
}

export function browserSweepRingCount(
  pathPoints: number,
  { interpolation }: BrowserSweepOptions = {},
): number {
  return interpolation
    ? (pathPoints - 1) * interpolation.samplesPerSpan + 1
    : pathPoints;
}

export function browserSweepMeshCounts(
  pathPoints: number,
  options: BrowserSweepOptions = {},
) {
  const rings = browserSweepRingCount(pathPoints, options);
  let ringVertices = 4;
  switch (options.section?.kind) {
    case "ellipse":
      ringVertices = options.section.segments;
      break;
    case "rounded-rectangle":
      ringVertices = 4 * (options.section.segmentsPerCorner + 1);
      break;
    case "polygon":
      ringVertices = options.section.points.length;
      break;
  }
  return {
    vertices: rings * ringVertices,
    triangles: 2 * rings * ringVertices - 4,
  };
}

/** Build a closed sweep with full width and depth dimensions at each path knot. */
export function validateBrowserSweep(
  pathInput: readonly Vec3[],
  profilesInput: readonly Profile[],
  options: BrowserSweepOptions = {},
): BrowserSweepMesh {
  if (
    pathInput.length < 2 ||
    pathInput.length > MAX_BROWSER_SWEEP_PATH_POINTS ||
    profilesInput.length !== pathInput.length
  )
    invalid(
      "sweep-path",
      `needs 2–${MAX_BROWSER_SWEEP_PATH_POINTS} path points and one profile per point`,
    );
  validateOptions(options, pathInput.length);
  const widthDirection = normalizeWidthDirection(options.widthDirection);
  const rings = browserSweepRingCount(pathInput.length, options);
  const counts = browserSweepMeshCounts(pathInput.length, options);
  if (
    rings > MAX_BROWSER_SWEEP_PATH_POINTS ||
    counts.vertices > MAX_BROWSER_MESH_VERTICES ||
    counts.triangles > MAX_BROWSER_MESH_TRIANGLES
  )
    invalid(
      "sweep-size",
      `${rings} rings, ${formatMeshCount(counts.vertices)} vertices and ${formatMeshCount(counts.triangles)} triangles exceed ${MAX_BROWSER_SWEEP_PATH_POINTS} rings, ${formatMeshCount(MAX_BROWSER_MESH_VERTICES)} vertices or ${formatMeshCount(MAX_BROWSER_MESH_TRIANGLES)} triangles`,
    );

  const knots = pathInput.map((source, index): Vec3 => {
    if (!Array.isArray(source) || source.length !== 3)
      invalid("path-point", `path point ${index} is not [x,y,z]`);
    return [
      Math.fround(source[0]),
      Math.fround(source[1]),
      Math.fround(source[2]),
    ];
  });
  validatePathPoints(knots);
  const knotProfiles = profilesInput.map((profile, index): Profile => {
    if (
      !Array.isArray(profile) ||
      profile.length !== 2 ||
      profile.some(
        (value) =>
          !Number.isFinite(value) ||
          value <= BROWSER_MESH_EPSILON ||
          value > 100,
      )
    )
      invalid(
        "sweep-profile",
        `profile ${index} needs a positive [width,depth] up to 100 m`,
      );
    return [Math.fround(profile[0]), Math.fround(profile[1])];
  });

  const { interpolation, rollDegrees, section } = options;
  const knotTangents = getSegmentTangents(knots);
  const { path, profiles, rolls } = interpolation
    ? sampleSweep(
        knots,
        knotProfiles,
        interpolation.samplesPerSpan,
        rollDegrees,
      )
    : { path: knots, profiles: knotProfiles, rolls: rollDegrees };
  if (interpolation) validatePathPoints(path);
  const segmentTangents = interpolation
    ? getSegmentTangents(path)
    : knotTangents;
  const tangents: MutableVec3[] = path.map((_, index) => {
    if (index === 0) return [...segmentTangents[0]];
    if (index === path.length - 1) return [...segmentTangents.at(-1)!];
    return normalize(
      addScaled(segmentTangents[index - 1], segmentTangents[index], 1),
    );
  });
  const normals: MutableVec3[] = [
    chooseInitialNormal(tangents[0], widthDirection),
  ];
  const binormals: MutableVec3[] = [normalize(cross(tangents[0], normals[0]))];
  for (let index = 1; index < path.length; index += 1) {
    const previousTangent = tangents[index - 1];
    const tangent = tangents[index];
    const axis = cross(previousTangent, tangent);
    const sin = length(axis);
    const cos = Math.max(-1, Math.min(1, dot(previousTangent, tangent)));
    if (sin <= BROWSER_MESH_EPSILON) {
      if (cos < 0) invalid("path-reversal", `path reverses at ring ${index}`);
      normals.push([...normals[index - 1]]);
    } else {
      const transported = rotateAroundAxis(
        normals[index - 1],
        normalize(axis),
        sin,
        cos,
      );
      const projected = subtract(
        transported,
        tangent.map(
          (value) => value * dot(transported, tangent),
        ) as MutableVec3,
      );
      normals.push(normalize(projected));
    }
    binormals.push(normalize(cross(tangent, normals[index])));
  }

  const vertices = new Float32Array(counts.vertices * 3);
  const triangles: Triangle[] = [];
  const perimeter = sectionPerimeter(section);
  // Concave rings need interior diagonals. Preset sections keep their fan
  // indices, and the same cap indices apply at both scaled polygon endpoints.
  const cap =
    section?.kind === "polygon"
      ? triangulatePolygonProfile(perimeter)
      : Array.from({ length: perimeter.length - 2 }, (_, index): Triangle => [
          0,
          index + 1,
          index + 2,
        ]);
  if (!cap) invalid("sweep-section", "the section polygon cannot be capped");
  const ringIndex = (pathIndex: number, index: number) =>
    pathIndex * perimeter.length + index;
  for (let pathIndex = 0; pathIndex < path.length; pathIndex += 1) {
    const [width, depth] = profiles[pathIndex];
    let normal = normals[pathIndex];
    let binormal = binormals[pathIndex];
    // Keep the transported frame independent of roll so each angle is absolute.
    const roll = (rolls?.[pathIndex] ?? 0) % 360;
    if (roll !== 0) {
      const angle = (roll * Math.PI) / 180;
      const sin = Math.sin(angle);
      const cos = Math.cos(angle);
      const [nx, ny, nz] = normal;
      const [bx, by, bz] = binormal;
      normal = [nx * cos + bx * sin, ny * cos + by * sin, nz * cos + bz * sin];
      binormal = [
        bx * cos - nx * sin,
        by * cos - ny * sin,
        bz * cos - nz * sin,
      ];
    }
    for (let index = 0; index < perimeter.length; index += 1) {
      const [normalScale, binormalScale] = perimeter[index];
      const point = addScaled(
        addScaled(path[pathIndex], normal, (normalScale * width) / 2),
        binormal,
        (binormalScale * depth) / 2,
      );
      if (
        point.some((value) => !Number.isFinite(value) || Math.abs(value) > 100)
      )
        invalid(
          "coordinate-range",
          `ring ${pathIndex} extends beyond ±100 m`,
        );
      vertices.set(point.map(Math.fround), ringIndex(pathIndex, index) * 3);
    }
  }

  for (let pathIndex = 0; pathIndex < path.length - 1; pathIndex += 1) {
    for (let index = 0; index < perimeter.length; index += 1) {
      const next = (index + 1) % perimeter.length;
      const a = ringIndex(pathIndex, index);
      const b = ringIndex(pathIndex, next);
      const c = ringIndex(pathIndex + 1, next);
      const d = ringIndex(pathIndex + 1, index);
      triangles.push([a, b, c], [a, c, d]);
    }
  }
  for (const [a, b, c] of cap) triangles.push([a, c, b]);
  const lastRing = path.length - 1;
  for (const [a, b, c] of cap)
    triangles.push([
      ringIndex(lastRing, a),
      ringIndex(lastRing, b),
      ringIndex(lastRing, c),
    ]);

  if (signedVolume(vertices, triangles) < 0) reverseWinding(triangles);
  const validated = validateBrowserMesh(
    Array.from(
      { length: counts.vertices },
      (_, index) =>
        [
          vertices[index * 3],
          vertices[index * 3 + 1],
          vertices[index * 3 + 2],
        ] as [number, number, number],
    ),
    triangles,
  );
  return { vertices: validated.vertices, triangles: validated.triangles };
}
