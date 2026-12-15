import type { WorldNavigationVec3 } from "./world-navigation";

export const DEFAULT_FORMATION_RESIDENT_CAP = 48;
export const DEFAULT_FORMATION_RESIDENCY_RADIUS = 256;
export const DEFAULT_FORMATION_RESIDENCY_HYSTERESIS = 64;
/** On-screen objects at least this tall are never shown as proxy boxes. */
export const FORMATION_PROMINENT_PROJECTED_PX = 24;
export const DESKTOP_FORMATION_RESIDENT_CEILING = 96;
export const COARSE_POINTER_FORMATION_RESIDENT_CEILING = 64;

/**
 * Hard memory ceiling for full formations. Prominent on-screen objects may
 * exceed the soft cap up to it; devices reporting 2 GB or less get none.
 */
export function formationResidentCeiling(
  device: Readonly<{ coarsePointer: boolean; deviceMemory?: number }>,
): number {
  if (
    typeof device.deviceMemory === "number" &&
    Number.isFinite(device.deviceMemory) &&
    device.deviceMemory <= 2
  )
    return DEFAULT_FORMATION_RESIDENT_CAP;
  return device.coarsePointer
    ? COARSE_POINTER_FORMATION_RESIDENT_CEILING
    : DESKTOP_FORMATION_RESIDENT_CEILING;
}

/**
 * Approximate on-screen height in CSS pixels of a world-space box seen by a
 * perspective camera: its bounding sphere's projected diameter. A camera
 * inside the sphere sees it as filling the view.
 */
export function formationProjectedSizePx(
  bounds: Readonly<{ center: WorldNavigationVec3; size: WorldNavigationVec3 }>,
  cameraPosition: WorldNavigationVec3,
  verticalFovDegrees: number,
  viewportHeight: number,
): number {
  const radius = Math.hypot(...bounds.size) / 2;
  const distance = Math.hypot(
    bounds.center[0] - cameraPosition[0],
    bounds.center[1] - cameraPosition[1],
    bounds.center[2] - cameraPosition[2],
  );
  const tangent = Math.tan((verticalFovDegrees * Math.PI) / 360);
  if (
    !Number.isFinite(radius) ||
    !Number.isFinite(distance) ||
    !(tangent > 0) ||
    !(viewportHeight > 0)
  )
    return 0;
  if (distance <= radius) return Number.POSITIVE_INFINITY;
  return (radius / (distance * tangent)) * viewportHeight;
}

export type FormationResidencyCandidate = Readonly<{
  id: string;
  stage: "seed" | "coarse" | "ready";
  /** Resolved world-space center, including any parent-group transforms. */
  worldCenter?: WorldNavigationVec3;
}>;

export type FormationResidencyReason =
  | "resident-selected"
  | "resident-visible"
  | "resident-prominent"
  | "resident-retained"
  | "resident-near"
  | "placeholder-invalid-center"
  | "placeholder-outside-radius"
  | "placeholder-capacity"
  | "not-ready";

export type FormationResidencyOptions = Readonly<{
  candidates: readonly FormationResidencyCandidate[];
  focus: WorldNavigationVec3;
  visibleIds?: ReadonlySet<string>;
  /** Visible candidates large enough on screen that a proxy box would show. */
  prominentIds?: ReadonlySet<string>;
  /**
   * Candidates that rank with the prominent while visible, however small on
   * screen: collectibles and goals, whose glint and ground ring a proxy box
   * cannot show, and catalog copies drawn in one instanced batch, which cost
   * a matrix rather than a mesh.
   */
  preferredIds?: ReadonlySet<string>;
  selectedIds?: ReadonlySet<string>;
  previousResidentIds?: ReadonlySet<string>;
  /** Soft budget for full formations. */
  maxResidents?: number;
  /** Ceiling that selected and prominent visible candidates may fill. */
  hardMaxResidents?: number;
  radius?: number;
  hysteresisDistance?: number;
}>;

export type FormationResidencySelection = Readonly<{
  /** Ready entities that should keep their full mesh, texture, and asset lease. */
  residentIds: ReadonlySet<string>;
  /** Ready entities that can use a lightweight renderer placeholder. */
  placeholderIds: ReadonlySet<string>;
  /** Includes `not-ready` entries so the caller can keep forming work separate. */
  reasonById: ReadonlyMap<string, FormationResidencyReason>;
  capacity: number;
  readyCount: number;
  residentCount: number;
  placeholderCount: number;
  invalidCenterCount: number;
  focusValid: boolean;
}>;

type ScoredCandidate = {
  id: string;
  distance: number;
  /** Selected, prominent visible, other visible, then everything else. */
  priority: 0 | 1 | 2 | 3;
  wasResident: boolean;
  effectiveDistance: number;
};

const FALLBACK_FOCUS: WorldNavigationVec3 = [0, 0, 0];
const MAX_OPTION_DISTANCE = 1_000_000_000;

function finiteVec3(value: unknown): value is WorldNavigationVec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((component) => Number.isFinite(component))
  );
}

