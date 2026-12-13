"use client";

import { Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { activeCampaignView, renderedProject } from "@/lib/campaign-world";
import {
  gameplayFeedbackEvent,
  semanticGameplayFeedback,
  type GameProgramFeedbackSource,
  type GameplayFeedbackCue,
  type GameplayFeedbackSettings,
  type GameplayFeedbackTone,
} from "@/lib/game-feedback";
import { useOrb } from "@/lib/store";

const tones: Record<GameplayFeedbackTone, readonly number[]> = {
  chime: [523.25, 659.25],
  success: [523.25, 659.25, 783.99],
  warning: [392, 293.66],
  pulse: [440],
};

function playTone(
  audio: AudioContext,
  tone: GameplayFeedbackTone,
  notes: Set<OscillatorNode>,
) {
  for (const [index, frequency] of tones[tone].entries()) {
    const note = audio.createOscillator();
    const gain = audio.createGain();
    const start = audio.currentTime + index * 0.075;
    note.type = "sine";
    note.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.05, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
    note.connect(gain).connect(audio.destination);
    note.onended = () => {
      notes.delete(note);
      note.disconnect();
      gain.disconnect();
    };
    note.start(start);
    note.stop(start + 0.15);
    notes.add(note);
  }
}

const cueMessages = {
  score: "Score increased",
  win: "Game won",
  loss: "Game lost",
  gateOpen: "Gate opened",
  damage: "Damage taken",
  pursuitStarted: "Pursuit started",
  pursuitEnded: "Pursuit ended",
};

export function GameplayFeedback({
  settings,
  source,
}: {
  settings?: GameplayFeedbackSettings;
  source: GameProgramFeedbackSource;
}) {
  const playing = useOrb((state) => state.playing);
  const highlight = useRef<HTMLDivElement>(null);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const stopTone = useRef<(() => void) | undefined>(undefined);
  const [notice, setNotice] = useState<{ message: string; id: number }>();
  const hasTone = Object.values(settings ?? {}).some((cue) => cue?.tone);

  useEffect(() => {
    if (!settings) return;
    let audio: AudioContext | undefined;
    const notes = new Set<OscillatorNode>();
    let activeFlash: Animation | undefined;
    let noticeTimer: number | undefined;
    let noticeId = 0;
    let lastFlashAt = -Infinity;
    let lastToneAt = -Infinity;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

    const cancelTone = () => {
      for (const note of notes) note.stop();
      notes.clear();
    };
    stopTone.current = cancelTone;

    const clear = () => {
      activeFlash?.cancel();
      cancelTone();
      window.clearTimeout(noticeTimer);
      setNotice(undefined);
      lastFlashAt = lastToneAt = -Infinity;
    };

    const enableAudio = (event: Event) => {
      if (
        !event.isTrusted ||
        mutedRef.current ||
        !useOrb.getState().playing ||
        typeof AudioContext === "undefined"
      )
        return;
      try {
        audio ??= new AudioContext();
        if (audio.state === "suspended") void audio.resume().catch(() => {});
      } catch {
        // Visual cues still work when audio is unavailable.
      }
    };
    if (hasTone) {
      window.addEventListener("pointerdown", enableAudio, true);
      window.addEventListener("keydown", enableAudio, true);
    }

    const present = (cues: GameplayFeedbackCue[], message?: string) => {
      if (message) {
        window.clearTimeout(noticeTimer);
        setNotice({ message, id: ++noticeId });
        noticeTimer = window.setTimeout(() => setNotice(undefined), 1800);
      }
      const target = highlight.current;
      const now = performance.now();
      const color = cues.find((cue) => cue.color)?.color;
      if (color && target && !motion.matches && now - lastFlashAt >= 360) {
        lastFlashAt = now;
        activeFlash?.cancel();
        target.style.boxShadow = `inset 0 0 48px ${color}`;
        activeFlash = target.animate?.([{ opacity: 0.52 }, { opacity: 0 }], {
          duration: 360,
        });
      }
      const tone = cues.find((cue) => cue.tone)?.tone;
      if (
        tone &&
        !mutedRef.current &&
        audio?.state === "running" &&
        now - lastToneAt >= 120
      ) {
        lastToneAt = now;
        try {
          playTone(audio, tone, notes);
        } catch {
          // A cue can still be displayed when the browser cannot play its tone.
        }
      }
    };

    const unsubscribeStore = useOrb.subscribe((current, previous) => {
      if (!current.playing) {
        if (previous.playing) clear();
        return;
      }
      const project = renderedProject(current);
      if (
        current.reset !== previous.reset ||
        project.id !== renderedProject(previous).id ||
        project.environment.artDirection?.feedback !== settings
      ) {
        clear();
        return;
      }
      if (document.hidden || activeCampaignView(current)?.paused) return;
      const event = gameplayFeedbackEvent(previous, current);
      const cue = event && settings[event];
      if (cue) present([cue], motion.matches ? cueMessages[event] : undefined);
    });

    const unsubscribeSession = source.subscribe((update) => {
      const state = useOrb.getState();
      const project = renderedProject(state);
      if (update.projectId !== project.id) return;
      if (update.type === "clear") {
        clear();
        return;
      }
      if (
        !state.playing ||
        document.hidden ||
        activeCampaignView(state)?.paused ||
        project.environment.artDirection?.feedback !== settings
      )
        return;
      const events = semanticGameplayFeedback(
        settings,
        update.previous,
        update.current,
      );
      if (events.length)
        present(
          events.map(({ cue }) => cue),
          events.map(({ event }) => cueMessages[event]).join(". "),
        );
    });

    const onVisibilityChange = () => {
      if (document.hidden) clear();
    };
    const onMotionPreference = () => {
      if (motion.matches) activeFlash?.cancel();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    motion.addEventListener("change", onMotionPreference);

    return () => {
      unsubscribeStore();
      unsubscribeSession();
      clear();
      stopTone.current = undefined;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      motion.removeEventListener("change", onMotionPreference);
      if (hasTone) {
        window.removeEventListener("pointerdown", enableAudio, true);
        window.removeEventListener("keydown", enableAudio, true);
      }
      if (audio && audio.state !== "closed") void audio.close().catch(() => {});
    };
  }, [settings, source, hasTone]);

  if (!settings) return null;
  const VolumeIcon = muted ? VolumeX : Volume2;
  return (
    <>
      <div
        ref={highlight}
        aria-hidden="true"
        data-gameplay-feedback=""
        style={{
          position: "absolute",
          inset: 0,
          zIndex: 1,
          opacity: 0,
          pointerEvents: "none",
        }}
      />
      <div
        role="status"
        aria-atomic="true"
        style={{
          position: "absolute",
          top: "24%",
          insetInline: "12px",
          zIndex: 2,
          textAlign: "center",
          pointerEvents: "none",
        }}
      >
        {playing && notice && (
          <span
            key={notice.id}
            data-gameplay-cue=""
            style={{
              display: "inline-block",
              borderRadius: 12,
              padding: "8px 12px",
              background: "#283b34",
              color: "#faffee",
              fontSize: 14,
              fontWeight: 600,
            }}
          >
            {notice.message}
          </span>
        )}
      </div>
      {playing && hasTone && (
        <button
          type="button"
          aria-label="Mute game sounds"
          aria-pressed={muted}
          title={muted ? "Unmute game sounds" : "Mute game sounds"}
          onClick={() => {
            mutedRef.current = !mutedRef.current;
            if (mutedRef.current) stopTone.current?.();
            setMuted(mutedRef.current);
          }}
          style={{
            position: "absolute",
            top: "44%",
            insetInlineStart: "calc(12px + env(safe-area-inset-left, 0px))",
            zIndex: 2,
            width: 44,
            height: 44,
            display: "grid",
            placeItems: "center",
            padding: 0,
            borderRadius: 12,
            background: "#faffee",
            color: "#31594c",
          }}
        >
          <VolumeIcon size={18} aria-hidden="true" />
        </button>
      )}
    </>
  );
}
