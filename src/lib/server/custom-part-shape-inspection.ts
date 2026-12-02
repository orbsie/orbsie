import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import { Box3, Vector3, type BufferGeometry } from "three";
import { compareAssemblyBounds } from "../assembly-inspection";
import { entityGeometry } from "../geometry";
import { inspectObjectMesh } from "../object-mesh-inspection";
import type { Entity, Project } from "../protocol";
import { createSceneBinding } from "../scene-binding";
import type { WorldBounds } from "../scene-transform";

const MAX_INSPECTED_ENTITIES = 3;
const MAX_REPORTED_PAIRS_PER_KIND = 3;
const PLANE_PRECISION = 1_000;
const METERS_PRECISION = 10_000;

function roundMeters(meters: number) {
  return Math.round(meters * METERS_PRECISION) / METERS_PRECISION;
}

function inspectPartClearance(bounds: WorldBounds[]) {
  const separations: { partIndices: [number, number]; gap: number }[] = [];
  const overlaps: {
    partIndices: [number, number];
    intervals: [number, number, number];
  }[] = [];
  // A validated object has at most 32 authored parts (496 pairs).
  for (let first = 0; first < bounds.length; first++) {
    for (let second = first + 1; second < bounds.length; second++) {
      const { intervals, gap } = compareAssemblyBounds(
        bounds[first],
        bounds[second],
      );
      const partIndices: [number, number] = [first, second];
      if (gap >= 1 / METERS_PRECISION) separations.push({ partIndices, gap });
      else if (intervals.every((span) => span > 0))
        overlaps.push({ partIndices, intervals });
    }
  }
  return {
    closestPositiveSeparations: separations
      .sort((a, b) => a.gap - b.gap)
      .slice(0, MAX_REPORTED_PAIRS_PER_KIND)
      .map(({ partIndices, gap }) => ({
        partIndices,
        lowerBoundMeters: Math.floor(gap * METERS_PRECISION) / METERS_PRECISION,
      })),
    overlapCandidates: overlaps
      .sort((a, b) => Math.min(...b.intervals) - Math.min(...a.intervals))
      .slice(0, MAX_REPORTED_PAIRS_PER_KIND)
      .map(({ partIndices, intervals }) => ({
        partIndices,
        overlapMeters: intervals.map(roundMeters),
      })),
  };
}

