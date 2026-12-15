"use client";

import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { AuthoringActivity } from "@/lib/authoring-activity";
import { isInitialAuthoringWait } from "@/lib/authoring-activity-summary";
import { isLaunchBuild } from "@/lib/kept-draft-continuation";
import { useOrb } from "@/lib/store";
import { isTerminalActivity, type OrbState } from "./shell-state";

type Message = OrbState["project"]["messages"][number];

// A run's initial wait is read once, as the run starts: the objects the run
// adds while the wait is still on screen must not turn a launch into a change.
const launchWaits = new WeakMap<AuthoringActivity, boolean>();

/** Whether a run's initial wait is the wait of a launch. */
export function isLaunchWait(
  wait: AuthoringActivity,
  state: Pick<OrbState, "project" | "history">,
) {
  let launch = launchWaits.get(wait);
  if (launch === undefined) {
    launch = isLaunchBuild(state);
    launchWaits.set(wait, launch);
  }
  return launch;
}

function announcementStateOf(state: OrbState) {
  return {
    latest: state.authoringActivity.at(-1),
    projectId: state.project.id,
    messages: state.project.messages,
    building: state.building,
  };
}

/**
 * What a screen reader hears for the latest creation update: the build
 * starting, each coalesced progress line, and at the end the outcome with the
 * reply the run added to the conversation. `reply` is that reply alone.
 */
function activityAnnouncement(
  latest: AuthoringActivity | undefined,
  messages: readonly Message[],
  runStart: number,
): { text: string; reply?: string } {
  if (!latest) return { text: "" };
  if (isInitialAuthoringWait(latest))
    return {
      text: isLaunchWait(latest, useOrb.getState())
        ? "Building your world…"
        : "Working on your change…",
    };
  if (!isTerminalActivity(latest)) return { text: latest.message };
  // The run may also keep its outcome line in the conversation.
  const reply = messages
    .slice(runStart)
    .findLast(
      ({ role, text }) => role === "assistant" && text !== latest.message,
    )?.text;
  return reply
    ? { text: `${latest.message} ${reply}`, reply }
    : { text: latest.message };
}

/** The text the toast speaks, as an alert for an error or a status. */
function toastText(state: Pick<OrbState, "error" | "notice">) {
  return state.error || state.notice;
}

/**
 * The editor's one polite status region for creation updates. It stays
 * mounted for the whole session, so assistive technology hears changes to a
 * region it already knows instead of new regions that arrive with their text.
 * Notices and errors keep their own status and alert roles in the toast, so
 * an outcome line the toast already speaks is not spoken twice. It
 * subscribes on its own, so streamed updates do not render the shell.
 */
export function ShellAnnouncer() {
  const { latest, projectId, messages, building } = useOrb(
    useShallow(announcementStateOf),
  );
  // Replies after this point belong to the current run. A build that starts
  // on the landing moves to a new world, whose whole conversation is the run.
  const run = useRef({ projectId, start: messages.length });
  const wasBuilding = useRef(false);
  if (building && !wasBuilding.current)
    run.current = { projectId, start: messages.length };
  wasBuilding.current = building;
  const runStart = run.current.projectId === projectId ? run.current.start : 0;
  const { text: activity, reply } = activityAnnouncement(
    latest,
    messages,
    runStart,
  );
  const activityKey = latest ? `${latest.id}\n${activity}` : "";

  const [status, setStatus] = useState({ text: "", key: 0 });
  // What is already on screen at mount is not news.
  const announced = useRef(activityKey);
  useEffect(() => {
    if (activityKey === announced.current) return;
    announced.current = activityKey;
    // An outcome the toast is speaking as it appears is heard there; only
    // the run's reply is news here. This is decided once per update, so a
    // toast dismissed later does not bring the line back.
    const spoken =
      latest &&
      isTerminalActivity(latest) &&
      latest.message === toastText(useOrb.getState())
        ? (reply ?? "")
        : activity;
    // A progress line that repeats the one just heard is not news.
    if (spoken)
      setStatus((current) =>
        current.text === spoken
          ? current
          : { text: spoken, key: current.key + 1 },
      );
  }, [activity, activityKey, latest, reply]);

  return (
    <div
      id="shell-status"
      className="sr-only"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      aria-label="Latest creation update"
    >
      {status.text && <span key={status.key}>{status.text}</span>}
    </div>
  );
}
