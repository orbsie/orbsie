import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  TouchInputEmitter,
  TouchPadSteering,
  type PlayerDirection,
  type TouchPadKnob,
} from "../lib/player-input";
import styles from "./touch-controls.module.css";

export type TouchMovementLabels = Record<PlayerDirection, string>;

const ARMS: readonly PlayerDirection[] = ["up", "left", "right", "down"];
const ARM_ROTATION: Record<PlayerDirection, number> = {
  up: 0,
  right: 90,
  down: 180,
  left: 270,
};

function capture(event: ReactPointerEvent<HTMLElement>) {
  // Keep the control that was touched as the capture target so lifecycle
  // events stay attributable; direction is always re-derived from geometry.
  const target =
    (event.target as Element | null)?.closest?.("button") ??
    event.currentTarget;
  try {
    target.setPointerCapture(event.pointerId);
  } catch {
    // A pointer that already ended cannot be captured.
  }
}

function ArmGlyph({ direction }: { direction: PlayerDirection }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="22"
      height="22"
      style={{ transform: `rotate(${ARM_ROTATION[direction]}deg)` }}
    >
      <path
        d="M6 14.5 12 8.5l6 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ActionGlyph({ action }: { action: "Jump" | "Action" }) {
  return action === "Jump" ? (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22">
      <path
        d="M12 19V6m-6 6 6-6 6 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ) : (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22">
      <path
        d="M12 3.5 14 10l6.5 2-6.5 2-2 6.5-2-6.5-6.5-2 6.5-2z"
        fill="currentColor"
      />
    </svg>
  );
}

/**
 * Touch movement and action controls shared by the editor and the
 * standalone player.
 *
 * Free movement uses a thumbstick quantized to eight held directions at full
 * speed; its base follows the thumb past the rim so reversing is immediate.
 * Grid movement uses a four-way D-pad. Both re-derive the direction from the
 * thumb position on every move, so one finger can slide between directions,
 * and every finger on the pad steers on its own, so chords add up.
 * Input flows through the existing orbsie-input events.
 */
export function TouchControls({
  className,
  controller,
  action,
  labels,
}: {
  className: string;
  controller: "stick" | "dpad";
  action?: "Jump" | "Action";
  labels: TouchMovementLabels;
}) {
  const [emitter] = useState(() => new TouchInputEmitter());
  const [steering] = useState(() => new TouchPadSteering(emitter));
  const pad = useRef<HTMLDivElement>(null);
  const actionPointers = useRef(new Set<number>());
  const [held, setHeld] = useState("");
  const [actionHeld, setActionHeld] = useState(false);

  const paint = ({ baseX, baseY, knobX, knobY }: TouchPadKnob) => {
    const element = pad.current;
    if (!element) return;
    element.style.setProperty("--touch-pad-x", `${baseX}px`);
    element.style.setProperty("--touch-pad-y", `${baseY}px`);
    element.style.setProperty("--touch-knob-x", `${knobX}px`);
    element.style.setProperty("--touch-knob-y", `${knobY}px`);
  };

  /** Show what every finger on the pad holds together. */
  const showSteering = () => {
    paint(steering.knob());
    setHeld(steering.held().join(" "));
  };

  // Each finger on the pad steers on its own, so a second finger adds its
  // direction and lifting either finger leaves the other held.
  const beginSteering = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button > 0 || !pad.current || steering.has(event.pointerId))
      return;
    event.preventDefault();
    capture(event);
    steering.begin(
      event.pointerId,
      controller,
      pad.current.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    showSteering();
  };

  const endSteering = (pointerId: number) => {
    if (steering.end(pointerId)) showSteering();
  };

  const releaseAction = (pointerId: number) => {
    if (!actionPointers.current.delete(pointerId)) return;
    emitter.release(pointerId);
    setActionHeld(actionPointers.current.size > 0);
  };

  useEffect(() => {
    const pointers = actionPointers.current;
    const releaseAll = () => {
      steering.clear();
      pointers.clear();
      emitter.releaseAll();
      paint(steering.knob());
      setHeld("");
      setActionHeld(false);
    };
    const hidden = () => {
      if (document.hidden) releaseAll();
    };
    window.addEventListener("blur", releaseAll);
    window.addEventListener("pagehide", releaseAll);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("blur", releaseAll);
      window.removeEventListener("pagehide", releaseAll);
      document.removeEventListener("visibilitychange", hidden);
      releaseAll();
    };
  }, [emitter, steering]);

  const heldDirections = held ? held.split(" ") : [];
  return (
    <div className={className} data-touch-controller={controller}>
      <div
        ref={pad}
        className={styles.pad}
        data-controller={controller}
        data-held={held || undefined}
        role="group"
        aria-label={controller === "stick" ? "Movement stick" : "Direction pad"}
        onPointerDown={beginSteering}
        onPointerMove={(event) => {
          if (steering.move(event.pointerId, event.clientX, event.clientY))
            showSteering();
        }}
        onPointerUp={(event) => endSteering(event.pointerId)}
        onPointerCancel={(event) => endSteering(event.pointerId)}
        onLostPointerCapture={(event) => endSteering(event.pointerId)}
        onContextMenu={(event) => event.preventDefault()}
      >
        {ARMS.map((direction) => (
          <button
            key={direction}
            type="button"
            className={styles.arm}
            data-direction={direction}
            data-active={heldDirections.includes(direction) || undefined}
            aria-label={labels[direction]}
          >
            <ArmGlyph direction={direction} />
          </button>
        ))}
        {controller === "stick" && (
          <span className={styles.knob} aria-hidden="true" />
        )}
      </div>
      {action && (
        <button
          type="button"
          className={styles.action}
          data-player-action=""
          data-active={actionHeld || undefined}
          aria-label={action}
          onPointerDown={(event) => {
            if (event.button > 0) return;
            event.preventDefault();
            capture(event);
            actionPointers.current.add(event.pointerId);
            emitter.set(event.pointerId, ["jump"]);
            setActionHeld(true);
          }}
          onPointerUp={(event) => releaseAction(event.pointerId)}
          onPointerCancel={(event) => releaseAction(event.pointerId)}
          onLostPointerCapture={(event) => releaseAction(event.pointerId)}
          onContextMenu={(event) => event.preventDefault()}
        >
          <ActionGlyph action={action} />
          <span>{action}</span>
        </button>
      )}
    </div>
  );
}
