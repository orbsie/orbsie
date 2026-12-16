import type { BrowserModelRecipe } from "../browser-modeling";
import {
  evaluateBrowserModelRecipe,
  type BrowserModelKernel,
  type BrowserModelKernelBounds,
  type BrowserModelKernelManifold,
  type BrowserModelKernelMesh,
  type BrowserModelMeshBounds,
  type BrowserModelVec3,
} from "../browser-modeling-kernel";

// A vertex-only stand-in for Manifold. Running the real recipe evaluator on
// it reproduces every transform, array, mirror and instance exactly, so the
// server can measure a recipe's bounding box (and validate its mesh leaves)
// without loading WASM. Primitive vertices follow Manifold's constructions.

let nextOriginal = 1;

function exactCos(degrees: number) {
  const turn = ((degrees % 360) + 360) % 360;
  if (turn === 0) return 1;
  if (turn === 90 || turn === 270) return 0;
  if (turn === 180) return -1;
  return Math.cos((degrees * Math.PI) / 180);
}

function exactSin(degrees: number) {
  const turn = ((degrees % 360) + 360) % 360;
  if (turn === 0 || turn === 180) return 0;
  if (turn === 90) return 1;
  if (turn === 270) return -1;
  return Math.sin((degrees * Math.PI) / 180);
}

class PointSolid implements BrowserModelKernelManifold {
  constructor(
    readonly points: Float64Array,
    readonly triangleCount: number,
    readonly original = 0,
  ) {}

  private map(change: (x: number, y: number, z: number) => BrowserModelVec3) {
    const next = new Float64Array(this.points.length);
    for (let index = 0; index < this.points.length; index += 3) {
      const [x, y, z] = change(
        this.points[index],
        this.points[index + 1],
        this.points[index + 2],
      );
      next[index] = x;
      next[index + 1] = y;
      next[index + 2] = z;
    }
    return new PointSolid(next, this.triangleCount, this.original);
  }

  add(other: BrowserModelKernelManifold) {
    return concat([this, other as PointSolid]);
  }
  subtract() {
    return new PointSolid(this.points, this.triangleCount, this.original);
  }
  intersect() {
    return new PointSolid(this.points, this.triangleCount, this.original);
  }
  scale([sx, sy, sz]: BrowserModelVec3) {
    return this.map((x, y, z) => [x * sx, y * sy, z * sz]);
  }
  rotate([ax, ay, az]: BrowserModelVec3) {
    // Manifold applies X, then Y, then Z.
    let solid: PointSolid = this;
    if (ax) {
      const c = exactCos(ax);
      const s = exactSin(ax);
      solid = solid.map((x, y, z) => [x, c * y - s * z, s * y + c * z]);
    }
    if (ay) {
      const c = exactCos(ay);
      const s = exactSin(ay);
      solid = solid.map((x, y, z) => [c * x + s * z, y, -s * x + c * z]);
    }
    if (az) {
      const c = exactCos(az);
      const s = exactSin(az);
      solid = solid.map((x, y, z) => [c * x - s * y, s * x + c * y, z]);
    }
    return solid;
  }
  translate([tx, ty, tz]: BrowserModelVec3) {
    return this.map((x, y, z) => [x + tx, y + ty, z + tz]);
  }
  mirror([nx, ny, nz]: BrowserModelVec3) {
    const length = Math.hypot(nx, ny, nz);
    const [ux, uy, uz] = [nx / length, ny / length, nz / length];
    return this.map((x, y, z) => {
      const twice = 2 * (x * ux + y * uy + z * uz);
      return [x - twice * ux, y - twice * uy, z - twice * uz];
    });
  }
  minGap() {
    // Treat every overlapping-bounds pair as touching: union keeps the same
    // vertex extremes as a separated compose.
    return 0;
  }
  numVert() {
    return this.points.length / 3;
  }
  numTri() {
    return this.triangleCount;
  }
  volume() {
    return 1;
  }
  status() {
    return "NoError";
  }
  boundingBox(): BrowserModelKernelBounds {
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let index = 0; index < this.points.length; index += 3)
      for (let axis = 0; axis < 3; axis += 1) {
        const value = this.points[index + axis];
        if (value < min[axis]) min[axis] = value;
        if (value > max[axis]) max[axis] = value;
      }
    return { min, max };
  }
  getMesh(): BrowserModelKernelMesh {
    const triVerts = new Uint32Array(this.triangleCount * 3);
    return {
      numProp: 3,
      vertProperties: Float32Array.from(this.points),
      triVerts,
      runIndex: Uint32Array.from([0, triVerts.length]),
      runOriginalID: Uint32Array.from([this.original]),
    };
  }
  asOriginal() {
    return new PointSolid(this.points, this.triangleCount, nextOriginal++);
  }
  originalID() {
    return this.original;
  }
  delete() {}
}

