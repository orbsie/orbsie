/**
 * Main-thread time one slice of streamed records may take before the reader
 * yields, so the page can draw a frame and take input. Records that trickle
 * in arrive in tasks of their own and never wait; a buffered, resumed or
 * replayed stream delivers them all at once.
 */
export const RECORD_APPLY_SLICE_MS = 8;

/** A hidden page draws no frames; this bounds the wait for one. */
export const FRAME_WAIT_FALLBACK_MS = 250;

/** Runs `task` in a task of its own, untouched by background timer clamping. */
export function postTask(task: () => void): void {
  if (typeof MessageChannel === "undefined") {
    setTimeout(task, 0);
    return;
  }
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    task();
  };
  channel.port2.postMessage(undefined);
}

/**
 * Runs `task` in a task of its own once the next frame has been drawn, so
 * work split across calls leaves every frame its turn. A hidden page, which
 * draws no frames, runs it in the next task instead, and a frame that never
 * comes is waited for at most FRAME_WAIT_FALLBACK_MS.
 */
export function afterNextFrame(task: () => void): void {
  let ran = false;
  const run = () => {
    if (ran) return;
    ran = true;
    task();
  };
  if (
    typeof requestAnimationFrame !== "function" ||
    (typeof document !== "undefined" && document.visibilityState === "hidden")
  ) {
    postTask(run);
    return;
  }
  requestAnimationFrame(() => postTask(run));
  setTimeout(run, FRAME_WAIT_FALLBACK_MS);
}

/** Resolves after the next frame (see afterNextFrame). */
export function yieldToNextFrame(): Promise<void> {
  return new Promise((resolve) => afterNextFrame(resolve));
}
