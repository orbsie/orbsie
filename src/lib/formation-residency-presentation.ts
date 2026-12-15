import type { Entity } from "./protocol";
import {
  selectFormationResidents,
  type FormationResidencySelection,
} from "./formation-residency";
import type { WorldNavigationVec3 } from "./world-navigation";
import type { WorldNavigationBounds } from "./world-navigation";

export type FormationProxyVisualBounds = Readonly<{
  center: WorldNavigationVec3;
  size: WorldNavigationVec3;
}>;

export type FormationProxyResolvedNode = Readonly<{
  worldMatrix: Readonly<{ elements: readonly number[] }>;
  worldPosition: WorldNavigationVec3;
}>;

export type FormationProxyReviewSnapshot = Readonly<{
  ready: boolean;
  pending: boolean;
  failed: false;
  renderedRevision: number;
}>;

/** Offscreen completed proxies need no draw; visible ones wait for this revision. */
export function formationProxyReviewSnapshot(
  currentRevision: number,
  drawnRevision: number | undefined,
  visible: boolean,
): FormationProxyReviewSnapshot {
  const ready = !visible || drawnRevision === currentRevision;
  return {
    ready,
    pending: !ready,
    failed: false,
    renderedRevision: ready ? currentRevision : (drawnRevision ?? -1),
  };
}

/**
 * Place a proxy from resolved world-space AABB data. If geometry bounds are
 * unavailable, conservatively bound a unit proxy by the resolved affine
 * transform's axis extents, including rotation, scale, and shear.
 */
export function formationProxyVisualBounds(
  bounds: WorldNavigationBounds | undefined,
  sceneNode: FormationProxyResolvedNode | undefined,
): FormationProxyVisualBounds | undefined {
  if (
    bounds &&
    Array.isArray(bounds.min) &&
    bounds.min.length === 3 &&
    Array.isArray(bounds.max) &&
    bounds.max.length === 3 &&
    bounds.min.every(Number.isFinite) &&
    bounds.max.every(Number.isFinite) &&
    bounds.min.every((value, axis) => value <= bounds.max[axis])
  ) {
    const size = bounds.min.map((value, axis) =>
      Math.max(0.12, bounds.max[axis] - value),
    ) as unknown as WorldNavigationVec3;
    const center = bounds.min.map(
      (value, axis) => value + (bounds.max[axis] - value) / 2,
    ) as unknown as WorldNavigationVec3;
    if ([...center, ...size].every(Number.isFinite)) return { center, size };
  }

  const matrix = sceneNode?.worldMatrix.elements;
  const center = sceneNode?.worldPosition;
  if (
    !matrix ||
    matrix.length < 16 ||
    !matrix.every(Number.isFinite) ||
    !Array.isArray(center) ||
    center.length !== 3 ||
    !center.every(Number.isFinite)
  )
    return undefined;
  const size: WorldNavigationVec3 = [
    2 *
      Math.max(
        0.75,
        Math.abs(matrix[0]) + Math.abs(matrix[4]) + Math.abs(matrix[8]),
      ),
    2 *
      Math.max(
        0.75,
        Math.abs(matrix[1]) + Math.abs(matrix[5]) + Math.abs(matrix[9]),
      ),
    2 *
      Math.max(
        0.75,
        Math.abs(matrix[2]) + Math.abs(matrix[6]) + Math.abs(matrix[10]),
      ),
  ];
  return [...center, ...size].every(Number.isFinite)
    ? { center, size }
    : undefined;
}

export const PLAYBACK_RESIDENCY_HORIZONTAL_CELL = 128;
export const PLAYBACK_RESIDENCY_VERTICAL_CELL = 16;

/** Coarse focus changes keep playback residency selection off the frame loop. */
export function playbackFormationResidencyFocusCell(
  position: WorldNavigationVec3,
): { key: string; focus: WorldNavigationVec3 } {
  const finitePosition =
    Array.isArray(position) &&
    position.length === 3 &&
    position.every(Number.isFinite)
      ? position
      : ([0, 0.5, 5] as const);
  const xCell = Math.floor(
    finitePosition[0] / PLAYBACK_RESIDENCY_HORIZONTAL_CELL,
  );
  const yCell = Math.floor(
    finitePosition[1] / PLAYBACK_RESIDENCY_VERTICAL_CELL,
  );
  const zCell = Math.floor(
    finitePosition[2] / PLAYBACK_RESIDENCY_HORIZONTAL_CELL,
  );
  return {
    key: `${xCell}:${yCell}:${zCell}`,
    focus: [
      (xCell + 0.5) * PLAYBACK_RESIDENCY_HORIZONTAL_CELL,
      (yCell + 0.5) * PLAYBACK_RESIDENCY_VERTICAL_CELL,
      (zCell + 0.5) * PLAYBACK_RESIDENCY_HORIZONTAL_CELL,
    ],
  };
}

