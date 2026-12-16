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
  type WorldNavigationScreenRect,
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
 *   the avatar's middle and head are tested against the world's entity
 *   boxes. When one is blocked the camera pulls in along the view axis or
 *   rises toward the steepest elevation until both are clear, preferring a
 *   pull-in or a small rise to a steep one. It keeps that view while it
 *   still sees the avatar, and lets go, slowly, only once a lesser change
 *   has seen it for PLAY_OCCLUSION_LET_GO_SECONDS, so walking past a row of
 *   trees does not pump the camera up and down. Each candidate is tested
 *   with the look-ahead it would be drawn with. The segment test works in
 *   scalars on a packed box array, so it allocates nothing.
 *
 * With reduced motion the view snaps, never eases: the line of sight is
 * chosen once as Play starts and then held, so the view never cuts while
 * walking (the see-through silhouette shows a hidden avatar), and the
 * look-ahead stays off.
 *
 * Heading never changes: movement keys keep their basis.
 */

/** The current objective guides the portrait view within this distance. */
export const PLAY_OBJECTIVE_RADIUS = 25;
/** Line-of-sight tests per second of play. */
export const PLAY_OCCLUSION_CHECKS_PER_SECOND = 10;
/**
 * A pull-in or rise is kept while it still sees the avatar, until a lesser
 * change has seen it this long.
 */
export const PLAY_OCCLUSION_LET_GO_SECONDS = 0.8;
/**
 * A view sees the avatar when it does now and where the avatar will be
 * this many seconds on at its current ground speed, so the camera moves
 * before a tree hides it and does not settle on a view it is about to lose.
 */
const SIGHT_LEAD_SECONDS = 0.5;
/** Ground travel between checks beyond this is a respawn, not a walk. */
const SIGHT_LEAD_MAX_STEP = 3;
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
 * PLAY_MAX_ELEVATION. Pulling in (the avatar reads larger) and small rises
 * come before steep ones. A rise also comes in along the steeper view as
 * far as keeps the avatar readable (riseKeep).
 */
const OCCLUSION_CANDIDATES = [
  1, 0, 1, 0.4, 0.75, 0, 0.75, 0.4, 0.55, 0, 0.55, 0.4, 1, 0.7, 0.75, 0.7, 0.55,
  0.7, 0.4, 0.4, 0.4, 0.7, 1, 1, 0.75, 1, 0.55, 1, 0.4, 1, 0.28, 1,
] as const;
const OCCLUSION_CANDIDATE_COUNT = OCCLUSION_CANDIDATES.length / 2;
/** A box must be at least this thick to hide half the avatar. */
const OCCLUDER_MIN_SIZE = 0.3;
/** Boxes this close around a sight point are the avatar's own surroundings. */
const SIGHT_POINT_CLEARANCE = 0.05;
/** The last stretch of a sight line, next to the avatar, is not tested. */
const SIGHT_END_CLEARANCE = 0.3;
/** Easing rates (1/s): look-ahead, pulling in or rising, letting go. */
const LOOK_AHEAD_RATE = 2.5;
const OCCLUSION_IN_RATE = 10;
const OCCLUSION_OUT_RATE = 2.5;
/** Where a portrait avatar may slide for look-ahead, as shares of the frame. */
const LOOK_AHEAD_SIDE = 0.6;
const LOOK_AHEAD_LOW = 0.12;
const LOOK_AHEAD_HIGH = 0.45;
/** Distances the look-ahead tries, from the play view's back to its reach. */
const LOOK_AHEAD_STEPS = 6;
/**
 * How far the drawn avatar reaches from its anchor point (the capsule
 * centre), in metres, with some room: down to the feet, up to the head,
 * and to either side. Look-ahead keeps that much clear of touch controls.
 */
const AVATAR_REACH_BELOW = 0.55;
const AVATAR_REACH_ABOVE = 0.75;
const AVATAR_REACH_SIDE = 0.5;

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
 * Move the anchor (x, y) within [fromX, toX] x [fromY, toY] until the
 * avatar drawn there, reaching `below`, `above` and `side` from it, is clear
 * of every control: up over a control or beside it, whichever moves it
 * less on screen. False when no such move stays in the interval.
 */