/** Share of triangle area in the largest approximately coplanar set. */
function largestCoplanarAreaPercent(vertices: Float32Array, bounds: Box3) {
  const { x, y, z } = bounds.min;
  const span = Math.max(...bounds.getSize(new Vector3()).toArray());
  const areaByPlane = new Map<string, number>();
  let totalArea = 0;
  let largestArea = 0;
  for (let i = 0; i < vertices.length; i += 9) {
    const ax = vertices[i + 3] - vertices[i];
    const ay = vertices[i + 4] - vertices[i + 1];
    const az = vertices[i + 5] - vertices[i + 2];
    const bx = vertices[i + 6] - vertices[i];
    const by = vertices[i + 7] - vertices[i + 1];
    const bz = vertices[i + 8] - vertices[i + 2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const area = Math.hypot(nx, ny, nz);
    if (area === 0) continue;
    // Choose one normal orientation for each plane, regardless of winding.
    const epsilon = area / PLANE_PRECISION;
    const direction =
      Math.abs(nx) >= epsilon ? nx : Math.abs(ny) >= epsilon ? ny : nz;
    const normalScale = (Math.sign(direction) * PLANE_PRECISION) / area;
    const offset =
      ((nx * (vertices[i] - x) +
        ny * (vertices[i + 1] - y) +
        nz * (vertices[i + 2] - z)) *
        normalScale) /
      span;
    const plane = `${Math.round(nx * normalScale)},${Math.round(ny * normalScale)},${Math.round(nz * normalScale)},${Math.round(offset)}`;
    const grouped = (areaByPlane.get(plane) ?? 0) + area;
    areaByPlane.set(plane, grouped);
    totalArea += area;
    largestArea = Math.max(largestArea, grouped);
  }
  return totalArea > 0
    ? Math.round((100 * largestArea) / totalArea)
    : undefined;
}

function customPartGeometry(entity: Entity | undefined) {
  const geometry = entity?.geometry;
  if (
    entity?.stage === "ready" &&
    geometry &&
    "parts" in geometry &&
    geometry.parts?.length
  )
    return { entity, parts: geometry.parts, kind: geometry.kind };
}

/** Prefer an explicit selection, then a unique named or singleton target. */
export function followUpShapeTarget(
  project: Project,
  prompt: string,
  selected?: string,
) {
  if (selected !== undefined)
    return customPartGeometry(
      project.entities.find(({ id }) => id === selected),
    )?.entity.id;

  const words = (text: string) =>
    text
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.join(" ") ?? "";
  const request = ` ${words(prompt)} `;
  const startsCreation =
    /^ (?:please )?(?:add|build|create|design|generate|insert|make|model|place|sculpt) (?:me )?(?:a|an|another|new) /.test(
      request,
    );
  const named = project.entities.filter(({ id, label }) =>
    [id, label].some((value) => {
      const name = words(value);
      if (name.length < 2 || !request.includes(` ${name} `)) return false;
      return (
        !startsCreation ||
        !["a", "an", "new", "another"].some((prefix) =>
          request.includes(` ${prefix} ${name} `),
        )
      );
    }),
  );
  if (named.length > 0)
    return named.length === 1
      ? customPartGeometry(named[0])?.entity.id
      : undefined;
  if (
    !startsCreation &&
    project.entities.length === 1 &&
    /\b(?:it|its|this|the (?:object|shape|model))\b/.test(request)
  )
    return customPartGeometry(project.entities[0])?.entity.id;
}

/** Rebuild procedural render meshes from a validated project snapshot. */
export async function inspectCustomPartShapes(
  project: Project,
  signal: AbortSignal,
  selected?: string,
  scope: "scene" | "selected" = "scene",
) {
  if (signal.aborted) return undefined;
  const candidates = project.entities.flatMap((entity) => {
    if (scope === "selected" && entity.id !== selected) return [];
    const geometry = customPartGeometry(entity);
    return geometry ? [geometry] : [];
  });
  candidates.sort(
    (a, b) =>
      Number(b.entity.id === selected) - Number(a.entity.id === selected) ||
      Number(b.kind === "custom") - Number(a.kind === "custom") ||
      b.parts.length - a.parts.length,
  );
  function inspect({ entity, kind, parts }: (typeof candidates)[number]) {
    let mesh: BufferGeometry | undefined;
    try {
      const counts: number[] = [];
      mesh = entityGeometry(entity, counts);
      const positions = mesh.getAttribute("position").array;
      if (
        mesh.getIndex() ||
        !(positions instanceof Float32Array) ||
        counts.length !== parts.length
      )
        return undefined;
      const summary = inspectObjectMesh(positions, undefined, true);
      if (!summary) return undefined;

      // Built-in geometry is first in the merged buffer. Custom parts follow in
      // authored order, so inspection indexes address the original parts list.
      let vertex =
        positions.length / 3 - counts.reduce((sum, count) => sum + count, 0);
      const partObservations = parts.map(({ shape }, index) => {
        const coordinates = positions.subarray(
          vertex * 3,
          (vertex + counts[index]) * 3,
        );
        vertex += counts[index];
        const bounds = new Box3().setFromArray(coordinates);
        return {
          index,
          shape,
          min: bounds.min.toArray(),
          max: bounds.max.toArray(),
          largestCoplanarAreaPercent: largestCoplanarAreaPercent(
            coordinates,
            bounds,
          ),
        };
      });
      return {
        entityId: entity.id,
        kind,
        ...summary,
        dimensionsMeters: summary.dimensionsMeters.map(roundMeters),
        parts: partObservations.map(({ min, max, ...part }) => ({
          ...part,
          min: min.map(roundMeters),
          max: max.map(roundMeters),
        })),
        ...(partObservations.length > 1
          ? { partClearance: inspectPartClearance(partObservations) }
          : {}),
      };
    } catch {
      // Optional inspection must never prevent review of the authored scene.
      return undefined;
    } finally {
      mesh?.dispose();
    }
  }
  const objects = [];
  for (const candidate of candidates.slice(0, MAX_INSPECTED_ENTITIES)) {
    const observation = inspect(candidate);
    if (observation) objects.push(observation);
    // Let pending cancellation reach this signal before another mesh build
    // or a provider request. Each synchronous batch is one schema-bound mesh.
    await yieldToEventLoop();
    if (signal.aborted) return undefined;
  }
  if (!objects.length) return undefined;
  return {
    basis: "procedural-model-local",
    resolution: 16,
    candidateCount: candidates.length,
    objects,
  } as const;
}

/** Measure only the resolved object and identify the full authored scene. */
export async function inspectFollowUpShape(
  project: Project,
  entityId: string,
  signal: AbortSignal,
) {
  const inspection = await inspectCustomPartShapes(
    project,
    signal,
    entityId,
    "selected",
  );
  if (!inspection || signal.aborted) return undefined;
  // Older source records can lack a verifiable binding. The base authoring
  // request still works, but it cannot claim revision-bound measurements.
  const binding = await createSceneBinding(project).catch(() => undefined);
  if (!binding || signal.aborted) return undefined;
  return {
    projectId: binding.projectId,
    revision: binding.revision,
    sceneDigest: binding.digest,
    ...inspection,
  };
}

const customPartShapeEvidenceInstructions = [
  "customPartShapeInspection is measured from exactly this revision's procedural render meshes. Each of four views (front +Z, right +X, top +Y, three-quarter) is a top-first 16×16 silhouette grid with # for occupied and . for empty. Each view fits the complete object while preserving its aspect. Part indices are zero-based in geometry.parts. Bounds include each part's scale and rotation in object-local meters, before entity and group transforms.",
  "partClearance compares the measured 3D axis-aligned bounds of indexed parts within one object, including rotated and profile parts. Built-in base geometry is excluded. closestPositiveSeparations lists up to three Euclidean distances between disjoint part bounds, rounded down to 0.0001 m as conservative lower bounds on mesh separation. Smaller gaps are omitted. Use positive gaps to check requested attachments and preserve intentional separation.",
  "overlapCandidates lists up to three pairs with bounds overlapping on all three axes, prioritizing the largest minimum overlap. overlapMeters gives the rounded X, Y and Z interval overlaps. Overlap candidates alone cannot establish surface contact or mesh intersection. Omitted pairs and touching bounds are inconclusive, and omitted objects are unmeasured.",
  "largestCoplanarAreaPercent is the approximate share of a part's triangle area on its largest plane. Mesh components count welded triangle islands. Intersecting volumes may remain separate islands. Use contour cells and indexed measurements to locate coarse shapes, such as a wide rectangle where the request calls for an organic, tapered, or flowing form. Preserve intentionally flat and architectural surfaces. A high planar share alone does not prove a defect.",
].join(" ");

export const customPartShapeInspectionInstructions = `${customPartShapeEvidenceInstructions} For a confirmed shape defect, use set_geometry with the same entity ID and preserve unrelated entries in parts. Verify the changed contour before accepting a repair.`;

export const followUpShapeInspectionInstructions = `${customPartShapeEvidenceInstructions} This is the starting project's shape evidence for the one measured object. The grids are sampled local silhouettes. Small features may fall between cells. Apply entity and group transforms for world-space placement. Grounding, fit, surface contact, and gameplay require their own checks. Use these observations to plan only the requested edit, retaining stable entity IDs and preserving unrelated parts, scene content, and gameplay rules. A draft with changed geometry needs fresh measurements.`;
