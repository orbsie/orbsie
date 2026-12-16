import { MAX_SCENE_POSITION, type Project } from "./protocol";

export type WorldNavigationVec3 = readonly [number, number, number];
export type WorldNavigationVec2 = readonly [number, number];
export type WorldNavigationViewportSize = Readonly<{
  width: number;
  height: number;
  /**
   * The unobscured part of the canvas in its normalized device coordinates
   * (editor-frame-viewport.ts): Play places the avatar in it and fits the
   * goals inside it. Omitted, the whole canvas.
   */
  frameViewport?: WorldNavigationFrameViewport;
}>;

/** Unobscured rectangle in the full canvas's normalized device coordinates. */
export type WorldNavigationFrameViewport = Readonly<{
  left: number;
  right: number;
  bottom: number;
  top: number;
  /**
   * On-screen controls laid over the canvas, in the same coordinates: a
   * phone's stick pad and Jump button. They do not narrow the frame, but
   * Play's look-ahead keeps the avatar out from under them.
   */
  controls?: readonly WorldNavigationScreenRect[];
}>;

/** A rectangle in the full canvas's normalized device coordinates. */
export type WorldNavigationScreenRect = Readonly<{
  left: number;
  right: number;
  bottom: number;
  top: number;
}>;

/** World-space axis-aligned bounds for one committed entity. */
export type WorldNavigationBounds = Readonly<{
  min: WorldNavigationVec3;
  max: WorldNavigationVec3;
}>;

/**
 * Shared camera intent for every renderer. Heading is a clockwise bearing
 * from geographic north (-Z) toward the top of the screen. At heading zero,
 * the camera belongs on the +Z side of the target and looks toward -Z.
 */
export type WorldNavigationState = Readonly<{
  target: WorldNavigationVec3;
  heading: number;
  distance: number;
  elevation?: number;
}>;

export type WorldNavigationCameraPose = Readonly<{
  position: WorldNavigationVec3;
  target: WorldNavigationVec3;
}>;

export type WorldNavigationProjectState = Readonly<{
  projectId: string;
  navigation: WorldNavigationState;
}>;

export type WorldNavigationCommand =
  | Readonly<{ type: "pan"; delta: WorldNavigationVec2 }>
  | Readonly<{ type: "zoom"; factor: number }>
  | Readonly<{
      type: "transform_view";
      factor: number;
      rotation: number;
      /** Previous and current touch midpoints in normalized camera coordinates. */
      from: WorldNavigationVec2;
      to: WorldNavigationVec2;
      viewportAspect: number;
      verticalFovRadians: number;
      /**
       * World height of the horizontal plane held under the midpoint. When
       * omitted, the plane passes through the navigation target.
       */
      planeHeight?: number;
    }>
  | Readonly<{ type: "rotate_to_heading"; heading: number }>
  | Readonly<{ type: "north_reset" }>
  | Readonly<{
      type: "frame_content";
      /**
       * World-space bounds from committed entities, with parent transforms
       * already resolved by the scene graph before framing.
       */
      committedEntityBounds: readonly WorldNavigationBounds[];
      /** Shared camera projection inputs; aspect is width / height. */
      viewportAspect: number;
      /** Vertical field of view in radians. */
      verticalFovRadians: number;
      frameViewport?: WorldNavigationFrameViewport;
      minimumDistance?: number;
      /**
       * Content smaller than a cube this many world units across is framed
       * as that cube. Defaults to WORLD_NAVIGATION_MIN_FRAMED_SIZE; 0 lets
       * a small selected object or inspected model fill the view (see
       * worldNavigationMinimumFramedSize).
       */
      minimumFramedSize?: number;
    }>;

export const WORLD_NAVIGATION_LIMITS = Object.freeze({
  maxTargetCoordinate: MAX_SCENE_POSITION,
  minDistance: 4,
  maxDistance: MAX_SCENE_POSITION * 32,
});

const TWO_PI = Math.PI * 2;
/** Default camera elevation used by both renderer adapters. */
export const WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS = Math.PI / 6;
/** The steepest elevation a saved or authored view may take. */
export const WORLD_NAVIGATION_MAX_ELEVATION_RADIANS = Math.PI / 4;
/**
 * The steepest the play camera rises to see the avatar over something in
 * the way (play-camera.ts); pass it to worldNavigationCameraPose in Play.
 */
export const WORLD_NAVIGATION_PLAY_MAX_ELEVATION_RADIANS = (70 * Math.PI) / 180;
const WORLD_NAVIGATION_MIN_FAR_PLANE = 250;
export const WORLD_NAVIGATION_DEFAULT_DISTANCE = 24;
export const WORLD_NAVIGATION_PLAY_MIN_DISTANCE = 12;

export function usesObjectInspection(
  project: Pick<Project, "authoring" | "game" | "campaign">,
): boolean {
  return (
    project.authoring?.plan.intent === "object" &&
    project.game === undefined &&
    project.campaign === undefined
  );
}

/** Share of the frame viewport kept clear on each side of framed content. */
export const WORLD_NAVIGATION_FRAME_MARGIN = 0.07;
/**
 * Framing never zooms closer than it would for a cube this many world units
 * across at the content's center (its silhouette spans about 1.4 times that
 * at the editor's elevations), so one small object is shown in a few meters
 * of its surroundings instead of filling the view.
 */
export const WORLD_NAVIGATION_MIN_FRAMED_SIZE = 2;

/**
 * What a frame_content shows: the whole world, the selected object, or a
 * model under object inspection.
 */
export type WorldNavigationFrameSubject = "world" | "selection" | "inspection";

/**
 * Minimum framed size for a frame_content of `subject`. Only a whole-world
 * frame keeps a lone small object in a few meters of its surroundings. A
 * selected object or a model under inspection is what the user asked to see,
 * so it fills the view, down to WORLD_NAVIGATION_LIMITS.minDistance.
 */
export function worldNavigationMinimumFramedSize(
  subject: WorldNavigationFrameSubject,
): number {
  return subject === "world" ? WORLD_NAVIGATION_MIN_FRAMED_SIZE : 0;
}
const FULL_FRAME_VIEWPORT = { left: -1, right: 1, bottom: -1, top: 1 };

/** Keep the play camera's horizontal framing at least as wide as a square view. */
export function worldNavigationPlayMinimumDistance(
  viewport?: WorldNavigationViewportSize,
): number {
  if (
    !viewport ||
    !Number.isFinite(viewport.width) ||
    viewport.width <= 0 ||
    !Number.isFinite(viewport.height) ||
    viewport.height <= 0
  )
    return WORLD_NAVIGATION_PLAY_MIN_DISTANCE;
  const portraitScale = viewport.height / viewport.width;
  if (!Number.isFinite(portraitScale))
    return WORLD_NAVIGATION_PLAY_MIN_DISTANCE;
  return Math.min(
    WORLD_NAVIGATION_LIMITS.maxDistance,
    Math.max(
      WORLD_NAVIGATION_PLAY_MIN_DISTANCE,
      WORLD_NAVIGATION_PLAY_MIN_DISTANCE * portraitScale,
    ),
  );
}

/**
 * Play framing, an owner sign-off item: 2 (the default) starts and keeps
 * Play close enough for the avatar and the nearby objects to read, backing
 * off only as far as the goals near the spawn need; 1 is the earlier
 * framing, at least the editor's distance (often 24 m or more).
 */
export const PLAY_FRAMING_MODEL: 1 | 2 = 2;
/** Model 2's play distance in a landscape or square view, in metres. */
export const PLAY_FRAMING_DISTANCE = 11;
/** Model 2 widens a portrait view by the root of its aspect, to this far. */
export const PLAY_FRAMING_MAX_PORTRAIT_DISTANCE = 15;

/**
 * Model 2's play distance for a viewport: 11 m, or in portrait
 * min(11·√(h/w), 15) m, so a phone keeps a usable width of the world.
 */