function clearOfControls(
  controls: readonly WorldNavigationScreenRect[],
  x: number,
  y: number,
  fromX: number,
  toX: number,
  fromY: number,
  toY: number,
  below: number,
  above: number,
  side: number,
  aspect: number,
  out: LookAhead,
): boolean {
  for (let pass = 0; pass <= controls.length; pass++) {
    let hit: WorldNavigationScreenRect | undefined;
    for (const control of controls)
      if (
        x + side > control.left &&
        x - side < control.right &&
        y - below < control.top &&
        y + above > control.bottom
      ) {
        hit = control;
        break;
      }
    if (!hit) {
      out.anchorX = x;
      out.anchorY = y;
      return true;
    }
    const raised = hit.top + below;
    const beside =
      (hit.left + hit.right) / 2 < x ? hit.right + side : hit.left - side;
    const canRaise = raised <= toY && raised >= fromY;
    const canMove = beside >= fromX && beside <= toX;
    if (!canRaise && !canMove) return false;
    if (canRaise && (!canMove || raised - y <= Math.abs(beside - x) * aspect))
      y = raised;
    else x = beside;
  }
  return false;
}

/**
 * Where a portrait view puts the avatar, and how far back it stands, so
 * the objective at `objective` reads inside the frame: the smallest change
 * from the play anchor and distance that does it, within the lower part of
 * the frame and the avatar's minimum size, and with the avatar clear of
 * the touch controls. When nothing fits, the play anchor and distance stay
 * as they are. `elevation` and `pull` are the rise and pull-in for line of
 * sight that the view is drawn with, and `keep` that pull-in with the
 * rise's own (riseKeep): the drawn distance is `distance`·`keep`.
 */
