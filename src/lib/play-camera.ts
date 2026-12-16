import {
  PLAY_FRAMING_GOAL_EDGE,
  PLAY_FRAMING_MODEL,
  WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
  WORLD_NAVIGATION_LIMITS,
  WORLD_NAVIGATION_PLAY_MAX_ELEVATION_RADIANS,
  createWorldNavigationState,
  worldNavigationAnchoredTarget,
  worldNavigationFollowState,
  worldNavigationPlayAnchor,
  worldNavigationPlayAspect,
  worldNavigationPlayAvatarDistance,
  worldNavigationPlayDistance,
  worldNavigationPlayFrame,
  worldNavigationPlayMinimumDistance,
  type WorldNavigationBounds,
  type WorldNavigationFrameViewport,
  type WorldNavigationPlayFraming,
  type WorldNavigationState,
  type WorldNavigationVec3,
  type WorldNavigationViewportSize,
} from "./world-navigation";

/**
 * The Play camera both renderers draw: worldNavigationFollowState's view
 * (the avatar at the play anchor of the unobscured frame, at the play
 * distance), plus two eased adjustments that need memory between frames.
 *
 * - Look-ahead: in a portrait frame, the avatar slides within the lower
 *   part of the frame (and the camera backs off, while the avatar keeps
 *   PLAY_AVATAR_MIN_PIXELS) so the current objective within
 *   PLAY_OBJECTIVE_RADIUS reads on screen.
 * - Line of sight: about ten times a second the segments from the camera to
 *   the avatar's chest and head are tested against the world's entity
 *   boxes. When one is blocked the camera pulls in along the view axis or
 *   rises toward the steepest elevation until both are clear; it lets go
 *   slowly once the view behind is clear again. The test reuses fixed
 *   scratch state, so it allocates nothing.
 *
 * Heading never changes: movement keys keep their basis.
 */

/** The current objective guides the portrait view within this distance. */
export const PLAY_OBJECTIVE_RADIUS = 25;
/** Line-of-sight tests per second of play. */
export const PLAY_OCCLUSION_CHECKS_PER_SECOND = 10;
/**
 * Heights above the player position (the capsule centre) that must show:
 * with the lower one in sight behind a level edge, the top two thirds of
 * the drawn avatar (feet 0.4 m below the centre, head 0.56 m above) show,
 * and its wider body keeps well over half its pixels in view.
 */
export const PLAY_OCCLUSION_SIGHT_HEIGHTS = [-0.1, 0.42] as const;
/** The steepest elevation the camera rises to. */
const PLAY_MAX_ELEVATION = WORLD_NAVIGATION_PLAY_MAX_ELEVATION_RADIANS;
/**
 * Pull-in and rise candidates, least change first: each pair is the share
 * of the play distance kept and how far the camera rises toward
 * PLAY_MAX_ELEVATION. When none sees the avatar the last one is used.
 */
const OCCLUSION_CANDIDATES = [
  1, 0, 1, 0.4, 1, 1, 0.75, 0, 0.75, 0.4, 0.75, 1, 0.55, 0.4, 0.55, 1, 0.4, 1,
  0.28, 1,
] as const;
/** A box must be at least this thick to hide half the avatar. */
const OCCLUDER_MIN_SIZE = 0.3;
/** Boxes this close around a sight point are the avatar's own surroundings. */
const SIGHT_POINT_CLEARANCE = 0.05;
/** The last stretch of a sight line, next to the avatar, is not tested. */
const SIGHT_END_CLEARANCE = 0.3;
/** Easing rates (1/s): look-ahead, pulling in or rising, letting go. */
const LOOK_AHEAD_RATE = 2.5;
const OCCLUSION_IN_RATE = 18;
const OCCLUSION_OUT_RATE = 2.5;
/** Where a portrait avatar may slide for look-ahead, as shares of the frame. */
const LOOK_AHEAD_SIDE = 0.6;
const LOOK_AHEAD_LOW = 0.12;
const LOOK_AHEAD_HIGH = 0.45;

/** Entity boxes that can hide the avatar, packed min xyz then max xyz. */
export type PlayCameraOccluders = Readonly<{
  boxes: Float64Array;
  count: number;
}>;

/**
 * Pack the world boxes that can hide the avatar. Pass static bounds (not
 * swept motion) of the entities that stay put; boxes thinner than
 * OCCLUDER_MIN_SIZE on every axis are left out.
 */