export function worldNavigationPlayFramingDistance(
  viewport?: WorldNavigationViewportSize,
): number {
  if (
    !viewport ||
    !Number.isFinite(viewport.width) ||
    viewport.width <= 0 ||
    !Number.isFinite(viewport.height) ||
    viewport.height <= 0
  )
    return PLAY_FRAMING_DISTANCE;
  const portraitScale = Math.max(1, viewport.height / viewport.width);
  return Math.min(
    PLAY_FRAMING_MAX_PORTRAIT_DISTANCE,
    PLAY_FRAMING_DISTANCE * Math.sqrt(portraitScale),
  );
}

/**
 * Collect and portal entities this close to the spawn, in metres, are in
 * the play-start frame: model 2 frames farther, never beyond model 1, until
 * they are.
 */
export const PLAY_FRAMING_GOAL_RADIUS = 12;
/**
 * On a grid board every goal this close to the spawn is in the play-start
 * frame: the board, not the spawn's surroundings, is what the player reads.
 */
export const PLAY_FRAMING_BOARD_GOAL_RADIUS = 25;
/** A fitted goal reads at least this far inside the frame edge (NDC). */
export const PLAY_FRAMING_GOAL_EDGE = 0.9;
/** Where a portal reads: its swirl disc's centre (portal-swirl.tsx). */
export const PLAY_FRAMING_PORTAL_FOCUS_Y = 1.2;
/** The play camera's vertical field of view, as both renderers set it. */
const PLAY_CAMERA_VERTICAL_FOV_RADIANS = (43 * Math.PI) / 180;
/**
 * In a portrait frame the avatar stands this far up from the frame's
 * bottom edge (a share of its height), so the way ahead fills the rest.
 */
export const PLAY_PORTRAIT_ANCHOR = 1 / 3;
/**
 * The drawn avatar's height in metres (avatar-model's AVATAR_VISUAL_HEIGHT;
 * kept here so navigation does not load the mesh code).
 */
export const PLAY_AVATAR_HEIGHT = 0.96;
/** Play-start keeps the avatar at least this tall in CSS pixels. */
export const PLAY_AVATAR_MIN_PIXELS = 55;
/** The same on a phone-sized canvas (shorter side under 600 CSS px). */
export const PLAY_AVATAR_MIN_PIXELS_PHONE = 40;
const PHONE_CANVAS_SHORT_SIDE = 600;

/**
 * What a world asks of its play camera, fixed for a Play session: the spawn
 * the camera first follows, where the goals it keeps in the first frame
 * read, and every objective the camera may look ahead to. Grid boards and
 * worlds with an authored camera composition keep as much of the editor's
 * distance as the avatar's size allows: seeing the board, or the authored
 * shot, is the point there.
 */
export type WorldNavigationPlayFraming = Readonly<{
  spawn: WorldNavigationVec3;
  goals: readonly WorldNavigationVec3[];
  keepEditorDistance: boolean;
  /** Every collect and portal entity, where it reads. */
  objectives: readonly WorldNavigationPlayObjective[];
}>;

export type WorldNavigationPlayObjective = Readonly<{
  id: string;
  position: WorldNavigationVec3;
  portal: boolean;
}>;

type PlayFramingProject = Readonly<{
  entities: readonly Readonly<{
    id: string;
    position: WorldNavigationVec3;
    scale: WorldNavigationVec3;
    behavior?: Readonly<{ type: string }>;
  }>[];
  game?: Readonly<{ controller?: Readonly<{ type: string }> }>;
  environment: Readonly<{ artDirection?: Readonly<{ camera?: string }> }>;
}>;

/** Resolved entity world matrices (scene-transform's ResolvedScene). */
type PlayFramingScene = Readonly<{
  entities: ReadonlyMap<
    string,
    Readonly<{ worldMatrix: Readonly<{ elements: ArrayLike<number> }> }>
  >;
}>;

/**
 * The play framing of a world whose player starts at `spawn`: a collect
 * entity reads at its origin, a portal at its disc. `scene` resolves
 * grouped entities; without it, positions are taken as world positions.
 */
export function worldNavigationPlayFraming(
  project: PlayFramingProject,
  spawn: WorldNavigationVec3,
  scene?: PlayFramingScene,
): WorldNavigationPlayFraming {
  const board = project.game?.controller?.type === "grid";
  const keepEditorDistance =
    board || Boolean(project.environment.artDirection?.camera);
  const radius = board
    ? PLAY_FRAMING_BOARD_GOAL_RADIUS
    : PLAY_FRAMING_GOAL_RADIUS;
  const goals: WorldNavigationVec3[] = [];
  const objectives: WorldNavigationPlayObjective[] = [];
  for (const entity of project.entities) {
    const type = entity.behavior?.type;
    if (type !== "collect" && type !== "portal") continue;
    const lift = type === "portal" ? PLAY_FRAMING_PORTAL_FOCUS_Y : 0;
    const matrix = scene?.entities.get(entity.id)?.worldMatrix.elements;
    const goal: WorldNavigationVec3 = matrix
      ? [
          matrix[4] * lift + matrix[12],
          matrix[5] * lift + matrix[13],
          matrix[6] * lift + matrix[14],
        ]
      : [
          entity.position[0],
          entity.position[1] + entity.scale[1] * lift,
          entity.position[2],
        ];
    if (!goal.every(Number.isFinite)) continue;
    objectives.push({
      id: entity.id,
      position: goal,
      portal: type === "portal",
    });
    if (
      spawn.every(Number.isFinite) &&
      Math.hypot(goal[0] - spawn[0], goal[1] - spawn[1], goal[2] - spawn[2]) <=
        radius
    )
      goals.push(goal);
  }
  return { spawn, goals, keepEditorDistance, objectives };
}

/**
 * The part of the canvas Play frames: the viewport's frame viewport when it
 * is a usable rectangle, or the whole canvas.
 */
export function worldNavigationPlayFrame(
  viewport?: WorldNavigationViewportSize,
): WorldNavigationFrameViewport {
  const frame = viewport?.frameViewport;
  if (
    !frame ||
    ![frame.left, frame.right, frame.bottom, frame.top].every(
      Number.isFinite,
    ) ||
    frame.left < -1 ||
    frame.right > 1 ||
    frame.bottom < -1 ||
    frame.top > 1 ||
    // A sliver left between overlays cannot hold a play view.
    frame.right - frame.left < 0.25 ||
    frame.top - frame.bottom < 0.25
  )
    return FULL_FRAME_VIEWPORT;
  return frame;
}

/** Width over height of a usable viewport, or 1. */
export function worldNavigationPlayAspect(
  viewport?: WorldNavigationViewportSize,
): number {
  const ratio = viewport ? viewport.width / viewport.height : 1;
  return ratio > 0 && ratio < Infinity ? ratio : 1;
}

/**
 * Where the avatar reads in the play view (normalized device coordinates):
 * the centre of the frame viewport, or in a portrait frame its centre line
 * PLAY_PORTRAIT_ANCHOR up from the bottom.
 */
export function worldNavigationPlayAnchor(
  viewport?: WorldNavigationViewportSize,
): WorldNavigationVec2 {
  const frame = worldNavigationPlayFrame(viewport);
  const width =
    (frame.right - frame.left) * worldNavigationPlayAspect(viewport);
  const height = frame.top - frame.bottom;
  return [
    (frame.left + frame.right) / 2,
    width < height
      ? frame.bottom + height * PLAY_PORTRAIT_ANCHOR
      : (frame.bottom + frame.top) / 2,
  ];
}

/** True for a phone-sized canvas. */
export function worldNavigationPhoneViewport(
  viewport?: WorldNavigationViewportSize,
): boolean {
  return (
    viewport !== undefined &&
    Math.min(viewport.width, viewport.height) < PHONE_CANVAS_SHORT_SIDE
  );
}

