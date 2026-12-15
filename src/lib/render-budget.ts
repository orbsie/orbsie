// Bound fill rate on large/high-density screens without changing world geometry.
export function maximumRenderDpr(
  width: number,
  height: number,
  deviceDpr: number,
) {
  return Math.min(
    deviceDpr,
    1.5,
    Math.sqrt(2_500_000 / Math.max(1, width * height)),
  );
}

export function maximumLandingRenderDpr(
  width: number,
  height: number,
  deviceDpr: number,
) {
  return Math.min(
    deviceDpr,
    2,
    Math.sqrt(2_500_000 / Math.max(1, width * height)),
  );
}

export const RENDER_DPR_STEP = 0.125;
/** A failed level is retried after 30 s, then after 2 min, then never again. */
export const RENDER_DPR_RETRY_BACKOFF_SECONDS = [30, 120] as const;
const RENDER_BUDGET_WINDOW_SECONDS = 2;
const SLOW_FRAME_SECONDS = 1 / 38;
const FAST_FRAME_SECONDS = 1 / 55;
/** Most frames at half the 60 Hz rate or worse: clearly over budget. */
const SEVERE_FRAME_SECONDS = 1 / 32;
const SLOW_WINDOWS_TO_REDUCE = 2;
const FAST_WINDOWS_TO_RAISE = 6;
const LEVEL_EPSILON = 1e-6;

type FailedRenderLevel = {
  level: number;
  failures: number;
  /** Budget time (visible seconds) when the level may be tried again. */
  retryAt: number;
};

/**
 * Adaptive render resolution that settles instead of oscillating.
 *
 * Each 2 s window is classified by its median frame, so isolated long tasks
 * (streamed edits, decodes) do not read as GPU load. Two slow windows lower
 * the resolution by one 0.125 step, or two when most frames ran at half rate.
 * The lowest abandoned level is remembered as a ceiling; it also blocks every
 * higher level. Six fast windows raise one step, but a remembered level is
 * retried only after its backoff, and a level that fails a third time stays
 * out of reach for the session (a severe first failure skips the 30 s stage).
 * Hidden-tab pauses and the first window after start are discarded.
 * Returning only actual changes avoids React work in the frame loop.
 */
export class RenderBudget {
  dpr: number;
  maximum: number;
  private clock = 0;
  private elapsed = 0;
  private frames = 0;
  private slowFrames = 0;
  private fastFrames = 0;
  private severeFrames = 0;
  private slowWindows = 0;
  private severeWindows = 0;
  private fastWindows = 0;
  private warming = true;
  private lastChange: "raise" | "reduce" | undefined;
  private failedLevels: FailedRenderLevel[] = [];
  constructor(maximum: number, initial = maximum) {
    this.maximum = maximum;
    this.dpr = Math.min(maximum, initial);
  }
  private get floor() {
    return Math.min(0.75, this.maximum);
  }
  private resetWindow() {
    this.elapsed = this.frames = 0;
    this.slowFrames = this.fastFrames = this.severeFrames = 0;
  }
  private resetStreaks() {
    this.slowWindows = this.severeWindows = this.fastWindows = 0;
  }
  sample(delta: number, visible = true): number | undefined {
    if (!visible || !Number.isFinite(delta) || delta <= 0 || delta > 1) {
      this.resetWindow();
      this.resetStreaks();
      return;
    }
    this.clock += delta;
    this.elapsed += delta;
    this.frames++;
    if (delta > SLOW_FRAME_SECONDS) this.slowFrames++;
    if (delta < FAST_FRAME_SECONDS) this.fastFrames++;
    if (delta >= SEVERE_FRAME_SECONDS) this.severeFrames++;
    if (this.elapsed < RENDER_BUDGET_WINDOW_SECONDS) return;
    const half = this.frames / 2;
    const slow = this.slowFrames > half;
    const fast = this.fastFrames > half;
    const severe = this.severeFrames > half;
    this.resetWindow();
    if (this.warming) {
      this.warming = false;
      return;
    }
    this.slowWindows = slow ? this.slowWindows + 1 : 0;
    this.severeWindows = severe ? this.severeWindows + 1 : 0;
    this.fastWindows = fast ? this.fastWindows + 1 : 0;
    if (this.slowWindows >= SLOW_WINDOWS_TO_REDUCE)
      return this.reduce(this.severeWindows >= SLOW_WINDOWS_TO_REDUCE);
    if (this.fastWindows >= FAST_WINDOWS_TO_RAISE) return this.raise();
  }
  /** Keep the reduced level, and what failed, as a share of a new maximum. */
  resize(maximum: number): number | undefined {
    if (!Number.isFinite(maximum) || maximum <= 0) return;
    const scale = maximum / this.maximum;
    if (Math.abs(scale - 1) < LEVEL_EPSILON) return;
    this.maximum = maximum;
    for (const failed of this.failedLevels) failed.level *= scale;
    this.resetWindow();
    this.resetStreaks();
    const next = Math.max(this.floor, Math.min(maximum, this.dpr * scale));
    if (Math.abs(next - this.dpr) < LEVEL_EPSILON) return;
    this.dpr = next;
    return next;
  }
  private reduce(severe: boolean): number | undefined {
    // A failed raise returns to the level it left, which was sustained.
    const step =
      severe && this.lastChange !== "raise"
        ? 2 * RENDER_DPR_STEP
        : RENDER_DPR_STEP;
    const next = Math.max(this.floor, this.dpr - step);
    this.resetStreaks();
    if (next >= this.dpr - LEVEL_EPSILON) return;
    this.remember(Math.min(this.dpr, next + RENDER_DPR_STEP), severe);
    this.lastChange = "reduce";
    this.dpr = next;
    return next;
  }
  private raise(): number | undefined {
    const next = Math.min(this.maximum, this.dpr + RENDER_DPR_STEP);
    if (next <= this.dpr + LEVEL_EPSILON) return;
    // Keep counting fast windows so the raise lands when the backoff ends.
    if (
      this.failedLevels.some(
        (failed) =>
          failed.level <= next + LEVEL_EPSILON && this.clock < failed.retryAt,
      )
    )
      return;
    this.resetStreaks();
    this.lastChange = "raise";
    this.dpr = next;
    return next;
  }
  private remember(level: number, severe: boolean) {
    const existing = this.failedLevels.find(
      (failed) => Math.abs(failed.level - level) < LEVEL_EPSILON,
    );
    const failures = existing
      ? existing.failures + 1
      : severe
        ? RENDER_DPR_RETRY_BACKOFF_SECONDS.length
        : 1;
    const backoff = RENDER_DPR_RETRY_BACKOFF_SECONDS[failures - 1];
    const retryAt =
      backoff === undefined ? Number.POSITIVE_INFINITY : this.clock + backoff;
    if (existing) Object.assign(existing, { failures, retryAt });
    else this.failedLevels.push({ level, failures, retryAt });
  }
}

