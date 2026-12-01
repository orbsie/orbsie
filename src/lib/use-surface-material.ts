"use client";

import { useEffect, useState } from "react";
import {
  loadSurfaceMaterial,
  type LoadedSurfaceMaps,
} from "./surface-material-loader";

export function useSurfaceMaterial(id: string | undefined) {
  const [result, setResult] = useState<{
    id: string;
    maps?: LoadedSurfaceMaps;
    error?: string;
  }>();
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    void loadSurfaceMaterial(id, controller.signal).then(
      (maps) => {
        if (!controller.signal.aborted) setResult({ id, maps });
      },
      () => {
        if (!controller.signal.aborted)
          setResult({
            id,
            error: "This surface material could not be loaded.",
          });
      },
    );
    return () => controller.abort();
  }, [id]);
  return result?.id === id ? result : undefined;
}