/** The player position stands this far above the avatar's feet, in metres. */
const PLAY_AVATAR_FEET_DEPTH = 0.4;

/**
 * The farthest play distance at which the avatar, standing at the play
 * anchor, still reads PLAY_AVATAR_MIN_PIXELS tall (PLAY_AVATAR_MIN_PIXELS_PHONE
 * on a phone). Infinite for an unusable viewport.
 *
 * With the camera d away at elevation e and the player at anchor height a,
 * a point v metres above the player reads at
 * (a·tanV·d + v·cos e) / ((d − v·sin e)·tanV), so feet v0 to head v1 span
 * d·h·(cos e + a·tanV·sin e) / ((d − v1·sin e)(d − v0·sin e)·tanV), with
 * h = v1 − v0. Requiring that to cover 2·pixels/height of the view is a
 * quadratic in d; its larger root is the answer.
 */
export function worldNavigationPlayAvatarDistance(
  viewport?: WorldNavigationViewportSize,
  elevation: number = WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
): number {
  if (
    !viewport ||
    !Number.isFinite(viewport.height) ||
    viewport.height <= 0 ||
    !Number.isFinite(viewport.width) ||
    viewport.width <= 0
  )
    return Infinity;
  const pixels = worldNavigationPhoneViewport(viewport)
    ? PLAY_AVATAR_MIN_PIXELS_PHONE
    : PLAY_AVATAR_MIN_PIXELS;
  const tangent = Math.tan(PLAY_CAMERA_VERTICAL_FOV_RADIANS / 2);
  const sin = Math.sin(elevation);
  const cos = Math.cos(elevation);
  const anchor = worldNavigationPlayAnchor(viewport)[1];
  const low = -PLAY_AVATAR_FEET_DEPTH;
  const high = PLAY_AVATAR_HEIGHT - PLAY_AVATAR_FEET_DEPTH;
  const a = ((2 * pixels) / viewport.height) * tangent;
  const b =
    a * sin * (low + high) + (high - low) * (cos + anchor * tangent * sin);
  const c = a * low * high * sin * sin;
  return (b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a);
}

/**
 * The play camera's distance. Model 1 uses at least the editor's distance
 * (often 24 m or more). Model 2 starts from worldNavigationPlayFramingDistance;
 * a grid board or an authored composition starts from as much of the
 * editor's distance as keeps the avatar PLAY_AVATAR_MIN_PIXELS tall (or that
 * close distance when it is farther). From there it moves back only as far
 * as it must for every goal to read PLAY_FRAMING_GOAL_EDGE inside the frame
 * viewport with the avatar at worldNavigationPlayAnchor, at the saved
 * heading and elevation; it never goes farther than model 1. With the
 * avatar at (a, b) and a goal at camera-aligned offset (x, y, z) from it,
 * the goal reads at ((x + a·tanH·d) / (tanH·(d + z)), …), so each frame
 * edge bounds d from below and the fit is a maximum over the goals.
 */
export function worldNavigationPlayDistance(
  savedNavigation: WorldNavigationState,
  viewport?: WorldNavigationViewportSize,
  framing?: WorldNavigationPlayFraming,
  model: 1 | 2 = PLAY_FRAMING_MODEL,
): number {
  const saved = createWorldNavigationState(savedNavigation);
  const editor = Math.max(
    saved.distance,
    worldNavigationPlayMinimumDistance(viewport),
  );
  if (model === 1) return editor;
  const elevation =
    saved.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS;
  const close = worldNavigationPlayFramingDistance(viewport);
  let distance = Math.min(
    editor,
    framing?.keepEditorDistance
      ? Math.max(close, worldNavigationPlayAvatarDistance(viewport, elevation))
      : close,
  );
  if (!framing?.goals.length) return distance;
  const vertical = Math.tan(PLAY_CAMERA_VERTICAL_FOV_RADIANS / 2);
  const horizontal = vertical * worldNavigationPlayAspect(viewport);
  const frame = worldNavigationPlayFrame(viewport);
  const [anchorX, anchorY] = worldNavigationPlayAnchor(viewport);
  const centerX = (frame.left + frame.right) / 2;
  const centerY = (frame.bottom + frame.top) / 2;
  const left = centerX + PLAY_FRAMING_GOAL_EDGE * (frame.left - centerX);
  const right = centerX + PLAY_FRAMING_GOAL_EDGE * (frame.right - centerX);
  const bottom = centerY + PLAY_FRAMING_GOAL_EDGE * (frame.bottom - centerY);
  const top = centerY + PLAY_FRAMING_GOAL_EDGE * (frame.top - centerY);
  const axes = frameAxes(saved.heading, elevation);
  const [x, y, z] = framing.spawn;
  for (const goal of framing.goals) {
    const offset: WorldNavigationVec3 = [goal[0] - x, goal[1] - y, goal[2] - z];
    const across = dot(offset, axes.right);
    const up = dot(offset, axes.up);
    const ahead = dot(offset, axes.forward);
    distance = Math.max(
      distance,
      (across - right * horizontal * ahead) / (horizontal * (right - anchorX)),
      (left * horizontal * ahead - across) / (horizontal * (anchorX - left)),
      (up - top * vertical * ahead) / (vertical * (top - anchorY)),
      (bottom * vertical * ahead - up) / (vertical * (anchorY - bottom)),
      FRAME_NEAR_CLEARANCE - ahead,
    );
  }
  return Math.min(editor, distance);
}

/**
 * The navigation target that shows `point` at `anchor` (normalized device
 * coordinates) for a camera `distance` away at `heading` and `elevation`:
 * an image-plane shift, as worldNavigationSafeViewportTarget makes.
 */
export function worldNavigationAnchoredTarget(
  point: WorldNavigationVec3,
  anchor: WorldNavigationVec2,
  distance: number,
  heading: number,
  elevation: number,
  viewportAspect: number,
): WorldNavigationVec3 {
  const verticalTangent = Math.tan(PLAY_CAMERA_VERTICAL_FOV_RADIANS / 2);
  return safeViewportShift(
    point,
    distance,
    heading,
    elevation,
    {
      left: anchor[0],
      right: anchor[0],
      bottom: anchor[1],
      top: anchor[1],
    },
    verticalTangent * viewportAspect,
    verticalTangent,
  );
}

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value));
}

function normalizedHeading(heading: number) {
  const normalized = ((heading % TWO_PI) + TWO_PI) % TWO_PI;
  return Object.is(normalized, -0) ? 0 : normalized;
}

function boundedTarget(target: WorldNavigationVec3): WorldNavigationVec3 {
  const fallback: WorldNavigationVec3 = [0, 0, 0];
  if (
    !Array.isArray(target) ||
    target.length !== 3 ||
    !target.every(
      (component) => typeof component === "number" && !Number.isNaN(component),
    )
  )
    return fallback;
  return [
    clamp(
      target[0],
      -WORLD_NAVIGATION_LIMITS.maxTargetCoordinate,
      WORLD_NAVIGATION_LIMITS.maxTargetCoordinate,
    ),
    clamp(
      target[1],
      -WORLD_NAVIGATION_LIMITS.maxTargetCoordinate,
      WORLD_NAVIGATION_LIMITS.maxTargetCoordinate,
    ),
    clamp(
      target[2],
      -WORLD_NAVIGATION_LIMITS.maxTargetCoordinate,
      WORLD_NAVIGATION_LIMITS.maxTargetCoordinate,
    ),
  ];
}

function boundedDistance(distance: number): number {
  if (Number.isNaN(distance)) return WORLD_NAVIGATION_DEFAULT_DISTANCE;
  return clamp(
    distance,
    WORLD_NAVIGATION_LIMITS.minDistance,
    WORLD_NAVIGATION_LIMITS.maxDistance,
  );
}