export function playCameraOccluders(
  bounds: Iterable<WorldNavigationBounds | undefined>,
): PlayCameraOccluders {
  const packed: number[] = [];
  for (const box of bounds) {
    if (!box) continue;
    const { min, max } = box;
    if (
      !Array.isArray(min) ||
      !Array.isArray(max) ||
      ![...min, ...max].every(Number.isFinite) ||
      min.some((value, axis) => value > max[axis])
    )
      continue;
    if (
      max[0] - min[0] < OCCLUDER_MIN_SIZE &&
      max[1] - min[1] < OCCLUDER_MIN_SIZE &&
      max[2] - min[2] < OCCLUDER_MIN_SIZE
    )
      continue;
    packed.push(min[0], min[1], min[2], max[0], max[1], max[2]);
  }
  return { boxes: Float64Array.from(packed), count: packed.length / 6 };
}

/**
 * True when the segment from (ox, oy, oz) along (dx, dy, dz), for t in
 * [0, end], crosses box `index`: the slab test, with no allocation.
 */
function segmentCrossesBox(
  boxes: Float64Array,
  index: number,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  end: number,
): boolean {
  const base = index * 6;
  let near = 0;
  let far = end;
  for (let axis = 0; axis < 3; axis++) {
    const origin = axis === 0 ? ox : axis === 1 ? oy : oz;
    const direction = axis === 0 ? dx : axis === 1 ? dy : dz;
    const low = boxes[base + axis];
    const high = boxes[base + axis + 3];
    if (Math.abs(direction) < 1e-12) {
      if (origin < low || origin > high) return false;
      continue;
    }
    let enter = (low - origin) / direction;
    let leave = (high - origin) / direction;
    if (enter > leave) {
      const swap = enter;
      enter = leave;
      leave = swap;
    }
    if (enter > near) near = enter;
    if (leave < far) far = leave;
    if (near > far) return false;
  }
  return true;
}

/**
 * True when nothing in `occluders` stands between the camera at (cx, cy, cz)
 * and the point (px, py, pz). Boxes around the point itself are skipped:
 * the avatar stands in or on them, and no camera move shows it through.
 */
export function playCameraSightClear(
  occluders: PlayCameraOccluders,
  cx: number,
  cy: number,
  cz: number,
  px: number,
  py: number,
  pz: number,
): boolean {
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (!(length > SIGHT_END_CLEARANCE)) return true;
  const end = 1 - SIGHT_END_CLEARANCE / length;
  const { boxes, count } = occluders;
  for (let index = 0; index < count; index++) {
    const base = index * 6;
    if (
      px >= boxes[base] - SIGHT_POINT_CLEARANCE &&
      px <= boxes[base + 3] + SIGHT_POINT_CLEARANCE &&
      py >= boxes[base + 1] - SIGHT_POINT_CLEARANCE &&
      py <= boxes[base + 4] + SIGHT_POINT_CLEARANCE &&
      pz >= boxes[base + 2] - SIGHT_POINT_CLEARANCE &&
      pz <= boxes[base + 5] + SIGHT_POINT_CLEARANCE
    )
      continue;
    if (segmentCrossesBox(boxes, index, cx, cy, cz, dx, dy, dz, end))
      return false;
  }
  return true;
}

/**
 * The objective the view looks ahead to: the nearest collectible not yet
 * collected, or once none is left the nearest portal, within
 * PLAY_OBJECTIVE_RADIUS of the player.
 */
export function playCameraObjective(
  framing: WorldNavigationPlayFraming | undefined,
  player: WorldNavigationVec3,
  collected: readonly string[] = [],
): WorldNavigationVec3 | undefined {
  if (!framing) return undefined;
  let best: WorldNavigationVec3 | undefined;
  let bestDistance = PLAY_OBJECTIVE_RADIUS;
  let collectibleLeft = false;
  for (const pass of [false, true]) {
    for (const objective of framing.objectives) {
      if (objective.portal !== pass) continue;
      if (!pass && collected.includes(objective.id)) continue;
      if (!pass) collectibleLeft = true;
      const [x, y, z] = objective.position;
      const distance = Math.hypot(x - player[0], y - player[1], z - player[2]);
      if (distance <= bestDistance) {
        best = objective.position;
        bestDistance = distance;
      }
    }
    if (collectibleLeft || best) break;
  }
  return best;
}

type LookAhead = { anchorX: number; anchorY: number; distance: number };