/** Playback residency follows the player once it has moved this far. */
export const PLAYBACK_RESIDENCY_REFRESH_DISTANCE = 4;

/**
 * Throttled playback focus: the player's own position, refreshed only after
 * it moves PLAYBACK_RESIDENCY_REFRESH_DISTANCE, so visibility is judged from
 * (nearly) the real follow camera without re-selecting on every tick.
 */
export function playbackFormationResidencyFocus(
  position: WorldNavigationVec3,
  current: WorldNavigationVec3 | undefined,
): WorldNavigationVec3 {
  const finite =
    Array.isArray(position) &&
    position.length === 3 &&
    position.every(Number.isFinite);
  if (!finite) return current ?? [0, 0.5, 5];
  if (
    current &&
    Math.hypot(
      position[0] - current[0],
      position[1] - current[1],
      position[2] - current[2],
    ) < PLAYBACK_RESIDENCY_REFRESH_DISTANCE
  )
    return current;
  return [position[0], position[1], position[2]];
}

export type FormationResidencyPresentationCandidate = Readonly<{
  id: string;
  stage: Entity["stage"];
  recipeIdentity: string;
  completedRecipeIdentity?: string;
  /**
   * The recipe's shape (formationRecipeShape), and the shape its last
   * completed recipe had. A proxy box draws the entity's current colour, so
   * an entity whose shape has completed needs no full formation for a new
   * colour alone.
   */
  shapeIdentity?: string;
  completedShapeIdentity?: string;
  /** A resolved, finite world-space center is required to place a proxy. */
  worldCenter?: WorldNavigationVec3;
}>;

export type FormationResidencyPresentationOptions = Readonly<{
  candidates: readonly FormationResidencyPresentationCandidate[];
  focus: WorldNavigationVec3;
  visibleIds?: ReadonlySet<string>;
  prominentIds?: ReadonlySet<string>;
  /** Visible ones rank with the prominent; see selectFormationResidents. */
  preferredIds?: ReadonlySet<string>;
  selectedId?: string;
  previousResidentIds?: ReadonlySet<string>;
  requiredFullIds?: ReadonlySet<string>;
  maxResidents?: number;
  hardMaxResidents?: number;
  enabled?: boolean;
}>;

export type FormationResidencyPresentation = Readonly<{
  /** Formations that must stay mounted, including pending and unknown bounds. */
  fullFormationIds: ReadonlySet<string>;
  /** Completed, nonresident entities represented by cheap renderer proxies. */
  proxyIds: ReadonlySet<string>;
  /** Completed recipes admitted to the bounded full-resource budget. */
  residentIds: ReadonlySet<string>;
  selection: FormationResidencySelection;
}>;

const EMPTY_SELECTION = selectFormationResidents({
  candidates: [],
  focus: [0, 0, 0],
});

/**
 * Applies the residency budget only to ready, completed recipes (or recolors
 * of completed shapes) with a usable proxy center. Every other entity stays
 * on the full Formation path.
 */
export function selectFormationResidencyPresentation(
  options: FormationResidencyPresentationOptions,
): FormationResidencyPresentation {
  const fullFormationIds = new Set<string>();
  const eligible: FormationResidencyPresentationCandidate[] = [];

  for (const candidate of options.candidates) {
    const hasFiniteCenter =
      Array.isArray(candidate.worldCenter) &&
      candidate.worldCenter.length === 3 &&
      candidate.worldCenter.every(Number.isFinite);
    if (
      !options.enabled ||
      options.requiredFullIds?.has(candidate.id) ||
      candidate.stage !== "ready" ||
      (candidate.completedRecipeIdentity !== candidate.recipeIdentity &&
        (candidate.shapeIdentity === undefined ||
          candidate.completedShapeIdentity !== candidate.shapeIdentity)) ||
      !hasFiniteCenter
    ) {
      fullFormationIds.add(candidate.id);
      continue;
    }
    eligible.push(candidate);
  }

  if (!options.enabled) {
    return {
      fullFormationIds,
      proxyIds: new Set(),
      residentIds: new Set(),
      selection: EMPTY_SELECTION,
    };
  }

  const selection = selectFormationResidents({
    candidates: eligible.map(({ id, stage, worldCenter }) => ({
      id,
      stage,
      worldCenter,
    })),
    focus: options.focus,
    visibleIds: options.visibleIds,
    prominentIds: options.prominentIds,
    preferredIds: options.preferredIds,
    selectedIds: options.selectedId ? new Set([options.selectedId]) : undefined,
    previousResidentIds: options.previousResidentIds,
    maxResidents: options.maxResidents,
    hardMaxResidents: options.hardMaxResidents,
  });
  for (const id of selection.residentIds) fullFormationIds.add(id);

  return {
    fullFormationIds,
    proxyIds: selection.placeholderIds,
    residentIds: selection.residentIds,
    selection,
  };
}

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/** Play refreshes residency for housekeeping after this much travel. */
export const PLAYBACK_RESIDENCY_COMMIT_DISTANCE = 32;

