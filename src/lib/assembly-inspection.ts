import type { Project } from "./protocol";
import type { WorldBounds } from "./scene-transform";
import { worldNavigationBoundsByEntity } from "./world-navigation-bounds";

const MAX_MEASUREMENTS = 80;
const MAX_ASSEMBLIES = 12;
const MAX_ASSEMBLY_PARTS = 24;
const MAX_OVERLAPS = 12;
const CONTACT_TOLERANCE_METERS = 0.0001;
const axes = [0, 1, 2] as const;

type Vector = [number, number, number];
type MeasuredPart = { id: string; box: WorldBounds };
type Clearance = { ids: [string, string]; lowerBoundMeters: number };
type Overlap = { ids: [string, string]; overlapMeters: Vector };

function roundMeters(value: number) {
  return Math.round(value * 10_000) / 10_000;
}

function dimensions(box: WorldBounds): Vector {
  return [
    roundMeters(box.max[0] - box.min[0]),
    roundMeters(box.max[1] - box.min[1]),
    roundMeters(box.max[2] - box.min[2]),
  ];
}

export function compareAssemblyBounds(left: WorldBounds, right: WorldBounds) {
  const intervals = axes.map(
    (axis) =>
      Math.min(left.max[axis], right.max[axis]) -
      Math.max(left.min[axis], right.min[axis]),
  ) as Vector;
  const gap = Math.hypot(...intervals.map((span) => Math.max(0, -span)));
  return { intervals, gap };
}

function measureAssembly(groupId: string, members: MeasuredPart[]) {
  const measured = members.slice(0, MAX_ASSEMBLY_PARTS);
  const clusters = new Map(measured.map(({ id }) => [id, [id]]));
  const overlapCandidates: Overlap[] = [];
  let nearestClearance: Clearance | undefined;
  let overlapCount = 0;
  for (const [index, first] of measured.entries()) {
    for (const second of measured.slice(index + 1)) {
      const { intervals, gap } = compareAssemblyBounds(first.box, second.box);
      const ids: [string, string] = [first.id, second.id];
      if (gap > CONTACT_TOLERANCE_METERS) {
        if (!nearestClearance || gap < nearestClearance.lowerBoundMeters)
          nearestClearance = { ids, lowerBoundMeters: gap };
        continue;
      }
      const firstCluster = clusters.get(first.id)!;
      const secondCluster = clusters.get(second.id)!;
      if (firstCluster !== secondCluster) {
        firstCluster.push(...secondCluster);
        for (const id of secondCluster) clusters.set(id, firstCluster);
      }
      if (intervals.every((span) => span > CONTACT_TOLERANCE_METERS)) {
        overlapCount++;
        if (overlapCandidates.length < MAX_OVERLAPS)
          overlapCandidates.push({
            ids,
            overlapMeters: intervals.map(roundMeters) as Vector,
          });
      }
    }
  }
  return {
    groupId,
    measuredPartCount: measured.length,
    omittedForBudget: members.length - measured.length,
    boundsClusters: [...new Set(clusters.values())],
    overlapCandidates,
    overlapCount,
    ...(nearestClearance
      ? {
          nearestPositiveClearance: {
            ...nearestClearance,
            lowerBoundMeters:
              Math.floor(nearestClearance.lowerBoundMeters * 10_000) / 10_000,
          },
        }
      : {}),
  };
}

/** Compare resting world-space bounds. Positive gaps are lower bounds on
 * clearance; overlap candidates alone cannot prove a mesh intersection. */
export function inspectSceneAssemblies(project: Project) {
  const entities = project.entities.filter(
    (entity) =>
      entity.stage === "ready" &&
      entity.geometry &&
      (entity.geometry.kind !== "generated" || entity.geometry.model),
  );
  const bounds = worldNavigationBoundsByEntity(
    { ...project, entities },
    { includeMotion: false },
  );
  const members = new Map<string, MeasuredPart[]>();
  const parents = new Map(
    (project.groups ?? []).map((group) => [group.id, group.parentId]),
  );
  const measurements = [];
  for (const entity of entities) {
    const box = bounds.get(entity.id);
    if (!box) continue;
    if (measurements.length < MAX_MEASUREMENTS)
      measurements.push({
        entityId: entity.id,
        dimensionsMeters: dimensions(box),
      });
    for (
      let groupId = entity.parentId, depth = 0;
      groupId && depth < 32;
      groupId = parents.get(groupId), depth++
    ) {
      const groupMembers = members.get(groupId) ?? [];
      groupMembers.push({ id: entity.id, box });
      members.set(groupId, groupMembers);
    }
  }
  return {
    projectId: project.id,
    revision: project.revision,
    basis: "resting-world-aabb" as const,
    measurements,
    assemblies: [...members]
      .filter(([, groupMembers]) => groupMembers.length > 1)
      .slice(0, MAX_ASSEMBLIES)
      .map(([groupId, groupMembers]) => measureAssembly(groupId, groupMembers)),
  };
}