/**
 * The interval of anchor coordinates (along one image axis) that shows an
 * objective at camera-aligned offset `across` and depth `depth` (from the
 * camera) between `low` and `high`, for a camera `distance` from the
 * avatar: from across + a·tan·distance = edge·tan·depth.
 */
function anchorRange(
  across: number,
  depth: number,
  distance: number,
  tangent: number,
  low: number,
  high: number,
): [number, number] {
  return [
    (low * depth * tangent - across) / (tangent * distance),
    (high * depth * tangent - across) / (tangent * distance),
  ];
}

/**
 * Where a portrait view puts the avatar, and how far back it stands, so
 * the objective at `objective` reads inside the frame: the smallest change
 * from the play anchor and distance that does it, within the lower part of
 * the frame and the avatar's minimum size. When nothing fits, the play
 * anchor and distance stay as they are. `elevation` and `pull` are the
 * camera's current rise and pull-in for line of sight, which the view the
 * objective has to fit in is drawn with.
 */
function portraitLookAhead(
  saved: WorldNavigationState,
  elevation: number,
  pull: number,
  player: WorldNavigationVec3,
  objective: WorldNavigationVec3,
  viewport: WorldNavigationViewportSize | undefined,
  frame: WorldNavigationFrameViewport,
  distance: number,
  out: LookAhead,
) {
  const [anchorX, anchorY] = worldNavigationPlayAnchor(viewport);
  out.anchorX = anchorX;
  out.anchorY = anchorY;
  out.distance = distance;
  const sinHeading = Math.sin(saved.heading);
  const cosHeading = Math.cos(saved.heading);
  const sinElevation = Math.sin(elevation);
  const cosElevation = Math.cos(elevation);
  const ox = objective[0] - player[0];
  const oy = objective[1] - player[1];
  const oz = objective[2] - player[2];
  // frameAxes(heading, elevation) of world-navigation.ts.
  const across = ox * cosHeading - oz * sinHeading;
  const up =
    -ox * sinHeading * sinElevation +
    oy * cosElevation -
    oz * cosHeading * sinElevation;
  const ahead =
    -ox * sinHeading * cosElevation -
    oy * sinElevation -
    oz * cosHeading * cosElevation;
  const vertical = Math.tan((43 * Math.PI) / 360);
  const horizontal = vertical * worldNavigationPlayAspect(viewport);
  const centerX = (frame.left + frame.right) / 2;
  const centerY = (frame.bottom + frame.top) / 2;
  const edgeLeft = centerX + PLAY_FRAMING_GOAL_EDGE * (frame.left - centerX);
  const edgeRight = centerX + PLAY_FRAMING_GOAL_EDGE * (frame.right - centerX);
  const edgeBottom =
    centerY + PLAY_FRAMING_GOAL_EDGE * (frame.bottom - centerY);
  const edgeTop = centerY + PLAY_FRAMING_GOAL_EDGE * (frame.top - centerY);
  const halfWidth = (frame.right - frame.left) / 2;
  const height = frame.top - frame.bottom;
  const minX = centerX - LOOK_AHEAD_SIDE * halfWidth;
  const maxX = centerX + LOOK_AHEAD_SIDE * halfWidth;
  const minY = frame.bottom + LOOK_AHEAD_LOW * height;
  const maxY = frame.bottom + LOOK_AHEAD_HIGH * height;
  const editor = Math.max(
    saved.distance,
    worldNavigationPlayMinimumDistance(viewport),
  );
  const reach = Math.max(
    distance,
    Math.min(editor, worldNavigationPlayAvatarDistance(viewport, elevation)),
  );
  for (let step = 0; step <= 4; step++) {
    const candidate = distance + ((reach - distance) * step) / 4;
    const drawn = Math.max(
      WORLD_NAVIGATION_LIMITS.minDistance,
      candidate * pull,
    );
    const depth = drawn + ahead;
    if (depth < 1) continue;
    const [lowX, highX] = anchorRange(
      across,
      depth,
      drawn,
      horizontal,
      edgeLeft,
      edgeRight,
    );
    const [lowY, highY] = anchorRange(
      up,
      depth,
      drawn,
      vertical,
      edgeBottom,
      edgeTop,
    );
    const fromX = Math.max(lowX, minX);
    const toX = Math.min(highX, maxX);
    const fromY = Math.max(lowY, minY);
    const toY = Math.min(highY, maxY);
    if (fromX <= toX && fromY <= toY) {
      out.anchorX = Math.min(toX, Math.max(fromX, anchorX));
      out.anchorY = Math.min(toY, Math.max(fromY, anchorY));
      out.distance = candidate;
      return;
    }
    if (reach === distance) break;
  }
  // Out of reach even at the farthest distance: keep the play view rather
  // than push the avatar aside for an objective that still would not show.
}

