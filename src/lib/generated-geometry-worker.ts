import { decodeGeneratedGeometry } from "./generated-geometry-core";
import { restoreWorkerGeometry } from "./generated-geometry-transfer";
import { readGeneratedModel } from "./generated-models";
import {
  canReduceGeneratedGeometry,
  deriveGeneratedRenderLOD,
} from "./generated-render-lod-core";
import type { BufferGeometry } from "three";
const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent) => void;
  postMessage: (value: unknown, transfer?: Transferable[]) => void;
};

function workerGeometry(geometry: BufferGeometry) {
  return {
    attributes: Object.fromEntries(
      Object.entries(geometry.attributes).map(([name, attribute]) => [
        name,
        {
          array: attribute.array,
          itemSize: attribute.itemSize,
          normalized: attribute.normalized,
        },
      ]),
    ),
    box: geometry.boundingBox,
    sphere: geometry.boundingSphere,
    userData: geometry.userData,
  };
}

function geometryBuffers({ attributes }: ReturnType<typeof workerGeometry>) {
  return Object.values(attributes).map(
    (attribute) => attribute.array.buffer as ArrayBuffer,
  );
}

scope.onmessage = async ({ data }) => {
  let geometry: BufferGeometry | undefined;
  try {
    if (data.type === "render-lod") {
      geometry = restoreWorkerGeometry(data.geometry);
      const detail = deriveGeneratedRenderLOD(geometry);
      if (!detail) {
        scope.postMessage({ type: "render-lod" });
        return;
      }
      const { geometry: visual, ...metrics } = detail;
      try {
        const result = workerGeometry(visual);
        scope.postMessage(
          { type: "render-lod", geometry: result, ...metrics },
          geometryBuffers(result),
        );
      } finally {
        visual.dispose();
      }
      return;
    }
    const bytes = data.bytes ?? (await readGeneratedModel(data.hash)).glb;
    geometry = await decodeGeneratedGeometry(
      bytes,
      data.hash,
      data.maxVertices,
      data.maxGeometryBytes,
    );
    const exact = workerGeometry(geometry);
    const renderLODEligible =
      data.includeRenderLOD === true && canReduceGeneratedGeometry(geometry);
    scope.postMessage({ ...exact, renderLODEligible }, geometryBuffers(exact));
  } catch (error) {
    scope.postMessage({
      error:
        error instanceof Error ? error.message : "Generated geometry failed.",
      code: (error as { code?: string })?.code ?? "parse-failed",
    });
  } finally {
    geometry?.dispose();
  }
};
