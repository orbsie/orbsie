import {
  applyWorldNavigationCommand,
  worldNavigationBoundsInsideFrame,
  worldNavigationSafeViewportTarget,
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

/**
 * The open world lost its last object outside a build, as when its first
 * build is undone. Nothing is left to frame, so the view returns to the
 * parcel's default framing, as for a new world.
 */
export function isProjectEmptiedFrame(
  previous: InitialProjectFrameLifecycle,
  current: InitialProjectFrameLifecycle,
) {
  return (
    previous.projectId === current.projectId &&
    previous.phase === "editing" &&
    current.phase === "editing" &&
    !previous.building &&
    !current.building &&
    previous.entityCount > 0 &&
    current.entityCount === 0
  );
}

/**
 * The editor mounts showing a populated world that is already open, as on a
 * reload that restores the saved world before the canvas loads. It frames
 * that world once, like a world opened from the planet.
 */
export function isExistingProjectFrameMount(
  current: InitialProjectFrameLifecycle,
  playing: boolean,
) {
  return current.phase === "editing" && !playing && current.entityCount > 0;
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
  /**
   * Allow a frame_content that re-centers on the new objects when zooming
   * out is not enough. Defaults to true; a follow-up edit only zooms out.
   */
  recenter?: boolean;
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
    if (input.recenter === false) return undefined;
    const command: WorldNavigationCommand = {
      type: "frame_content",
      committedEntityBounds: [union],
      viewportAspect: input.viewportAspect,
      verticalFovRadians: input.verticalFovRadians,
      frameViewport: input.frameViewport,
      minimumDistance,
      // Only re-center and zoom out as far as the new objects need, however
      // small they are.
      minimumFramedSize: 0,
    };
    // Content that cannot fit within the zoom limits is left alone rather
    // than reported: following is a courtesy, not a user request.
    applyWorldNavigationCommand(input.navigation, command);
    return command;
  } catch {
    return undefined;
  }
}

export type FollowConstructionPlanInput = Readonly<{
  /** Current authoritative (goal) navigation. */
  navigation: WorldNavigationState;
  /** The user has moved this project's view, during this build or before. */
  userNavigated: boolean;
  /** The build started from an empty world: a new world's first build. */
  newWorld: boolean;
  /** Following already re-centered this build on its new objects. */
  recentered: boolean;
  /** World bounds of entities reserved or committed during this build. */
  bounds: readonly WorldNavigationBounds[];
  viewportAspect: number;
  verticalFovRadians: number;
  /** Unobscured canvas rectangle from measureEditorFrameViewport. */
  frameViewport: WorldNavigationFrameViewport;
}>;

export type FollowConstructionPlan = Readonly<{
  /** Puts a new world's parcel center in the middle of the safe rectangle. */
  centering?: WorldNavigationCommand;
  /** Brings hidden new objects into the safe rectangle. */
  follow?: WorldNavigationCommand;
}>;

/** Parcel offset from the safe center, as a fraction of view distance. */
const FOLLOW_CENTER_TOLERANCE = 0.01;
const PARCEL_CENTER: WorldNavigationBounds = {
  min: [0, 0, 0],
  max: [0, 0, 0],
};

/**
 * What following construction does next. A view the user has moved in this
 * project is never touched. A new world first centers its parcel in the
 * unobscured canvas (the descent lands there), then follows its objects by
 * zooming out or, if that is not enough, re-centering on them. A follow-up
 * edit to an existing world only zooms out, so a view that frames part of the
 * world is not pulled elsewhere.
 */
export function planFollowConstruction(
  input: FollowConstructionPlanInput,
): FollowConstructionPlan {
  if (input.userNavigated) return {};
  const projection = {
    viewportAspect: input.viewportAspect,
    verticalFovRadians: input.verticalFovRadians,
    frameViewport: input.frameViewport,
  };
  let basis = input.navigation;
  let centering: WorldNavigationCommand | undefined;
  if (input.newWorld && !input.recentered) {
    try {
      const target = worldNavigationSafeViewportTarget(
        basis,
        [0, 0, 0],
        input.viewportAspect,
        input.verticalFovRadians,
        input.frameViewport,
      );
      const offset = Math.hypot(
        target[0] - basis.target[0],
        target[1] - basis.target[1],
        target[2] - basis.target[2],
      );
      if (offset > FOLLOW_CENTER_TOLERANCE * basis.distance) {
        // The same image-plane shift at the current distance, as a command.
        const command: WorldNavigationCommand = {
          type: "frame_content",
          committedEntityBounds: [PARCEL_CENTER],
          ...projection,
          minimumDistance: basis.distance,
          minimumFramedSize: 0,
        };
        basis = applyWorldNavigationCommand(basis, command);
        centering = command;
      }
    } catch {
      basis = input.navigation;
      centering = undefined;
    }
  }
  const follow = followConstructionCommand({
    navigation: basis,
    bounds: input.bounds,
    ...projection,
    recenter: input.newWorld,
  });
  return { centering, follow };
}
