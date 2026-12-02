"use client";

import { useEffect, useRef } from "react";
import {
  gameplayFeedbackEvent,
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

function playTone(audio: AudioContext, tone: GameplayFeedbackTone) {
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
      note.disconnect();
      gain.disconnect();
    };
    note.start(start);
    note.stop(start + 0.15);
  }
}

export function GameplayFeedback({
  settings,
}: {
  settings?: GameplayFeedbackSettings;
}) {
  const highlight = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!settings) return;
    const hasTone = Object.values(settings).some((cue) => cue?.tone);
    let audio: AudioContext | undefined;
    let activeFlash: Animation | undefined;
    let lastToneAt = -Infinity;

    const enableAudio = (event: Event) => {
      if (
        !event.isTrusted ||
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

    const unsubscribe = useOrb.subscribe((current, previous) => {
      if (document.hidden) return;
      const event = gameplayFeedbackEvent(previous, current);
      const cue = event && settings[event];
      if (!cue) return;
      const target = highlight.current;
      if (cue.color && target) {
        activeFlash?.cancel();
        target.style.boxShadow = `inset 0 0 48px ${cue.color}`;
        const reducedMotion = window.matchMedia(
          "(prefers-reduced-motion: reduce)",
        ).matches;
        activeFlash = target.animate([{ opacity: 0.52 }, { opacity: 0 }], {
          duration: reducedMotion ? 180 : 360,
        });
      }
      if (cue.tone && audio?.state === "running") {
        const now = performance.now();
        if (now - lastToneAt >= 120) {
          lastToneAt = now;
          playTone(audio, cue.tone);
        }
      }
    });

    return () => {
      unsubscribe();
      activeFlash?.cancel();
      if (hasTone) {
        window.removeEventListener("pointerdown", enableAudio, true);
        window.removeEventListener("keydown", enableAudio, true);
      }
      if (audio && audio.state !== "closed") void audio.close().catch(() => {});
    };
  }, [settings]);

  if (!settings) return null;
  return (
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
  );
}
