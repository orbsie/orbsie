"use client";

import { useEffect, type RefObject } from "react";
import { useOrb } from "@/lib/store";

/**
 * Keeps the chat on its newest message or creation update while the reader
 * follows it. It subscribes on its own, so streamed updates scroll the chat
 * without re-rendering the shell.
 */
export function ChatFollowLatest({
  follows,
  scroll,
}: {
  follows: RefObject<boolean>;
  scroll: () => void;
}) {
  const latestActivityId = useOrb(
    (state) => state.authoringActivity.at(-1)?.id,
  );
  const messageCount = useOrb((state) => state.project.messages.length);
  useEffect(() => {
    if (!follows.current) return;
    const frame = window.requestAnimationFrame(() => {
      scroll();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [latestActivityId, messageCount, follows, scroll]);
  return null;
}
