/** A network check before a build starts never holds the prompt longer. */
export const SUBMIT_PREFLIGHT_TIMEOUT_MS = 4_000;

/**
 * The signal for one network request made before a build starts. Cancel stops
 * it at once, and every request gets its own time budget, so a chain of quick
 * checks (or slow local work between them) never times out as a whole.
 */
export function preflightRequestSignal(
  cancel?: AbortSignal,
  timeoutMs = SUBMIT_PREFLIGHT_TIMEOUT_MS,
) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return cancel ? AbortSignal.any([cancel, timeout]) : timeout;
}

/** The request stopped because its own time budget ran out, not on Cancel. */
export function preflightTimedOut(
  signal: AbortSignal | undefined,
  cancel?: AbortSignal,
) {
  return Boolean(signal?.aborted && !cancel?.aborted);
}