export type LandingOrbTier = "compact" | "high";

function highOrbCoverage(cssDiameter: number, dpr: number, retaining: boolean) {
  return retaining
    ? cssDiameter >= 440 && cssDiameter * dpr >= 575
    : cssDiameter >= 500 && cssDiameter * dpr >= 650;
}

/** Geometry and map quality follow both pixel coverage and sustained cadence. */
export class LandingOrbQuality {
  tier: LandingOrbTier;
  private warmup = 0;
  private elapsed = 0;
  private frames = 0;
  private slowWindows = 0;
  private fastWindows = 0;
  private downgraded = false;

  constructor(cssDiameter: number, dpr: number) {
    this.tier = highOrbCoverage(cssDiameter, dpr, false) ? "high" : "compact";
  }

  sample(
    delta: number,
    cssDiameter: number,
    dpr: number,
    active = true,
  ): LandingOrbTier | undefined {
    if (!active || !Number.isFinite(delta) || delta <= 0 || delta > 1) {
      this.elapsed = this.frames = this.slowWindows = this.fastWindows = 0;
      return;
    }
    this.warmup += delta;
    if (this.warmup < 0.9 || this.downgraded) return;
    this.elapsed += delta;
    this.frames++;
    if (this.elapsed < 1.2) return;
    const cadence = this.elapsed / this.frames;
    this.elapsed = this.frames = 0;
    if (this.tier === "high") {
      this.slowWindows = cadence > 1 / 38 ? this.slowWindows + 1 : 0;
      if (!highOrbCoverage(cssDiameter, dpr, true) || this.slowWindows >= 2) {
        this.downgraded = true;
        return (this.tier = "compact");
      }
    } else {
      this.fastWindows =
        cadence < 1 / 55 && highOrbCoverage(cssDiameter, dpr, false)
          ? this.fastWindows + 1
          : 0;
      if (this.fastWindows >= 2) {
        return (this.tier = "high");
      }
    }
  }
}

/** A provably still editor scene renders at about 20 fps, shadows frozen. */
export const IDLE_FRAME_INTERVAL_MS = 50;
/** Coarse-pointer devices with fast displays render at most at 60 fps. */
export const COARSE_POINTER_FRAME_INTERVAL_MS = 1000 / 60;
/** Input or a store change keeps every display frame this long. */
export const FRAME_ACTIVITY_GRACE_MS = 1200;
/** Rendered frames with an unchanged scene before throttling starts. */
export const FRAME_IDLE_SETTLE_FRAMES = 30;

/**
 * A ready mover animates in the editor as well as in play, so a scene with
 * one is never still enough to throttle.
 */
export function entityMovesContinuously(entity: {
  stage?: string;
  behavior?: {
    type: string;
    speed?: number;
    amplitude?: number;
    axis?: string;
  };
}): boolean {
  const behavior = entity.behavior;
  return (
    entity.stage === "ready" &&
    behavior?.type === "move" &&
    (behavior.speed ?? 1) > 0 &&
    (behavior.amplitude ?? 0.5) > 0
  );
}

/**
 * Keeps the frame cadence at the display rate while something animates in a
 * way the transform fingerprint cannot see: shader uniforms, material pulses
 * or vertex motion. Holds are reference-counted; each hold returns its
 * release, which is safe to call more than once.
 */
export class FrameKeepAwake {
  private holds = 0;
  private readonly listeners = new Set<() => void>();

  hold(): () => void {
    this.holds += 1;
    for (const listener of this.listeners) listener();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holds -= 1;
    };
  }

  get held(): boolean {
    return this.holds > 0;
  }

  /** Called on every new hold, so a throttled cadence wakes at once. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** The page's keep-awake registry, consulted by the WebGL frame cadence. */
export const frameKeepAwake = new FrameKeepAwake();

/**
 * Display frames between rendered frames so the rate stays at or below the
 * target with even pacing: 120 Hz renders every 2nd frame for 60 fps, while
 * 60 and 90 Hz displays render every frame.
 */
export function frameStride(
  displayIntervalMs: number,
  targetIntervalMs: number,
): number {
  if (!(displayIntervalMs > 0) || !(targetIntervalMs > 0)) return 1;
  return Math.max(1, Math.floor((targetIntervalMs + 1) / displayIntervalMs));
}
