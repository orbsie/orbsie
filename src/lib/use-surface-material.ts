"use client";

import { useEffect, useMemo, useState } from "react";
import type { BufferGeometry } from "three";
import type { Entity } from "./protocol";
import {
  loadSurfaceMaterial,
  type LoadedSurfaceMaps,
} from "./surface-material-loader";
import { resolveSurfaceMaterialSpans } from "./surface-material-uv";

export function useEntitySurfaceMaterials(
  geometry: BufferGeometry | undefined,
  surface: Entity["surface"],
  slots?: Entity["surfaceSlots"],
) {
  const spans = useMemo(
    () =>
      geometry
        ? resolveSurfaceMaterialSpans(geometry, slots, surface)
        : undefined,
    [geometry, slots, surface],
  );
  // Wait for named spans before deciding which fallback maps are used.
  const wholeSurface =
    spans || (slots?.length && !geometry) ? undefined : surface;
  const ids = spans
    ? spans.flatMap(({ surface }) => (surface ? [surface.id] : []))
    : wholeSurface
      ? [wholeSurface.id]
      : [];
  const key = [...new Set(ids)].sort().join(",");
  const [result, setResult] = useState<{
    key: string;
    maps?: ReadonlyMap<string, LoadedSurfaceMaps>;
    error?: string;
  }>();
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    void Promise.all(
      key
        .split(",")
        .map(
          async (id) =>
            [id, await loadSurfaceMaterial(id, controller.signal)] as const,
        ),
    ).then(
      (maps) => {
        if (!controller.signal.aborted) setResult({ key, maps: new Map(maps) });
      },
      () => {
        if (!controller.signal.aborted)
          setResult({
            key,
            error: "This surface material could not be loaded.",
          });
      },
    );
    return () => controller.abort();
  }, [key]);
  const active = key && result?.key === key ? result : undefined;
  return {
    wholeSurface,
    spans,
    maps: active?.maps,
    pending: Boolean(key && !active?.maps && !active?.error),
    error: active?.error,
  };
}
