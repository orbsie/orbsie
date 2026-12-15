"use client";

import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { AuthoringActivity } from "@/lib/authoring-activity";
import { isInitialAuthoringWait } from "@/lib/authoring-activity-summary";
import { isFirstBuildConversation } from "@/lib/kept-draft-continuation";
import { useOrb } from "@/lib/store";
import { isTerminalActivity, type OrbState } from "./shell-state";

type Message = OrbState["project"]["messages"][number];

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
 * reply the run added to the conversation.
 */
function activityAnnouncement(
  latest: AuthoringActivity | undefined,
  messages: readonly Message[],
  runStart: number,
) {
  if (!latest) return "";
  if (isInitialAuthoringWait(latest))
    return isFirstBuildConversation(messages)
      ? "Building your world…"
      : "Working on your change…";
  if (!isTerminalActivity(latest)) return latest.message;
  // The run may also keep its outcome line in the conversation.
  const reply = messages
    .slice(runStart)
    .findLast(
      ({ role, text }) => role === "assistant" && text !== latest.message,
    )?.text;
  return reply ? `${latest.message} ${reply}` : latest.message;
}

/**
 * The editor's one polite status region for creation updates. It stays
 * mounted for the whole session, so assistive technology hears changes to a
 * region it already knows instead of new regions that arrive with their text.
 * Notices and errors keep their own status and alert roles in the toast, so
 * they are not spoken twice. It subscribes on its own, so streamed updates do
 * not render the shell.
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
  const activity = activityAnnouncement(latest, messages, runStart);
  const activityKey = latest ? `${latest.id}\n${activity}` : "";

  const [status, setStatus] = useState({ text: "", key: 0 });
  // What is already on screen at mount is not news.
  const announced = useRef(activityKey);
  useEffect(() => {
    if (activityKey === announced.current) return;
    announced.current = activityKey;
    // A progress line that repeats the one just heard is not news.
    if (activity)
      setStatus((current) =>
        current.text === activity
          ? current
          : { text: activity, key: current.key + 1 },
      );
  }, [activity, activityKey]);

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
