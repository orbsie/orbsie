import {
  Vector3,
  type Matrix4,
  type PerspectiveCamera,
  type Sphere,
} from "three";
import type {
  CatalogDetailTier,
  CatalogDetailVariant,
} from "./catalog-detail-family.mjs";

const MiB = 1024 * 1024;
const STANDARD_ENTER = 240;
const STANDARD_EXIT = 180;
const HERO_ENTER = 620;
const HERO_EXIT = 465;
const GEOMETRY_RESERVE = 4 * MiB;

export function catalogDetailTier(
  pixels: number,
  current: CatalogDetailTier,
  ceiling: CatalogDetailTier,
): CatalogDetailTier {
  if (!(pixels > 0) || ceiling === "mobile") return "mobile";
  if (
    ceiling === "hero" &&
    pixels >= (current === "hero" ? HERO_EXIT : HERO_ENTER)
  )
    return "hero";
  if (pixels >= (current === "mobile" ? STANDARD_ENTER : STANDARD_EXIT))
    return "standard";
  return "mobile";
}

export type CatalogDetailDevice = {
  ceiling: CatalogDetailTier;
  reservationBytes: number;
};

export function catalogDetailDevice(
  width: number,
  coarsePointer: boolean,
  memoryGiB?: number,
  coreCount?: number,
): CatalogDetailDevice {
  if (
    width <= 640 ||
    (coarsePointer && width < 1000) ||
    (memoryGiB !== undefined && memoryGiB <= 4)
  )
    return { ceiling: "mobile", reservationBytes: 0 };
  if ((memoryGiB ?? 0) >= 8 && (coreCount ?? 0) >= 6)
    return { ceiling: "hero", reservationBytes: 72 * MiB };
  return { ceiling: "standard", reservationBytes: 32 * MiB };
}

/** Conservatively account for the decoded CPU pixels, GPU mip chain and mesh. */
export function catalogDetailReservationBytes(variant: CatalogDetailVariant) {
  return (
    Math.ceil(variant.decodedTextureBytes * (1 + 4 / 3)) + GEOMETRY_RESERVE
  );
}

export class CatalogDetailBudget {
  private reserved = 0;

  get bytes() {
    return this.reserved;
  }

  acquire(bytes: number, limit: number): (() => void) | undefined {
    if (
      !Number.isSafeInteger(bytes) ||
      bytes <= 0 ||
      !Number.isSafeInteger(limit) ||
      this.reserved + bytes > limit
    )
      return undefined;
    this.reserved += bytes;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.reserved -= bytes;
    };
  }
}

/** Estimate on-screen pixels from the current hierarchical transform and zoom. */
export function projectedCatalogDetailPixels(
  local: Sphere,
  world: Matrix4,
  camera: PerspectiveCamera,
  width: number,
  height: number,
  dpr: number,
): number {
  if (width <= 0 || height <= 0 || dpr <= 0 || !(local.radius > 0)) return 0;
  const center = local.center
    .clone()
    .applyMatrix4(world)
    .applyMatrix4(camera.matrixWorldInverse);
  const m = world.elements;
  const a = m[0] ** 2 + m[1] ** 2 + m[2] ** 2;
  const b = m[4] ** 2 + m[5] ** 2 + m[6] ** 2;
  const c = m[8] ** 2 + m[9] ** 2 + m[10] ** 2;
  const ab = Math.abs(m[0] * m[4] + m[1] * m[5] + m[2] * m[6]);
  const ac = Math.abs(m[0] * m[8] + m[1] * m[9] + m[2] * m[10]);
  const bc = Math.abs(m[4] * m[8] + m[5] * m[9] + m[6] * m[10]);
  const scale = Math.sqrt(Math.max(a + ab + ac, b + ab + bc, c + ac + bc));
  const radius = local.radius * scale;
  const depth = -center.z;
  if (
    !Number.isFinite(radius) ||
    radius <= 0 ||
    depth + radius <= camera.near ||
    depth - radius >= camera.far
  )
    return 0;
  const near = Math.max(depth - radius, camera.near);
  const focal = (camera.projectionMatrix.elements[5] * height) / 2;
  const coverage = (focal * radius) / near;
  if (!Number.isFinite(coverage) || !(focal > 0)) return 0;
  const projected = new Vector3(
    center.x,
    center.y,
    -Math.max(depth, camera.near),
  ).applyMatrix4(camera.projectionMatrix);
  if (
    (Math.abs(projected.x) * width) / 2 > width / 2 + coverage ||
    (Math.abs(projected.y) * height) / 2 > height / 2 + coverage
  )
    return 0;
  return Math.min(coverage * 2, Math.hypot(width, height)) * dpr;
}
