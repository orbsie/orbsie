import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { useStore } from "zustand";
import {
  evaluateGameProgress,
  formatProgressCount,
  gameProgressGoal,
  portalHintStore,
  progressAnnouncement,
  progressResultDetail,
  type GameProgress,
  type PlayHud,
} from "@/lib/game-progress";
import type { Project } from "@/lib/protocol";
import styles from "./game-progress-hud.module.css";

type ProgressProject = Pick<Project, "game" | "entities">;

/** A short pop when a count goes up; nothing under reduced motion. */
export function useProgressBump(
  ref: RefObject<HTMLElement | null>,
  value: number,
) {
  const previous = useRef(value);
  useEffect(() => {
    const grew = value > previous.current;
    previous.current = value;
    const element = ref.current;
    if (
      !grew ||
      !element?.animate ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const bump = element.animate(
      [
        { transform: "scale(1)" },
        { transform: "scale(1.3)", offset: 0.35 },
        { transform: "scale(1)" },
      ],
      { duration: 320, easing: "cubic-bezier(.2,.8,.3,1)" },
    );
    return () => bump.cancel();
  }, [ref, value]);
}

/** One persistent polite region, so each change is read in place. */
export function ProgressAnnouncer({ text }: { text: string }) {
  return (
    <span
      className={styles.srOnly}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {text}
    </span>
  );
}

/** Progress toward a program's win goal, from the play HUD's variables. */
export function useProgramProgress(
  hud: PlayHud,
  project: ProgressProject | undefined,
  gameScore: number,
): GameProgress | undefined {
  const goal = useMemo(
    () => (project?.game ? gameProgressGoal(project) : undefined),
    [project],
  );
  const name = goal?.operand.type === "variable" ? goal.operand.name : "";
  // Subscribe to the one variable the goal counts, not every variable.
  const value = useStore(hud.progress, (state) =>
    name && state.variables && Object.hasOwn(state.variables, name)
      ? state.variables[name]
      : undefined,
  );
  return useMemo(
    () =>
      goal &&
      evaluateGameProgress(goal, {
        variables: value === undefined ? undefined : { [name]: value },
        score: gameScore,
      }),
    [gameScore, goal, name, value],
  );
}

/**
 * The editor HUD's count: "◆ 2 / 5 Crystals" toward a program's goal, the
 * program's score, or a legacy world's "◆ 2 / 5 Crystals collected". The
 * announcer sits beside the box so the box's text stays the visible count.
 */
export function EditorGameHud({
  hud,
  project,
  gameScore,
  collected,
  total,
  noun,
  children,
}: {
  hud: PlayHud;
  project: ProgressProject;
  gameScore: number;
  collected: number;
  total: number;
  /** Collectibles, plural and lower case. */
  noun: string;
  /** The restart button. */
  children: ReactNode;
}) {
  const progress = useProgramProgress(hud, project, gameScore);
  const count = useRef<HTMLElement>(null);
  useProgressBump(
    count,
    project.game ? (progress ? progress.current : gameScore) : collected,
  );
  let content: ReactNode;
  let announcement = "";
  if (project.game) {
    content = (
      <>
        <span className="crystal-symbol">◆</span>
        <strong ref={count}>
          {progress ? (
            <>
              {formatProgressCount(progress.current)}{" "}
              <span>/ {progress.target}</span>
            </>
          ) : (
            gameScore
          )}
        </strong>
        <span>{progress ? progress.noun : "Score"}</span>
      </>
    );
    if (progress) announcement = progressAnnouncement(progress);
  } else if (total) {
    content = (
      <>
        <span className="crystal-symbol">◆</span>
        <strong ref={count}>
          {collected} <span>/ {total}</span>
        </strong>
        <span>{`${noun.charAt(0).toLocaleUpperCase()}${noun.slice(1)} collected`}</span>
      </>
    );
    announcement = `${collected} of ${total} ${noun} collected`;
  } else {
    // Nothing to count: explore freely without a 0 / 0 goal.
    content = <span className="game-hud-explore">Explore freely</span>;
  }
  return (
    <>
      <div className="game-hud" data-game-score={gameScore}>
        {content}
        {children}
      </div>
      {announcement && <ProgressAnnouncer text={announcement} />}
    </>
  );
}

/** The standalone player's score pill. */
export function PlayerScore({
  hud,
  project,
  gameScore,
  collected,
  total,
  noun,
}: {
  hud: PlayHud;
  project: ProgressProject;
  gameScore: number;
  collected: number;
  total: number;
  /** Collectibles, plural and lower case. */
  noun: string;
}) {
  const progress = useProgramProgress(hud, project, gameScore);
  const box = useRef<HTMLDivElement>(null);
  useProgressBump(
    box,
    project.game ? (progress ? progress.current : gameScore) : collected,
  );
  let content: ReactNode;
  let announcement = "";
  if (project.game) {
    if (progress) {
      content = (
        <>
          ◆ {formatProgressCount(progress.current)} / {progress.target}{" "}
          <span className={styles.label}>{progress.noun}</span>
        </>
      );
      announcement = progressAnnouncement(progress);
    } else content = `Score: ${gameScore}`;
  } else if (total) {
    content = (
      <>
        ◆ {collected} / {total}{" "}
        <span className={styles.label}>
          {noun.charAt(0).toLocaleUpperCase()}
          {noun.slice(1)}
        </span>
      </>
    );
    announcement = `${collected} of ${total} ${noun} collected`;
  } else content = "Explore freely";
  return (
    <>
      <div ref={box} className="score" data-game-score={gameScore}>
        {content}
      </div>
      {announcement && <ProgressAnnouncer text={announcement} />}
    </>
  );
}

/**
 * The result card's line about the goal ("You collected all 5 crystals."),
 * or the program's final score when it has no goal.
 */
export function PlayResultDetail({
  id,
  hud,
  project,
  gameScore,
  won,
  legacy,
}: {
  id: string;
  hud: PlayHud;
  project: ProgressProject;
  gameScore: number;
  won: boolean;
  /** The line for worlds without a game program. */
  legacy: string;
}) {
  const progress = useProgramProgress(hud, project, gameScore);
  return (
    <p id={id}>
      {!project.game
        ? legacy
        : progress
          ? progressResultDetail(progress, won)
          : `Final score: ${gameScore}`}
    </p>
  );
}

const PORTAL_HINT_MS = 2500;

/** The locked-portal hint, shown for 2.5 s after the player walks in. */
export function PortalHint({ placement }: { placement: "editor" | "player" }) {
  const hint = useStore(portalHintStore, (state) => state.hint);
  const [shown, setShown] = useState<number>();
  useEffect(() => {
    if (!hint) return;
    setShown(hint.id);
    const timer = window.setTimeout(() => setShown(undefined), PORTAL_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [hint]);
  useEffect(
    () => () => portalHintStore.setState({ hint: undefined }, true),
    [],
  );
  const visible = hint && shown === hint.id;
  return (
    <div
      className={`${styles.portalHint} ${placement === "editor" ? styles.editor : styles.player}`}
      role="status"
      aria-live="polite"
      data-portal-hint={visible ? "" : undefined}
    >
      {visible && (
        <p>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15">
            <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
            <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
          </svg>
          {hint.message}
        </p>
      )}
    </div>
  );
}
