import { useEffect, useRef } from "react";
import styles from "./campaign-objectives.module.css";

export function CampaignObjectives({
  guidance,
  editor,
  advisory,
  chatOpen,
  initiallyOpen,
  autoCollapseMs,
}: {
  guidance: readonly string[];
  editor?: boolean;
  advisory?: boolean;
  chatOpen?: boolean;
  /** Open when this play starts, so the goal is read before it is needed. */
  initiallyOpen?: boolean;
  /** Close again after this long, unless the player toggled it. */
  autoCollapseMs?: number;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const toggledByPlayer = useRef(false);
  useEffect(() => {
    const element = details.current;
    if (!element || !initiallyOpen) return;
    element.open = true;
    if (!autoCollapseMs) return;
    const timer = window.setTimeout(() => {
      if (!toggledByPlayer.current) element.open = false;
    }, autoCollapseMs);
    return () => window.clearTimeout(timer);
  }, [initiallyOpen, autoCollapseMs]);
  return (
    <details
      ref={details}
      className={editor ? styles.editor : styles.player}
      data-graphics-advisory={advisory || undefined}
      data-chat-open={chatOpen || undefined}
    >
      <summary
        className={styles.summary}
        // Clicks, Enter and Space all toggle through a click: keep the choice.
        onClick={() => {
          toggledByPlayer.current = true;
        }}
        onKeyDown={(event) => {
          if (event.key === " " || event.key === "Enter")
            event.stopPropagation();
        }}
      >
        Objectives
      </summary>
      <div
        className={styles.body}
        role="region"
        aria-label="Level objectives"
        tabIndex={0}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {guidance.length === 1 ? (
          <p>{guidance[0]}</p>
        ) : (
          <ul>
            {guidance.map((description, index) => (
              <li key={index}>{description}</li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
