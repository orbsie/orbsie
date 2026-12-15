/** Wait after the page is visible again before rebuilding a lost renderer. */
export const WEBGL_CONTEXT_RESTORE_DELAY_MS = 1500;
/** Failed restores older than this no longer count toward a fallback. */
export const WEBGL_CONTEXT_RESTORE_WINDOW_MS = 60_000;
/**
 * A rebuilt renderer that keeps its context this long on a visible page has
 * worked; losing it later is a new interruption, not a failed restore.
 */
export const WEBGL_CONTEXT_STABLE_MS = 10_000;
/** Use compatibility graphics after this many failed restores in the window. */
export const MAX_FAILED_WEBGL_CONTEXT_RESTORES = 2;

export type WebGLContextInterruptionDecision = "restore" | "fallback";

export type WebGLContextInterruption = Readonly<{
  /** The rebuilt renderer could not start, rather than losing its context. */
  failedStart?: boolean;
  /** The page is hidden, so the loss comes from backgrounding. */
  hidden?: boolean;
}>;

const finiteTime = (value: number) => (Number.isFinite(value) ? value : 0);

/**
 * Decides whether a WebGL interruption is rebuilt in place or ends in the
 * software renderer. Only failed restores count toward the fallback: a
 * rebuilt renderer that could not start, or that lost its context again
 * within WEBGL_CONTEXT_STABLE_MS while the page stayed visible. A loss after
 * a restore that worked, or one caused by backgrounding, always restores, so
 * a player who switches apps repeatedly keeps WebGL and their run.
 */
export class WebGLContextRecovery {
  private failures: number[] = [];
  /** The rebuild in progress, until it has worked or failed. */
  private restore:
    { started: boolean; visibleSince: number | undefined } | undefined;

  /** A lost context, or a rebuilt renderer that failed to start. */
  interrupt(
    nowMs: number,
    { failedStart = false, hidden = false }: WebGLContextInterruption = {},
  ): WebGLContextInterruptionDecision {
    const now = finiteTime(nowMs);
    const restore = this.restore;
    const failedRestore =
      restore !== undefined &&
      (failedStart ||
        !restore.started ||
        (!hidden &&
          restore.visibleSince !== undefined &&
          now - restore.visibleSince < WEBGL_CONTEXT_STABLE_MS));
    this.failures = this.failures.filter(
      (time) => now - time < WEBGL_CONTEXT_RESTORE_WINDOW_MS,
    );
    if (failedRestore) this.failures.push(now);
    if (this.failures.length >= MAX_FAILED_WEBGL_CONTEXT_RESTORES) {
      this.restore = undefined;
      return "fallback";
    }
    this.restore = { started: false, visibleSince: undefined };
    return "restore";
  }

  /** The rebuilt renderer started. Its stable window runs while visible. */
  rendererStarted(nowMs: number, visible = true) {
    if (!this.restore || this.restore.started) return;
    this.restore = {
      started: true,
      visibleSince: visible ? finiteTime(nowMs) : undefined,
    };
  }

  /**
   * A started rebuild that lasts until the page is hidden has worked: the
   * next loss comes from backgrounding. One that started while hidden begins
   * its stable window when the page is shown.
   */
  visibilityChanged(nowMs: number, visible: boolean) {
    if (!this.restore?.started) return;
    if (!visible) this.restore = undefined;
    else this.restore.visibleSince ??= finiteTime(nowMs);
  }

  get failedRestores(): number {
    return this.failures.length;
  }
}