export function createWorldNavigationState(
  initial: Partial<WorldNavigationState> = {},
  maxElevation = WORLD_NAVIGATION_MAX_ELEVATION_RADIANS,
): WorldNavigationState {
  const elevation = initial.elevation;
  return {
    target: boundedTarget(initial.target ?? [0, 0, 0]),
    heading: Number.isFinite(initial.heading)
      ? normalizedHeading(initial.heading!)
      : 0,
    distance: boundedDistance(
      initial.distance ?? WORLD_NAVIGATION_DEFAULT_DISTANCE,
    ),
    ...(elevation !== undefined &&
      Number.isFinite(elevation) && {
        elevation: clamp(
          elevation,
          (24 * Math.PI) / 180,
          Math.max(WORLD_NAVIGATION_MAX_ELEVATION_RADIANS, maxElevation),
        ),
      }),
  };
}

/** Keep a navigation view while its project stays mounted; reset on project change. */
export function worldNavigationProjectState(
  projectId: string,
  previous?: WorldNavigationProjectState,
): WorldNavigationProjectState {
  if (previous?.projectId === projectId) return previous;
  return { projectId, navigation: createWorldNavigationState() };
}

/**
 * Project a shared navigation state to a renderer-neutral camera pose.
 * Heading zero puts the camera on +Z and looks toward geographic north (-Z).
 */
export function worldNavigationCameraPose(
  state: WorldNavigationState,
  maxElevation = WORLD_NAVIGATION_MAX_ELEVATION_RADIANS,
): WorldNavigationCameraPose {
  const navigation = createWorldNavigationState(state, maxElevation);
  const elevation =
    navigation.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS;
  const horizontalDistance = navigation.distance * Math.cos(elevation);
  return {
    position: [
      navigation.target[0] + Math.sin(navigation.heading) * horizontalDistance,
      navigation.target[1] + navigation.distance * Math.sin(elevation),
      navigation.target[2] + Math.cos(navigation.heading) * horizontalDistance,
    ],
    target: navigation.target,
  };
}

/**
 * Derive a temporary play camera target from the authoritative player world
 * position while retaining the editor's heading and elevation, at
 * worldNavigationPlayDistance: pass the session's play framing so model 2
 * keeps the goals near the spawn in view. Model 2 shows the player at
 * worldNavigationPlayAnchor of the viewport's unobscured frame. The saved
 * state is never changed, so ending play restores the authored view
 * automatically.
 */
export function worldNavigationFollowState(
  savedNavigation: WorldNavigationState,
  playerPosition: WorldNavigationVec3,
  viewport?: WorldNavigationViewportSize,
  framing?: WorldNavigationPlayFraming,
  model: 1 | 2 = PLAY_FRAMING_MODEL,
): WorldNavigationState {
  const saved = createWorldNavigationState(savedNavigation);
  const positionIsFinite =
    Array.isArray(playerPosition) &&
    playerPosition.length === 3 &&
    playerPosition.every(Number.isFinite);
  const distance = worldNavigationPlayDistance(saved, viewport, framing, model);
  if (!positionIsFinite) return { ...saved, distance };
  if (model === 1)
    return { ...saved, target: boundedTarget(playerPosition), distance };
  const anchor = worldNavigationPlayAnchor(viewport);
  return {
    ...saved,
    target: boundedTarget(
      anchor[0] === 0 && anchor[1] === 0
        ? playerPosition
        : worldNavigationAnchoredTarget(
            playerPosition,
            anchor,
            distance,
            saved.heading,
            saved.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
            worldNavigationPlayAspect(viewport),
          ),
    ),
    distance,
  };
}

/** Preserve the original shared landing look start and end on the navigation target. */
export function worldNavigationLandingLookTarget(
  progress: number,
  target: WorldNavigationVec3,
): WorldNavigationVec3 {
  const amount = clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
  const start: WorldNavigationVec3 = [0, 0.35, 0];
  return [
    start[0] + (target[0] - start[0]) * amount,
    start[1] + (target[1] - start[1]) * amount,
    start[2] + (target[2] - start[2]) * amount,
  ];
}

/** Scale the depth range with camera distance so distant framed worlds remain visible. */
export function worldNavigationFarPlane(state: WorldNavigationState): number {
  return Math.max(
    WORLD_NAVIGATION_MIN_FAR_PLANE,
    boundedDistance(state.distance) * 2,
  );
}

/** Ground direction from the target toward the top of the screen. */
export function worldDirectionForHeading(heading: number): WorldNavigationVec3 {
  if (!Number.isFinite(heading))
    throw new RangeError("Navigation heading must be finite.");
  const bearing = normalizedHeading(heading);
  return [Math.sin(bearing), 0, -Math.cos(bearing)];
}

function normalizedEntityBounds(
  bounds: WorldNavigationBounds,
): WorldNavigationBounds | undefined {
  if (!bounds || !Array.isArray(bounds.min) || !Array.isArray(bounds.max))
    return undefined;
  if (
    bounds.min.length !== 3 ||
    bounds.max.length !== 3 ||
    !bounds.min.every(Number.isFinite) ||
    !bounds.max.every(Number.isFinite)
  )
    return undefined;
  const limit = WORLD_NAVIGATION_LIMITS.maxTargetCoordinate;
  const min = bounds.min.map((value) => clamp(value, -limit, limit)) as [
    number,
    number,
    number,
  ];
  const max = bounds.max.map((value) => clamp(value, -limit, limit)) as [
    number,
    number,
    number,
  ];
  if (min.some((value, axis) => value > max[axis])) return undefined;
  return { min, max };
}

function unionBounds(
  entityBounds: readonly WorldNavigationBounds[],
): WorldNavigationBounds | undefined {
  let min: [number, number, number] | undefined;
  let max: [number, number, number] | undefined;
  for (const candidate of entityBounds) {
    const bounds = normalizedEntityBounds(candidate);
    if (!bounds) continue;
    if (!min || !max) {
      min = [...bounds.min];
      max = [...bounds.max];
      continue;
    }
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], bounds.min[axis]);
      max[axis] = Math.max(max[axis], bounds.max[axis]);
    }
  }
  return min && max ? { min, max } : undefined;
}

/** Camera basis of worldNavigationCameraPose (the camera.lookAt basis). */
type FrameAxes = Readonly<{
  right: WorldNavigationVec3;
  up: WorldNavigationVec3;
  forward: WorldNavigationVec3;
}>;

function frameAxes(heading: number, elevation: number): FrameAxes {
  const sinHeading = Math.sin(heading);
  const cosHeading = Math.cos(heading);
  const sinElevation = Math.sin(elevation);
  const cosElevation = Math.cos(elevation);
  return {
    right: [cosHeading, 0, -sinHeading],
    up: [-sinHeading * sinElevation, cosElevation, -cosHeading * sinElevation],
    forward: [
      -sinHeading * cosElevation,
      -sinElevation,
      -cosHeading * cosElevation,
    ],
  };
}