/**
 * Whether play must re-render the Scene for a new follow focus. Scene
 * renders are costly, so only an on-screen improvement is urgent: a proxy
 * box that is prominent from the new view becoming its model. Every other
 * difference (off-screen promotions, demotions that free memory) waits
 * until the focus is PLAYBACK_RESIDENCY_COMMIT_DISTANCE from the one shown.
 * The shown presentation already respects the hard ceiling, so waiting
 * never exceeds it.
 */
export function playbackResidencyNeedsCommit(
  next: FormationResidencyPresentation,
  shown: FormationResidencyPresentation,
  nextProminentIds: ReadonlySet<string>,
  travelled: number,
): boolean {
  for (const id of next.residentIds)
    if (shown.proxyIds.has(id) && nextProminentIds.has(id)) return true;
  if (travelled < PLAYBACK_RESIDENCY_COMMIT_DISTANCE) return false;
  return !(
    sameIds(next.fullFormationIds, shown.fullFormationIds) &&
    sameIds(next.residentIds, shown.residentIds) &&
    sameIds(next.proxyIds, shown.proxyIds)
  );
}

/** A promoted proxy is released after this long even if nothing reports. */
export const FORMATION_PROXY_HANDOFF_TIMEOUT_MS = 10_000;

export type FormationProxyHandoffs = Readonly<{
  projectId: string;
  /** Entity id to the time its proxy started covering the promotion. */
  startedAt: ReadonlyMap<string, number>;
}>;

/**
 * WebGL counterpart of the software renderer's displayed-lease rule: a proxy
 * that was on screen keeps drawing after its entity is promoted to a full
 * resident formation, until that formation shows real geometry (an asset
 * lease loads asynchronously). Handoffs end when the entity is no longer a
 * resident or the project changes. Returns `current` when nothing changes.
 */
export function reconcileFormationProxyHandoffs(
  current: FormationProxyHandoffs,
  options: Readonly<{
    projectId: string;
    /** Proxies drawn in the previous presentation of the same project. */
    shownProxyIds: ReadonlySet<string> | undefined;
    residentIds: ReadonlySet<string>;
    nowMs: number;
    /**
     * Entities whose formation loads its geometry after mounting (asset
     * leases). Others draw in their first frame and need no handoff, which
     * would only cost a second Scene render. Omitted: every entity.
     */
    asyncIds?: ReadonlySet<string>;
  }>,
): FormationProxyHandoffs {
  if (current.projectId !== options.projectId)
    return { projectId: options.projectId, startedAt: new Map() };
  let next: Map<string, number> | undefined;
  for (const id of current.startedAt.keys())
    if (!options.residentIds.has(id)) {
      next ??= new Map(current.startedAt);
      next.delete(id);
    }
  for (const id of options.shownProxyIds ?? [])
    if (
      options.residentIds.has(id) &&
      !current.startedAt.has(id) &&
      (options.asyncIds?.has(id) ?? true)
    ) {
      next ??= new Map(current.startedAt);
      next.set(id, options.nowMs);
    }
  return next ? { projectId: current.projectId, startedAt: next } : current;
}

/** Ends handoffs whose formation now draws (or failed), or that timed out. */
export function releaseFormationProxyHandoffs(
  current: FormationProxyHandoffs,
  formationDisplayed: (id: string) => boolean,
  nowMs: number,
  timeoutMs = FORMATION_PROXY_HANDOFF_TIMEOUT_MS,
): FormationProxyHandoffs {
  let next: Map<string, number> | undefined;
  for (const [id, startedAt] of current.startedAt)
    if (formationDisplayed(id) || !(nowMs - startedAt < timeoutMs)) {
      next ??= new Map(current.startedAt);
      next.delete(id);
    }
  return next ? { projectId: current.projectId, startedAt: next } : current;
}
