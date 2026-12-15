import {
  applyWorldNavigationCommand,
  worldNavigationBoundsInsideFrame,
  type WorldNavigationBounds,
  type WorldNavigationCommand,
  type WorldNavigationFrameViewport,
  type WorldNavigationState,
  type WorldNavigationVec2,
  type WorldNavigationVec3,
} from "./world-navigation";

export type InitialProjectFramePhase = "landing" | "descending" | "editing";

export type InitialProjectFrameLifecycle = Readonly<{
  projectId: string;
  phase: InitialProjectFramePhase;
  building: boolean;
  entityCount: number;
}>;

export type InitialProjectFrameAttempt = {
  projectId: string;
  userNavigated: boolean;
};

export type InitialProjectFrameSettlement = Readonly<{
  projectId: string;
  phase: InitialProjectFramePhase;
  building: boolean;
  playing: boolean;
  hasError: boolean;
  hasRecovery: boolean;
  hasCommittedBounds: boolean;
  userNavigated: boolean;
}>;

export function isInitialProjectFrameBuildStart(
  previous: InitialProjectFrameLifecycle,
  current: InitialProjectFrameLifecycle,
) {
  return (
    previous.projectId !== current.projectId &&
    previous.phase === "landing" &&
    !previous.building &&
    current.phase === "descending" &&
    current.building &&
    current.entityCount === 0
  );
}

export function isExistingProjectFrameOpen(
  previous: InitialProjectFrameLifecycle,
  current: InitialProjectFrameLifecycle,
) {
  return (
    previous.projectId !== current.projectId &&
    current.phase === "editing" &&
    !current.building &&
    current.entityCount > 0
  );
}

export function initialProjectFrameSettlement(
  attempt: InitialProjectFrameAttempt,
  current: InitialProjectFrameSettlement,
): "wait" | "frame" | "discard" {
  if (
    attempt.projectId !== current.projectId ||
    current.phase === "landing" ||
    current.playing ||
    current.userNavigated
  )
    return "discard";
  if (current.building) return "wait";
  if ((current.hasError || current.hasRecovery) && !current.hasCommittedBounds)
    return "discard";
  return current.hasCommittedBounds ? "frame" : "discard";
}

export type FollowConstructionInput = Readonly<{
  /** Current authoritative (goal) navigation. */
  navigation: WorldNavigationState;
  /** World bounds of entities reserved or committed during this build. */
  bounds: readonly WorldNavigationBounds[];
  viewportAspect: number;
  verticalFovRadians: number;
  /** Unobscured canvas rectangle from measureEditorFrameViewport. */
  frameViewport: WorldNavigationFrameViewport;
  /** Authored composition distance the camera must not move inside of. */
  minimumDistance?: number;
}>;

/** Largest zoom-out that following tries before it re-centers instead. */
const FOLLOW_MAX_ZOOM_OUT = 3;
const FOLLOW_ZOOM_STEP = 1.1;
/** Margin (normalized device units) a follow move leaves for the next one. */
const FOLLOW_FIT_INSET = 0.06;

/**
 * While a world builds, keep its new objects in the unobscured part of the
 * canvas without fighting the view. When every new object already projects
 * inside the safe rectangle nothing happens. Otherwise following first
 * zooms out about the middle of the safe rectangle, which keeps what is
 * centered there in place (such as a new world's parcel), and only when a
 * modest zoom-out is not enough does a frame_content re-center the new
 * objects. Either way the distance never shrinks, so following can only zoom
 * out or re-center, and its margin leaves room before the next move
 * (hysteresis).
 */
export function followConstructionCommand(
  input: FollowConstructionInput,
): WorldNavigationCommand | undefined {
  const bounds = input.bounds.filter(
    (candidate) =>
      candidate &&
      candidate.min.every(Number.isFinite) &&
      candidate.max.every(Number.isFinite),
  );
  if (!bounds.length) return undefined;
  const union: WorldNavigationBounds = {
    min: [0, 1, 2].map((axis) =>
      Math.min(...bounds.map((box) => box.min[axis])),
    ) as unknown as WorldNavigationVec3,
    max: [0, 1, 2].map((axis) =>
      Math.max(...bounds.map((box) => box.max[axis])),
    ) as unknown as WorldNavigationVec3,
  };
  try {
    if (
      worldNavigationBoundsInsideFrame(
        input.navigation,
        union,
        input.viewportAspect,
        input.verticalFovRadians,
        input.frameViewport,
      )
    )
      return undefined;
    const minimumDistance = Math.max(
      input.navigation.distance,
      input.minimumDistance ?? 0,
    );
    const rect = input.frameViewport;
    const anchor: WorldNavigationVec2 = [
      (rect.left + rect.right) / 2,
      (rect.top + rect.bottom) / 2,
    ];
    for (
      let factor = FOLLOW_ZOOM_STEP;
      factor <= FOLLOW_MAX_ZOOM_OUT;
      factor *= FOLLOW_ZOOM_STEP
    ) {
      const zoom: WorldNavigationCommand = {
        type: "transform_view",
        factor,
        rotation: 0,
        from: anchor,
        to: anchor,
        viewportAspect: input.viewportAspect,
        verticalFovRadians: input.verticalFovRadians,
        planeHeight: 0,
      };
      const zoomed = applyWorldNavigationCommand(input.navigation, zoom);
      if (zoomed.distance <= input.navigation.distance) break;
      if (
        zoomed.distance >= minimumDistance &&
        worldNavigationBoundsInsideFrame(
          zoomed,
          union,
          input.viewportAspect,
          input.verticalFovRadians,
          rect,
          FOLLOW_FIT_INSET,
        )
      )
        return zoom;
    }
    const command: WorldNavigationCommand = {
      type: "frame_content",
      committedEntityBounds: [union],
      viewportAspect: input.viewportAspect,
      verticalFovRadians: input.verticalFovRadians,
      frameViewport: input.frameViewport,
      minimumDistance,
    };
    // Content that cannot fit within the zoom limits is left alone rather
    // than reported: following is a courtesy, not a user request.
    applyWorldNavigationCommand(input.navigation, command);
    return command;
  } catch {
    return undefined;
  }
}
