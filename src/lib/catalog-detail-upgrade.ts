import type { DataTexture } from "three";
import type { AssetId } from "./asset-catalog";
import {
  AssetGeometryLoader,
  type LoadedAssetGeometry,
} from "./asset-geometry";
import type {
  CatalogDetailFamily,
  CatalogDetailTier,
} from "./catalog-detail-family.mjs";
import {
  CatalogDetailBudget,
  catalogDetailReservationBytes,
  catalogDetailTier,
  type CatalogDetailDevice,
} from "./catalog-detail-selection";
import {
  createAssetDataTexture,
  createCatalogSurface,
  type CatalogSurfaceTextures,
} from "./asset-texture";

const SAMPLE_INTERVAL = 120;
const STABLE_FOR = 360;
const FAILED_RETRY_MS = 12_000;
const budget = new CatalogDetailBudget();

// An alternate texture payload is released with its active visual lease.
// Canonical meshes and mobile textures keep their existing shared cache.
const loader = new AssetGeometryLoader({
  maxCacheBytes: 1,
  maxCacheEntries: 1,
});

export type CatalogDetailAppearance = {
  tier: CatalogDetailTier;
  texture: DataTexture;
  surface: CatalogSurfaceTextures;
  dispose(): void;
};

type PendingUpgrade = {
  controller: AbortController;
  ready?: CatalogDetailAppearance;
};

function appearanceFromLease(
  lease: LoadedAssetGeometry,
  tier: CatalogDetailTier,
  releaseBudget: () => void,
): CatalogDetailAppearance {
  if (!lease.baseColorTexture || !lease.surface)
    throw new Error("Catalog detail texture data is missing.");
  const texture = createAssetDataTexture(lease.baseColorTexture);
  let surface: CatalogSurfaceTextures;
  try {
    surface = createCatalogSurface(lease.surface);
  } catch (error) {
    texture.dispose();
    throw error;
  }
  let disposed = false;
  return {
    tier,
    texture,
    surface,
    dispose() {
      if (disposed) return;
      disposed = true;
      texture.dispose();
      surface.normal?.dispose();
      surface.packed?.dispose();
      lease.release();
      releaseBudget();
    },
  };
}

/** Holds two reservations during a swap and keeps the displayed tier on failure. */
export class CatalogDetailUpgrade {
  active?: CatalogDetailAppearance;
  private target: CatalogDetailTier = "mobile";
  private targetSince = -Infinity;
  private lastSample = -Infinity;
  private retryAfter = -Infinity;
  private pending?: PendingUpgrade;

  constructor(readonly family: CatalogDetailFamily) {}

  shouldSample(now: number) {
    return now - this.lastSample >= SAMPLE_INTERVAL;
  }

  sample(pixels: number, device: CatalogDetailDevice, now: number) {
    if (!this.shouldSample(now)) return this.active;
    this.lastSample = now;
    if (device.ceiling === "standard" && this.active?.tier === "hero")
      this.setActive();
    const target = catalogDetailTier(pixels, this.target, device.ceiling);
    if (target !== this.target) {
      this.target = target;
      this.targetSince = now;
      this.retryAfter = -Infinity;
      this.cancelPending();
    }
    // Device downgrades and offscreen residency release the upgrade immediately.
    if (target === "mobile" && (pixels <= 0 || device.ceiling === "mobile")) {
      this.setActive();
      return this.active;
    }
    if (now - this.targetSince < STABLE_FOR) return this.active;
    if (target === "mobile") {
      this.setActive();
      return this.active;
    }

    const pending = this.pending;
    if (pending?.ready) {
      this.pending = undefined;
      this.setActive(pending.ready);
    } else if (
      !pending &&
      this.active?.tier !== target &&
      now >= this.retryAfter
    ) {
      const variant = this.family.variants.find(({ tier }) => tier === target);
      if (!variant) return this.active;
      const releaseBudget = budget.acquire(
        catalogDetailReservationBytes(variant),
        device.reservationBytes,
      );
      if (!releaseBudget) return this.active;
      const request: PendingUpgrade = {
        controller: new AbortController(),
      };
      this.pending = request;
      void loader
        .load(variant.assetId as AssetId, { signal: request.controller.signal })
        .then(
          (lease) => {
            try {
              if (this.pending !== request) {
                lease.release();
                releaseBudget();
                return;
              }
              request.ready = appearanceFromLease(lease, target, releaseBudget);
            } catch {
              lease.release();
              releaseBudget();
              this.failure(request, now);
            }
          },
          () => {
            releaseBudget();
            this.failure(request, now);
          },
        );
    }
    return this.active;
  }

  dispose() {
    this.cancelPending();
    this.setActive();
  }

  private failure(request: PendingUpgrade, now: number) {
    if (this.pending === request) {
      this.pending = undefined;
      this.retryAfter = Math.max(now, this.lastSample) + FAILED_RETRY_MS;
    }
  }

  private cancelPending() {
    const pending = this.pending;
    this.pending = undefined;
    pending?.controller.abort();
    pending?.ready?.dispose();
  }

  private setActive(next?: CatalogDetailAppearance) {
    const previous = this.active;
    this.active = next;
    previous?.dispose();
  }
}
