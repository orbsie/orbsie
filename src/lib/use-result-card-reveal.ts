import { useEffect, useState } from "react";

/** Time for a win's burst around the avatar before its card covers the view. */
export const WIN_RESULT_CARD_DELAY_MS = 800;

/**
 * Whether a finished round's result card shows, in the editor and in the
 * standalone player alike. A win's card waits for the win burst to play out
 * around the avatar. A loss's card shows at once, and so does a win's when
 * the renderer draws no burst: the software renderer has none. Under reduced
 * motion the burst is a short glint, which the wait still leaves visible.
 *
 * `result` names the result that is open. A reveal belongs to that result
 * only: a closed card forgets it, so the next win, after Play again, a
 * restart or leaving play, waits for its own burst.
 */
export function useResultCardVisible({
  open,
  lost,
  burst,
  result,
}: {
  open: boolean;
  lost: boolean;
  burst: boolean;
  result: string;
}) {
  const delayMs = open && !lost && burst ? WIN_RESULT_CARD_DELAY_MS : 0;
  const [revealed, setRevealed] = useState<string>();
  if (!open && revealed !== undefined) setRevealed(undefined);
  useEffect(() => {
    if (!delayMs) return;
    const timer = window.setTimeout(() => setRevealed(result), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, result]);
  return open && (!delayMs || revealed === result);
}
