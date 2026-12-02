"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<RecognitionResult>;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};
type Session = { recognition: Recognition; stopTimer?: number };

const FINAL_RESULT_GRACE_MS = 2000;

function recognitionConstructor() {
  const browser = window as SpeechWindow;
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

/** Browser-managed dictation; audio is never stored or relayed by Orbsie. */
export function useDictation(
  value: string,
  onText: (text: string) => void,
  onError: (message: string) => void,
) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const session = useRef<Session | null>(null);
  const latest = useRef({ value, onText, onError });
  latest.current = { value, onText, onError };

  const releaseSession = useCallback(() => {
    const current = session.current;
    session.current = null;
    if (!current) return;
    const { recognition, stopTimer } = current;
    window.clearTimeout(stopTimer);
    recognition.onresult = recognition.onerror = recognition.onend = null;
    return recognition;
  }, []);

  const abortSession = useCallback(() => {
    const recognition = releaseSession();
    try {
      recognition?.abort();
    } catch {
      // Browsers can reject abort after the native session has already closed.
    }
  }, [releaseSession]);

  const cancel = useCallback(() => {
    abortSession();
    setListening(false);
  }, [abortSession]);

  useEffect(() => {
    setSupported(!!recognitionConstructor());
    const hide = () => {
      if (document.hidden) cancel();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      abortSession();
    };
  }, [abortSession, cancel]);

  const toggle = useCallback(() => {
    const previous = session.current;
    if (previous && previous.stopTimer === undefined) {
      // Release the control immediately while the browser finalizes recognition.
      setListening(false);
      const discard = () => {
        if (session.current === previous) abortSession();
      };
      previous.stopTimer = window.setTimeout(discard, FINAL_RESULT_GRACE_MS);
      try {
        previous.recognition.stop();
      } catch {
        discard();
      }
      return;
    }
    if (previous) abortSession();
    const Constructor = recognitionConstructor();
    if (!Constructor) {
      latest.current.onError(
        "Speech input isn’t available in this browser. You can still type your prompt.",
      );
      return;
    }
    const current = new Constructor();
    const active: Session = { recognition: current };
    const prefix = latest.current.value.trimEnd();
    session.current = active;
    current.lang = navigator.language || "en-US";
    current.continuous = true;
    current.interimResults = true;
    current.onresult = (event) => {
      if (session.current !== active) return;
      const results = Array.from(event.results);
      // The browser can withdraw interim words without finalizing a new segment.
      if (
        active.stopTimer !== undefined &&
        !results
          .slice(event.resultIndex)
          .some((result) => result.isFinal && result[0].transcript.trim())
      )
        return;
      const transcript = results
        .map((result) => result[0].transcript.trim())
        .filter(Boolean)
        .join(" ");
      latest.current.onText(
        [prefix, transcript].filter(Boolean).join(" ").slice(0, 4000),
      );
    };
    current.onerror = (event) => {
      if (session.current !== active) return;
      cancel();
      const messages: Record<string, string> = {
        "not-allowed":
          "Microphone access was denied. Allow it in your browser’s site settings to dictate.",
        "service-not-allowed":
          "Your browser’s speech service is unavailable. You can type your prompt instead.",
        "audio-capture": "No microphone was found. Connect one and try again.",
        "no-speech": "No speech was heard. Tap the microphone to try again.",
        network:
          "Your browser’s speech service couldn’t connect. Check your connection and try again.",
      };
      if (event.error !== "aborted")
        latest.current.onError(
          messages[event.error] ??
            "Dictation stopped. Your text is safe; try again or keep typing.",
        );
    };
    current.onend = () => {
      if (session.current !== active) return;
      releaseSession();
      setListening(false);
    };
    try {
      setListening(true);
      current.start();
    } catch {
      cancel();
      latest.current.onError(
        "Couldn’t start the microphone. Check your browser permissions and try again.",
      );
    }
  }, [abortSession, cancel, releaseSession]);

  return { supported, listening, toggle, cancel };
}
