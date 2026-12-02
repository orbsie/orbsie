import { BufferAttribute, type BufferGeometry } from "three";
import {
  BROWSER_MATERIAL_NAME_PREFIX,
  GENERATED_SURFACE_ATTRIBUTE,
  generatedMaterialSpans,
  type GeneratedMaterialSpan,
} from "./generated-materials";
import type { SurfaceAssignment, SurfaceProjection } from "./surface-materials";

const planarAxes = { xy: [0, 1], xz: [0, 2], yz: [1, 2] } as const;

type SpanProjection = {
  readonly start: number;
  readonly count: number;
  readonly repeatMeters: number;
  readonly projection?: SurfaceProjection;
};

export type SurfaceMaterialSpan = GeneratedMaterialSpan & {
  readonly surface?: SurfaceAssignment;
};

/** Resolve a catalog override or authored appearance for each decoded span. */
export function resolveSurfaceMaterialSpans(
  geometry: BufferGeometry,
  slots: readonly { slot: string; surface: SurfaceAssignment }[] | undefined,
  fallback: SurfaceAssignment | undefined,
): readonly SurfaceMaterialSpan[] | undefined {
  if (!slots?.length) return;
  const spans = generatedMaterialSpans(geometry);
  if (!spans) return;
  const assignments = new Map(
    slots.map(({ slot, surface }) => [
      BROWSER_MATERIAL_NAME_PREFIX + slot,
      surface,
    ]),
  );
  if (!spans.some(({ name }) => name !== undefined && assignments.has(name)))
    return;
  return spans.map((span) => ({
    ...span,
    surface: (span.name && assignments.get(span.name)) || fallback,
  }));
}

function projectTriangles(
  position: ReturnType<BufferGeometry["getAttribute"]>,
  uv: Float32Array,
  { start, count, repeatMeters, projection = "box" }: SpanProjection,
) {
  if (projection !== "box") {
    const [u, v] = planarAxes[projection];
    for (let vertex = start; vertex < start + count; vertex++) {
      uv[2 * vertex] = position.getComponent(vertex, u) / repeatMeters;
      uv[2 * vertex + 1] = position.getComponent(vertex, v) / repeatMeters;
    }
    return;
  }
  for (let i = start; i < start + count; i += 3) {
    const ax = position.getX(i + 1) - position.getX(i);
    const ay = position.getY(i + 1) - position.getY(i);
    const az = position.getZ(i + 1) - position.getZ(i);
    const bx = position.getX(i + 2) - position.getX(i);
    const by = position.getY(i + 2) - position.getY(i);
    const bz = position.getZ(i + 2) - position.getZ(i);
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const side =
      Math.abs(nx) >= Math.max(Math.abs(ny), Math.abs(nz))
        ? 0
        : Math.abs(ny) >= Math.abs(nz)
          ? 1
          : 2;
    for (let vertex = i; vertex < i + 3; vertex++) {
      const x = position.getX(vertex),
        y = position.getY(vertex),
        z = position.getZ(vertex);
      const u =
        side === 0
          ? nx < 0
            ? z
            : -z
          : side === 1 && ny < 0
            ? -x
            : side === 2 && nz < 0
              ? -x
              : x;
      const v = side === 1 ? -z : y;
      uv[2 * vertex] = u / repeatMeters;
      uv[2 * vertex + 1] = v / repeatMeters;
    }
  }
}

/** Project only the catalog-mapped ranges of owned nonindexed geometry. */
export function prepareSurfaceMaterialSpanGeometry(
  owned: BufferGeometry,
  projections: readonly SpanProjection[],
): BufferGeometry {
  if (!projections.length) return owned;
  const position = owned.getAttribute("position");
  const source = owned.getAttribute("color");
  const uv = new Float32Array(position.count * 2);
  const colors = new Float32Array(position.count * 3).fill(1);
  if (source) {
    for (let i = 0; i < position.count; i++) {
      colors[3 * i] = source.getX(i);
      colors[3 * i + 1] = source.getY(i);
      colors[3 * i + 2] = source.getZ(i);
    }
  }
  for (const projection of projections) {
    projectTriangles(position, uv, projection);
    colors.fill(
      1,
      3 * projection.start,
      3 * (projection.start + projection.count),
    );
  }
  owned.setAttribute("uv", new BufferAttribute(uv, 2));
  owned.setAttribute("color", new BufferAttribute(colors, 3));
  // Prepared particles were sampled from the original colors before overrides.
  owned.deleteAttribute("formationPosition");
  owned.deleteAttribute("formationColor");
  return owned;
}

/** Take ownership of a cloned geometry and prepare its catalog UVs. */
export function prepareSurfaceMaterialGeometry(
  owned: BufferGeometry,
  repeatMeters: number,
  projection?: SurfaceProjection,
): BufferGeometry {
  const geometry = owned.index ? owned.toNonIndexed() : owned;
  if (geometry !== owned) {
    geometry.userData = owned.userData;
    owned.dispose();
  }
  const position = geometry.getAttribute("position");
  const uv = new Float32Array(position.count * 2);
  const colors = new Float32Array(position.count * 3).fill(1);
  projectTriangles(position, uv, {
    start: 0,
    count: position.count,
    repeatMeters,
    projection,
  });
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.setAttribute(
    "formationColor",
    new BufferAttribute(colors.slice(), 3),
  );
  geometry.deleteAttribute(GENERATED_SURFACE_ATTRIBUTE);
  return geometry;
}