function concat(solids: readonly PointSolid[]) {
  let length = 0;
  let triangles = 0;
  for (const solid of solids) {
    length += solid.points.length;
    triangles += solid.triangleCount;
  }
  const points = new Float64Array(length);
  let offset = 0;
  for (const solid of solids) {
    points.set(solid.points, offset);
    offset += solid.points.length;
  }
  return new PointSolid(points, triangles);
}

function circle(radius: number, segments: number): [number, number][] {
  return Array.from({ length: segments }, (_, index) => {
    const degrees = (360 * index) / segments;
    return [radius * exactCos(degrees), radius * exactSin(degrees)];
  });
}

const pointKernel: BrowserModelKernel = {
  cube([x, y, z], center) {
    const points: number[] = [];
    for (const px of [0, x])
      for (const py of [0, y])
        for (const pz of [0, z])
          points.push(
            center ? px - x / 2 : px,
            center ? py - y / 2 : py,
            center ? pz - z / 2 : pz,
          );
    return new PointSolid(Float64Array.from(points), 12);
  },
  sphere(radius, segments) {
    // Conservative sampling of the true sphere; generators use mesh spheres.
    const points: number[] = [];
    const rings = Math.max(8, segments);
    for (let ring = 0; ring <= rings; ring += 1) {
      const polar = (180 * ring) / rings;
      for (let step = 0; step < rings * 2; step += 1) {
        const azimuth = (180 * step) / rings;
        points.push(
          radius * exactSin(polar) * exactCos(azimuth),
          radius * exactCos(polar),
          radius * exactSin(polar) * exactSin(azimuth),
        );
      }
    }
    return new PointSolid(Float64Array.from(points), segments * segments * 2);
  },
  cylinder(depth, radiusLow, radiusHigh, segments, center) {
    const points: number[] = [];
    const base = center ? -depth / 2 : 0;
    for (const [x, y] of circle(radiusLow, segments)) points.push(x, y, base);
    for (const [x, y] of circle(radiusHigh, segments))
      points.push(x, y, base + depth);
    return new PointSolid(Float64Array.from(points), segments * 4);
  },
  extrude(profile, depth) {
    const points: number[] = [];
    for (const [x, y] of profile) points.push(x, y, 0, x, y, depth);
    return new PointSolid(Float64Array.from(points), profile.length * 4);
  },
  revolve(profile, segments, degrees) {
    const points: number[] = [];
    const full = degrees >= 360;
    const steps = full
      ? segments
      : Math.max(1, Math.ceil((segments * degrees) / 360));
    for (const [radius, height] of profile) {
      if (radius === 0) {
        points.push(0, 0, height);
        continue;
      }
      for (let step = 0; step <= (full ? steps - 1 : steps); step += 1) {
        const angle = full ? (360 * step) / segments : (degrees * step) / steps;
        points.push(radius * exactCos(angle), radius * exactSin(angle), height);
      }
    }
    return new PointSolid(
      Float64Array.from(points),
      profile.length * segments * 2,
    );
  },
  compose: (solids) => concat(solids as PointSolid[]),
  union: (solids) => concat(solids as PointSolid[]),
  mesh(vertices, triangles) {
    return new PointSolid(Float64Array.from(vertices), triangles.length / 3);
  },
};

export interface DetailRecipeMeasure {
  readonly bounds: BrowserModelMeshBounds;
  /** Upper estimate of output triangles before boolean unions trim them. */
  readonly triangles: number;
}

/**
 * Validate a recipe graph and its mesh leaves in JavaScript and return its
 * exact vertex bounding box. Throws the evaluator's own geometry errors.
 */
export function measureDetailRecipe(
  recipe: BrowserModelRecipe,
): DetailRecipeMeasure {
  const evaluation = evaluateBrowserModelRecipe(recipe, pointKernel);
  return {
    bounds: evaluation.bounds,
    triangles: evaluation.statistics.triangles,
  };
}
