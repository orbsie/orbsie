"use client";

import { useEffect, useState } from "react";
import type { BufferGeometry, DataTexture } from "three";
import type { CatalogArticulationInstance } from "./catalog-articulation";
import { AssetGeometryLoader } from "./asset-geometry";
import type { AssetId } from "./asset-catalog";
import { createAssetDataTexture } from "./asset-texture";
import type { AssetSurfaceTransfer } from "./asset-geometry-core";
import type { GeneratedRenderLOD } from "./generated-render-lod";
import type { CatalogPartEdit } from "./catalog-part-edits";

// Retain a bounded shared cache across scene revisions. Each scene receives
// its own clone before adding mutable formation attributes or material tint.
const loaderOptions = {
  maxCacheEntries: 32,
  maxCacheBytes: 48 * 1024 * 1024,
} as const;
const loader = new AssetGeometryLoader(loaderOptions);
const readyAssets = new Map<AssetId, number>();
export type ReleaseAssetAppearance = () => void;

export function isAssetGeometryReady(id: AssetId) {
  return (readyAssets.get(id) ?? 0) > 0;
}

export function useAssetGeometry(
  assetId: AssetId | undefined,
  animationClip?: string,
  partEdits?: readonly CatalogPartEdit[],
  tint?: string,
) {
  const [result, setResult] = useState<{
    id: AssetId;
    animationClip?: string;
    partEdits?: readonly CatalogPartEdit[];
    tint?: string;
    partsApplied?: boolean;
    articulation?: CatalogArticulationInstance;
    geometry?: BufferGeometry;
    sharedGeometry?: BufferGeometry;
    renderLOD?: GeneratedRenderLOD;
    texture?: DataTexture;
    surface?: AssetSurfaceTransfer;
    /** Retain the decoded lease while Formation keeps a last-good snapshot. */
    retain?: () => ReleaseAssetAppearance;
    error?: string;
  }>();
  useEffect(() => {
    if (!assetId) return;
    const controller = new AbortController();
    let owned: BufferGeometry | undefined;
    let texture: DataTexture | undefined;
    let articulation: CatalogArticulationInstance | undefined;
    let lease: Awaited<ReturnType<AssetGeometryLoader["load"]>> | undefined;
    let leaseReleased = false;
    let retainedAppearanceCount = 0;
    let disposed = false;
    const releaseLease = () => {
      if (leaseReleased) return;
      leaseReleased = true;
      lease?.release();
    };
    const retain = (): ReleaseAssetAppearance => {
      if (!lease || leaseReleased) return () => undefined;
      retainedAppearanceCount += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        retainedAppearanceCount = Math.max(0, retainedAppearanceCount - 1);
        if (disposed && retainedAppearanceCount === 0) releaseLease();
      };
    };
    void loader.load(assetId, { signal: controller.signal }).then(
      (loaded) => {
        try {
          if (controller.signal.aborted || disposed) {
            loaded.release();
            return;
          }
          lease = loaded;
          if (
            animationClip !== undefined &&
            !loaded.asset.runtimeProfile?.clips.some(
              ({ id }) => id === animationClip,
            )
          )
            throw new Error("The selected animation clip is unavailable.");
          const partsApplied = Boolean(partEdits?.length);
          if (partsApplied && !loaded.articulation)
            throw new Error("This model has no editable source parts.");
          articulation = loaded.articulation?.createInstance(
            partsApplied ? { partEdits, tint } : undefined,
          );
          owned = loaded.geometry.clone();
          if (partsApplied)
            articulation?.applyPartEdits(owned, loaded.baseColorTexture);
          texture =
            loaded.baseColorTexture && !(partsApplied && tint)
              ? createAssetDataTexture(loaded.baseColorTexture)
              : undefined;
          readyAssets.set(assetId, (readyAssets.get(assetId) ?? 0) + 1);
          setResult({
            id: assetId,
            animationClip,
            partEdits,
            tint,
            partsApplied,
            articulation,
            geometry: owned,
            sharedGeometry: loaded.articulation ? undefined : loaded.geometry,
            renderLOD: tint || partsApplied ? undefined : loaded.renderLOD,
            texture,
            surface: loaded.surface,
            retain,
          });
        } catch {
          articulation?.dispose();
          articulation = undefined;
          texture?.dispose();
          texture = undefined;
          owned?.dispose();
          owned = undefined;
          releaseLease();
          lease = undefined;
          if (!controller.signal.aborted && !disposed)
            setResult({
              id: assetId,
              animationClip,
              partEdits,
              tint,
              error: "This model could not be loaded.",
            });
        }
      },
      () => {
        if (!controller.signal.aborted && !disposed)
          setResult({
            id: assetId,
            animationClip,
            partEdits,
            tint,
            error: "This model could not be loaded.",
          });
      },
    );
    return () => {
      disposed = true;
      controller.abort();
      articulation?.dispose();
      if (retainedAppearanceCount === 0) releaseLease();
      if (owned) {
        const remaining = (readyAssets.get(assetId) ?? 1) - 1;
        if (remaining > 0) readyAssets.set(assetId, remaining);
        else readyAssets.delete(assetId);
      }
      texture?.dispose();
      owned?.dispose();
    };
  }, [assetId, animationClip, partEdits, tint]);
  return result?.id === assetId &&
    result?.animationClip === animationClip &&
    result?.partEdits === partEdits &&
    result?.tint === tint
    ? result
    : undefined;
}
