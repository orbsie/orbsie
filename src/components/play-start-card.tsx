import { useEffect, useId, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import styles from "./play-start-card.module.css";

export type PlayCardMode = "start" | "paused";

/** A key still held from gameplay must not activate a newly focused button. */
function ignoreHeldKey(event: ReactKeyboardEvent) {
  if (event.repeat) event.preventDefault();
}

/** Inside a share-page iframe, keys reach the game only once it has focus. */
export function claimFrameFocus() {
  try {
    if (window.self !== window.top) window.focus();
  } catch {
    // A cross-origin parent hides window.top; the click already focused us.
    window.focus();
  }
}

/**
 * The title card before a shared game starts, and its pause card.
 *
 * Play is one large, focused button so a click or Enter starts the game;
 * in a frame that click also gives the frame keyboard focus. Nothing in the
 * world runs (countdowns included) until it is pressed.
 */
export function PlayStartCard({
  mode,
  title,
  objective,
  controls,
  note,
  onPlay,
  onRestart,
}: {
  mode: PlayCardMode;
  title: string;
  objective?: string;
  controls: string;
  /** Extra context under the controls, such as how pausing a level works. */
  note?: string;
  onPlay: () => void;
  onRestart?: () => void;
}) {
  const id = useId();
  const play = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    play.current?.focus({ preventScroll: true });
  }, [mode]);
  const paused = mode === "paused";
  return (
    <div className={styles.scrim} data-play-card={mode}>
      <section
        className={styles.card}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={objective ? `${id}-objective` : undefined}
        onKeyDown={(event) => {
          // Escape on the pause card resumes, like pressing it again.
          if (paused && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onPlay();
          }
        }}
      >
        <p className={styles.eyebrow}>{paused ? "Paused" : "Ready to play"}</p>
        <h2 id={`${id}-title`} className={styles.title}>
          {title || "Your little world"}
        </h2>
        {objective && (
          <p id={`${id}-objective`} className={styles.objective}>
            {objective}
          </p>
        )}
        <p className={styles.controls}>{controls}</p>
        {note && <p className={styles.note}>{note}</p>}
        <div className={styles.actions}>
          <button
            ref={play}
            type="button"
            className={styles.play}
            data-play-card-action={paused ? "resume" : "play"}
            onKeyDown={ignoreHeldKey}
            onClick={() => {
              claimFrameFocus();
              onPlay();
            }}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18">
              <path d="M8 5.5v13l10.5-6.5z" />
            </svg>
            {paused ? "Resume" : "Play"}
          </button>
          {paused && onRestart && (
            <button
              type="button"
              className={styles.secondary}
              onKeyDown={ignoreHeldKey}
              onClick={() => {
                claimFrameFocus();
                onRestart();
              }}
            >
              Restart
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

/** Class names for result-card actions beside the primary button. */
export const resultCardStyles = {
  actions: styles.resultActions,
  secondary: styles.resultSecondary,
  hiddenControls: styles.hiddenControls,
};

/** Whether the page asked to skip the start card (verification harnesses). */
export function autoplayRequested() {
  try {
    return new URL(window.location.href).searchParams.get("autoplay") === "1";
  } catch {
    return false;
  }
}