function dot(a: WorldNavigationVec3, b: WorldNavigationVec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Box corners in camera-aligned coordinates (right, up, forward). */
type FramePoints = Readonly<{ x: number[]; y: number[]; z: number[] }>;

function framePoints(
  boxes: readonly WorldNavigationBounds[],
  axes: FrameAxes,
): FramePoints {
  const points: FramePoints = { x: [], y: [], z: [] };
  for (const { min, max } of boxes)
    for (let corner = 0; corner < 8; corner++) {
      const point: WorldNavigationVec3 = [
        corner & 1 ? max[0] : min[0],
        corner & 2 ? max[1] : min[1],
        corner & 4 ? max[2] : min[2],
      ];
      points.x.push(dot(point, axes.right));
      points.y.push(dot(point, axes.up));
      points.z.push(dot(point, axes.forward));
    }
  return points;
}

/**
 * Forward coordinate of the nearest camera whose image spans the points
 * exactly from `low` to `high` (normalized device coordinates) along one
 * image direction. With the camera at offset c and forward coordinate d,
 * a point (a, z) lands at (a - c) / ((z - d) · tangent); requiring every
 * point to lie between the two side planes is linear in (c, d), and both
 * planes touch the points where those two constraints meet. Any camera
 * further back can still fit them.
 */
function fittedCameraDepth(
  across: readonly number[],
  along: readonly number[],
  low: number,
  high: number,
  tangent: number,
): number {
  let lowSupport = Infinity;
  let highSupport = -Infinity;
  for (let index = 0; index < across.length; index++) {
    lowSupport = Math.min(
      lowSupport,
      across[index] - low * tangent * along[index],
    );
    highSupport = Math.max(
      highSupport,
      across[index] - high * tangent * along[index],
    );
  }
  return (lowSupport - highSupport) / ((high - low) * tangent);
}

/**
 * Camera offset along one image direction that centers the points'
 * projected span on `middle` for a camera at forward coordinate `depth`.
 * Every projection falls as the camera moves along that direction, so the
 * span's midpoint does too, and bisection between the offsets that put all
 * points on one side of `middle` finds it.
 */
function centeredCameraOffset(
  across: readonly number[],
  along: readonly number[],
  depth: number,
  middle: number,
  tangent: number,
): number {
  let low = Infinity;
  let high = -Infinity;
  for (let index = 0; index < across.length; index++) {
    const offset = across[index] - middle * tangent * (along[index] - depth);
    low = Math.min(low, offset);
    high = Math.max(high, offset);
  }
  for (let step = 0; step < 100; step++) {
    const offset = low + (high - low) / 2;
    if (offset <= low || offset >= high) break;
    let first = Infinity;
    let last = -Infinity;
    for (let index = 0; index < across.length; index++) {
      const projected =
        (across[index] - offset) / ((along[index] - depth) * tangent);
      first = Math.min(first, projected);
      last = Math.max(last, projected);
    }
    if ((first + last) / 2 > middle) low = offset;
    else high = offset;
  }
  return low + (high - low) / 2;
}

/** Closest a framing camera comes to any framed corner, in world units. */
const FRAME_NEAR_CLEARANCE = 1;

/**
 * Fit the projected corners of every entity box into the frame viewport,
 * less WORLD_NAVIGATION_FRAME_MARGIN on each side, at the current heading
 * and elevation. The camera comes as close as the limiting image direction
 * allows (never closer than content of the minimum framed size would),
 * the projected content is centered in the frame viewport in both
 * directions, and the target lies on the view axis at the depth of the
 * content's center.
 */
function frameContent(
  entityBounds: readonly WorldNavigationBounds[],
  viewportAspect: number,
  verticalFovRadians: number,
  heading: number,
  elevation: number,
  { left, right, bottom, top } = FULL_FRAME_VIEWPORT,
  minimumDistance: number = WORLD_NAVIGATION_LIMITS.minDistance,
  minimumFramedSize: number = WORLD_NAVIGATION_MIN_FRAMED_SIZE,
): Pick<WorldNavigationState, "target" | "distance"> {
  if (!Number.isFinite(viewportAspect) || viewportAspect <= 0)
    throw new RangeError("Viewport aspect must be finite and positive.");
  if (
    !Number.isFinite(verticalFovRadians) ||
    verticalFovRadians <= 0 ||
    verticalFovRadians >= Math.PI
  )
    throw new RangeError(
      "Vertical field of view must be finite and between 0 and π.",
    );
  if (
    ![left, right, bottom, top].every(Number.isFinite) ||
    left < -1 ||
    right > 1 ||
    bottom < -1 ||
    top > 1 ||
    left >= right ||
    bottom >= top
  )
    throw new RangeError(
      "Frame viewport must be a usable rectangle in the canvas.",
    );
  if (!Number.isFinite(minimumFramedSize) || minimumFramedSize < 0)
    throw new RangeError(
      "Minimum framed size must be finite and non-negative.",
    );
  const boxes = Array.isArray(entityBounds)
    ? entityBounds.flatMap((candidate) => {
        const bounds = normalizedEntityBounds(candidate);
        return bounds ? [bounds] : [];
      })
    : [];
  const bounds = unionBounds(boxes);
  if (!bounds)
    return {
      target: [0, 0, 0],
      distance: WORLD_NAVIGATION_DEFAULT_DISTANCE,
    };
  const center: WorldNavigationVec3 = [
    bounds.min[0] + (bounds.max[0] - bounds.min[0]) / 2,
    bounds.min[1] + (bounds.max[1] - bounds.min[1]) / 2,
    bounds.min[2] + (bounds.max[2] - bounds.min[2]) / 2,
  ];
  const axes = frameAxes(heading, elevation);
  const verticalTangent = Math.tan(verticalFovRadians / 2);
  const horizontalTangent = verticalTangent * viewportAspect;
  const marginX = (right - left) * WORLD_NAVIGATION_FRAME_MARGIN;
  const marginY = (top - bottom) * WORLD_NAVIGATION_FRAME_MARGIN;
  // The limiting image direction needs the camera furthest back.
  const fittedDepth = ({ x, y, z }: FramePoints) =>
    Math.min(
      fittedCameraDepth(
        x,
        z,
        left + marginX,
        right - marginX,
        horizontalTangent,
      ),
      fittedCameraDepth(y, z, bottom + marginY, top - marginY, verticalTangent),
    );
  const content = framePoints(boxes, axes);
  const half = minimumFramedSize / 2;
  const smallest = framePoints(
    [
      {
        min: [center[0] - half, center[1] - half, center[2] - half],
        max: [center[0] + half, center[1] + half, center[2] + half],
      },
    ],
    axes,
  );
  const centerDepth = dot(center, axes.forward);
  const nearestDepth = content.z.reduce(
    (nearest, depth) => Math.min(nearest, depth),
    Infinity,
  );
  const requiredDistance =
    centerDepth -
    Math.min(
      fittedDepth(content),
      fittedDepth(smallest),
      nearestDepth - FRAME_NEAR_CLEARANCE,
    );
  if (
    !Number.isFinite(requiredDistance) ||
    requiredDistance > WORLD_NAVIGATION_LIMITS.maxDistance
  )
    throw new RangeError(
      "Content cannot be framed within the navigation distance limit for this viewport.",
    );
  const distance = boundedDistance(Math.max(requiredDistance, minimumDistance));
  const cameraDepth = centerDepth - distance;
  const cameraRight = centeredCameraOffset(
    content.x,
    content.z,
    cameraDepth,
    (left + right) / 2,
    horizontalTangent,
  );
  const cameraUp = centeredCameraOffset(
    content.y,
    content.z,
    cameraDepth,
    (bottom + top) / 2,
    verticalTangent,
  );
  const targetAxis = (axis: 0 | 1 | 2) =>
    cameraRight * axes.right[axis] +
    cameraUp * axes.up[axis] +
    centerDepth * axes.forward[axis];
  const target: WorldNavigationVec3 = [
    targetAxis(0),
    targetAxis(1),
    targetAxis(2),
  ];
  if (
    !target.every(
      (axis) =>
        Number.isFinite(axis) &&
        Math.abs(axis) <= WORLD_NAVIGATION_LIMITS.maxTargetCoordinate,
    )
  )
    throw new RangeError(
      "Content cannot be framed within the navigation target limits.",
    );
  return { target, distance };
}

function requireFinitePair(value: WorldNavigationVec2, label: string) {
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    !value.every(Number.isFinite)
  )
    throw new RangeError(`${label} must contain two finite numbers.`);
}

