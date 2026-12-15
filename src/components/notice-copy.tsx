"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * Text of a workspace notice. CSS clamps notices without actions to two
 * lines so they stay in the band where they rest (src/app/globals.css);
 * when that hides text, "More" shows the rest and "Less" clamps it again.
 * Remount it (key it by the text) so each notice starts clamped.
 */
export function NoticeCopy({
  text,
  clampable,
  onExpandedChange,
}: {
  text: string;
  /**
   * False for errors and messages with actions: they are never clamped, so
   * no "More" may cover their actions.
   */
  clampable: boolean;
  /** An expanded notice stays until the user closes or collapses it. */
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const copy = useRef<HTMLSpanElement>(null);
  const [clamped, setClamped] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    const element = copy.current;
    if (!element || expanded || !clampable) return;
    // The clamp hides lines only when the text is taller than its box; a
    // narrower or wider placement after a resize or rotation changes that.
    const measure = () =>
      setClamped(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [clampable, expanded, text]);
  // A notice that is replaced or closed while expanded releases its hold.
  const release = useRef<(() => void) | undefined>(undefined);
  release.current = expanded ? () => onExpandedChange?.(false) : undefined;
  useEffect(() => () => release.current?.(), []);
  const toggle = () => {
    setExpanded(!expanded);
    onExpandedChange?.(!expanded);
  };
  return (
    <span
      ref={copy}
      className="toast-copy"
      data-expanded={expanded || undefined}
    >
      {text}
      {clampable && (clamped || expanded) && (
        <button
          type="button"
          className="toast-more"
          aria-expanded={expanded}
          onClick={toggle}
        >
          <span>{expanded ? "Less" : "More"}</span>
        </button>
      )}
    </span>
  );
}