function nonnegativeOption(
  value: number | undefined,
  fallback: number,
): number {
  if (value === undefined) return fallback;
  return Number.isFinite(value) && value >= 0
    ? Math.min(value, MAX_OPTION_DISTANCE)
    : fallback;
}

function residentCap(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value))
    return DEFAULT_FORMATION_RESIDENT_CAP;
  return Math.max(0, Math.floor(Math.min(value, Number.MAX_SAFE_INTEGER)));
}

function lexicalCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Selects a stable, bounded set of ready formations for full renderer resources.
 * Non-ready entities are reported separately and never consume this budget.
 */
export function selectFormationResidents(
  options: FormationResidencyOptions,
): FormationResidencySelection {
  const focusValid = finiteVec3(options.focus);
  const focus = focusValid ? options.focus : FALLBACK_FOCUS;
  const capacity = residentCap(options.maxResidents);
  const hardCapacity =
    options.hardMaxResidents === undefined
      ? capacity
      : Math.max(capacity, residentCap(options.hardMaxResidents));
  const radius = nonnegativeOption(
    options.radius,
    DEFAULT_FORMATION_RESIDENCY_RADIUS,
  );
  const hysteresis = nonnegativeOption(
    options.hysteresisDistance,
    DEFAULT_FORMATION_RESIDENCY_HYSTERESIS,
  );
  const outerRadius = Math.min(MAX_OPTION_DISTANCE, radius + hysteresis);
  const residentIds = new Set<string>();
  const placeholderIds = new Set<string>();
  const reasonById = new Map<string, FormationResidencyReason>();
  const scored: ScoredCandidate[] = [];
  let readyCount = 0;
  let invalidCenterCount = 0;

  for (const candidate of options.candidates) {
    if (candidate.stage !== "ready") {
      reasonById.set(candidate.id, "not-ready");
      continue;
    }
    readyCount += 1;
    if (!finiteVec3(candidate.worldCenter)) {
      invalidCenterCount += 1;
      reasonById.set(candidate.id, "placeholder-invalid-center");
      placeholderIds.add(candidate.id);
      continue;
    }
    const distance = Math.hypot(
      candidate.worldCenter[0] - focus[0],
      candidate.worldCenter[1] - focus[1],
      candidate.worldCenter[2] - focus[2],
    );
    if (!Number.isFinite(distance)) {
      invalidCenterCount += 1;
      reasonById.set(candidate.id, "placeholder-invalid-center");
      placeholderIds.add(candidate.id);
      continue;
    }

    const selected = options.selectedIds?.has(candidate.id) === true;
    const visible = options.visibleIds?.has(candidate.id) === true;
    const prominent =
      visible &&
      (options.prominentIds?.has(candidate.id) === true ||
        options.preferredIds?.has(candidate.id) === true);
    const wasResident = options.previousResidentIds?.has(candidate.id) === true;
    if (
      !selected &&
      !visible &&
      distance > radius &&
      !(wasResident && distance <= outerRadius)
    ) {
      reasonById.set(candidate.id, "placeholder-outside-radius");
      placeholderIds.add(candidate.id);
      continue;
    }

    scored.push({
      id: candidate.id,
      distance,
      priority: selected ? 0 : prominent ? 1 : visible ? 2 : 3,
      wasResident,
      effectiveDistance: Math.max(0, distance - (wasResident ? hysteresis : 0)),
    });
  }

  scored.sort(
    (left, right) =>
      left.priority - right.priority ||
      left.effectiveDistance - right.effectiveDistance ||
      Number(right.wasResident) - Number(left.wasResident) ||
      left.distance - right.distance ||
      lexicalCompare(left.id, right.id),
  );

  for (const candidate of scored) {
    // Never swap something plainly on screen for a box, until the hard
    // ceiling: prominent candidates sort first and may exceed the soft cap.
    if (
      residentIds.size < capacity ||
      (candidate.priority <= 1 && residentIds.size < hardCapacity)
    ) {
      residentIds.add(candidate.id);
      reasonById.set(
        candidate.id,
        candidate.priority === 0
          ? "resident-selected"
          : candidate.priority === 1
            ? "resident-prominent"
            : candidate.priority === 2
              ? "resident-visible"
              : candidate.wasResident
                ? "resident-retained"
                : "resident-near",
      );
    } else {
      placeholderIds.add(candidate.id);
      reasonById.set(candidate.id, "placeholder-capacity");
    }
  }

  // Map/Set iteration remains deterministic even if the input candidate order changes.
  const sortedReasons = new Map(
    [...reasonById.entries()].sort(([left], [right]) =>
      lexicalCompare(left, right),
    ),
  );
  const sortedPlaceholders = new Set([...placeholderIds].sort(lexicalCompare));

  return {
    residentIds,
    placeholderIds: sortedPlaceholders,
    reasonById: sortedReasons,
    capacity,
    readyCount,
    residentCount: residentIds.size,
    placeholderCount: sortedPlaceholders.size,
    invalidCenterCount,
    focusValid,
  };
}