function targetPlaneOffset(
  {
    target,
    distance,
    heading,
    elevation = WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
  }: WorldNavigationState,
  midpoint: WorldNavigationVec2,
  horizontalTangent: number,
  verticalTangent: number,
  planeHeight?: number,
): WorldNavigationVec2 | undefined {
  const sinElevation = Math.sin(elevation);
  const cosElevation = Math.cos(elevation);
  const x = clamp(midpoint[0], -1, 1) * horizontalTangent;
  const y = clamp(midpoint[1], -1, 1) * verticalTangent;
  const downwardAngle = sinElevation - y * cosElevation;
  // Near the horizon, a tiny pointer move would shift the world very far.
  if (downwardAngle < 0.05) return undefined;
  let right: number;
  let outward: number;
  if (planeHeight === undefined) {
    right = (distance * sinElevation * x) / downwardAngle;
    outward = (-distance * y) / downwardAngle;
  } else {
    // The camera sits distance·cos(elevation) behind the target and
    // cameraHeight above the held plane; follow the pointer ray down to it.
    const cameraHeight = target[1] - planeHeight + distance * sinElevation;
    if (!Number.isFinite(cameraHeight) || cameraHeight < 0.05) return undefined;
    right = (cameraHeight * x) / downwardAngle;
    outward =
      distance * cosElevation -
      (cameraHeight * (y * sinElevation + cosElevation)) / downwardAngle;
  }
  const sinHeading = Math.sin(heading);
  const cosHeading = Math.cos(heading);
  const offset: WorldNavigationVec2 = [
    right * cosHeading + outward * sinHeading,
    -right * sinHeading + outward * cosHeading,
  ];
  return offset.every(Number.isFinite) ? offset : undefined;
}

/**
 * Target change that keeps the plane point under `from` (before) under `to`
 * (after). The requested plane is used for both samples when the camera can
 * see it; otherwise both fall back to the plane through the target.
 */
function heldPlaneTargetShift(
  before: WorldNavigationState,
  after: WorldNavigationState,
  from: WorldNavigationVec2,
  to: WorldNavigationVec2,
  horizontalTangent: number,
  verticalTangent: number,
  planeHeight?: number,
): WorldNavigationVec2 | undefined {
  const sample = (plane?: number) => {
    const start = targetPlaneOffset(
      before,
      from,
      horizontalTangent,
      verticalTangent,
      plane,
    );
    const end = targetPlaneOffset(
      after,
      to,
      horizontalTangent,
      verticalTangent,
      plane,
    );
    return start && end
      ? ([start[0] - end[0], start[1] - end[1]] as const)
      : undefined;
  };
  return (
    (planeHeight === undefined ? undefined : sample(planeHeight)) ?? sample()
  );
}

/**
 * Ground-plane pan for a pointer drag from `from` to `to` (normalized device
 * coordinates). The grabbed point on the plane at `planeHeight` (default:
 * through the target) stays under the pointer. Returns undefined when either
 * pointer row is too close to the horizon for a stable ray-plane hit.
 */
export function worldNavigationGrabPanDelta(
  state: WorldNavigationState,
  from: WorldNavigationVec2,
  to: WorldNavigationVec2,
  viewportAspect: number,
  verticalFovRadians: number,
  planeHeight?: number,
): WorldNavigationVec2 | undefined {
  if (
    !Number.isFinite(viewportAspect) ||
    viewportAspect <= 0 ||
    !Number.isFinite(verticalFovRadians) ||
    verticalFovRadians <= 0 ||
    verticalFovRadians >= Math.PI
  )
    return undefined;
  if (![...from, ...to].every(Number.isFinite)) return undefined;
  const current = createWorldNavigationState(state);
  const verticalTangent = Math.tan(verticalFovRadians / 2);
  return heldPlaneTargetShift(
    current,
    current,
    from,
    to,
    verticalTangent * viewportAspect,
    verticalTangent,
    planeHeight,
  );
}

/**
 * Smallest signed angle that turns `from` onto `to`, in (-π, π].
 */
export function worldNavigationHeadingDelta(from: number, to: number): number {
  const delta = normalizedHeading(to - from);
  return delta > Math.PI ? delta - TWO_PI : delta;
}

/**
 * Target that places `point` at the center of the unobscured frame viewport
 * while distance, heading, and elevation stay fixed: an image-plane shift.
 * frame_content centers a single point (zero-size bounds) the same way.
 */
export function worldNavigationSafeViewportTarget(
  state: WorldNavigationState,
  point: WorldNavigationVec3,
  viewportAspect: number,
  verticalFovRadians: number,
  frameViewport: WorldNavigationFrameViewport = FULL_FRAME_VIEWPORT,
): WorldNavigationVec3 {
  const current = createWorldNavigationState(state);
  if (
    !Number.isFinite(viewportAspect) ||
    viewportAspect <= 0 ||
    !Number.isFinite(verticalFovRadians) ||
    verticalFovRadians <= 0 ||
    verticalFovRadians >= Math.PI
  )
    throw new RangeError("Invalid viewport projection.");
  const verticalTangent = Math.tan(verticalFovRadians / 2);
  return boundedTarget(
    safeViewportShift(
      point,
      current.distance,
      current.heading,
      current.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
      frameViewport,
      verticalTangent * viewportAspect,
      verticalTangent,
    ),
  );
}

function safeViewportShift(
  point: WorldNavigationVec3,
  distance: number,
  heading: number,
  elevation: number,
  { left, right, bottom, top }: WorldNavigationFrameViewport,
  horizontalTangent: number,
  verticalTangent: number,
): WorldNavigationVec3 {
  // Move the pose parallel to the image plane so the point projects at the
  // center of the safe rectangle. Pitch, bearing, and projection stay fixed.
  const shiftRight = -((left + right) / 2) * horizontalTangent * distance;
  const shiftUp = -((bottom + top) / 2) * verticalTangent * distance;
  const sinHeading = Math.sin(heading);
  const cosHeading = Math.cos(heading);
  const outward = -shiftUp * Math.sin(elevation);
  return [
    point[0] + shiftRight * cosHeading + outward * sinHeading,
    point[1] + shiftUp * Math.cos(elevation),
    point[2] - shiftRight * sinHeading + outward * cosHeading,
  ];
}

/**
 * Project world bounds through the navigation camera and report whether all
 * eight corners land inside the frame viewport, shrunk by `inset` NDC units on
 * every side. Corners behind the camera count as outside.
 */
export function worldNavigationBoundsInsideFrame(
  state: WorldNavigationState,
  bounds: WorldNavigationBounds,
  viewportAspect: number,
  verticalFovRadians: number,
  frameViewport: WorldNavigationFrameViewport = FULL_FRAME_VIEWPORT,
  inset = 0,
): boolean {
  const ndc = worldNavigationProjectBounds(
    state,
    bounds,
    viewportAspect,
    verticalFovRadians,
  );
  if (!ndc) return false;
  return (
    ndc.left >= frameViewport.left + inset &&
    ndc.right <= frameViewport.right - inset &&
    ndc.bottom >= frameViewport.bottom + inset &&
    ndc.top <= frameViewport.top - inset
  );
}

/**
 * Screen rectangle (normalized device coordinates) covered by the projected
 * corners of world bounds, or undefined when a corner is behind the camera.
 */