/** The elevation `lift` of the way from `elevation` up to the play maximum. */
function liftedElevation(elevation: number, lift: number) {
  return Math.min(
    PLAY_MAX_ELEVATION,
    elevation + Math.max(0, PLAY_MAX_ELEVATION - elevation) * lift,
  );
}

function ease(current: number, goal: number, rate: number, delta: number) {
  return current + (goal - current) * (1 - Math.exp(-rate * delta));
}

export type PlayCameraFrame = Readonly<{
  /** The editor's view, whose heading and elevation Play keeps. */
  saved: WorldNavigationState;
  /** The player's world position (the capsule centre). */
  player: WorldNavigationVec3;
  viewport?: WorldNavigationViewportSize;
  framing?: WorldNavigationPlayFraming;
  /** Collected entity ids, so look-ahead moves on to the next objective. */
  collected?: readonly string[];
  occluders?: PlayCameraOccluders;
  /** Scene seconds since the last frame (0 while paused). */
  delta: number;
  reducedMotion?: boolean;
}>;

export class PlayCamera {
  private started = false;
  private framing: WorldNavigationPlayFraming | undefined;
  private anchorX = 0;
  private anchorY = 0;
  private distance = 0;
  private pull = 1;
  private lift = 0;
  private pullGoal = 1;
  private liftGoal = 0;
  private sinceCheck = 0;
  private readonly lookAhead: LookAhead = {
    anchorX: 0,
    anchorY: 0,
    distance: 0,
  };

  /** The next frame starts a fresh view, with nothing eased. */
  reset() {
    this.started = false;
    this.framing = undefined;
    this.pull = this.pullGoal = 1;
    this.lift = this.liftGoal = 0;
    this.sinceCheck = 0;
  }

  /** How far the line-of-sight adjustment has pulled in and risen. */
  get occlusion(): Readonly<{ pull: number; lift: number }> {
    return { pull: this.pull, lift: this.lift };
  }

