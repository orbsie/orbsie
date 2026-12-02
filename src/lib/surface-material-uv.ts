import { BufferAttribute, type BufferGeometry } from "three";
import {
  BROWSER_MATERIAL_NAME_PREFIX,
  GENERATED_SURFACE_ATTRIBUTE,
  generatedMaterialSpans,
  type GeneratedMaterialSpan,
} from "./generated-materials";
import {
  findSurfaceMaterial,
  type NamedSurfaceAssignment,
  type SurfaceAtlasRegion,
  type SurfaceProjection,
  type SurfaceUvTransform,
} from "./surface-materials";

const planarAxes = { xy: [0, 1], xz: [0, 2], yz: [1, 2] } as const;

type SpanProjection = {
  readonly start: number;
  readonly count: number;
  readonly repeatMeters: number;
  readonly projection?: SurfaceProjection;
  readonly uvTransform?: SurfaceUvTransform;
  readonly atlas?: {
    readonly region: SurfaceAtlasRegion;
    readonly size: number;
    readonly slot: string;
  };
};

export type SurfaceMaterialSpan = GeneratedMaterialSpan & {
  readonly surface?: NamedSurfaceAssignment;
};

/** Resolve a catalog override or authored appearance for each decoded span. */
export function resolveSurfaceMaterialSpans(
  geometry: BufferGeometry,
  slots:
    readonly { slot: string; surface: NamedSurfaceAssignment }[] | undefined,
  fallback: NamedSurfaceAssignment | undefined,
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

type UvBounds = { minU: number; minV: number; maxU: number; maxV: number };

function expandUvBounds(
  bounds: UvBounds,
  uv: Float32Array,
  start: number,
  count: number,
) {
  for (let i = 2 * start; i < 2 * (start + count); i += 2) {
    bounds.minU = Math.min(bounds.minU, uv[i]);
    bounds.minV = Math.min(bounds.minV, uv[i + 1]);
    bounds.maxU = Math.max(bounds.maxU, uv[i]);
    bounds.maxV = Math.max(bounds.maxV, uv[i + 1]);
  }
}

function remapUv(
  uv: Float32Array,
  { start, count, uvTransform, atlas }: SpanProjection,
  fit?: UvBounds,
) {
  if (!uvTransform && !fit) return;
  const [scaleU, scaleV] = uvTransform?.scale ?? [1, 1];
  const [offsetU, offsetV] = uvTransform?.offset ?? [0, 0];
  const angle = ((uvTransform?.rotationDegrees ?? 0) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const pivot = fit ? 0.5 : 0;
  const extentU = fit && fit.maxU - fit.minU;
  const extentV = fit && fit.maxV - fit.minV;
  // Inset to the centers of whole texels inside the region. Linear filtering
  // with no mip level can then sample only texels belonging to this region.
  const texels = atlas && {
    minU: (Math.ceil(atlas.region.u0 * atlas.size) + 0.5) / atlas.size,
    minV: (Math.ceil(atlas.region.v0 * atlas.size) + 0.5) / atlas.size,
    maxU: (Math.floor(atlas.region.u1 * atlas.size) - 0.5) / atlas.size,
    maxV: (Math.floor(atlas.region.v1 * atlas.size) - 0.5) / atlas.size,
  };
  for (let i = 2 * start; i < 2 * (start + count); i += 2) {
    const u = fit ? (extentU ? (uv[i] - fit.minU) / extentU : 0.5) : uv[i];
    const v = fit
      ? extentV
        ? (uv[i + 1] - fit.minV) / extentV
        : 0.5
      : uv[i + 1];
    const scaledU = (u - pivot) * scaleU;
    const scaledV = (v - pivot) * scaleV;
    const mappedU = cos * scaledU - sin * scaledV + pivot + offsetU;
    const mappedV = sin * scaledU + cos * scaledV + pivot + offsetV;
    uv[i] = texels
      ? texels.minU +
        Math.min(1, Math.max(0, mappedU)) * (texels.maxU - texels.minU)
      : mappedU;
    uv[i + 1] = texels
      ? texels.minV +
        Math.min(1, Math.max(0, mappedV)) * (texels.maxV - texels.minV)
      : mappedV;
  }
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
  const sourceUv = owned.getAttribute("uv");
  const uv = new Float32Array(position.count * 2);
  if (sourceUv)
    for (let i = 0; i < position.count; i++) {
      uv[2 * i] = sourceUv.getX(i);
      uv[2 * i + 1] = sourceUv.getY(i);
    }
  const colors = new Float32Array(position.count * 3).fill(1);
  if (source) {
    for (let i = 0; i < position.count; i++) {
      colors[3 * i] = source.getX(i);
      colors[3 * i + 1] = source.getY(i);
      colors[3 * i + 2] = source.getZ(i);
    }
  }
  const fitBySlot = new Map<string, UvBounds>();
  for (const projection of projections) {
    projectTriangles(position, uv, projection);
    if (projection.atlas) {
      const { slot } = projection.atlas;
      let bounds = fitBySlot.get(slot);
      if (!bounds) {
        bounds = {
          minU: Infinity,
          minV: Infinity,
          maxU: -Infinity,
          maxV: -Infinity,
        };
        fitBySlot.set(slot, bounds);
      }
      expandUvBounds(bounds, uv, projection.start, projection.count);
    }
    colors.fill(
      1,
      3 * projection.start,
      3 * (projection.start + projection.count),
    );
  }
  for (const projection of projections) {
    remapUv(
      uv,
      projection,
      projection.atlas && fitBySlot.get(projection.atlas.slot),
    );
  }
  owned.setAttribute("uv", new BufferAttribute(uv, 2));
  owned.setAttribute("color", new BufferAttribute(colors, 3));
  // Prepared particles were sampled from the original colors before overrides.
  owned.deleteAttribute("formationPosition");
  owned.deleteAttribute("formationColor");
  return owned;
}

/** Prepare renderer and export UVs from the same decoded assignments. */
export function prepareAssignedSurfaceMaterialSpans(
  geometry: BufferGeometry,
  spans: readonly SurfaceMaterialSpan[],
) {
  const projections: SpanProjection[] = [];
  for (const { start, count, name, surface } of spans) {
    if (!surface) continue;
    const material = findSurfaceMaterial(surface.id);
    if (!material) throw Error("A surface material is unavailable.");
    const atlas =
      name && surface.atlas
        ? { region: surface.atlas, size: material.size, slot: name }
        : undefined;
    projections.push({
      start,
      count,
      repeatMeters: atlas ? 1 : (surface.repeatMeters ?? material.repeatMeters),
      projection: surface.projection,
      uvTransform: surface.uvTransform,
      atlas,
    });
  }
  return prepareSurfaceMaterialSpanGeometry(geometry, projections);
}

/** Take ownership of a cloned geometry and prepare its catalog UVs. */
export function prepareSurfaceMaterialGeometry(
  owned: BufferGeometry,
  repeatMeters: number,
  projection?: SurfaceProjection,
  uvTransform?: SurfaceUvTransform,
  region?: { readonly region: SurfaceAtlasRegion; readonly size: number },
): BufferGeometry {
  const geometry = owned.index ? owned.toNonIndexed() : owned;
  if (geometry !== owned) {
    geometry.userData = owned.userData;
    owned.dispose();
  }
  const position = geometry.getAttribute("position");
  const uv = new Float32Array(position.count * 2);
  const colors = new Float32Array(position.count * 3).fill(1);
  const span: SpanProjection = {
    start: 0,
    count: position.count,
    repeatMeters: region ? 1 : repeatMeters,
    projection,
    uvTransform,
    atlas: region && { ...region, slot: "" },
  };
  projectTriangles(position, uv, span);
  let bounds: UvBounds | undefined;
  if (region) {
    bounds = {
      minU: Infinity,
      minV: Infinity,
      maxU: -Infinity,
      maxV: -Infinity,
    };
    expandUvBounds(bounds, uv, 0, position.count);
  }
  remapUv(uv, span, bounds);
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.setAttribute(
    "formationColor",
    new BufferAttribute(colors.slice(), 3),
  );
  geometry.deleteAttribute(GENERATED_SURFACE_ATTRIBUTE);
  return geometry;
}

export function prepareAssignedSurfaceMaterialGeometry(
  owned: BufferGeometry,
  assignment: NamedSurfaceAssignment,
) {
  const material = findSurfaceMaterial(assignment.id);
  if (!material) throw Error("A surface material is unavailable.");
  return prepareSurfaceMaterialGeometry(
    owned,
    assignment.repeatMeters ?? material.repeatMeters,
    assignment.projection,
    assignment.uvTransform,
    assignment.atlas && { region: assignment.atlas, size: material.size },
  );
}