function portraitLookAhead(
  saved: WorldNavigationState,
  elevation: number,
  pull: number,
  keep: number,
  player: WorldNavigationVec3,
  objective: WorldNavigationVec3,
  viewport: WorldNavigationViewportSize | undefined,
  frame: WorldNavigationFrameViewport,
  distance: number,
  out: LookAhead,
) {
  const [anchorX, anchorY] = worldNavigationPlayAnchor(viewport);
  const controls = viewport?.frameViewport?.controls;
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
  // Drawn distances from the risen view's (which came in to keep the
  // avatar's size) back to the farthest the avatar still reads at; the
  // objective gives up the rise's pull-in before anything else.
  const near = Math.max(WORLD_NAVIGATION_LIMITS.minDistance, distance * keep);
  const far = Math.max(near, reach * pull);
  for (let step = 0; step <= LOOK_AHEAD_STEPS; step++) {
    const drawn = near + ((far - near) * step) / LOOK_AHEAD_STEPS;
    const candidate = drawn / keep;
    const depth = drawn + ahead;
    if (depth < 1) continue;
    // The anchor interval along each image axis that shows the objective
    // between the inset edges: from offset + a·tan·drawn = edge·tan·depth.
    const lowX =
      (edgeLeft * depth * horizontal - across) / (horizontal * drawn);
    const highX =
      (edgeRight * depth * horizontal - across) / (horizontal * drawn);
    const lowY = (edgeBottom * depth * vertical - up) / (vertical * drawn);
    const highY = (edgeTop * depth * vertical - up) / (vertical * drawn);
    const fromX = Math.max(lowX, minX);
    const toX = Math.min(highX, maxX);
    const fromY = Math.max(lowY, minY);
    const toY = Math.min(highY, maxY);
    if (fromX <= toX && fromY <= toY) {
      out.anchorX = Math.min(toX, Math.max(fromX, anchorX));
      out.anchorY = Math.min(toY, Math.max(fromY, anchorY));
      if (
        !controls?.length ||
        clearOfControls(
          controls,
          out.anchorX,
          out.anchorY,
          fromX,
          toX,
          fromY,
          toY,
          AVATAR_REACH_BELOW / (vertical * drawn),
          AVATAR_REACH_ABOVE / (vertical * drawn),
          AVATAR_REACH_SIDE / (horizontal * drawn),
          worldNavigationPlayAspect(viewport),
          out,
        )
      ) {
        out.distance = candidate;
        return;
      }
      // Under the controls at this distance: one farther back may fit.
      out.anchorX = anchorX;
      out.anchorY = anchorY;
    }
    if (far === near) break;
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

/**
 * How much of `distance` a view risen from `elevation` to `pitch` keeps:
 * a rise foreshortens the avatar, so the camera comes in along the steeper
 * view as far as keeps it PLAY_AVATAR_MIN_PIXELS tall (worldNavigationPlay
 * AvatarDistance at the pitch), and never closer than keeps the size it had
 * before the rise. A feet-to-head segment reads (cos e + a·tanV·sin e) /
 * (d·tanV) of the half-height at anchor height a, to first order.
 */
function riseKeep(
  viewport: WorldNavigationViewportSize | undefined,
  elevation: number,
  pitch: number,
  anchorY: number,
  distance: number,
) {
  if (!(pitch > elevation) || !(distance > 0)) return 1;
  const tangent = Math.tan((43 * Math.PI) / 360) * anchorY;
  const at = (angle: number) => Math.cos(angle) + tangent * Math.sin(angle);
  const sameSize = at(pitch) / at(elevation);
  const readable =
    worldNavigationPlayAvatarDistance(viewport, pitch) / distance;
  const keep = Math.max(sameSize, readable);
  return keep > 0 && keep < 1 ? keep : 1;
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
  /** The eased view: anchor, play distance, pull-in share and rise. */
  private anchorX = 0;
  private anchorY = 0;
  private distance = 0;
  private pull = 1;
  private lift = 0;
  /**
   * The view it eases toward. Its look-ahead and its line of sight are
   * chosen together, so each candidate is tested with the anchor and
   * distance it would be drawn with; choosing them apart let one undo the
   * other and set the camera bobbing.
   */
  private readonly goal: LookAhead & { pull: number; lift: number } = {
    anchorX: 0,
    anchorY: 0,
    distance: 0,
    pull: 1,
    lift: 0,
  };
  private readonly candidate: LookAhead = {
    anchorX: 0,
    anchorY: 0,
    distance: 0,
  };
  private sinceCheck = 0;
  /** The share of the distance the last candidate looked at keeps. */
  private candidateKeep = 1;
  /** The goal's pull-in and rise: an index into OCCLUSION_CANDIDATES. */
  private option = 0;
  /** Seconds a lesser change than `option` has seen the avatar. */
  private letGo = 0;
  /** The player at the last check, and where it heads SIGHT_LEAD_SECONDS on. */
  private readonly lastPlayer: [number, number, number] = [0, 0, 0];
  private readonly lead: [number, number, number] = [0, 0, 0];
  private leading = false;
  /** The view last drawn, and the player it was drawn around. */
  private drawn: WorldNavigationState | undefined;
  private readonly drawnFrom: [number, number, number] = [0, 0, 0];

  /** The next frame starts a fresh view, with nothing eased. */
  reset() {
    this.started = false;
    this.framing = undefined;
    this.pull = this.goal.pull = 1;
    this.lift = this.goal.lift = 0;
    this.sinceCheck = 0;
    this.option = 0;
    this.letGo = 0;
    this.leading = false;
    this.drawn = undefined;
  }

  /** How far the line-of-sight adjustment has pulled in and risen. */
  get occlusion(): Readonly<{ pull: number; lift: number }> {
    return { pull: this.pull, lift: this.lift };
  }

  /**
   * The view last drawn, moved with the player to `focus`: what Play shows
   * around there, look-ahead and line of sight included (for choosing which
   * entities get full models). Undefined until a view is drawn.
   */
  viewAt(focus: WorldNavigationVec3): WorldNavigationState | undefined {
    const view = this.drawn;
    if (!view || !this.started) return undefined;
    const from = this.drawnFrom;
    return {
      ...view,
      target: [
        view.target[0] + focus[0] - from[0],
        view.target[1] + focus[1] - from[1],
        view.target[2] + focus[2] - from[2],
      ],
    };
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
    ) {
      this.drawn = undefined;
      return worldNavigationFollowState(saved, player, viewport, framing);
    }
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
    const sightOccluders =
      occluders && occluders.count > 0 ? occluders : undefined;
    // Without anything in the way the choice is one look-ahead, made every
    // frame; with occluders it is made PLAY_OCCLUSION_CHECKS_PER_SECOND.
    // Timed by the frame's own delta: reduced motion snaps the view, but
    // still checks it as often.
    if (this.started && Number.isFinite(frame.delta) && frame.delta > 0)
      this.sinceCheck += frame.delta;
    if (
      !this.started ||
      !sightOccluders ||
      this.sinceCheck >= 1 / PLAY_OCCLUSION_CHECKS_PER_SECOND
    ) {
      const interval = this.sinceCheck;
      this.sinceCheck = 0;
      this.choose(
        saved,
        player,
        viewport,
        frame.collected,
        // Reduced motion keeps the plain anchor: the look-ahead would move
        // the whole view each time the objective changes.
        Boolean(frame.reducedMotion),
        heading,
        elevation,
        aspect,
        sightOccluders,
        interval,
      );
    }
    const goal = this.goal;
    if (!this.started) {
      this.anchorX = goal.anchorX;
      this.anchorY = goal.anchorY;
      this.distance = goal.distance;
      this.pull = goal.pull;
      this.lift = goal.lift;
    } else {
      this.anchorX = ease(this.anchorX, goal.anchorX, LOOK_AHEAD_RATE, delta);
      this.anchorY = ease(this.anchorY, goal.anchorY, LOOK_AHEAD_RATE, delta);
      this.distance = ease(
        this.distance,
        goal.distance,
        LOOK_AHEAD_RATE,
        delta,
      );
      this.pull = ease(
        this.pull,
        goal.pull,
        goal.pull < this.pull ? OCCLUSION_IN_RATE : OCCLUSION_OUT_RATE,
        delta,
      );
      this.lift = ease(
        this.lift,
        goal.lift,
        goal.lift > this.lift ? OCCLUSION_IN_RATE : OCCLUSION_OUT_RATE,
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
    this.drawn = createWorldNavigationState(
      { target, heading, distance, elevation: raised },
      PLAY_MAX_ELEVATION,
    );
    this.drawnFrom[0] = player[0];
    this.drawnFrom[1] = player[1];
    this.drawnFrom[2] = player[2];
    return this.drawn;
  }

  /**
   * Set the goal view: a candidate pull-in and rise whose sight lines to
   * the avatar are clear, with the look-ahead anchor and distance that
   * candidate is drawn with. When none is clear Play starts from the last
   * candidate, and later keeps the current one. Without occluders, the
   * plain view and its look-ahead.
   *
   * The current candidate is kept while it is clear, until a lesser change
   * (an earlier candidate) has been clear for PLAY_OCCLUSION_LET_GO_SECONDS;
   * once it is blocked, the first clear candidate takes over at once. With
   * reduced motion (`still`) the candidate chosen at the start is held.
   */
  private choose(
    saved: WorldNavigationState,
    player: WorldNavigationVec3,
    viewport: WorldNavigationViewportSize | undefined,
    collected: readonly string[] | undefined,
    still: boolean,
    heading: number,
    elevation: number,
    aspect: number,
    occluders: PlayCameraOccluders | undefined,
    interval: number,
  ) {
    const base = worldNavigationPlayDistance(saved, viewport, this.framing);
    const playFrame = worldNavigationPlayFrame(viewport);
    const portrait =
      viewport !== undefined &&
      (playFrame.right - playFrame.left) * aspect <
        playFrame.top - playFrame.bottom;
    const objective =
      portrait && !still
        ? playCameraObjective(this.framing, player, collected)
        : undefined;
    this.leadFrom(player, interval);
    const sight = (index: number) =>
      this.candidateInSight(
        index,
        occluders,
        saved,
        player,
        viewport,
        objective,
        playFrame,
        base,
        heading,
        elevation,
        aspect,
      );
    if (!occluders) {
      this.option = 0;
      this.letGo = 0;
    } else if (!(still && this.started)) {
      let first = -1;
      for (let index = 0; index < OCCLUSION_CANDIDATE_COUNT; index++)
        if (sight(index)) {
          first = index;
          break;
        }
      if (first < 0) {
        // Nothing sees the avatar (it stands right behind something tall):
        // Play starts from the steepest, closest view, and a walk keeps
        // the view it has rather than swing to one that does not help.
        if (!this.started) this.option = OCCLUSION_CANDIDATE_COUNT - 1;
        this.letGo = 0;
      } else if (!this.started || first >= this.option) {
        this.option = first;
        this.letGo = 0;
      } else {
        this.letGo += interval;
        if (
          this.letGo >= PLAY_OCCLUSION_LET_GO_SECONDS ||
          !sight(this.option)
        ) {
          this.option = first;
          this.letGo = 0;
        }
      }
    }
    // The chosen candidate's look-ahead, into this.candidate.
    this.candidateInSight(
      this.option,
      undefined,
      saved,
      player,
      viewport,
      objective,
      playFrame,
      base,
      heading,
      elevation,
      aspect,
    );
    const goal = this.goal;
    const look = this.candidate;
    goal.anchorX = look.anchorX;
    goal.anchorY = look.anchorY;
    goal.distance = look.distance;
    goal.pull = occluders ? this.candidateKeep : 1;
    goal.lift = occluders ? OCCLUSION_CANDIDATES[this.option * 2 + 1] : 0;
  }

  /**
   * Candidate `index`'s look-ahead, into this.candidate, and whether its
   * sight lines to the avatar are clear of `occluders` (true without any).
   */
  private candidateInSight(
    index: number,
    occluders: PlayCameraOccluders | undefined,
    saved: WorldNavigationState,
    player: WorldNavigationVec3,
    viewport: WorldNavigationViewportSize | undefined,
    objective: WorldNavigationVec3 | undefined,
    playFrame: WorldNavigationFrameViewport,
    base: number,
    heading: number,
    elevation: number,
    aspect: number,
  ): boolean {
    const pitch = liftedElevation(
      elevation,
      OCCLUSION_CANDIDATES[index * 2 + 1],
    );
    const look = this.candidate;
    const [anchorX, anchorY] = worldNavigationPlayAnchor(viewport);
    const pull = OCCLUSION_CANDIDATES[index * 2];
    const keep =
      pull * riseKeep(viewport, elevation, pitch, anchorY, base * pull);
    this.candidateKeep = keep;
    look.anchorX = anchorX;
    look.anchorY = anchorY;
    look.distance = base;
    if (objective)
      portraitLookAhead(
        saved,
        pitch,
        pull,
        keep,
        player,
        objective,
        viewport,
        playFrame,
        base,
        look,
      );
    if (!occluders) return true;
    const distance = Math.max(
      WORLD_NAVIGATION_LIMITS.minDistance,
      look.distance * keep,
    );
    return (
      this.inSight(
        occluders,
        player,
        heading,
        pitch,
        aspect,
        look.anchorX,
        look.anchorY,
        distance,
      ) &&
      (!this.leading ||
        this.inSight(
          occluders,
          this.lead,
          heading,
          pitch,
          aspect,
          look.anchorX,
          look.anchorY,
          distance,
        ))
    );
  }

  /**
   * Where the player heads SIGHT_LEAD_SECONDS on at the ground speed since
   * the last check (`interval` seconds ago), into this.lead.
   */
  private leadFrom(player: WorldNavigationVec3, interval: number) {
    const last = this.lastPlayer;
    const stepX = player[0] - last[0];
    const stepZ = player[2] - last[2];
    const step = Math.hypot(stepX, stepZ);
    this.leading =
      this.started &&
      interval > 0 &&
      step > 1e-3 &&
      step <= SIGHT_LEAD_MAX_STEP;
    if (this.leading) {
      const scale = SIGHT_LEAD_SECONDS / interval;
      this.lead[0] = player[0] + stepX * scale;
      this.lead[1] = player[1];
      this.lead[2] = player[2] + stepZ * scale;
    }
    last[0] = player[0];
    last[1] = player[1];
    last[2] = player[2];
  }

  /**
   * Whether both sight points on the avatar show from the camera drawn at
   * `distance` and `pitch` with the avatar at the anchor: the camera
   * position of worldNavigationAnchoredTarget and worldNavigationCameraPose,
   * in scalars, with nothing allocated.
   */
  private inSight(
    occluders: PlayCameraOccluders,
    player: WorldNavigationVec3,
    heading: number,
    pitch: number,
    aspect: number,
    anchorX: number,
    anchorY: number,
    distance: number,
  ) {
    const vertical = Math.tan((43 * Math.PI) / 360);
    const horizontal = vertical * aspect;
    const sinHeading = Math.sin(heading);
    const cosHeading = Math.cos(heading);
    const sinPitch = Math.sin(pitch);
    const cosPitch = Math.cos(pitch);
    const shiftRight = -anchorX * horizontal * distance;
    const shiftUp = -anchorY * vertical * distance;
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
      )
        return false;
    return true;
  }
}
