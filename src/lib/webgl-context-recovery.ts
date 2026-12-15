/** Wait after the page is visible again before rebuilding a lost renderer. */
export const WEBGL_CONTEXT_RESTORE_DELAY_MS = 1500;
/** Interruptions older than this no longer count toward a fallback. */
export const WEBGL_CONTEXT_RESTORE_WINDOW_MS = 60_000;
/** Use compatibility graphics after this many failed restores in the window. */
export const MAX_FAILED_WEBGL_CONTEXT_RESTORES = 2;

export type WebGLContextInterruptionDecision = "restore" | "fallback";

/**
 * Decides whether a WebGL interruption is rebuilt in place or ends in the
 * software renderer. An interruption is a lost context or a rebuilt renderer
 * that failed to initialize. The first interruption always restores; each
 * further one inside the window means a restore failed, and the second
 * failed restore falls back.
 */
export class WebGLContextRecovery {
  private interruptions: number[] = [];

  interrupt(nowMs: number): WebGLContextInterruptionDecision {
    const now = Number.isFinite(nowMs) ? nowMs : 0;
    this.interruptions = this.interruptions.filter(
      (time) => now - time < WEBGL_CONTEXT_RESTORE_WINDOW_MS,
    );
    this.interruptions.push(now);
    return this.interruptions.length > MAX_FAILED_WEBGL_CONTEXT_RESTORES
      ? "fallback"
      : "restore";
  }

  get recentInterruptions(): number {
    return this.interruptions.length;
  }
}
