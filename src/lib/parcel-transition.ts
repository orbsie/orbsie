export type Vec3 = readonly [number, number, number];

export type ParcelFrame = {
  normal: Vec3;
  east: Vec3;
  north: Vec3;
  spinPhase: number;
};

export type ParcelTransitionState = {
  progress: number;
  target: 0 | 1;
  elapsed: number;
  uiElapsed: number;
  uiProgress: number;
  settled: boolean;
  from: number;
  /** Seconds this leg takes: the full descent, or the short reopen arrival. */
  duration: number;
};

const TAU = Math.PI * 2;
export const PARCEL_TRANSITION_SECONDS = 3.8;
/** Reopening an Orb from the planet plays only the end of the descent. */
export const PARCEL_ARRIVAL_FROM = 0.7;
export const PARCEL_ARRIVAL_SECONDS = 0.95;
export const COMPOSER_TRANSITION_SECONDS = 0.85;
export const PARCEL_SETTLE_THRESHOLD = 0.995;

function hashProjectId(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function unit(value: Vec3): Vec3 {
  const length = Math.hypot(...value);
  return length > 0
    ? [value[0] / length, value[1] / length, value[2] / length]
    : [0, 1, 0];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/** Return a stable surface point and right-handed tangent basis for a project. */
export function parcelFrame(projectId: string): ParcelFrame {
  const hash = hashProjectId(projectId);
  const latitude = ((hash & 0xffff) / 0xffff - 0.5) * 0.9;
  const longitude = (((hash >>> 16) & 0xffff) / 0xffff - 0.5) * TAU;
  const cosLatitude = Math.cos(latitude);
  const normal = unit([
    cosLatitude * Math.cos(longitude),
    Math.sin(latitude),
    cosLatitude * Math.sin(longitude),
  ]);
  const reference: Vec3 = Math.abs(normal[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0];
  const east = unit(cross(reference, normal));
  const north = unit(cross(normal, east));
  return {
    normal,
    east,
    north,
    spinPhase: ((Math.imul(hash, 2654435761) >>> 0) / 0xffffffff) * TAU,
  };
}

export function clampProgress(value: number) {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

export function smoothTransition(value: number, start = 0, end = 1) {
  const range = Math.max(0.0001, end - start);
  const t = clampProgress((value - start) / range);
  return t * t * (3 - 2 * t);
}

// The parcel's path keeps the original globe proportions: a planet that
// grows sevenfold and sinks until its top reaches the workspace origin.
function parcelPathScale(progress: number) {
  const value = clampProgress(progress);
  return 1 + value * value * 6;
}

// Once the parcel has turned toward the camera, the visible planet grows much
// faster than the parcel's path, as a planet does while it is approached: its
// horizon flattens toward the workspace ground before the globe fades out.
const GLOBE_APPROACH_START = 0.4;
const GLOBE_APPROACH_GROWTH = 2.77;

/** Uniform scale of the visible planet; its art radius is 3. */
export function globeScale(progress: number) {
  const value = clampProgress(progress);
  return (
    parcelPathScale(value) *
    Math.exp(
      GLOBE_APPROACH_GROWTH * smoothTransition(value, GLOBE_APPROACH_START, 1),
    )
  );
}

export type Quaternion = readonly [number, number, number, number];

/**
 * The landing globe's art radius. Equal to ORB_PLANET_RADIUS, which lives in
 * landing-orb-presentation (a module that imports this one).
 */
export const PARCEL_PLANET_RADIUS = 3;
// The planet holds its authored landing pose through the opening ease, whose
// framing budgets only the idle roll, then turns the parcel to its top.
const PLANET_TURN_START = 0.1;
const PLANET_TURN_END = 0.55;
// While the globe is visible the parcel keeps the planet's proportions: one
// planet radius spans at least this many workspace meters, so the world sits
// on the curved surface instead of a sheet wider than the planet.
const PARCEL_WORLD_METERS_PER_RADIUS = 56;
/**
 * Widest arc of the globe, in radians, that a world covers while the globe
 * shows. The parcel is a flat sheet, so its rim rises off the curved surface
 * by 1/cos(arc) - 1: at most 3.5% of the radius here. A wider world is
 * shrunk onto the parcel instead of overhanging the globe.
 */
export const PARCEL_FOOTPRINT_RADIANS = 0.25;
// After this the globe is fading out and the parcel grows to full size.
const PARCEL_GROWTH_START = 0.6;

/** Workspace meters that one planet radius spans for a world this wide. */
export function parcelMetersPerRadius(worldRadius = 0) {
  const radius =
    Number.isFinite(worldRadius) && worldRadius > 0 ? worldRadius : 0;
  return Math.max(
    PARCEL_WORLD_METERS_PER_RADIUS,
    radius / PARCEL_FOOTPRINT_RADIANS,
  );
}

/** Arc of the globe, in radians, that a world this wide covers. */
export function parcelFootprint(worldRadius = 0) {
  const radius =
    Number.isFinite(worldRadius) && worldRadius > 0 ? worldRadius : 0;
  return radius / parcelMetersPerRadius(radius);
}

type HorizontalBounds = {
  readonly min: readonly number[];
  readonly max: readonly number[];
};

/**
 * Horizontal reach of a world from its origin, the point the parcel marks:
 * the farthest corner of any entity's world bounds in the ground plane.
 */
export function parcelWorldRadius(
  bounds: Iterable<HorizontalBounds | undefined>,
) {
  let radius = 0;
  for (const entry of bounds) {
    if (!entry) continue;
    const x = Math.max(Math.abs(entry.min[0]), Math.abs(entry.max[0]));
    const z = Math.max(Math.abs(entry.min[2]), Math.abs(entry.max[2]));
    const reach = Math.hypot(x, z);
    if (Number.isFinite(reach)) radius = Math.max(radius, reach);
  }
  return radius;
}

const PARCEL_WORLD_FIT_SECONDS = 0.25;

/**
 * Ease the world radius the parcel is fitted to. Seeds that stream in during
 * a descent widen the world; easing keeps the parcel from jumping in scale.
 */
export function easeParcelWorldRadius(
  current: number,
  target: number,
  deltaSeconds: number,
  reducedMotion = false,
) {
  const goal = Number.isFinite(target) && target > 0 ? target : 0;
  if (reducedMotion || !Number.isFinite(current)) return goal;
  const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
  const next =
    goal + (current - goal) * Math.exp(-dt / PARCEL_WORLD_FIT_SECONDS);
  return Math.abs(next - goal) < 1e-3 ? goal : next;
}

/** Portion of the planet's quarter turn from facing the camera to its top. */
export function parcelPlanetTurn(progress: number) {
  return smoothTransition(progress, PLANET_TURN_START, PLANET_TURN_END);
}

/** World scale of the parcel contents during the descent. */
export function parcelIslandScale(progress: number, worldRadius = 0) {
  const value = clampProgress(progress);
  const attached =
    (PARCEL_PLANET_RADIUS * parcelPathScale(value)) /
    parcelMetersPerRadius(worldRadius);
  // Interpolate in log space so growth reads as a steady approach.
  return Math.exp(
    Math.log(attached) * (1 - smoothTransition(value, PARCEL_GROWTH_START, 1)),
  );
}

/** Glow of the parcel beacon that marks the landing site before seeds form. */
export function parcelBeaconIntensity(progress: number) {
  const value = clampProgress(progress);
  return (
    smoothTransition(value, 0, 0.025) * (1 - smoothTransition(value, 0.3, 0.52))
  );
}

const BEACON_HANDOFF_SECONDS = 0.45;

/**
 * Advance the beacon's handoff to the first seed: 0 while the parcel is empty,
 * easing to 1 once a seed has arrived, when the seed marks the spot instead.
 */
export function parcelBeaconHandoff(
  current: number,
  seeded: boolean,
  deltaSeconds: number,
  reducedMotion = false,
) {
  const target = seeded ? 1 : 0;
  if (reducedMotion) return target;
  const step =
    (Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0) /
    BEACON_HANDOFF_SECONDS;
  const value = clampProgress(current);
  return value < target
    ? Math.min(target, value + step)
    : Math.max(target, value - step);
}

// Seeds rest on the highest relief within this arc of the parcel, so the
// surface never covers them.
const PARCEL_REST_RINGS = [0.06, 0.12, 0.18];
// A wider world's flat sheet must also clear the relief out to its rim.
const PARCEL_RIM_RINGS = [0.21, 0.24, 0.27];
const PARCEL_RING_SPACING = 0.03;

/** Relief around the parcel, sampled once per theme. */
export type ParcelSurfaceProfile = {
  /** Highest surface radius within the resting footprint. */
  readonly rest: number;
  /** [arc, highest surface radius] of each ring beyond it. */
  readonly rims: readonly (readonly [number, number])[];
};

function surfaceRing(
  sample: (x: number, y: number, z: number) => number,
  angle: number,
  count: number,
) {
  let highest = -Infinity;
  for (let step = 0; step < count; step++) {
    const around = (step / count) * TAU;
    highest = Math.max(
      highest,
      sample(
        Math.sin(angle) * Math.cos(around),
        Math.sin(angle) * Math.sin(around),
        Math.cos(angle),
      ),
    );
  }
  return highest;
}

/**
 * Sample the globe's relief, as a fraction of the planet radius, in rings
 * around the art's front point (+Z), where the parcel sits.
 */
export function parcelSurfaceProfile(
  sample: (x: number, y: number, z: number) => number,
): ParcelSurfaceProfile {
  let rest = sample(0, 0, 1);
  for (const angle of PARCEL_REST_RINGS)
    rest = Math.max(rest, surfaceRing(sample, angle, 12));
  const rims: (readonly [number, number])[] = [];
  for (const angle of PARCEL_RIM_RINGS) {
    const highest = surfaceRing(sample, angle, 24);
    if (Number.isFinite(highest)) rims.push([angle, highest]);
  }
  return { rest: Number.isFinite(rest) && rest > 0 ? rest : 1, rims };
}

/**
 * Surface radius the parcel rests on, as a fraction of the planet radius:
 * the highest relief of its resting footprint, raised where a wider world's
 * flat sheet would otherwise cut into relief farther out.
 */
export function parcelSurfaceRadius(
  profile: ParcelSurfaceProfile,
  worldRadius = 0,
) {
  const footprint = parcelFootprint(worldRadius);
  let surface = profile.rest;
  // The sheet stands 1/cos(arc) above the surface it rests on at that arc.
  for (const [angle, highest] of profile.rims)
    if (angle - PARCEL_RING_SPACING < footprint)
      surface = Math.max(surface, highest * Math.cos(angle));
  return surface;
}

export type ParcelDescentPose = {
  progress: number;
  /** 0 while the planet faces the camera, 1 once the parcel is on top. */
  turn: number;
  planetCenter: Vec3;
  planetRadius: number;
  /** Uniform scale of the planet group (its art radius is 3). */
  planetScale: number;
  planetQuaternion: Quaternion;
  /** Surface normal at the parcel, in world space. */
  parcelNormal: Vec3;
  /** Surface radius the parcel rests on, as a fraction of planetRadius. */
  surface: number;
  islandPosition: Vec3;
  islandQuaternion: Quaternion;
  islandScale: number;
  beacon: number;
};

/**
 * The one pose both renderers use for the planet and its parcel.
 *
 * The visible parcel is the art's front point, the point facing the landing
 * camera. After the opening ease the planet turns about +X until that point is
 * on top (+Z to +Y), unwinding the idle roll on the way, so the parcel always
 * ends north-up. The parcel rests on the surface at that point, and its
 * tangent frame is a pure tilt about +X, so its contents never swing in yaw.
 *
 * `roll` is the frozen landing roll about the view axis. `surface` is the
 * planet radius multiplier at the parcel (see parcelSurfaceRadius), and
 * `worldRadius` the world's horizontal reach (see parcelWorldRadius).
 */
export function parcelDescentPose(
  progress: number,
  roll = 0,
  surface = 1,
  worldRadius = 0,
): ParcelDescentPose {
  const value = clampProgress(progress);
  const turn = parcelPlanetTurn(value);
  const tilt = (Math.PI / 2) * turn;
  const unwound = (Number.isFinite(roll) ? roll : 0) * (1 - turn);
  const planetScale = globeScale(value);
  const planetRadius = PARCEL_PLANET_RADIUS * planetScale;
  const lift = Number.isFinite(surface) && surface > 0 ? surface : 1;
  const normal: Vec3 = [0, Math.sin(tilt), Math.cos(tilt)];
  // The parcel follows the original globe's surface point, raised by the
  // relief at first and settling onto the workspace origin at the end. The
  // visible planet hangs from it, so the parcel always rests on its surface.
  const pathRadius = PARCEL_PLANET_RADIUS * parcelPathScale(value);
  const pathReach = pathRadius * (1 + (lift - 1) * (1 - value));
  const islandPosition: Vec3 = [
    0,
    -value * pathRadius + normal[1] * pathReach,
    normal[2] * pathReach,
  ];
  const reach = planetRadius * lift;
  const planetCenter: Vec3 = [
    0,
    islandPosition[1] - normal[1] * reach,
    islandPosition[2] - normal[2] * reach,
  ];
  const sinTilt = Math.sin(tilt / 2);
  const cosTilt = Math.cos(tilt / 2);
  const sinRoll = Math.sin(unwound / 2);
  const cosRoll = Math.cos(unwound / 2);
  const islandTilt = (Math.PI / 2 - tilt) / 2;
  return {
    progress: value,
    turn,
    planetCenter,
    planetRadius,
    planetScale,
    // R(X, -tilt) * R(Z, roll)
    planetQuaternion: [
      -sinTilt * cosRoll,
      sinTilt * sinRoll,
      cosTilt * sinRoll,
      cosTilt * cosRoll,
    ],
    parcelNormal: normal,
    surface: lift,
    islandPosition,
    // R(X, pi/2 - tilt) maps the parcel's up axis onto the surface normal.
    islandQuaternion: [Math.sin(islandTilt), 0, 0, Math.cos(islandTilt)],
    islandScale: parcelIslandScale(value, worldRadius),
    beacon: parcelBeaconIntensity(value),
  };
}

export function createParcelTransition(progress = 0): ParcelTransitionState {
  const value = clampProgress(progress);
  const target: 0 | 1 = value >= 1 ? 1 : 0;
  return {
    progress: value,
    target,
    elapsed: target === value ? PARCEL_TRANSITION_SECONDS : 0,
    uiElapsed: target === 1 ? COMPOSER_TRANSITION_SECONDS : 0,
    uiProgress: target,
    settled: target === 1 ? value >= PARCEL_SETTLE_THRESHOLD : value <= 0,
    from: value,
    duration: PARCEL_TRANSITION_SECONDS,
  };
}

/**
 * The short arrival into an Orb opened from the planet: the last part of the
 * descent, with the composer already in its workspace layout target. An
 * ascent that is still above the arrival's start lands from where it is, at
 * the arrival's pace, instead of jumping back.
 */
export function createParcelArrival(
  progress = PARCEL_ARRIVAL_FROM,
): ParcelTransitionState {
  const from = Math.max(PARCEL_ARRIVAL_FROM, clampProgress(progress));
  if (from >= 1) return createParcelTransition(1);
  return {
    progress: from,
    target: 1,
    elapsed: 0,
    uiElapsed: COMPOSER_TRANSITION_SECONDS,
    uiProgress: 1,
    settled: from >= PARCEL_SETTLE_THRESHOLD,
    from,
    duration: (PARCEL_ARRIVAL_SECONDS * (1 - from)) / (1 - PARCEL_ARRIVAL_FROM),
  };
}

/**
 * Advance the shared camera/composer transition without tying it to network
 * progress. The duration is intentionally finite so the visual handoff and
 * UI arrival can be coordinated without a completion timer in the store.
 */
export function stepParcelTransition(
  state: ParcelTransitionState,
  target: 0 | 1,
  deltaSeconds: number,
  reducedMotion = false,
): ParcelTransitionState {
  // The camera and composer are elapsed-time animations. A slow frame must
  // not stretch the descent or hold a saved scene out of review.
  const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
  const targetChanged = state.target !== target;
  const from = targetChanged ? state.progress : state.from;
  // A reversal always plays at the full descent pace.
  const duration =
    targetChanged || !Number.isFinite(state.duration) || !(state.duration > 0)
      ? PARCEL_TRANSITION_SECONDS
      : state.duration;
  const elapsed = targetChanged
    ? Math.min(duration, dt)
    : Math.min(duration, state.elapsed + dt);
  const normalized = elapsed / duration;
  const progress = reducedMotion
    ? target
    : from + (target - from) * smoothTransition(normalized);
  const uiElapsed = reducedMotion
    ? target === 1
      ? COMPOSER_TRANSITION_SECONDS
      : 0
    : Math.max(
        0,
        Math.min(
          COMPOSER_TRANSITION_SECONDS,
          targetChanged
            ? target === 1
              ? dt
              : COMPOSER_TRANSITION_SECONDS - dt
            : state.uiElapsed + (target === 1 ? dt : -dt),
        ),
      );
  const uiProgress =
    COMPOSER_TRANSITION_SECONDS > 0
      ? smoothTransition(uiElapsed / COMPOSER_TRANSITION_SECONDS)
      : target;
  return {
    progress: clampProgress(progress),
    target,
    elapsed,
    uiElapsed,
    uiProgress,
    settled:
      target === 1
        ? progress >= PARCEL_SETTLE_THRESHOLD
        : progress <= 1 - PARCEL_SETTLE_THRESHOLD,
    from,
    duration,
  };
}

/**
 * Browser checks define `globalThis.__orbsieDescentProbe` before the app
 * loads to pin the shared transition at a fixed progress and read the
 * renderers' descent geometry. The application never creates it, so a frame
 * without a probe pays one property read.
 */
export type ParcelDescentProbe = {
  /** Pin the transition at this progress while it is set. */
  hold?: number;
  /** Hide the globe or the parcel contents for one-layer comparisons. */
  hidePlanet?: boolean;
  hideIsland?: boolean;
  webgl?: unknown;
  software?: unknown;
};

export function parcelDescentProbe(): ParcelDescentProbe | undefined {
  return (globalThis as { __orbsieDescentProbe?: ParcelDescentProbe })
    .__orbsieDescentProbe;
}

function heldParcelTransition(
  state: ParcelTransitionState,
): ParcelTransitionState {
  const hold = parcelDescentProbe()?.hold;
  if (typeof hold !== "number" || !Number.isFinite(hold)) return state;
  const progress = clampProgress(hold);
  // Releasing the hold continues the same elapsed-time move from here.
  return { ...state, progress, from: progress, elapsed: 0, settled: false };
}

type UiBox = { x: number; y: number; width: number; height: number };
const COMPOSER_MOTION_STYLES = ["translate", "width", "height", "min-height"];

/**
 * The mounted editor and renderer share this controller. The controller only
 * writes CSS properties on the composer during frames; it never schedules a
 * React/store update for animation progress.
 */
export class ParcelTransitionController {
  private state = createParcelTransition();
  private rendererAttachments = new Set<symbol>();
  private uiElement: HTMLElement | undefined;
  private uiLanding: boolean | undefined;
  private uiFrom: UiBox | undefined;
  private uiTo: UiBox | undefined;
  private uiLegProgress = 1;
  private arrivalRequested = false;

  get snapshot() {
    return this.state;
  }

  get hasRenderer() {
    return this.rendererAttachments.size > 0;
  }

  /**
   * The composer's resting box (viewport pixels) while it moves between the
   * landing and workspace layouts; undefined when it is not moving.
   */
  get uiDestination(): Readonly<UiBox> | undefined {
    return this.uiLegProgress < 1 ? this.uiTo : undefined;
  }

  attachRenderer() {
    const token = Symbol("renderer");
    this.rendererAttachments.add(token);
    let attached = true;
    return () => {
      if (attached) {
        attached = false;
        this.rendererAttachments.delete(token);
      }
    };
  }

  markRendererUnavailable() {
    this.rendererAttachments.clear();
    this.uiLegProgress = 1;
    this.applyUi();
  }

  reset(progress: 0 | 1) {
    // A new project resets the camera even while the same composer is moving.
    this.state = createParcelTransition(progress);
  }

  /**
   * Open an Orb from the planet with the short end of the descent instead of
   * a cut. Reduced motion still cuts straight to the workspace.
   */
  arrive(reducedMotion = false) {
    this.state = reducedMotion
      ? createParcelTransition(1)
      : createParcelArrival(this.state.progress);
  }

  /**
   * The landing UI calls this just before it opens an Orb the user chose, so
   * that open lands with the arrival. Any other open, such as a reload, a
   * history step or a play link, cuts straight into the workspace.
   */
  requestArrival() {
    this.arrivalRequested = true;
  }

  /** Renderers take the request on the next project or phase change. */
  takeArrivalRequest() {
    const requested = this.arrivalRequested;
    this.arrivalRequested = false;
    return requested;
  }

  setTarget(target: 0 | 1) {
    if (this.state.target === target) return;
    this.state = stepParcelTransition(this.state, target, 0);
  }

  step(deltaSeconds: number, reducedMotion = false) {
    const frameSeconds = Number.isFinite(deltaSeconds)
      ? Math.max(0, deltaSeconds)
      : 0;
    this.state = heldParcelTransition(
      stepParcelTransition(
        this.state,
        this.state.target,
        frameSeconds,
        reducedMotion,
      ),
    );
    if (this.uiLegProgress < 1) {
      this.uiLegProgress = reducedMotion
        ? 1
        : Math.min(
            1,
            this.uiLegProgress + frameSeconds / COMPOSER_TRANSITION_SECONDS,
          );
      this.applyUi();
    }
    return this.state;
  }

  /** Register the persistent composer independently of renderer resets. */
  attachUi(element: HTMLElement | null) {
    this.uiElement = element ?? undefined;
    this.refreshUi();
    return () => {
      if (!element || this.uiElement !== element) return;
      this.clearUiStyles(element);
      element.removeAttribute("data-parcel-moving");
      this.uiElement = undefined;
      this.uiLanding = undefined;
      this.uiFrom = undefined;
      this.uiTo = undefined;
      this.uiLegProgress = 1;
    };
  }

  /** React calls this after committing the new landing or workspace layout. */
  setUiLayout(landing: boolean) {
    const element = this.uiElement;
    if (!element || this.uiLanding === landing) return;
    const from = this.currentUiBox();
    const changed = this.uiLanding !== undefined;
    this.uiLanding = landing;
    if (changed) element.setAttribute("data-parcel-moving", "");
    if (
      changed &&
      from &&
      this.hasRenderer &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
      !element.hasAttribute("data-keyboard-open")
    ) {
      this.uiFrom = from;
      this.uiTo = undefined;
      this.uiLegProgress = 0;
    } else {
      this.uiLegProgress = 1;
    }
    this.refreshUi();
  }

  /** Re-measure a responsive destination without disturbing active motion. */
  refreshUi() {
    const element = this.uiElement;
    if (!element || typeof window === "undefined") return;
    const current = this.currentUiBox();
    this.clearUiStyles(element);
    this.uiTo = this.measure(element);
    if (
      current &&
      this.uiLegProgress < 1 &&
      !element.hasAttribute("data-keyboard-open")
    ) {
      // A resize or a previously collapsed sheet can put the starting box
      // outside the viewport. Fit it before moving to the new layout.
      const width = Math.min(current.width, window.innerWidth);
      const height = Math.min(current.height, window.innerHeight);
      this.uiFrom = {
        width,
        height,
        x: Math.max(0, Math.min(current.x, window.innerWidth - width)),
        y: Math.max(0, Math.min(current.y, window.innerHeight - height)),
      };
      this.uiLegProgress = 0;
    } else {
      this.uiFrom = this.uiTo;
      this.uiLegProgress = 1;
    }
    this.applyUi();
  }

  private measure(element: HTMLElement): UiBox {
    const rect = element.getBoundingClientRect();
    return {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
    };
  }

  private clearUiStyles(element: HTMLElement) {
    for (const property of COMPOSER_MOTION_STYLES)
      element.style.removeProperty(property);
  }

  private currentUiBox() {
    const from = this.uiFrom;
    const to = this.uiTo;
    if (!from || !to) return from ?? to;
    const progress = smoothTransition(this.uiLegProgress);
    return {
      x: from.x + (to.x - from.x) * progress,
      y: from.y + (to.y - from.y) * progress,
      width: from.width + (to.width - from.width) * progress,
      height: from.height + (to.height - from.height) * progress,
    };
  }

  private applyUi() {
    const element = this.uiElement;
    if (!element || typeof window === "undefined") return;
    if (this.uiLegProgress >= 1) {
      this.clearUiStyles(element);
      element.removeAttribute("data-parcel-moving");
      this.uiFrom = this.uiTo;
      return;
    }
    const box = this.currentUiBox();
    if (!box) return;
    // Class-provided transforms still anchor the composer. Measure at its
    // interpolated size so percentage transforms account for both dimensions.
    element.style.setProperty("width", `${box.width}px`);
    element.style.setProperty("height", `${box.height}px`);
    element.style.setProperty("min-height", "0");
    element.style.removeProperty("translate");
    const base = this.measure(element);
    element.style.setProperty(
      "translate",
      `${box.x - base.x}px ${box.y - base.y}px`,
    );
  }
}

export const parcelTransitionController = new ParcelTransitionController();
