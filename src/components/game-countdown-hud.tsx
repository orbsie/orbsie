import { useStore } from "zustand";
import type { GameCountdownHudStore } from "@/lib/game-countdown-hud";
import type { GameProgram } from "@/lib/game-program";
import styles from "./game-countdown-hud.module.css";

function countdownLabel(name: string) {
  const words = name
    .replace(/[-_]+/g, " ")
    .trimEnd()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return words[0].toUpperCase() + words.slice(1);
}

export function GameCountdownHud({ store }: { store: GameCountdownHudStore }) {
  const countdowns = useStore(store, (state) => state.active);
  if (!countdowns.length) return null;
  const labels = countdowns.map(({ name }) => countdownLabel(name));
  return (
    <ul
      className={styles.countdowns}
      role="list"
      aria-label="Countdowns"
      tabIndex={countdowns.length > 1 ? 0 : undefined}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {countdowns.map(({ name, seconds }, index) => {
        const formatted = labels[index];
        const label =
          labels.indexOf(formatted) === labels.lastIndexOf(formatted)
            ? formatted
            : name;
        const unit = seconds === 1 ? "second" : "seconds";
        return (
          <li key={name}>
            <div
              className={styles.countdown}
              role="timer"
              aria-label={`${label}, ${seconds} ${unit} remaining`}
            >
              <span aria-hidden="true">{label}</span>
              <b aria-hidden="true">{seconds}s</b>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function GameCountdownLossReason({
  store,
  program,
}: {
  store: GameCountdownHudStore;
  program?: GameProgram;
}) {
  const name = useStore(store, (state) => state.lossCountdownName);
  if (!name) return null;

  const label = countdownLabel(name);
  const ambiguousLabel = program?.rules.some(
    ({ trigger }) =>
      trigger.type === "countdown" &&
      trigger.name !== name &&
      countdownLabel(trigger.name) === label,
  );
  return (
    <p>
      <strong className={styles.lossReason}>
        {ambiguousLabel ? name : label} expired.
      </strong>
    </p>
  );
}
