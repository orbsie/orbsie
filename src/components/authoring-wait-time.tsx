"use client";

import { useEffect, useState } from "react";

const REFRESH_INTERVAL_MS = 4_000;

export function AuthoringWaitTime({ since }: { since: number }) {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    let timer: number;
    const update = () => {
      const elapsed = performance.now() - since;
      setSeconds(Math.floor(elapsed / 1_000));
      timer = window.setTimeout(
        update,
        REFRESH_INTERVAL_MS - (elapsed % REFRESH_INTERVAL_MS),
      );
    };
    update();
    return () => window.clearTimeout(timer);
  }, [since]);

  if (seconds < REFRESH_INTERVAL_MS / 1_000) return null;
  return (
    <span className="authoring-wait-time" aria-hidden="true">
      {seconds}s elapsed
    </span>
  );
}
