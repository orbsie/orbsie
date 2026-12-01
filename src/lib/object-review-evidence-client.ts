import type {
  BrowserObjectInspectionRequest,
  BrowserObjectInspectionResponse,
} from "./browser-modeling-worker";
import { createGeneratedGeometryLoader } from "./generated-geometry";
import {
  BROWSER_MATERIAL_NAME_PREFIX,
  generatedMaterialSpans,
} from "./generated-materials";
import {
  MAX_INSPECTED_OBJECTS,
  objectReviewEvidenceSchema,
  type ObjectReviewEvidence,
} from "./object-review-evidence";
import type { Project } from "./protocol";
import { Box3, Vector3 } from "three";
import { findSurfaceMaterial } from "./surface-materials";

const MAX_CORNERS = 75_000;
const INSPECTION_TIMEOUT_MS = 2_500;

function inspectMeshes(
  meshes: BrowserObjectInspectionRequest["meshes"],
  signal: AbortSignal,
) {
  type Summaries = BrowserObjectInspectionResponse["summaries"];
  if (!meshes.length || signal.aborted) return Promise.resolve<Summaries>([]);
  return new Promise<Summaries>((resolve) => {
    const worker = new Worker("/modeling/worker.js", { type: "module" });
    const stop = () => finish([]);
    const finish = (summaries: Summaries) => {
      signal.removeEventListener("abort", stop);
      worker.terminate();
      resolve(summaries);
    };
    signal.addEventListener("abort", stop, { once: true });
    worker.onerror = stop;
    worker.onmessageerror = stop;
    worker.onmessage = ({
      data,
    }: MessageEvent<BrowserObjectInspectionResponse>) => {
      finish(data?.type === "object-mesh-summaries" ? data.summaries : []);
    };
    try {
      worker.postMessage(
        {
          type: "inspect-object-meshes",
          meshes,
        } satisfies BrowserObjectInspectionRequest,
        meshes.flatMap(({ positions, indices }) =>
          indices ? [positions.buffer, indices.buffer] : [positions.buffer],
        ) as Transferable[],
      );
    } catch {
      stop();
    }
  });
}

/** Measure the same content-addressed geometry that the renderer loads. */
export async function measureObjectReviewEvidence(
  project: Project,
  selected: string | undefined,
  parentSignal: AbortSignal,
): Promise<ObjectReviewEvidence | undefined> {
  if (parentSignal.aborted || typeof Worker === "undefined") return;
  const candidates = project.entities.flatMap(({ id, stage, geometry }) =>
    stage === "ready" && geometry?.kind === "generated" && geometry.model
      ? [{ entityId: id, sha256: geometry.model.sha256 }]
      : [],
  );
  if (!candidates.length) return;
  candidates.sort(
    (left, right) =>
      Number(right.entityId === selected) - Number(left.entityId === selected),
  );
  const signal = AbortSignal.any([
    parentSignal,
    AbortSignal.timeout(INSPECTION_TIMEOUT_MS),
  ]);
  const loader = createGeneratedGeometryLoader({ maxVertices: MAX_CORNERS });
  try {
    const prepared = await Promise.all(
      candidates.slice(0, MAX_INSPECTED_OBJECTS).map(async (identity) => {
        const loaded = await loader
          .load(identity.sha256, { signal })
          .catch(() => undefined);
        if (!loaded) return;
        try {
          const { geometry } = loaded;
          const position = geometry.getAttribute("position");
          const index = geometry.getIndex();
          if (
            position.array.length !== position.count * 3 ||
            (index?.count ?? position.count) > MAX_CORNERS
          )
            return;
          const regionBounds = new Map<string, Box3>();
          const point = new Vector3();
          for (const { start, count, name } of generatedMaterialSpans(
            geometry,
          ) ?? []) {
            if (!name?.startsWith(BROWSER_MATERIAL_NAME_PREFIX)) continue;
            const slot = name.slice(BROWSER_MATERIAL_NAME_PREFIX.length);
            const bounds = regionBounds.get(slot) ?? new Box3();
            for (let corner = start; corner < start + count; corner++)
              bounds.expandByPoint(
                point.fromBufferAttribute(
                  position,
                  index ? index.getX(corner) : corner,
                ),
              );
            regionBounds.set(slot, bounds);
          }
          const entity = project.entities.find(
            ({ id }) => id === identity.entityId,
          );
          const materialRegions = [...regionBounds].map(([slot, bounds]) => {
            const assignment =
              entity?.surfaceSlots?.find((entry) => entry.slot === slot)
                ?.surface ?? entity?.surface;
            const material = assignment && findSurfaceMaterial(assignment.id);
            return {
              slot,
              dimensionsMeters: bounds.getSize(point).toArray(),
              ...(assignment && material
                ? {
                    surface: {
                      id: assignment.id,
                      repeatMeters:
                        assignment.repeatMeters ?? material.repeatMeters,
                    },
                  }
                : {}),
            };
          });
          return {
            identity,
            materialSlotIds: [...regionBounds.keys()],
            ...(materialRegions.length ? { materialRegions } : {}),
            mesh: {
              positions: new Float32Array(position.array),
              ...(index ? { indices: new Uint32Array(index.array) } : {}),
            },
          };
        } finally {
          loaded.release();
        }
      }),
    );
    const available = prepared.filter((entry) => entry !== undefined);
    const summaries = await inspectMeshes(
      available.map(({ mesh }) => mesh),
      signal,
    );
    if (signal.aborted) return;
    const parsed = objectReviewEvidenceSchema.safeParse({
      projectId: project.id,
      revision: project.revision,
      basis: "baked-model-local",
      candidateCount: candidates.length,
      objects: available.flatMap(
        ({ identity, materialSlotIds, materialRegions }, index) => {
          const summary = summaries[index];
          return summary
            ? [{ ...identity, ...summary, materialSlotIds, materialRegions }]
            : [];
        },
      ),
    });
    if (parsed.success) return parsed.data;
  } catch {
    // Unsupported or unavailable measurements never block a scene review.
  } finally {
    loader.dispose();
  }
}
