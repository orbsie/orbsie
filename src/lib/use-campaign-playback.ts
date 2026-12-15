import { useLayoutEffect, useRef, useState } from "react";
import { activeCampaignView } from "./campaign-world";
import {
  CampaignPlayback,
  playableCampaign,
  type CampaignPlaybackProgress,
} from "./campaign-playback";
import { GAME_RULES_RESTART_NOTICE } from "./game-session";
import type { Project } from "./protocol";
import { useOrb } from "./store";

function loadCampaignSave(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null");
  } catch {
    return undefined;
  }
}

function saveCampaignProgress(key: string, save: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(save));
  } catch {
    // Storage availability does not determine whether a game can be played.
  }
}

function sameProgress(
  a: CampaignPlaybackProgress | undefined,
  b: CampaignPlaybackProgress | undefined,
) {
  return (
    a === b ||
    (a?.status === b?.status &&
      a?.label === b?.label &&
      a?.nextLevel?.label === b?.nextLevel?.label &&
      a?.nextLevel?.ready === b?.nextLevel?.ready)
  );
}

export function useCampaignPlayback(
  project: Project,
  playing: boolean,
  surface: "editor" | "player",
) {
  const active = useRef<CampaignPlayback | undefined>(undefined);
  const visible = useRef<CampaignPlaybackProgress | undefined>(undefined);
  const wasPlaying = useRef(false);
  // Renders read the latest published progress; this state renders the
  // component using the hook when it changes, so it needs no subscription to
  // every play-time store update.
  const [, setShownProgress] = useState<CampaignPlaybackProgress>();
  const show = (progress: CampaignPlaybackProgress | undefined) => {
    visible.current = progress;
    setShownProgress((shown) =>
      sameProgress(shown, progress) ? shown : progress,
    );
  };

  const publish = (
    playback: CampaignPlayback,
    reset: boolean,
    rulesChanged = false,
  ) => {
    const state = useOrb.getState();
    show(playback.progress);
    const view = playback.view;
    state.set({
      campaignPlayback: view,
      playing: true,
      ...(reset && {
        selected: undefined,
        score: [...(view?.checkpoint?.collected ?? [])],
        gameScore: playback.score,
        won: false,
        lost: false,
        reset: state.reset + 1,
      }),
      ...(!reset && view?.paused && { gameScore: playback.score }),
      ...(rulesChanged && {
        notice: GAME_RULES_RESTART_NOTICE,
        ruleRestartCount: state.ruleRestartCount + 1,
      }),
    });
  };

  const sync = (draft: Project) => {
    if (!playableCampaign(draft)) {
      active.current = undefined;
      show(undefined);
      return false;
    }
    const update = active.current?.updateProject(draft);
    if (!active.current || update === "incompatible") {
      const key = `orbsie.campaign.v1.${surface}.${draft.id}`;
      active.current = new CampaignPlayback(
        draft,
        loadCampaignSave(key),
        () =>
          window.crypto.randomUUID?.() ?? Math.random().toString(36).slice(2),
        (save) => saveCampaignProgress(key, save),
        (playback, view, apply) => {
          const state = useOrb.getState();
          if (active.current !== playback || activeCampaignView(state) !== view)
            return;
          // Resolve any scene install that happened since this frame began.
          if (!playableCampaign(state.project)) return;
          const changed = playback.updateProject(state.project);
          if (changed === "incompatible") return;
          if (changed === "rules-changed") {
            publish(playback, true, true);
            return;
          }
          if (playback.view !== view) {
            publish(playback, false);
            return;
          }
          apply();
          if (playback.view !== view) publish(playback, false);
        },
      );
      publish(active.current, true);
    } else {
      const state = useOrb.getState();
      const progress = active.current.progress;
      const previous = visible.current;
      const reset = !activeCampaignView(state) || update === "rules-changed";
      if (
        reset ||
        activeCampaignView(state) !== active.current.view ||
        previous?.nextLevel?.ready !== progress.nextLevel?.ready ||
        previous?.nextLevel?.label !== progress.nextLevel?.label
      )
        publish(active.current, reset, update === "rules-changed");
    }
    return true;
  };

  useLayoutEffect(() => {
    if (playing) {
      if (!sync(project) && useOrb.getState().campaignPlayback)
        useOrb.getState().set({ campaignPlayback: undefined });
    } else if (wasPlaying.current) {
      active.current?.suspend();
      show(undefined);
    }
    wasPlaying.current = playing;
  }, [project, playing]);

  return {
    progress: playing ? visible.current : undefined,
    play() {
      const state = useOrb.getState();
      if (!sync(state.project))
        state.set({ playing: true, selected: undefined });
    },
    restart() {
      const state = useOrb.getState();
      if (!active.current || !activeCampaignView(state)) return false;
      active.current.restart();
      publish(active.current, true);
      return true;
    },
    continueLevel() {
      const state = useOrb.getState();
      if (
        !active.current ||
        !activeCampaignView(state) ||
        !active.current.continueLevel()
      )
        return false;
      publish(active.current, true);
      return true;
    },
  };
}