export function worldNavigationProjectBounds(
  state: WorldNavigationState,
  bounds: WorldNavigationBounds,
  viewportAspect: number,
  verticalFovRadians: number,
): WorldNavigationFrameViewport | undefined {
  const box = normalizedEntityBounds(bounds);
  if (
    !box ||
    !Number.isFinite(viewportAspect) ||
    viewportAspect <= 0 ||
    !Number.isFinite(verticalFovRadians) ||
    verticalFovRadians <= 0 ||
    verticalFovRadians >= Math.PI
  )
    return undefined;
  const current = createWorldNavigationState(state);
  const pose = worldNavigationCameraPose(current);
  const forward = [
    pose.target[0] - pose.position[0],
    pose.target[1] - pose.position[1],
    pose.target[2] - pose.position[2],
  ];
  const length = Math.hypot(forward[0], forward[1], forward[2]);
  if (!(length > 0)) return undefined;
  for (let axis = 0; axis < 3; axis++) forward[axis] /= length;
  // Right = forward × worldUp, up = right × forward (camera.lookAt basis).
  const rightLength = Math.hypot(forward[2], forward[0]);
  if (!(rightLength > 0)) return undefined;
  const right = [-forward[2] / rightLength, 0, forward[0] / rightLength];
  const up = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ];
  const verticalTangent = Math.tan(verticalFovRadians / 2);
  const horizontalTangent = verticalTangent * viewportAspect;
  let left = Infinity;
  let rightEdge = -Infinity;
  let bottom = Infinity;
  let top = -Infinity;
  for (let corner = 0; corner < 8; corner++) {
    const point = [
      corner & 1 ? box.max[0] : box.min[0],
      corner & 2 ? box.max[1] : box.min[1],
      corner & 4 ? box.max[2] : box.min[2],
    ];
    const offset = [
      point[0] - pose.position[0],
      point[1] - pose.position[1],
      point[2] - pose.position[2],
    ];
    const depth =
      offset[0] * forward[0] + offset[1] * forward[1] + offset[2] * forward[2];
    if (!(depth > 1e-6)) return undefined;
    const x =
      (offset[0] * right[0] + offset[1] * right[1] + offset[2] * right[2]) /
      (depth * horizontalTangent);
    const y =
      (offset[0] * up[0] + offset[1] * up[1] + offset[2] * up[2]) /
      (depth * verticalTangent);
    left = Math.min(left, x);
    rightEdge = Math.max(rightEdge, x);
    bottom = Math.min(bottom, y);
    top = Math.max(top, y);
  }
  return [left, rightEdge, bottom, top].every(Number.isFinite)
    ? { left, right: rightEdge, bottom, top }
    : undefined;
}

/** Apply a pure navigation command and return a fresh normalized state. */
export function applyWorldNavigationCommand(
  state: WorldNavigationState,
  command: WorldNavigationCommand,
): WorldNavigationState {
  const current = createWorldNavigationState(state);
  switch (command.type) {
    case "pan": {
      requireFinitePair(command.delta, "Pan delta");
      return {
        ...current,
        target: boundedTarget([
          current.target[0] + command.delta[0],
          current.target[1],
          current.target[2] + command.delta[1],
        ]),
      };
    }
    case "zoom": {
      if (!Number.isFinite(command.factor) || command.factor <= 0)
        throw new RangeError("Zoom factor must be finite and positive.");
      return {
        ...current,
        distance: boundedDistance(current.distance * command.factor),
      };
    }
    case "transform_view": {
      requireFinitePair(command.from, "Previous touch midpoint");
      requireFinitePair(command.to, "Current touch midpoint");
      if (
        !Number.isFinite(command.factor) ||
        command.factor <= 0 ||
        !Number.isFinite(command.rotation) ||
        !Number.isFinite(command.viewportAspect) ||
        command.viewportAspect <= 0 ||
        !Number.isFinite(command.verticalFovRadians) ||
        command.verticalFovRadians <= 0 ||
        command.verticalFovRadians >= Math.PI
      )
        throw new RangeError("Invalid touch camera transform.");
      const next = {
        ...current,
        heading: normalizedHeading(current.heading + command.rotation),
        distance: boundedDistance(current.distance * command.factor),
      };
      const verticalTangent = Math.tan(command.verticalFovRadians / 2);
      const horizontalTangent = verticalTangent * command.viewportAspect;
      const planeHeight =
        command.planeHeight !== undefined &&
        Number.isFinite(command.planeHeight)
          ? command.planeHeight
          : undefined;
      const shift = heldPlaneTargetShift(
        current,
        next,
        command.from,
        command.to,
        horizontalTangent,
        verticalTangent,
        planeHeight,
      );
      if (!shift) return next;
      return {
        ...next,
        target: boundedTarget([
          current.target[0] + shift[0],
          current.target[1],
          current.target[2] + shift[1],
        ]),
      };
    }
    case "rotate_to_heading": {
      if (!Number.isFinite(command.heading))
        throw new RangeError("Navigation heading must be finite.");
      return { ...current, heading: normalizedHeading(command.heading) };
    }
    case "north_reset":
      return { ...current, heading: 0 };
    case "frame_content":
      return {
        ...current,
        ...frameContent(
          command.committedEntityBounds,
          command.viewportAspect,
          command.verticalFovRadians,
          current.heading,
          current.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
          command.frameViewport,
          command.minimumDistance,
          command.minimumFramedSize,
        ),
      };
  }
}

/** How a renderer presents a change of the navigation goal. */
export type WorldNavigationMotionMode = "instant" | "ease";

/** Critically damped angular frequency: about 95% of a step in 300 ms. */
const MOTION_SPRING_OMEGA = 16;
const MOTION_FLIGHT_MIN_SECONDS = 0.55;
const MOTION_FLIGHT_MAX_SECONDS = 1.5;
/** Fly (zoom out, pan, zoom in) when the target leaves the current view. */
const MOTION_FLIGHT_PAN_VIEWS = 1.25;
const MOTION_FLIGHT_ZOOM_RATIO = 3;
const SQRT2 = Math.SQRT2;

type MotionFlight = {
  from: WorldNavigationState;
  to: WorldNavigationState;
  elapsed: number;
  duration: number;
  path: (t: number) => readonly [number, number, number];
};

function sameNavigation(
  a: WorldNavigationState,
  b: WorldNavigationState,
): boolean {
  return (
    a === b ||
    (a.target[0] === b.target[0] &&
      a.target[1] === b.target[1] &&
      a.target[2] === b.target[2] &&
      a.distance === b.distance &&
      a.heading === b.heading &&
      a.elevation === b.elevation)
  );
}

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Van Wijk and Nuij's optimal zoom-and-pan path between two ground views
 * (center x, center z, view width). Width is proportional to distance.
 */
