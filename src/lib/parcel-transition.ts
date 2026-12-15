export type Vec3 = readonly [number, number, number];

export type ParcelFrame = {
  normal: Vec3;
  east: Vec3;
  north: Vec3;
  spinPhase: number;
};

export type ParcelTransitionState = {
  progress: number;
  spin: number;
  target: 0 | 1;
  elapsed: number;
  uiElapsed: number;
  uiProgress: number;
  settled: boolean;
  from: number;
};

const TAU = Math.PI * 2;
const MAX_PLANET_SPIN = 0.08;
const MAX_SPIN_STEP_SECONDS = 0.1;
export const PARCEL_TRANSITION_SECONDS = 3.8;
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

export function patchBlend(progress: number) {
  return smoothTransition(progress, 0.18, 0.96);
}

export function globeScale(progress: number) {
  const value = clampProgress(progress);
  return 1 + value * value * 6;
}

export function globeOffsetY(progress: number) {
  const value = clampProgress(progress);
  return -value * 3 * globeScale(value);
}

export function planetSpinRate(progress: number, reducedMotion = false) {
  return reducedMotion ? 0 : MAX_PLANET_SPIN * (1 - clampProgress(progress));
}

export function createParcelTransition(progress = 0): ParcelTransitionState {
  const value = clampProgress(progress);
  const target: 0 | 1 = value >= 1 ? 1 : 0;
  return {
    progress: value,
    spin: 0,
    target,
    elapsed: target === value ? PARCEL_TRANSITION_SECONDS : 0,
    uiElapsed: target === 1 ? COMPOSER_TRANSITION_SECONDS : 0,
    uiProgress: target,
    settled: target === 1 ? value >= PARCEL_SETTLE_THRESHOLD : value <= 0,
    from: value,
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
  const elapsed = targetChanged
    ? Math.min(PARCEL_TRANSITION_SECONDS, dt)
    : Math.min(PARCEL_TRANSITION_SECONDS, state.elapsed + dt);
  const normalized =
    PARCEL_TRANSITION_SECONDS > 0 ? elapsed / PARCEL_TRANSITION_SECONDS : 1;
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
    spin:
      state.spin +
      Math.min(MAX_SPIN_STEP_SECONDS, dt) *
        planetSpinRate(progress, reducedMotion),
    target,
    elapsed,
    uiElapsed,
    uiProgress,
    settled:
      target === 1
        ? progress >= PARCEL_SETTLE_THRESHOLD
        : progress <= 1 - PARCEL_SETTLE_THRESHOLD,
    from,
  };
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

  setTarget(target: 0 | 1) {
    if (this.state.target === target) return;
    this.state = stepParcelTransition(this.state, target, 0);
  }

  step(deltaSeconds: number, reducedMotion = false) {
    const frameSeconds = Number.isFinite(deltaSeconds)
      ? Math.max(0, deltaSeconds)
      : 0;
    this.state = stepParcelTransition(
      this.state,
      this.state.target,
      frameSeconds,
      reducedMotion,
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