  /** The play view to draw this frame. */
  update(frame: PlayCameraFrame): WorldNavigationState {
    const { player, viewport, framing, occluders } = frame;
    const saved = createWorldNavigationState(frame.saved);
    if (
      PLAY_FRAMING_MODEL === 1 ||
      !Array.isArray(player) ||
      player.length !== 3 ||
      !player.every(Number.isFinite)
    )
      return worldNavigationFollowState(saved, player, viewport, framing);
    if (framing !== this.framing) {
      this.reset();
      this.framing = framing;
    }
    const delta =
      frame.reducedMotion || !this.started
        ? Infinity
        : Number.isFinite(frame.delta)
          ? Math.min(Math.max(frame.delta, 0), 0.25)
          : 0;
    const heading = saved.heading;
    const elevation =
      saved.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS;
    const aspect = worldNavigationPlayAspect(viewport);
    const base = worldNavigationPlayDistance(saved, viewport, framing);
    const anchor = worldNavigationPlayAnchor(viewport);
    const lookAhead = this.lookAhead;
    lookAhead.anchorX = anchor[0];
    lookAhead.anchorY = anchor[1];
    lookAhead.distance = base;
    const playFrame = worldNavigationPlayFrame(viewport);
    const portrait =
      viewport !== undefined &&
      (playFrame.right - playFrame.left) * aspect <
        playFrame.top - playFrame.bottom;
    const sightOccluders =
      occluders && occluders.count > 0 ? occluders : undefined;
    if (!this.started) {
      // The first view settles its line of sight before it looks ahead.
      this.anchorX = anchor[0];
      this.anchorY = anchor[1];
      this.distance = base;
      this.pullGoal = 1;
      this.liftGoal = 0;
      if (sightOccluders)
        this.chooseSight(sightOccluders, player, heading, elevation, aspect);
      this.pull = this.pullGoal;
      this.lift = this.liftGoal;
    }
    if (portrait) {
      const objective = playCameraObjective(framing, player, frame.collected);
      if (objective)
        portraitLookAhead(
          saved,
          liftedElevation(elevation, this.lift),
          this.pull,
          player,
          objective,
          viewport,
          playFrame,
          base,
          lookAhead,
        );
    }
    if (!this.started) {
      this.anchorX = lookAhead.anchorX;
      this.anchorY = lookAhead.anchorY;
      this.distance = lookAhead.distance;
    } else {
      this.anchorX = ease(
        this.anchorX,
        lookAhead.anchorX,
        LOOK_AHEAD_RATE,
        delta,
      );
      this.anchorY = ease(
        this.anchorY,
        lookAhead.anchorY,
        LOOK_AHEAD_RATE,
        delta,
      );
      this.distance = ease(
        this.distance,
        lookAhead.distance,
        LOOK_AHEAD_RATE,
        delta,
      );
    }
    if (sightOccluders) {
      this.sinceCheck += delta;
      if (
        !this.started ||
        this.sinceCheck >= 1 / PLAY_OCCLUSION_CHECKS_PER_SECOND
      ) {
        this.sinceCheck = 0;
        this.chooseSight(sightOccluders, player, heading, elevation, aspect);
      }
    } else {
      this.pullGoal = 1;
      this.liftGoal = 0;
    }
    if (!this.started) {
      this.pull = this.pullGoal;
      this.lift = this.liftGoal;
    } else {
      this.pull = ease(
        this.pull,
        this.pullGoal,
        this.pullGoal < this.pull ? OCCLUSION_IN_RATE : OCCLUSION_OUT_RATE,
        delta,
      );
      this.lift = ease(
        this.lift,
        this.liftGoal,
        this.liftGoal > this.lift ? OCCLUSION_IN_RATE : OCCLUSION_OUT_RATE,
        delta,
      );
    }
    this.started = true;
    const distance = Math.max(
      WORLD_NAVIGATION_LIMITS.minDistance,
      this.distance * this.pull,
    );
    const raised = liftedElevation(elevation, this.lift);
    const target = worldNavigationAnchoredTarget(
      player,
      [this.anchorX, this.anchorY],
      distance,
      heading,
      raised,
      aspect,
    );
    return createWorldNavigationState(
      { target, heading, distance, elevation: raised },
      PLAY_MAX_ELEVATION,
    );
  }

  /**
   * Pick the first candidate pose whose sight lines to the avatar are clear
   * (the last one when none is) as the pull-in and rise goals.
   */
  private chooseSight(
    occluders: PlayCameraOccluders,
    player: WorldNavigationVec3,
    heading: number,
    elevation: number,
    aspect: number,
  ) {
    const sinHeading = Math.sin(heading);
    const cosHeading = Math.cos(heading);
    const vertical = Math.tan((43 * Math.PI) / 360);
    const horizontal = vertical * aspect;
    const rise = Math.max(0, PLAY_MAX_ELEVATION - elevation);
    const candidates = OCCLUSION_CANDIDATES.length / 2;
    for (let index = 0; index < candidates; index++) {
      const keep = OCCLUSION_CANDIDATES[index * 2];
      const lifted = OCCLUSION_CANDIDATES[index * 2 + 1];
      const distance = Math.max(
        WORLD_NAVIGATION_LIMITS.minDistance,
        this.distance * keep,
      );
      const pitch = elevation + rise * lifted;
      const sinPitch = Math.sin(pitch);
      const cosPitch = Math.cos(pitch);
      // worldNavigationAnchoredTarget, then worldNavigationCameraPose.
      const shiftRight = -this.anchorX * horizontal * distance;
      const shiftUp = -this.anchorY * vertical * distance;
      const outward = -shiftUp * sinPitch;
      const horizontalDistance = distance * cosPitch;
      const cameraX =
        player[0] +
        shiftRight * cosHeading +
        outward * sinHeading +
        sinHeading * horizontalDistance;
      const cameraY = player[1] + shiftUp * cosPitch + distance * sinPitch;
      const cameraZ =
        player[2] -
        shiftRight * sinHeading +
        outward * cosHeading +
        cosHeading * horizontalDistance;
      let clear = true;
      for (const height of PLAY_OCCLUSION_SIGHT_HEIGHTS)
        if (
          !playCameraSightClear(
            occluders,
            cameraX,
            cameraY,
            cameraZ,
            player[0],
            player[1] + height,
            player[2],
          )
        ) {
          clear = false;
          break;
        }
      if (clear || index === candidates - 1) {
        this.pullGoal = keep;
        this.liftGoal = lifted;
        return;
      }
    }
  }
}