function zoomPanPath(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
): { path: (t: number) => readonly [number, number, number]; length: number } {
  const [ux0, uy0, w0] = from;
  const [ux1, uy1, w1] = to;
  const dx = ux1 - ux0;
  const dy = uy1 - uy0;
  const d2 = dx * dx + dy * dy;
  const rho = SQRT2;
  const rho2 = 2;
  const rho4 = 4;
  if (d2 < 1e-12) {
    const length = Math.log(w1 / w0) / rho;
    return {
      length: Math.abs(length),
      path: (t) => [
        ux0 + t * dx,
        uy0 + t * dy,
        w0 * Math.exp(rho * t * length),
      ],
    };
  }
  const d1 = Math.sqrt(d2);
  const b0 = (w1 * w1 - w0 * w0 + rho4 * d2) / (2 * w0 * rho2 * d1);
  const b1 = (w1 * w1 - w0 * w0 - rho4 * d2) / (2 * w1 * rho2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const length = (r1 - r0) / rho;
  const coshR0 = Math.cosh(r0);
  return {
    length,
    path: (t) => {
      const s = t * length;
      const u =
        (w0 / (rho2 * d1)) * (coshR0 * Math.tanh(rho * s + r0) - Math.sinh(r0));
      return [
        ux0 + u * dx,
        uy0 + u * dy,
        (w0 * coshR0) / Math.cosh(rho * s + r0),
      ];
    },
  };
}

function needsFlight(from: WorldNavigationState, to: WorldNavigationState) {
  const travel = Math.hypot(
    to.target[0] - from.target[0],
    to.target[2] - from.target[2],
  );
  const view = Math.max(from.distance, to.distance);
  const zoomRatio = Math.max(
    from.distance / to.distance,
    to.distance / from.distance,
  );
  return (
    travel > MOTION_FLIGHT_PAN_VIEWS * view ||
    zoomRatio > MOTION_FLIGHT_ZOOM_RATIO
  );
}

function createFlight(
  from: WorldNavigationState,
  to: WorldNavigationState,
): MotionFlight | undefined {
  const { path, length } = zoomPanPath(
    [from.target[0], from.target[2], from.distance],
    [to.target[0], to.target[2], to.distance],
  );
  if (!Number.isFinite(length) || length <= 0) return undefined;
  const probe = path(0.5);
  if (!probe.every(Number.isFinite)) return undefined;
  return {
    from,
    to,
    elapsed: 0,
    duration: clamp(
      0.35 + 0.22 * length,
      MOTION_FLIGHT_MIN_SECONDS,
      MOTION_FLIGHT_MAX_SECONDS,
    ),
    path,
  };
}

/**
 * Presentation state for navigation. The goal is the authoritative pose used
 * by gestures and saved views; the displayed pose eases toward it. Direct
 * manipulation is applied instantly so the ground stays under the pointer;
 * discrete commands spring (about 300 ms), and long moves fly out, across,
 * and back in. Reduced motion always shows the goal immediately.
 */
export class WorldNavigationMotion {
  private key: string | undefined;
  private shown: WorldNavigationState | undefined;
  private goal: WorldNavigationState | undefined;
  /** Spring velocity for target x, y, z, distance, heading, elevation. */
  private readonly velocity = [0, 0, 0, 0, 0, 0];
  private flight: MotionFlight | undefined;
  private pendingMode: WorldNavigationMotionMode | undefined;

  /** True when the displayed pose equals the goal. */
  get settled(): boolean {
    return (
      !this.flight && (!this.shown || !this.goal || this.shown === this.goal)
    );
  }

  /** Displayed pose for this key, if one has been presented. */
  displayed(key: string): WorldNavigationState | undefined {
    return this.key === key ? this.shown : undefined;
  }

  /**
   * Announce a new goal. "instant" is for direct manipulation and resets;
   * "ease" animates from the currently displayed pose.
   */
  retarget(
    key: string,
    goal: WorldNavigationState,
    mode: WorldNavigationMotionMode,
  ): void {
    if (this.key !== key || !this.shown) {
      this.reset(key, goal);
      return;
    }
    this.pendingMode = mode;
    this.applyGoal(goal, mode);
  }

  /** Forget any animation and show the goal. */
  reset(key: string, goal: WorldNavigationState): void {
    this.key = key;
    this.shown = goal;
    this.goal = goal;
    this.flight = undefined;
    this.pendingMode = undefined;
    this.velocity.fill(0);
  }

  /**
   * Advance by dt seconds toward the latest goal and return the pose to draw.
   * A goal that changed without retarget (for example an authored camera
   * arriving) eases.
   */
  update(
    key: string,
    goal: WorldNavigationState,
    deltaSeconds: number,
    reducedMotion: boolean,
  ): WorldNavigationState {
    if (this.key !== key || !this.shown || !this.goal) {
      this.reset(key, goal);
      return goal;
    }
    if (!sameNavigation(goal, this.goal))
      this.applyGoal(goal, this.pendingMode ?? "ease");
    this.pendingMode = undefined;
    if (reducedMotion) {
      this.shown = this.goal;
      this.flight = undefined;
      this.velocity.fill(0);
      return this.shown;
    }
    const dt = Number.isFinite(deltaSeconds) ? clamp(deltaSeconds, 0, 0.25) : 0;
    if (this.flight) this.stepFlight(dt);
    else if (this.shown !== this.goal) this.stepSpring(dt);
    return this.shown;
  }

  private applyGoal(
    goal: WorldNavigationState,
    mode: WorldNavigationMotionMode,
  ) {
    const shown = this.shown!;
    this.goal = goal;
    if (mode === "instant" || sameNavigation(shown, goal)) {
      this.shown = goal;
      this.flight = undefined;
      this.velocity.fill(0);
      return;
    }
    if (needsFlight(shown, goal)) {
      const flight = createFlight(shown, goal);
      if (flight) {
        this.flight = flight;
        this.velocity.fill(0);
        return;
      }
    }
    // Keep spring velocity so successive steps (wheel ticks) stay continuous.
    this.flight = undefined;
  }

  private stepFlight(dt: number) {
    const flight = this.flight!;
    flight.elapsed += dt;
    const progress = clamp(flight.elapsed / flight.duration, 0, 1);
    if (progress >= 1) {
      this.flight = undefined;
      this.shown = this.goal;
      return;
    }
    const t = easeInOutCubic(progress);
    const [x, z, distance] = flight.path(t);
    const { from, to } = flight;
    const fromElevation =
      from.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS;
    const toElevation =
      to.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS;
    this.shown = createWorldNavigationState({
      target: [x, from.target[1] + (to.target[1] - from.target[1]) * t, z],
      distance,
      heading:
        from.heading +
        worldNavigationHeadingDelta(from.heading, to.heading) * t,
      elevation: fromElevation + (toElevation - fromElevation) * t,
    });
  }

  private stepSpring(dt: number) {
    const shown = this.shown!;
    const goal = this.goal!;
    const shownElevation =
      shown.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS;
    const goalElevation =
      goal.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS;
    // Offsets from the goal; heading takes the short way around.
    const offsets = [
      shown.target[0] - goal.target[0],
      shown.target[1] - goal.target[1],
      shown.target[2] - goal.target[2],
      shown.distance - goal.distance,
      -worldNavigationHeadingDelta(shown.heading, goal.heading),
      shownElevation - goalElevation,
    ];
    const decay = Math.exp(-MOTION_SPRING_OMEGA * dt);
    for (let index = 0; index < offsets.length; index++) {
      const offset = offsets[index];
      const velocity = this.velocity[index];
      const carry = (velocity + MOTION_SPRING_OMEGA * offset) * dt;
      this.velocity[index] = (velocity - MOTION_SPRING_OMEGA * carry) * decay;
      offsets[index] = (offset + carry) * decay;
    }
    const scale = Math.max(goal.distance, WORLD_NAVIGATION_LIMITS.minDistance);
    const positionTolerance = scale * 2e-4;
    const angleTolerance = 2e-4;
    const close =
      Math.abs(offsets[0]) < positionTolerance &&
      Math.abs(offsets[1]) < positionTolerance &&
      Math.abs(offsets[2]) < positionTolerance &&
      Math.abs(offsets[3]) < positionTolerance &&
      Math.abs(offsets[4]) < angleTolerance &&
      Math.abs(offsets[5]) < angleTolerance &&
      Math.abs(this.velocity[0]) < positionTolerance * MOTION_SPRING_OMEGA &&
      Math.abs(this.velocity[1]) < positionTolerance * MOTION_SPRING_OMEGA &&
      Math.abs(this.velocity[2]) < positionTolerance * MOTION_SPRING_OMEGA &&
      Math.abs(this.velocity[3]) < positionTolerance * MOTION_SPRING_OMEGA &&
      Math.abs(this.velocity[4]) < angleTolerance * MOTION_SPRING_OMEGA &&
      Math.abs(this.velocity[5]) < angleTolerance * MOTION_SPRING_OMEGA;
    if (close) {
      this.shown = goal;
      this.velocity.fill(0);
      return;
    }
    this.shown = createWorldNavigationState({
      target: [
        goal.target[0] + offsets[0],
        goal.target[1] + offsets[1],
        goal.target[2] + offsets[2],
      ],
      distance: goal.distance + offsets[3],
      heading: goal.heading + offsets[4],
      ...((goal.elevation !== undefined || shown.elevation !== undefined) && {
        elevation: goalElevation + offsets[5],
      }),
    });
  }
}
